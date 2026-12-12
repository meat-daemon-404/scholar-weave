import { useEffect, useRef, useState } from 'react';
import {
  extractPaperMetadata,
  formatAcademicCitation,
  type DuplicateMatch,
} from '@scholarweave/research-engine';
import { importLocalPaper } from '../lib/import-local-paper';
import { useLibrary, useStudioUi } from '../lib/workspace-store';
import { fetchAndParseArxivPdf } from './arxiv-pdf-loader';

interface SourcesRailProps {
  onAttachCsv?: (csv: { name: string; content: string }) => void;
  onCloseMobile?: () => void;
}

export function SourcesRail({ onAttachCsv, onCloseMobile }: SourcesRailProps) {
  const {
    papers,
    activePaperId,
    selectedPaperIds,
    togglePaperSelection,
    setActivePaperId,
    addPaper,
    removePaper,
    archivedPapers,
    restorePaper,
  } = useLibrary();
  const { setStudioTab, setComparison } = useStudioUi();

  const [importing, setImporting] = useState(false);
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [lastDup, setLastDup] = useState<{
    newPaperId: string;
    newPaperTitle: string;
    match: DuplicateMatch;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  function handleCopyBibtex(paper: {
    id: string;
    title: string;
    arxivId?: string;
    year?: number;
    text?: string;
  }) {
    const meta = extractPaperMetadata(paper.text ?? '', paper.title, paper.arxivId);
    const bib = formatAcademicCitation({ ...meta, year: paper.year ?? meta.year }, 'bibtex');
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(bib).catch(() => {});
    }
    setCopiedId(paper.id);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      setCopiedId((prev) => (prev === paper.id ? null : prev));
    }, 1600);
  }

  async function handleFileUpload(fileList: FileList | null) {
    if (importing || !fileList?.length) return;
    const files = Array.from(fileList);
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
    for (const file of Array.from(fileList)) {
      if (file.name.toLowerCase().endsWith('.csv')) {
        const content = await file.text();
        onAttachCsv?.({ name: file.name, content });
        setBusyMsg(`已挂载实验 CSV：${file.name}`);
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
          setBusyMsg(`已入库「${paper.title}」(${parsed.numPages} 页)${notice}`);
        } catch (err) {
          setBusyMsg(`解析失败：${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
  }

  async function handleQuickArxiv(arxivId: string, title: string) {
    if (importing) return;
    setImporting(true);
    setLastDup(null);
    setBusyMsg(`正在拉取 arXiv:${arxivId}…`);
    try {
      const loaded = await fetchAndParseArxivPdf(arxivId, {
        title,
        onProgress: (m) => setBusyMsg(m),
      });
      const { paper, duplicate } = await addPaper(loaded.paperInput, loaded.storageBuf);
      if (duplicate) {
        setLastDup({ newPaperId: paper.id, newPaperTitle: paper.title, match: duplicate });
      }
      setBusyMsg(`已载入 ${loaded.numPages} 页真实原件`);
      setStudioTab('reader');
      onCloseMobile?.();
    } catch (err) {
      setBusyMsg(`载入失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setImporting(false);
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

  return (
    <div className="flex h-full flex-col gap-3 p-3.5 text-xs">
      <div className="flex items-center justify-between">
        <span className="text-[13px] font-semibold text-ink">
          文献源 <span className="font-normal text-ink-3 tabular-nums">({papers.length})</span>
        </span>
        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            className="rounded-full bg-surface-2 px-2.5 py-1 text-[11px] text-ink-2 hover:text-ink"
          >
            关闭
          </button>
        )}
      </div>

      {/* 主导入按钮 + 一键载入真实 15 页 arXiv PDF */}
      <div className="flex flex-col gap-1.5">
        <button
          type="button"
          disabled={importing}
          onClick={() => fileInputRef.current?.click()}
          className="flex w-full items-center justify-center gap-1.5 rounded-full bg-card px-3 py-2 text-xs font-medium text-ink shadow-card transition-colors hover:bg-surface-hover"
        >
          <span>+ 导入 PDF / CSV</span>
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,.csv,application/pdf,text/csv"
          multiple
          className="sr-only"
          onChange={(e) => {
            void handleFileUpload(e.target.files);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          disabled={importing}
          onClick={() =>
            void handleQuickArxiv('1706.03762v7', 'Attention Is All You Need (1706.03762v7)')
          }
          className="w-full rounded-xl bg-accent-soft px-3 py-2 text-left text-[11.5px] font-medium text-accent transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          载入 15 页 Transformer 原件
        </button>
        <button
          type="button"
          disabled={importing}
          onClick={() =>
            void handleQuickArxiv('1706.03762v1', 'Attention Is All You Need (1706.03762v1)')
          }
          className="w-full rounded-xl bg-surface-2 px-3 py-1.5 text-left text-[11px] font-medium text-ink-2 transition-colors hover:bg-surface-hover hover:text-ink disabled:opacity-50"
        >
          载入 v1 验证去重
        </button>
      </div>

      {busyMsg && (
        <div
          role="status"
          className="rounded-xl bg-card px-3 py-2 text-[11px] text-accent shadow-card"
        >
          {busyMsg}
          {!importing && (
            <button
              className="ml-1"
              type="button"
              aria-label="关闭导入提示"
              onClick={() => setBusyMsg(null)}
            >
              ×
            </button>
          )}
        </div>
      )}

      {lastDup && (
        <div className="flex flex-col gap-2 rounded-xl bg-gold-wash p-3 text-[11px]">
          <strong className="text-gold-ink">
            检测到同源版本（相似度 {(lastDup.match.diff.textSimilarity * 100).toFixed(0)}%）
          </strong>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => {
                setComparison([lastDup.match.existingId, lastDup.newPaperId]);
                setStudioTab('dedup');
                onCloseMobile?.();
              }}
              className="rounded-full bg-card px-2.5 py-1 font-medium text-ink"
            >
              查看差异
            </button>
            <button
              type="button"
              onClick={() => void handleKeepRecommended()}
              className="rounded-full bg-cta px-2.5 py-1 font-semibold text-cta-ink"
            >
              保留推荐版本
            </button>
          </div>
        </div>
      )}

      {archivedPapers.length > 0 && (
        <details className="max-h-36 overflow-auto rounded-lg bg-card px-3 py-2 text-xs">
          <summary className="cursor-pointer">回收站 ({archivedPapers.length})</summary>
          {archivedPapers.map((p) => (
            <button
              type="button"
              key={p.id}
              className="block break-all py-1 text-accent"
              onClick={() => void restorePaper(p.id)}
            >
              恢复 {p.title}
            </button>
          ))}
        </details>
      )}
      {papers[0]?.source === 'demo' && (
        <p className="m-0 text-xs text-ink-3">示例仅供熟悉操作。导入原件后将切换到你的文献库。</p>
      )}
      {!selectedPaperIds.length && (
        <p className="m-0 text-xs text-warn">未勾选文献。本轮不检索或发送文献内容。</p>
      )}
      {/* NotebookLM 文献勾选列表 */}
      <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto pr-0.5">
        {papers.map((p) => {
          const checked = selectedPaperIds.includes(p.id);
          const isActive = p.id === activePaperId;
          return (
            <div
              key={p.id}
              className={`group flex flex-col gap-1.5 rounded-xl p-2.5 transition-colors ${
                isActive ? 'bg-card shadow-card' : 'bg-transparent hover:bg-surface-2/80'
              }`}
            >
              <div className="flex items-start gap-2">
                <input
                  type="checkbox"
                  aria-label={`纳入对话范围：${p.title}`}
                  checked={checked}
                  onChange={() => togglePaperSelection(p.id)}
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 cursor-pointer accent-accent"
                />
                <button
                  type="button"
                  onClick={() => {
                    setActivePaperId(p.id);
                    setStudioTab('reader');
                    onCloseMobile?.();
                  }}
                  className="min-w-0 flex-1 bg-transparent p-0 text-left"
                >
                  <div className="line-clamp-2 text-[12px] font-medium leading-snug text-ink">
                    {p.title}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px] text-ink-3 tabular-nums">
                    <span>{p.pageCount}p</span>
                    <span>·</span>
                    <span>{p.chunks.length} 切片</span>
                    {p.ocrPagesRun > 0 && <span>OCR {p.ocrPagesRun} 页</span>}
                    {p.pages?.some((pg) => pg.ocrStatus === 'failed') && (
                      <span className="text-danger">OCR 部分失败，可在去重面板重试</span>
                    )}
                    {p.hasBinary && (
                      <span className="rounded-full bg-ok-wash px-1.5 py-0.2 text-[9.5px] font-medium text-ok-ink">
                        PDF 原件
                      </span>
                    )}
                  </div>
                </button>
              </div>
              <div className="flex items-center justify-end gap-1 pl-5 opacity-80 transition-opacity group-hover:opacity-100">
                <button
                  type="button"
                  onClick={() => handleCopyBibtex(p)}
                  className="rounded-full bg-surface-2 px-2 py-0.5 text-[10px] text-ink-2 hover:bg-surface-hover hover:text-ink"
                >
                  {copiedId === p.id ? '已复制 ✓' : 'BibTeX'}
                </button>
                {papers.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (p.source === 'demo' || window.confirm(`将《${p.title}》移至回收站？`))
                        void removePaper(p.id);
                    }}
                    className="rounded-full bg-surface-2 px-2 py-0.5 text-[10px] text-ink-3 hover:text-danger"
                  >
                    移除
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
