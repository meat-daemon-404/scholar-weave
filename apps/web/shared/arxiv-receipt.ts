// Parse only the first server-formatted catalogue row, never generated prose.
export function catalogueHit(observation: string, goal: string) {
  const row = /^1\. \[arXiv:(\d{4}\.\d{4,5}(?:v\d+)?)\] \(\d{4}\) ([^\r\n]+?) — /.exec(observation);
  if (!row) return;
  const [, id, title] = row;
  const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
  const named = normalize(goal);
  const exact = !!title?.trim() && named.includes(normalize(title));
  return { id: id!, title: title!, exact };
}
