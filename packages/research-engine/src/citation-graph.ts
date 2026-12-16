/**
 * 局域引用图谱、PageRank 权威度排序、社区聚类、最短引用路径、Swanson Future Work 桥接与 arXiv 个性化推荐引擎（纯函数，零 IO）
 */

import { tokenizeForSearch } from './rag-verify';
import {
  collectGroundedDirections,
  collectContextNotes,
  matchCitationEvidence,
  type BibliographyEntry,
  type CitationEvidence,
  type CitationReview,
  type PaperStatement,
} from './citation-evidence';

export { citationArxivKey, inferCitationYear, normalizeArxivId } from './citation-evidence';
export { getGraphPaperMetadata } from './citation-metadata';
export type { CitationReview } from './citation-evidence';

export interface GraphPaperNode {
  id: string;
  title: string;
  year: number;
  arxivId?: string;
  doi?: string;
  bibliographicTitle?: string;
  authors?: string[];
  aliases?: string[];
  shortTitle?: string;
  keywords: string[];
  cites: string[];
  abstract?: string;
  text?: string;
}

export interface CitationGraphNode {
  id: string;
  title: string;
  year: number;
  arxivId?: string;
  authors?: string[];
  aliases?: string[];
  shortTitle?: string;
  bibliographicTitle?: string;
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
  edges: Array<{ source: string; target: string; kind: 'cites'; evidence?: CitationEvidence }>;
  communities: Array<{ id: number; label: string; count: number }>;
  pending: CitationReview[];
  unmatched: Map<string, BibliographyEntry[]>;
  contextNotes?: ReturnType<typeof collectContextNotes>;
  futureWorkBridges: Array<{
    paperA: string;
    paperB: string;
    sharedTerms: string[];
    proposal: string;
    evidence?: PaperStatement & { paperId: string };
    sources?: Array<PaperStatement & { paperId: string }>;
  }>;
  followUpEvidence: Array<{
    overlap: string[];
    termCount: number;
    direction: PaperStatement & { paperId: string };
    finding: PaperStatement & { paperId: string };
    sources: Array<PaperStatement & { paperId: string }>;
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
  repositoryUrl?: string;
}

export interface ArxivFeedback {
  arxivId: string;
  topics: string[];
  vote: -1 | 1;
}

export function findRepositoryUrl(text: string): string | undefined {
  return text
    .match(
      /https?:\/\/(?:github\.com|gitlab\.com|codeberg\.org|bitbucket\.org)\/[a-z0-9_-]+\/[a-z0-9_.-]+(?=$|[\s/\]})>,;.!?])/i,
    )?.[0]
    .replace(/[.,;]+$/, '');
}

export function layoutCitationNodes(nodes: CitationGraphNode[]) {
  const rows = 4;
  const cellWidth = 138;
  const height = 356;
  const width = Math.max(700, Math.ceil(nodes.length / rows) * cellWidth);
  const sorted = nodes
    .slice()
    .sort(
      (a, b) =>
        (a.year || 9999) - (b.year || 9999) ||
        a.title.localeCompare(b.title, undefined, { numeric: true }),
    );
  const positions = new Map(
    sorted.map((node, index) => [
      node.id,
      {
        x: cellWidth * (Math.floor(index / rows) + 0.5),
        y: 47 + (index % rows) * 85,
      },
    ]),
  );
  return { positions, width, height };
}

function classifyCommunity(node: GraphPaperNode): { id: number; label: string } {
  // Prioritize title terms. Author affiliations such as Computer Science
  // and substrings such as "rag" in "average" are not subject signals.
  for (const bag of [
    node.bibliographicTitle || node.title,
    node.keywords.join(' '),
    node.abstract ?? '',
  ]) {
    if (
      /\b(?:optics?|optical|lasers?|photons?|photonic|physics|molecules?|proteins?)\b|光学|光子|激光|物理/i.test(
        bag,
      )
    )
      return { id: 2, label: '光学与科学计算' };
    if (
      /\b(?:diffusion|vision|visual|vit|images?|video|multimodal|clip|ocr)\b|视觉|图像|多模态/i.test(
        bag,
      )
    )
      return { id: 1, label: '视觉与多模态生成' };
    if (
      /\b(?:rag|retrieval|retrieving|agents?|tools?|hallucinations?|graphs?|citations?)\b|检索|智能体|知识图谱/i.test(
        bag,
      )
    )
      return { id: 3, label: '检索增强与智能体' };
    if (
      /\b(?:language (?:models?|modeling|representations?|understanding|generation)|llms?|nlp|attention|transformers?|\w*bert\w*|gpt|machine translation|word representations?|sequence[- ]to[- ]sequence|text encoders?)\b|语言模型|注意力|机器翻译/i.test(
        bag,
      )
    )
      return { id: 0, label: '注意力与语言模型' };
  }
  return { id: 4, label: '其他主题' };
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
export function buildCitationGraph(
  papers: GraphPaperNode[],
  confirmed: CitationReview[] = [],
): CitationGraphResult {
  const idSet = new Set(papers.map((p) => p.id));
  const inDeg = new Map<string, number>();
  const outDeg = new Map<string, number>();
  const edges: CitationGraphResult['edges'] = [];
  const { citations, bodyById, pending, unmatched } = matchCitationEvidence(papers, confirmed);

  for (const p of papers) {
    inDeg.set(p.id, 0);
    outDeg.set(p.id, 0);
  }

  for (const p of papers) {
    const matches = citations.get(p.id);
    const targets = p.text === undefined ? p.cites : [...(matches?.keys() ?? [])];
    for (const target of new Set(targets)) {
      if (!idSet.has(target) || target === p.id) continue;
      const evidence = matches?.get(target);
      edges.push({ source: p.id, target, kind: 'cites', ...(evidence ? { evidence } : {}) });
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
      bibliographicTitle: p.bibliographicTitle,
      shortTitle: p.shortTitle,
      aliases: p.aliases,
      authors: p.authors,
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

  // The bundled demo has a predeclared graph. Uploaded and imported papers always use source statements.
  const demoGraph = papers.length > 0 && papers.every((paper) => paper.text === undefined);
  for (let i = 0; demoGraph && i < papers.length; i++) {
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
            proposal: `示例主题联想：《${a.title.slice(0, 32)}》与《${b.title.slice(0, 32)}》共有关键词 ${shared.slice(0, 3).join(', ')}。`,
          },
        });
      }
    }
  }

  rankedBridges.sort((x, y) => y.score - x.score);
  const directions = collectGroundedDirections(papers, bodyById);
  const futureWorkBridges = demoGraph
    ? rankedBridges.map((item) => item.bridge)
    : directions
        .filter((item) => !item.later)
        .map(({ paper, page, snippet, terms, sources }) => ({
          paperA: paper.title,
          paperB: '',
          sharedTerms: terms,
          proposal: `《${paper.title}》第 ${page} 页提出的候选方向：“${snippet}”`,
          evidence: { paperId: paper.id, page, snippet },
          sources,
        }));
  const followUpEvidence = directions.flatMap(
    ({ paper, page, snippet, later, sources, overlap, termCount }) =>
      later
        ? [
            {
              overlap,
              termCount,
              direction: { paperId: paper.id, page, snippet },
              finding: { paperId: later.paper.id, page: later.page, snippet: later.snippet },
              sources,
            },
          ]
        : [],
  );

  const sortedByYear = papers.filter((paper) => paper.year > 0).sort((a, b) => a.year - b.year);
  const topPR = nodes.slice().sort((a, b) => b.pageRank - a.pageRank)[0];
  const surveyOutline = [`工作区包含 ${papers.length} 篇文献、${edges.length} 条引用。`];
  const earliest = sortedByYear[0];
  if (earliest)
    surveyOutline.push(`已有年份的最早文献是 ${earliest.year} 年的《${earliest.title}》。`);
  if (topPR && edges.length)
    surveyOutline.push(`工作区 PageRank 最高的是《${topPR.title}》（${topPR.inDegree} 条入边）。`);
  if (!demoGraph)
    surveyOutline.push(
      `提取 ${futureWorkBridges.length} 条候选方向，另有 ${followUpEvidence.length} 条方向找到较晚文献的相似结果。范围限于已导入文本及已知年份。`,
    );

  return {
    nodes,
    edges,
    pending,
    unmatched,
    communities,
    futureWorkBridges: demoGraph ? futureWorkBridges.slice(0, 5) : futureWorkBridges,
    contextNotes: demoGraph ? [] : collectContextNotes(bodyById),
    followUpEvidence,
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
    '## 3. 作者提出的候选方向',
    ...(fwLines.length ? fwLines : ['- 当前文献没有识别出可展示的候选方向。']),
    '- 仅比对已导入且有年份的文本。方向是否已解决仍需查证。',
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
    feedback?: ArxivFeedback[];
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
      ? Math.min(1, matchedTopics.length / Math.min(8, interestTokens.length))
      : 0.2;
    const recencyBonus = c.published >= '2024' ? 0.15 : c.published >= '2020' ? 0.08 : 0;
    const affinity = (userContext.feedback ?? []).reduce((score, item) => {
      if (item.arxivId === c.arxivId) return score + item.vote * 0.35;
      const overlap = item.topics.filter((term) => docTokens.has(term)).length;
      return score + (overlap >= 2 ? item.vote * Math.min(0.12, overlap * 0.04) : 0);
    }, 0);
    const relevanceScore = Number(
      Math.max(0, Math.min(1, baseScore * 0.65 + recencyBonus + affinity)).toFixed(3),
    );
    const reason = matchedTopics.length
      ? `关键词 ${matchedTopics.slice(0, 4).join('、')} · ${c.published.slice(0, 4)}`
      : `未命中工作区关键词 · ${c.published.slice(0, 4)}`;

    return {
      ...c,
      relevanceScore,
      matchedTopics: matchedTopics.slice(0, 6),
      reason: affinity ? `${reason} · 已按反馈${affinity > 0 ? '上调' : '下调'}` : reason,
      repositoryUrl: findRepositoryUrl(c.summary),
    };
  });

  scored.sort((a, b) => b.relevanceScore - a.relevanceScore);
  return scored;
}
