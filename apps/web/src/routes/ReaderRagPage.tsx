import { paperLabel, usePaperLabels } from '../lib/paper-labels';
import { checkPaper, type PaperCheck } from '../lib/inspect-paper';
import {
  type KeyboardEvent as ReactKeyboardEvent,
  useDeferredValue,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  inlineCitationMatches,
  answerQuestionFromCorpus,
  buildBidirectionalIndex,
  citationNumbers,
  locateLine,
  readerParagraphs,
  verifyClaimAgainstSources,
  type LineLocateResult,
  type PdfPage,
  type ReaderParagraph,
} from '@scholarweave/research-engine';
import {
  BookOpenText,
  ListTree,
  Focus,
  ChevronLeft,
  ChevronRight,
  Languages,
  ScanSearch,
  ScanText,
} from 'lucide-react';
import { ParallelReader } from '../components/ParallelReader';
import { ReaderChapters } from '../components/ReaderChapters';
import { ReaderExport } from '../components/ReaderExport';
import { ReaderType } from '../components/ReaderType';
import { readStyle } from '../lib/reading-style';
import { ReaderPageJump } from '../components/ReaderPageJump';
import {
  chapterLinks,
  correspondingMeasure,
  createReadingPosition,
  headingMatches,
} from '../lib/reading-links';
import { sampleTranslation } from '../lib/sample-translations';
import type { EvidenceRef } from '../components/AnswerView';
import { fetchAndParseArxivPdf } from '../components/arxiv-pdf-loader';
import {
  TRANSLATION_BATCH_SIZE,
  translateAcademicBlocks,
  createTranslationSession,
  splitTranslationText,
  translationAvailable,
  translationTarget,
} from '../lib/academic-translation';
import { loadPaperPages } from '../lib/pdf-idb';
import { literalSpan, originalLines, referenceHit } from '../lib/pdf-focus';
import { PdfRecovery } from '../components/PdfRecovery';
import { PdfOriginal } from '../components/PdfOriginal';
import { usePdfDocument } from '../lib/use-pdf-document';
import {
  useLibrary,
  useRuntime,
  useStudioUi,
  type CitationTarget,
  type WorkspacePaper,
} from '../lib/workspace-store';
import '../styles/evidence.css';
import '../styles/reader.css';

const buttonClass =
  'rounded-lg border border-line-field bg-bg-soft px-2.5 py-1.5 text-xs text-ink hover:border-teal disabled:opacity-50';

function pagesFromText(text: string): PdfPage[] {
  if (!text.trim()) return [];
  return text.split('\f').map((pageText, index) => ({
    num: index + 1,
    text: pageText,
    lines: pageText.split(/\r?\n/).map((str) => ({ str, x: 0, y: 0 })),
  }));
}

type ScrollTarget =
  | { kind: 'paragraph' | 'reference' | 'translation'; index: number }
  | { kind: 'chapter'; index: string };

// Chat supplies the evidence number, but graph and table links only have a position.
interface ReaderEvidence {
  target: CitationTarget & Partial<Pick<EvidenceRef, 'evidenceId' | 'original'>>;
  line: LineLocateResult | null;
  local?: boolean;
}

// The locator may match only a prefix. Mark words only if the entire supplied
// excerpt occurs verbatim, never reconstructing text from a model response.
function markExcerpt(line: string, snippet: string) {
  const match = literalSpan(line, snippet);
  if (!match) return line;
  const { start, end } = match;
  // Keep short measurements on one line without adding a unit from the
  // report or expanding the literal evidence mark beyond the cited number.
  const unit = /^[+−-]?\d{1,10}(?:[.,]\d{1,8})?$/.test(snippet)
    ? line
        .slice(end)
        .match(
          /^[ \t\u00a0\u202f]{0,3}(?:[%‰％]|(?:ms|µs|μs|ns|s|min|hours?|days?|[kMG]?Hz|[KMGT]?B|BLEU)(?![\w/]))/,
        )?.[0]
    : undefined;
  if (unit)
    return (
      <>
        {line.slice(0, start)}
        <span className="reader-measure">
          <mark>{line.slice(start, end)}</mark>
          {unit}
        </span>
        {line.slice(end + unit.length)}
      </>
    );
  return (
    <>
      {line.slice(0, start)}
      <mark>{line.slice(start, end)}</mark>
      {line.slice(end)}
    </>
  );
}

// Keep the paragraph heading when possible. On narrow screens the two marks
// are stacked; if they cannot fit together the original is authoritative.
function paragraphTop(paragraph: HTMLElement, height: number) {
  const top = paragraph.getBoundingClientRect().top;
  const source = paragraph.querySelector('.parallel-source mark')?.getBoundingClientRect();
  if (!source) return top;
  const translation = paragraph
    .querySelector('.parallel-translation mark')
    ?.getBoundingClientRect();
  const start = Math.min(source.top, translation?.top ?? source.top);
  const end = Math.max(source.bottom, translation?.bottom ?? source.bottom);
  const spare = height - (end - start);
  if (spare < 0) return Math.max(top, source.top - Math.max(0, (height - source.height) / 2));
  return Math.max(top, end - height + Math.min(12, spare / 2));
}

function textOrigin(paper: WorkspacePaper, page?: PdfPage) {
  if (paper.source === 'demo') return '示例节选 · 非原件';
  if (!paper.hasBinary)
    return paper.source === 'arxiv' ? 'arXiv 摘要 · 非原件' : '导入文本 · 非原件';
  if (page?.ocrStatus === 'recognized') return 'OCR 识别文本 · 请对照原件';
  if (page?.ocrStatus === 'failed') return 'OCR 识别失败 · 可在「文献」重试';
  if (page?.ocrStatus === 'pending') return '等待补充识别';
  if (page?.ocrStatus === 'blank') return '正文区空白 · 已跳过识别';
  if (page?.ocrStatus === 'low-quality') return 'OCR 质量较低 · 仅供人工核对';
  if (page?.ocrStatus === 'empty') return 'OCR 未检测到文字';
  return 'PDF 提取文本';
}

const lineHelp = '上下键逐行浏览，Home / End 到首尾行，回车在原页定位';

function moveLineFocus(event: ReactKeyboardEvent<HTMLButtonElement>) {
  if (
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    event.nativeEvent.isComposing
  )
    return;
  if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
  const group = event.currentTarget.closest('.reader-lines');
  if (!group) return;
  event.preventDefault();
  // Only native PDF rows with usable text have buttons. Never land on a blank row.
  const buttons = Array.from(group.querySelectorAll('button'));
  const current = buttons.indexOf(event.currentTarget);
  const next = {
    Home: 0,
    End: buttons.length - 1,
    ArrowUp: current - 1,
    ArrowDown: current + 1,
  }[event.key];
  if (next === undefined || !buttons[next]) return;
  buttons[next].focus({ preventScroll: true });
  buttons[next].scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

type ScanProps = { onScan?: (result: PaperCheck) => void };
export function ReaderRagPage({ onScan }: ScanProps) {
  const { activePaper } = useLibrary();
  return (
    <PaperReader
      onScan={onScan}
      key={activePaper.id + ':' + activePaper.hasBinary}
      activePaper={activePaper}
    />
  );
}

function PaperReader({ activePaper, onScan }: { activePaper: WorkspacePaper } & ScanProps) {
  const { papers, selectedPaperIds, addPaper, setActivePaperId, allChunks } = useLibrary();
  const labels = usePaperLabels(papers);
  const { activeCitationTarget, setActiveCitationTarget, openCitationInReader } = useStudioUi();
  const { llmConfig, serverLlm } = useRuntime();
  const [viewMode, setViewMode] = useState<'bilingual' | 'document'>(
    activePaper.hasBinary ? 'document' : 'bilingual',
  );
  const [showToc, setShowToc] = useState(true);
  const [readingStyle, setReadingStyle] = useState(readStyle);
  const [focusMode, setFocusMode] = useState(false);
  const [position] = useState(createReadingPosition);
  const [chosenChapter, setChosenChapter] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [pdfScale, setPdfScale] = useState(1);
  const [textFirst, setTextFirst] = useState(
    () => !!window.matchMedia?.('(max-width: 600px)').matches,
  );
  const [pdfStatus, setPdfStatus] = useState('');
  const [loadingRealPdf, setLoadingRealPdf] = useState(false);
  const [searchScope, setSearchScope] = useState<'current' | 'all'>('current');
  const [question, setQuestion] = useState('');
  const [customClaim, setCustomClaim] = useState('');
  const [scrollTarget, setScrollTarget] = useState<ScrollTarget | null>(null);
  const [selectedRefNum, setSelectedRefNum] = useState<number | null>(null);
  const [returnParagraph, setReturnParagraph] = useState<number | null>(null);
  const [evidence, setEvidence] = useState<ReaderEvidence | null>(null);
  const [previous, setPrevious] = useState<{
    page: number;
    chapter: string;
    evidence: ReaderEvidence | null;
    paragraph?: number;
    textFirst: boolean;
    scroll: number;
    horizontal: number;
    vertical: number;
  } | null>(null);
  const [coldPages, setColdPages] = useState<PdfPage[] | null | undefined>(undefined);
  const [selection, setSelection] = useState<{
    text: string;
    translation?: string;
    error?: string;
  } | null>(null);
  const [selectionBusy, setSelectionBusy] = useState(false);
  const [translations, setTranslations] = useState<Record<number, string>>({});
  const [translationStatus, setTranslationStatus] = useState('');
  const [failures, setFailures] = useState<Record<number, string>>({});
  const [translating, setTranslating] = useState<number[]>([]);
  const [wholeDocument, setWholeDocument] = useState(false);

  const [pdfAttempt, setPdfAttempt] = useState(0);
  const [failedPage, setFailedPage] = useState<number | null>(null);
  const pdfSource = usePdfDocument(activePaper.hasBinary ? activePaper.id : null, pdfAttempt);
  const pdfProblem =
    pdfSource && 'error' in pdfSource
      ? pdfSource.error
      : failedPage === currentPage
        ? 'page'
        : null;
  const pdfDoc = pdfSource && 'doc' in pdfSource ? pdfSource.doc : null;
  const evidenceRef = useRef<HTMLDivElement | null>(null);
  const paperTextRef = useRef<HTMLDivElement | null>(null);
  // Browsing the transcription must not move the citation or its PDF highlight.
  const followTranscript = useRef(false);
  const scanLanding = useRef(false);
  const [lineCursor, setLineCursor] = useState<number | null>(null);
  const selectionController = useRef<AbortController | null>(null);
  const documentController = useRef<AbortController | null>(null);
  // PaperReader is keyed by paper/version. A configuration change also discards both
  // checkpoints without copying credentials into a cache key.
  const resume = useMemo(
    () => ({
      selection: createTranslationSession(llmConfig, serverLlm),
      document: createTranslationSession(llmConfig, serverLlm),
    }),
    [llmConfig, serverLlm],
  );
  const domId = useId();

  const isDemo = activePaper.source === 'demo';
  const abstractOnly = activePaper.source === 'arxiv' && !activePaper.hasBinary;
  const pageLabel = isDemo ? '节选' : abstractOnly ? '摘要' : '第';
  const pageCount = Math.max(1, activePaper.pageCount);
  const canTranslate = translationAvailable(llmConfig, serverLlm);

  useEffect(() => {
    if (activePaper.pages?.length || !activePaper.hasBinary) return;
    let cancelled = false;
    void loadPaperPages(activePaper.id).then(
      (cold) => {
        if (!cancelled) setColdPages(cold?.pages ?? null);
      },
      () => {
        if (!cancelled) setColdPages(null);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [activePaper.id, activePaper.hasBinary, activePaper.pages]);

  const activePages = useMemo(() => {
    const availablePages = activePaper.pages?.length ? activePaper.pages : coldPages;
    if (availablePages?.length) {
      return availablePages.map((page) =>
        page.lines.length || !page.text.trim()
          ? page
          : {
              ...page,
              lines: page.text.split(/\r?\n/).map((str) => ({ str, x: 0, y: 0 })),
            },
      );
    }
    if (activePaper.hasBinary) return [];
    return pagesFromText(activePaper.text);
  }, [activePaper.hasBinary, activePaper.pages, activePaper.text, coldPages]);
  const loadingPages = activePaper.hasBinary && !activePages.length && coldPages === undefined;
  const sourceText = useMemo(() => {
    const pages = new Map(activePages.map((page) => [page.num, page.text]));
    const extent = activePages.reduce((last, page) => Math.max(last, page.num), 0);
    return Array.from({ length: extent }, (_, index) => pages.get(index + 1) ?? '').join('\f');
  }, [activePages]);
  const paragraphs = useMemo(() => readerParagraphs(sourceText), [sourceText]);
  const chapters = useMemo(
    () => chapterLinks(paragraphs, activePaper.outline),
    [paragraphs, activePaper.outline],
  );
  const samples = useMemo(
    () => (isDemo ? paragraphs.map((p) => sampleTranslation(activePaper.source, p.text)) : []),
    [paragraphs, isDemo, activePaper.source],
  );
  const hasSamples = samples.some(Boolean);
  const refIndex = useMemo(() => buildBidirectionalIndex(sourceText), [sourceText]);
  const linkedNumbers = useMemo(
    () => new Set(refIndex.references.map((ref) => ref.num)),
    [refIndex],
  );
  const currentPageObj = activePages.find((page) => page.num === currentPage);
  // OCR may supply a translation transcript, but scanConsistency skips it.
  const { availableTextPages, nativePages } = useMemo(() => {
    const readable = activePages.filter((page) => page.text.trim());
    return {
      availableTextPages: readable.length,
      nativePages: readable.filter((page) => !page.ocrStatus).length,
    };
  }, [activePages]);
  const hasTranscript = currentPageObj?.lines.some((line) => line.str.trim());
  const completed = Object.keys(translations).length;

  const targetChunks = useMemo(
    () =>
      searchScope === 'current'
        ? activePaper.chunks
        : allChunks.filter(
            (chunk) =>
              isDemo ||
              papers.some((paper) => paper.id === chunk.paperId && paper.source !== 'demo'),
          ),
    [searchScope, activePaper.chunks, allChunks, isDemo, papers],
  );
  const deferredQuestion = useDeferredValue(question);
  const ragResult = useMemo(
    () =>
      deferredQuestion.trim() ? answerQuestionFromCorpus(targetChunks, deferredQuestion) : null,
    [targetChunks, deferredQuestion],
  );
  const hallucinationAudit = useMemo(
    () =>
      customClaim.trim() && ragResult?.hits.length
        ? verifyClaimAgainstSources(customClaim, ragResult.hits)
        : null,
    [customClaim, ragResult],
  );

  useEffect(() => {
    if (!activeCitationTarget || activeCitationTarget.paperId !== activePaper.id || loadingPages)
      return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      const { anchorLine, snippet, page } = activeCitationTarget;
      scanLanding.current =
        !snippet.trim() && activePages.some((p) => p.num === page && p.ocrStatus);
      const contextual =
        anchorLine && literalSpan(anchorLine, snippet)
          ? locateLine(activePages, anchorLine, page)
          : null;
      const candidate = activeCitationTarget.referenceLines
        ? referenceHit(
            activePages.find((p) => p.num === page),
            activeCitationTarget,
          )
        : contextual?.matchType === 'exact' && contextual.lineText.includes(anchorLine!)
          ? contextual
          : locateLine(activePages, snippet, page);
      const hit =
        candidate?.matchType === 'exact' || (candidate?.score ?? 0) >= 12 ? candidate : null;
      setViewMode('document');
      setPrevious(null);
      setTextFirst(false);
      setChosenChapter('');
      setCurrentPage(Math.min(pageCount, Math.max(1, hit?.page ?? activeCitationTarget.page)));
      setScrollTarget(null);
      setEvidence(
        activeCitationTarget.snippet.trim() ? { target: activeCitationTarget, line: hit } : null,
      );
      setActiveCitationTarget(null);
    });
    return () => {
      cancelled = true;
    };
  }, [
    activeCitationTarget,
    activePaper.id,
    activePages,
    pageCount,
    loadingPages,
    setActiveCitationTarget,
  ]);

  useLayoutEffect(() => {
    if (!scrollTarget || viewMode !== 'bilingual') return;
    const suffix = scrollTarget.kind + '-' + scrollTarget.index;
    const element = document.getElementById(domId + '-' + suffix);
    element?.focus({ preventScroll: true });
    const pane = paperTextRef.current;
    if (element && pane?.contains(element)) {
      // Move the reading strip, keeping the toolbar and table of contents in place.
      const paragraph = element.closest('article');
      const anchor =
        scrollTarget.kind === 'chapter' && paragraph?.querySelector('.reading-heading') === element
          ? paragraph
          : element;
      const top =
        scrollTarget.kind === 'paragraph'
          ? paragraphTop(element, pane.clientHeight)
          : anchor.getBoundingClientRect().top -
            (anchor === element && scrollTarget.kind === 'chapter' ? 12 : 0);
      pane.scrollTop += top - pane.getBoundingClientRect().top;
      if (scrollTarget.kind === 'chapter') {
        // A tall reading strip need not displace the toolbar on a chapter jump.
        pane
          .closest('.reader-view')
          ?.querySelector('.reader-head')
          ?.scrollIntoView?.({ block: 'nearest' });
        element.scrollIntoView?.({ block: 'nearest' });
      } else pane.scrollIntoView?.({ block: 'nearest' });
    } else element?.scrollIntoView?.({ block: 'center' });
  }, [domId, scrollTarget, viewMode]);

  // A scan card points to a page, not an inferred text match. Bring its
  // status and original into view once, without marking a line as evidence.
  useLayoutEffect(() => {
    if (!scanLanding.current || activeCitationTarget || viewMode !== 'document') return;
    scanLanding.current = false;
    evidenceRef.current?.focus({ preventScroll: true });
    evidenceRef.current?.scrollIntoView?.({ block: 'start' });
  }, [activeCitationTarget, viewMode]);

  useLayoutEffect(() => {
    setLineCursor(null);
    const region = evidenceRef.current;
    if (viewMode !== 'document' || !region) return;
    const lines = paperTextRef.current;
    if (!evidence) {
      // The transcript reuses its scroll container across PDF pages.
      if (lines) lines.scrollTop = 0;
      if (followTranscript.current) {
        // Page turns can remove a focused OCR draft, or reuse an offscreen row.
        followTranscript.current = false;
        const entry = lines?.querySelector<HTMLButtonElement>('.reader-line button') ?? region;
        entry.focus({ preventScroll: true });
        entry.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      }
      return;
    }
    const hit = lines?.querySelector<HTMLElement>('[aria-current="location"]');
    // Keep the location and its source together, even when a PDF canvas loads later.
    const centreLine = () => {
      if (!hit || !lines) return;
      // Some text layers store a whole page in one row. Center the actual
      // excerpt in that case, not the beginning of the oversized row.
      const anchor =
        hit.offsetHeight > lines.clientHeight ? (hit.querySelector('mark') ?? hit) : hit;
      const rect = anchor.getBoundingClientRect();
      const last = lines
        .querySelector<HTMLElement>('[data-reference-end]')
        ?.getBoundingClientRect();
      const extent = last ? last.bottom - rect.top : rect.height;
      lines.scrollTop +=
        rect.top -
        lines.getBoundingClientRect().top -
        Math.max(0, (lines.clientHeight - extent) / 2);
    };
    centreLine();
    (hit ?? region).focus({ preventScroll: true });
    if (evidence.local) region.closest('.reader-view')?.scrollIntoView?.({ block: 'start' });
    else region.scrollIntoView?.({ block: 'nearest' });
    if (!lines || !hit || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      centreLine();
      // A recovered page can replace a short warning with a much taller
      // canvas. Follow only the active citation, not someone reading elsewhere.
      if (!evidence.local && document.activeElement === hit)
        region.scrollIntoView?.({ block: 'nearest' });
    });
    observer.observe(lines);
    observer.observe(region);
    return () => observer.disconnect();
  }, [currentPage, evidence, viewMode]);

  useEffect(() => {
    function onSelect() {
      const selected = window.getSelection();
      const container = paperTextRef.current;
      if (
        !container ||
        !selected?.anchorNode ||
        !selected.focusNode ||
        !container.contains(selected.anchorNode) ||
        !container.contains(selected.focusNode)
      )
        return;
      const text = selected.toString().trim();
      if (text.length >= 3 && text.length <= 3000) {
        setSelection((previous) => (previous?.text === text ? previous : { text }));
      }
    }
    document.addEventListener('selectionchange', onSelect);
    return () => document.removeEventListener('selectionchange', onSelect);
  }, []);

  // Changing provider or going offline must stop the previous sequential
  // batch, not just discard its checkpoint and let it send more paragraphs.
  const hostedModel = llmConfig.mode === 'auto' ? serverLlm.model : undefined;
  useLayoutEffect(
    () => () => {
      documentController.current?.abort();
      selectionController.current?.abort();
    },
    [
      llmConfig.mode,
      llmConfig.baseUrl,
      llmConfig.apiKey,
      llmConfig.model,
      hostedModel,
      activePaper.text,
    ],
  );

  // Hotkeys must be ready in the same commit that focuses the source line.
  useLayoutEffect(() => {
    if (viewMode !== 'document') return;
    function onKeyDown(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey
      )
        return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      if (document.querySelector('dialog[open]')) return;
      if (
        event.target instanceof Element &&
        event.target.closest(
          '.reader-page-jump, input, textarea, select, [contenteditable], [role="combobox"]',
        )
      )
        return;
      event.preventDefault();
      const offset = event.key === 'ArrowLeft' ? -1 : 1;
      const next = currentPage + offset;
      if (next < 1 || next > pageCount) return;
      followTranscript.current =
        event.target instanceof Element &&
        !!event.target.closest('.reader-line button, .reader-ocr-draft');
      setCurrentPage(next);
      setChosenChapter('');
      setEvidence(null);
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pageCount, currentPage, viewMode]);

  function jumpPage(page: number) {
    setViewMode('document');
    setChosenChapter('');
    setCurrentPage(Math.min(pageCount, Math.max(1, page)));
    setEvidence(null);
  }

  function rememberLocation() {
    const surface = evidenceRef.current?.querySelector('.pdf-window');
    setPrevious({
      page: currentPage,
      chapter: chosenChapter,
      evidence,
      paragraph: viewMode === 'bilingual' ? position.get() : undefined,
      textFirst,
      scroll: paperTextRef.current?.scrollTop ?? 0,
      horizontal: surface?.scrollLeft ?? 0,
      vertical: surface?.scrollTop ?? 0,
    });
  }

  function goBack() {
    if (!previous) return;
    setCurrentPage(previous.page);
    setChosenChapter(previous.chapter);
    setEvidence(previous.evidence);
    setTextFirst(previous.textFirst);
    setPrevious(null);
    if (previous.paragraph !== undefined) {
      position.set(previous.paragraph);
      setViewMode('bilingual');
      setScrollTarget({ kind: 'paragraph', index: previous.paragraph });
    } else {
      setViewMode('document');
    }
    requestAnimationFrame(() => {
      const text = paperTextRef.current;
      if (text) text.scrollTop = previous.scroll;
      const surface = evidenceRef.current?.querySelector('.pdf-window');
      if (surface) {
        surface.scrollLeft = previous.horizontal;
        surface.scrollTop = previous.vertical;
      }
    });
  }

  function openRow(page: PdfPage, index: number) {
    const text = page.lines[index]?.str;
    jumpPage(page.num);
    setTextFirst(false);
    if (!text?.trim()) return;
    setEvidence({
      target: { paperId: activePaper.id, page: page.num, snippet: text },
      line: {
        page: page.num,
        lineIdx: index,
        lineText: text,
        matchType: 'exact',
        score: text.length,
      },
      local: true,
    });
  }

  function jumpCaption(caption: WorkspacePaper['captions'][number]) {
    const page = activePages.find((p) => p.num === caption.page);
    rememberLocation();
    if (!page) return jumpPage(caption.page);
    const row = page.lines.findIndex(
      ({ str }) => str.includes(caption.label) && str.includes(caption.caption.slice(0, 15)),
    );
    openRow(page, row);
  }

  function comparePage(block: ReaderParagraph) {
    const page = activePages.find((p) => p.num === block.page);
    if (!page) return;
    const start = block.text.split('\n')[0]?.trim();
    const row = page.lines.findIndex(({ str }) => str.trim() === start);
    rememberLocation();
    openRow(page, row);
  }

  function jumpHeading(node: WorkspacePaper['outline'][number]) {
    const paragraph = chapters.byId.get(node.id) ?? chapters.firstByPage.get(node.page);
    if (viewMode === 'bilingual' && paragraph !== undefined) {
      setChosenChapter(node.id);
      position.set(paragraph);
      setScrollTarget(
        chapters.byId.has(node.id)
          ? { kind: 'chapter', index: node.id }
          : { kind: 'paragraph', index: paragraph },
      );
      return;
    }
    rememberLocation();
    const page = activePages.find((p) => p.num === node.page);
    if (page)
      openRow(
        page,
        page.lines.findIndex(({ str }) => headingMatches(node.title, str)),
      );
    else jumpPage(node.page);
    setChosenChapter(node.id);
  }

  function readParallel() {
    if (viewMode === 'bilingual') return;
    const snippet = evidence?.line?.lineText ?? evidence?.target.snippet;
    const paragraph =
      (snippet
        ? paragraphs.find((p) => p.page === currentPage && p.text.includes(snippet))?.index
        : undefined) ??
      chapters.byId.get(chosenChapter) ??
      chapters.firstByPage.get(currentPage);
    if (paragraph !== undefined) {
      position.set(paragraph);
      setScrollTarget({ kind: 'paragraph', index: paragraph });
    }
    setViewMode('bilingual');
  }

  function readSource() {
    setTextFirst(false);
    if (viewMode === 'document') return;
    const activeBlock = paragraphs[position.get()];
    if (activeBlock && activeBlock.page !== currentPage) jumpPage(activeBlock.page);
    else setViewMode('document');
    setScrollTarget(null);
  }

  async function handleLoadRealPdfIntoCanvas() {
    if (!activePaper.arxivId || loadingRealPdf) return;
    setLoadingRealPdf(true);
    try {
      const loaded = await fetchAndParseArxivPdf(activePaper.arxivId, {
        id: activePaper.id,
        title: activePaper.title.replace(/^示例节选 · /, ''),
        year: activePaper.year,
        onProgress: setPdfStatus,
      });
      await addPaper(loaded.paperInput, loaded.storageBuf);
      jumpPage(1);
    } catch (error) {
      setPdfStatus('加载 PDF 失败：' + (error instanceof Error ? error.message : String(error)));
    } finally {
      setLoadingRealPdf(false);
    }
  }

  async function translateSelection() {
    if (!selection || selectionBusy || !canTranslate) return;
    const requested = selection.text;
    const controller = new AbortController();
    selectionController.current = controller;
    setSelectionBusy(true);
    setSelection({ text: requested });
    try {
      const translation = await resume.selection(requested, { signal: controller.signal });
      controller.signal.throwIfAborted();
      setSelection((previous) =>
        previous?.text === requested ? { text: requested, translation } : previous,
      );
    } catch (error) {
      if (!controller.signal.aborted) {
        setSelection((previous) =>
          previous?.text === requested
            ? { text: requested, error: error instanceof Error ? error.message : '翻译未完成。' }
            : previous,
        );
      }
    } finally {
      if (selectionController.current === controller) {
        selectionController.current = null;
        setSelectionBusy(false);
      }
    }
  }

  async function translateParagraphs(targets: ReaderParagraph[], all: boolean) {
    if (!canTranslate || !targets.length || documentController.current) return;
    const controller = new AbortController();
    documentController.current = controller;
    setWholeDocument(all);
    setTranslationStatus('');
    let batch: ReaderParagraph[] = [];
    try {
      // Small sequential batches keep cloud requests bounded and retain completed paragraphs on retry.
      for (let start = 0; start < targets.length;) {
        controller.signal.throwIfAborted();
        batch = [targets[start]!];
        let length = batch[0]!.text.length;
        const structured = splitTranslationText(batch[0]!.text).length > 1;
        for (const next of targets.slice(start + 1, start + 8)) {
          if (
            structured ||
            length + next.text.length > TRANSLATION_BATCH_SIZE ||
            splitTranslationText(next.text).length > 1
          )
            break;
          batch.push(next);
          length += next.text.length;
        }
        setTranslating(batch.map((block) => block.index));
        const options = { llmConfig, serverLlm, signal: controller.signal };
        const translated = structured
          ? [
              await resume.document(batch[0]!.text, {
                signal: controller.signal,
                target: translationTarget(batch[0]!.text),
              }),
            ]
          : await translateAcademicBlocks(
              batch.map((block) => block.text),
              options,
            );
        controller.signal.throwIfAborted();
        const done = Object.fromEntries(
          batch.map((block, index) => [block.index, translated[index]!]),
        );
        setTranslations((previous) => ({ ...previous, ...done }));
        setFailures((previous) => {
          const remaining = { ...previous };
          for (const key of Object.keys(done)) delete remaining[Number(key)];
          return remaining;
        });
        start += batch.length;
      }
    } catch (error) {
      if (controller.signal.aborted) {
        setTranslationStatus('已停止，已完成的译文仍可阅读。');
      } else {
        const problem = error instanceof Error ? error.message : '翻译未完成。';
        const failed = Object.fromEntries(batch.map((block) => [block.index, problem]));
        setFailures((previous) => ({ ...previous, ...failed }));
        if (all && batch[0]) setScrollTarget({ kind: 'translation', index: batch[0].index });
      }
    } finally {
      documentController.current = null;
      setWholeDocument(false);
      setTranslating([]);
    }
  }

  function jumpToReference(num: number, paragraph: number) {
    setSelectedRefNum(num);
    setReturnParagraph(paragraph);
    setScrollTarget({ kind: 'reference', index: num });
  }

  function renderLinkedText(text: string, block: ReaderParagraph, translated = false) {
    const target = evidence?.target;
    const anchored =
      target &&
      target.page === block.page &&
      evidence.line?.matchType === 'exact' &&
      (!target.anchorLine || block.text.includes(target.anchorLine));
    // Split citations into links without discarding a mark in the same paragraph.
    // Only highlight a translated measurement if it literally appears on both sides.
    const snippet = !anchored
      ? undefined
      : !translated
        ? target.snippet
        : block.text.includes(target.snippet)
          ? correspondingMeasure(target.snippet, text)
          : undefined;
    const marked = (part: string) => (snippet ? markExcerpt(part, snippet) : part);
    if (block.bibliography || /^\s*(?:\x60{3}|~~~)/.test(block.text)) return text;
    const pieces = [];
    let start = 0;
    for (const match of inlineCitationMatches(text)) {
      const numbers = citationNumbers(match[1] ?? '');
      if (!numbers.some((number) => linkedNumbers.has(number))) continue;
      pieces.push(
        marked(text.slice(start, match.index)),
        <span key={match.index} className="whitespace-nowrap">
          [
          {numbers.map((number, index) => (
            <span key={number}>
              {index ? ', ' : ''}
              {linkedNumbers.has(number) ? (
                <button
                  type="button"
                  className="font-medium text-teal underline"
                  aria-label={(translated ? '从译文跳至参考文献 ' : '跳至参考文献 ') + number}
                  onClick={() => jumpToReference(number, block.index)}
                >
                  {number}
                </button>
              ) : (
                number
              )}
            </span>
          ))}
          ]
        </span>,
      );
      start = match.index + match[0].length;
    }
    if (pieces.length) return [...pieces, marked(text.slice(start))];
    return marked(text);
  }

  function sourceParagraph(block: ReaderParagraph) {
    const headings = chapters.byParagraph.get(block.index);
    if (!headings) return renderLinkedText(block.text, block);
    return block.text.split('\n').map((line, no) => {
      const chapter = headings.get(no);
      return (
        <span key={no}>
          {no > 0 && '\n'}
          {chapter ? (
            <strong className="reading-heading" id={domId + '-chapter-' + chapter} tabIndex={-1}>
              {line}
            </strong>
          ) : (
            renderLinkedText(line, block)
          )}
        </span>
      );
    });
  }
  function translatedParagraph(text: string, block: ReaderParagraph) {
    const headings = chapters.byParagraph.get(block.index);
    if (!headings || text.split('\n').length !== block.text.split('\n').length)
      return renderLinkedText(text, block, true);
    return text.split('\n').map((line, i) => (
      <span key={i}>
        {i > 0 && '\n'}
        {headings.has(i) ? (
          <strong className="translation-heading">{line}</strong>
        ) : (
          renderLinkedText(line, block, true)
        )}
      </span>
    ));
  }

  const effectiveShowToc = showToc && !focusMode;
  const revealing = !!evidence && !evidence.local && viewMode === 'document';
  const highlightedLine = evidence?.line;
  const entryLine =
    lineCursor ?? (highlightedLine?.page === currentPage ? highlightedLine.lineIdx : undefined);
  const tabStop =
    entryLine != null && currentPageObj?.lines[entryLine]?.str.trim()
      ? entryLine
      : currentPageObj?.lines.findIndex((line) => line.str.trim());
  const approximate =
    evidence &&
    highlightedLine &&
    (highlightedLine.matchType === 'lcs' ||
      !literalSpan(highlightedLine.lineText, evidence.target.snippet));
  const referenceCount = (highlightedLine && evidence?.target.referenceLines?.length) || 0;
  const sourceLines =
    evidence && activePaper.hasBinary
      ? originalLines(currentPageObj, evidence.line, evidence.target)
      : [];
  const busy = translating.length > 0 || wholeDocument;
  const parallel = canTranslate || hasSamples || completed > 0;
  const readingLabel = (page: number) =>
    abstractOnly ? '摘要' : pageLabel + ' ' + page + (isDemo ? '' : ' 页');

  const revealThrough =
    scrollTarget?.kind === 'chapter'
      ? chapters.byId.get(scrollTarget.index)
      : scrollTarget && scrollTarget.kind !== 'reference'
        ? scrollTarget.index
        : undefined;
  const navigation = {
    activePaper,
    position,
    chapters,
    viewMode,
    currentPage,
    chosenChapter,
    jumpHeading,
    page: currentPageObj,
    lineIndex: highlightedLine?.lineIdx,
    jumpCaption,
    readingLabel,
  };
  const compactChapters =
    effectiveShowToc && (activePaper.outline.length > 0 || activePaper.captions.length > 0) ? (
      <ReaderChapters compact {...navigation} />
    ) : null;
  const showLocation = revealing || !!currentPageObj?.ocrStatus;
  // PDF.js opens asynchronously. Reserve the row's keyboard stop during
  // loading, then withdraw original-only actions if the document fails.
  const canLocate = activePaper.hasBinary && !pdfProblem && !currentPageObj?.ocrStatus;

  function retryOriginal() {
    setFailedPage(null);
    if (pdfProblem !== 'page') setPdfAttempt((value) => value + 1);
    const anchor = paperTextRef.current?.querySelector<HTMLElement>('[aria-current="location"]');
    (anchor ?? evidenceRef.current)?.focus({ preventScroll: true });
  }

  const fullScan =
    activePaper.hasBinary &&
    onScan &&
    activePaper.pages?.length &&
    selectedPaperIds.includes(activePaper.id) ? (
      <button
        type="button"
        className="reader-scan"
        title="使用已提取文本进行本地检测，扫描页只供人工核对"
        onClick={() => {
          const result = checkPaper(activePaper);
          if (result) onScan(result);
        }}
      >
        {!nativePages
          ? '检测范围'
          : nativePages < activePaper.pageCount
            ? '核对原生页 · ' + nativePages + '/' + activePaper.pageCount
            : (pdfProblem ? '核对文本' : '核对全文') + ' · ' + activePaper.pageCount + ' 页'}
      </button>
    ) : null;
  const pageControls = (
    <div className="reader-nav flex flex-wrap items-center gap-2">
      <div className="reader-page-controls" role="group" aria-label="翻页">
        <button
          type="button"
          disabled={currentPage <= 1}
          onClick={() => jumpPage(currentPage - 1)}
          className={buttonClass}
          aria-label={isDemo ? '上一节' : '上一页'}
          aria-keyshortcuts="ArrowLeft"
          title={isDemo ? '上一节 (←)' : '上一页 (←)'}
        >
          <ChevronLeft size={17} aria-hidden />
          <span>{isDemo ? '上一节' : '上一页'}</span>
        </button>
        {activePaper.hasBinary && pageCount > 1 ? (
          <ReaderPageJump
            key={currentPage}
            page={currentPage}
            count={pageCount}
            onJump={(page) => {
              if (page !== currentPage) jumpPage(page);
              evidenceRef.current?.focus({ preventScroll: true });
            }}
          />
        ) : (
          <span className="text-xs text-ink-2">
            {readingLabel(currentPage)}
            {abstractOnly ? '' : ' / ' + pageCount}
          </span>
        )}
        <button
          type="button"
          disabled={currentPage >= pageCount}
          onClick={() => jumpPage(currentPage + 1)}
          className={buttonClass}
          aria-label={isDemo ? '下一节' : '下一页'}
          aria-keyshortcuts="ArrowRight"
          title={isDemo ? '下一节 (→)' : '下一页 (→)'}
        >
          <span>{isDemo ? '下一节' : '下一页'}</span>
          <ChevronRight size={17} aria-hidden />
        </button>
      </div>
      {activePaper.hasBinary && !pdfProblem && (
        <div
          role="group"
          aria-label="PDF 缩放"
          className="reader-zoom flex flex-wrap gap-1 ml-auto"
        >
          {[1, 1.25, 1.5, 2].map((scale) => (
            <button
              key={scale}
              type="button"
              aria-pressed={pdfScale === scale}
              onClick={() => setPdfScale(scale)}
              className={buttonClass}
            >
              {Math.round(scale * 100)}%
            </button>
          ))}
        </div>
      )}
    </div>
  );
  const pdfControls = (
    <>
      {pageControls}
      {compactChapters}
      {!showLocation && fullScan}
    </>
  );
  return (
    <div
      data-original={activePaper.hasBinary}
      data-size={readingStyle.size}
      data-leading={readingStyle.leading}
      data-tone={readingStyle.tone}
      className="reader-view sw-enter @container/reader flex min-w-0 flex-col gap-3"
    >
      <header className="reader-head flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2">
        <div className="flex min-w-0 flex-[1_1_240px] items-center gap-2">
          <h1 className="visually-hidden">双语精读</h1>
          {previous && (
            <button
              type="button"
              className="reader-return"
              onClick={goBack}
              aria-label={previous.paragraph === undefined ? '返回上一位置' : '返回双语原段'}
            >
              <ChevronLeft size={15} aria-hidden />
              {previous.paragraph === undefined ? '上一位置' : '返回双语'}
            </button>
          )}
          <select
            aria-label="切换阅读文献"
            title={paperLabel(labels, activePaper.id, activePaper.title)}
            value={activePaper.id}
            onChange={(event) => setActivePaperId(event.target.value)}
            className="min-h-9 min-w-0 max-w-[454px] flex-1 truncate rounded-lg border border-line-field bg-bg-soft px-3 py-1 text-xs text-ink"
          >
            {papers.map((paper) => (
              <option key={paper.id} value={paper.id}>
                {paper.source === 'demo' && !paper.title.startsWith('示例节选') && '示例节选 · '}
                {paperLabel(labels, paper.id, paper.title)}
                {paper.source === 'demo'
                  ? ''
                  : paper.hasBinary
                    ? ' · ' + paper.pageCount + ' 页'
                    : ' · 摘要'}
              </option>
            ))}
          </select>
        </div>
        <div className="reader-modes flex flex-wrap items-center gap-1 [&_button]:min-h-8 @max-[450px]/reader:[&_button]:px-2">
          <button
            type="button"
            aria-label={focusMode ? '退出专注精读' : '专注精读'}
            title={focusMode ? '退出专注精读' : '专注精读'}
            aria-pressed={focusMode}
            onClick={() => setFocusMode(!focusMode)}
            className={buttonClass}
          >
            <Focus size={16} aria-hidden />
            <span className="mode-title">{focusMode ? '退出专注精读' : '专注精读'}</span>
          </button>
          {!focusMode && (
            <button
              type="button"
              aria-label={showToc ? '隐藏目录树' : '展开目录树'}
              title={showToc ? '隐藏目录树' : '展开目录树'}
              aria-pressed={showToc}
              onClick={() => setShowToc(!showToc)}
              className={buttonClass}
            >
              <ListTree size={16} aria-hidden />
              <span className="mode-title">{showToc ? '隐藏目录树' : '展开目录树'}</span>
            </button>
          )}
          <div className="sw-segmented">
            {activePaper.hasBinary && !pdfProblem && (
              <button
                type="button"
                aria-label="阅读提取正文"
                className="sw-segmented-btn transcript-toggle"
                data-active={viewMode === 'document' && textFirst && !evidence}
                aria-pressed={viewMode === 'document' && textFirst && !evidence}
                disabled={!currentPageObj?.text.trim()}
                onClick={() => {
                  readSource();
                  setTextFirst(true);
                  setEvidence(null);
                }}
              >
                正文
              </button>
            )}
            <button
              type="button"
              aria-label="双语联动"
              data-active={viewMode === 'bilingual'}
              aria-pressed={viewMode === 'bilingual'}
              className="sw-segmented-btn"
              onClick={readParallel}
            >
              双语<span className="parallel-long-label">联动</span>
            </button>
            <button
              type="button"
              data-active={
                viewMode === 'document' &&
                (!activePaper.hasBinary || !!pdfProblem || !textFirst || !!evidence)
              }
              aria-label={
                pdfProblem
                  ? '提取文本'
                  : activePaper.hasBinary
                    ? '原件与行级高亮'
                    : '原文与行级高亮'
              }
              aria-pressed={
                viewMode === 'document' &&
                (!activePaper.hasBinary || !!pdfProblem || !textFirst || !!evidence)
              }
              className="sw-segmented-btn"
              onClick={readSource}
            >
              {pdfProblem ? '文本' : activePaper.hasBinary ? '原件' : '原文'}
            </button>
          </div>
          <ReaderType value={readingStyle} onChange={setReadingStyle} />
        </div>
      </header>

      {!activePaper.hasBinary && activePaper.arxivId && (
        <div className="reader-source-note flex flex-wrap items-center justify-between gap-2 text-xs text-ink-2">
          <span>
            <BookOpenText size={15} aria-hidden />
            {isDemo ? '当前阅读示例节选' : '当前阅读 arXiv 摘要'} · {activePaper.arxivId}
            {pdfStatus ? ' · ' + pdfStatus : ''}
          </span>
          <button
            type="button"
            disabled={loadingRealPdf}
            onClick={() => void handleLoadRealPdfIntoCanvas()}
            className={buttonClass}
          >
            {loadingRealPdf ? '正在加载 PDF 原件…' : '加载 arXiv PDF 原件'}
          </button>
        </div>
      )}

      {selection && (
        <div className="flex flex-col gap-2 rounded-xl border border-teal/40 bg-teal-wash p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 break-words text-ink">
              已划词：{selection.text.slice(0, 80)}
            </span>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                disabled={selectionBusy || !canTranslate}
                onClick={() => void translateSelection()}
                className={buttonClass}
              >
                {selectionBusy ? '正在翻译…' : '划词翻译'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setQuestion(selection.text);
                  setSelection(null);
                }}
                className={buttonClass}
              >
                追问原文依据
              </button>
              <button type="button" onClick={() => setSelection(null)} className={buttonClass}>
                关闭
              </button>
            </div>
          </div>
          {!canTranslate && <span className="text-ink-2">连接云端模型或配置 BYOK 后可翻译。</span>}
          {(selection.translation || selection.error) && (
            <div
              role="status"
              className="whitespace-pre-wrap break-words rounded-lg border border-line bg-card p-2 text-ink"
            >
              {selection.translation || selection.error}
            </div>
          )}
        </div>
      )}

      <div
        data-evidence={revealing}
        data-document={activePaper.hasBinary && viewMode === 'document' && !revealing}
        data-transcript={textFirst && !evidence && !!currentPageObj?.text.trim()}
        data-focus={focusMode}
        data-with-toc={effectiveShowToc}
        className="reader-layout grid grid-cols-1 items-start gap-3 [overflow-wrap:anywhere] @min-[900px]/reader:grid-cols-12"
      >
        {effectiveShowToc && <ReaderChapters {...navigation} />}

        <section
          className={
            'reader-paper zhicheng-card @container/paper flex min-w-0 flex-col gap-3 ' +
            (effectiveShowToc
              ? '@min-[900px]/reader:col-span-9 @min-[1200px]/reader:col-span-7'
              : '@min-[900px]/reader:col-span-12 @min-[1200px]/reader:col-span-9')
          }
        >
          {(!activePaper.hasBinary || viewMode === 'bilingual') && compactChapters}
          {loadingPages && (
            <p role="status" className="m-0 text-xs text-ink-2">
              正在加载文献原文…
            </p>
          )}
          {!loadingPages &&
            !availableTextPages &&
            (viewMode === 'bilingual' || !currentPageObj?.ocrStatus) && (
              <p role="status" className="m-0 text-xs text-ink-2">
                {pdfProblem
                  ? '没有可用的提取文本。'
                  : '未找到可读文本。可查看 PDF 原件或重新解析。'}
              </p>
            )}
          {viewMode === 'bilingual' ? (
            <>
              <div className="reader-translate flex flex-wrap items-center gap-2">
                {(!hasSamples || canTranslate || busy || completed > 0) && (
                  <>
                    <button
                      type="button"
                      disabled={
                        !canTranslate ||
                        busy ||
                        !paragraphs.length ||
                        completed === paragraphs.length
                      }
                      className={buttonClass}
                      onClick={() =>
                        void translateParagraphs(
                          paragraphs.filter((block) => !translations[block.index]),
                          true,
                        )
                      }
                    >
                      <Languages size={15} aria-hidden />
                      {isDemo
                        ? '翻译全部节选'
                        : abstractOnly
                          ? '翻译摘要'
                          : completed > 0 && completed < paragraphs.length
                            ? '继续全文翻译'
                            : '全文翻译'}
                    </button>
                    {busy && (
                      <button
                        type="button"
                        className={buttonClass}
                        onClick={() => documentController.current?.abort()}
                      >
                        停止翻译
                      </button>
                    )}
                    <span role="status" className="text-xs text-ink-2">
                      模型已完成 {completed} / {paragraphs.length} 段
                    </span>
                  </>
                )}
                <ReaderExport
                  paper={activePaper}
                  paragraphs={paragraphs}
                  translations={translations}
                  samples={samples}
                />
              </div>
              {paragraphs.length > 0 && (canTranslate || completed > 0) && (
                <progress
                  aria-label="段落翻译进度"
                  max={paragraphs.length}
                  value={completed}
                  className="h-1.5 w-full accent-teal"
                />
              )}
              {activePaper.hasBinary && !loadingPages && availableTextPages < pageCount && (
                <p className="m-0 text-xs text-ink-2">
                  共 {pageCount} 页，其中 {availableTextPages} 页有可翻译的提取文本。
                </p>
              )}
              <p className="parallel-note">
                {hasSamples && (
                  <span>
                    <Languages size={15} aria-hidden />
                    内置双语对照
                  </span>
                )}
                {canTranslate
                  ? '翻译会将所选原文发送到已配置的模型。'
                  : hasSamples
                    ? '示例译文可离线阅读。'
                    : '原文可离线阅读。翻译需要连接云端模型或配置 BYOK。'}
              </p>
              {translationStatus && (
                <p role="status" className="m-0 text-xs text-ink-2">
                  {translationStatus}
                </p>
              )}
              <ParallelReader
                id={domId + '-parallel'}
                textRef={paperTextRef}
                parallel={parallel}
                position={position}
                revealThrough={revealThrough}
              >
                {paragraphs.map((block) => {
                  const translated = translations[block.index];
                  const example = !translated && samples[block.index];
                  const inProgress = translating.includes(block.index);
                  const failure = failures[block.index];
                  return (
                    <article
                      key={block.index}
                      id={domId + '-paragraph-' + block.index}
                      tabIndex={-1}
                      aria-label={readingLabel(block.page) + '，段落 ' + (block.index + 1)}
                      className="parallel-pair reading-page"
                      onFocus={() => position.set(block.index)}
                    >
                      <div className="parallel-source">
                        <div className="parallel-label">
                          <span>{readingLabel(block.page)} · 原文</span>
                          {activePaper.hasBinary && (
                            <button
                              type="button"
                              className="reader-check-page"
                              aria-label={
                                '核对原页 · 第 ' + block.page + ' 页，段落 ' + (block.index + 1)
                              }
                              onClick={() => comparePage(block)}
                            >
                              <ScanText size={14} aria-hidden /> 核对原页
                            </button>
                          )}
                          {(translated || example) && (
                            <button
                              type="button"
                              className="jump-pair"
                              onClick={() =>
                                setScrollTarget({ kind: 'translation', index: block.index })
                              }
                            >
                              查看译文 ↓
                            </button>
                          )}
                        </div>
                        {sourceParagraph(block)}
                      </div>
                      {parallel && (
                        <div
                          className="parallel-translation"
                          id={domId + '-translation-' + block.index}
                          tabIndex={-1}
                        >
                          <div className="parallel-label">
                            <span>
                              {translationTarget(block.text) === 'zh' ? '中文译文' : '英文译文'}
                            </span>
                            {(example || translated) && (
                              <small>{translated ? '模型译文' : '示例译文'}</small>
                            )}
                            {(translated || example) && (
                              <button
                                type="button"
                                className="jump-pair"
                                onClick={() =>
                                  setScrollTarget({ kind: 'paragraph', index: block.index })
                                }
                              >
                                回到原文 ↑
                              </button>
                            )}
                            {example && canTranslate && !inProgress && !failure && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void translateParagraphs([block], false)}
                              >
                                翻译此段
                              </button>
                            )}
                          </div>
                          {failure && !inProgress && (
                            <div role="status" className="reader-failure">
                              <span>{failure}</span>
                              <button
                                type="button"
                                disabled={busy || !canTranslate}
                                onClick={() => void translateParagraphs([block], false)}
                              >
                                重试此段
                              </button>
                            </div>
                          )}
                          {inProgress ? (
                            <span className="text-xs text-ink-3">正在翻译此段…</span>
                          ) : translated ? (
                            translatedParagraph(translated, block)
                          ) : example ? (
                            translatedParagraph(example, block)
                          ) : (
                            !failure && (
                              <button
                                type="button"
                                className={buttonClass}
                                disabled={busy || !canTranslate}
                                onClick={() => void translateParagraphs([block], false)}
                              >
                                翻译此段
                              </button>
                            )
                          )}
                        </div>
                      )}
                    </article>
                  );
                })}
              </ParallelReader>
              <div className="reader-references border-t border-line pt-2">
                <h2 className="mb-2 text-sm font-bold text-ink">
                  参考文献 ({refIndex.references.length})
                </h2>
                {!refIndex.references.length && (
                  <p className="m-0 text-xs text-ink-3">未检测到编号参考文献。</p>
                )}
                <div className="flex max-h-60 flex-col gap-2 overflow-y-auto pr-1">
                  {refIndex.references.map((ref) => (
                    <article
                      key={ref.num}
                      id={domId + '-reference-' + ref.num}
                      tabIndex={-1}
                      aria-label={'参考文献 ' + ref.num}
                      className={
                        'rounded-lg border p-2 text-xs text-ink ' +
                        (selectedRefNum === ref.num
                          ? 'border-teal bg-teal-wash'
                          : 'border-line bg-bg-soft')
                      }
                    >
                      <p className="m-0">
                        [{ref.num}] {ref.raw}
                      </p>
                      {selectedRefNum === ref.num && returnParagraph !== null && (
                        <button
                          type="button"
                          className="my-1 text-xs font-semibold text-teal underline"
                          onClick={() =>
                            setScrollTarget({ kind: 'paragraph', index: returnParagraph })
                          }
                        >
                          返回引用段落
                        </button>
                      )}
                      {refIndex.byRefNum[ref.num]?.map((occurrence) => (
                        <button
                          key={occurrence.id}
                          type="button"
                          className="mt-1 block w-full break-words text-left text-xs text-teal underline"
                          onClick={() =>
                            setScrollTarget({ kind: 'paragraph', index: occurrence.paragraphIndex })
                          }
                        >
                          {readingLabel(occurrence.page)} · {occurrence.sentence}
                        </button>
                      ))}
                    </article>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <>
              {!activePaper.hasBinary && pageControls}
              {(evidence || currentPageObj || activePaper.hasBinary) && (
                <div
                  className="reader-context reading-page"
                  data-scan={currentPageObj?.ocrStatus}
                  aria-describedby={currentPageObj?.ocrStatus ? domId + '-source' : undefined}
                  ref={evidenceRef}
                  role="region"
                  aria-label={evidence ? '引用上下文' : '逐行文本'}
                  tabIndex={-1}
                >
                  <div
                    className={
                      activePaper.hasBinary && !showLocation
                        ? 'reader-location sr-only'
                        : 'reader-location'
                    }
                    id={domId + '-source'}
                  >
                    {evidence?.target.evidenceId != null ? (
                      <b className="evidence-index">E{evidence.target.evidenceId}</b>
                    ) : (
                      <ScanText aria-hidden="true" size={18} />
                    )}
                    <strong className={activePaper.hasBinary ? 'sr-only' : undefined}>
                      {isDemo ? activePaper.title.replace(/^示例节选 · /, '') : activePaper.title}
                    </strong>
                    <span role={currentPageObj?.ocrStatus ? 'status' : undefined}>
                      {textOrigin(activePaper, currentPageObj)}
                    </span>
                    {evidence && (
                      <span className="reader-position">
                        {readingLabel(currentPage)}
                        {highlightedLine &&
                          ' · 第 ' +
                            (highlightedLine.lineIdx + 1) +
                            (referenceCount > 1
                              ? '–' + (highlightedLine.lineIdx + referenceCount)
                              : '') +
                            ' 行'}
                      </span>
                    )}
                    {showLocation && fullScan}
                  </div>
                  {highlightedLine &&
                    evidence?.target.tableReading &&
                    highlightedLine.page === currentPage && (
                      <div className="sw-table-anchor" aria-label="当前表格读数">
                        <span>{evidence.target.tableReading.location}</span>
                        <strong>{evidence.target.tableReading.context}</strong>
                        <b>{evidence.target.tableReading.value}</b>
                      </div>
                    )}
                  {pdfProblem && (
                    <PdfRecovery paper={activePaper} problem={pdfProblem} retry={retryOriginal} />
                  )}
                  {currentPageObj?.ocrStatus === 'low-quality' && currentPageObj.ocrDraft && (
                    <details key={'draft-' + currentPage} className="reader-ocr-draft">
                      <summary>识别草稿 · 未纳入检索或自动对照</summary>
                      <p
                        tabIndex={0}
                        role="region"
                        aria-label={'第 ' + currentPage + ' 页识别草稿'}
                      >
                        {currentPageObj.ocrDraft}
                      </p>
                    </details>
                  )}
                  {evidence && !highlightedLine && (
                    <p role="status" className="reader-caution">
                      已打开引用位置，未找到可高亮的匹配原文。
                    </p>
                  )}
                  {approximate && (
                    <p role="status" className="reader-caution">
                      近似匹配，请核对上下文。
                    </p>
                  )}
                  {evidence?.target.original === false && activePaper.hasBinary && (
                    <p role="status" className="reader-caution">
                      引用来自节选或摘要，请对照当前 PDF 复核。
                    </p>
                  )}
                  {pdfProblem && <div className="pdf-info">{pdfControls}</div>}
                  {activePaper.hasBinary && !pdfProblem && (
                    <PdfOriginal
                      key={currentPage}
                      doc={pdfDoc}
                      onPageError={setFailedPage}
                      page={currentPage}
                      title={activePaper.title}
                      lines={sourceLines}
                      scale={pdfScale}
                      fullPage={!evidence}
                      controls={pdfControls}
                    />
                  )}
                  {currentPageObj && hasTranscript && (
                    <div
                      ref={paperTextRef}
                      className="reader-lines"
                      role="region"
                      aria-label={textOrigin(activePaper, currentPageObj)}
                    >
                      {canLocate && (
                        <span hidden id={domId + '-line-help'}>
                          {lineHelp}
                        </span>
                      )}
                      {currentPageObj.lines.map((line, index) => {
                        const rowId = domId + '-line-' + currentPage + '-' + index;
                        const hit =
                          highlightedLine?.page === currentPage &&
                          highlightedLine.lineIdx === index;
                        const inEntry =
                          highlightedLine?.page === currentPage &&
                          index >= highlightedLine.lineIdx &&
                          index < highlightedLine.lineIdx + referenceCount;
                        return (
                          <div
                            key={index}
                            tabIndex={-1}
                            id={rowId}
                            aria-current={hit ? 'location' : undefined}
                            data-reference-end={
                              inEntry && index === highlightedLine.lineIdx + referenceCount - 1
                                ? true
                                : undefined
                            }
                            aria-describedby={hit ? domId + '-source' : undefined}
                            className="reader-line"
                          >
                            <span>
                              {canLocate && line.str.trim() ? (
                                <button
                                  type="button"
                                  tabIndex={index === tabStop ? 0 : -1}
                                  onFocus={() => setLineCursor(index)}
                                  onKeyDown={moveLineFocus}
                                  title={lineHelp}
                                  aria-describedby={rowId + '-text ' + domId + '-line-help'}
                                  aria-label={'在原页定位第 ' + (index + 1) + ' 行'}
                                  onClick={() => {
                                    rememberLocation();
                                    openRow(currentPageObj, index);
                                  }}
                                >
                                  {index + 1}
                                </button>
                              ) : (
                                <span aria-hidden="true">{index + 1}</span>
                              )}
                            </span>
                            <span id={rowId + '-text'}>
                              {inEntry ? (
                                <mark>{line.str}</mark>
                              ) : hit && evidence && !approximate ? (
                                markExcerpt(line.str, evidence.target.snippet)
                              ) : (
                                line.str
                              )}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </section>

        <section className="reader-tools zhicheng-card flex min-w-0 flex-col gap-3 @min-[900px]/reader:col-span-12 @min-[1200px]/reader:col-span-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="m-0 text-sm font-bold text-ink">
              <ScanSearch size={16} aria-hidden />
              原文溯源问答
            </h2>
            <button
              type="button"
              className={buttonClass}
              onClick={() => setSearchScope(searchScope === 'current' ? 'all' : 'current')}
            >
              {searchScope === 'current' ? '当前文献' : '全库'}
            </button>
          </div>
          <input
            aria-label="向文献库提问"
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            placeholder="输入问题，检索相关原句"
            className="min-w-0 rounded-xl border border-line-field bg-bg-soft px-3 py-2 text-xs text-ink"
          />
          {ragResult && (
            <div className="rounded-xl border border-line bg-bg-soft p-3 text-xs leading-relaxed">
              <strong className="text-ink">
                {ragResult.refusedDueToInsufficientEvidence ? '证据不足' : '检索结论'}
              </strong>
              <p className="mb-0 whitespace-pre-wrap break-words text-ink-2">
                {ragResult.refusedDueToInsufficientEvidence
                  ? ragResult.answer
                  : '在所选范围内匹配到 ' + ragResult.hits.length + ' 条原文片段。'}
              </p>
            </div>
          )}
          {ragResult?.hits.slice(0, 3).map(({ chunk }) => {
            const paper = papers.find((item) => item.id === chunk.paperId);
            return (
              <button
                key={chunk.id}
                type="button"
                onClick={() =>
                  openCitationInReader({
                    paperId: chunk.paperId,
                    page: chunk.pageStart,
                    snippet: chunk.text.slice(0, 120),
                  })
                }
                className="rounded-xl border border-line bg-bg-soft p-2.5 text-left text-xs text-ink-2 hover:border-teal"
              >
                <strong className="block text-teal">
                  {paper?.title} ·{' '}
                  {paper?.source === 'demo'
                    ? '节选 ' + chunk.pageStart
                    : paper?.source === 'arxiv' && !paper.hasBinary
                      ? '摘要'
                      : '第 ' + chunk.pageStart + ' 页'}{' '}
                  · 定位原文
                </strong>
                <span className="mt-1 block line-clamp-2">{chunk.text}</span>
              </button>
            );
          })}
          <label className="flex flex-col gap-2 border-t border-line pt-2 text-xs text-ink">
            核验论断中的数字
            <textarea
              rows={2}
              value={customClaim}
              onChange={(event) => setCustomClaim(event.target.value)}
              placeholder="先检索证据，再输入待核验的论断"
              className="w-full rounded-xl border border-line-field bg-bg-soft p-2.5"
            />
          </label>
          {hallucinationAudit && (
            <span className="text-xs text-ink-2">
              {hallucinationAudit.unverifiedNumbers.length
                ? '未证实的数字：' + hallucinationAudit.unverifiedNumbers.join('、')
                : hallucinationAudit.unverifiedCitations.length
                  ? '未找到的引用：' + hallucinationAudit.unverifiedCitations.join('、')
                  : '未发现数值或引用冲突，仍需复核语义。'}
            </span>
          )}
        </section>
      </div>
    </div>
  );
}
