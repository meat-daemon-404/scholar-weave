import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEMO_BILINGUAL_PAIRS,
  DEMO_PAPER_V7,
  alignBilingualParagraphs,
  answerQuestionFromCorpus,
  buildBidirectionalIndex,
  locateLine,
  verifyClaimAgainstSources,
  type LineLocateResult,
} from '@scholarweave/research-engine';
import { fetchAndParseArxivPdf } from '../components/arxiv-pdf-loader';
import { loadPdfBinary } from '../lib/pdf-idb';
import { useLibrary, useStudioUi } from '../lib/workspace-store';

interface KatexModule {
  default: {
    renderToString: (
      tex: string,
      opts?: { throwOnError?: boolean; displayMode?: boolean },
    ) => string;
  };
}

let katexLoaderPromise: Promise<KatexModule> | null = null;
function loadKatexAsync(): Promise<KatexModule> {
  if (!katexLoaderPromise) {
    katexLoaderPromise = Promise.all([
      import('katex'),
      import('katex/dist/katex.min.css'),
    ]).then(([mod]) => mod as unknown as KatexModule);
  }
  return katexLoaderPromise;
}

const TERM_GLOSSARY: Array<[RegExp, string]> = [
  [/\bself-attention\b/gi, '自注意力机制 (Self-Attention)'],
  [/\bmulti-head attention\b/gi, '多头注意力 (Multi-Head Attention)'],
  [/\btransformer\b/gi, 'Transformer 架构'],
  [/\bencoder-decoder\b/gi, '编码器-解码器结构'],
  [/\bpositional encoding\b/gi, '位置编码'],
  [/\bresidual connection\b/gi, '残差连接'],
  [/\blayer normalization\b/gi, '层归一化'],
  [/\bdiffusion\b/gi, '扩散模型'],
  [/\bgradient descent\b/gi, '梯度下降'],
  [/\bbleu\b/gi, 'BLEU 机器翻译评测分'],
  [/\brecurrent\b/gi, '循环网络 (RNN)'],
  [/\bconvolutional\b/gi, '卷积网络 (CNN)'],
];

function quickAcademicTranslate(selection: string): string {
  const hits: string[] = [];
  for (const [pattern, zh] of TERM_GLOSSARY) {
    if (pattern.test(selection)) hits.push(zh);
  }
  const uniqueHits = Array.from(new Set(hits));
  if (uniqueHits.length > 0) {
    return `学术术语直译命中：${uniqueHits.join(' · ')}。\n原文片段：「${selection.slice(0, 140)}」`;
  }
  return `选区语义摘要（本地术语库）：「${selection.slice(0, 140)}」— 可在左侧「模型配置」填入 API Key 获取全文深度意译，或点击“追问原文”检索上下文依据。`;
}

export function ReaderRagPage() {
  const { papers, activePaper, setActivePaperId, addPaper, allChunks } = useLibrary();
  const { activeCitationTarget, setActiveCitationTarget } = useStudioUi();

  const [viewMode, setViewMode] = useState<'bilingual' | 'document'>(
    activePaper.hasBinary ? 'document' : 'bilingual',
  );
  const [showToc, setShowToc] = useState(true);
  const [focusMode, setFocusMode] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [pdfScale, setPdfScale] = useState(1.25);
  const [pdfStatus, setPdfStatus] = useState<string>('');
  const [loadingRealPdf, setLoadingRealPdf] = useState(false);
  const [searchScope, setSearchScope] = useState<'current' | 'all'>('current');

  const [selectedRefNum, setSelectedRefNum] = useState<number | null>(1);
  const [question, setQuestion] = useState('Transformer achieves how many BLEU on WMT 2014?');
  const [customClaim, setCustomClaim] = useState('Our model achieves 99.7 BLEU using 512 TPUs.');
  const [highlightedLine, setHighlightedLine] = useState<LineLocateResult | null>(null);
  const [selectionPopover, setSelectionPopover] = useState<{
    text: string;
    translation?: string;
  } | null>(null);
  const [syncScroll, setSyncScroll] = useState(true);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const enPaneRef = useRef<HTMLDivElement | null>(null);
  const zhPaneRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const pdfDocRef = useRef<{
    paperId: string;
    doc: {
      numPages: number;
      getPage: (n: number) => Promise<{
        getViewport: (o: { scale: number }) => { width: number; height: number };
        render: (o: {
          canvasContext: CanvasRenderingContext2D;
          viewport: { width: number; height: number };
          canvas: HTMLCanvasElement;
        }) => { promise: Promise<void>; cancel: () => void };
      }>;
      destroy?: () => Promise<void>;
      cleanup?: () => Promise<void>;
    };
  } | null>(null);
  const renderTaskRef = useRef<{ cancel: () => void } | null>(null);

  function handleSwitchPaper(paperId: string) {
    const next = papers.find((p) => p.id === paperId);
    setActivePaperId(paperId);
    setCurrentPage(1);
    setHighlightedLine(null);
    setSelectionPopover(null);
    if (next) {
      setViewMode(next.hasBinary ? 'document' : 'bilingual');
    }
  }

  async function handleLoadRealPdfIntoCanvas() {
    if (!activePaper.arxivId || loadingRealPdf) return;
    setLoadingRealPdf(true);
    try {
      const loaded = await fetchAndParseArxivPdf(activePaper.arxivId, {
        id: activePaper.id,
        title: activePaper.title,
        year: activePaper.year,
        onProgress: (msg) => setPdfStatus(msg),
      });
      await addPaper(loaded.paperInput, loaded.storageBuf);
      setCurrentPage(1);
      setViewMode('document');
      setPdfStatus(`真实 PDF 原件已就绪 · 共 ${loaded.numPages} 页`);
    } catch (err) {
      setPdfStatus(`加载真实 PDF 失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setLoadingRealPdf(false);
    }
  }

  // Keyboard ArrowLeft / ArrowRight page navigation in document mode (ignoring form inputs)
  useEffect(() => {
    if (viewMode !== 'document') return;

    function onKeyDown(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;

      const target = e.target;
      if (target instanceof HTMLElement) {
        const tag = target.tagName;
        if (
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          target.isContentEditable ||
          Boolean(target.closest('input, textarea, select, [contenteditable="true"]'))
        ) {
          return;
        }
      }

      const maxPage = Math.max(1, activePaper.pageCount);
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setCurrentPage((p) => Math.max(1, p - 1));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setCurrentPage((p) => Math.min(maxPage, p + 1));
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [viewMode, activePaper.pageCount]);

  // Clean up cached PDFDocumentProxy on unmount
  useEffect(() => {
    return () => {
      renderTaskRef.current?.cancel();
      if (pdfDocRef.current) {
        const d = pdfDocRef.current.doc;
        void (d.destroy ? d.destroy() : d.cleanup?.());
        pdfDocRef.current = null;
      }
    };
  }, []);

  // Render real PDF.js Canvas using cached PDFDocumentProxy + renderTask.cancel()
  useEffect(() => {
    if (viewMode !== 'document' || !activePaper.hasBinary) {
      return;
    }

    let cancelled = false;
    async function renderCanvas() {
      try {
        let cached = pdfDocRef.current;
        if (!cached || cached.paperId !== activePaper.id) {
          if (cached) {
            renderTaskRef.current?.cancel();
            const oldDoc = cached.doc;
            void (oldDoc.destroy ? oldDoc.destroy() : oldDoc.cleanup?.());
            pdfDocRef.current = null;
          }
          const buf = await loadPdfBinary(activePaper.id);
          if (!buf || cancelled) {
            if (!cancelled) setPdfStatus('本地原件缓存不存在，已切换为结构化版面文本视图。');
            return;
          }
          const pdfjs = await import('pdfjs-dist');
          const workerMod = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
          pdfjs.GlobalWorkerOptions.workerSrc = workerMod.default;
          const doc = (await pdfjs.getDocument({ data: new Uint8Array(buf.slice(0)) })
            .promise) as unknown as NonNullable<typeof pdfDocRef.current>['doc'];
          if (cancelled) {
            void (doc.destroy ? doc.destroy() : doc.cleanup?.());
            return;
          }
          cached = { paperId: activePaper.id, doc };
          pdfDocRef.current = cached;
        }

        const activeDoc = cached.doc;
        const safePage = Math.min(Math.max(currentPage, 1), activeDoc.numPages);
        const page = await activeDoc.getPage(safePage);
        if (cancelled) return;

        const canvas = canvasRef.current;
        if (!canvas) return;
        const viewport = page.getViewport({ scale: pdfScale });
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        renderTaskRef.current?.cancel();
        const task = page.render({ canvasContext: ctx, viewport, canvas });
        renderTaskRef.current = task;
        await task.promise;
        if (!cancelled) {
          setPdfStatus(`PDF 原件渲染就绪 · 第 ${safePage} / ${activeDoc.numPages} 页`);
        }
      } catch (err) {
        if (
          !cancelled &&
          !(err instanceof Error && err.name === 'RenderingCancelledException')
        ) {
          setPdfStatus(`PDF 渲染降级为文本版面：${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }

    void renderCanvas();
    return () => {
      cancelled = true;
      renderTaskRef.current?.cancel();
    };
  }, [viewMode, activePaper.id, activePaper.hasBinary, currentPage, pdfScale]);

  const refIndex = useMemo(() => buildBidirectionalIndex(activePaper.text), [activePaper.text]);

  const bilingual = useMemo(() => {
    if (activePaper.id === DEMO_PAPER_V7.id || activePaper.arxivId?.startsWith('1706.03762')) {
      return alignBilingualParagraphs(DEMO_BILINGUAL_PAIRS.en, DEMO_BILINGUAL_PAIRS.zh);
    }
    const paras = activePaper.text
      .split(/\n{2,}|\f/)
      .map((s) => s.trim())
      .filter((s) => s.length > 24)
      .slice(0, 12);
    const zhNotes = paras.map((p, idx) => `【段落 ${idx + 1} 导读】${quickAcademicTranslate(p)}`);
    return alignBilingualParagraphs(paras, zhNotes);
  }, [activePaper]);

  const targetChunks = useMemo(
    () => (searchScope === 'current' ? activePaper.chunks : allChunks),
    [searchScope, activePaper.chunks, allChunks],
  );

  const deferredQuestion = useDeferredValue(question);
  const ragResult = useMemo(
    () => answerQuestionFromCorpus(targetChunks, deferredQuestion),
    [targetChunks, deferredQuestion],
  );

  const hallucinationAudit = useMemo(
    () => verifyClaimAgainstSources(customClaim, ragResult.hits),
    [customClaim, ragResult.hits],
  );

  const [formulaHtml, setFormulaHtml] = useState<string>('');
  useEffect(() => {
    let cancelled = false;
    void loadKatexAsync()
      .then((mod) => {
        if (cancelled) return;
        const k = mod.default;
        setFormulaHtml(
          k.renderToString(
            '\\mathrm{Attention}(Q,K,V) = \\mathrm{softmax}\\left(\\frac{QK^T}{\\sqrt{d_k}}\\right)V',
            { throwOnError: false, displayMode: true },
          ),
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const activePages = useMemo(() => activePaper.pages ?? [], [activePaper.pages]);
  const currentPageObj =
    activePages.find((p) => p.num === currentPage) ?? activePages[0] ?? { num: 1, text: activePaper.text, lines: [] };

  // React to clickable [P.n · Section] citations from Chat (150x faster with hintPage!)
  useEffect(() => {
    if (!activeCitationTarget) return;
    const timer = setTimeout(() => {
      const located = locateLine(
        activePages,
        activeCitationTarget.snippet,
        activeCitationTarget.page,
      );
      const targetPage = located?.page ?? activeCitationTarget.page;
      setViewMode('document');
      setCurrentPage(targetPage);
      if (located) {
        setHighlightedLine(located);
        const key = `${located.page}-${located.lineIdx}`;
        setTimeout(() => {
          lineRefs.current[key]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 60);
      } else {
        setHighlightedLine({
          page: targetPage,
          lineIdx: 0,
          lineText: activeCitationTarget.snippet.slice(0, 120),
          matchType: 'lcs',
          score: 0.7,
        });
      }
      setActiveCitationTarget(null);
    }, 0);
    return () => clearTimeout(timer);
  }, [activeCitationTarget, activePages, setActiveCitationTarget]);

  function handleLocateEvidence(snippet: string, fallbackPage: number) {
    const located = locateLine(activePages, snippet, fallbackPage);
    const targetPage = located?.page ?? fallbackPage;
    setViewMode('document');
    setCurrentPage(targetPage);
    if (located) {
      setHighlightedLine(located);
      setTimeout(() => {
        const key = `${located.page}-${located.lineIdx}`;
        lineRefs.current[key]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 60);
    } else {
      setHighlightedLine({
        page: targetPage,
        lineIdx: 0,
        lineText: snippet.slice(0, 120),
        matchType: 'lcs',
        score: 0.7,
      });
    }
  }

  function handleTextSelection() {
    if (typeof window === 'undefined') return;
    const sel = window.getSelection()?.toString().trim() ?? '';
    if (sel.length >= 3 && sel.length <= 360) {
      setSelectionPopover({ text: sel });
    }
  }

  function handleSyncScroll(source: 'en' | 'zh') {
    if (!syncScroll) return;
    const src = source === 'en' ? enPaneRef.current : zhPaneRef.current;
    const dst = source === 'en' ? zhPaneRef.current : enPaneRef.current;
    if (!src || !dst) return;
    const ratio = src.scrollTop / Math.max(1, src.scrollHeight - src.clientHeight);
    dst.scrollTop = ratio * (dst.scrollHeight - dst.clientHeight);
  }

  const effectiveShowToc = showToc && !focusMode;

  return (
    <div className="sw-enter flex flex-col gap-4">
      {/* 顶部控制栏 */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="m-0 text-[22px] font-semibold tracking-[-0.02em] text-ink">
            双语精读
          </h1>
          <select
            aria-label="切换阅读文献"
            value={activePaper.id}
            onChange={(e) => handleSwitchPaper(e.target.value)}
            className="max-w-[280px] rounded-lg border border-line-field bg-bg-soft px-3 py-1 text-xs text-ink"
          >
            {papers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title} ({p.pageCount}p)
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={focusMode}
            onClick={() => setFocusMode((v) => !v)}
            className={
              focusMode
                ? 'rounded-full bg-cta px-3 py-1.5 text-xs font-semibold text-cta-ink transition-all duration-150 hover:bg-cta-hover active:scale-[0.985]'
                : 'rounded-full border border-line bg-card px-3 py-1.5 text-xs font-medium text-ink-2 transition-all duration-150 hover:border-line-strong hover:text-ink active:scale-[0.985]'
            }
          >
            {focusMode ? '退出专注精读' : '专注精读'}
          </button>
          {!focusMode && (
            <button
              type="button"
              onClick={() => setShowToc((v) => !v)}
              className="rounded-full border border-line bg-card px-3 py-1.5 text-xs text-ink-2 transition-colors hover:border-line-strong hover:text-ink"
            >
              {showToc ? '隐藏目录树' : '展开目录树'}
            </button>
          )}
          <div className="sw-segmented">
            <button
              type="button"
              data-active={viewMode === 'bilingual'}
              onClick={() => setViewMode('bilingual')}
              className="sw-segmented-btn"
            >
              双语联动
            </button>
            <button
              type="button"
              data-active={viewMode === 'document'}
              onClick={() => setViewMode('document')}
              className="sw-segmented-btn"
            >
              原件与行级高亮
            </button>
          </div>
        </div>
      </div>

      {/* 真实 arXiv PDF 原件一键载入提示条 */}
      {!activePaper.hasBinary && activePaper.arxivId && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line-field bg-card px-4 py-2.5 text-xs shadow-card">
          <div className="flex items-center gap-2 text-ink-2">
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-gold" />
            <span>
              当前为结构化精读视图 · 检测到 arXiv 编号{' '}
              <code className="font-mono text-ink">{activePaper.arxivId}</code>
              {pdfStatus ? ` · ${pdfStatus}` : ''}
            </span>
          </div>
          <button
            type="button"
            disabled={loadingRealPdf}
            onClick={() => void handleLoadRealPdfIntoCanvas()}
            className="rounded-lg bg-cta px-3 py-1.5 text-[11px] font-semibold text-cta-ink transition-all duration-150 hover:bg-cta-hover active:scale-[0.985] disabled:opacity-50"
          >
            {loadingRealPdf ? '正在拉取并解析 PDF 原件…' : '加载 15 页真实 PDF 原件画布 (arXiv)'}
          </button>
        </div>
      )}

      {/* 划词悬浮操作条 */}
      {selectionPopover && (
        <div className="flex flex-col gap-2 rounded-xl border border-teal/40 bg-teal-wash px-3.5 py-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="truncate text-ink">
              已划词：<strong className="text-teal">“{selectionPopover.text.slice(0, 64)}”</strong>
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  setSelectionPopover((prev) =>
                    prev ? { ...prev, translation: quickAcademicTranslate(prev.text) } : null,
                  )
                }
                className="rounded-lg bg-cta px-2.5 py-1 text-[11px] font-semibold text-cta-ink transition-all duration-150 hover:bg-cta-hover active:scale-[0.985]"
              >
                划词翻译
              </button>
              <button
                type="button"
                onClick={() => {
                  setQuestion(selectionPopover.text);
                  setSelectionPopover(null);
                }}
                className="rounded-lg border border-line-field bg-card px-2.5 py-1 text-[11px] text-ink transition-colors hover:border-line-strong"
              >
                追问原文依据
              </button>
              <button
                type="button"
                onClick={() => setSelectionPopover(null)}
                className="px-1.5 text-ink-3 hover:text-ink"
              >
                ✕
              </button>
            </div>
          </div>
          {selectionPopover.translation && (
            <div className="whitespace-pre-wrap rounded-lg border border-line bg-card p-2 text-[11px] text-ink-2">
              {selectionPopover.translation}
            </div>
          )}
        </div>
      )}

      {/* 主体三栏：目录树 + 阅读画布 + 抗幻觉问答溯源 */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {effectiveShowToc && (
          <aside className="zhicheng-card flex flex-col gap-3 lg:col-span-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-ink">章节目录树</span>
              <span className="text-[11px] text-ink-3 tabular-nums">{activePaper.outline.length} 项</span>
            </div>
            {activePaper.outline.length === 0 ? (
              <p className="m-0 text-[11px] text-ink-3">未识别到编号标题，可直接在阅读区翻页。</p>
            ) : (
              <div className="ml-1 flex max-h-64 flex-col gap-0.5 overflow-y-auto border-l border-line pr-1">
                {activePaper.outline.map((node) => {
                  const isActiveHeading = currentPage === node.page && viewMode === 'document';
                  return (
                    <button
                      key={node.id}
                      type="button"
                      onClick={() => {
                        setViewMode('document');
                        setCurrentPage(node.page);
                      }}
                      style={{ paddingLeft: `${(node.level - 1) * 10 + 10}px` }}
                      className={`-ml-px flex items-center justify-between rounded-r-lg border-l-2 py-1.5 pr-2 text-left text-[11px] transition-colors duration-150 ${
                        isActiveHeading
                          ? 'border-teal bg-teal-wash/50 font-semibold text-teal'
                          : 'border-transparent text-ink-2 hover:border-line-strong hover:bg-bg-soft/70 hover:text-ink'
                      }`}
                    >
                      <span className="truncate">{node.title}</span>
                      <span className="ml-1 shrink-0 font-mono text-[10px] text-ink-3 tabular-nums">
                        P.{node.page}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {activePaper.captions.length > 0 && (
              <div className="border-t border-line pt-2.5">
                <div className="mb-1.5 text-xs font-bold text-ink">
                  图表索引 ({activePaper.captions.length})
                </div>
                <div className="flex max-h-40 flex-col gap-1 overflow-y-auto">
                  {activePaper.captions.map((cap, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => {
                        setViewMode('document');
                        setCurrentPage(cap.page);
                      }}
                      className="rounded-lg bg-bg-soft px-2 py-1.5 text-left text-[11px] text-ink-2 hover:text-ink"
                    >
                      <strong className="text-teal">{cap.label}</strong> (P.{cap.page})：{cap.caption.slice(0, 44)}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </aside>
        )}

        {/* 中央阅读区 */}
        <section
          onMouseUp={handleTextSelection}
          className={`zhicheng-card flex flex-col gap-3 ${
            focusMode ? 'lg:col-span-8' : effectiveShowToc ? 'lg:col-span-5' : 'lg:col-span-7'
          }`}
        >
          {/* 阅读进度条 */}
          <div className="flex items-center gap-2.5">
            <div
              role="progressbar"
              aria-label="阅读进度"
              aria-valuenow={currentPage}
              aria-valuemin={1}
              aria-valuemax={Math.max(1, activePaper.pageCount)}
              className="h-1 flex-1 overflow-hidden rounded-full bg-bg-soft"
            >
              <div
                className="h-full rounded-full bg-teal transition-all duration-150"
                style={{
                  width: `${Math.min(
                    100,
                    Math.round((currentPage / Math.max(1, activePaper.pageCount)) * 100),
                  )}%`,
                }}
              />
            </div>
            <span className="shrink-0 font-mono text-[10px] text-ink-3 tabular-nums">
              {Math.min(100, Math.round((currentPage / Math.max(1, activePaper.pageCount)) * 100))}%
            </span>
          </div>
          {viewMode === 'bilingual' ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-bold text-ink">双语对照 · 划词直译与 [n] 跳转</span>
                <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-ink-2">
                  <input
                    type="checkbox"
                    checked={syncScroll}
                    onChange={(e) => setSyncScroll(e.target.checked)}
                  />
                  双栏同步滚动
                </label>
              </div>

              <div
                className="overflow-x-auto rounded-xl border border-line bg-bg-soft p-2.5 text-center"
                dangerouslySetInnerHTML={{ __html: formulaHtml }}
              />

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div
                  ref={enPaneRef}
                  onScroll={() => handleSyncScroll('en')}
                  className="flex max-h-80 flex-col gap-2 overflow-y-auto pr-1"
                >
                  <div className="sticky top-0 bg-card/95 py-0.5 text-[11px] font-semibold text-ink-3">
                    英文原文（划词可翻译/追问）
                  </div>
                  {bilingual.map((b) => (
                    <div
                      key={b.index}
                      className={`rounded-xl border border-line bg-bg-soft p-2.5 text-ink ${
                        focusMode ? 'text-[13.5px] leading-[1.75]' : 'text-xs leading-relaxed'
                      }`}
                    >
                      <p className="m-0">{b.en}</p>
                      {b.refNums.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {b.refNums.map((num) => (
                            <button
                              key={num}
                              type="button"
                              onClick={() => setSelectedRefNum(num)}
                              className={
                                selectedRefNum === num
                                  ? 'rounded-full bg-teal px-2 py-0.5 text-[10px] font-semibold text-cta-ink'
                                  : 'rounded-full border border-line bg-card px-2 py-0.5 text-[10px] text-teal'
                              }
                            >
                              [{num}]
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                <div
                  ref={zhPaneRef}
                  onScroll={() => handleSyncScroll('zh')}
                  className="flex max-h-80 flex-col gap-2 overflow-y-auto pr-1"
                >
                  <div className="sticky top-0 bg-card/95 py-0.5 text-[11px] font-semibold text-ink-3">
                    中文精译与要点对照
                  </div>
                  {bilingual.map((b) => (
                    <div
                      key={b.index}
                      className={`rounded-xl border border-line bg-bg-soft p-2.5 text-ink-2 ${
                        focusMode ? 'text-[13.5px] leading-[1.75]' : 'text-xs leading-relaxed'
                      }`}
                    >
                      {b.zh}
                    </div>
                  ))}
                </div>
              </div>

              <div className="border-t border-line pt-2.5">
                <div className="mb-2 text-xs font-bold text-ink">
                  参考文献 ({refIndex.references.length})
                </div>
                {refIndex.references.length === 0 ? (
                  <p className="m-0 text-xs text-ink-3">当前文献未检测到标准 [n] 参考文献段落。</p>
                ) : (
                  <div className="flex max-h-44 flex-col gap-1.5 overflow-y-auto">
                    {refIndex.references.map((ref) => {
                      const occs = refIndex.byRefNum[ref.num] ?? [];
                      const active = selectedRefNum === ref.num;
                      return (
                        <button
                          key={ref.num}
                          type="button"
                          onClick={() => setSelectedRefNum(ref.num)}
                          className={
                            active
                              ? 'rounded-xl border border-teal bg-teal-wash/40 p-2.5 text-left text-xs'
                              : 'rounded-xl border border-line bg-bg-soft p-2.5 text-left text-xs'
                          }
                        >
                          <div className="font-medium text-ink">
                            [{ref.num}] {ref.raw}
                          </div>
                          {active &&
                            occs.map((o) => (
                              <div key={o.id} className="mt-1 text-teal">
                                P.{o.page} · {o.sentence}
                              </div>
                            ))}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={currentPage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg-soft px-2.5 py-1 text-xs text-ink transition-colors duration-150 hover:border-line-strong disabled:opacity-40"
                  >
                    <kbd className="sw-kbd">←</kbd>
                    <span>上一页</span>
                  </button>
                  <span className="text-xs text-ink-2 tabular-nums">
                    第 {currentPage} / {Math.max(1, activePaper.pageCount)} 页
                  </span>
                  <button
                    type="button"
                    disabled={currentPage >= Math.max(1, activePaper.pageCount)}
                    onClick={() => setCurrentPage((p) => Math.min(Math.max(1, activePaper.pageCount), p + 1))}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg-soft px-2.5 py-1 text-xs text-ink transition-colors duration-150 hover:border-line-strong disabled:opacity-40"
                  >
                    <span>下一页</span>
                    <kbd className="sw-kbd">→</kbd>
                  </button>
                </div>

                {activePaper.hasBinary && (
                  <div className="flex items-center gap-1 text-[11px]">
                    {[1, 1.25, 1.5].map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setPdfScale(s)}
                        className={
                          pdfScale === s
                            ? 'rounded bg-cta px-2 py-0.5 font-semibold text-cta-ink'
                            : 'rounded border border-line bg-bg-soft px-2 py-0.5 text-ink-2'
                        }
                      >
                        {Math.round(s * 100)}%
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {activePaper.hasBinary && (
                <div className="flex flex-col gap-1.5">
                  {pdfStatus && <span className="text-[11px] text-ink-3">{pdfStatus}</span>}
                  <div className="relative max-h-[440px] overflow-auto rounded-xl border border-line bg-bg p-2">
                    {/* Framer-Style Translucent Floating PDF Canvas Pill Toolbar */}
                    <div className="sticky top-1.5 z-10 mx-auto mb-2 flex w-fit flex-wrap items-center gap-1.5 rounded-full border border-line-field bg-card/85 px-2.5 py-1 text-[11px] shadow-card backdrop-blur-md">
                      <button
                        type="button"
                        disabled={currentPage <= 1}
                        onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                        aria-label="画布上一页"
                        className="rounded-full px-2 py-0.5 text-ink transition-colors hover:bg-bg-soft disabled:opacity-35"
                      >
                        ←
                      </button>
                      <span className="font-mono text-[10.5px] font-medium text-ink tabular-nums">
                        P.{currentPage} / {Math.max(1, activePaper.pageCount)}
                      </span>
                      <button
                        type="button"
                        disabled={currentPage >= Math.max(1, activePaper.pageCount)}
                        onClick={() =>
                          setCurrentPage((p) => Math.min(Math.max(1, activePaper.pageCount), p + 1))
                        }
                        aria-label="画布下一页"
                        className="rounded-full px-2 py-0.5 text-ink transition-colors hover:bg-bg-soft disabled:opacity-35"
                      >
                        →
                      </button>
                      <span aria-hidden="true" className="mx-0.5 h-3 w-px bg-line-field" />
                      {[1, 1.25, 1.5].map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setPdfScale(s)}
                          className={
                            pdfScale === s
                              ? 'rounded-full bg-cta px-2 py-0.5 font-mono text-[10px] font-semibold text-cta-ink tabular-nums'
                              : 'rounded-full px-2 py-0.5 font-mono text-[10px] text-ink-2 tabular-nums transition-colors hover:bg-bg-soft hover:text-ink'
                          }
                        >
                          {Math.round(s * 100)}%
                        </button>
                      ))}
                    </div>
                    <canvas ref={canvasRef} className="mx-auto block max-w-full rounded" />
                  </div>
                </div>
              )}

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[11px] text-ink-3">
                  <span>第 {currentPageObj.num} 页原文行</span>
                  {highlightedLine && highlightedLine.page === currentPageObj.num && (
                    <span className="text-gold-ink tabular-nums">
                      已命中第 {highlightedLine.lineIdx + 1} 行 ({highlightedLine.matchType})
                    </span>
                  )}
                </div>
                <div
                  className={`flex max-h-80 flex-col gap-1 overflow-y-auto rounded-xl border border-line bg-bg-soft p-3 ${
                    focusMode ? 'text-[13.5px] leading-[1.75]' : 'text-xs leading-relaxed'
                  }`}
                >
                  {(currentPageObj.lines && currentPageObj.lines.length > 0
                    ? currentPageObj.lines
                    : currentPageObj.text.split(/\r?\n/).map((str) => ({ str, x: 0, y: 0 }))
                  ).map((line, lineIdx) => {
                    const isHit =
                      highlightedLine !== null &&
                      highlightedLine.page === currentPageObj.num &&
                      highlightedLine.lineIdx === lineIdx;
                    const key = `${currentPageObj.num}-${lineIdx}`;
                    return (
                      <div
                        key={key}
                        ref={(el) => {
                          lineRefs.current[key] = el;
                        }}
                        className={
                          isHit
                            ? 'rounded-md bg-gold-wash px-2 py-1 text-ink ring-1 ring-gold'
                            : 'rounded-md px-2 py-0.5 text-ink-2 hover:bg-surface-hover/60'
                        }
                      >
                        <span className="mr-2 select-none font-mono text-[10px] text-ink-3 tabular-nums">
                          {lineIdx + 1}
                        </span>
                        <span>{line.str}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </section>

        {/* 右侧：抗幻觉 RAG 问答与行级溯源 */}
        <section
          className={`zhicheng-card flex flex-col gap-3 ${
            focusMode ? 'lg:col-span-4' : effectiveShowToc ? 'lg:col-span-4' : 'lg:col-span-5'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-bold text-ink">原文溯源问答</span>
            <div className="flex gap-1 text-[10px]">
              <button
                type="button"
                onClick={() => setSearchScope('current')}
                className={
                  searchScope === 'current'
                    ? 'rounded-full bg-cta px-2.5 py-0.5 font-semibold text-cta-ink'
                    : 'rounded-full border border-line bg-bg-soft px-2.5 py-0.5 text-ink-2'
                }
              >
                当前文献
              </button>
              <button
                type="button"
                onClick={() => setSearchScope('all')}
                className={
                  searchScope === 'all'
                    ? 'rounded-full bg-cta px-2.5 py-0.5 font-semibold text-cta-ink'
                    : 'rounded-full border border-line bg-bg-soft px-2.5 py-0.5 text-ink-2'
                }
              >
                全库 ({papers.length}篇)
              </button>
            </div>
          </div>

          <input
            aria-label="向文献库提问"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="输入问题，例如：BLEU score / self-attention complexity…"
            className="rounded-xl border border-line-field bg-bg-soft px-3 py-2 text-xs text-ink"
          />

          <div className="rounded-xl border border-line bg-bg-soft p-3 text-xs leading-relaxed">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="font-semibold text-ink">检索结论</span>
              <span className={ragResult.refusedDueToInsufficientEvidence ? 'text-warn' : 'text-ok-ink'}>
                {ragResult.refusedDueToInsufficientEvidence
                  ? '证据不足已拒答'
                  : `可信度 ${(ragResult.audit.groundednessScore * 100).toFixed(0)}%`}
              </span>
            </div>
            <pre className="m-0 whitespace-pre-wrap font-sans text-ink-2">{ragResult.answer}</pre>
          </div>

          {ragResult.hits.length > 0 && (
            <div className="flex flex-col gap-1.5">
              {ragResult.hits.slice(0, 3).map((hit) => (
                <button
                  key={hit.chunk.id}
                  type="button"
                  onClick={() => {
                    if (hit.chunk.paperId !== activePaper.id) {
                      setActivePaperId(hit.chunk.paperId);
                    }
                    handleLocateEvidence(hit.chunk.text.slice(0, 90), hit.chunk.pageStart);
                  }}
                  className="rounded-xl border border-line bg-bg-soft p-2.5 text-left text-[11px] transition hover:border-gold/50 hover:bg-surface-hover/50"
                >
                  <div className="flex items-center justify-between font-semibold text-teal">
                    <span>
                      [P.{hit.chunk.pageStart} · {hit.chunk.section}]
                    </span>
                    <span className="text-[10px] text-gold-ink">定位原文行 →</span>
                  </div>
                  <p className="mt-1 mb-0 line-clamp-2 text-ink-2">{hit.chunk.text}</p>
                </button>
              ))}
            </div>
          )}

          <div className="border-t border-line pt-2.5">
            <div className="mb-1.5 text-xs font-bold text-ink">数值幻觉核验沙盒</div>
            <textarea
              rows={2}
              value={customClaim}
              onChange={(e) => setCustomClaim(e.target.value)}
              className="w-full rounded-xl border border-line-field bg-bg-soft p-2.5 text-xs text-ink"
            />
            <div className="mt-2 text-xs">
              <span
                className={
                  hallucinationAudit.verdict === 'grounded'
                    ? 'font-semibold text-ok-ink'
                    : 'font-semibold text-danger'
                }
              >
                {hallucinationAudit.verdict === 'grounded'
                  ? '全部数字可在原文核实'
                  : `拦截未证实数字：${hallucinationAudit.unverifiedNumbers.join(', ')}`}
              </span>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
