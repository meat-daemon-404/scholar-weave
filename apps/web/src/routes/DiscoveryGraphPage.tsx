import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  ArrowDown,
  ArrowDownLeft,
  BookOpen,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  Orbit,
  ArrowLeft,
  ArrowUp,
  ArrowUpRight,
  FileText,
  LibraryBig,
  Minus,
  Network,
  Plus,
  Scan,
  Search,
  X,
} from 'lucide-react';
import {
  DEMO_GRAPH_PAPERS,
  buildCitationGraph,
  citationArxivKey,
  getGraphPaperMetadata,
  findRepositoryUrl,
  findShortestCitationPath,
  generateGroundedSurvey,
  inferCitationYear,
  layoutCitationNodes,
  normalizeArxivId,
  scoreArxivRecommendations,
  type ArxivCandidate,
  type ArxivFeedback,
  type GraphPaperNode,
  type CitationGraphNode,
  type CitationGraphResult,
  type CitationReview,
  type RecommendedArxivPaper,
} from '@scholarweave/research-engine';
import { useShelf } from '../lib/shelf';
import { fetchAndParseArxivPdf } from '../components/arxiv-pdf-loader';
import { loadPaperPages } from '../lib/pdf-idb';
import { useWorkspace } from '../lib/workspace-store';
import {
  connectedFirst,
  networkCurve,
  placeNetwork,
  ORBIT_LIMIT,
  type PlotPoint,
} from '../lib/graph-layout';
import { CitationWalk } from '../components/CitationWalk';
import { citationHops, type CitationHop } from '../lib/citation-path';
import './discovery-graph.css';

const COMMUNITY_COLORS: Record<number, string> = {
  0: '#234cd2',
  1: '#13736e',
  2: '#a35208',
  3: '#7942ac',
  4: '#57637c',
};

// The built-in corpus has stable short identifiers. Imported labels must
// come from that paper, never from the example IDs.
const EXAMPLE_LABELS: Record<string, string> = {
  'mcculloch-1943': 'McCulloch',
  'lecun-1998': 'LeCun',
  'bengio-2003': 'Bengio',
  'alexnet-2012': 'AlexNet',
  'word2vec-2013': 'Word2Vec',
  'sutskever-2014': 'Seq2Seq',
  'bahdanau-2015': 'Bahdanau',
  'resnet-2015': 'ResNet',
  'transformer-2017': 'Transformer',
  'bert-2018': 'BERT',
  'gpt2-2019': 'GPT-2',
  'rag-2020': 'RAG',
  'vit-2020': 'ViT',
  'ddpm-2020': 'DDPM',
  'clip-2021': 'CLIP',
  'react-2022': 'ReAct',
  'flashattn-2022': 'FlashAttention',
  'pinn-optics-2023': 'PINN Optics',
  'udl-2023': 'UDL',
  'reflexion-2023': 'Reflexion',
  'deepseek-r1-2025': 'DeepSeek-R1',
  'donn-2025': 'DONN',
};

const WATCH_INTERVAL_MS = 11 * 60_000;
const FEEDBACK_KEY = 'sw-arxiv-discovery-feedback-v1';
const ACTION = 'sw-net-button';
const GRAPH_KEY = '箭头指向被引文献，节点大小表示 PageRank。';

function paperLabel(paper: CitationGraphNode, example: boolean) {
  return (example ? EXAMPLE_LABELS[paper.id] : paper.shortTitle) || paper.title;
}

function searchKey(text: string) {
  return text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
}

// Similar filenames can have identical visible prefixes in a narrow node.
// Use a literal distinguishing word, not a generated title or inferred year.
// Group before filtering so captions survive community and layout changes.
function graphDisambiguators(nodes: CitationGraphNode[]) {
  const groups = new Map<string, CitationGraphNode[]>();
  for (const node of nodes) {
    const prefix = searchKey(paperLabel(node, false)).slice(0, 8);
    const group = groups.get(prefix) ?? [];
    group.push(node);
    groups.set(prefix, group);
  }
  const labels = new Map<string, string>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const counts = new Map<string, number>();
    const entries = group.map((node) => {
      const words = node.title.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
      for (const word of new Set(words.map(searchKey))) {
        counts.set(word, (counts.get(word) ?? 0) + 1);
      }
      return { node, words };
    });
    for (const { node, words } of entries) {
      const caption = paperLabel(node, false);
      const token = words
        .reverse()
        .find(
          (word) =>
            counts.get(searchKey(word)) === 1 && /\p{L}/u.test(word) && !caption.startsWith(word),
        );
      if (token) labels.set(node.id, '…' + token);
    }
  }
  return labels;
}

function graphSearch(nodes: CitationGraphNode[], search: string, example: boolean) {
  const query = searchKey(search);
  const exact = new Set<string>();
  const partial = new Set<string>();
  if (!query) return exact;
  for (const node of nodes) {
    const fields = [
      node.title,
      node.bibliographicTitle,
      paperLabel(node, example),
      node.arxivId,
      node.arxivId && 'arXiv:' + node.arxivId,
      ...(node.aliases ?? []),
      ...(node.authors ?? []),
      node.year ? String(node.year) : '',
      node.communityLabel,
    ];
    for (const field of fields) {
      if (!field) continue;
      const value = searchKey(field);
      if (value === query) exact.add(node.id);
      if (value.includes(query)) partial.add(node.id);
    }
  }
  // Enter on an exact short name must not jump to another paper mentioning it.
  return exact.size ? exact : partial;
}

function matchLabel(evidence: NonNullable<CitationGraphResult['edges'][number]['evidence']>) {
  if (evidence.method === 'manual') return '人工确认';
  if (evidence.method === 'doi') return 'DOI 匹配';
  if (evidence.method === 'arxiv') return 'arXiv 匹配';
  return evidence.corroborated ? '题名、作者与年份相符' : '题名匹配';
}

function readFeedback(): ArxivFeedback[] {
  try {
    const entries = JSON.parse(localStorage.getItem(FEEDBACK_KEY) ?? '[]') as ArxivFeedback[];
    return Array.isArray(entries)
      ? entries.filter(
          (entry) =>
            entry &&
            typeof entry.arxivId === 'string' &&
            Array.isArray(entry.topics) &&
            (entry.vote === 1 || entry.vote === -1),
        )
      : [];
  } catch {
    return [];
  }
}

interface ArxivSearchResult {
  arxivId: string;
  title: string;
  authors: string[];
  year: number;
  abstract: string;
  categories: string[];
}

interface CanvasProps {
  disambiguators: ReadonlyMap<string, string>;
  example: boolean;
  nodes: CitationGraphNode[];
  edges: CitationGraphResult['edges'];
  selected: CitationGraphNode;
  path: string[] | null;
  pathEdges: Set<string>;
  search: string;
  matches: Set<string>;
  onSearch: (term: string) => void;
  onSelect: (id: string) => void;
  target: string;
  steps: CitationHop[];
  step: number;
  onStep: (index: number) => void;
  onTarget: (id: string, guided?: boolean) => void;
}

const ORBIT_COLORS: Record<number, string> = {
  0: '#80bdff',
  1: '#50ead1',
  2: '#ffc47b',
  3: '#c99bff',
  4: '#e0e9ff',
};

// Preserve the engine's chronological grid. Project its axes into the actual
// pane, not the browser width. A portrait pane can read the same grid downwards.
function fitGrid(
  nodes: CitationGraphNode[],
  layout: ReturnType<typeof layoutCitationNodes>,
  size: { width: number; height: number },
) {
  const { positions } = layout;
  const points = Array.from(positions.values());
  const xs = Array.from(new Set(points.map((point) => point.x)));
  const ys = Array.from(new Set(points.map((point) => point.y)));
  const landscape = size.width > size.height;
  const transpose = landscape ? xs.length < ys.length : xs.length > ys.length;
  const columns = transpose ? ys.length : xs.length;
  const rows = transpose ? xs.length : ys.length;
  const scale = Math.max(1, (columns * 98) / size.width, (rows * 88) / size.height);
  const width = size.width * scale;
  const height = size.height * scale;
  const cellWidth = width / columns;
  const cellHeight = height / rows;
  const grid = new Map<string, PlotPoint>();
  const colIndex = new Map(xs.map((x, i) => [x, i]));
  const rowIndex = new Map(ys.map((y, i) => [y, i]));
  for (const node of nodes) {
    const pos = positions.get(node.id);
    if (!pos) continue;
    const column = colIndex.get(pos.x) ?? 0;
    const row = rowIndex.get(pos.y) ?? 0;
    grid.set(node.id, {
      x: ((transpose ? row : column) + 0.5) * cellWidth,
      y: ((transpose ? column : row) + 0.5) * cellHeight - 6,
      r: 17 + Math.min(6, node.pageRank * 61),
      labelWidth: cellWidth - 8,
    });
  }
  return { width, height, cellWidth, grid };
}

// Bend same-axis connections clear of intervening nodes and stop the
// arrowhead at the *cited* paper, even when tracing a path in reverse.
function citationCurve(from: PlotPoint, to: PlotPoint) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const cx = (from.x + to.x) / 2 + (dx === 0 ? Math.sign(dy) * 66 : 0);
  const cy = (from.y + to.y) / 2 - (dy === 0 ? Math.min(55, Math.abs(dx) / 6) : 0);
  const end = (to.r + 5) / Math.hypot(cx - to.x, cy - to.y);
  return `M ${from.x} ${from.y} Q ${cx} ${cy} ${to.x + (cx - to.x) * end} ${to.y + (cy - to.y) * end}`;
}

const ZOOM_STEPS = [0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8];
const FIT = ZOOM_STEPS.indexOf(1);

function CitationCanvas({
  disambiguators,
  example,
  nodes,
  edges,
  selected,
  path,
  pathEdges,
  search,
  matches,
  onSearch,
  onSelect,
  target,
  steps,
  step,
  onStep,
  onTarget,
}: CanvasProps) {
  const [projecting, setProjecting] = useState(false);
  const screen = useRef<HTMLDialogElement>(null);
  const projectionSwitch = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const [previousZoom, setPreviousZoom] = useState(FIT);
  const hop = steps[step];
  const detail = (hop && nodes.find((node) => node.id === hop.to)) || selected;
  const suggestion =
    example && !target && nodes.length === DEMO_GRAPH_PAPERS.length
      ? selected.id === 'mcculloch-1943'
        ? 'transformer-2017'
        : 'mcculloch-1943'
      : '';
  const captionFor = (paper: CitationGraphNode) =>
    disambiguators.get(paper.id) ?? paperLabel(paper, example);
  const viewport = useRef<HTMLDivElement>(null);
  const layout = useMemo(() => layoutCitationNodes(nodes), [nodes]);
  const [size, setSize] = useState({ width: layout.width, height: layout.height });
  const [chronology, setChronology] = useState(false);
  const network = !chronology && nodes.length <= ORBIT_LIMIT;
  const [zoomIndex, setZoomIndex] = useState(FIT);
  const [previewId, setPreviewId] = useState('');
  const preview = previewId ? nodes.find((node) => node.id === previewId) : undefined;
  const zoom = ZOOM_STEPS[zoomIndex] ?? 1;
  const { width, height, grid } = useMemo(
    () => (network ? placeNetwork(nodes, edges, size) : fitGrid(nodes, layout, size)),
    [network, nodes, edges, layout, size],
  );
  const lines = useMemo(
    () =>
      edges.flatMap((edge) => {
        const from = grid.get(edge.source),
          to = grid.get(edge.target);
        if (!from || !to) return [];
        return [
          {
            ...edge,
            key: edge.source + '->' + edge.target,
            curve: network ? networkCurve(from, to, grid, width, height) : citationCurve(from, to),
          },
        ];
      }),
    [edges, grid, width, height, network],
  );
  const links = useMemo(() => {
    const ids = new Set<string>();
    for (const edge of lines) {
      if (edge.source === selected.id) ids.add(edge.target);
      if (edge.target === selected.id) ids.add(edge.source);
    }
    return ids;
  }, [lines, selected.id]);
  const selectedPoint = grid.get(hop?.to ?? selected.id);
  const previewPoint = preview && grid.get(preview.id);
  const hasSearch = Boolean(search.trim());
  const results = useMemo(() => Array.from(matches), [matches]);
  const position = results.indexOf(selected.id);

  function moveMatch(direction: 1 | -1) {
    if (!results.length) return;
    // When the current paper is outside the results, start at the nearest end.
    const from = position < 0 && direction === -1 ? 0 : position;
    const id = results[(from + direction + results.length) % results.length];
    if (id) onSelect(id);
  }

  useLayoutEffect(() => {
    if (projecting) {
      screen.current?.showModal();
      viewport.current?.focus({ preventScroll: true });
    } else if (screen.current?.open) {
      screen.current.close();
      projectionSwitch.current?.focus({ preventScroll: true });
    }
  }, [projecting]);

  function toggleProjection() {
    setPreviewId('');
    if (!projecting) setPreviousZoom(zoomIndex);
    setZoomIndex(projecting ? previousZoom : FIT);
    setProjecting(!projecting);
  }

  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    function measure() {
      if (!el?.clientWidth || !el.clientHeight) return;
      const width = el.clientWidth;
      const height = el.clientHeight;
      setSize((old) => (width === old.width && height === old.height ? old : { width, height }));
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [projecting]);

  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el || !selectedPoint || zoom <= 1) return;
    el.scrollLeft = (selectedPoint.x / width) * el.scrollWidth - el.clientWidth / 2;
    el.scrollTop = (selectedPoint.y / height) * el.scrollHeight - el.clientHeight / 2;
  }, [width, height, zoom, selectedPoint]);

  function zoomBy(step: number) {
    setZoomIndex((current) => Math.max(0, Math.min(ZOOM_STEPS.length - 1, current + step)));
  }

  function handleGraphKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    switch (event.key) {
      case '=':
      case '+':
        zoomBy(1);
        break;
      case '-':
        zoomBy(-1);
        break;
      case '0':
        setZoomIndex(FIT);
        break;
      case 'ArrowLeft':
      case 'ArrowRight':
        if (!steps.length) return;
        onStep(
          Math.max(0, Math.min(steps.length - 1, step + (event.key === 'ArrowRight' ? 1 : -1))),
        );
        break;
      case 'Escape':
        if (projecting) toggleProjection();
        else if (preview) setPreviewId('');
        else if (target) onTarget('');
        else return;
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  const frame = (
    <div className="sw-net-frame" data-network={network} data-guided={!!hop}>
      <div className="sw-net-tools">
        <div className="sw-net-search">
          <Search size={16} aria-hidden />
          <input
            ref={searchInput}
            type="search"
            aria-label="定位图谱节点"
            value={search}
            onChange={(event) => onSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing || !matches.size) return;
              event.preventDefault();
              moveMatch(event.shiftKey ? -1 : 1);
            }}
            placeholder="查题名、简称、作者或编号"
          />
          {hasSearch && (
            <>
              <button
                type="button"
                onClick={() => {
                  onSearch('');
                  searchInput.current?.focus({ preventScroll: true });
                }}
                aria-label="清除"
                title="清除搜索"
              >
                <X size={15} />
              </button>
              <span role="status" aria-atomic="true">
                {results.length && position >= 0 ? (
                  <>
                    <span aria-hidden="true">
                      {position + 1} / {results.length}
                    </span>
                    <span className="visually-hidden">
                      第 {position + 1} 个匹配，共 {results.length} 个：{captionFor(selected)}
                    </span>
                  </>
                ) : results.length ? (
                  '命中 ' + results.length
                ) : (
                  '未命中'
                )}
              </span>
              {results.length > 1 && (
                <button
                  type="button"
                  aria-label="上一个匹配节点"
                  title="上一个匹配节点 (Shift + Enter)"
                  onClick={() => moveMatch(-1)}
                >
                  <ChevronLeft size={18} aria-hidden />
                </button>
              )}
              {results.length > 0 && (
                <button
                  type="button"
                  aria-label={results.length > 1 ? '下一个匹配节点' : '定位匹配节点'}
                  title={results.length > 1 ? '下一个匹配节点 (Enter)' : '定位匹配节点 (Enter)'}
                  onClick={() => moveMatch(1)}
                >
                  {results.length > 1 ? (
                    <ChevronRight size={18} aria-hidden />
                  ) : (
                    <Scan size={16} aria-hidden />
                  )}
                </button>
              )}
            </>
          )}
        </div>
        {nodes.length > 2 && nodes.length <= ORBIT_LIMIT && (
          <div role="group" className="net-switch" aria-label="图谱布局">
            <button
              type="button"
              aria-label="引用关系布局"
              aria-pressed={network}
              title="按引用关系聚合"
              onClick={() => {
                setChronology(false);
                setZoomIndex(FIT);
              }}
            >
              <Orbit size={15} />
              <span>关系</span>
            </button>
            <button
              type="button"
              aria-label="按年份排列"
              aria-pressed={!network}
              title="按发表年份排列"
              onClick={() => {
                setChronology(true);
                setZoomIndex(FIT);
              }}
            >
              <CalendarDays size={15} />
              <span>年份</span>
            </button>
          </div>
        )}
        <div role="group" aria-label="图谱缩放" className="sw-net-zoom">
          <button
            type="button"
            disabled={zoomIndex === 0}
            aria-label="缩小图谱"
            title="缩小图谱 (-)"
            onClick={() => zoomBy(-1)}
          >
            <Minus size={16} />
          </button>
          <output aria-label="缩放比例">{zoom * 100}%</output>
          <button
            type="button"
            disabled={zoomIndex === ZOOM_STEPS.length - 1}
            aria-label="放大图谱"
            title="放大图谱 (+)"
            onClick={() => zoomBy(1)}
          >
            <Plus size={16} />
          </button>
          <button
            type="button"
            aria-label="适应画布"
            title="适应画布 (0)"
            onClick={() => setZoomIndex(FIT)}
          >
            <Scan size={16} /> <span>适应画布</span>
          </button>
        </div>
        <button
          type="button"
          ref={projectionSwitch}
          className="sw-net-project"
          title={projecting ? '退出专注看图 (Esc)' : '专注看图'}
          aria-label={projecting ? '退出专注看图' : '专注看图'}
          aria-haspopup={projecting ? undefined : 'dialog'}
          onClick={toggleProjection}
        >
          {projecting ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          <span>{projecting ? '退出专注' : '专注看图'}</span>
        </button>
      </div>
      <div className="sw-net-plot">
        <div
          ref={viewport}
          tabIndex={0}
          role="region"
          aria-label="可滚动引用图谱"
          aria-describedby="sw-net-keys"
          className="sw-net-viewport"
          data-sparse={nodes.length <= 4}
          onKeyDown={handleGraphKey}
        >
          <svg
            className="sw-net-svg"
            viewBox={`0 0 ${width} ${height}`}
            style={{ width: `${100 * zoom}%`, height: `${100 * zoom}%` }}
          >
            <defs>
              {network &&
                Object.entries(ORBIT_COLORS).map(([key, color]) => (
                  <radialGradient key={key} id={'glow-' + key}>
                    <stop stopColor={color} stopOpacity=".38" />
                    <stop offset="1" stopColor={color} stopOpacity="0" />
                  </radialGradient>
                ))}
              {['edge', 'link', 'path'].map((kind) => (
                <marker
                  key={kind}
                  id={`cite-${kind}`}
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto"
                >
                  <path d="M 0 0 L 10 5 L 0 10 z" fill={`var(--net-${kind})`} />
                </marker>
              ))}
            </defs>
            {lines.map((edge) => {
              const key = edge.key;
              const related = edge.source === selected.id || edge.target === selected.id;
              const kind = pathEdges.has(key) ? 'path' : !path && related ? 'link' : 'edge';
              const currentLink =
                !!hop &&
                ((edge.source === hop.from && edge.target === hop.to) ||
                  (edge.target === hop.from && edge.source === hop.to));
              return (
                <path
                  key={key}
                  d={edge.curve}
                  data-current-link={currentLink}
                  className={'net-line net-line-' + kind}
                  stroke={`var(--net-${kind})`}
                  fill="none"
                  strokeWidth={
                    currentLink ? 3.4 : kind === 'path' ? 2.6 : kind === 'link' ? 1.9 : 1.3
                  }
                  opacity={
                    kind === 'edge'
                      ? path
                        ? 0.16
                        : network
                          ? edges.length > 40
                            ? 0.3
                            : 0.55
                          : 0.72
                      : 1
                  }
                  markerEnd={`url(#cite-${kind})`}
                />
              );
            })}
            {nodes.map((node) => {
              const pos = grid.get(node.id);
              if (!pos) return null;
              const selectedHere = node.id === selected.id;
              const match = matches.has(node.id);
              const onPath = Boolean(path?.includes(node.id));
              const dimmed = !selectedHere && !onPath && (path || (hasSearch && !match));
              const caption = captionFor(node);
              // Budget for emphasized Latin aliases at the narrow pane's 11px size.
              // Use the actual slot; a taller pane can change the number of columns.
              const tightAlias = network && pos.labelWidth < caption.length * 5.8;
              const atHop = hop?.from === node.id || hop?.to === node.id;
              const color = ORBIT_COLORS[node.community] ?? ORBIT_COLORS[4];
              const neighbor = !path && links.has(node.id);
              const endpoint = path && (selectedHere || node.id === path.at(-1));
              return (
                <g
                  key={node.id}
                  role="button"
                  tabIndex={0}
                  aria-label={node.title}
                  aria-pressed={selectedHere}
                  aria-describedby={preview?.id === node.id ? 'sw-net-preview' : undefined}
                  transform={`translate(${pos.x} ${pos.y})`}
                  className="sw-net-node"
                  data-adjacent={neighbor}
                  data-on-route={onPath}
                  data-at-hop={atHop}
                  opacity={hop ? (atHop ? 1 : onPath ? 0.56 : 0.21) : dimmed ? 0.34 : 1}
                  onClick={() => onSelect(node.id)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      onSelect(node.id);
                    }
                  }}
                  onPointerMove={(event) => {
                    if (event.pointerType === 'mouse') setPreviewId(node.id);
                  }}
                  onPointerLeave={() => setPreviewId('')}
                  onFocus={(event) => {
                    if (event.target.matches(':focus-visible')) setPreviewId(node.id);
                  }}
                  onBlur={() => setPreviewId('')}
                >
                  <circle r={pos.r + 7} fill="transparent" />
                  {network && (
                    <circle
                      r={pos.r * (selectedHere ? 3 : 2.2)}
                      pointerEvents="none"
                      fill={'url(#glow-' + node.community + ')'}
                    />
                  )}
                  {atHop && (
                    <circle
                      className="sw-net-halo"
                      r={pos.r + 8}
                      fill="none"
                      stroke="var(--net-path)"
                      strokeWidth={1.3}
                      opacity=".65"
                      pointerEvents="none"
                    />
                  )}
                  {(onPath || selectedHere || match) && (
                    <circle
                      r={pos.r + 4}
                      fill="none"
                      stroke={
                        match && !onPath ? (network ? '#4df3c8' : 'var(--teal)') : 'var(--net-path)'
                      }
                      strokeWidth="2.5"
                      strokeDasharray={match && !selectedHere ? '4 2' : undefined}
                    />
                  )}
                  {network ? (
                    <>
                      <circle r={pos.r} fill="#132b51" stroke={color} strokeWidth={1.5} />
                      <circle r={pos.r - 2.5} fill={color} />
                      <circle r={pos.r * 0.21} fill="#fff" opacity=".88" />
                    </>
                  ) : (
                    <>
                      <circle
                        r={pos.r}
                        fill={COMMUNITY_COLORS[node.community]}
                        stroke="var(--bg)"
                        strokeWidth="2"
                      />
                      <text
                        textAnchor="middle"
                        y="3.75"
                        fontSize="11"
                        fontWeight="650"
                        fill="white"
                      >
                        {node.year || '·'}
                      </text>
                    </>
                  )}
                  {endpoint && (
                    <g transform={`translate(${pos.r + 4} ${-pos.r + 2})`}>
                      <circle r="11" fill="var(--net-path)" stroke="var(--bg)" strokeWidth="2" />
                      <text
                        textAnchor="middle"
                        y="3.5"
                        fill={network ? '#051a34' : 'var(--cta-ink)'}
                        fontSize="11"
                        fontWeight="700"
                      >
                        {selectedHere ? '起' : '终'}
                      </text>
                    </g>
                  )}
                  <foreignObject
                    x={-pos.labelWidth / 2}
                    width={pos.labelWidth}
                    height="22"
                    y={pos.r + 5}
                  >
                    <div className="sw-net-label" data-tight-alias={tightAlias || undefined}>
                      {caption}
                    </div>
                  </foreignObject>
                </g>
              );
            })}
          </svg>
        </div>
        {preview && previewPoint && (
          <div
            role="tooltip"
            id="sw-net-preview"
            className="sw-net-preview"
            data-left={previewPoint.x > width / 2}
          >
            <strong>{preview.title}</strong>
            <span>
              {preview.year || '年份未知'} · {preview.communityLabel}
              {preview.arxivId && ' · ' + preview.arxivId}
            </span>
            <span>
              被引用 {preview.inDegree} · 引用了 {preview.outDegree} · PageRank {preview.pageRank}
            </span>
          </div>
        )}
      </div>
      <CitationWalk
        nodes={nodes}
        start={selected}
        target={target}
        suggested={suggestion}
        steps={steps}
        current={step}
        title={captionFor}
        onStep={onStep}
        onTrace={(id) => {
          // The dismiss button (or the entire walk in a real library) unmounts.
          if (!id) viewport.current?.focus();
          onTarget(id, true);
        }}
      />
      <span id="sw-net-keys" className="visually-hidden">
        用加号或减号缩放，按 0 适应画布。按 Tab
        切换文献，按回车或空格选中。有路径时用左右方向键逐跳查看。
      </span>
    </div>
  );
  return (
    <>
      {!projecting && frame}
      <dialog
        className="sw-net-theatre"
        ref={screen}
        aria-label="专注看图"
        onCancel={(event) => {
          event.preventDefault();
          toggleProjection();
        }}
      >
        {projecting && (
          <>
            <div className="sw-net-caption">
              <Network size={20} aria-hidden />
              <strong>{example ? '示例引用网络' : '工作区引用网络'}</strong>
              <span>
                {nodes.length} 篇 · {lines.length} 条引用
              </span>
              <small>{example ? '示例数据 · ' : ''}箭头指向被引文献</small>
            </div>
            {frame}
            <div className="sw-net-project-info">
              <div>
                <strong title={detail.title}>{detail.title}</strong>
                <span>
                  {hop ? '本跳到达 · ' : ''}
                  {detail.year || '年份未知'} · {detail.communityLabel} · 库内入度 {detail.inDegree}{' '}
                  · 出度 {detail.outDegree}
                </span>
              </div>
              {nodes.length > 1 && (
                <select
                  aria-label="选择专注视图的路径终点"
                  value={target}
                  onChange={(event) => onTarget(event.target.value)}
                >
                  <option value="">选择路径终点…</option>
                  {nodes
                    .filter((n) => n.id !== selected.id)
                    .map((n) => (
                      <option key={n.id} value={n.id}>
                        {captionFor(n)} {n.year || ''}
                      </option>
                    ))}
                </select>
              )}
            </div>
          </>
        )}
      </dialog>
    </>
  );
}

// This preview uses the built-in example exclusively. Never render sample
// edges inside the workspace chart, even before real documents finish loading.
function ExamplePreview({ onOpen }: { onOpen: () => void }) {
  const { nodes, edges, grid } = useMemo(() => {
    const data = buildCitationGraph(DEMO_GRAPH_PAPERS);
    const { grid } = placeNetwork(data.nodes, data.edges, { width: 720, height: 350 });
    return { nodes: data.nodes, edges: data.edges, grid };
  }, []);
  return (
    <button type="button" className="net-sample" aria-label="查看示例图谱" onClick={onOpen}>
      <span className="net-sample-meta">
        示例预览 · {nodes.length} 篇文献 · {edges.length} 条引用
      </span>
      <svg viewBox="0 0 720 350" aria-hidden="true">
        {edges.map(({ source, target }) => {
          const a = grid.get(source)!,
            b = grid.get(target)!;
          const active = source === 'transformer-2017' || target === 'transformer-2017';
          return (
            <path
              key={source + '-' + target}
              d={networkCurve(a, b, grid, 720, 350)}
              fill="none"
              stroke={active ? '#97eeff' : '#8ddfff'}
              strokeOpacity={active ? 0.97 : 0.53}
              strokeWidth={active ? 3 : 1.8}
            />
          );
        })}
        {nodes.map((n) => {
          const { x, y, r } = grid.get(n.id)!;
          const color = ORBIT_COLORS[n.community] ?? ORBIT_COLORS[4];
          const primary = n.id === 'transformer-2017';
          const label = primary || n.id === 'alexnet-2012' || n.id === 'rag-2020';
          return (
            <g key={n.id}>
              <circle cx={x} cy={y} r={r * 2.1} fill={color} opacity=".18" />
              {primary && (
                <circle cx={x} cy={y} r={r + 6} stroke="#fff3ac" strokeWidth={3} fill="none" />
              )}
              {label && (
                <text
                  x={x}
                  y={y + r + 32}
                  textAnchor="middle"
                  fontWeight={650}
                  fontSize={23}
                  style={{ paintOrder: 'stroke' }}
                  stroke="#0c244a"
                  strokeWidth={8}
                  strokeLinejoin="round"
                  fill={primary ? '#fff3ac' : '#e9f6ff'}
                >
                  {EXAMPLE_LABELS[n.id]}
                </text>
              )}
              <circle cx={x} cy={y} r={r} stroke="#f5ffff" strokeWidth={1.8} fill={color} />
            </g>
          );
        })}
      </svg>
      <span>
        查看示例图谱 <ArrowUpRight size={16} />
      </span>
    </button>
  );
}

export function DiscoveryGraphPage() {
  const shelf = useShelf();
  const arxivInput = useRef<HTMLInputElement>(null);
  const graphStart = useRef<HTMLHeadingElement>(null);
  const targetSelect = useRef<HTMLSelectElement>(null);
  const detailTitle = useRef<HTMLHeadingElement>(null);
  const {
    papers,
    addPaper,
    researchProfile,
    openCitationInReader,
    setActivePaperId,
    setActiveCitationTarget,
    setStudioTab,
  } = useWorkspace();

  const [query, setQuery] = useState('');
  // Returning from a citation preserves the selected network. Importing a
  // new source instead takes the reader back to their actual library.
  const libraryKey = JSON.stringify(papers.map((p) => p.id));
  const [demoLibrary, setDemoLibrary] = useState<string | null>(null);
  const showDemo = demoLibrary === libraryKey;
  const [selectedNodeId, setSelectedNodeId] = useState('');
  const [requestedTarget, setRequestedTarget] = useState('');
  const [walkStep, setWalkStep] = useState(-1);
  function setPathTargetId(id: string, guided = false) {
    setRequestedTarget(id);
    setWalkStep(id && guided ? 0 : -1);
  }
  const [requestedCommunity, setCommunityFilter] = useState<number | 'all'>('all');
  const [nodeSearch, setNodeSearch] = useState('');
  const [showSurvey, setShowSurvey] = useState(false);
  const [confirmed, setConfirmed] = useState<CitationReview[]>([]);
  const [copyStatus, setCopyStatus] = useState('');
  const [liveCandidates, setLiveCandidates] = useState<ArxivCandidate[]>([]);
  const [arxivStatus, setArxivStatus] = useState('输入研究关键词检索 arXiv。');
  const [searchRequest, setSearchRequest] = useState<{ query: string } | null>(null);
  const handledSearch = useRef<typeof searchRequest>(null);
  const [watching, setWatching] = useState(false);
  const [feedback, setFeedback] = useState(readFeedback);
  const [importBusy, setImportBusy] = useState('');
  const [importStatus, setImportStatus] = useState('');
  const [failedPdf, setFailedPdf] = useState<string | null>(null);
  const realPapers = useMemo(() => papers.filter((paper) => paper.source !== 'demo'), [papers]);
  const coldPapers = useMemo(
    () => realPapers.filter((paper) => !paper.pages?.length),
    [realPapers],
  );
  const [scan, setScan] = useState<{
    papers: typeof coldPapers;
    text: Record<string, string | null>;
  } | null>(null);
  // A previous scan may refer to an earlier revision of the same paper IDs.
  const coldText = scan?.papers === coldPapers ? scan.text : null;
  const scanning = !showDemo && coldPapers.length > 0 && !coldText;
  useEffect(() => {
    let cancelled = false;
    async function fillColdText() {
      const resolved = await Promise.all(
        coldPapers.map(async (paper) => {
          const cold = await loadPaperPages(paper.id).catch(() => null);
          return [paper.id, cold?.text ?? null] as const;
        }),
      );
      if (!cancelled) {
        setScan(
          coldPapers.length ? { papers: coldPapers, text: Object.fromEntries(resolved) } : null,
        );
      }
    }
    void fillColdText();
    return () => {
      cancelled = true;
    };
  }, [coldPapers]);

  const graphPapers = useMemo<GraphPaperNode[]>(() => {
    if (showDemo) return DEMO_GRAPH_PAPERS;
    if (scanning) return [];
    return realPapers.map((p) => {
      const text = p.pages?.length ? p.text : (coldText?.[p.id] ?? (p.hasBinary ? '' : p.text));
      const metadata = getGraphPaperMetadata({ title: p.title, text, arxivId: p.arxivId });
      return {
        id: p.id,
        ...metadata,
        bibliographicTitle:
          p.source === 'upload' && /\n/.test(text) ? metadata.bibliographicTitle : p.title,
        year:
          p.source === 'arxiv'
            ? (p.year ?? inferCitationYear(text, p.arxivId))
            : inferCitationYear(text, p.arxivId),
        arxivId: p.arxivId,
        keywords: metadata.title
          .split(/[\s:_-]+/)
          .filter((w) => w.length >= 3)
          .slice(0, 5),
        cites: [],
        text,
      };
    });
  }, [showDemo, scanning, realPapers, coldText]);

  const graph = useMemo(() => buildCitationGraph(graphPapers, confirmed), [graphPapers, confirmed]);
  const disambiguators = useMemo(
    () => (showDemo ? new Map<string, string>() : graphDisambiguators(graph.nodes)),
    [graph.nodes, showDemo],
  );
  const ranked = useMemo(
    () =>
      graph.nodes
        .filter((node) => node.inDegree > 0)
        .sort((left, right) => right.pageRank - left.pageRank || right.inDegree - left.inDegree)
        .slice(0, 3),
    [graph.nodes],
  );
  const survey = useMemo(() => generateGroundedSurvey(graph), [graph]);
  const nodeById = useMemo(() => {
    const index = new Map<string, (typeof graph.nodes)[number]>();
    for (const node of graph.nodes) {
      if (!index.has(node.id)) index.set(node.id, node);
    }
    return index;
  }, [graph]);
  const communityFilter = graph.communities.some((c) => c.id === requestedCommunity)
    ? requestedCommunity
    : 'all';
  const visibleNodes = useMemo(
    () =>
      communityFilter === 'all'
        ? graph.nodes
        : graph.nodes.filter((n) => n.community === communityFilter),
    [graph.nodes, communityFilter],
  );
  const scopedEdges = useMemo(() => {
    if (communityFilter === 'all') return graph.edges.length;
    const shown = new Set(visibleNodes.map((n) => n.id));
    return graph.edges.filter((edge) => shown.has(edge.source) && shown.has(edge.target)).length;
  }, [graph.edges, visibleNodes, communityFilter]);
  const primaryNode = useMemo(
    () => connectedFirst(visibleNodes, graph.edges)[0],
    [visibleNodes, graph.edges],
  );
  const currentNode = nodeById.get(selectedNodeId);
  const selectedNode =
    currentNode && (communityFilter === 'all' || currentNode.community === communityFilter)
      ? currentNode
      : primaryNode;
  const selectedId = selectedNode?.id;
  const selectedSource = !showDemo && realPapers.find((p) => p.id === selectedId);
  const inspected = selectedNodeId === selectedId ? selectedNode : undefined;
  // Reuse the network layout for the detail jump. Keep the preview bounded
  // to the same node budget as the main orbital view.
  const overview = useMemo(
    () =>
      graph.nodes.length > 1 && graph.nodes.length <= ORBIT_LIMIT
        ? placeNetwork(graph.nodes, graph.edges, { width: 720, height: 350 }).grid
        : undefined,
    [graph],
  );
  const pending = graph.pending.filter((item) => item.source === selectedId);
  const unmatched = selectedId ? (graph.unmatched.get(selectedId) ?? []) : [];
  const pathTargetId =
    nodeById.has(requestedTarget) && requestedTarget !== selectedId ? requestedTarget : '';
  const unscannedCount = coldPapers.filter(
    (paper) => paper.hasBinary && coldText?.[paper.id] === null,
  ).length;

  const shortestPath = useMemo(() => {
    if (!selectedId || !pathTargetId || pathTargetId === selectedId) return null;
    return findShortestCitationPath(graph, selectedId, pathTargetId);
  }, [graph, selectedId, pathTargetId]);

  const steps = useMemo(() => citationHops(shortestPath, graph.edges), [shortestPath, graph.edges]);
  const pathEdgeSet = useMemo(() => {
    const set = new Set<string>();
    if (!shortestPath) return set;
    for (let i = 0; i < shortestPath.length - 1; i++) {
      const a = shortestPath[i];
      const b = shortestPath[i + 1];
      if (a && b) {
        set.add(`${a}->${b}`);
        set.add(`${b}->${a}`);
      }
    }
    return set;
  }, [shortestPath]);

  const recs = useMemo(
    () =>
      scoreArxivRecommendations(liveCandidates, {
        query: searchRequest?.query ?? '',
        major: researchProfile.major,
        courseTopics: [
          ...researchProfile.courseTopics,
          ...researchProfile.direction
            .split(/[\s,，、/]+/)
            .map((s) => s.trim())
            .filter((s) => s.length >= 2),
        ],
        libraryKeywords: realPapers.flatMap((p) => p.title.split(/\s+/).slice(0, 4)),
        feedback,
      }),
    [liveCandidates, searchRequest, realPapers, researchProfile, feedback],
  );

  const matchedNodeIds = useMemo(
    () => graphSearch(visibleNodes, nodeSearch, showDemo),
    [visibleNodes, nodeSearch, showDemo],
  );

  useEffect(() => {
    if (!searchRequest) return;
    let pending: AbortController | undefined;
    async function refresh(query: string) {
      pending?.abort();
      const request = new AbortController();
      pending = request;
      try {
        const res = await fetch(
          `/api/research/arxiv/search?q=${encodeURIComponent(query)}&max=20`,
          {
            signal: request.signal,
            cache: 'no-store',
          },
        );
        if (!res.ok) throw new Error('search unavailable');
        const json = (await res.json()) as { ok: boolean; data?: ArxivSearchResult[] };
        if (!json.ok || !Array.isArray(json.data)) throw new Error('invalid search response');
        if (request.signal.aborted) return;
        setLiveCandidates(
          json.data.map((item) => ({
            arxivId: item.arxivId,
            title: item.title,
            authors: item.authors,
            published: String(item.year),
            summary: item.abstract,
            categories: item.categories,
          })),
        );
        setArxivStatus(
          json.data.length
            ? `“${query}” · ${json.data.length} 篇 · ${new Date().toLocaleTimeString()}`
            : `“${query}”没有匹配结果，请尝试其他关键词。`,
        );
      } catch {
        if (!request.signal.aborted)
          setArxivStatus(`暂时无法更新“${query}”，可以重试或前往 arXiv 查看。`);
      } finally {
        if (!request.signal.aborted) handledSearch.current = searchRequest;
      }
    }
    if (handledSearch.current !== searchRequest) void refresh(searchRequest.query);
    const timer = watching
      ? window.setInterval(() => void refresh(searchRequest.query), WATCH_INTERVAL_MS)
      : undefined;
    return () => {
      window.clearInterval(timer);
      pending?.abort();
    };
  }, [searchRequest, watching]);

  function fetchLiveArxiv() {
    const term = query.trim();
    if (!term) return;
    if (term !== searchRequest?.query) setLiveCandidates([]);
    setArxivStatus(`正在检索“${term}”…`);
    setSearchRequest({ query: term });
  }

  async function handleImportArxivPaper(paper: ArxivCandidate, abstractOnly = false) {
    if (importBusy) return;
    const existing = matchingPaper(paper);
    if (existing?.hasBinary) return;
    const id =
      existing?.id ?? `arxiv-${normalizeArxivId(paper.arxivId).replace(/[^a-z0-9.-]/gi, '-')}`;
    const year = Number(paper.published.slice(0, 4)) || undefined;
    setImportBusy(paper.arxivId);
    setImportStatus(abstractOnly ? '正在保存摘要…' : '正在获取 PDF…');
    setFailedPdf(null);
    try {
      if (abstractOnly) {
        await addPaper({
          id,
          title: paper.title,
          arxivId: paper.arxivId,
          year,
          pageCount: 1,
          text: `${paper.title}\nAuthors: ${paper.authors.join(', ')}\narXiv: ${paper.arxivId}\n\nAbstract\n${paper.summary}`,
          mathLines: 0,
          ocrPagesRun: 0,
          hasBinary: false,
          source: 'arxiv',
        });
        setImportStatus('摘要已保存，可以稍后补齐 PDF。');
      } else {
        const loaded = await fetchAndParseArxivPdf(paper.arxivId, {
          id,
          title: paper.title,
          year,
          onProgress: setImportStatus,
        });
        await addPaper(loaded.paperInput, loaded.storageBuf);
        setImportStatus(`PDF 已保存（${loaded.numPages} 页）。`);
      }
    } catch {
      if (!abstractOnly) setFailedPdf(paper.arxivId);
      setImportStatus(
        abstractOnly ? '摘要保存失败，请重试。' : 'PDF 导入失败，可重试、打开原文或仅保存摘要。',
      );
    } finally {
      setImportBusy('');
    }
  }

  function matchingPaper(paper: ArxivCandidate) {
    const exact = normalizeArxivId(paper.arxivId);
    const base = citationArxivKey(exact);
    return (
      realPapers.find((item) => item.arxivId && normalizeArxivId(item.arxivId) === exact) ??
      realPapers.find(
        (item) =>
          item.arxivId &&
          citationArxivKey(item.arxivId) === base &&
          (exact === base || (!item.hasBinary && normalizeArxivId(item.arxivId) === base)),
      )
    );
  }

  function ratePaper(paper: RecommendedArxivPaper, vote: ArxivFeedback['vote']) {
    const previous = feedback.find((item) => item.arxivId === paper.arxivId);
    const rest = feedback.filter((item) => item.arxivId !== paper.arxivId);
    const next =
      previous?.vote === vote
        ? rest
        : [...rest, { arxivId: paper.arxivId, topics: paper.matchedTopics, vote }].slice(-50);
    setFeedback(next);
    try {
      localStorage.setItem(FEEDBACK_KEY, JSON.stringify(next));
    } catch {
      /* Feedback still applies in this view. */
    }
  }

  const report = showDemo
    ? `> 示例图谱简报 · 引用关系预先设定，并非工作区文献的核对结果。\n\n${survey.markdown}`
    : survey.markdown;

  async function copySurveyMarkdown() {
    try {
      await navigator.clipboard.writeText(report);
      setCopyStatus('已复制 Markdown ✓');
    } catch {
      setCopyStatus('复制失败，请手动复制');
    }
    setTimeout(() => setCopyStatus(''), 1500);
  }

  const hasNodes = !scanning && graph.nodes.length > 0;
  const related = useMemo(
    () =>
      graph.edges.filter(
        (edge) =>
          edge.evidence &&
          (edge.source === selectedId ||
            edge.target === selectedId ||
            pathEdgeSet.has(`${edge.source}->${edge.target}`)),
      ),
    [graph.edges, selectedId, pathEdgeSet],
  );

  const neighbors = useMemo(() => {
    const references: CitationGraphNode[] = [];
    const citations: CitationGraphNode[] = [];
    for (const edge of graph.edges) {
      if (edge.source !== selectedId && edge.target !== selectedId) continue;
      const outgoing = edge.source === selectedId;
      const other = nodeById.get(outgoing ? edge.target : edge.source);
      if (other) (outgoing ? references : citations).push(other);
    }
    return { references, citations };
  }, [graph.edges, nodeById, selectedId]);

  function followCitation(node: CitationGraphNode) {
    if (communityFilter !== 'all' && node.community !== communityFilter) setCommunityFilter('all');
    setNodeSearch('');
    setSelectedNodeId(node.id);
    setPathTargetId('');
    requestAnimationFrame(() => {
      const plot = graphStart.current
        ?.closest('section')
        ?.querySelector<HTMLElement>('.sw-net-viewport');
      plot?.focus({ preventScroll: true });
      plot?.scrollIntoView?.({ block: 'center' });
    });
  }

  function inspectHop(index: number) {
    setWalkStep(index);
    const guide = graphStart.current?.closest('section')?.querySelector<HTMLElement>('.sw-walk');
    guide?.querySelector<HTMLButtonElement>('.walk-follow')?.focus({ preventScroll: true });
    guide?.closest('.sw-net-frame')?.scrollIntoView?.({ block: 'center' });
    guide?.scrollIntoView?.({ block: 'nearest' });
  }

  function returnToNode() {
    const node = graphStart.current
      ?.closest('section')
      ?.querySelector<SVGGElement>('.sw-net-viewport .sw-net-node[aria-pressed="true"]');
    node?.closest('.sw-net-viewport')?.scrollIntoView({ block: 'center' });
    node?.focus({ preventScroll: true });
    node?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function toggleSource() {
    // The example preview unmounts; keep keyboard navigation in this section.
    graphStart.current?.focus({ preventScroll: true });
    graphStart.current?.scrollIntoView?.({ block: 'nearest' });
    setDemoLibrary(showDemo ? null : libraryKey);
    setSelectedNodeId('');
    setPathTargetId('');
    setCommunityFilter('all');
    setNodeSearch('');
    setShowSurvey(false);
    setCopyStatus('');
  }

  function filterTo(value: typeof communityFilter) {
    setCommunityFilter(value);
    if (value !== 'all' && selectedNode?.community !== value) {
      setSelectedNodeId(graph.nodes.find((node) => node.community === value)?.id ?? '');
    }
    if (value !== 'all') {
      setPathTargetId('');
      requestAnimationFrame(() => {
        const scope = graphStart.current
          ?.closest('section')
          ?.querySelector<HTMLElement>('.sw-net-scope');
        scope?.scrollIntoView?.({ block: 'start', behavior: 'instant' });
      });
    }
  }

  function direction(fw: CitationGraphResult['futureWorkBridges'][number], index: number) {
    const evidence = fw.evidence;
    if (!evidence)
      return (
        <p key={index} className="m-0">
          {fw.proposal}
        </p>
      );
    const sources = fw.sources ?? [evidence];
    return (
      <div className="sw-net-direction" key={index}>
        <p>{evidence.snippet}</p>
        <div className="sw-net-actions">
          {sources.map((item, i) => {
            const node = nodeById.get(item.paperId);
            return (
              <button
                key={i}
                type="button"
                className={ACTION}
                title={node?.title}
                data-reader-return="引用图谱"
                onClick={() => openCitationInReader(item)}
              >
                {node && paperLabel(node, false)}
                {node?.arxivId && ' · ' + node.arxivId} · 第 {item.page} 页
                <ArrowUpRight size={14} />
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  const exampleAction = (
    <button type="button" className={ACTION} onClick={toggleSource}>
      {showDemo ? <ArrowLeft size={15} /> : <Network size={15} />}
      {showDemo ? '返回工作区图谱' : '查看示例图谱'}
    </button>
  );

  return (
    <div className="sw-enter sw-net">
      <section aria-label="引用图谱">
        <header className="sw-net-header">
          <h1 ref={graphStart} tabIndex={-1}>
            {showDemo ? '示例引用网络' : '工作区引用网络'} ·{' '}
            {scanning
              ? `${realPapers.length} 篇 · 核对中`
              : `${graph.nodes.length} 篇 · ${graph.edges.length} 条引用`}
          </h1>
          {hasNodes && (
            <div className="sw-net-actions">
              {exampleAction}
              <button
                type="button"
                className={ACTION}
                aria-expanded={showSurvey}
                onClick={() => setShowSurvey((value) => !value)}
              >
                <FileText size={15} /> {showSurvey ? '收起综述报告' : '生成图谱简报'}
              </button>
              <button
                type="button"
                className={ACTION}
                onClick={() => {
                  arxivInput.current?.focus();
                  arxivInput.current?.scrollIntoView?.({ block: 'center' });
                }}
              >
                arXiv 检索 <ArrowDown size={15} />
              </button>
            </div>
          )}
        </header>
        {scanning ? (
          <p role="status" className="sw-net-empty">
            正在读取已保存的全文和参考文献…
          </p>
        ) : (
          !hasNodes && (
            <div className="net-launch">
              <div className="net-start">
                <LibraryBig size={26} aria-hidden />
                <h2>从文献库开始建图</h2>
                <p>导入 PDF，或检索 arXiv 论文。系统会核对参考文献，连接库内有引用关系的论文。</p>
                <div className="sw-net-actions">
                  <button
                    type="button"
                    className={`${ACTION} sw-net-primary`}
                    onClick={() => {
                      shelf.open();
                      requestAnimationFrame(() => {
                        document.querySelector<HTMLButtonElement>('.shelf .shelf-import')?.focus();
                      });
                    }}
                  >
                    打开文献库 <ArrowUpRight size={16} />
                  </button>
                </div>
              </div>
              <ExamplePreview onOpen={toggleSource} />
            </div>
          )
        )}
        {hasNodes && (
          <p className="sw-net-note sw-net-guide">
            {showDemo && <span>示例数据 · 引用关系预先设定，不计入工作区。</span>}
            {inspected ? (
              <button
                type="button"
                className="sw-net-inspect"
                title={inspected.title}
                aria-label={'查看引用详情：' + inspected.title}
                onClick={() => {
                  detailTitle.current?.focus({ preventScroll: true });
                  detailTitle.current?.scrollIntoView({ block: 'center' });
                }}
              >
                <strong>
                  {showDemo
                    ? paperLabel(inspected, true) + ' · '
                    : disambiguators.has(inspected.id) && disambiguators.get(inspected.id) + ' · '}
                  {inspected.title}
                </strong>
                {showDemo || graph.edges.length ? '查看引用' : '查看详情'}{' '}
                <ArrowDown size={14} aria-hidden />
              </button>
            ) : (
              <span>
                {!showDemo && !graph.edges.length
                  ? '未匹配到库内引用，选中论文可打开精读。'
                  : GRAPH_KEY}
              </span>
            )}
          </p>
        )}
        {!showDemo && unscannedCount > 0 && (
          <p className="sw-net-note">{unscannedCount} 篇文献没有可用的全文，无法核对其参考文献。</p>
        )}
        {showSurvey && hasNodes && (
          <section className="sw-net-report">
            <div className="sw-net-header">
              <h2>{showDemo ? '示例图谱简报' : '工作区图谱简报'}</h2>
              <button type="button" onClick={copySurveyMarkdown} className={ACTION}>
                {copyStatus || '复制 Markdown'}
              </button>
            </div>
            <pre>{report}</pre>
          </section>
        )}
        {selectedNode && (
          <>
            {communityFilter !== 'all' && (
              <div className="sw-net-scope">
                <span role="status">
                  可见 {visibleNodes.length} / {graph.nodes.length} 篇 · {scopedEdges} 条引用
                  {!scopedEdges && ' · 组内无连线'}
                </span>
                <button type="button" onClick={() => filterTo('all')}>
                  查看全网关联
                </button>
              </div>
            )}
            <CitationCanvas
              disambiguators={disambiguators}
              key={`${showDemo}-${communityFilter}`}
              example={showDemo}
              nodes={visibleNodes}
              edges={graph.edges}
              selected={selectedNode}
              path={shortestPath}
              pathEdges={pathEdgeSet}
              search={nodeSearch}
              matches={matchedNodeIds}
              onSearch={setNodeSearch}
              onSelect={(id) => {
                setSelectedNodeId(id);
                setWalkStep(-1);
                if (id === pathTargetId) setPathTargetId('');
              }}
              target={pathTargetId}
              steps={steps}
              step={walkStep}
              onStep={setWalkStep}
              onTarget={setPathTargetId}
            />
            <div className="sw-net-legend" role="group" aria-label="按社区筛选">
              <button
                type="button"
                aria-pressed={communityFilter === 'all'}
                onClick={() => filterTo('all')}
              >
                全部社区 ({graph.nodes.length})
              </button>
              {graph.communities.map((comm) => (
                <button
                  key={comm.id}
                  type="button"
                  onClick={() => filterTo(comm.id)}
                  aria-pressed={communityFilter === comm.id}
                >
                  <i style={{ backgroundColor: COMMUNITY_COLORS[comm.id] }} />
                  {comm.label} ({comm.count})
                </button>
              ))}
            </div>
            {!showDemo && ranked.length > 0 && (
              <div className="sw-net-core" role="group" aria-label="核心文献">
                <div>
                  <strong>核心文献</strong>
                  <small>库内 PageRank</small>
                </div>
                {ranked.map((node, rank) => (
                  <button
                    key={node.id}
                    type="button"
                    title={node.title}
                    aria-label={'查看核心文献 ' + node.title}
                    aria-pressed={selectedId === node.id}
                    onClick={() => followCitation(node)}
                  >
                    <b>{rank + 1}</b>
                    <span>{disambiguators.get(node.id) ?? paperLabel(node, false)}</span>
                    <small>
                      {node.year || '年份未知'} · 被引 {node.inDegree}
                    </small>
                  </button>
                ))}
              </div>
            )}
            <div className="sw-net-selection">
              <div aria-live="polite">
                {inspected && overview && (
                  <button
                    type="button"
                    className="sw-net-overview"
                    aria-label="在全图中定位选中文献"
                    onClick={returnToNode}
                  >
                    <svg viewBox="0 0 720 350" aria-hidden="true">
                      {graph.edges.map(({ source, target }) => {
                        const a = overview.get(source),
                          b = overview.get(target);
                        if (!a || !b) return null;
                        const active = source === selectedId || target === selectedId;
                        return (
                          <line
                            key={source + '-' + target}
                            x1={a.x}
                            y1={a.y}
                            x2={b.x}
                            y2={b.y}
                            stroke={active ? 'var(--accent)' : 'currentColor'}
                            strokeWidth={active ? 7 : 4}
                            opacity={active ? 0.9 : 0.3}
                          />
                        );
                      })}
                      {graph.nodes.map((n) => {
                        const point = overview.get(n.id);
                        if (!point) return null;
                        const active = n.id === selectedId;
                        return (
                          <circle
                            key={n.id}
                            cx={point.x}
                            cy={point.y}
                            r={active ? 22 : 12}
                            fill={active ? 'var(--accent)' : 'currentColor'}
                            stroke="var(--bg)"
                            strokeWidth={active ? 5 : 2}
                          />
                        );
                      })}
                    </svg>
                    <span>返回图中位置 ↑</span>
                  </button>
                )}
                <span className="sw-net-meta">
                  <i style={{ backgroundColor: COMMUNITY_COLORS[selectedNode.community] }} />
                  {selectedNode.communityLabel} · {selectedNode.year || '年份未知'}
                  {!showDemo && selectedNode.arxivId && ' · arXiv:' + selectedNode.arxivId}
                </span>
                <h2
                  ref={detailTitle}
                  tabIndex={-1}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                      event.preventDefault();
                      returnToNode();
                    }
                  }}
                >
                  {selectedNode.title}
                </h2>
                {!showDemo &&
                  selectedNode.bibliographicTitle &&
                  selectedNode.bibliographicTitle !== selectedNode.title && (
                    <p>文内题名 · {selectedNode.bibliographicTitle}</p>
                  )}
                <p>
                  库内被引 {selectedNode.inDegree} · 引用 {selectedNode.outDegree} · PageRank{' '}
                  <strong>{selectedNode.pageRank}</strong>
                </p>
                {!showDemo &&
                  graph.futureWorkBridges.some((fw) =>
                    (fw.sources ?? (fw.evidence ? [fw.evidence] : [])).some(
                      (source) => source.paperId === selectedNode.id,
                    ),
                  ) && (
                    <details className="sw-linked-work" key={selectedNode.id}>
                      <summary>从本篇追踪后续研究 · 查看原句</summary>
                      <p>仅比对库内论文。未命中不代表问题尚未解决。</p>
                      <button
                        type="button"
                        onClick={() => {
                          arxivInput.current?.focus();
                          arxivInput.current?.scrollIntoView?.({ block: 'center' });
                        }}
                      >
                        输入关键词查找新论文 <Search size={15} aria-hidden />
                      </button>
                      {graph.futureWorkBridges
                        .flatMap((fw) => fw.sources ?? (fw.evidence ? [fw.evidence] : []))
                        .filter((source) => source.paperId === selectedNode.id)
                        .filter(
                          (source, i, all) =>
                            all.findIndex(
                              (s) => s.page === source.page && s.snippet === source.snippet,
                            ) === i,
                        )
                        .map((source, i) => (
                          <button
                            type="button"
                            data-reader-return="引用图谱"
                            key={i}
                            onClick={() => openCitationInReader(source)}
                          >
                            <span>{source.snippet}</span>
                            <b>第 {source.page} 页 ↗</b>
                          </button>
                        ))}
                    </details>
                  )}
                {(inspected || selectedSource) && (
                  <div className="sw-net-retrace">
                    {selectedSource && (
                      <button
                        type="button"
                        data-reader-return="引用图谱"
                        onClick={() => {
                          setActivePaperId(selectedSource.id);
                          setActiveCitationTarget(null);
                          setStudioTab('reader');
                        }}
                      >
                        <BookOpen size={15} aria-hidden />
                        {selectedSource.hasBinary ? '精读这篇论文' : '阅读摘要'}
                      </button>
                    )}
                    {inspected && (
                      <button type="button" onClick={returnToNode}>
                        <ArrowUp size={14} aria-hidden />
                        返回选中节点
                      </button>
                    )}
                    {inspected && graph.edges.length > 0 && <p>{GRAPH_KEY}</p>}
                  </div>
                )}
              </div>
              <div className="sw-net-path">
                <label htmlFor="sw-net-target">最短引用路径</label>
                <select
                  ref={targetSelect}
                  id="sw-net-target"
                  aria-label="选择路径终点文献"
                  value={pathTargetId}
                  disabled={graph.nodes.length < 2}
                  onChange={(event) => {
                    const target = event.target.value;
                    if (target) setCommunityFilter('all');
                    setPathTargetId(target);
                  }}
                >
                  <option value="">
                    {graph.nodes.length < 2 ? '至少需要两篇文献' : '选择目标文献…'}
                  </option>
                  {graph.nodes
                    .filter((node) => node.id !== selectedNode.id)
                    .map((node) => (
                      <option key={node.id} value={node.id}>
                        {disambiguators.has(node.id)
                          ? disambiguators.get(node.id) + ' · '
                          : !showDemo && node.shortTitle && node.shortTitle !== node.title
                            ? node.shortTitle + ' · '
                            : ''}
                        {node.title.slice(0, 56)}
                        {!showDemo && node.arxivId ? ' · ' + node.arxivId : ''}
                        {node.year ? ` (${node.year})` : ''}
                      </option>
                    ))}
                </select>
                {pathTargetId && (
                  <button
                    type="button"
                    onClick={() => {
                      targetSelect.current?.focus();
                      setPathTargetId('');
                    }}
                  >
                    <X size={14} /> 清除路径
                  </button>
                )}
              </div>
            </div>
            {pathTargetId && (
              <div className="sw-net-route">
                <div role="status">
                  {shortestPath ? (
                    <>
                      <strong>路径（{steps.length} 跳）</strong>
                      <span>双向查找 · 选择任一跳，在图中查看引用方向</span>
                    </>
                  ) : (
                    '当前图谱没有连接这两篇文献的已知路径。'
                  )}
                </div>
                {shortestPath && (
                  <ol aria-label="按路径顺序排列的文献">
                    {shortestPath.map((id, index) => {
                      const hop = steps[index - 1];
                      const paper = nodeById.get(id);
                      const caption = paper?.title ?? id;
                      const alias = disambiguators.get(id);
                      const name = alias ? alias + ' · ' + caption : caption;
                      const relation = hop?.forward
                        ? hop.reverse
                          ? '两篇互引'
                          : '上篇引用本篇'
                        : hop?.reverse
                          ? '本篇引用上篇'
                          : '';
                      return (
                        <li key={id}>
                          {hop ? (
                            <button
                              type="button"
                              aria-current={walkStep === index - 1 ? 'step' : undefined}
                              onClick={() => inspectHop(index - 1)}
                            >
                              <b>
                                <span className="visually-hidden">图中查看第 </span>
                                {index}
                                <span className="visually-hidden"> 跳：</span>
                              </b>
                              <span>
                                <small>
                                  {index === steps.length && '终点 · '}
                                  {relation}
                                </small>
                                {name}
                              </span>
                              <ArrowUpRight size={16} aria-hidden />
                            </button>
                          ) : (
                            <div>
                              <b>起</b>
                              <span>{name}</span>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                )}
              </div>
            )}
            {!pathTargetId &&
              (neighbors.references.length > 0 || neighbors.citations.length > 0) && (
                <div className="net-neighbors" role="group" aria-label="相邻文献">
                  {(['references', 'citations'] as const).map((direction) => {
                    const outgoing = direction === 'references';
                    const papers = neighbors[direction];
                    const heading = outgoing ? '引用了' : '被引用';
                    return (
                      papers.length > 0 && (
                        <div key={direction}>
                          <span>
                            {outgoing ? <ArrowUpRight size={15} /> : <ArrowDownLeft size={15} />}
                            {heading} {papers.length}
                          </span>
                          <div>
                            {papers.map((paper) => (
                              <button
                                type="button"
                                key={paper.id}
                                title={paper.title}
                                aria-label={`沿${outgoing ? '参考文献' : '被引文献'}跳转至 ${paper.title}`}
                                onClick={() => followCitation(paper)}
                              >
                                <i style={{ backgroundColor: COMMUNITY_COLORS[paper.community] }} />
                                <span>
                                  {disambiguators.get(paper.id) ?? paperLabel(paper, showDemo)}
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )
                    );
                  })}
                </div>
              )}
            {!showDemo && (
              <div className="sw-net-evidence">
                <div className="sw-net-header">
                  <h2>引用依据</h2>
                  <span className="sw-net-note">
                    本篇参考文献 · 已连出 {selectedNode.outDegree} · 待复查 {pending.length} ·
                    未匹配 {unmatched.length}
                  </span>
                </div>
                <p className="sw-net-note">
                  仅统计已解析条目，漏连不代表没有引用。点击原句可回到引用方的参考文献。
                </p>
                {pending.length > 0 && (
                  <div className="sw-net-review">
                    <strong>待复查 · 确认后才计入引用路径和排名</strong>
                    {pending.map((item, index) => {
                      const candidate = nodeById.get(item.target);
                      return (
                        <div key={index}>
                          <b>
                            {candidate?.title} {candidate?.arxivId && ' · ' + candidate.arxivId}
                          </b>
                          <p>
                            {item.reason} · 第 {item.entry.page} 页
                          </p>
                          <p>{item.entry.snippet}</p>
                          <div className="sw-net-actions">
                            <button
                              type="button"
                              className={ACTION}
                              data-reader-return="引用图谱"
                              onClick={() =>
                                openCitationInReader({
                                  paperId: item.source,
                                  page: item.entry.page,
                                  snippet: item.entry.anchor,
                                  referenceLines: item.entry.referenceLines,
                                })
                              }
                            >
                              核对原文
                            </button>
                            <button
                              type="button"
                              className={ACTION}
                              onClick={() => {
                                setSelectedNodeId(item.source);
                                setConfirmed((choices) => [...choices, item]);
                              }}
                            >
                              确认引用
                            </button>
                          </div>
                        </div>
                      );
                    })}
                    <p>手动确认仅对当前页面有效，可在引用依据中撤销。</p>
                  </div>
                )}
                {related.length === 0 && <p>在工作区尚未找到有依据的相连引用。</p>}
                {related.map((edge) => {
                  const evidence = edge.evidence;
                  if (!evidence) return null;
                  const source = nodeById.get(edge.source)?.title;
                  const target = nodeById.get(edge.target)?.title;
                  return (
                    <div key={JSON.stringify([edge.source, edge.target])}>
                      <button
                        className="sw-net-proof"
                        type="button"
                        data-reader-return="引用图谱"
                        onClick={() =>
                          openCitationInReader({
                            paperId: edge.source,
                            page: evidence.page,
                            snippet: evidence.anchor,
                            referenceLines: evidence.referenceLines,
                          })
                        }
                      >
                        <small>
                          第 {evidence.page} 页 · {matchLabel(evidence)}
                        </small>
                        <strong>
                          {source} → {target}
                        </strong>
                        <span>{evidence.snippet}</span>
                      </button>
                      {evidence.method === 'manual' && (
                        <button
                          type="button"
                          className={ACTION}
                          onClick={() =>
                            setConfirmed((choices) =>
                              choices.filter(
                                (choice) =>
                                  choice.source !== edge.source || choice.target !== edge.target,
                              ),
                            )
                          }
                        >
                          撤销确认
                        </button>
                      )}
                    </div>
                  );
                })}
                {unmatched.length > 0 && (
                  <details key={selectedNode.id} className="sw-net-unmatched">
                    <summary>未匹配到库内文献 · {unmatched.length} 条</summary>
                    <p className="sw-net-note">
                      可能尚未导入，或题名、编号未能识别。可打开原文核对。
                    </p>
                    {unmatched.map((entry, index) => (
                      <button
                        type="button"
                        className="sw-net-proof"
                        key={index}
                        data-reader-return="引用图谱"
                        onClick={() =>
                          openCitationInReader({
                            paperId: selectedNode.id,
                            page: entry.page,
                            snippet: entry.anchor,
                            referenceLines: entry.referenceLines,
                          })
                        }
                      >
                        <small>第 {entry.page} 页</small>
                        <span>{entry.snippet}</span>
                      </button>
                    ))}
                  </details>
                )}
              </div>
            )}
          </>
        )}
      </section>

      <section className="sw-net-discovery" aria-label="arXiv 实时检索与个性化推荐">
        <div className="sw-net-header">
          <h2>arXiv 实时检索与个性化推荐</h2>
          {hasNodes && (
            <button type="button" className={ACTION} onClick={() => graphStart.current?.focus()}>
              返回图谱 <ArrowUp size={15} />
            </button>
          )}
        </div>
        {showDemo && <p className="sw-net-note">导入检索结果后，图谱将切回工作区文献。</p>}
        <form
          className="sw-net-form"
          onSubmit={(event) => {
            event.preventDefault();
            fetchLiveArxiv();
          }}
        >
          <input
            aria-label="研究关键词"
            value={query}
            placeholder="输入研究主题或关键词"
            maxLength={200}
            ref={arxivInput}
            onChange={(event) => setQuery(event.target.value)}
          />
          <button type="submit" disabled={!query.trim()} className={`${ACTION} sw-net-primary`}>
            <Search size={16} /> 联网检索 arXiv
          </button>
        </form>
        <div className="sw-net-watch">
          <span role="status">{arxivStatus}</span>
          <label>
            <input
              type="checkbox"
              disabled={!searchRequest}
              checked={watching}
              onChange={(event) => setWatching(event.target.checked)}
            />
            页面打开时每 11 分钟刷新检索
          </label>
          {searchRequest && (
            <a
              href={`https://arxiv.org/search/?query=${encodeURIComponent(searchRequest.query)}&searchtype=all`}
              target="_blank"
              rel="noreferrer"
            >
              在 arXiv 检索 ↗
            </a>
          )}
        </div>
        {importStatus && <span role="status">{importStatus}</span>}
        <div className="sw-net-results">
          {recs.map((paper) => {
            const imported = matchingPaper(paper);
            const repositoryUrl =
              paper.repositoryUrl ??
              (imported ? findRepositoryUrl(coldText?.[imported.id] ?? imported.text) : undefined);
            const vote = feedback.find((item) => item.arxivId === paper.arxivId)?.vote;
            return (
              <div key={paper.arxivId} className="sw-net-result">
                <div className="flex items-start justify-between gap-2">
                  <strong className="text-ink">{paper.title}</strong>
                  {imported && (
                    <span className="shrink-0 text-accent">
                      {imported.hasBinary ? 'PDF 已入库' : '仅摘要'}
                    </span>
                  )}
                </div>
                <p className="mt-1 mb-0 text-xs text-ink-3">
                  {paper.arxivId} · {paper.authors.slice(0, 3).join(', ')}
                </p>
                <p className="mt-1 mb-0 text-ink-2">{paper.reason}</p>
                {paper.summary && (
                  <details className="mt-1 text-ink-2">
                    <summary className="cursor-pointer text-accent">查看摘要</summary>
                    <p className="mb-0 mt-1">{paper.summary}</p>
                  </details>
                )}
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <a
                    href={`https://arxiv.org/abs/${paper.arxivId}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs text-ink-3 underline hover:text-ink"
                  >
                    打开 arXiv 原文 ↗
                  </a>
                  {repositoryUrl && (
                    <a
                      href={repositoryUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-accent underline"
                    >
                      文献中提到的代码仓库 ↗
                    </a>
                  )}
                  {!imported?.hasBinary && (
                    <button
                      type="button"
                      className={ACTION}
                      disabled={Boolean(importBusy)}
                      onClick={() => void handleImportArxivPaper(paper)}
                    >
                      {importBusy === paper.arxivId
                        ? '导入中…'
                        : imported
                          ? '补齐完整 PDF'
                          : failedPdf === paper.arxivId
                            ? '重试导入 PDF'
                            : '导入完整 PDF'}
                    </button>
                  )}
                  {!imported && failedPdf === paper.arxivId && (
                    <button
                      type="button"
                      className={ACTION}
                      disabled={Boolean(importBusy)}
                      onClick={() => void handleImportArxivPaper(paper, true)}
                    >
                      仅保存摘要
                    </button>
                  )}
                  {imported && (
                    <button
                      type="button"
                      className={ACTION}
                      data-reader-return="引用图谱"
                      onClick={() =>
                        openCitationInReader({ paperId: imported.id, page: 1, snippet: '' })
                      }
                    >
                      打开阅读
                    </button>
                  )}
                </div>
                <div className="mt-2 flex flex-wrap gap-2 border-t border-line pt-2">
                  <button
                    type="button"
                    aria-pressed={vote === 1}
                    className={`${ACTION} ${vote === 1 ? 'font-bold text-accent' : ''}`}
                    onClick={() => ratePaper(paper, 1)}
                  >
                    有帮助
                  </button>
                  <button
                    type="button"
                    aria-pressed={vote === -1}
                    className={`${ACTION} ${vote === -1 ? 'font-bold text-accent' : ''}`}
                    onClick={() => ratePaper(paper, -1)}
                  >
                    减少此类
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
      {graph.nodes.length > 0 && (
        <section className="sw-net-future">
          <h2>{showDemo ? '示例主题联想' : '作者提出的候选方向'}</h2>
          {!showDemo && (
            <p className="m-0 text-ink-3">
              从现有文献提取明示的后续问题，和库内有年份的后续实证陈述做术语比对。库内未见后续证据，不等于该问题仍未解决。
            </p>
          )}
          {graph.futureWorkBridges.length === 0 && (
            <p className="m-0">当前文本中没有可展示的候选方向。</p>
          )}
          {graph.futureWorkBridges.slice(0, 5).map(direction)}
          {graph.futureWorkBridges.length > 5 && (
            <details>
              <summary>其余 {graph.futureWorkBridges.length - 5} 条候选方向</summary>
              {graph.futureWorkBridges.slice(5).map(direction)}
            </details>
          )}
          {!showDemo &&
            (['研究局限', '资源发布'] as const).map((kind) => {
              const notes = graph.contextNotes?.filter((n) => n.kind === kind);
              if (!notes?.length) return null;
              return (
                <details key={kind} className="graph-context-notes">
                  <summary>
                    {kind} · {notes.length} 条原文
                  </summary>
                  {notes.map(({ paperId, page, snippet }, idx) => (
                    <div className="sw-net-direction" key={idx}>
                      <p>{snippet}</p>
                      <button
                        type="button"
                        className={ACTION}
                        data-reader-return="引用图谱"
                        onClick={() => openCitationInReader({ paperId, page, snippet })}
                      >
                        {nodeById.get(paperId)?.title} · 第 {page} 页 ↗
                      </button>
                    </div>
                  ))}
                </details>
              );
            })}
          {graph.followUpEvidence.length > 0 && (
            <details>
              <summary className="cursor-pointer">
                {graph.followUpEvidence.length} 条已找到相似后续结果的方向
              </summary>
              {graph.followUpEvidence.map(({ sources, finding, overlap, termCount }, index) => {
                const link = graph.edges.find(
                  (e) =>
                    e.source === finding.paperId && sources.some((s) => s.paperId === e.target),
                )?.evidence;
                return (
                  <div key={index} className="mt-2 flex flex-col gap-1">
                    <strong>
                      {link ? '存在直接引用 · 是否回应待核' : '主题接近 · 未匹配到直接引用'}
                    </strong>
                    <p className="sw-net-note">
                      后续原句命中 {overlap.length} / {termCount} 个方向词：
                      {overlap.slice(0, 6).join('、')}。词项重合不代表问题已解决。
                    </p>
                    {link && (
                      <button
                        type="button"
                        className="sw-net-proof"
                        data-reader-return="引用图谱"
                        onClick={() =>
                          openCitationInReader({
                            paperId: finding.paperId,
                            page: link.page,
                            snippet: link.anchor,
                            referenceLines: link.referenceLines,
                          })
                        }
                      >
                        核对引用 · {matchLabel(link)} · 第 {link.page} 页
                      </button>
                    )}
                    {[...sources, finding].map((evidence, i) => (
                      <button
                        key={i}
                        type="button"
                        className={`${ACTION} text-left`}
                        data-reader-return="引用图谱"
                        onClick={() => openCitationInReader(evidence)}
                      >
                        {i < sources.length ? '候选方向' : '后续结果'} · 《
                        {nodeById.get(evidence.paperId)?.title}》
                        {nodeById.get(evidence.paperId)?.arxivId} 第 {evidence.page} 页 ·{' '}
                        {evidence.snippet}
                      </button>
                    ))}
                  </div>
                );
              })}
            </details>
          )}
        </section>
      )}
    </div>
  );
}
