import { useEffect, useRef, useState } from 'react';
import { paperLabel, usePaperLabels } from './paper-labels';
import type { DuplicateMatch } from '@scholarweave/research-engine';
import {
  useLibrary,
  useStudioUi,
  type WorkspacePaper,
  type CitationTarget,
} from './workspace-store';
import { importLocalPaper, type PendingPdf } from './import-local-paper';
import { fetchAndParseArxivPdf } from '../components/arxiv-pdf-loader';

export type CsvAttachment = { name: string; content: string };
export type ImportRow = {
  name: string;
  result: '已入库' | '已附加' | '已替换' | '失败' | '跳过';
  detail: string;
  warning?: boolean;
};
export type PaperImports = ReturnType<typeof usePaperImports>;

export function importSummary(results: ImportRow[]) {
  const failed = results.filter((r) => r.result === '失败').length;
  const skipped = results.filter((r) => r.result === '跳过').length;
  const papers = results.filter((r) => r.result === '已入库').length;
  const warnings = results.filter((r) => r.warning).length;

  return [
    papers && '入库 ' + papers,
    results.some((r) => r.result === '已附加') && '附表 1',
    failed && '失败 ' + failed,
    skipped && '跳过 ' + skipped,
    warnings && '提醒 ' + warnings,
  ]
    .filter(Boolean)
    .join(' · ');
}

// One queue for the shelf, the question composer and drops, even when a drawer closes.
export function usePaperImports(
  onAttachCsv: (csv: CsvAttachment) => void,
  closeDrawer: () => void,
) {
  const { papers, archivedPapers, addPaper, removePaper, setActivePaperId } = useLibrary();
  const { studioTab, setStudioTab, setActiveCitationTarget, setComparison } = useStudioUi();
  const labels = usePaperLabels(papers);
  const compareOrigin = useRef<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [localPdf, setLocalPdf] = useState<{ name: string; cancel?: () => void }>();
  const [original, setOriginal] = useState<{
    id: string;
    phase: 'fetch' | 'parse' | 'save' | 'failed' | 'cancelled';
    status?: string;
    cancel?: () => void;
  }>();
  const [kept, setKept] = useState<{ archivedId: string; message: string }>();
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  // Only a clean, single-document import can be condensed. Never collapse
  // partial indexing, duplicate suggestions or OCR warnings into a success.
  const [batch, setBatch] = useState<ImportRow[]>();
  const [receipt, setReceipt] = useState<{ id: string; message: string; similar: boolean }>();
  const [lastDup, setLastDup] = useState<{
    newPaperId: string;
    newPaperTitle: string;
    match: DuplicateMatch;
  } | null>(null);

  async function handleFileUpload(fileList: FileList | null) {
    if (importing || !fileList?.length) return;
    setOriginal(undefined);
    setKept(undefined);
    setReceipt(undefined);
    setBatch(undefined);
    const files = Array.from(fileList);
    setImporting(true);
    // Only an uncommitted single PDF is cancellable. A batch may already
    // have saved some files, so never present it as an atomic operation.
    const name = files[0]?.name ?? '';
    const controller =
      files.length === 1 && /\.pdf$/i.test(name) ? new AbortController() : undefined;
    let saving = false;
    function startSaving() {
      saving = true;
      setLocalPdf({ name });
      setBusyMsg('正在保存到文献库…');
    }
    if (controller) {
      setLocalPdf({
        name,
        cancel: () => {
          if (saving || controller.signal.aborted) return;
          controller.abort();
          setLocalPdf(undefined);
          setImporting(false);
          setBusyMsg('已取消导入，未写入文献库。');
        },
      });
    }
    try {
      await importFiles(files, controller && { signal: controller.signal, startSaving });
    } catch (e) {
      if (!controller?.signal.aborted)
        setBusyMsg(e instanceof Error ? e.message : '读取文件失败，请重试');
    } finally {
      if (!controller?.signal.aborted) {
        setLocalPdf(undefined);
        setImporting(false);
      }
    }
  }

  async function importFiles(fileList: File[], pending?: PendingPdf) {
    setLastDup(null);
    const results: ImportRow[] = [];
    const multiple = fileList.length > 1;
    let attached: ImportRow | undefined;
    for (const [index, file] of fileList.entries()) {
      const name = file.name;
      const csv = /\.csv$/i.test(name);
      if (!csv && !/\.pdf$/i.test(name)) {
        results.push({ name, result: '跳过', detail: '只支持 PDF 和 CSV 格式。' });
        continue;
      }
      function progress(message: string) {
        if (pending?.signal.aborted) return;
        setBusyMsg(
          multiple
            ? `文件 ${index + 1} / ${fileList.length} · ${message.replace(name, csv ? '表格' : 'PDF')}`
            : message,
        );
      }
      progress(`正在解析 ${name}…`);
      try {
        if (csv) {
          const content = await file.text();
          // A successful read of whitespace must not evict a usable attachment.
          if (!content.trim()) throw new Error('CSV 文件为空。');
          onAttachCsv({ name, content });
          // The composer accepts one CSV. A failed read does not replace it.
          if (attached) {
            attached.result = '已替换';
            attached.detail = '仅保留最后成功读取的表格。';
            attached.warning = true;
          }
          attached = { name, result: '已附加', detail: '已添加到问题输入框。' };
          results.push(attached);
          if (!multiple) setBusyMsg(`已添加表格 ${name}`);
          continue;
        }
        const { paper, duplicate, parsed, notice } = await importLocalPaper(
          file,
          addPaper,
          progress,
          pending,
        );
        if (duplicate) {
          setLastDup({ newPaperId: paper.id, newPaperTitle: paper.title, match: duplicate });
        }
        const detail = `「${paper.title}」(${parsed.numPages} 页)${notice}`;
        results.push({
          name,
          result: '已入库',
          detail: detail + (duplicate ? ' · 疑似重复文献' : ''),
          warning: !!(duplicate || notice),
        });
        if (!multiple) {
          const message = '已入库' + detail;
          if (!notice) setReceipt({ id: paper.id, message, similar: !!duplicate });
          setBusyMsg(message);
        }
      } catch (err) {
        if (pending?.signal.aborted) return;
        const detail = err instanceof Error ? err.message : String(err);
        results.push({ name, result: '失败', detail });
        if (!multiple) setBusyMsg(`${name} ${csv ? '读取' : '导入'}失败：${detail}`);
      }
    }
    if (!multiple && (results[0]?.result === '失败' || results[0]?.result === '跳过')) {
      if (results[0].result === '跳过') setBusyMsg('请选择 PDF 文献或 CSV 表格');
      setBatch(results);
    }
    if (multiple) {
      setBatch(results);
      setBusyMsg(importSummary(results));
    }
  }

  async function handleQuickArxiv(
    arxivId: string,
    title: string,
    focus?: (paper: WorkspacePaper) => CitationTarget | undefined,
  ) {
    if (importing) return;
    setBatch(undefined);
    setKept(undefined);
    const controller = new AbortController();
    const { signal } = controller;
    const id = arxivId;
    function cancel() {
      controller.abort();
      setOriginal({ id, phase: 'cancelled' });
      setBusyMsg('已取消载入原件');
      setImporting(false);
    }
    setImporting(true);
    setOriginal({ id, phase: 'fetch', cancel });
    setLastDup(null);
    setBusyMsg(`正在拉取 arXiv:${arxivId}…`);
    try {
      const loaded = await fetchAndParseArxivPdf(arxivId, {
        title,
        signal,
        onParsing: () => {
          if (!signal.aborted) setOriginal({ id, phase: 'parse', cancel });
        },
        onProgress: (m) => {
          if (!signal.aborted) setBusyMsg(m);
        },
      });
      // A worker may still complete after cancellation. Never commit an abandoned
      // import or let its progress/finally overwrite a newer retry.
      if (signal.aborted) return;
      setOriginal({ id, phase: 'save' });
      const { paper, duplicate } = await addPaper(loaded.paperInput, loaded.storageBuf);
      if (duplicate) {
        setLastDup({ newPaperId: paper.id, newPaperTitle: paper.title, match: duplicate });
      }
      setBusyMsg(`已载入 ${loaded.numPages} 页真实原件`);
      const target = focus?.(paper);
      setOriginal(undefined);
      setActiveCitationTarget(target ?? null);
      if (focus && !target?.snippet) setBusyMsg('原件已载入，未能定位相同数值，请核对原文。');
      setStudioTab('reader');
      closeDrawer();
    } catch (err) {
      if (signal.aborted) return;
      const detail = err instanceof Error ? err.message : String(err);
      setOriginal({ id, phase: 'failed', status: detail.match(/HTTP (\d{3})/)?.[1] });
      setBusyMsg(`载入失败：${detail}`);
    } finally {
      if (!signal.aborted) setImporting(false);
    }
  }

  async function handleKeepRecommended() {
    if (!lastDup) return;
    const keepId = lastDup.match.diff.recommendedKeepId;
    const dropId = keepId === lastDup.newPaperId ? lastDup.match.existingId : lastDup.newPaperId;
    const keep = papers.find((p) => p.id === keepId);
    const drop = papers.find((p) => p.id === dropId);
    if (!keep || !drop || keepId === dropId) {
      setLastDup(null);
      return;
    }
    // A title and page count can be identical even when the numbers differ.
    const describe = (p: WorkspacePaper) =>
      (p.id === lastDup.newPaperId ? '新上传' : '库内') +
      '《' +
      paperLabel(labels, p.id, p.title) +
      '》(' +
      p.pageCount +
      ' 页)';
    if (
      !window.confirm(
        '保留：' + describe(keep) + '\n移至回收站：' + describe(drop) + '\n取消可保留两份。',
      )
    )
      return;
    await removePaper(dropId);
    setActivePaperId(keepId);
    setLastDup(null);
    setBatch(undefined);
    setBusyMsg(null);
    setKept({ archivedId: dropId, message: '已保留' + describe(keep) + '，另一份已移至回收站。' });
  }

  const visibleDuplicate =
    lastDup &&
    papers.some((p) => p.id === lastDup.newPaperId) &&
    papers.some((p) => p.id === lastDup.match.existingId)
      ? lastDup
      : null;
  // The source rail can unmount in split view. Restore the equivalent
  // comparison control only for the same pair, not after a tab change.
  const duplicateId = visibleDuplicate?.newPaperId;
  useEffect(() => {
    if (studioTab === 'dedup') return;
    const id = compareOrigin.current;
    compareOrigin.current = null;
    if (!id || studioTab || id !== duplicateId) return;
    if (
      document.activeElement === document.body ||
      document.activeElement?.closest('.workspace-bar')
    )
      document.querySelector<HTMLButtonElement>('[data-compare-import]')?.focus();
  }, [studioTab, duplicateId]);

  // A previous keep decision is no longer current after the report restores its source.
  const archiveReceipt =
    kept && archivedPapers.some((p) => p.id === kept.archivedId) ? kept : undefined;
  // Do not revive this receipt if the restored paper is later archived again.
  if (kept && !archiveReceipt) setKept(undefined);
  const single = !importing && receipt?.message === busyMsg ? receipt : undefined;
  return {
    importing,
    localPdf,
    original,
    busyMsg: archiveReceipt?.message ?? busyMsg,
    archiveReceipt: !!archiveReceipt,
    batch,
    importedId: single?.similar ? undefined : single?.id,
    similarReceipt: !!single?.similar && single.id === duplicateId,
    lastDup: visibleDuplicate,
    openComparison: () => {
      if (!visibleDuplicate) return;
      compareOrigin.current = visibleDuplicate.newPaperId;
      setComparison([visibleDuplicate.match.existingId, visibleDuplicate.newPaperId]);
      setStudioTab('dedup');
      closeDrawer();
    },
    handleFileUpload,
    handleQuickArxiv,
    handleKeepRecommended,
    dismiss: () => {
      setKept(undefined);
      setBatch(undefined);
      setBusyMsg(null);
      if (!importing) setOriginal(undefined);
    },
    dismissDuplicate: () => setLastDup(null),
  };
}
