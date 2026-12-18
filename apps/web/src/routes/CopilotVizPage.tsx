import { DraftEvidence } from '../components/DraftEvidence';
import { useWritingDraft } from '../lib/use-writing-draft';
import { paperLabel, usePaperLabels } from '../lib/paper-labels';
import type { EvidenceNote } from '../lib/inspect-paper';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ChartColumn,
  ChevronDown,
  ChartLine,
  Radar,
  Table2,
  ChartScatter,
  SlidersHorizontal,
  Languages,
  FileCode2,
  FilePenLine,
  Workflow,
  Download,
  FileUp,
  Pencil,
  ZoomIn,
  ZoomOut,
  Check,
} from 'lucide-react';
import {
  auditWritingDraft,
  buildGroundedWritingOutline,
  renderMermaidFlowchartSvg,
  prepareVizData,
  planVizChart,
  describeVizChart,
  figurePalette,
  renderVizCode,
  renderVizSvg,
  splitWritingReferences,
  type ChartKind,
  type FigureTheme,
  type MetricDirection,
} from '@scholarweave/research-engine';
import { translateAcademicText, translationAvailable } from '../lib/academic-translation';
import { useWorkspace, type WorkspacePaper } from '../lib/workspace-store';
import { DraftReferences } from '../components/DraftReferences';
import { WritingChecklist } from '../components/WritingChecklist';
import { FigureStage } from '../components/FigureStage';
import { FigureDataTable } from '../components/FigureDataTable';
import '../styles/copilot-viz.css';

const CHARTS = [
  { id: 'bar', label: '柱状图', Icon: ChartColumn },
  { id: 'line', label: '折线图', Icon: ChartLine },
  { id: 'scatter', label: '散点图', Icon: ChartScatter },
  { id: 'radar', label: '多维雷达图', Icon: Radar },
] as const;

// Illustrative values, not attributed to products or published model results.
const EXAMPLE_CSV = `Group,BLEU,Params_M,Latency_ms
Group A,24.6,68,142
Group B,25.2,74,89
Group C,27.3,65,41
Group D,28.4,213,58
Group E,29.1,92,44`;

const DEFAULT_MERMAID_FLOW = `flowchart LR
  A[导入文献] --> B[提取原文]
  B --> C[检索证据]
  C --> D[核对引用]`;

// Preview and Markdown export must resolve exactly the same local references.
const DRAFT_IMAGE = /!\[([^\]\n]*)\]\((sw-figure-\d+\.svg)\)/g;
function embeddedSvg(svg: string) {
  return (
    'data:image/svg+xml;charset=utf-8,' +
    encodeURIComponent(svg).replaceAll('(', '%28').replaceAll(')', '%29')
  );
}

type AttachedCsv = { name: string; content: string };
type ExportStatus = {
  kind: 'pending' | 'success' | 'error';
  message: string;
  svg: string;
};

function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
  } finally {
    URL.revokeObjectURL(url);
  }
}

const COPY_LABEL = { pending: '复制中…', copied: '已复制 ✓', failed: '重试' };
type CodeWrite = { code: string; status: keyof typeof COPY_LABEL };

function CodeCopyButton({ code }: { code: string }) {
  const [write, setWrite] = useState<CodeWrite | null>(null);
  // Editing the CSV or toggling the summary can replace code without changing tabs.
  if (write && write.code !== code) setWrite(null);

  useEffect(() => {
    if (write?.status !== 'copied') return;
    const timer = window.setTimeout(() => setWrite((w) => (w === write ? null : w)), 1500);
    return () => window.clearTimeout(timer);
  }, [write]);

  async function copy() {
    if (write?.status === 'pending') return;
    const request: CodeWrite = { code, status: 'pending' };
    setWrite(request);
    let status: CodeWrite['status'];
    try {
      await navigator.clipboard.writeText(code);
      status = 'copied';
    } catch {
      status = 'failed';
    }
    // Only the current request may update the visible code's feedback.
    setWrite((w) => (w === request ? { code, status } : w));
  }

  return (
    <>
      <button
        type="button"
        aria-live="polite"
        aria-disabled={write?.status === 'pending' || undefined}
        disabled={!code}
        onClick={() => void copy()}
      >
        {write ? COPY_LABEL[write.status] : '复制'}
      </button>
      {write?.status === 'failed' && (
        <span className="basis-full pb-1 text-ink-2" role="status">
          复制失败，请选择代码手动复制。
        </span>
      )}
    </>
  );
}

function citationEntry(paper: WorkspacePaper): string {
  const metadata = [
    paper.year,
    paper.arxivId ? 'arXiv:' + paper.arxivId : '本地文献库',
    paper.hasBinary && paper.sha256 ? 'PDF SHA-256: ' + paper.sha256 : '',
  ].filter(Boolean);
  return `${paper.title} (${metadata.join(' · ')})`;
}

// Textareas have no DOM range for a wrapped line. Measure the prefix with
// the same text width and typography, never modifying the editor or undo stack.
function showDraftBlock(editor: HTMLTextAreaElement, block: string | number, focus = false) {
  const start = typeof block === 'number' ? block : editor.value.indexOf(block);
  if (start < 0 || !editor.clientWidth) return;
  if (focus) {
    editor.focus({ preventScroll: true });
    editor.setSelectionRange(start, start);
  }
  if (!start) {
    editor.scrollTop = 0;
    if (focus) editor.scrollIntoView({ block: 'nearest' });
    return;
  }
  const probe = editor.cloneNode(false) as HTMLTextAreaElement;
  probe.removeAttribute('aria-label');
  probe.tabIndex = -1;
  probe.style.cssText =
    'position:fixed;visibility:hidden;overflow:hidden;height:0;min-height:0;border:0;width:' +
    editor.clientWidth +
    'px';
  probe.value = editor.value.slice(0, start) + 'x';
  editor.after(probe);
  const lineHeight = parseFloat(getComputedStyle(editor).lineHeight);
  editor.scrollTop = probe.scrollHeight - lineHeight * 2;
  probe.remove();
  editor.scrollIntoView({ block: 'nearest' });
}

interface ExcerptReceipt {
  source: string;
  message: string;
  block?: string;
  kind: 'inserted' | 'existing' | 'blocked' | 'undone';
}

export function CopilotVizPage({
  note,
  attachedCsv,
  onCsvChange,
}: {
  note?: EvidenceNote;
  attachedCsv?: AttachedCsv | null;
  onCsvChange?: (csv: AttachedCsv | null) => void;
} = {}) {
  const { papers, selectedPaperIds, llmConfig, serverLlm, setStudioTab } = useWorkspace();
  const labels = usePaperLabels(papers);
  const library = useMemo(
    () => papers.filter((paper) => paper.source !== 'demo' && selectedPaperIds.includes(paper.id)),
    [papers, selectedPaperIds],
  );

  const [point, setPoint] = useState<{ svg: string; index: number }>();
  const [mode, setMode] = useState<'chart' | 'mermaid'>('chart');
  const [consumed, setConsumed] = useState<typeof note>();
  const [writing, setWriting] = useState(() => {
    try {
      return !attachedCsv && sessionStorage.getItem('sw-studio-view') === 'writing';
    } catch {
      return false;
    }
  });
  const [editing, setEditing] = useState(false);
  const [tableOpen, setTableOpen] = useState(false);
  const [showCode, setShowCode] = useState(false);
  const [narrow, setNarrow] = useState(
    () => window.matchMedia?.('(max-width: 560px)').matches ?? false,
  );
  useEffect(() => {
    const query = window.matchMedia?.('(max-width: 560px)');
    if (!query) return;
    const sync = () => setNarrow(query.matches);
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  }, []);
  const [zoomed, setZoomed] = useState(false);
  const [english, setEnglish] = useState(false);
  const [localCsv, setLocalCsv] = useState<AttachedCsv | null>(null);
  const csvSource = attachedCsv === undefined ? localCsv : attachedCsv;
  const csv = csvSource?.content ?? EXAMPLE_CSV;
  const csvInput = useRef<HTMLInputElement>(null);
  const csvRead = useRef(0);
  const [csvNotice, setCsvNotice] = useState<{
    file: string;
    source: AttachedCsv | null;
    error?: string;
  } | null>(null);
  // A late read must not replace a newer attachment, a manual edit or a different workspace.
  useLayoutEffect(
    () => () => {
      csvRead.current++;
    },
    [csvSource],
  );
  if (csvNotice && csvNotice.source !== csvSource) setCsvNotice(null);
  const [mermaidFlow, setMermaidFlow] = useState(DEFAULT_MERMAID_FLOW);
  const [theme, setTheme] = useState<FigureTheme>('nature');
  const [chartKind, setChartKind] = useState<ChartKind>('bar');
  const [yCol, setYCol] = useState('');
  const [xCol, setXCol] = useState('');
  const [direction, setDirection] = useState<MetricDirection>();
  const [summaryRow, setSummaryRow] = useState(true);
  const [codeTab, setCodeTab] = useState<'tikz' | 'table' | 'mermaid'>('tikz');
  const [exportStatus, setExportStatus] = useState<ExportStatus | null>(null);
  const draftEditor = useRef<HTMLTextAreaElement>(null);
  const [draftSource, setDraftSource] = useState<string>();
  const [jump, setJump] = useState<{ block: string }>();
  useLayoutEffect(() => {
    const editor = draftEditor.current;
    if (jump && editor) showDraftBlock(editor, jump.block);
  }, [jump]);
  const { draft, setDraft, figures, setFigures, notes, setNotes, message } = useWritingDraft();
  useEffect(() => {
    try {
      sessionStorage.setItem('sw-studio-view', writing && draft.trim() ? 'writing' : 'chart');
    } catch {
      /* Private windows can disable persistence. */
    }
  }, [writing, draft]);
  useLayoutEffect(() => {
    const editor = draftEditor.current;
    if (!writing || !editor) return;
    // Session-local offsets only. A new receipt's own anchor takes priority.
    try {
      const saved = JSON.parse(sessionStorage.getItem('sw-studio-position') || 'null');
      if (saved && saved.size === editor.value.length && !note && !jump) {
        editor.setSelectionRange(saved.start, saved.end);
        editor.scrollTop = saved.top;
      }
    } catch {
      /* Unavailable storage leaves the default position. */
    }
    function remember() {
      if (!editor) return;
      try {
        sessionStorage.setItem(
          'sw-studio-position',
          JSON.stringify({
            size: editor.value.length,
            start: editor.selectionStart,
            end: editor.selectionEnd,
            top: editor.scrollTop,
          }),
        );
      } catch {
        /* optional */
      }
    }
    window.addEventListener('pagehide', remember);
    return () => {
      remember();
      window.removeEventListener('pagehide', remember);
    };
  }, [writing, note, jump]);
  const [revision, setRevision] = useState<{
    key: string;
    before: string;
    after: string;
    base: string;
    appended: string;
    replaceable: boolean;
  }>();
  const figureByKey = useMemo(() => new Map(figures.map((f) => [f.key, f])), [figures]);
  function exportDraft() {
    return draft.replace(DRAFT_IMAGE, (original, label: string, key: string) => {
      const figure = figureByKey.get(key);
      return figure ? '![' + label + '](' + embeddedSvg(figure.svg) + ')' : original;
    });
  }
  const [translationSource, setTranslationSource] = useState('');
  const [priorDraft, setPriorDraft] = useState<{
    text: string;
    inserted?: string;
    excerpt?: string;
  }>();
  const figureReceipt = useRef<HTMLDivElement>(null);
  const [figureKey, setFigureKey] = useState('');
  const linkedFigures = useMemo(() => {
    const linked = new Map<string, (typeof figures)[number] & { title: string }>();
    for (const match of draft.matchAll(DRAFT_IMAGE)) {
      const key = match[2]!;
      const figure = figureByKey.get(key);
      if (figure && !linked.has(key)) linked.set(key, { ...figure, title: match[1] || key });
    }
    return Array.from(linked.values());
  }, [draft, figureByKey]);
  const shownFigure = linkedFigures.find((f) => f.key === figureKey) ?? linkedFigures.at(-1);
  const shownSvg = shownFigure?.svg;
  const thumbnail = useMemo(() => (shownSvg ? embeddedSvg(shownSvg) : undefined), [shownSvg]);
  const [idea, setIdea] = useState('');
  const [writingStatus, setWritingStatus] = useState<string | ExcerptReceipt>('');
  const receipt = useRef<HTMLDivElement>(null);
  const shownReceipt = useRef<ExcerptReceipt>(undefined);
  // A hidden Activity replays effects when reopened. Only navigate on a new
  // insertion request, after StudioPane has saved the originating button.
  useEffect(() => {
    const target = receipt.current;
    const editor = draftEditor.current;
    if (
      typeof writingStatus === 'string' ||
      !target ||
      !editor ||
      shownReceipt.current === writingStatus
    )
      return;
    shownReceipt.current = writingStatus;
    if (writingStatus.block) showDraftBlock(editor, writingStatus.block);
    const pane = target.closest<HTMLElement>('.studio-scroll');
    if (pane) {
      // Preserve the full toolbar on tall screens. In short panes the
      // receipt and the first lines of the excerpt take precedence.
      const offset = pane.scrollTop - pane.getBoundingClientRect().top;
      const firstLines = editor.getBoundingClientRect().top + offset + 180;
      pane.scrollTop =
        firstLines <= pane.clientHeight ? 0 : target.getBoundingClientRect().top + offset - 6;
    }
    target.focus({ preventScroll: true });
  }, [writingStatus]);
  const [translation, setTranslation] = useState('');
  const [translating, setTranslating] = useState(false);
  const translationAbort = useRef<AbortController | null>(null);
  const codePanel = useRef<HTMLElement>(null);
  const options = useRef<HTMLElement>(null);
  const preview = useRef<HTMLDivElement>(null);
  const csvEditor = useRef<HTMLTextAreaElement>(null);
  const xAxis = useRef<HTMLSelectElement>(null);

  const hostedModel = llmConfig.mode === 'auto' ? serverLlm.model : undefined;
  useLayoutEffect(
    () => () => translationAbort.current?.abort(),
    [llmConfig.mode, llmConfig.baseUrl, llmConfig.apiKey, llmConfig.model, hostedModel],
  );

  // A repeated download starts a fresh notice, even when the filename is unchanged.
  useEffect(() => {
    if (exportStatus?.kind !== 'success') return;
    const timer = window.setTimeout(
      () => setExportStatus((current) => (current === exportStatus ? null : current)),
      2000,
    );
    return () => window.clearTimeout(timer);
  }, [exportStatus]);

  useEffect(() => {
    if (showCode) codePanel.current?.scrollIntoView?.({ block: 'nearest' });
  }, [showCode, codeTab]);

  const data = useMemo(() => prepareVizData(csv), [csv]);
  const plottedMetric = data.dataset.numericColumns.includes(yCol)
    ? yCol
    : data.dataset.numericColumns[0];
  const title = csvSource
    ? chartKind !== 'radar' && plottedMetric && /^latency[_ -]?ms$/i.test(plottedMetric)
      ? '时延（ms）'
      : undefined
    : 'Demo · ' + (chartKind === 'radar' ? 'Metrics' : plottedMetric);
  const viz = useMemo(
    () => planVizChart(data, { yCol, xCol, chartKind, title }),
    [data, yCol, xCol, chartKind, title],
  );
  const captionDirection = direction ?? (csvSource ? 'auto' : 'neutral');
  const captions = useMemo(
    () => describeVizChart(viz, captionDirection, 'explicit'),
    [viz, captionDirection],
  );
  const compactFigure =
    narrow &&
    (chartKind === 'radar' ||
      chartKind === 'scatter' ||
      (viz.dataset.rows.length <= 6 && (chartKind === 'bar' || chartKind === 'line')));
  const activeSvg = useMemo(
    () =>
      mode === 'chart'
        ? renderVizSvg(viz, theme, compactFigure)
        : renderMermaidFlowchartSvg(mermaidFlow, theme),
    [mode, viz, theme, mermaidFlow, compactFigure],
  );
  // A receipt belongs to the exported figure, not to the next data set.
  if (exportStatus && (exportStatus.svg !== activeSvg || writing)) setExportStatus(null);
  const isChart = mode === 'chart';
  const inspectBars = isChart && chartKind === 'bar' && viz.chartAvailable;
  const hasFigureKey =
    isChart && (chartKind === 'radar' || chartKind === 'scatter') && activeSvg.includes('<tspan');
  const index = point?.svg === activeSvg ? point.index : 0;
  const inspected = viz.dataset.rows[index];
  function inspectBar(event: React.SyntheticEvent<HTMLDivElement>) {
    if (!inspectBars || !(event.target instanceof SVGRectElement)) return;
    const bars = event.currentTarget.querySelectorAll('rect[rx="2"]');
    if (bars.length !== viz.dataset.rows.length) return;
    const i = Array.from(bars).indexOf(event.target);
    if (i >= 0 && i !== index) setPoint({ svg: activeSvg, index: i });
  }
  // Only TikZ uses the palette; the summary checkbox affects just booktabs.
  const codeTheme = codeTab === 'tikz' ? theme : undefined;
  const includeSummaryRow = codeTab === 'table' ? summaryRow : undefined;
  const copyableCode = useMemo(() => {
    if (mode === 'mermaid') return mermaidFlow;
    if (codeTab === 'table' && !viz.dataset.rows.length) return '';
    return renderVizCode(viz, codeTab, { theme: codeTheme, includeSummaryRow });
  }, [mode, mermaidFlow, viz, codeTab, codeTheme, includeSummaryRow]);
  const references = useMemo(() => splitWritingReferences(draft), [draft]);
  const linkedNotes = useMemo(
    () => Object.entries(notes).filter(([, block]) => references.body.includes(block)),
    [references.body, notes],
  );
  const bindings = useMemo(() => {
    const sources = new Map<number, Set<string>>();
    for (const [key, block] of linkedNotes) {
      const digest = key.match(/^(?:scholarweave:review:1|sw-pair):([a-f0-9]{64}):/)?.[1];
      const number = Number(block.match(/\[(\d+)\]$/)?.[1]);
      if (!digest || !Number.isSafeInteger(number) || number <= 0) continue;
      const files = sources.get(number) ?? new Set<string>();
      files.add(digest);
      sources.set(number, files);
    }
    return sources;
  }, [linkedNotes]);
  const writingAudit = useMemo(
    () =>
      auditWritingDraft(
        draft,
        library.map(({ title, sha256 }) => ({ title, sha256 })),
        bindings,
      ),
    [draft, library, bindings],
  );
  const svgAvailable = mode === 'chart' ? viz.chartAvailable : activeSvg.includes('<marker');
  const activeCode =
    copyableCode ||
    (codeTab === 'mermaid' && viz.chartAvailable
      ? 'Mermaid XY Chart 支持柱状图和折线图。可使用 TikZ 导出当前图表。'
      : '请导入数据并配置图表。');
  const langLabel =
    mode === 'mermaid' || codeTab === 'mermaid'
      ? 'Mermaid'
      : codeTab === 'table'
        ? 'LaTeX · booktabs'
        : 'LaTeX · TikZ / pgfplots';

  function selectView(view: 'chart' | 'mermaid' | 'writing') {
    setWriting(view === 'writing');
    if (view !== 'writing' && mode !== view) {
      setMode(view);
      setZoomed(false);
      setShowCode(false);
      setExportStatus(null);
    }
  }

  function insertFigure() {
    if (!svgAvailable) return;
    const { body, bibliography } = splitWritingReferences(draft);
    const id = figures.length + 1;
    const key = 'sw-figure-' + id + '.svg';
    const clean = (s: string) =>
      s.replace(/[\r\n]+/g, ' ').replace(/[[\]]/g, (x) => (x === '[' ? '〔' : '〕'));
    const source = isChart
      ? clean(csvSource?.name || '演示数据，不能作为研究结果')
      : 'Mermaid 方法流程图';
    const label = '图 ' + id + ' · ' + (isChart ? clean(viz.title) : '方法流程图');
    const block = [
      '![' + label + '](' + key + ')',
      label + '　来源：' + source,
      ...(isChart ? [clean(captions.captionZh), clean(captions.captionEn)] : []),
    ].join('\n\n');
    setFigures([...figures, { key, svg: activeSvg, demo: isChart && !csvSource }]);
    setPriorDraft({ text: draft, inserted: key });
    setFigureKey(key);
    setDraft([body.trimEnd(), block, bibliography].filter(Boolean).join('\n\n'));
    setWritingStatus('');
    selectView('writing');
    requestAnimationFrame(() => {
      figureReceipt.current?.focus({ preventScroll: true });
      figureReceipt.current?.scrollIntoView?.({ block: 'nearest' });
    });
  }

  function chooseMetric(column: string) {
    if (column === viz.yColumn) return;
    setYCol(column);
    setDirection(undefined);
  }

  function undoDraft() {
    if (!priorDraft) return;
    setDraft(priorDraft.text);
    if (priorDraft.inserted) {
      setFigures(figures.filter((f) => f.key !== priorDraft.inserted));
      setFigureKey('');
    }
    setPriorDraft(undefined);
    if (priorDraft.excerpt) {
      setWritingStatus({
        kind: 'undone',
        source: priorDraft.excerpt,
        message: '已撤销插入，草稿已恢复。',
      });
      return;
    }
    setWritingStatus(priorDraft.inserted ? '已撤销插图。' : '已恢复替换前的草稿。');
    requestAnimationFrame(() => draftEditor.current?.focus());
  }

  function changeCsv(value: AttachedCsv | null) {
    csvRead.current++;
    setCsvNotice(null);
    setExportStatus(null);
    if (!value) {
      setYCol('');
      setXCol('');
      setDirection(undefined);
    }
    if (attachedCsv === undefined) setLocalCsv(value);
    onCsvChange?.(value);
  }

  function appendSection(name: string) {
    const { body, bibliography } = splitWritingReferences(draft);
    const prefix = (body.trimEnd() ? body.trimEnd() + '\n\n' : '') + '## ' + name + '\n\n';
    setDraft(prefix + (bibliography ? '\n\n' + bibliography : ''));
    setWritingStatus('');
    setPriorDraft(undefined);
    requestAnimationFrame(() => {
      const editor = draftEditor.current;
      editor?.focus();
      editor?.setSelectionRange(prefix.length, prefix.length);
    });
  }

  function generateOutline() {
    const outline = buildGroundedWritingOutline(idea, library, citationEntry);
    if (!outline) {
      setWritingStatus('未找到与想法匹配的文献原文。请导入相关论文，或改用论文中的关键词。');
      return;
    }
    setPriorDraft(draft ? { text: draft } : undefined);
    setDraft(outline);
    setWritingStatus('提纲已引用文献原文与页码。请结合自己的实验补写结果。');
  }

  async function translateDraft(target: 'zh' | 'en') {
    const controller = new AbortController();
    translationAbort.current = controller;
    setTranslating(true);
    setTranslationSource(draft);
    setTranslation('');
    setWritingStatus('');
    try {
      const { body, bibliography } = splitWritingReferences(draft);
      const result = await translateAcademicText(body, {
        llmConfig,
        serverLlm,
        target,
        signal: controller.signal,
      });
      if (!controller.signal.aborted)
        setTranslation([result, bibliography].filter(Boolean).join('\n\n'));
    } catch {
      if (!controller.signal.aborted) setWritingStatus('翻译失败，请检查模型设置后重试。');
    } finally {
      if (translationAbort.current === controller) {
        translationAbort.current = null;
        setTranslating(false);
      }
    }
  }

  function downloadFile(filename: string, content: string, mime: string) {
    downloadBlob(filename, new Blob([content], { type: mime }));
    if (writing) setWritingStatus(`已导出 ${filename}`);
    else setExportStatus({ kind: 'success', svg: activeSvg, message: `已导出 ${filename}` });
  }

  async function downloadHighResPng() {
    const request: ExportStatus = { kind: 'pending', svg: activeSvg, message: '正在生成 PNG…' };
    setExportStatus(request);
    const url = URL.createObjectURL(new Blob([activeSvg], { type: 'image/svg+xml;charset=utf-8' }));
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const scale = 3;
      const [, width, height] = /viewBox="0 0 (\d+) (\d+)"/.exec(activeSvg) ?? [];
      const canvas = document.createElement('canvas');
      canvas.width = (Number(width) || img.width || 620) * scale;
      canvas.height = (Number(height) || img.height || 340) * scale;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!png?.size) throw new Error('PNG encoder unavailable');
      downloadBlob(`scholarweave-figure-${mode}-3x.png`, png);
      setExportStatus((current) =>
        current === request
          ? { ...request, kind: 'success', message: '已导出 3× 高清 PNG' }
          : current,
      );
    } catch {
      setExportStatus((current) =>
        current === request
          ? { ...request, kind: 'error', message: 'PNG 导出失败，请重试或下载 SVG。' }
          : current,
      );
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function handleCsvUpload(file: File | undefined) {
    if (!file) return;
    const id = ++csvRead.current;
    const notice = { file: file.name, source: csvSource };
    setExportStatus(null);
    setCsvNotice(notice);
    let text: string;
    try {
      text = await file.text();
    } catch {
      if (id === csvRead.current) setCsvNotice({ ...notice, error: '无法读取 CSV 文件。' });
      return;
    }
    if (id !== csvRead.current) return;
    if (!text.trim()) {
      setCsvNotice({ ...notice, error: 'CSV 文件为空。' });
      return;
    }
    changeCsv({ name: file.name, content: text });
    setYCol('');
    setXCol('');
    setDirection(undefined);
    setEditing(false);
  }

  function canAssociate(number: number, paper: WorkspacePaper) {
    const bound = bindings.get(number);
    return !bound || (bound.size === 1 && !!paper.sha256 && bound.has(paper.sha256));
  }

  function repairReference(number: number, paper: WorkspacePaper) {
    if (!canAssociate(number, paper)) {
      setWritingStatus('原文与引文来源不一致，请核对引用编号。');
      return;
    }
    const { bibliography, entries } = splitWritingReferences(draft);
    const matches = entries.filter((e) => e.number === number);
    if (number <= 0 || !Number.isSafeInteger(number) || matches.length > 1) {
      setWritingStatus('编号无效或重复，请先在草稿中手动整理编号。');
      draftEditor.current?.focus();
      return;
    }
    const entry = '[' + number + '] ' + citationEntry(paper).replace(/\s+/g, ' ');
    const lines = bibliography.split('\n');
    const rows = lines.flatMap((line, i) => {
      const match = line.match(/^[ \t]*(?:[-*][ \t]+)?\[(\d+)\](?:[ \t]|$)/);
      return match && Number(match[1]) === number ? [i] : [];
    });
    if (rows.length !== matches.length || rows.length > 1) {
      setWritingStatus('条目跨行或重复，请在草稿中手动修订。');
      draftEditor.current?.focus();
      return;
    }
    let next: string;
    if (rows.length) {
      lines[rows[0]!] = entry;
      next = draft.slice(0, draft.length - bibliography.length) + lines.join('\n');
    } else next = draft.trimEnd() + (bibliography ? '\n' : '\n\n## 参考文献\n') + entry;
    setPriorDraft(draft ? { text: draft } : undefined);
    setRevision(undefined);
    setDraft(next);
    setWritingStatus('已更新参考文献 [' + number + ']，正文未改。请核实引文是否支持论述。');
  }

  function insertCitationFromLibrary(paper: WorkspacePaper) {
    setWritingStatus('');
    setPriorDraft(undefined);
    setDraft((previous) => {
      const { body, bibliography, entries } = splitWritingReferences(previous);
      const reference = citationEntry(paper).replace(/\s+/g, ' ');
      const existing = entries.find((entry) => entry.text === reference);
      const seen = Array.from(previous.matchAll(/\[(\d+)\]/g), (match) => Number(match[1]));
      const number = existing?.number ?? Math.max(0, ...seen.filter(Number.isSafeInteger)) + 1;
      const newEntry = existing ? '' : `\n[${number}] ${reference}`;
      return `${body.trimEnd()} [${number}]\n\n${bibliography.trimEnd() || '## 参考文献'}${newEntry}`.trimStart();
    });
  }

  // The studio remains mounted while hidden. Consume a specific click once,
  // without replacing the user's current draft on the next visit.
  if (note && note !== consumed) {
    setConsumed(note);
    setRevision(undefined);
    setWritingStatus('');
    setWriting(true);
    const source = library.find(
      (p) => p.id === note.paperId && (!note.digest || note.digest === p.sha256),
    );
    const excerpt = note.excerpt;
    const fingerprint = source ? labels.get(source.id) : note.digest?.slice(0, 8);
    const origin = excerpt
      ? 'E' +
        excerpt.id +
        ' · 第 ' +
        excerpt.page +
        ' 页' +
        (fingerprint ? ' · #' + fingerprint : '')
      : '';
    if (excerpt) setJump(undefined);
    if (!source)
      setWritingStatus(
        excerpt
          ? { kind: 'blocked', source: origin, message: '未插入，请先勾选这篇文献。' }
          : '请重新勾选原文，再插入这条证据。',
      );
    else {
      const { body, bibliography, entries } = splitWritingReferences(draft);
      const reference = citationEntry(source).replace(/\s+/g, ' ');
      const existing = entries.find((e) => e.text === reference);
      const refs = Array.from(draft.matchAll(/\[(\d+)\]/g), (m) => Number(m[1]));
      const number =
        existing?.number ??
        refs.reduce((max, n) => (Number.isSafeInteger(n) ? Math.max(max, n) : max), 0) + 1;
      const cite = note.text
        .trim()
        .replace(/\[(\d+)\]/g, '〔$1〕')
        .split(/\r?\n/)
        .map((l) => '> ' + l)
        .join('\n');
      const block = cite + ' [' + number + ']';
      const key = note.reviewKey;
      const before = key ? notes[key] : undefined;
      const appended = [
        body,
        block,
        (bibliography.trimEnd() || '## 参考文献') +
          (existing ? '' : '\n[' + number + '] ' + reference),
      ]
        .filter(Boolean)
        .join('\n\n');
      if (body.includes(block)) {
        if (key) setDraftSource(key);
        if (excerpt)
          setWritingStatus({
            source: origin,
            block,
            kind: 'existing',
            message: '草稿已有这段原文 [' + number + ']，未重复插入。',
          });
        else {
          setJump({ block });
          setWritingStatus('草稿已包含同一条证据 [' + number + ']。');
        }
      } else if (key && before && body.trim()) {
        // Require an entire intact paragraph; never replace a user's edits.
        const parts = body.split(/\n\s*\n/);
        const replaceable =
          !!existing &&
          parts.filter((p) => p === before).length === 1 &&
          draft.indexOf(before) === draft.lastIndexOf(before);
        setRevision({ key, before, after: block, base: draft, appended, replaceable });
      } else {
        if (key) {
          setDraftSource(key);
          setNotes({ ...notes, [key]: block });
        }
        setPriorDraft(
          excerpt ? { text: draft, excerpt: origin } : draft ? { text: draft } : undefined,
        );
        setDraft(appended);
        if (excerpt)
          setWritingStatus({
            source: origin,
            block,
            kind: 'inserted',
            message: '已插入原文 [' + number + ']，请核对后引用。',
          });
        else {
          setJump({ block });
          setWritingStatus('已插入带页码的原文依据 [' + number + ']，请核对后引用。');
        }
      }
    }
  }

  function completeRevision(update: boolean) {
    if (!revision || revision.base !== draft || (update && !revision.replaceable)) return;
    setPriorDraft(draft ? { text: draft } : undefined);
    setDraft(update ? draft.replace(revision.before, () => revision.after) : revision.appended);
    setNotes({ ...notes, [revision.key]: revision.after });
    setDraftSource(revision.key);
    setJump({ block: revision.after });
    setWritingStatus(update ? '已更新原复核段，保留原引用编号。' : '已另存为新段。');
    setRevision(undefined);
  }
  const mermaidCode = !isChart || codeTab === 'mermaid';
  const xChoices =
    chartKind === 'scatter' ? viz.dataset.numericColumns.filter((col) => col !== viz.yColumn) : [];
  const showSetup = isChart && !viz.chartAvailable;
  const SetupIcon = chartKind === 'scatter' ? ChartScatter : ChartColumn;

  // Keep the editor in place even when editing invalidates the last source link.
  const draftNotes = writing ? Object.entries(notes) : [];
  const activeNote = linkedNotes.find(([key]) => key === draftSource) ?? linkedNotes.at(-1);
  const writingTools = (
    <>
      <div className="writing-outline">
        <input
          value={idea}
          onChange={(e) => setIdea(e.target.value)}
          aria-label="研究想法"
          placeholder="输入研究想法或文献关键词"
          className="min-w-0 flex-[1_1_220px] rounded-lg border border-line-field bg-bg-soft p-2 text-sm"
        />
        <button
          type="button"
          onClick={generateOutline}
          disabled={!library.length || !idea.trim() || translating}
          className="rounded-lg border border-line px-2 py-1 text-sm disabled:opacity-50"
        >
          {draft.trim() ? '以文献提纲替换草稿' : '从文献生成提纲'}
        </button>
      </div>
      <div className="writing-sources">
        {library.length ? (
          <select
            aria-label="从文献库插入引用"
            value=""
            onChange={(event) => {
              const paper = library.find((entry) => entry.id === event.target.value);
              if (paper) insertCitationFromLibrary(paper);
            }}
            className="w-full min-w-0 rounded-lg border border-line-field bg-bg-soft p-1.5"
          >
            <option value="">从文献库插入引用</option>
            {library.map((paper) => (
              <option key={paper.id} value={paper.id}>
                {paperLabel(labels, paper.id, paper.title)}
              </option>
            ))}
          </select>
        ) : (
          <span className="text-ink-3">导入并勾选论文后即可生成提纲和插入引用。</span>
        )}
      </div>
    </>
  );

  function focusPreview() {
    preview.current?.focus({ preventScroll: true });
    preview.current?.scrollIntoView?.({ block: 'nearest' });
  }

  return (
    <div className="sw-enter viz-studio">
      <h1 className="sr-only">科研制图与写作</h1>
      <div className="viz-modes" role="group" aria-label="制图与写作">
        {(
          [
            { id: 'chart', label: '实验图表', icon: ChartColumn },
            { id: 'mermaid', label: '方法架构图', icon: Workflow },
            { id: 'writing', label: '写作自查', icon: FilePenLine },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button
            type="button"
            key={id}
            aria-pressed={writing ? id === 'writing' : id === mode}
            onClick={() => selectView(id)}
          >
            <Icon size={16} />
            {label}
          </button>
        ))}
      </div>
      {!writing && draft.trim() && (
        <button
          type="button"
          className="resume-draft"
          onClick={() => {
            selectView('writing');
            requestAnimationFrame(() => draftEditor.current?.focus());
          }}
        >
          <FilePenLine size={16} aria-hidden />
          继续上次草稿{' '}
          <span>
            {writingAudit.wordCount} 字符 · {message}
          </span>
        </button>
      )}

      {writing ? (
        <section className="viz-writing" aria-label="学术写作蓝图自查">
          <div className="writing-editor">
            <header>
              <h2>学术写作自查</h2>
              <span>{writingAudit.wordCount} 字符</span>
              <button
                type="button"
                className="writing-save"
                onClick={() =>
                  downloadFile(
                    'ScholarWeave-draft.md',
                    exportDraft(),
                    'text/markdown;charset=utf-8',
                  )
                }
                disabled={!draft.trim()}
              >
                <Download size={15} />
                下载草稿
              </button>
            </header>
            <div className="draft-storage">
              <span role="status">{message}</span>
              <DraftReferences
                entries={references.entries}
                unresolved={writingAudit.unresolvedCitations}
                bindings={bindings}
                locate={(offset) => {
                  if (draftEditor.current) showDraftBlock(draftEditor.current, offset, true);
                }}
              />
              {(!!draft || !!figures.length) && (
                <button
                  type="button"
                  onClick={() => {
                    if (
                      !window.confirm(
                        '清空本机草稿和已插入的图表？文献库和单独保存的复核意见会保留。',
                      )
                    )
                      return;
                    setPriorDraft(undefined);
                    setDraftSource(undefined);
                    setJump(undefined);
                    setDraft('');
                    setNotes({});
                    setFigures([]);
                    setRevision(undefined);
                    setWritingStatus('');
                  }}
                >
                  清空本机草稿
                </button>
              )}
            </div>
            {shownFigure && (
              <div
                className="draft-figure"
                ref={figureReceipt}
                tabIndex={-1}
                role="group"
                aria-label={'草稿插图：' + shownFigure.title}
              >
                <img src={thumbnail} alt={shownFigure.title} />
                <div className="draft-figure-info">
                  <span>
                    {shownFigure.demo === true ? '演示数据' : '草稿插图'} · 下载时嵌入{' '}
                    {linkedFigures.length} 张图
                  </span>
                  {linkedFigures.length > 1 ? (
                    <select
                      aria-label="切换草稿插图"
                      value={shownFigure.key}
                      onChange={(event) => setFigureKey(event.target.value)}
                    >
                      {linkedFigures.map((f) => (
                        <option key={f.key} value={f.key}>
                          {f.title}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <strong title={shownFigure.title}>{shownFigure.title}</strong>
                  )}
                </div>
                <div className="draft-figure-actions">
                  <FigureStage
                    title={shownFigure.demo === true ? '演示数据' : '草稿插图'}
                    source={shownFigure.title}
                    svg={shownFigure.svg}
                    disabled={false}
                  />
                  {priorDraft?.inserted && (
                    <button type="button" onClick={undoDraft}>
                      撤销插入图 {figures.length}
                    </button>
                  )}
                </div>
              </div>
            )}
            {revision && revision.base === draft && (
              <section className="draft-revision" aria-label="比较复核意见">
                <strong>这组证据已引用过</strong>
                <p>
                  上次 · {revision.before.match(/个人复核意见 · ([^\n[]+)/)?.[1] || '待复核'} → 本次
                  · {revision.after.match(/个人复核意见 · ([^\n[]+)/)?.[1] || '待复核'}
                </p>
                {!revision.replaceable && <p>原段或引用已改动，为保护手写内容，仅可追加。</p>}
                <details>
                  <summary>对照两次引用</summary>
                  <pre>{revision.before + '\n\n' + revision.after}</pre>
                </details>
                <div>
                  <button
                    type="button"
                    disabled={!revision.replaceable}
                    onClick={() => completeRevision(true)}
                  >
                    更新原段
                  </button>
                  <button type="button" onClick={() => completeRevision(false)}>
                    另存为新段
                  </button>
                  <button type="button" onClick={() => setRevision(undefined)}>
                    取消
                  </button>
                </div>
              </section>
            )}
            {activeNote && linkedNotes.length > 1 && (
              <div className="draft-source-nav">
                <select
                  aria-label="切换草稿引文"
                  value={activeNote[0]}
                  onChange={(event) => {
                    const key = event.currentTarget.value;
                    const block = notes[key];
                    if (!block) return;
                    setDraftSource(key);
                    setJump({ block });
                  }}
                >
                  {linkedNotes.map(([key, block], i) => (
                    <option value={key} key={key}>
                      {i + 1} / {linkedNotes.length} · {block.match(/\[\d+\]$/)?.[0]}{' '}
                      {block.replace(/^>\s*/, '').split('\n')[0]}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    if (draftEditor.current)
                      showDraftBlock(draftEditor.current, activeNote[1], true);
                  }}
                >
                  定位引文
                </button>
              </div>
            )}
            {activeNote && (
              <DraftEvidence key={activeNote[0]} noteKey={activeNote[0]} labels={labels} />
            )}
            {library.length ? (
              !draftNotes.length && writingTools
            ) : (
              <details className="writing-plan">
                <summary>
                  文献提纲与引用 <span>需先勾选论文</span>
                </summary>
                {writingTools}
                <button type="button" onClick={() => setStudioTab('dedup')}>
                  打开文献库
                </button>
              </details>
            )}
            {typeof writingStatus !== 'string' && (
              <div
                ref={receipt}
                className="draft-arrival"
                tabIndex={-1}
                data-blocked={writingStatus.kind === 'blocked'}
              >
                <p role="status">
                  <strong>{writingStatus.source}</strong>
                  <span>{writingStatus.message}</span>
                </p>
                {!writingStatus.block && (
                  <button type="button" onClick={() => setStudioTab(null)}>
                    返回问答
                  </button>
                )}
                {writingStatus.kind === 'inserted' && priorDraft?.excerpt && (
                  <button type="button" onClick={undoDraft}>
                    撤销插入
                  </button>
                )}
              </div>
            )}
            <textarea
              ref={draftEditor}
              aria-label="学术草稿"
              rows={10}
              value={draft}
              onChange={(e) => {
                setPriorDraft(undefined);
                setWritingStatus('');
                setRevision(undefined);
                setDraft(e.target.value);
              }}
              placeholder="在这里写下研究内容，或从章节清单添加标题…"
              className="w-full rounded-xl border border-line-field bg-bg-soft p-2.5 text-sm text-ink"
            />
            {priorDraft &&
              !priorDraft.inserted &&
              !(typeof writingStatus !== 'string' && writingStatus.kind === 'inserted') && (
                <button className="writing-undo" type="button" onClick={undoDraft}>
                  {priorDraft.excerpt ? '撤销上次原文插入' : '撤销替换草稿'}
                </button>
              )}
            {!!library.length && draftNotes.length > 0 && writingTools}
            <div className="writing-translate">
              {(
                [
                  { target: 'en', label: '学术中译英' },
                  { target: 'zh', label: '学术英译中' },
                ] as const
              ).map(({ target, label }) => (
                <button
                  key={target}
                  type="button"
                  onClick={() => void translateDraft(target)}
                  disabled={
                    !draft.trim() || translating || !translationAvailable(llmConfig, serverLlm)
                  }
                  className="rounded-lg border border-line px-2 py-1 disabled:opacity-50"
                >
                  {label}
                </button>
              ))}
              {translating && (
                <button
                  type="button"
                  onClick={() => translationAbort.current?.abort()}
                  className="rounded-lg border border-line px-2 py-1"
                >
                  取消翻译
                </button>
              )}
              {!translationAvailable(llmConfig, serverLlm) && (
                <span className="text-ink-3">连接可用的语言模型后可翻译。</span>
              )}
            </div>
            {typeof writingStatus === 'string' && writingStatus && (
              <p role="status" className="m-0 text-sm text-ink-2">
                {writingStatus}
              </p>
            )}
            {translation && translationSource !== draft && (
              <p className="writing-warning">草稿已修改，以下译文对应修改前的内容。</p>
            )}
            {translation && (
              <textarea
                aria-label="学术翻译结果"
                readOnly
                rows={7}
                value={translation}
                className="w-full rounded-xl border border-line-field bg-bg-soft p-2.5 text-sm"
              />
            )}
          </div>
          <WritingChecklist
            started={!!draft.trim()}
            unfinished={draft.match(/【待补】/g)?.length ?? 0}
            audit={writingAudit}
            repair={
              library.length ? (
                <div className="writing-repair">
                  {writingAudit.unresolvedCitations.slice(0, 5).map((n) => (
                    <label key={n}>
                      修订 [{n}]
                      <select
                        disabled={translating}
                        aria-label={'为 [' + n + '] 回选文献'}
                        value=""
                        onChange={(e) => {
                          const source = library.find((p) => p.id === e.target.value);
                          if (source) repairReference(n, source);
                        }}
                      >
                        <option value="">
                          {bindings.has(n)
                            ? bindings.get(n)?.size !== 1
                              ? '多份原件共用编号，请手动分开'
                              : library.some((p) => canAssociate(n, p))
                                ? '选择引文对应的原件'
                                : '请重新勾选引文原件'
                            : '选择要关联的原文'}
                        </option>
                        {library.map((p) => (
                          <option key={p.id} value={p.id} disabled={!canAssociate(n, p)}>
                            {paperLabel(labels, p.id, p.title)}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                  <small>只更新相应编号的参考文献，可撤销。匹配条目不代表论述已核验。</small>
                </div>
              ) : (
                <button
                  className="writing-pick"
                  type="button"
                  onClick={() => setStudioTab('dedup')}
                >
                  去文献与版本导入原文
                </button>
              )
            }
            onAppend={appendSection}
          />
        </section>
      ) : (
        <>
          <div className="viz-exports">
            {isChart && csvNotice && (
              <div className="viz-retained">
                <span>仍用</span>
                <strong title={csvSource?.name}>{csvSource?.name ?? '演示数据'}</strong>
                <button
                  type="button"
                  onClick={() => {
                    csvInput.current?.focus({ preventScroll: true });
                    csvInput.current?.closest('.viz-source')?.scrollIntoView({ block: 'center' });
                  }}
                >
                  回到导入 ↑
                </button>
              </div>
            )}
            <button
              type="button"
              disabled={!svgAvailable}
              onClick={insertFigure}
              title="插入当前图像、数据来源与图注"
            >
              <FilePenLine size={15} />
              插入草稿
            </button>
            <FigureStage
              title={isChart ? '实验图表' : '方法架构图'}
              source={isChart ? (csvSource?.name ?? '演示数据') : 'Mermaid'}
              svg={activeSvg}
              captions={isChart ? captions : undefined}
              disabled={!svgAvailable}
            />
            <button
              type="button"
              disabled={!svgAvailable}
              onClick={() =>
                downloadFile(`scholarweave-${mode}.svg`, activeSvg, 'image/svg+xml;charset=utf-8')
              }
            >
              下载 SVG
            </button>
            <button
              type="button"
              className="viz-primary"
              onClick={downloadHighResPng}
              aria-busy={exportStatus?.kind === 'pending'}
              disabled={!svgAvailable || exportStatus?.kind === 'pending'}
            >
              <Download size={16} />
              导出 3× PNG
            </button>
            <span role="status" data-kind={exportStatus?.kind}>
              {exportStatus?.message}
            </span>
          </div>

          <div className="viz-paper">
            <div className="viz-source" data-file={isChart && !!csvSource}>
              {isChart ? (
                <>
                  <span className="viz-figure-label">Fig. 1</span>
                  <div className="viz-dataset">
                    <span
                      className="viz-source-name"
                      data-example={!csvSource}
                      title={csvSource?.name}
                    >
                      {csvSource?.name ?? '演示数据'}
                    </span>
                    <span className="viz-dimensions">
                      {data.dataset.rows.length} 行 × {data.dataset.headers.length} 列
                    </span>
                  </div>
                  <button
                    type="button"
                    className="viz-table-toggle"
                    title={tableOpen ? '收起数据表' : '查看数据表'}
                    aria-label={tableOpen ? '收起数据表' : '查看数据表'}
                    aria-controls={tableOpen ? 'viz-table' : undefined}
                    aria-expanded={tableOpen}
                    onClick={() => {
                      setTableOpen(!tableOpen);
                      setEditing(false);
                    }}
                  >
                    <Table2 size={16} />
                    <span>数据表</span>
                  </button>
                  <button
                    type="button"
                    aria-expanded={editing}
                    aria-controls={editing ? 'viz-data-editor' : undefined}
                    onClick={() => {
                      setEditing(!editing);
                      setTableOpen(false);
                    }}
                  >
                    {editing ? <Check size={14} /> : <Pencil size={14} />}
                    {editing ? '完成编辑' : '编辑数据'}
                  </button>
                  <label className="viz-import">
                    <FileUp size={15} />
                    导入 CSV
                    <input
                      ref={csvInput}
                      aria-describedby={csvNotice ? 'viz-csv-notice' : undefined}
                      type="file"
                      accept=".csv,.tsv,text/csv"
                      className="sr-only"
                      onChange={(e) => {
                        void handleCsvUpload(e.target.files?.[0]);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </>
              ) : (
                <span className="viz-source-name">Mermaid 流程图</span>
              )}
              <button
                type="button"
                className="viz-to-options"
                onClick={() => {
                  options.current?.scrollIntoView?.({ block: 'nearest' });
                  options.current?.querySelector('select')?.focus({ preventScroll: true });
                }}
                title="图表设置"
                aria-label="图表设置"
              >
                <SlidersHorizontal size={15} aria-hidden />
                <span>设置</span>
              </button>
              <button
                type="button"
                className="viz-zoom"
                disabled={showSetup}
                aria-label={zoomed ? '还原图表' : '放大图表'}
                title={zoomed ? '还原图表' : '放大图表'}
                aria-pressed={zoomed}
                onClick={() => setZoomed(!zoomed)}
              >
                {zoomed ? <ZoomOut size={17} /> : <ZoomIn size={17} />}
              </button>
            </div>

            {isChart && csvNotice && (
              <div className="viz-import-notice" data-error={!!csvNotice.error}>
                <div id="viz-csv-notice" role={csvNotice.error ? 'alert' : 'status'}>
                  <strong>{csvNotice.error ?? '正在读取 CSV…'}</strong>
                  <span title={csvNotice.file}>{csvNotice.file}</span>
                  <small>仍显示{csvSource ? '原数据' : '演示数据'}，导出和插图使用当前图表。</small>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    csvInput.current?.focus({ preventScroll: true });
                    csvInput.current?.click();
                  }}
                  aria-label="重新选择 CSV"
                >
                  重选
                </button>
              </div>
            )}
            {isChart && tableOpen && (
              <FigureDataTable
                dataset={data.dataset}
                metric={chartKind === 'radar' ? undefined : viz.yColumn}
                onMetric={chartKind === 'radar' ? undefined : chooseMetric}
              />
            )}
            {isChart && editing && (
              <div id="viz-data-editor" className="viz-editor">
                <textarea
                  ref={csvEditor}
                  aria-label="实验 CSV 数据"
                  rows={6}
                  value={csv}
                  spellCheck={false}
                  onChange={(e) =>
                    changeCsv({ name: csvSource?.name ?? '手动录入.csv', content: e.target.value })
                  }
                />
                {csvSource && (
                  <button type="button" onClick={() => changeCsv(null)}>
                    恢复示例
                  </button>
                )}
              </div>
            )}

            {showSetup ? (
              <div
                ref={preview}
                className="viz-setup"
                tabIndex={-1}
                role="group"
                aria-labelledby="viz-next-step"
                aria-describedby="viz-next-detail"
              >
                <SetupIcon aria-hidden />
                {xChoices.length === 0 ? (
                  <>
                    <h2 id="viz-next-step">
                      {chartKind === 'scatter'
                        ? '散点图需要两个数值列'
                        : chartKind === 'radar'
                          ? '雷达图需要至少三个数值列'
                          : '未找到可绘图的数值列'}
                    </h2>
                    <p id="viz-next-detail">
                      已识别 {viz.dataset.numericColumns.length} 个数值列。请补充数据或检查空值。
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setEditing(true);
                        setTableOpen(false);
                        requestAnimationFrame(() => csvEditor.current?.focus());
                      }}
                    >
                      检查数据
                    </button>
                  </>
                ) : (
                  <>
                    <h2 id="viz-next-step">选择散点图横轴</h2>
                    <p id="viz-next-detail">纵轴：{viz.yColumn}</p>
                    <div className="viz-axis-choices">
                      {xChoices.slice(0, 3).map((column) => (
                        <button
                          key={column}
                          type="button"
                          onClick={() => {
                            setXCol(column);
                            requestAnimationFrame(focusPreview);
                          }}
                        >
                          {column}
                        </button>
                      ))}
                      {xChoices.length > 3 && (
                        <button type="button" onClick={() => xAxis.current?.focus()}>
                          更多指标
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            ) : (
              <figure>
                <div
                  ref={preview}
                  onPointerOver={inspectBar}
                  onPointerDown={inspectBar}
                  data-bars={inspectBars}
                  data-keyed={hasFigureKey}
                  className="viz-preview"
                  role="img"
                  aria-label={isChart ? '图表预览' : 'Mermaid 方法流程图'}
                  aria-describedby={isChart ? 'viz-caption' : undefined}
                  data-zoomed={zoomed}
                  tabIndex={zoomed || hasFigureKey ? 0 : -1}
                  dangerouslySetInnerHTML={{ __html: activeSvg }}
                />
                {inspectBars && inspected && csvSource && viz.yColumn && (
                  <div className="viz-readout">
                    <div className="viz-point-picker">
                      <span aria-hidden="true">
                        {index + 1} / {viz.dataset.rows.length}
                      </span>
                      <ChevronDown size={14} aria-hidden />
                      <select
                        aria-label="查看柱形图数据点"
                        value={index}
                        onChange={(event) =>
                          setPoint({ svg: activeSvg, index: Number(event.target.value) })
                        }
                      >
                        {viz.dataset.rows.map((r, i) => (
                          <option key={i} value={i}>
                            [{i + 1}] {r[viz.dataset.labelColumn]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <output aria-live="polite">
                      <span>{inspected[viz.dataset.labelColumn]}</span>{' '}
                      <b>
                        {title || viz.yColumn} · {inspected[viz.yColumn]}
                      </b>
                    </output>
                  </div>
                )}
                {isChart && (
                  <figcaption id="viz-caption">
                    <button
                      type="button"
                      onClick={() => setEnglish(!english)}
                      aria-label={english ? '查看中文图注' : '查看英文图注'}
                    >
                      <Languages size={15} aria-hidden />
                      {english ? '中文' : 'EN'}
                    </button>
                    <p lang={english ? 'en' : 'zh-CN'}>
                      {english ? captions.captionEn : captions.captionZh}
                    </p>
                  </figcaption>
                )}
              </figure>
            )}
          </div>

          <section ref={options} className="viz-options" aria-label="图表设置">
            <h2 className="viz-config">
              <SlidersHorizontal aria-hidden size={16} />
              {isChart ? '图表设置' : '流程图设置'}
              <button type="button" onClick={focusPreview}>
                返回预览 ↑
              </button>
            </h2>
            {isChart && (
              <div className="viz-chart-picker">
                <label>
                  图表类型
                  <select
                    aria-label="图表类型"
                    value={chartKind}
                    onChange={(e) => setChartKind(e.target.value as ChartKind)}
                  >
                    {CHARTS.map(({ id, label }) => (
                      <option key={id} value={id}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <div role="group" aria-label="快速切换图形">
                  {CHARTS.map(({ id, label, Icon }) => (
                    <button
                      type="button"
                      key={id}
                      title={label}
                      aria-pressed={chartKind === id}
                      aria-label={`切换为${label}`}
                      onClick={() => setChartKind(id)}
                    >
                      <Icon size={19} />
                    </button>
                  ))}
                </div>
              </div>
            )}
            <label>
              <span className="viz-theme-title">
                {isChart ? '期刊主题' : '配色主题'}
                <span className="viz-swatches" aria-hidden="true">
                  {figurePalette(theme).map((color) => (
                    <i key={color} style={{ backgroundColor: color }} />
                  ))}
                </span>
              </span>
              <select
                aria-label={isChart ? '期刊主题' : '配色主题'}
                value={theme}
                onChange={(e) => setTheme(e.target.value as FigureTheme)}
              >
                <option value="nature">Nature</option>
                <option value="science">Science</option>
                <option value="ieee">IEEE</option>
                <option value="okabeIto">Okabe-Ito</option>
              </select>
            </label>
            {isChart && chartKind !== 'radar' && (
              <>
                <label>
                  {chartKind === 'scatter' ? '纵轴指标' : '指标列'}
                  <select
                    aria-label="指标列"
                    value={viz.yColumn ?? ''}
                    onChange={(e) => chooseMetric(e.target.value)}
                  >
                    {!viz.yColumn && <option value="">无数值列</option>}
                    {viz.dataset.numericColumns.map((col) => (
                      <option key={col}>{col}</option>
                    ))}
                  </select>
                </label>
                {chartKind === 'scatter' && (
                  <label>
                    散点图横轴
                    <select
                      ref={xAxis}
                      aria-label="散点图横轴"
                      value={viz.xColumn ?? ''}
                      onChange={(e) => setXCol(e.target.value)}
                    >
                      <option value="">选择横轴数值列</option>
                      {xChoices.map((col) => (
                        <option key={col}>{col}</option>
                      ))}
                    </select>
                  </label>
                )}
                <label>
                  指标方向
                  <select
                    aria-label="指标方向"
                    value={captionDirection}
                    onChange={(e) => setDirection(e.target.value as MetricDirection)}
                  >
                    <option value="auto">自动识别</option>
                    <option value="lower">越小越好</option>
                    <option value="higher">越大越好</option>
                    <option value="neutral">仅描述</option>
                  </select>
                </label>
              </>
            )}
            {!isChart && (
              <label className="viz-editor">
                Mermaid 方法流程图代码
                <textarea
                  aria-label="Mermaid 方法流程图代码"
                  rows={6}
                  placeholder="flowchart LR"
                  value={mermaidFlow}
                  spellCheck={false}
                  onChange={(e) => setMermaidFlow(e.target.value)}
                />
              </label>
            )}
          </section>

          <section ref={codePanel} className="viz-code" aria-label="图表代码">
            {isChart && (
              <div className="viz-code-actions">
                <span>
                  <FileCode2 size={16} aria-hidden />
                  代码
                </span>
                {(
                  [
                    { id: 'tikz', label: 'TikZ' },
                    { id: 'table', label: 'LaTeX 三线表' },
                    { id: 'mermaid', label: 'Mermaid' },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    aria-expanded={showCode && codeTab === t.id}
                    aria-controls={showCode ? 'viz-code-preview' : undefined}
                    onClick={() => {
                      setShowCode(!showCode || codeTab !== t.id);
                      setCodeTab(t.id);
                    }}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            )}

            {(!isChart || showCode) && (
              <div id="viz-code-preview">
                {mode === 'chart' && codeTab === 'table' && viz.dataset.rows.length > 0 && (
                  <>
                    <label className="flex items-center gap-2 text-xs text-ink-2">
                      <input
                        type="checkbox"
                        checked={summaryRow}
                        onChange={(e) => setSummaryRow(e.target.checked)}
                      />
                      汇总行（均值 ± 总体标准差）
                    </label>
                    <div className="max-h-64 overflow-auto rounded-lg border border-line">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr>
                            {viz.dataset.headers.map((column) => (
                              <th key={column} className="border-b border-line px-2 py-1">
                                {column}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {viz.dataset.rows.map((row, index) => (
                            <tr key={index}>
                              {viz.dataset.headers.map((column) => (
                                <td key={column} className="px-2 py-1">
                                  {row[column]}
                                </td>
                              ))}
                            </tr>
                          ))}
                          {summaryRow && viz.stats.length > 0 && (
                            <tr aria-label="均值 ± 总体标准差">
                              {viz.dataset.headers.map((column) => {
                                const stat = viz.stats.find((entry) => entry.column === column);
                                return (
                                  <td key={column} className="border-t border-line px-2 py-1">
                                    {stat
                                      ? `${stat.mean.toFixed(2)} ± ${stat.std.toFixed(2)}`
                                      : '均值 ± SD'}
                                  </td>
                                );
                              })}
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}

                <div className="sw-code-frame">
                  <div className="sw-code-frame-bar">
                    <span className="font-mono">{langLabel}</span>
                    {copyableCode && (
                      <button
                        type="button"
                        onClick={() =>
                          downloadFile(
                            mermaidCode
                              ? 'scholarweave-figure.mmd'
                              : codeTab === 'table'
                                ? 'scholarweave-table.tex'
                                : 'scholarweave-figure.tex',
                            copyableCode,
                            'text/plain;charset=utf-8',
                          )
                        }
                      >
                        {mermaidCode ? '下载 .mmd' : '下载 .tex'}
                      </button>
                    )}
                    <CodeCopyButton code={copyableCode} />
                  </div>
                  {isChart && <pre className="sw-code-frame-body max-h-64">{activeCode}</pre>}
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
