import { useMemo, useState } from 'react';
import {
  DEMO_ARXIV_CANDIDATES,
  DEMO_GRAPH_PAPERS,
  buildCitationGraph,
  scoreArxivRecommendations,
  type ArxivCandidate,
} from '@scholarweave/research-engine';

export function DiscoveryGraphPage() {
  const [query, setQuery] = useState('optical transformer attention');
  const [selectedNodeId, setSelectedNodeId] = useState('transformer-2017');
  const [liveCandidates, setLiveCandidates] = useState<ArxivCandidate[]>(DEMO_ARXIV_CANDIDATES);
  const [arxivStatus, setArxivStatus] = useState('本地精选语料 + 课程背景打分');

  const graph = useMemo(() => buildCitationGraph(DEMO_GRAPH_PAPERS), []);
  const recs = useMemo(
    () =>
      scoreArxivRecommendations(liveCandidates, {
        query,
        major: '光电信息科学与工程',
        courseTopics: ['物理光学', '深度学习与科学计算'],
      }),
    [liveCandidates, query],
  );

  // 22 篇文献按年份从左到右、同层错落排布在 SVG 画布中
  const nodePositions = useMemo(() => {
    const coords = new Map<string, { x: number; y: number }>();
    const sorted = graph.nodes.slice().sort((a, b) => a.year - b.year);
    const cols = 6;
    sorted.forEach((n, idx) => {
      const col = Math.floor(idx / 4);
      const row = idx % 4;
      const x = 68 + col * 114;
      const y = 52 + row * 68 + (col % 2 === 1 ? 14 : 0);
      coords.set(n.id, { x: Math.min(640, x + (idx >= cols * 4 ? 20 : 0)), y });
    });
    return coords;
  }, [graph.nodes]);

  const selectedNode = graph.nodes.find((n) => n.id === selectedNodeId) ?? graph.nodes[0];

  async function fetchLiveArxiv() {
    setArxivStatus('正在检索 arXiv 开放接口…');
    try {
      const q = encodeURIComponent(query.trim() || 'transformer optics');
      const res = await fetch(`https://export.arxiv.org/api/query?search_query=all:${q}&max_results=5`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const xmlText = await res.text();
      const doc = new DOMParser().parseFromString(xmlText, 'text/xml');
      const entries = Array.from(doc.querySelectorAll('entry'));
      if (!entries.length) throw new Error('无匹配结果');
      const parsed: ArxivCandidate[] = entries.map((el) => {
        const rawId = el.querySelector('id')?.textContent ?? '';
        const arxivId = rawId.split('/abs/').pop() ?? rawId;
        const title = (el.querySelector('title')?.textContent ?? '').replace(/\s+/g, ' ').trim();
        const summary = (el.querySelector('summary')?.textContent ?? '').replace(/\s+/g, ' ').trim();
        const published = (el.querySelector('published')?.textContent ?? '2025-01-01').slice(0, 10);
        const authors = Array.from(el.querySelectorAll('author > name'))
          .slice(0, 3)
          .map((a) => a.textContent ?? '')
          .filter(Boolean);
        return { arxivId, title, authors, published, summary, categories: ['arXiv'] };
      });
      setLiveCandidates([...parsed, ...DEMO_ARXIV_CANDIDATES]);
      setArxivStatus(`已实时拉取 ${parsed.length} 篇 arXiv 最新论文`);
    } catch {
      setLiveCandidates(DEMO_ARXIV_CANDIDATES);
      setArxivStatus('arXiv 接口受跨域或网络限制，已回退本地语料');
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="m-0 text-xl font-bold text-ink">arXiv 推荐与引用图谱</h1>
        <span className="text-xs text-ink-3">
          {graph.nodes.length} 篇文献节点 · {graph.edges.length} 条引用链
        </span>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="zhicheng-card flex flex-col gap-3">
          <div className="text-sm font-bold text-ink">局域引用网络（{graph.nodes.length} 节点）</div>
          <svg viewBox="0 0 700 310" className="w-full rounded-xl border border-line bg-[#141414]">
            <defs>
              <marker id="cite-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b" />
              </marker>
            </defs>
            {graph.edges.map((e, i) => {
              const from = nodePositions.get(e.source);
              const to = nodePositions.get(e.target);
              if (!from || !to) return null;
              const isRelated = e.source === selectedNode?.id || e.target === selectedNode?.id;
              return (
                <line
                  key={i}
                  x1={from.x}
                  y1={from.y}
                  x2={to.x}
                  y2={to.y}
                  stroke={isRelated ? '#7dd3a8' : '#3f3f46'}
                  strokeWidth={isRelated ? '1.8' : '1.1'}
                  strokeOpacity={isRelated ? 0.95 : 0.6}
                  markerEnd="url(#cite-arrow)"
                />
              );
            })}
            {graph.nodes.map((n) => {
              const pos = nodePositions.get(n.id);
              if (!pos) return null;
              const isSelected = n.id === selectedNode?.id;
              const r = 11 + n.centrality * 8;
              return (
                <g key={n.id} onClick={() => setSelectedNodeId(n.id)} className="cursor-pointer">
                  <circle
                    cx={pos.x}
                    cy={pos.y}
                    r={r}
                    fill={isSelected ? '#d4b475' : '#0f766e'}
                    stroke="#18181b"
                    strokeWidth="1.5"
                  />
                  <text x={pos.x} y={pos.y + 3} textAnchor="middle" fontSize="9" fontWeight="700" fill={isSelected ? '#111' : '#fff'}>
                    {String(n.year).slice(2)}
                  </text>
                  <text x={pos.x} y={pos.y + r + 11} textAnchor="middle" fontSize="8.5" fill="#d4d4d8">
                    {n.title.split(':')[0]?.slice(0, 12)}
                  </text>
                </g>
              );
            })}
          </svg>

          {selectedNode && (
            <div className="rounded-xl border border-line bg-bg-soft p-2.5 text-xs text-ink-2">
              <strong className="text-ink">{selectedNode.title}</strong> ({selectedNode.year}) · 入度 {selectedNode.inDegree} · 出度{' '}
              {selectedNode.outDegree} · 中心度 <strong className="text-teal">{selectedNode.centrality}</strong>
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
            <span className="text-sm font-bold text-ink">arXiv 个性化推荐</span>
            <button
              type="button"
              onClick={() => void fetchLiveArxiv()}
              className="rounded-full border border-line bg-bg-soft px-3 py-1 text-[11px] text-teal hover:bg-white/10"
            >
              联网检索 arXiv
            </button>
          </div>
          <div className="flex flex-col gap-1">
            <input
              aria-label="研究关键词"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="rounded-xl border border-line-field bg-bg-soft px-3 py-2 text-xs text-ink"
            />
            <span className="text-[11px] text-ink-3">{arxivStatus}</span>
          </div>
          <div className="flex max-h-[380px] flex-col gap-2.5 overflow-y-auto pr-1">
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
