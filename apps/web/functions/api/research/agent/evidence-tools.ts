import {
  expandResearchQuery,
  verifyClaimAgainstSources,
  type RagSearchHit,
} from '@scholarweave/research-engine';

interface FragmentInput {
  arxivId?: string;
  paperId: string;
  page: number;
  text: string;
  section: string;
  original: boolean;
}

const descriptionByName = {
  search_selected_papers:
    '在用户已选论文的候选片段内重新检索，可传 paperId 限定论文。返回 E 编号，不代表全库检索。',
  read_source_page:
    '用 paperId 和 page 读取本轮已授权上传的原页文本片段。返回页内片段，可能不完整。',
  compare_papers:
    '针对同一问题，从每篇有相关证据的论文分别返回最匹配片段，用于核对数值、版本及单位。',
};

export const evidenceToolSchema = Object.entries(descriptionByName).map(([name, description]) => ({
  type: 'function',
  function: {
    name,
    description,
    parameters: {
      type: 'object',
      properties: {
        paperId: { type: 'string' },
        query: { type: 'string' },
        page: { type: 'integer', minimum: 1 },
      },
      required: name === 'read_source_page' ? ['paperId', 'page'] : ['query'],
    },
  },
}));

export function prepareEvidence(raw: unknown) {
  const fragments: FragmentInput[] = [];
  if (!Array.isArray(raw)) return fragments;
  for (const item of raw.slice(0, 32)) {
    if (
      !item ||
      typeof item.paperId !== 'string' ||
      !Number.isInteger(item.page) ||
      item.page < 1 ||
      typeof item.text !== 'string'
    )
      continue;
    fragments.push({
      arxivId: typeof item.arxivId === 'string' ? item.arxivId.slice(0, 32) : undefined,
      paperId: item.paperId.slice(0, 180),
      page: item.page,
      section: String(item.section ?? '').slice(0, 120),
      text: item.text.slice(0, 1150),
      original: item.original === true,
    });
  }
  return fragments;
}

export function runEvidenceTool(
  name: string,
  args: Record<string, unknown>,
  fragments: FragmentInput[],
  maxKnownRef?: number,
) {
  if (name === 'check_citation_claim') {
    const claim = String(args.claim ?? '').slice(0, 2200);
    const hits: RagSearchHit[] = fragments.map((f, i) => ({
      score: 0,
      matchedTerms: [],
      chunk: {
        id: 'E' + (i + 1),
        arxivId: f.arxivId,
        paperId: f.paperId,
        pageStart: f.original ? f.page : 0,
        pageEnd: f.page,
        chapter: '',
        section: f.section,
        text: f.text,
        hasMath: false,
        chunkIndex: i,
      },
    }));
    const audit = verifyClaimAgainstSources(claim, hits, { maxKnownRef });
    return {
      observation: JSON.stringify({
        verified: audit.verdict === 'grounded',
        matchedNumbers: audit.verifiedNumbers,
        unverifiedNumbers: audit.unverifiedNumbers,
        unverifiedCitations: audit.unverifiedCitations,
        note: '仅比对授权的片段。引用和数值匹配不等于语义成立。',
      }),
      ids: [],
    };
  }
  if (!Object.hasOwn(descriptionByName, name))
    return { observation: 'Unknown tool: ' + name, ids: [] };
  const terms = expandResearchQuery(String(args.query ?? '').slice(0, 300));
  const seen = new Set<string>();
  const rows = fragments
    .map((f, i) => {
      const lower = (f.section + ' ' + f.text)
        .replace(/([a-z])-\s*\n(?=[a-z])/gi, '$1')
        .toLowerCase();
      return { ...f, id: i + 1, score: terms.filter((t) => lower.includes(t)).length };
    })
    .filter((r) =>
      name === 'read_source_page'
        ? r.original && r.paperId === args.paperId && r.page === Number(args.page)
        : r.score > 0 && (name === 'compare_papers' || !args.paperId || r.paperId === args.paperId),
    )
    .sort((a, b) => b.score - a.score)
    .filter((row) => {
      if (name !== 'compare_papers') return true;
      if (seen.has(row.paperId)) return false;
      seen.add(row.paperId);
      return true;
    })
    .slice(0, 5);
  return {
    ids: rows.map((r) => r.id),
    observation: JSON.stringify({
      scope: '已选文献在本轮提供的候选片段，不代表完整文库或整页',
      results: rows.map(({ id, paperId, page, original, section, text }) => ({
        evidence: 'E' + id,
        paperId,
        page: original ? page : null,
        section,
        text,
      })),
    }),
  };
}

// An explicit request to search each selected paper needs no remote planning
// when the authorized fragments already cover the concepts. Preserve the full
// planner if a paper, shared subject or requested qualifier is missing.
export function planPaperLookups(goal: string, papers: unknown, fragments: FragmentInput[]) {
  if (
    !Array.isArray(papers) ||
    papers.length < 2 ||
    papers.length > 5 ||
    new Set(papers).size !== papers.length ||
    !papers.every((id) => typeof id === 'string' && id.trim()) ||
    goal.length > 300 ||
    /联网|外部|arxiv|读取|原页|核对引用|校验|web search|online|read_source_page|check_citation_claim/i.test(
      goal,
    )
  )
    return;
  const concepts: [RegExp, RegExp][] = [
    [/编码器|\bencoder\b/i, /编码器|\bencoders?\b/i],
    [/解码器|\bdecoder\b/i, /解码器|\bdecoders?\b/i],
    [/双向|\bbidirectional\b/i, /双向|\bbidirectional\b/i],
    [/单向|\bunidirectional\b/i, /单向|\bunidirectional\b/i],
    [/自注意力|self.attention/i, /自注意力|self.attention/i],
    [/多头|multi.head/i, /多头|multi.head/i],
    [/位置编码|positional encoding/i, /位置编码|positional encoding/i],
  ];
  const topics = concepts.filter(([ask]) => ask.test(goal)).map(([, match]) => match);
  if (!topics.length) return;
  const searches = papers.map((paperId: string) => {
    const result = runEvidenceTool('search_selected_papers', { query: goal, paperId }, fragments);
    const ranked = result.ids
      .map((id) => {
        const text = fragments[id - 1]!.text.replace(/([a-z])-\s*\n(?=[a-z])/gi, '$1');
        return { id, matches: topics.filter((topic) => topic.test(text)) };
      })
      .filter((row) => row.matches.length)
      .sort((a, b) => b.matches.length - a.matches.length)
      .slice(0, 3);
    return {
      paperId,
      ids: ranked.map((row) => row.id),
      matches: new Set(ranked.flatMap((row) => row.matches)),
    };
  });
  if (
    !topics.some((t) => searches.every((s) => s.matches.has(t))) ||
    !topics.every((t) => searches.some((s) => s.matches.has(t)))
  )
    return;
  return searches;
}
