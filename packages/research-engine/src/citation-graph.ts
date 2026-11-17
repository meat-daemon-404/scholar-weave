/**
 * 局域引用图谱、Swanson Future Work 桥接发现与 arXiv 个性化推荐引擎（纯函数，零 IO）
 * 融合 ScholarMatrix (citations.js / swansonLink.js / arxivWatch.js) 与 zhicheng-next 学业画像：
 * - 构建局域文献引用网络（节点、有向边、入度/出度中心性）
 * - Swanson 知识桥接（寻找未直接相连但共享核心方法/问题的交叉突破点，生成 Future Work 提案）
 * - 结合用户学业专业/课程背景与研究主题，对 arXiv 候选论文做可解释打分推荐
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

export interface CitationGraphResult {
  nodes: Array<{
    id: string;
    title: string;
    year: number;
    arxivId?: string;
    inDegree: number;
    outDegree: number;
    centrality: number;
    keywords: string[];
  }>;
  edges: Array<{ source: string; target: string; kind: 'cites' }>;
  futureWorkBridges: Array<{
    paperA: string;
    paperB: string;
    sharedTerms: string[];
    proposal: string;
  }>;
  surveyOutline: string[];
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

/** 构建局域引用图谱 + Swanson Future Work 桥接点 */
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

  const nodes = papers.map((p) => {
    const ind = inDeg.get(p.id) ?? 0;
    const outd = outDeg.get(p.id) ?? 0;
    return {
      id: p.id,
      title: p.title,
      year: p.year,
      arxivId: p.arxivId,
      inDegree: ind,
      outDegree: outd,
      centrality: Number(((ind * 1.5 + outd) / (maxDeg * 1.5)).toFixed(3)),
      keywords: p.keywords,
    };
  });

  // Swanson bridge: pairs of papers without direct citation edge that share >= 2 domain terms
  const edgePairSet = new Set(edges.flatMap((e) => [`${e.source}->${e.target}`, `${e.target}->${e.source}`]));
  const futureWorkBridges: CitationGraphResult['futureWorkBridges'] = [];

  for (let i = 0; i < papers.length; i++) {
    for (let j = i + 1; j < papers.length; j++) {
      const a = papers[i];
      const b = papers[j];
      if (!a || !b) continue;
      if (edgePairSet.has(`${a.id}->${b.id}`)) continue;
      const tokA = new Set([...a.keywords.map((k) => k.toLowerCase()), ...tokenizeForSearch(a.title)]);
      const tokB = new Set([...b.keywords.map((k) => k.toLowerCase()), ...tokenizeForSearch(b.title)]);
      const shared: string[] = [];
      for (const t of tokA) {
        if (tokB.has(t) && t.length >= 3) shared.push(t);
      }
      if (shared.length >= 1) {
        futureWorkBridges.push({
          paperA: a.title,
          paperB: b.title,
          sharedTerms: shared.slice(0, 4),
          proposal: `跨脉络融合方向：将《${a.title.slice(0, 32)}》与《${b.title.slice(0, 32)}》围绕 [${shared.slice(0, 3).join(', ')}] 建立联合验证实验，弥补二者尚未直接互引的空白。`,
        });
      }
    }
  }

  const sortedByYear = papers.slice().sort((a, b) => a.year - b.year);
  const topCentral = nodes.slice().sort((a, b) => b.centrality - a.centrality)[0];
  const surveyOutline = [
    `1. 演进脉络：从 ${sortedByYear[0]?.year ?? '早期'} 年基座工作《${sortedByYear[0]?.title ?? '基座论文'}》出发，梳理共 ${papers.length} 篇文献与 ${edges.length} 条引用链。`,
    `2. 核心枢纽节点：《${topCentral?.title ?? '核心文献'}》（中心度 ${topCentral?.centrality ?? 0}，被当前局域库引用 ${topCentral?.inDegree ?? 0} 次）。`,
    `3. 潜在 Future Work：共识别 ${futureWorkBridges.length} 组未直连但主题共现的潜在交叉突破口。`,
  ];

  return {
    nodes,
    edges,
    futureWorkBridges: futureWorkBridges.slice(0, 4),
    surveyOutline,
  };
}

/** 结合研究兴趣 + zhicheng-next 学业专业/课程上下文，对 arXiv 论文做可解释推荐排序 */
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
    const docTokens = new Set(tokenizeForSearch(`${c.title} ${c.summary} ${(c.categories ?? []).join(' ')}`));
    const matchedTopics: string[] = [];
    for (const it of interestTokens) {
      if (docTokens.has(it)) matchedTopics.push(it);
    }
    const baseScore = interestTokens.length ? matchedTopics.length / Math.min(8, interestTokens.length) : 0.2;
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
