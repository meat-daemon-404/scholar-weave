import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  BookOpenText,
  CloudUpload,
  ChevronDown,
  Files,
  LibraryBig,
  BookOpen,
  Copy,
  Check,
  Search,
  Trash2,
  GitCompare,
  BookMarked,
  ArrowLeftRight,
} from 'lucide-react';
import { PaperDetails, type ScanFeedback } from '../components/PaperDetails';
import { VersionComparison } from '../components/VersionComparison';
import '../styles/studio-tools.css';
import '../styles/paper-evidence.css';
import {
  DEMO_PAPER_V1,
  DEMO_PAPER_V7,
  comparePaperVersions,
  type DuplicateMatch,
} from '@scholarweave/research-engine';
import { fetchAndParseArxivPdf } from '../components/arxiv-pdf-loader';
import { BatchReceipt } from '../components/BatchReceipt';
import { importSummary, type ImportRow } from '../lib/use-paper-imports';
import { importLocalPaper } from '../lib/import-local-paper';
import { loadPdfBinary, loadPaperPages, type PaperColdPages } from '../lib/pdf-idb';
import { parsePdfBuffer } from '../lib/pdf-parser';
import { paperLabel, usePaperLabels } from '../lib/paper-labels';
import { useWorkspace } from '../lib/workspace-store';

function libraryMatch(text: string, search: string) {
  if (!search) return text;
  const start = text.toLowerCase().indexOf(search);
  const match = text.slice(start, start + search.length);
  if (start < 0 || match.toLowerCase() !== search) return text;
  return (
    <>
      {text.slice(0, start)}
      <mark>{match}</mark>
      {text.slice(start + search.length)}
    </>
  );
}

function buildBibtexEntry(paper: {
  id: string;
  title: string;
  arxivId?: string;
  year?: number;
}): string {
  const year =
    paper.year ?? paper.arxivId?.match(/^(\d\d)/)?.[1]?.replace(/^(\d\d)$/, '20$1') ?? '';
  const slug =
    paper.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .join('') ||
    paper.id.replace(/[^a-z0-9]/gi, '').slice(0, 12) ||
    'paper';
  const citeKey = `${slug}${year}`;
  const cleanTitle = paper.title.replace(/[{}]/g, '');
  const lines = [
    `@article{${citeKey},`,
    `  title = {${cleanTitle}},`,
    ...(year ? [`  year = {${year}},`] : []),
  ];
  if (paper.arxivId) {
    lines.push(`  eprint = {${paper.arxivId}},`);
    lines.push(`  archivePrefix = {arXiv},`);
    lines.push(`  url = {https://arxiv.org/abs/${paper.arxivId}},`);
  }
  lines.push('}');
  return lines.join('\n');
}

// Native selects clip the end of long titles. Keep the distinguishing suffix
// visible and the complete text available without hover or opening a picker.
function PairTitles({ a, b, library = false }: { a: string; b: string; library?: boolean }) {
  return (
    <details className="version-identity">
      <summary aria-label="查看两份文献的完整标题">
        <span>
          <b>{library ? '库内' : 'A'}</b>
          <span>
            <bdi>{a}</bdi>
          </span>
        </span>
        <ChevronDown size={15} aria-hidden />
        <span>
          <b>{library ? '新上传' : 'B'}</b>
          <span>
            <bdi>{b}</bdi>
          </span>
        </span>
      </summary>
      <p>
        <strong>{library ? '库内' : '基准 A'}</strong> <bdi>{a}</bdi>
      </p>
      <p>
        <strong>{library ? '新上传' : '目标 B'}</strong> <bdi>{b}</bdi>
      </p>
    </details>
  );
}

export function IngestDedupPage({
  onAsk,
}: { onAsk?: (paperId: string, page: number, text: string) => void } = {}) {
  const {
    papers,
    activePaper,
    comparison,
    setComparison,
    activePaperId,
    setActivePaperId,
    setStudioTab,
    setActiveCitationTarget,
    addPaper,
    removePaper,
  } = useWorkspace();

  const [activeTab, setActiveTab] = useState<'library' | 'dedup' | 'ocr' | 'textbook' | 'extract'>(
    comparison ? 'dedup' : 'library',
  );
  const labels = usePaperLabels(papers);
  const root = useRef<HTMLDivElement>(null);
  const origin = useRef<string | null>(null);
  // Buttons inside the library unmount on comparison. Restore by source ID,
  // not by row position: a search can change which rows are visible.
  useLayoutEffect(() => {
    if (!origin.current || !root.current) return;
    const el = root.current;
    if (activeTab === 'dedup') {
      el.querySelector('select')?.focus({ preventScroll: true });
      el.querySelector('.sw-segmented')?.scrollIntoView({ block: 'start', behavior: 'instant' });
      return;
    }
    if (activeTab === 'library') {
      const back = Array.from(el.querySelectorAll<HTMLButtonElement>('[data-compare-origin]')).find(
        (node) => node.dataset.compareOrigin === origin.current,
      );
      back?.focus({ preventScroll: true });
      back?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
    origin.current = null;
  }, [activeTab]);
  const [paperAId, setPaperAId] = useState<string>(comparison?.[0] ?? DEMO_PAPER_V1.id);
  const [paperBId, setPaperBId] = useState<string>(comparison?.[1] ?? DEMO_PAPER_V7.id);
  useEffect(() => {
    if (!comparison) return;
    queueMicrotask(() => {
      setPaperAId(comparison[0]);
      setPaperBId(comparison[1]);
      setActiveTab('dedup');
      setComparison(undefined);
    });
  }, [comparison, setComparison]);
  const [uploadStatus, setStatus] = useState('');
  const [batch, setBatch] = useState<ImportRow[]>();
  const picker = useRef<HTMLInputElement>(null);
  function setUploadStatus(message: string) {
    setBatch(undefined);
    setStatus(message);
  }
  const [scanFeedback, setScanFeedback] = useState<ScanFeedback | null>(null);
  const [filter, setFilter] = useState('');
  const librarySearch = useRef<HTMLInputElement>(null);
  const search = filter.trim().toLowerCase();
  const matching = search
    ? papers.filter((p) => [p.title, p.arxivId, p.year].join(' ').toLowerCase().includes(search))
    : papers;
  const [dragging, setDragging] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [copiedBibtexId, setCopiedBibtexId] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  async function handleCopyBibtex(paper: {
    id: string;
    title: string;
    arxivId?: string;
    year?: number;
  }) {
    const bib = buildBibtexEntry(paper);
    try {
      await navigator.clipboard.writeText(bib);
    } catch {
      setCopiedBibtexId(null);
      setUploadStatus('未能复制 BibTeX，请允许浏览器写入剪贴板后重试。');
      return;
    }
    setCopiedBibtexId(paper.id);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      setCopiedBibtexId((prev) => (prev === paper.id ? null : prev));
    }, 1800);
  }
  const [suggestion, setLastDuplicate] = useState<{
    newPaperId: string;
    newPaperTitle: string;
    match: DuplicateMatch;
  } | null>(null);
  const lastDuplicate =
    suggestion &&
    papers.some((p) => p.id === suggestion.newPaperId) &&
    papers.some((p) => p.id === suggestion.match.existingId)
      ? suggestion
      : null;
  const [lastPreview, setParsedPreview] = useState<{
    paperId: string;
    title: string;
    pageCount: number;
    mathLines: number;
    ocrPagesRun: number;
    chunksCount: number;
    outlineCount: number;
    captionsCount: number;
    sampleText: string;
  } | null>(null);

  const parsedPreview = papers.some((p) => p.id === lastPreview?.paperId) ? lastPreview : null;

  const paperA = useMemo(
    () => papers.find((p) => p.id === paperAId) ?? papers[1] ?? papers[0]!,
    [papers, paperAId],
  );
  const paperB = useMemo(
    () => papers.find((p) => p.id === paperBId) ?? papers[0]!,
    [papers, paperBId],
  );

  // A swap only changes presentation. A different pair or retry starts a
  // fresh request: undefined = pending, null = a completed read with no text.
  const [first, second] =
    activeTab === 'dedup' && paperA.id !== paperB.id
      ? [paperA, paperB]
          .filter((p) => !p.pages)
          .map((p) => p.id)
          .sort()
      : [];
  const pair = useMemo(() => ({ first, second }), [first, second]);
  const [retry, setRetry] = useState<{ pair: typeof pair }>();
  const request = useMemo(() => ({ ...pair, retrying: retry?.pair === pair }), [pair, retry]);
  type PageMap = Partial<Record<string, PaperColdPages | null>>;
  const [read, setRead] = useState<{ request: typeof request; pages: PageMap }>();
  const texts = read?.request === request ? read.pages : undefined;
  const retryFocus = useRef(false);
  useEffect(() => {
    let stale = false;
    for (const id of [request.first, request.second]) {
      if (!id) continue;
      void loadPaperPages(id)
        .catch(() => null)
        .then((doc) => {
          if (stale) return;
          setRead((prev) => ({
            request,
            pages: { ...(prev?.request === request ? prev.pages : {}), [id]: doc },
          }));
        });
    }
    return () => {
      stale = true;
    };
  }, [request]);
  const sides = [paperA, paperB].map((paper, i) => ({
    label: i === 0 ? 'A' : 'B',
    pages: paper.pages ?? texts?.[paper.id]?.pages,
    missing: !paper.pages && texts?.[paper.id] === null,
  }));
  const waiting = sides.some((s) => !s.pages && !s.missing);
  const unavailable = sides
    .filter((s) => s.missing)
    .map((s) => s.label)
    .join('、');

  const dedup = useMemo(() => {
    if (activeTab !== 'dedup' || paperA.id === paperB.id) return null;
    const a = paperA.pages ? paperA : texts?.[paperA.id];
    const b = paperB.pages ? paperB : texts?.[paperB.id];
    if (!a || !b) return null;
    return comparePaperVersions({ ...paperA, ...a }, { ...paperB, ...b });
  }, [activeTab, paperA, paperB, texts]);
  useLayoutEffect(() => {
    if (!retryFocus.current) return;
    if (!request.retrying) {
      retryFocus.current = false;
      return;
    }
    if (waiting) return;
    retryFocus.current = false;
    if (dedup && document.activeElement === document.body) {
      const result = root.current?.querySelector<HTMLElement>('.ingest-compare');
      result?.focus({ preventScroll: true });
      result?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    }
  }, [request, waiting, dedup]);

  async function retryPage(page: number) {
    if (isParsing || !activePaper.pages) return;
    const update = (state: ScanFeedback['state'], message: string) =>
      setScanFeedback({ paperId: activePaper.id, page, state, message });
    setIsParsing(true);
    update('busy', '正在读取本地原件…');
    try {
      const raw = await loadPdfBinary(activePaper.id);
      if (!raw) throw new Error('未读到本地原件。点击页码检查原件，或重新导入 PDF。');
      const result = await parsePdfBuffer(raw, {
        retry: { page, previous: activePaper.pages },
        onProgress: (message) =>
          update('busy', message.startsWith('OCR ') ? '正在本地识别英文…' : message),
      });
      if (result.pages[page - 1]?.ocrStatus === 'low-quality')
        throw new Error('本次识别质量较低，保留原内容。请打开原件逐项核对。');
      if (result.pages[page - 1]?.ocrStatus === 'failed')
        throw new Error('识别失败，已保留原内容。请检查原页或稍后重试。');
      if (result.pages[page - 1]?.ocrStatus !== 'recognized')
        throw new Error('未识别到文字，已保留原内容。请核对原页。');
      update('busy', '正在更新检索索引…');
      await addPaper(
        {
          ...activePaper,
          pages: result.pages,
          outline: result.bookmarks,
          text: result.fullText,
          ocrPagesRun: result.ocrPagesRun,
          mathLines: result.mathLines,
        },
        result.storageBuf,
      );
      update('done', '文字和检索索引已更新，读数仍需核对。');
    } catch (e) {
      update('error', e instanceof Error ? e.message : '识别失败，请稍后重试');
    } finally {
      setIsParsing(false);
    }
  }

  async function handlePdfUpload(fileList: FileList | null) {
    if (isParsing || !fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    const results: ImportRow[] = [];
    let receipt = '';
    setBatch(undefined);
    setIsParsing(true);
    setLastDuplicate(null);
    setParsedPreview(null);
    try {
      // A rejected file is a row in the receipt, not the end of the queue.
      for (const [index, file] of files.entries()) {
        const name = file.name;
        if (file.type !== 'application/pdf' && !/\.pdf$/i.test(name)) {
          results.push({
            name,
            result: '跳过',
            detail: '这里只支持 PDF 文件。CSV 文件请从制图页导入。',
          });
          continue;
        }
        const progress = (message: string) =>
          setStatus(
            files.length > 1
              ? '文件 ' + (index + 1) + ' / ' + files.length + ' · ' + message.replace(name, 'PDF')
              : message,
          );
        progress('正在读取 ' + name + '…');
        try {
          const { paper, duplicate, parsed, notice } = await importLocalPaper(
            file,
            addPaper,
            progress,
          );
          setFilter('');
          if (duplicate) {
            setLastDuplicate({
              newPaperId: paper.id,
              newPaperTitle: paper.title,
              match: duplicate,
            });
            setPaperAId(duplicate.existingId);
            setPaperBId(paper.id);
          }

          setParsedPreview({
            paperId: paper.id,
            title: paper.title,
            pageCount: parsed.numPages,
            mathLines: parsed.mathLines,
            ocrPagesRun: parsed.ocrPagesRun,
            chunksCount: paper.chunks.length,
            outlineCount: paper.outline.length,
            captionsCount: paper.captions.length,
            sampleText: parsed.pages
              .slice(0, 3)
              .map((p) => `[第 ${p.num} 页]\n${p.text.slice(0, 480)}`)
              .join('\n\n'),
          });

          // Keep the last successful preview and surface OCR limitations even
          // when the detailed metadata lives behind the receipt.
          receipt =
            '已入库 · ' + parsed.numPages + ' 页' + notice + (duplicate ? ' · 疑似重复文献' : '');
          results.push({
            name,
            result: '已入库',
            detail:
              `「${paper.title}」：共 ${parsed.numPages} 页 · 分层切片 ${paper.chunks.length} 块 · 目录 ${paper.outline.length} 项 · 公式行 ${parsed.mathLines}${parsed.ocrPagesRun ? ` · 本地 OCR ${parsed.ocrPagesRun} 页` : ''}${notice}` +
              (duplicate ? ' · 疑似重复文献' : ''),
            warning: !!(notice || duplicate),
          });
        } catch (err) {
          results.push({
            name,
            result: '失败',
            detail: err instanceof Error ? err.message : String(err),
          });
        }
      }
      const single = results.length === 1 ? results[0] : undefined;
      setStatus(single ? receipt || single.detail : importSummary(results));
      setBatch(results);
    } finally {
      setIsParsing(false);
    }
  }

  async function handleLoadRealArxivPdf(arxivId: string, title: string) {
    setIsParsing(true);
    setLastDuplicate(null);
    try {
      const loaded = await fetchAndParseArxivPdf(arxivId, {
        title,
        onProgress: (msg) => setUploadStatus(msg),
      });
      const { paper, duplicate } = await addPaper(loaded.paperInput, loaded.storageBuf);
      setFilter('');

      if (duplicate) {
        setLastDuplicate({
          newPaperId: paper.id,
          newPaperTitle: paper.title,
          match: duplicate,
        });
        setPaperAId(duplicate.existingId);
        setPaperBId(paper.id);
      }

      setParsedPreview({
        paperId: paper.id,
        title: paper.title,
        pageCount: loaded.numPages,
        mathLines: loaded.mathLines,
        ocrPagesRun: 0,
        chunksCount: paper.chunks.length,
        outlineCount: paper.outline.length,
        captionsCount: paper.captions.length,
        sampleText: (paper.pages ?? [])
          .slice(0, 3)
          .map((p) => `[第 ${p.num} 页]\n${p.text.slice(0, 480)}`)
          .join('\n\n'),
      });

      setUploadStatus(
        `已实时载入真实 arXiv 原件「${paper.title}」：共 ${loaded.numPages} 页 · 分层切片 ${paper.chunks.length} 块 · 目录 ${paper.outline.length} 项 · 公式行 ${loaded.mathLines}，可直接打开 PDF.js 原件画布精读！`,
      );
    } catch (err) {
      setUploadStatus(`arXiv 原件载入失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsParsing(false);
    }
  }

  async function handleKeepRecommended() {
    if (!lastDuplicate) return;
    const keepId = lastDuplicate.match.diff.recommendedKeepId;
    const dropId =
      keepId === lastDuplicate.newPaperId
        ? lastDuplicate.match.existingId
        : lastDuplicate.newPaperId;
    const keep = papers.find((p) => p.id === keepId);
    const drop = papers.find((p) => p.id === dropId);
    if (!keep || !drop || keepId === dropId) {
      setLastDuplicate(null);
      return;
    }
    if (
      !window.confirm(
        `保留《${paperLabel(labels, keep.id, keep.title)}》(${keep.pageCount} 页)\n移至回收站《${paperLabel(labels, drop.id, drop.title)}》(${drop.pageCount} 页)\n取消可保留两份。`,
      )
    )
      return;
    await removePaper(dropId);
    setActivePaperId(keepId);
    setLastDuplicate(null);
    setUploadStatus('已保留推荐版本，另一份已移至回收站。');
  }

  return (
    <div ref={root} className="ingest-view sw-enter flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="sw-segmented" role="group" aria-label="文献库与解析">
          {[
            { id: 'library', label: `文献库 (${papers.length})`, short: '文献库' },
            { id: 'dedup', label: '跨版本对比', short: '版本' },
            { id: 'ocr', label: '扫描件 OCR', short: '扫描' },
            { id: 'extract', label: '表格与公式', short: '表与公式' },
            { id: 'textbook', label: '长教材切分', short: '切分' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              aria-label={tab.label}
              data-active={activeTab === tab.id}
              aria-pressed={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id as typeof activeTab)}
              className="sw-segmented-btn"
            >
              <span className="tab-long">{tab.label}</span>
              <span className="tab-short">{tab.short}</span>
            </button>
          ))}
        </div>
      </div>

      {activeTab === 'library' && (
        <div className="flex flex-col gap-4">
          <section className="ingest-import flex flex-col gap-3">
            <div className="ingest-entry">
              <label
                className="ingest-drop"
                data-drag={dragging}
                aria-busy={isParsing}
                onDragOver={(event) => {
                  if (!event.dataTransfer.types.includes('Files')) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = isParsing ? 'none' : 'copy';
                  if (!isParsing) setDragging(true);
                }}
                onDragLeave={(event) => {
                  if (!(
                    event.relatedTarget instanceof Node &&
                    event.currentTarget.contains(event.relatedTarget)
                  ))
                    setDragging(false);
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  setDragging(false);
                  void handlePdfUpload(event.dataTransfer.files);
                }}
              >
                <span className="ingest-emblem">
                  <CloudUpload size={28} strokeWidth={1.65} aria-hidden />
                </span>
                <span>
                  <strong>
                    {isParsing
                      ? '正在解析文档…'
                      : dragging
                        ? '松开以导入 PDF'
                        : '点击选择或拖入 PDF'}
                  </strong>
                  <small>
                    支持多选<span>，自动识别目录、公式、扫描页和相似版本</span>
                  </small>
                </span>
                <input
                  type="file"
                  ref={picker}
                  aria-label="上传本地 PDF"
                  accept=".pdf,application/pdf"
                  multiple
                  disabled={isParsing}
                  onChange={(e) => {
                    void handlePdfUpload(e.target.files);
                    e.currentTarget.value = '';
                  }}
                  className="sr-only"
                />
              </label>
              <div className="ingest-example flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold text-ink">
                  <BookOpenText size={16} aria-hidden />
                  Transformer 原件
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isParsing}
                    onClick={() =>
                      void handleLoadRealArxivPdf(
                        '1706.03762v7',
                        'Attention Is All You Need (1706.03762v7 · 真实原件)',
                      )
                    }
                    className="rounded-lg bg-cta px-3 py-1.5 text-xs font-semibold text-cta-ink transition-all duration-150 hover:bg-cta-hover active:scale-[0.985] disabled:opacity-50"
                  >
                    <ArrowDownToLine size={14} aria-hidden />
                    载入 v7 · 15 页
                  </button>
                  <button
                    type="button"
                    disabled={isParsing}
                    onClick={() =>
                      void handleLoadRealArxivPdf(
                        '1706.03762v1',
                        'Attention Is All You Need (1706.03762v1 · 旧版原件)',
                      )
                    }
                    className="rounded-lg border border-line-field bg-bg-soft px-3 py-1.5 text-xs font-medium text-ink transition-all duration-150 hover:border-line-strong hover:bg-surface-hover active:scale-[0.985] disabled:opacity-50"
                  >
                    <ArrowDownToLine size={14} aria-hidden />
                    载入 v1 对比
                  </button>
                </div>
              </div>
            </div>
            {batch ? (
              <BatchReceipt
                batch={batch}
                busyMsg={uploadStatus}
                pdfOnly
                chooseFiles={() => picker.current?.click()}
                dismiss={() => setUploadStatus('')}
              />
            ) : (
              uploadStatus && (
                <p role="status" className="ingest-status">
                  {uploadStatus}
                </p>
              )
            )}

            {lastDuplicate && (
              <section className="ingest-pair" aria-label="疑似重复文献">
                <div className="pair-heading">
                  <strong>疑似重复文献</strong>
                  <span>
                    {lastDuplicate.match.diff.sampled ? '抽样' : '文本'}相似度{' '}
                    <b>{(lastDuplicate.match.diff.textSimilarity * 100).toFixed(1)}%</b>
                  </span>
                </div>
                <PairTitles
                  library
                  a={paperLabel(
                    labels,
                    lastDuplicate.match.existingId,
                    lastDuplicate.match.existingTitle,
                  )}
                  b={paperLabel(labels, lastDuplicate.newPaperId, lastDuplicate.newPaperTitle)}
                />
                <p>
                  {lastDuplicate.match.diff.reason === 'arxiv_base_match'
                    ? 'arXiv 编号相同'
                    : lastDuplicate.match.diff.reason === 'title_similarity'
                      ? '标题高相似度'
                      : '部分正文重合'}
                  {' · '}新增 {lastDuplicate.match.diff.summary.addedParagraphs} 段 · 修订{' '}
                  {lastDuplicate.match.diff.summary.modifiedParagraphs} 段
                </p>
                <div className="pair-actions">
                  <button
                    type="button"
                    data-compare-origin="suggestion"
                    onClick={() => {
                      origin.current = 'suggestion';
                      setPaperAId(lastDuplicate.match.existingId);
                      setPaperBId(lastDuplicate.newPaperId);
                      setActiveTab('dedup');
                    }}
                  >
                    <GitCompare size={15} aria-hidden />
                    查看详细差异
                  </button>
                  <button type="button" onClick={() => void handleKeepRecommended()}>
                    保留推荐版本
                  </button>
                </div>
              </section>
            )}

            {parsedPreview && (
              <div className="rounded-xl border border-line bg-bg-soft p-3 text-xs">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-ink">
                    最新解析结果：{parsedPreview.title}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="text-ink-3">
                      {parsedPreview.pageCount} 页 · {parsedPreview.chunksCount} 切片 ·{' '}
                      {parsedPreview.outlineCount} 目录 · {parsedPreview.captionsCount} 图表
                    </span>
                    <button
                      type="button"
                      data-reader-return="文献与版本"
                      onClick={() => {
                        setActivePaperId(parsedPreview.paperId);
                        setActiveCitationTarget(null);
                        setStudioTab('reader');
                      }}
                      className="rounded-lg bg-cta px-2.5 py-1 text-[11px] font-semibold text-cta-ink transition-all duration-150 hover:bg-cta-hover active:scale-[0.985]"
                    >
                      在精读器打开原件
                    </button>
                  </div>
                </div>
                <details className="ingest-preview">
                  <summary>查看解析文本</summary>
                  <pre className="m-0 max-h-56 overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-card p-2.5 font-sans text-[11px] text-ink-2">
                    {parsedPreview.sampleText}
                  </pre>
                </details>
              </div>
            )}
          </section>

          <section className="ingest-library flex flex-col gap-3">
            <div className="library-heading">
              <h2>
                <LibraryBig size={17} aria-hidden />
                {papers.every((p) => p.source === 'demo') ? '示例文献' : '工作区文献库'}{' '}
                <small aria-live="polite" aria-atomic="true">
                  {search ? matching.length + ' / ' : ''}
                  {papers.length} 篇
                </small>
              </h2>
              <label className="library-filter">
                <Search size={15} aria-hidden />
                <input
                  type="search"
                  value={filter}
                  placeholder="标题、编号或年份"
                  aria-label="筛选文献库"
                  ref={librarySearch}
                  onChange={(e) => setFilter(e.target.value)}
                />
              </label>
            </div>
            {!matching.length && (
              <div className="library-empty" role="status">
                没有匹配的文献
                <button
                  type="button"
                  onClick={() => {
                    setFilter('');
                    librarySearch.current?.focus({ preventScroll: true });
                  }}
                >
                  清除筛选
                </button>
              </div>
            )}
            <div className="library-list">
              {matching.map((p) => {
                const isActive = p.id === activePaperId;
                return (
                  <div
                    key={p.id}
                    data-current={isActive}
                    className="ingest-item"
                    role="group"
                    aria-label={p.title}
                  >
                    <span className="ingest-file">
                      {p.source === 'demo' ? (
                        <BookMarked size={20} aria-hidden />
                      ) : (
                        <Files size={20} aria-hidden />
                      )}
                    </span>
                    <div className="ingest-info min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="ingest-title">
                          {libraryMatch(p.title.replace(/^示例节选 · /, ''), search)}
                        </span>
                        {p.arxivId && (
                          <span className="ingest-identifier">
                            {libraryMatch(p.arxivId, search)}
                          </span>
                        )}
                        {p.hasBinary && (
                          <span className="rounded bg-ok-wash/50 px-1.5 py-0.5 text-[10px] text-ok-ink">
                            PDF 原件可渲染
                          </span>
                        )}
                        {p.ocrPagesRun > 0 && (
                          <span className="rounded bg-card px-1.5 py-0.5 text-[10px] text-teal">
                            OCR {p.ocrPagesRun} 页
                          </span>
                        )}
                        {p.source === 'arxiv' && (
                          <span className="rounded bg-card px-1.5 py-0.5 text-[10px] text-ink-2">
                            arXiv 导入
                          </span>
                        )}
                      </div>
                      <div className="ingest-meta">
                        {p.year && !p.title.includes(String(p.year)) && (
                          <span>{libraryMatch(String(p.year), search)}</span>
                        )}
                        <span>
                          {p.pageCount} {p.source === 'demo' ? '段节选' : '页'}
                        </span>
                        <span>{p.chunks.length} 语义切片</span>
                        {p.outline.length > 0 && <span>{p.outline.length} 目录节点</span>}
                        {p.captions.length > 0 && <span>{p.captions.length} 图表题注</span>}
                        {p.mathLines > 0 && <span>{p.mathLines} 公式段</span>}
                      </div>
                    </div>
                    <div className="ingest-actions">
                      <button
                        type="button"
                        data-reader-return="文献与版本"
                        onClick={() => {
                          setActivePaperId(p.id);
                          setActiveCitationTarget(null);
                          setStudioTab('reader');
                        }}
                      >
                        <BookOpen size={15} aria-hidden />
                        打开精读
                      </button>
                      <button
                        type="button"
                        data-compare-origin={p.id}
                        onClick={() => {
                          origin.current = p.id;
                          if (p.id === paperA.id)
                            setPaperAId(papers.find((x) => x.id !== p.id)?.id ?? p.id);
                          setPaperBId(p.id);
                          setActiveTab('dedup');
                        }}
                      >
                        <GitCompare size={15} aria-hidden />
                        版本对比
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopyBibtex(p)}
                        className="copy-cite"
                        title={copiedBibtexId === p.id ? '已复制' : '复制 BibTeX'}
                      >
                        {copiedBibtexId === p.id ? (
                          <Check size={15} aria-hidden />
                        ) : (
                          <Copy size={15} aria-hidden />
                        )}
                        <span>{copiedBibtexId === p.id ? '已复制 ✓' : '复制 BibTeX'}</span>
                      </button>
                      {papers.length > 1 && (
                        <button
                          type="button"
                          className="remove-paper"
                          title="移除"
                          onClick={() => {
                            if (
                              p.source === 'demo' ||
                              window.confirm(`将《${p.title}》移至回收站？`)
                            )
                              void removePaper(p.id);
                          }}
                        >
                          <Trash2 size={15} aria-hidden />
                          <span>移除</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {activeTab === 'dedup' && (
        <section
          tabIndex={-1}
          aria-label="跨版本对比工作区"
          className="ingest-compare flex flex-col gap-3"
        >
          <div className="version-selectors">
            <label className="flex flex-col gap-1 text-xs text-ink-2">
              <span>
                文献 A · 基准版本 <b>{paperA.arxivId?.match(/v\d+$/)?.[0]}</b>
              </span>
              <select
                title={paperA.title}
                value={paperA.id}
                onChange={(e) => setPaperAId(e.target.value)}
                className="rounded-xl border border-line-field bg-bg-soft px-3 py-2 text-xs text-ink"
              >
                {papers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {paperLabel(labels, p.id, p.title)}{' '}
                    {p.arxivId && !p.title.includes(p.arxivId) ? `(${p.arxivId})` : ''}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="swap-papers"
              aria-label="交换对比版本"
              title="交换对比版本"
              disabled={paperA.id === paperB.id}
              onClick={() => {
                setPaperAId(paperB.id);
                setPaperBId(paperA.id);
              }}
            >
              <ArrowLeftRight size={17} aria-hidden />
            </button>
            <label className="flex flex-col gap-1 text-xs text-ink-2">
              <span>
                文献 B · 目标版本 <b>{paperB.arxivId?.match(/v\d+$/)?.[0]}</b>
              </span>
              <select
                title={paperB.title}
                value={paperB.id}
                onChange={(e) => setPaperBId(e.target.value)}
                className="rounded-xl border border-line-field bg-bg-soft px-3 py-2 text-xs text-ink"
              >
                {papers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {paperLabel(labels, p.id, p.title)}{' '}
                    {p.arxivId && !p.title.includes(p.arxivId) ? `(${p.arxivId})` : ''}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {paperA.id !== paperB.id &&
            (labels.has(paperA.id) ||
              labels.has(paperB.id) ||
              paperA.title.length > 20 ||
              paperB.title.length > 20) && (
              <PairTitles
                a={paperLabel(labels, paperA.id, paperA.title)}
                b={paperLabel(labels, paperB.id, paperB.title)}
              />
            )}
          {dedup ? (
            <VersionComparison
              key={JSON.stringify([paperA.id, paperB.id].sort())}
              result={dedup}
              paperA={paperA}
              paperB={paperB}
            />
          ) : (
            <div role="status" className="ingest-status comparison-message">
              {papers.length === 1 ? (
                <>
                  <GitCompare size={26} aria-hidden />
                  <strong>还需要一份文献</strong>
                  <span>已选《{paperA.title}》。导入另一版 PDF 后，可以逐段核对改动。</span>
                  <button type="button" onClick={() => setActiveTab('library')}>
                    回文献库导入
                  </button>
                </>
              ) : paperA.id === paperB.id ? (
                '请选择两个不同的版本。'
              ) : (
                <div className="version-read">
                  <strong>
                    {waiting ? '正在读取本机全文' : '未读到文献 ' + unavailable + ' 的全文'}
                  </strong>
                  <div className="version-read-pair">
                    {sides.map((side) => (
                      <span key={side.label} data-missing={side.missing}>
                        <b>{side.label}</b>{' '}
                        {side.missing ? '未读到' : side.pages ? '已读取' : '读取中'}
                      </span>
                    ))}
                  </div>
                  {!waiting && <span>请重试，或回到文献库重新导入原件。</span>}
                  {(!waiting || request.retrying) && (
                    <button
                      type="button"
                      aria-disabled={waiting}
                      onClick={(e) => {
                        if (waiting) return;
                        retryFocus.current = document.activeElement === e.currentTarget;
                        setRetry({ pair });
                      }}
                    >
                      {waiting ? '正在重读…' : '重新读取'}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {activeTab !== 'library' && activeTab !== 'dedup' && (
        <PaperDetails
          key={activeTab + '-' + activePaper.id}
          tab={activeTab}
          busy={isParsing}
          feedback={scanFeedback?.paperId === activePaper.id ? scanFeedback : null}
          retry={retryPage}
          onAsk={onAsk}
        />
      )}
    </div>
  );
}
