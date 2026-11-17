import { useMemo, useState } from 'react';
import {
  DEMO_ARXIV_CANDIDATES,
  DEMO_GRAPH_PAPERS,
  buildCitationGraph,
  scoreArxivRecommendations,
} from '@scholarweave/research-engine';

export function DiscoveryGraphPage() {
  const [query, setQuery] = useState('optical transformer attention');
  const [selectedNodeId, setSelectedNodeId] = useState('transformer-2017');

  const graph = useMemo(() => buildCitationGraph(DEMO_GRAPH_PAPERS), []);
  const recs = useMemo(
    () =>
      scoreArxivRecommendations(DEMO_ARXIV_CANDIDATES, {
        query,
        major: '光电信息科学与工程',
        courseTopics: ['物理光学', '深度学习与科学计算'],
      }),
    [query],
  );

  const nodePositions = useMemo(() => {
    const coords = new Map<string, { x: number; y: number }>();
    const presets = [
      { x: 95, y: 140 },
      { x: 260, y: 140 },
      { x: 440, y: 70 },
      { x: 440, y: 210 },
      { x: 590, y: 140 },
    ];
    graph.nodes.forEach((n, idx) => {
      coords.set(n.id, presets[idx] ?? { x: 100 + idx * 110, y: 140 });
    });
    return coords;
  }, [graph.nodes]);

  const selectedNode = graph.nodes.find((n) => n.id === selectedNodeId) ?? graph.nodes[0];

  return (
    <div className="flex flex-col gap-4">
      <h1 className="m-0 text-xl font-bold text-ink">arXiv 推荐与引用图谱</h1>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="zhicheng-card flex flex-col gap-3">
          <div className="text-sm font-bold text-ink">引用脉络与交叉方向</div>
          <svg viewBox="0 0 680 280" className="w-full rounded-xl border border-line bg-bg-soft">
            <defs>
              <marker id="cite-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b" />
              </marker>
            </defs>
            {graph.edges.map((e, i) => {
              const from = nodePositions.get(e.source);
              const to = nodePositions.get(e.target);
              if (!from || !to) return null;
              return <line key={i} x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke="#94a3b8" strokeWidth="1.6" markerEnd="url(#cite-arrow)" />;
            })}
            {graph.nodes.map((n) => {
              const pos = nodePositions.get(n.id);
              if (!pos) return null;
              const isSelected = n.id === selectedNode?.id;
              const r = 18 + n.centrality * 10;
              return (
                <g key={n.id} onClick={() => setSelectedNodeId(n.id)} className="cursor-pointer">
                  <circle cx={pos.x} cy={pos.y} r={r} fill={isSelected ? '#b45309' : '#0f766e'} stroke="#ffffff" strokeWidth="2" />
                  <text x={pos.x} y={pos.y + 4} textAnchor="middle" fontSize="11" fontWeight="700" fill="#ffffff">{n.year}</text>
                  <text x={pos.x} y={pos.y + r + 14} textAnchor="middle" fontSize="10" fill="#1e293b">{n.title.slice(0, 16)}…</text>
                </g>
              );
            })}
          </svg>

          {selectedNode && (
            <div className="rounded-xl border border-line bg-bg-soft p-2.5 text-xs text-ink-2">
              <strong className="text-ink">{selectedNode.title}</strong> · 中心度 {selectedNode.centrality}
            </div>
          )}

          {graph.futureWorkBridges.slice(0, 2).map((fw, idx) => (
            <div key={idx} className="rounded-xl border border-line bg-gold-wash/40 p-2.5 text-xs text-ink-2">
              {fw.proposal}
            </div>
          ))}
        </section>

        <section className="zhicheng-card flex flex-col gap-3">
          <div className="text-sm font-bold text-ink">arXiv 个性化推荐</div>
          <input
            aria-label="研究关键词"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="rounded-xl border border-line-field bg-bg-soft px-3 py-2 text-xs text-ink"
          />
          <div className="flex flex-col gap-2.5">
            {recs.map((paper) => (
              <div key={paper.arxivId} className="rounded-xl border border-line bg-bg-soft p-3 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <strong className="text-ink">{paper.title}</strong>
                  <span className="shrink-0 text-teal">{(paper.relevanceScore * 100).toFixed(0)}%</span>
                </div>
                <p className="mt-1 mb-0 text-ink-2">{paper.reason}</p>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
