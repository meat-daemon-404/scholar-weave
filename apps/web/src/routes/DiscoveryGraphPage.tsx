import { useMemo, useState } from 'react';
import {
  DEMO_ARXIV_CANDIDATES,
  DEMO_GRAPH_PAPERS,
  buildCitationGraph,
  scoreArxivRecommendations,
} from '@scholarweave/research-engine';

export function DiscoveryGraphPage() {
  const [query, setQuery] = useState<string>('optical transformer attention');
  const [major, setMajor] = useState<string>('光电信息科学与工程');
  const [selectedNodeId, setSelectedNodeId] = useState<string>('transformer-2017');

  const graph = useMemo(() => buildCitationGraph(DEMO_GRAPH_PAPERS), []);
  const recs = useMemo(
    () =>
      scoreArxivRecommendations(DEMO_ARXIV_CANDIDATES, {
        query,
        major,
        courseTopics: ['物理光学', '深度学习与科学计算'],
        libraryKeywords: ['transformer', 'self-attention', 'optics'],
      }),
    [query, major],
  );

  // Simple deterministic circular/layered coordinates for SVG graph
  const nodePositions = useMemo(() => {
    const coords = new Map<string, { x: number; y: number }>();
    const presets: Array<{ x: number; y: number }> = [
      { x: 95, y: 150 },
      { x: 260, y: 150 },
      { x: 440, y: 75 },
      { x: 440, y: 225 },
      { x: 590, y: 150 },
    ];
    graph.nodes.forEach((n, idx) => {
      coords.set(n.id, presets[idx] ?? { x: 100 + idx * 110, y: 150 });
    });
    return coords;
  }, [graph.nodes]);

  const selectedNode = graph.nodes.find((n) => n.id === selectedNodeId) ?? graph.nodes[0];

  return (
    <div className="flex flex-col gap-5">
      <section className="zhicheng-card">
        <span className="rounded-[var(--r-pill)] bg-gold-wash px-3 py-1 text-xs font-semibold text-gold-ink">
          Module 4 & 5 · arXiv 动态检索推荐 + 局域引用图谱 / Future Work
        </span>
        <h1 className="mt-2 text-2xl font-bold text-ink">
          结合专业课程画像的 arXiv 推荐与 Swanson 交叉空白发现
        </h1>
      </section>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        {/* 左：局域引用图谱 + Swanson Future Work */}
        <section className="zhicheng-card flex flex-col gap-4">
          <h2 className="m-0 text-lg font-bold text-ink">1. 局域文献引用网络与演化脉络</h2>
          <svg
            viewBox="0 0 680 300"
            className="w-full rounded-[var(--r-md)] border border-line bg-bg-soft"
          >
            <defs>
              <marker
                id="cite-arrow"
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b" />
              </marker>
            </defs>
            {graph.edges.map((e, i) => {
              const from = nodePositions.get(e.source);
              const to = nodePositions.get(e.target);
              if (!from || !to) return null;
              return (
                <line
                  key={i}
                  x1={from.x}
                  y1={from.y}
                  x2={to.x}
                  y2={to.y}
                  stroke="#94a3b8"
                  strokeWidth="1.8"
                  markerEnd="url(#cite-arrow)"
                />
              );
            })}
            {graph.nodes.map((n) => {
              const pos = nodePositions.get(n.id);
              if (!pos) return null;
              const isSelected = n.id === selectedNode?.id;
              const r = 18 + n.centrality * 12;
              return (
                <g
                  key={n.id}
                  onClick={() => setSelectedNodeId(n.id)}
                  className="cursor-pointer"
                >
                  <circle
                    cx={pos.x}
                    cy={pos.y}
                    r={r}
                    fill={isSelected ? '#b45309' : '#0f766e'}
                    stroke="#ffffff"
                    strokeWidth="2.5"
                  />
                  <text
                    x={pos.x}
                    y={pos.y + 4}
                    textAnchor="middle"
                    fontSize="11"
                    fontWeight="700"
                    fill="#ffffff"
                  >
                    {n.year}
                  </text>
                  <text
                    x={pos.x}
                    y={pos.y + r + 14}
                    textAnchor="middle"
                    fontSize="10.5"
                    fill="#1e293b"
                  >
                    {n.title.slice(0, 18)}…
                  </text>
                </g>
              );
            })}
          </svg>

          {selectedNode && (
            <div className="rounded-[var(--r-md)] border border-line bg-bg-soft p-3 text-xs">
              <div className="font-bold text-ink">{selectedNode.title}</div>
              <div className="mt-1 text-ink-2">
                arXiv: {selectedNode.arxivId ?? '-'} · 年份: {selectedNode.year} · 入度: {selectedNode.inDegree} · 出度:{' '}
                {selectedNode.outDegree} · 中心度: <strong className="text-teal">{selectedNode.centrality}</strong>
              </div>
            </div>
          )}

          <div className="border-t border-line pt-3">
            <h3 className="m-0 text-sm font-bold text-ink">2. Swanson 知识桥接（自动生成 Future Work）</h3>
            <div className="mt-2 flex flex-col gap-2">
              {graph.futureWorkBridges.map((fw, idx) => (
                <div key={idx} className="rounded-[var(--r-sm)] border border-line bg-gold-wash/40 p-2.5 text-xs">
                  <div className="font-semibold text-gold-ink">
                    共享桥接词：[{fw.sharedTerms.join(', ')}]
                  </div>
                  <p className="mt-1 mb-0 text-ink-2">{fw.proposal}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 右：arXiv 动态检索与学业画像融合推荐 */}
        <section className="zhicheng-card flex flex-col gap-4">
          <h2 className="m-0 text-lg font-bold text-ink">3. arXiv 动态推荐（融合专业课与研究检索）</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-ink-2" htmlFor="arxiv-query">
                研究检索关键词
              </label>
              <input
                id="arxiv-query"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="mt-1 w-full rounded-[var(--r-md)] border border-line-field bg-bg-soft px-3 py-2 text-xs text-ink"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-ink-2" htmlFor="arxiv-major">
                关联学业专业（来自 @zhicheng/kernel）
              </label>
              <input
                id="arxiv-major"
                value={major}
                onChange={(e) => setMajor(e.target.value)}
                className="mt-1 w-full rounded-[var(--r-md)] border border-line-field bg-bg-soft px-3 py-2 text-xs text-ink"
              />
            </div>
          </div>

          <div className="flex flex-col gap-3">
            {recs.map((paper) => (
              <article
                key={paper.arxivId}
                className="rounded-[var(--r-md)] border border-line bg-bg-soft p-3.5 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <h3 className="m-0 text-sm font-bold text-ink">{paper.title}</h3>
                  <span className="shrink-0 rounded-[var(--r-pill)] bg-teal-wash px-2.5 py-0.5 font-semibold text-teal">
                    匹配度 {(paper.relevanceScore * 100).toFixed(0)}%
                  </span>
                </div>
                <div className="mt-1 text-ink-3">
                  arXiv:{paper.arxivId} · {paper.authors.join(', ')} · {paper.published}
                </div>
                <p className="mt-1.5 mb-0 leading-relaxed text-ink-2">{paper.summary}</p>
                <div className="mt-2 font-medium text-gold-ink">{paper.reason}</div>
              </article>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
