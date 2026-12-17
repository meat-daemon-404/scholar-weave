import { useState } from 'react';
import type { DuplicateMatch } from '@scholarweave/research-engine';
import {
  useLibrary,
  useStudioUi,
  type WorkspacePaper,
  type CitationTarget,
} from './workspace-store';
import { importLocalPaper } from './import-local-paper';
import { fetchAndParseArxivPdf } from '../components/arxiv-pdf-loader';

export type CsvAttachment = { name: string; content: string };
export type PaperImports = ReturnType<typeof usePaperImports>;

// One queue for the shelf, the question composer and drops, even when a drawer closes.
export function usePaperImports(
  onAttachCsv: (csv: CsvAttachment) => void,
  closeDrawer: () => void,
) {
  const { papers, addPaper, removePaper, setActivePaperId } = useLibrary();
  const { setStudioTab, setActiveCitationTarget, setComparison } = useStudioUi();
  const [importing, setImporting] = useState(false);
  const [original, setOriginal] = useState<{
    id: string;
    phase: 'fetch' | 'parse' | 'save' | 'failed' | 'cancelled';
    status?: string;
    cancel?: () => void;
  }>();
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  // Only a clean, single-document import can be condensed. Never collapse
  // partial indexing, duplicate suggestions or OCR warnings into a success.
  const [receipt, setReceipt] = useState<{ id: string; message: string }>();
  const [lastDup, setLastDup] = useState<{
    newPaperId: string;
    newPaperTitle: string;
    match: DuplicateMatch;
  } | null>(null);

  async function handleFileUpload(fileList: FileList | null) {
    if (importing || !fileList?.length) return;
    setOriginal(undefined);
    setReceipt(undefined);
    const files = Array.from(fileList).filter((f) => /\.(pdf|csv)$/i.test(f.name));
    if (!files.length) {
      setBusyMsg('请选择 PDF 文献或 CSV 表格');
      return;
    }
    setImporting(true);
    try {
      await importFiles(files);
    } catch (e) {
      setBusyMsg(e instanceof Error ? e.message : '读取文件失败，请重试');
    } finally {
      setImporting(false);
    }
  }

  async function importFiles(fileList: File[]) {
    if (!fileList || fileList.length === 0) return;
    setLastDup(null);
    const errors: string[] = [];
    for (const file of fileList) {
      if (file.name.toLowerCase().endsWith('.csv')) {
        try {
          const content = await file.text();
          onAttachCsv({ name: file.name, content });
          setBusyMsg(`已添加表格 ${file.name}`);
        } catch (err) {
          errors.push(`${file.name} 读取失败：${err instanceof Error ? err.message : String(err)}`);
        }
        continue;
      }
      if (file.name.toLowerCase().endsWith('.pdf')) {
        setBusyMsg(`正在解析 ${file.name}…`);
        try {
          const { paper, duplicate, parsed, notice } = await importLocalPaper(
            file,
            addPaper,
            setBusyMsg,
          );
          if (duplicate) {
            setLastDup({ newPaperId: paper.id, newPaperTitle: paper.title, match: duplicate });
          }
          const message = `已入库「${paper.title}」(${parsed.numPages} 页)${notice}`;
          if (fileList.length === 1 && !duplicate && !notice) setReceipt({ id: paper.id, message });
          setBusyMsg(message);
        } catch (err) {
          errors.push(`${file.name} 导入失败：${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
    if (errors.length) setBusyMsg(errors.join(' · '));
    else if (fileList.length > 1) setBusyMsg('已处理 ' + fileList.length + ' 个文件');
  }

  async function handleQuickArxiv(
    arxivId: string,
    title: string,
    focus?: (paper: WorkspacePaper) => CitationTarget | undefined,
  ) {
    if (importing) return;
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
    if (
      !window.confirm(
        `保留《${keep.title}》(${keep.pageCount} 页)\n移至回收站《${drop.title}》(${drop.pageCount} 页)\n取消可保留两份。`,
      )
    )
      return;
    await removePaper(dropId);
    setActivePaperId(keepId);
    setLastDup(null);
    setBusyMsg('已合并去重，保留推荐版本');
  }

  const visibleDuplicate =
    lastDup &&
    papers.some((p) => p.id === lastDup.newPaperId) &&
    papers.some((p) => p.id === lastDup.match.existingId)
      ? lastDup
      : null;
  return {
    importing,
    original,
    busyMsg,
    importedId: !importing && receipt?.message === busyMsg ? receipt.id : undefined,
    lastDup: visibleDuplicate,
    openComparison: () => {
      if (!visibleDuplicate) return;
      setComparison([visibleDuplicate.match.existingId, visibleDuplicate.newPaperId]);
      setStudioTab('dedup');
      closeDrawer();
    },
    handleFileUpload,
    handleQuickArxiv,
    handleKeepRecommended,
    dismiss: () => {
      setBusyMsg(null);
      if (!importing) setOriginal(undefined);
    },
    dismissDuplicate: () => setLastDup(null),
  };
}
