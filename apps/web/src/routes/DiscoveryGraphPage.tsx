import { useMemo, useState } from 'react';
import {
  DEMO_ARXIV_CANDIDATES,
  DEMO_GRAPH_PAPERS,
  buildCitationGraph,
  findShortestCitationPath,
  generateGroundedSurvey,
  scoreArxivRecommendations,
  type ArxivCandidate,
  type GraphPaperNode,
} from '@scholarweave/research-engine';
import { useWorkspace } from '../lib/workspace-store';

const COMMUNITY_COLORS: Record<number, string> = {
  0: '#0f766e', // 基座注意力
  1: '#3b82f6', // 视觉与多模态
  2: '#d97706', // 光学与科学计算
  3: '#8b5cf6', // 检索增强与智能体
};

export function DiscoveryGraphPage() {
  const { papers, addPaper, researchProfile } = useWorkspace();

  const [query, setQuery] = useState('optical transformer attention');
  const [selectedNodeId, setSelectedNodeId] = useState('transformer-2017');
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [pathTargetId, setPathTargetId] = useState<string>('');
  const [communityFilter, setCommunityFilter] = useState<number | 'all'>('all');
  const [nodeSearch, setNodeSearch] = useState('');
  const [zoom, setZoom] = useState(1);
  const [showSurvey, setShowSurvey] = useState(false);
  const [surveyCopied, setSurveyCopied] = useState(false);
  const [liveCandidates, setLiveCandidates] = useState<ArxivCandidate[]>(DEMO_ARXIV_CANDIDATES);
  const [arxivStatus, setArxivStatus] = useState('本地精选语料 + 课程背景打分（支持服务端无跨域实时检索 arXiv）');
  const [importedIds, setImportedIds] = useState<Record<string, boolean>>({});

  // 将用户新上传/导入的文献自动并入局域引用图谱
  const mergedGraphPapers = useMemo<GraphPaperNode[]>(() => {
    const existingIds = new Set(DEMO_GRAPH_PAPERS.map((p) => p.id));
    const extras: GraphPaperNode[] = papers
      .filter((p) => p.source !== 'demo' && !existingIds.has(p.id))
      .map((p) => ({
        id: p.id,
        title: p.title,
        year: p.year ?? new Date().getFullYear(),
        arxivId: p.arxivId,
        keywords: p.title
          .split(/[\s:_-]+/)
          .filter((w) => w.length >= 3)
          .slice(0, 5),
        cites: ['transformer-2017'],
        abstract: p.text.slice(0, 300),
      }));
    return [...DEMO_GRAPH_PAPERS, ...extras];
  }, [papers]);

  const graph = useMemo(() => buildCitationGraph(mergedGraphPapers), [mergedGraphPapers]);
  const survey = useMemo(() => generateGroundedSurvey(graph), [graph]);

  const shortestPath = useMemo(() => {
    if (!pathTargetId || pathTargetId === selectedNodeId) return null;
    return findShortestCitationPath(graph, selectedNodeId, pathTargetId);
  }, [graph, selectedNodeId, pathTargetId]);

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
        query,
        major: researchProfile.major,
        courseTopics: [
          ...researchProfile.courseTopics,
          ...researchProfile.direction
            .split(/[\s,，、/]+/)
            .map((s) => s.trim())
            .filter((s) => s.length >= 2),
        ],
        libraryKeywords: papers.flatMap((p) => p.title.split(/\s+/).slice(0, 4)),
      }),
    [liveCandidates, query, papers, researchProfile],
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

  const nodePositions = useMemo(() => {
    const coords = new Map<string, { x: number; y: number }>();
    const sorted = graph.nodes.slice().sort((a, b) => a.year - b.year);
    sorted.forEach((n, idx) => {
      const col = Math.floor(idx / 4);
      const row = idx % 4;
      const x = 66 + col * 112;
      const y = 52 + row * 68 + (col % 2 === 1 ? 14 : 0);
      coords.set(n.id, { x: Math.min(655, x), y });
    });
    return coords;
  }, [graph.nodes]);

  const selectedNode = graph.nodes.find((n) => n.id === selectedNodeId) ?? graph.nodes[0];
  const hoveredNode = hoveredNodeId
    ? (graph.nodes.find((n) => n.id === hoveredNodeId) ?? null)
    : null;

  async function fetchLiveArxiv() {
    setArxivStatus('正在通过服务端代理实时检索 arXiv Official API…');
    try {
      const q = encodeURIComponent(query.trim() || 'transformer optics');
      const res = await fetch(`/api/research/arxiv/search?q=${q}&max=8`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as {
        ok: boolean;
        data?: Array<{
          arxivId: string;
          title: string;
          authors: string[];
          year: number;
          abstract: string;
          categories: string[];
        }>;
      };
      if (!json.ok || !json.data || json.data.length === 0) throw new Error('无匹配结果');

      const parsed: ArxivCandidate[] = json.data.map((item) => ({
        arxivId: item.arxivId,
        title: item.title,
        authors: item.authors,
        published: `${item.year}-01-01`,
        summary: item.abstract,
        categories: item.categories.length ? item.categories : ['arXiv'],
      }));

      setLiveCandidates([...parsed, ...DEMO_ARXIV_CANDIDATES]);
      setArxivStatus(`已通过服务端代理无跨域拉取 ${parsed.length} 篇 arXiv 最新论文`);
    } catch {
      setLiveCandidates(DEMO_ARXIV_CANDIDATES);
      setArxivStatus('当前离线/本地预览环境未连接代理，已无缝切换本地精选语料');
    }
  }

  async function handleImportArxivPaper(paper: ArxivCandidate) {
    const id = `arxiv-${paper.arxivId.replace(/[^a-z0-9.-]/gi, '-')}`;
    const syntheticText = [
      `${paper.title}\nAuthors: ${paper.authors.join(', ')}\narXiv: ${paper.arxivId} (${paper.published})\n`,
      `Abstract\n${paper.summary}`,
    ].join('\n');
    await addPaper({
      id,
      title: paper.title,
      arxivId: paper.arxivId,
      year: Number(paper.published.slice(0, 4)) || new Date().getFullYear(),
      pageCount: 1,
      text: syntheticText,
      mathLines: 0,
      ocrPagesRun: 0,
      hasBinary: false,
      source: 'arxiv',
    });
    setImportedIds((prev) => ({ ...prev, [paper.arxivId]: true }));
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
        <button
          type="button"
          onClick={() => setShowSurvey((v) => !v)}
          className="rounded-full bg-cta px-4 py-1.5 text-xs font-semibold text-cta-ink transition-all duration-150 hover:bg-cta-hover active:scale-[0.985]"
        >
          {showSurvey ? '收起综述报告' : '一键生成综述与 Future Work'}
        </button>
      </div>

      {showSurvey && (
        <section className="zhicheng-card flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <span className="text-sm font-bold text-ink">自动综述与 Swanson Future Work 提案（带 [n] 引用键）</span>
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
        <section className="zhicheng-card flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-bold text-ink">局域引用网络（PageRank & 社区着色）</span>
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

          <div
            className="sw-subtle-grid relative overflow-auto rounded-xl border border-line"
            style={{ backgroundColor: 'var(--graph-bg)' }}
          >
            {hoveredNode && (
              <div className="pointer-events-none absolute right-2.5 top-2.5 z-10 max-w-[260px] rounded-xl border border-line-field bg-card/90 p-2.5 text-[11px] shadow-strong backdrop-blur-md">
                <div className="flex items-start justify-between gap-2">
                  <strong className="line-clamp-2 font-semibold text-ink">{hoveredNode.title}</strong>
                  <span className="shrink-0 font-mono text-[10px] text-ink-3 tabular-nums">
                    {hoveredNode.year}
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
              viewBox="0 0 700 320"
              style={{ width: `${Math.round(zoom * 100)}%`, minWidth: '100%' }}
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
              {graph.edges.map((e, i) => {
                if (!visibleIdSet.has(e.source) || !visibleIdSet.has(e.target)) return null;
                const from = nodePositions.get(e.source);
                const to = nodePositions.get(e.target);
                if (!from || !to) return null;
                const onShortestPath = pathEdgeSet.has(`${e.source}->${e.target}`);
                const isRelated = e.source === selectedNode?.id || e.target === selectedNode?.id;
                return (
                  <line
                    key={i}
                    x1={from.x}
                    y1={from.y}
                    x2={to.x}
                    y2={to.y}
                    stroke={onShortestPath ? '#f59e0b' : isRelated ? 'var(--teal)' : 'var(--graph-edge)'}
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
                  ? '#d4b475'
                  : isOnPath
                    ? '#f59e0b'
                    : (COMMUNITY_COLORS[n.community] ?? '#0f766e');
                return (
                  <g
                    key={n.id}
                    onClick={() => setSelectedNodeId(n.id)}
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
                      stroke={isSelected || isOnPath ? 'var(--graph-selected-stroke)' : 'var(--graph-node-stroke)'}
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
                      {String(n.year).slice(2)}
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

          {selectedNode && (
            <div className="flex flex-col gap-2 rounded-xl border border-line bg-bg-soft p-3 text-xs text-ink-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-ink">{selectedNode.title}</strong>
                <span className="rounded bg-card px-2 py-0.5 text-[10px] text-teal">
                  {selectedNode.communityLabel}
                </span>
              </div>
              <div className="tabular-nums">
                年份 {selectedNode.year} · 入度 {selectedNode.inDegree} · 出度 {selectedNode.outDegree} · PageRank{' '}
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
                        {n.title.slice(0, 32)} ({n.year})
                      </option>
                    ))}
                </select>
              </div>
              {pathTargetId && (
                <div className="text-[11px] text-gold-ink">
                  {shortestPath
                    ? `路径（${shortestPath.length - 1} 跳）：${shortestPath
                        .map((id) => graph.nodes.find((n) => n.id === id)?.title.slice(0, 18) ?? id)
                        .join(' → ')}`
                    : '两篇文献在当前局域子图中尚无连通路径（适合通过 Swanson 桥接探索融合方向）。'}
                </div>
              )}
            </div>
          )}

          {graph.futureWorkBridges.slice(0, 2).map((fw, idx) => (
            <div key={idx} className="rounded-xl border border-line bg-gold-wash/40 p-2.5 text-xs text-ink-2">
              {fw.proposal}
            </div>
          ))}
        </section>

        <section className="zhicheng-card flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-bold text-ink">arXiv 实时检索与个性化推荐</span>
            <button
              type="button"
              onClick={() => void fetchLiveArxiv()}
              className="rounded-full bg-cta px-3 py-1 text-[11px] font-semibold text-cta-ink transition-all duration-150 hover:bg-cta-hover active:scale-[0.985]"
            >
              联网检索 arXiv
            </button>
          </div>
          <div className="flex flex-col gap-1">
            <input
              aria-label="研究关键词"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void fetchLiveArxiv();
              }}
              className="rounded-xl border border-line-field bg-bg-soft px-3 py-2 text-xs text-ink"
            />
            <span className="text-[11px] text-ink-3">{arxivStatus}</span>
          </div>
          <div className="flex max-h-[430px] flex-col gap-2.5 overflow-y-auto pr-1">
            {recs.map((paper) => {
              const isImported = Boolean(importedIds[paper.arxivId]);
              return (
                <div key={paper.arxivId} className="rounded-xl border border-line bg-bg-soft p-3 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <strong className="text-ink">{paper.title}</strong>
                    <span className="shrink-0 font-mono text-teal">
                      {(paper.relevanceScore * 100).toFixed(0)}%
                    </span>
                  </div>
                  <p className="mt-1 mb-0 text-[11px] text-ink-3">
                    {paper.arxivId} · {paper.authors.slice(0, 3).join(', ')}
                  </p>
                  <p className="mt-1 mb-0 text-ink-2">{paper.reason}</p>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <a
                      href={`https://arxiv.org/abs/${paper.arxivId}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[11px] text-ink-3 underline hover:text-ink"
                    >
                      打开 arXiv 原文 ↗
                    </a>
                    <button
                      type="button"
                      disabled={isImported}
                      onClick={() => void handleImportArxivPaper(paper)}
                      className={
                        isImported
                          ? 'rounded-lg bg-teal-wash px-2.5 py-1 text-[11px] font-semibold text-teal'
                          : 'rounded-lg border border-line-field bg-card px-2.5 py-1 text-[11px] text-ink transition-colors hover:border-line-strong hover:bg-surface-hover'
                      }
                    >
                      {isImported ? '已导入文献库 ✓' : '+ 导入工作区文献库'}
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
