// Parse only the first server-formatted catalogue row, never generated prose.
export function catalogueHit(observation: string, goal: string) {
  const row = /^1\. \[arXiv:(\d{4}\.\d{4,5}(?:v\d+)?)\] \(\d{4}\) ([^\r\n]+?) — /.exec(observation);
  if (!row) return;
  const [, id, title] = row;
  const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
  const named = normalize(goal);
  const quoted = Array.from(goal.matchAll(/[“"《]([^”"》]+)[”"》]/g), (m) => normalize(m[1]!));
  const exact =
    !!title?.trim() &&
    (quoted.length
      ? quoted.length === 1 && quoted[0] === normalize(title)
      : named.includes(normalize(title)));
  return { id: id!, title: title!, exact };
}

// Only project metadata returned by the tool. It never supports local facts.
export function catalogueAnswer(
  goal: string,
  steps: readonly { tool?: string; phase: string; passed?: boolean; detail: string }[],
) {
  if (
    !/arxiv/i.test(goal) ||
    !/编号|题录|id\b|identifier/i.test(goal) ||
    !/检索|搜索|查找|查询|search/i.test(goal)
  )
    return;
  const records = steps.flatMap((s) => {
    if (s.tool !== 'search_arxiv_live' || s.phase !== 'observation' || !s.passed) return [];
    const hit = catalogueHit(s.detail, goal);
    return hit?.exact ? [hit] : [];
  });
  const unique = new Set(records.map((h) => h.id));
  const hit = records[0];
  if (!hit || unique.size !== 1) return;
  const remaining = goal.toLowerCase().replace(hit.title.toLowerCase(), '');
  if (
    /正文|摘要|作者|年份|页码|比较|对比|分析|另外|同时|方法|实验|结论|结果|参数|数据|训练|分数|引用|BLEU|accuracy|abstract|compare|author|year|score/i.test(
      remaining,
    )
  )
    return;
  return hit.title + '\narXiv:' + hit.id;
}
