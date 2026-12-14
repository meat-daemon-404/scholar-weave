import type { RagSearchHit } from '@scholarweave/research-engine';

type Search = (q: string, k: number, id?: string) => RagSearchHit[];
const followUps = [
  {
    ask: /硬件|显卡|训练设备|TPU|GPU/i,
    query: 'hardware training GPU GPUs TPU TPUs',
    matches: /\b(?:GPUs?|TPUs?)\b|显卡|加速卡/i,
  },
  {
    ask: /多久|训练时间|耗时|时长/i,
    query: 'training took days hours duration',
    matches: /\d\s*(?:days?|hours?|天|小时)/i,
  },
  {
    ask: /局限|不足|未来工作|limitations/i,
    query: 'limitations future work directions',
    matches: /limitations?|future work|局限|不足|展望/i,
  },
  {
    ask: /样本量|样本数|受试者|sample size/i,
    query: 'sample size participants patients subjects',
    matches: /sample size|participants|subjects|patients|样本量|受试者/i,
  },
  {
    ask: /准确率|F1|召回率|精确率|accuracy|recall|precision/i,
    query: 'accuracy F1 recall precision',
    matches: /accuracy|F1|recall|precision|准确率|召回率|精确率/i,
  },
  {
    ask: /英译法|英法|english-to-french/i,
    query: 'English French BLEU EN-FR',
    matches: /English[-\s](?:to[-\s])?French|EN-FR|英译法/i,
  },
];

/** A second, local pass only where the initial evidence is missing.
 * Restrict re-queries to the same library selection. Counts describe retrieval,
 * never whether the passages support the user's claim. */
export function searchWithCoverage(query: string, ids: string[], search: Search) {
  if (!ids.length) return { hits: [], trace: '' };
  const initial = search(query, 16);
  const compare =
    ids.length > 1 && /比较|不同论文|各篇|对比|差异|分别|跨文献|compare|contrast/i.test(query);
  const intent = followUps.find((rule) => rule.ask.test(query));
  const index = new Map(initial.map((h) => [h.chunk.id, h]));
  const front: RagSearchHit[] = [];
  const trace: string[] = [];
  if (intent && !initial.slice(0, 5).some((h) => intent.matches.test(h.chunk.text))) {
    const extra = search(intent.query, 10).filter((h) => intent.matches.test(h.chunk.text));
    if (extra[0]) front.push(extra[0]);
    for (const h of extra) if (!index.has(h.chunk.id)) index.set(h.chunk.id, h);
    trace.push('改用「' + intent.query + '」补查，找到 ' + extra.length + ' 条包含目标词的片段');
  }
  if (compare) {
    const covered = new Set([...front, ...initial.slice(0, 5)].map((h) => h.chunk.paperId));
    for (const id of ids.slice(0, 12)) {
      if (covered.has(id)) continue;
      const hit = initial.find((h) => h.chunk.paperId === id) ?? search(query, 1, id)[0];
      if (hit && hit.chunk.paperId === id) {
        index.set(hit.chunk.id, hit);
        covered.add(id);
      }
    }
    const best = new Map<string, RagSearchHit>();
    for (const hit of [...front, ...index.values()])
      if (!best.has(hit.chunk.paperId)) best.set(hit.chunk.paperId, hit);
    front.push(...best.values());
    const n = Math.min(5, best.size);
    trace.push(
      '首批证据覆盖 ' +
        n +
        ' / ' +
        ids.length +
        ' 篇。' +
        (n < ids.length ? '其余文献未进入首批，请缩小选择后复查。' : '请逐篇核对原文。'),
    );
  }
  const hits = Array.from(
    new Map([...front, ...index.values()].map((h) => [h.chunk.id, h])).values(),
  ).slice(0, 16);
  return { hits, trace: trace.join('。') };
}
