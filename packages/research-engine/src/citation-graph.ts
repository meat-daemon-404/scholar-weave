/**
 * 局域引用图谱、PageRank 权威度排序、社区聚类、最短引用路径、Swanson Future Work 桥接与 arXiv 个性化推荐引擎（纯函数，零 IO）
 */

import { tokenizeForSearch } from './rag-verify';

export interface GraphPaperNode {
  id: string;
  title: string;
  year: number;
  arxivId?: string;
  keywords: string[];
  cites: string[];
  abstract?: string;
}

export interface CitationGraphNode {
  id: string;
  title: string;
  year: number;
  arxivId?: string;
  inDegree: number;
  outDegree: number;
  centrality: number;
  pageRank: number;
  community: number;
  communityLabel: string;
  keywords: string[];
}

export interface CitationGraphResult {
  nodes: CitationGraphNode[];
  edges: Array<{ source: string; target: string; kind: 'cites' }>;
  communities: Array<{ id: number; label: string; count: number }>;
  futureWorkBridges: Array<{
    paperA: string;
    paperB: string;
    sharedTerms: string[];
    proposal: string;
  }>;
  surveyOutline: string[];
}

export interface GroundedSurveyResult {
  markdown: string;
  citationKeys: Array<{ key: string; id: string; title: string; year: number; pageRank: number }>;
}

export interface ArxivCandidate {
  arxivId: string;
  title: string;
  authors: string[];
  published: string;
  summary: string;
  categories?: string[];
}

export interface RecommendedArxivPaper extends ArxivCandidate {
  relevanceScore: number;
  matchedTopics: string[];
  reason: string;
}

function classifyCommunity(node: GraphPaperNode): { id: number; label: string } {
  const bag = `${node.title} ${node.keywords.join(' ')} ${node.abstract ?? ''}`.toLowerCase();
  if (/optic|laser|photon|wave|physics|science|material|molecule|protein/.test(bag)) {
    return { id: 2, label: '光学与科学计算' };
  }
  if (/diffusion|vision|vit|image|video|multimodal|clip|ocr/.test(bag)) {
    return { id: 1, label: '视觉与多模态生成' };
  }
  if (/rag|retriev|agent|tool|hallucinat|verif|graph|citation|memory/.test(bag)) {
    return { id: 3, label: '检索增强与智能体' };
  }
  return { id: 0, label: '基座注意力与语言模型' };
}

/** 迭代计算有向引用图的 PageRank（d=0.85, 25 轮幂迭代） */
function computePageRank(
  ids: string[],
  edges: Array<{ source: string; target: string }>,
  damping = 0.85,
  iterations = 25,
): Map<string, number> {
  const n = Math.max(1, ids.length);
  let scores = new Map<string, number>(ids.map((id) => [id, 1 / n]));
  const outLinks = new Map<string, string[]>(ids.map((id) => [id, []]));
  const inLinks = new Map<string, string[]>(ids.map((id) => [id, []]));

  for (const e of edges) {
    outLinks.get(e.source)?.push(e.target);
    inLinks.get(e.target)?.push(e.source);
  }

  for (let iter = 0; iter < iterations; iter++) {
    const next = new Map<string, number>();
    let danglingSum = 0;
    for (const id of ids) {
      if ((outLinks.get(id)?.length ?? 0) === 0) {
        danglingSum += scores.get(id) ?? 0;
      }
    }

    for (const id of ids) {
      let incoming = 0;
      for (const src of inLinks.get(id) ?? []) {
        const outCount = outLinks.get(src)?.length ?? 1;
        incoming += (scores.get(src) ?? 0) / outCount;
      }
      const rank = (1 - damping) / n + damping * (incoming + danglingSum / n);
      next.set(id, rank);
    }
    scores = next;
  }

  return scores;
}

/** 构建局域引用图谱 + PageRank + 社区聚类 + Swanson Future Work 桥接点 */
export function buildCitationGraph(papers: GraphPaperNode[]): CitationGraphResult {
  const idSet = new Set(papers.map((p) => p.id));
  const inDeg = new Map<string, number>();
  const outDeg = new Map<string, number>();
  const edges: CitationGraphResult['edges'] = [];

  for (const p of papers) {
    inDeg.set(p.id, 0);
    outDeg.set(p.id, 0);
  }

  for (const p of papers) {
    for (const target of p.cites) {
      if (!idSet.has(target) || target === p.id) continue;
      edges.push({ source: p.id, target, kind: 'cites' });
      outDeg.set(p.id, (outDeg.get(p.id) ?? 0) + 1);
      inDeg.set(target, (inDeg.get(target) ?? 0) + 1);
    }
  }

  const maxDeg = Math.max(
    1,
    ...papers.map((p) => (inDeg.get(p.id) ?? 0) + (outDeg.get(p.id) ?? 0)),
  );
  const prScores = computePageRank(
    papers.map((p) => p.id),
    edges,
  );

  const communityCounts = new Map<number, { label: string; count: number }>();

  const nodes: CitationGraphNode[] = papers.map((p) => {
    const ind = inDeg.get(p.id) ?? 0;
    const outd = outDeg.get(p.id) ?? 0;
    const comm = classifyCommunity(p);
    const prev = communityCounts.get(comm.id);
    communityCounts.set(comm.id, { label: comm.label, count: (prev?.count ?? 0) + 1 });

    return {
      id: p.id,
      title: p.title,
      year: p.year,
      arxivId: p.arxivId,
      inDegree: ind,
      outDegree: outd,
      centrality: Number(((ind * 1.5 + outd) / (maxDeg * 1.5)).toFixed(3)),
      pageRank: Number((prScores.get(p.id) ?? 0).toFixed(4)),
      community: comm.id,
      communityLabel: comm.label,
      keywords: p.keywords,
    };
  });

  const communities = Array.from(communityCounts.entries())
    .map(([id, info]) => ({ id, label: info.label, count: info.count }))
    .sort((a, b) => b.count - a.count);

  const edgePairSet = new Set(
    edges.flatMap((e) => [`${e.source}->${e.target}`, `${e.target}->${e.source}`]),
  );
  const paperTokenSets = papers.map(
    (p) => new Set([...p.keywords.map((k) => k.toLowerCase()), ...tokenizeForSearch(p.title)]),
  );
  const rankedBridges: Array<{
    score: number;
    bridge: CitationGraphResult['futureWorkBridges'][number];
  }> = [];

  for (let i = 0; i < papers.length; i++) {
    const a = papers[i];
    const tokA = paperTokenSets[i];
    if (!a || !tokA) continue;
    const prA = prScores.get(a.id) ?? 0;

    for (let j = i + 1; j < papers.length; j++) {
      const b = papers[j];
      const tokB = paperTokenSets[j];
      if (!b || !tokB) continue;
      if (edgePairSet.has(`${a.id}->${b.id}`)) continue;
      const shared: string[] = [];
      for (const t of tokA) {
        if (tokB.has(t) && t.length >= 3) shared.push(t);
      }
      if (shared.length >= 1) {
        const prB = prScores.get(b.id) ?? 0;
        rankedBridges.push({
          score: shared.length * 2 + (prA + prB) * 10,
          bridge: {
            paperA: a.title,
            paperB: b.title,
            sharedTerms: shared.slice(0, 4),
            proposal: `跨脉络融合方向：将《${a.title.slice(0, 32)}》与《${b.title.slice(0, 32)}》围绕 [${shared.slice(0, 3).join(', ')}] 建立联合验证实验，弥补二者尚未直接互引的空白。`,
          },
        });
      }
    }
  }

  rankedBridges.sort((x, y) => y.score - x.score);
  const futureWorkBridges = rankedBridges.map((item) => item.bridge);

  const sortedByYear = papers.slice().sort((a, b) => a.year - b.year);
  const topPR = nodes.slice().sort((a, b) => b.pageRank - a.pageRank)[0];
  const surveyOutline = [
    `1. 演进脉络：从 ${sortedByYear[0]?.year ?? '早期'} 年基座工作《${sortedByYear[0]?.title ?? '基座论文'}》出发，梳理共 ${papers.length} 篇文献、${edges.length} 条引用链与 ${communities.length} 个主题社区。`,
    `2. PageRank 枢纽节点：《${topPR?.title ?? '核心文献'}》（PageRank ${topPR?.pageRank ?? 0}，被当前局域库引用 ${topPR?.inDegree ?? 0} 次）。`,
    `3. 潜在 Future Work：共识别 ${futureWorkBridges.length} 组未直连但主题共现的潜在交叉突破口。`,
  ];

  return {
    nodes,
    edges,
    communities,
    futureWorkBridges: futureWorkBridges.slice(0, 5),
    surveyOutline,
  };
}

/** BFS 寻找图谱中两篇文献之间的最短引用关联路径 */
export function findShortestCitationPath(
  graph: CitationGraphResult,
  fromId: string,
  toId: string,
): string[] | null {
  if (fromId === toId) return [fromId];
  const adj = new Map<string, string[]>();
  for (const n of graph.nodes) adj.set(n.id, []);
  for (const e of graph.edges) {
    adj.get(e.source)?.push(e.target);
    adj.get(e.target)?.push(e.source);
  }

  const visited = new Set<string>([fromId]);
  const queue: string[][] = [[fromId]];

  while (queue.length > 0) {
    const path = queue.shift();
    if (!path) break;
    const curr = path[path.length - 1];
    if (!curr) continue;
    for (const next of adj.get(curr) ?? []) {
      if (next === toId) return [...path, next];
      if (!visited.has(next)) {
        visited.add(next);
        queue.push([...path, next]);
      }
    }
  }
  return null;
}

/** 基于 PageRank 排序、社区聚类与 Swanson 桥接一键生成带 [n] 引用的规范综述 */
export function generateGroundedSurvey(graph: CitationGraphResult): GroundedSurveyResult {
  const ranked = graph.nodes.slice().sort((a, b) => b.pageRank - a.pageRank);
  const citationKeys = ranked.slice(0, 8).map((n, idx) => ({
    key: `[${idx + 1}]`,
    id: n.id,
    title: n.title,
    year: n.year,
    pageRank: n.pageRank,
  }));
  const keyById = new Map(citationKeys.map((c) => [c.id, c.key]));

  const communityLines = graph.communities.map((comm) => {
    const members = ranked.filter((n) => n.community === comm.id).slice(0, 3);
    const refs = members
      .map((m) => `《${m.title}》(${m.year})${keyById.get(m.id) ?? ''}`)
      .join('、');
    return `- **${comm.label}**（${comm.count} 篇）：代表工作包括 ${refs}。`;
  });

  const fwLines = graph.futureWorkBridges
    .slice(0, 3)
    .map((fw, idx) => `${idx + 1}. ${fw.proposal}`);

  const refLines = citationKeys.map(
    (c) => `${c.key} ${c.title} (${c.year}) — PageRank=${c.pageRank}`,
  );

  const markdown = [
    '# 局域引用网络综述与 Future Work 提案',
    '',
    '## 1. 研究脉络与核心枢纽',
    ...graph.surveyOutline.map((line) => `- ${line}`),
    '',
    '## 2. 主题社区演进分布',
    ...communityLines,
    '',
    '## 3. Swanson 跨脉络 Future Work 建议',
    ...(fwLines.length ? fwLines : ['- 当前文献高度连通，建议引入跨领域 arXiv 新文献拓展桥接点。']),
    '',
    '## 参考文献 (PageRank 排序)',
    ...refLines,
  ].join('\n');

  return { markdown, citationKeys };
}

/** 结合研究兴趣 + 学业专业/课程上下文，对 arXiv 论文做可解释推荐排序 */
export function scoreArxivRecommendations(
  candidates: ArxivCandidate[],
  userContext: {
    query: string;
    major?: string;
    courseTopics?: string[];
    libraryKeywords?: string[];
  },
): RecommendedArxivPaper[] {
  const interestTokens = Array.from(
    new Set([
      ...tokenizeForSearch(userContext.query),
      ...tokenizeForSearch(userContext.major ?? ''),
      ...(userContext.courseTopics ?? []).flatMap((t) => tokenizeForSearch(t)),
      ...(userContext.libraryKeywords ?? []).flatMap((t) => tokenizeForSearch(t)),
    ]),
  );

  const scored = candidates.map((c) => {
    const docTokens = new Set(
      tokenizeForSearch(`${c.title} ${c.summary} ${(c.categories ?? []).join(' ')}`),
    );
    const matchedTopics: string[] = [];
    for (const it of interestTokens) {
      if (docTokens.has(it)) matchedTopics.push(it);
    }
    const baseScore = interestTokens.length
      ? matchedTopics.length / Math.min(8, interestTokens.length)
      : 0.2;
    const recencyBonus = c.published >= '2024' ? 0.15 : c.published >= '2020' ? 0.08 : 0;
    const relevanceScore = Number(Math.min(0.99, baseScore * 0.85 + recencyBonus).toFixed(3));
    const reason = matchedTopics.length
      ? `命中研究与课程关键词 [${matchedTopics.slice(0, 4).join(', ')}]，发表于 ${c.published.slice(0, 10)}`
      : `领域相关候选论文（发表于 ${c.published.slice(0, 10)}）`;

    return {
      ...c,
      relevanceScore,
      matchedTopics: matchedTopics.slice(0, 6),
      reason,
    };
  });

  scored.sort((a, b) => b.relevanceScore - a.relevanceScore);
  return scored;
}
