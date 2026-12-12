import { useEffect, useMemo, useState } from 'react';
import {
  DEMO_GRAPH_PAPERS,
  buildCitationGraph,
  citationArxivKey,
  extractPaperMetadata,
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
  type RecommendedArxivPaper,
} from '@scholarweave/research-engine';
import { fetchAndParseArxivPdf } from '../components/arxiv-pdf-loader';
import { loadPaperPages } from '../lib/pdf-idb';
import { useWorkspace } from '../lib/workspace-store';

const COMMUNITY_COLORS: Record<number, string> = {
  0: '#0f766e', // 基座注意力
  1: '#3b82f6', // 视觉与多模态
  2: '#d97706', // 光学与科学计算
  3: '#8b5cf6', // 检索增强与智能体
};

const WATCH_INTERVAL_MS = 11 * 60_000;
const FEEDBACK_KEY = 'sw-arxiv-discovery-feedback-v1';
const ACTION =
  'rounded-lg border border-line-field bg-card px-2.5 py-1 text-[11px] text-ink hover:bg-surface-hover disabled:opacity-60';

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

export function DiscoveryGraphPage() {
  const { papers, addPaper, researchProfile, openCitationInReader } = useWorkspace();

  const [query, setQuery] = useState('');
  const [showDemo, setShowDemo] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState('');
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [pathTargetId, setPathTargetId] = useState<string>('');
  const [communityFilter, setCommunityFilter] = useState<number | 'all'>('all');
  const [nodeSearch, setNodeSearch] = useState('');
  const [zoom, setZoom] = useState(1);
  const [showSurvey, setShowSurvey] = useState(false);
  const [surveyCopied, setSurveyCopied] = useState(false);
  const [liveCandidates, setLiveCandidates] = useState<ArxivCandidate[]>([]);
  const [arxivStatus, setArxivStatus] = useState('输入研究关键词检索 arXiv。');
  const [searchRequest, setSearchRequest] = useState<{ query: string } | null>(null);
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
      const explicitTitle = text.slice(0, 1000).match(/^\s*(?:title|标题)\s*[:：]\s*(.+)$/im)?.[1];
      const bibliographicTitle =
        explicitTitle ??
        (p.source === 'upload' && /\n/.test(text)
          ? extractPaperMetadata(text, p.title, p.arxivId).title
          : undefined);
      return {
        id: p.id,
        title: p.title,
        bibliographicTitle,
        year:
          p.source === 'arxiv'
            ? (p.year ?? inferCitationYear(text, p.arxivId))
            : inferCitationYear(text, p.arxivId),
        arxivId: p.arxivId,
        keywords: p.title
          .split(/[\s:_-]+/)
          .filter((w) => w.length >= 3)
          .slice(0, 5),
        cites: [],
        abstract: p.text.slice(0, 300),
        text,
      };
    });
  }, [showDemo, scanning, realPapers, coldText]);

  const graph = useMemo(() => buildCitationGraph(graphPapers), [graphPapers]);
  const survey = useMemo(() => generateGroundedSurvey(graph), [graph]);
  const nodeById = useMemo(() => {
    const index = new Map<string, (typeof graph.nodes)[number]>();
    for (const node of graph.nodes) {
      if (!index.has(node.id)) index.set(node.id, node);
    }
    return index;
  }, [graph]);
  const selectedNode = nodeById.get(selectedNodeId) ?? graph.nodes[0];
  const selectedId = selectedNode?.id;
  const unscannedCount = coldPapers.filter(
    (paper) => paper.hasBinary && coldText?.[paper.id] === null,
  ).length;

  const shortestPath = useMemo(() => {
    if (!selectedId || !pathTargetId || pathTargetId === selectedId) return null;
    return findShortestCitationPath(graph, selectedId, pathTargetId);
  }, [graph, selectedId, pathTargetId]);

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

  const visibleNodes = useMemo(
    () =>
      communityFilter === 'all'
        ? graph.nodes
        : graph.nodes.filter((n) => n.community === communityFilter),
    [graph.nodes, communityFilter],
  );
  const visibleIdSet = useMemo(() => new Set(visibleNodes.map((n) => n.id)), [visibleNodes]);

  const normalizedNodeSearch = nodeSearch.trim().toLowerCase();
  const matchedNodeIds = useMemo(() => {
    const set = new Set<string>();
    if (!normalizedNodeSearch) return set;
    for (const n of visibleNodes) {
      const hay = `${n.title} ${n.arxivId ?? ''} ${n.year} ${n.communityLabel}`.toLowerCase();
      if (hay.includes(normalizedNodeSearch)) {
        set.add(n.id);
      }
    }
    return set;
  }, [visibleNodes, normalizedNodeSearch]);

  const {
    positions: nodePositions,
    width: graphWidth,
    height: graphHeight,
  } = useMemo(() => layoutCitationNodes(graph.nodes), [graph.nodes]);

  const hoveredNode = hoveredNodeId ? (nodeById.get(hoveredNodeId) ?? null) : null;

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
      }
    }
    void refresh(searchRequest.query);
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

  function copySurveyMarkdown() {
    void navigator.clipboard?.writeText(survey.markdown);
    setSurveyCopied(true);
    setTimeout(() => setSurveyCopied(false), 1500);
  }

  return (
    <div className="sw-enter flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
        <h1 className="m-0 text-[22px] font-semibold tracking-[-0.02em] text-ink">
          引用图谱与 arXiv 发现
        </h1>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={ACTION}
            onClick={() => {
              setShowDemo((value) => !value);
              setSelectedNodeId('');
              setPathTargetId('');
              setCommunityFilter('all');
            }}
          >
            {showDemo ? '返回工作区图谱' : '查看示例图谱'}
          </button>
          <button
            type="button"
            className={ACTION}
            disabled={!graph.nodes.length || scanning}
            onClick={() => setShowSurvey((value) => !value)}
          >
            {showSurvey ? '收起综述报告' : '生成图谱简报'}
          </button>
        </div>
      </div>

      {showSurvey && !scanning && (
        <section className="zhicheng-card flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <span className="text-sm font-bold text-ink">
              {showDemo ? '示例图谱简报' : '工作区图谱简报'}
            </span>
            <button
              type="button"
              onClick={copySurveyMarkdown}
              className="rounded-full border border-line bg-bg-soft px-3 py-1 text-xs text-ink-2 hover:text-ink"
            >
              {surveyCopied ? '已复制 Markdown ✓' : '复制 Markdown'}
            </button>
          </div>
          <pre className="m-0 max-h-64 overflow-auto whitespace-pre-wrap rounded-xl border border-line bg-bg-soft p-3 font-sans text-xs leading-relaxed text-ink-2">
            {survey.markdown}
          </pre>
        </section>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="zhicheng-card flex min-w-0 flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-bold text-ink">
              {showDemo ? '示例引用网络' : '工作区引用网络'} ·{' '}
              {scanning
                ? `${realPapers.length} 篇 · 核对中`
                : `${graph.nodes.length} 篇 · ${graph.edges.length} 条引用`}
            </span>
            <div className="flex items-center gap-1 text-[11px]">
              {[0.9, 1, 1.25].map((z) => (
                <button
                  key={z}
                  type="button"
                  onClick={() => setZoom(z)}
                  className={
                    zoom === z
                      ? 'rounded bg-cta px-2 py-0.5 font-semibold text-cta-ink'
                      : 'rounded border border-line bg-bg-soft px-2 py-0.5 text-ink-2'
                  }
                >
                  {Math.round(z * 100)}%
                </button>
              ))}
            </div>
          </div>
          {scanning && (
            <p role="status" className="m-0 text-xs text-ink-3">
              正在读取已保存的全文和参考文献…
            </p>
          )}
          {!showDemo && unscannedCount > 0 && (
            <p className="m-0 text-xs text-ink-3">
              {unscannedCount} 篇文献没有可用的全文，无法核对其参考文献。
            </p>
          )}
          {!scanning && !graph.nodes.length && (
            <p className="m-0 rounded-xl border border-line bg-bg-soft p-3 text-xs text-ink-2">
              请在文献库上传论文，或从 arXiv 导入 PDF。图谱会显示工作区内可核对的参考文献关系。
            </p>
          )}

          {/* 社区过滤胶囊 */}
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setCommunityFilter('all')}
              className={
                communityFilter === 'all'
                  ? 'rounded-full bg-cta px-2.5 py-0.5 text-[11px] font-semibold text-cta-ink'
                  : 'rounded-full border border-line bg-bg-soft px-2.5 py-0.5 text-[11px] text-ink-2'
              }
            >
              全部社区 ({graph.nodes.length})
            </button>
            {graph.communities.map((comm) => (
              <button
                key={comm.id}
                type="button"
                onClick={() => setCommunityFilter(comm.id)}
                className={
                  communityFilter === comm.id
                    ? 'rounded-full bg-cta px-2.5 py-0.5 text-[11px] font-semibold text-cta-ink'
                    : 'rounded-full border border-line bg-bg-soft px-2.5 py-0.5 text-[11px] text-ink-2'
                }
              >
                <span
                  className="mr-1 inline-block h-2 w-2 rounded-full"
                  style={{ backgroundColor: COMMUNITY_COLORS[comm.id] ?? '#0f766e' }}
                />
                {comm.label} ({comm.count})
              </button>
            ))}
          </div>

          {/* 图谱节点快速定位搜索框 */}
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <input
                type="search"
                aria-label="定位图谱节点"
                value={nodeSearch}
                onChange={(e) => setNodeSearch(e.target.value)}
                placeholder="定位图谱节点（标题 / 年份 / arXiv ID / 社区）…"
                className="w-full rounded-lg border border-line-field bg-bg-soft px-3 py-1.5 text-xs text-ink outline-none placeholder:text-ink-3 focus:border-line-strong"
              />
            </div>
            {normalizedNodeSearch && (
              <div className="flex shrink-0 items-center gap-1.5 text-[11px] tabular-nums">
                <span className="rounded-full bg-teal-wash px-2 py-0.5 font-mono text-teal">
                  命中 {matchedNodeIds.size}
                </span>
                <button
                  type="button"
                  onClick={() => setNodeSearch('')}
                  className="rounded-md border border-line bg-bg-soft px-2 py-0.5 text-ink-2 hover:text-ink"
                >
                  清除
                </button>
              </div>
            )}
          </div>

          {graph.nodes.length > 0 && (
            <div
              tabIndex={0}
              aria-label="可滚动引用图谱"
              className="relative overflow-auto rounded-2xl"
              style={{ backgroundColor: 'var(--graph-bg)' }}
            >
              {hoveredNode && (
                <div className="pointer-events-none absolute right-2.5 top-2.5 z-10 max-w-[260px] rounded-xl border border-line-field bg-card/90 p-2.5 text-[11px] shadow-strong backdrop-blur-md">
                  <div className="flex items-start justify-between gap-2">
                    <strong className="line-clamp-2 font-semibold text-ink">
                      {hoveredNode.title}
                    </strong>
                    <span className="shrink-0 font-mono text-[10px] text-ink-3 tabular-nums">
                      {hoveredNode.year || '年份未知'}
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <span className="rounded-full border border-line bg-bg-soft px-2 py-0.5 text-[10px] text-teal">
                      {hoveredNode.communityLabel}
                    </span>
                    <span className="font-mono text-[10px] text-gold-ink tabular-nums">
                      PR {hoveredNode.pageRank}
                    </span>
                    <span className="font-mono text-[10px] text-ink-3 tabular-nums">
                      入 {hoveredNode.inDegree} / 出 {hoveredNode.outDegree}
                    </span>
                  </div>
                </div>
              )}
              <svg
                viewBox={`0 0 ${graphWidth} ${graphHeight}`}
                style={{ width: graphWidth * zoom, minWidth: '100%' }}
                className="block"
              >
                <defs>
                  <marker
                    id="cite-arrow"
                    viewBox="0 0 10 10"
                    refX="9"
                    refY="5"
                    markerWidth="5"
                    markerHeight="5"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b" />
                  </marker>
                </defs>
                {graph.edges.map((e) => {
                  if (!visibleIdSet.has(e.source) || !visibleIdSet.has(e.target)) return null;
                  const from = nodePositions.get(e.source);
                  const to = nodePositions.get(e.target);
                  if (!from || !to) return null;
                  const length = Math.hypot(to.x - from.x, to.y - from.y);
                  const target = nodeById.get(e.target);
                  const shorten = (13 + Math.min(12, (target?.pageRank ?? 0) * 110)) / length;
                  const onShortestPath = pathEdgeSet.has(`${e.source}->${e.target}`);
                  const isRelated = e.source === selectedNode?.id || e.target === selectedNode?.id;
                  return (
                    <line
                      key={`${e.source}->${e.target}`}
                      x1={from.x}
                      y1={from.y}
                      x2={to.x - (to.x - from.x) * shorten}
                      y2={to.y - (to.y - from.y) * shorten}
                      stroke={
                        onShortestPath
                          ? 'var(--gold)'
                          : isRelated
                            ? 'var(--accent)'
                            : 'var(--graph-edge)'
                      }
                      strokeWidth={onShortestPath ? '2.6' : isRelated ? '1.8' : '1.1'}
                      strokeOpacity={onShortestPath ? 1 : isRelated ? 0.95 : 0.55}
                      markerEnd="url(#cite-arrow)"
                    />
                  );
                })}
                {visibleNodes.map((n) => {
                  const pos = nodePositions.get(n.id);
                  if (!pos) return null;
                  const isSelected = n.id === selectedNode?.id;
                  const isOnPath = shortestPath?.includes(n.id) ?? false;
                  const isMatch = matchedNodeIds.has(n.id);
                  const dimmed = Boolean(normalizedNodeSearch) && !isMatch && !isSelected;
                  const r = 10 + Math.min(12, n.pageRank * 110);
                  const fill = isSelected
                    ? 'var(--gold)'
                    : isOnPath
                      ? 'var(--accent)'
                      : (COMMUNITY_COLORS[n.community] ?? '#0f766e');
                  return (
                    <g
                      key={n.id}
                      role="button"
                      tabIndex={0}
                      aria-label={n.title}
                      aria-pressed={isSelected}
                      onClick={() => {
                        setSelectedNodeId(n.id);
                        if (n.id === pathTargetId) setPathTargetId('');
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          setSelectedNodeId(n.id);
                          if (n.id === pathTargetId) setPathTargetId('');
                        }
                      }}
                      onMouseEnter={() => setHoveredNodeId(n.id)}
                      onMouseLeave={() => setHoveredNodeId((prev) => (prev === n.id ? null : prev))}
                      className="cursor-pointer transition-opacity duration-150"
                      opacity={dimmed ? 0.28 : 1}
                    >
                      {isMatch && (
                        <circle
                          cx={pos.x}
                          cy={pos.y}
                          r={r + 5}
                          fill="none"
                          stroke="var(--teal)"
                          strokeWidth="2"
                          strokeOpacity="0.9"
                        />
                      )}
                      <circle
                        cx={pos.x}
                        cy={pos.y}
                        r={r}
                        fill={fill}
                        stroke={
                          isSelected || isOnPath
                            ? 'var(--graph-selected-stroke)'
                            : 'var(--graph-node-stroke)'
                        }
                        strokeWidth={isSelected || isOnPath ? '2' : '1.4'}
                      />
                      <text
                        x={pos.x}
                        y={pos.y + 3}
                        textAnchor="middle"
                        fontSize="9"
                        fontWeight="700"
                        fill={isSelected ? '#111' : '#fff'}
                      >
                        {n.year ? String(n.year).slice(2) : '·'}
                      </text>
                      <text
                        x={pos.x}
                        y={pos.y + r + 11}
                        textAnchor="middle"
                        fontSize="8.5"
                        fill="var(--graph-label)"
                      >
                        {n.title.split(':')[0]?.slice(0, 12)}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          )}

          {selectedNode && (
            <div className="flex flex-col gap-2 rounded-xl border border-line bg-bg-soft p-3 text-xs text-ink-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-ink">{selectedNode.title}</strong>
                <span className="rounded bg-card px-2 py-0.5 text-[10px] text-teal">
                  {selectedNode.communityLabel}
                </span>
              </div>
              <div className="tabular-nums">
                年份 {selectedNode.year || '未知'} · 入度 {selectedNode.inDegree} · 出度{' '}
                {selectedNode.outDegree} · PageRank{' '}
                <strong className="text-gold-ink">{selectedNode.pageRank}</strong>
              </div>
              <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2">
                <span className="text-[11px] text-ink-3">最短引用路径追踪：从当前节点到</span>
                <select
                  aria-label="选择路径终点文献"
                  value={pathTargetId}
                  onChange={(e) => setPathTargetId(e.target.value)}
                  className="max-w-[210px] rounded-lg border border-line-field bg-card px-2 py-1 text-[11px] text-ink"
                >
                  <option value="">选择目标文献…</option>
                  {graph.nodes
                    .filter((n) => n.id !== selectedNode.id)
                    .map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.title.slice(0, 32)}
                        {n.year ? ` (${n.year})` : ''}
                      </option>
                    ))}
                </select>
              </div>
              {pathTargetId && (
                <div className="text-[11px] text-gold-ink">
                  {shortestPath
                    ? `路径（${shortestPath.length - 1} 跳）：${shortestPath
                        .map((id) => nodeById.get(id)?.title.slice(0, 18) ?? id)
                        .join(' ↔ ')}`
                    : '当前图谱没有连接这两篇文献的已知路径。'}
                </div>
              )}
              {!showDemo &&
                (() => {
                  const related = graph.edges.filter(
                    (edge) =>
                      edge.evidence &&
                      (edge.source === selectedNode.id ||
                        edge.target === selectedNode.id ||
                        pathEdgeSet.has(`${edge.source}->${edge.target}`)),
                  );
                  return (
                    <div className="flex flex-col gap-1.5 border-t border-line pt-2">
                      <strong className="text-ink">引用依据</strong>
                      {related.length === 0 && (
                        <span className="text-ink-3">在工作区尚未找到有依据的相连引用。</span>
                      )}
                      {related.map((edge) => {
                        const evidence = edge.evidence;
                        if (!evidence) return null;
                        const source = nodeById.get(edge.source)?.title;
                        const target = nodeById.get(edge.target)?.title;
                        return (
                          <button
                            key={`${edge.source}->${edge.target}`}
                            type="button"
                            className={`${ACTION} text-left`}
                            onClick={() =>
                              openCitationInReader({
                                paperId: edge.source,
                                page: evidence.page,
                                snippet: evidence.anchor,
                              })
                            }
                          >
                            <strong>
                              {source} → {target} · 第 {evidence.page} 页 ·{' '}
                              {evidence.method === 'title'
                                ? '标题'
                                : evidence.method === 'doi'
                                  ? 'DOI'
                                  : 'arXiv'}{' '}
                              匹配
                            </strong>
                            <span className="mt-0.5 block break-words text-ink-3">
                              {evidence.snippet}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  );
                })()}
            </div>
          )}

          {graph.nodes.length > 0 && (
            <div className="flex flex-col gap-2 rounded-xl border border-line bg-gold-wash/40 p-2.5 text-xs text-ink-2">
              <strong className="text-ink">
                {showDemo ? '示例主题联想' : '作者提出的候选方向'}
              </strong>
              {!showDemo && (
                <p className="m-0 text-ink-3">
                  从现有文献提取明示的后续问题，和库内有年份的后续实证陈述做术语比对。完整研究进展仍需查证。
                </p>
              )}
              {graph.futureWorkBridges.length === 0 && (
                <p className="m-0">当前文本中没有可展示的候选方向。</p>
              )}
              {graph.futureWorkBridges.map((fw, idx) => {
                const evidence = fw.evidence;
                return evidence ? (
                  <button
                    key={idx}
                    type="button"
                    className={`${ACTION} text-left`}
                    onClick={() => openCitationInReader(evidence)}
                  >
                    {fw.proposal}
                  </button>
                ) : (
                  <p key={idx} className="m-0">
                    {fw.proposal}
                  </p>
                );
              })}
              {graph.followUpEvidence.length > 0 && (
                <details>
                  <summary className="cursor-pointer">
                    {graph.followUpEvidence.length} 条已找到相似后续结果的方向
                  </summary>
                  {graph.followUpEvidence.map(({ direction, finding }, index) => (
                    <div key={index} className="mt-2 flex flex-col gap-1">
                      {[direction, finding].map((evidence) => (
                        <button
                          key={evidence.paperId}
                          type="button"
                          className={`${ACTION} text-left`}
                          onClick={() => openCitationInReader(evidence)}
                        >
                          《{nodeById.get(evidence.paperId)?.title}》第 {evidence.page} 页 ·{' '}
                          {evidence.snippet}
                        </button>
                      ))}
                    </div>
                  ))}
                </details>
              )}
            </div>
          )}
        </section>

        <section className="zhicheng-card flex min-w-0 flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-bold text-ink">arXiv 实时检索与个性化推荐</span>
            <button
              type="button"
              onClick={fetchLiveArxiv}
              disabled={!query.trim()}
              className="rounded-full bg-cta px-3 py-1 text-[11px] font-semibold text-cta-ink transition-all duration-150 hover:bg-cta-hover active:scale-[0.985]"
            >
              联网检索 arXiv
            </button>
          </div>
          <div className="flex flex-col gap-1">
            <input
              aria-label="研究关键词"
              value={query}
              placeholder="输入研究主题或关键词"
              maxLength={200}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') fetchLiveArxiv();
              }}
              className="rounded-xl border border-line-field bg-bg-soft px-3 py-2 text-xs text-ink"
            />
            <span role="status" className="text-[11px] text-ink-3">
              {arxivStatus}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1 text-xs text-ink-2">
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
                  className="text-xs text-teal underline"
                >
                  在 arXiv 检索 ↗
                </a>
              )}
            </div>
            {importStatus && (
              <span role="status" className="text-[11px] text-ink-3">
                {importStatus}
              </span>
            )}
          </div>
          <div className="flex max-h-[430px] flex-col gap-2.5 overflow-y-auto pr-1">
            {recs.map((paper) => {
              const imported = matchingPaper(paper);
              const repositoryUrl =
                paper.repositoryUrl ??
                (imported
                  ? findRepositoryUrl(coldText?.[imported.id] ?? imported.text)
                  : undefined);
              const vote = feedback.find((item) => item.arxivId === paper.arxivId)?.vote;
              return (
                <div
                  key={paper.arxivId}
                  className="rounded-xl border border-line bg-bg-soft p-3 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <strong className="text-ink">{paper.title}</strong>
                    {imported && (
                      <span className="shrink-0 text-teal">
                        {imported.hasBinary ? 'PDF 已入库' : '仅摘要'}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 mb-0 text-[11px] text-ink-3">
                    {paper.arxivId} · {paper.authors.slice(0, 3).join(', ')}
                  </p>
                  <p className="mt-1 mb-0 text-ink-2">{paper.reason}</p>
                  {paper.summary && (
                    <details className="mt-1 text-ink-2">
                      <summary className="cursor-pointer text-teal">查看摘要</summary>
                      <p className="mb-0 mt-1">{paper.summary}</p>
                    </details>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <a
                      href={`https://arxiv.org/abs/${paper.arxivId}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[11px] text-ink-3 underline hover:text-ink"
                    >
                      打开 arXiv 原文 ↗
                    </a>
                    {repositoryUrl && (
                      <a
                        href={repositoryUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-teal underline"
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
                      className={`${ACTION} ${vote === 1 ? 'font-bold text-teal' : ''}`}
                      onClick={() => ratePaper(paper, 1)}
                    >
                      有帮助
                    </button>
                    <button
                      type="button"
                      aria-pressed={vote === -1}
                      className={`${ACTION} ${vote === -1 ? 'font-bold text-teal' : ''}`}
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
      </div>
    </div>
  );
}
