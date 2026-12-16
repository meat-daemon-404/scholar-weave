import type { RagSearchHit } from '@scholarweave/research-engine';

type Search = (q: string, k: number, id?: string) => RagSearchHit[];

const objective = {
  ask: /训练目标|训练任务|优化目标|目标函数|training (?:tasks?|objectives?)|loss function/i,
  query:
    'objective objectives loss likelihood pre-training training prediction masked next-token autoregressive auto-regressive transduction 训练目标 预测 损失函数',
  matches:
    /(?:objective|loss function|training loss|likelihood|auto-?regressive|next[- ]token|sequence transduction|masked (?:language|lm)|sentence prediction|训练目标|预测|损失函数)/i,
};

// Prefer definitions over ablations and tables which merely mention a task.
// Rank the literal passage, never add an inferred answer to the evidence.
function objectiveScore(text: string) {
  return (
    Number(
      /training loss|training objective|objective is|loss function|训练目标|损失函数/i.test(text),
    ) +
    Number(/auto-?regressive|next[- ]token|masked (?:language model|lm)|自回归|掩码/i.test(text)) +
    Number(/sequence transduction|sentence prediction|likelihood|序列转换|预测/i.test(text)) -
    3 * Number(/ablation|without the|prior work|消融|移除/i.test(text))
  );
}

export function objectiveAnchor(query: string, text: string) {
  if (!objective.ask.test(query)) return;
  return text
    .split(/\n+|(?<=[.!?])\s+/)
    .find((line) =>
      /training (?:loss|objective)|auto-?regressive|next[- ]token|masked (?:language|lm)|sentence prediction|训练目标|损失函数/i.test(
        line,
      ),
    )
    ?.trim();
}

export function isPaperComparison(query: string, ids: string[]) {
  return (
    ids.length > 1 &&
    /比较|有何不同|不同论文|各篇|逐篇|对比|差异|跨文献|compare|contrast/i.test(query)
  );
}

// Return a complete sentence when it fits, otherwise keep the original
// matched line. Navigation always uses the literal single-line anchor.
export function sentenceAround(text: string, snippet: string) {
  const at = text.indexOf(snippet);
  if (!snippet || at < 0) return snippet;
  const start = Array.from(text.slice(0, at).matchAll(/[。！？]|[.?!](?=\s)/g)).at(-1)?.index;
  const end = at + snippet.length;
  const tail = text.slice(end);
  const after = tail.search(/[。！？]|[.?!](?=\s|$)/);
  const continuation = /[。！？.!?]$/.test(snippet)
    ? ''
    : after < 0
      ? tail
      : tail.slice(0, after + 1);
  const quote = (text.slice(start === undefined ? 0 : start + 1, end) + continuation).trim();
  return quote.length <= 240 ? quote : snippet;
}

const modelIdentity = {
  ask: /模型(?:名(?:称)?|叫|是什么|分别是)|什么模型|哪些模型|model names?|which models?/i,
  query: 'abstract model models propose introduce present architecture called 摘要 模型 提出 命名',
  matches: /\b(?:models?|architecture|we (?:propose|present|introduce))\b|模型|架构|本文提出/i,
};
function identityRank(hit: RagSearchHit) {
  const { text, section, pageStart } = hit.chunk;
  return (
    (pageStart === 1 ? 4 : 0) +
    (/abstract|摘要/i.test(section) ? 4 : 0) +
    (/\bwe (?:propose|present|introduce)|\b(?:called|dubbed|named)\b|本文提出|称为/i.test(text)
      ? 3
      : 0) -
    (/references|参考文献|related work|相关工作/i.test(section) ? 8 : 0)
  );
}
const followUps = [
  { ...modelIdentity, label: '模型名称' },
  { ...objective, label: '训练目标' },
  {
    label: '训练设备',
    ask: /硬件|显卡|训练设备|TPU|GPU/i,
    query: 'hardware training GPU GPUs TPU TPUs',
    matches: /\b(?:GPUs?|TPUs?)\b|显卡|加速卡/i,
  },
  {
    label: '训练耗时',
    ask: /多久|训练时间|耗时|时长/i,
    query: 'training took days hours duration',
    matches: /\d\s*(?:days?|hours?|天|小时)/i,
  },
  {
    label: '局限',
    ask: /局限|不足|未来工作|limitations/i,
    query: 'limitations future work directions',
    matches: /limitations?|future work|局限|不足|展望/i,
  },
  {
    label: '样本量',
    ask: /样本量|样本数|受试者|sample size/i,
    query: 'sample size participants patients subjects',
    matches: /sample size|participants|subjects|patients|样本量|受试者/i,
  },
  {
    label: '准确率',
    ask: /准确率|accuracy/i,
    query: 'accuracy 准确率',
    matches: /accuracy|准确率/i,
  },
  { label: '召回率', ask: /召回率|recall/i, query: 'recall 召回率', matches: /recall|召回率/i },
  {
    label: '精确率',
    ask: /精确率|precision/i,
    query: 'precision 精确率',
    matches: /precision|精确率/i,
  },
  { label: 'F1', ask: /F1(?!\d)/i, query: 'F1 F1-score', matches: /F1(?!\d)/i },
  {
    label: '延迟',
    ask: /延迟|latency/i,
    query: 'inference latency 延迟',
    matches: /latency|延迟/i,
  },
  {
    label: '英译法',
    ask: /英译法|英法|english-to-french/i,
    query: 'English French BLEU EN-FR',
    matches: /English[-\s](?:to[-\s])?French|EN-FR|英译法/i,
  },
];

// A goal is a retrieval target, not a verified claim. Check the text the
// model actually receives, not a match elsewhere in a long chunk.
function planEvidence(
  initial: RagSearchHit[],
  ids: string[],
  goals: typeof followUps,
  search: Search,
  compare: boolean,
) {
  const pool = new Map<string, RagSearchHit>();
  const take = (hit: RagSearchHit, id?: string) => {
    if (!ids.includes(hit.chunk.paperId) || (id && id !== hit.chunk.paperId)) return;
    pool.set(JSON.stringify([hit.chunk.paperId, hit.chunk.id]), hit);
  };
  for (const hit of initial) take(hit);
  const tasks = goals.slice(0, 5);
  const targets = compare ? ids.slice(0, 12) : [undefined];
  const covers = (hit: RagSearchHit, goal: (typeof tasks)[number], id?: string) =>
    (!id || hit.chunk.paperId === id) &&
    goal.matches.test(hit.chunk.text.slice(0, 1150).replace(/\s+/g, ' '));
  let calls = 0;
  // Fill only empty cells. Limited CPU work; this does not issue LLM calls.
  for (const goal of tasks) {
    for (const id of targets) {
      if (calls >= 12 || [...pool.values()].some((h) => covers(h, goal, id))) continue;
      calls++;
      for (const h of search(goal.query, 8, id)) if (covers(h, goal, id)) take(h, id);
    }
  }
  const remaining = [...pool.values()];
  const hits: RagSearchHit[] = [];
  // Score marginal coverage, preferring previously unseen papers and goals.
  // On ties preserve the retriever's ranking.
  while (hits.length < 16 && remaining.length) {
    let best = -1,
      at = -1;
    for (const [i, h] of remaining.entries()) {
      const matches = tasks.filter((g) => covers(h, g));
      if (!matches.length) continue;
      const score =
        Number(compare && !hits.some((x) => x.chunk.paperId === h.chunk.paperId)) * 3 +
        matches.reduce(
          (sum, g) =>
            sum +
            Number(!hits.some((x) => covers(x, g))) * 2 +
            Number(!hits.some((x) => covers(x, g, compare ? h.chunk.paperId : undefined))),
          0,
        );
      if (score > best) {
        at = i;
        best = score;
      }
    }
    if (at < 0) break;
    hits.push(remaining.splice(at, 1)[0]!);
  }
  const top = hits.slice(0, 5);
  const work = tasks.map((g) => {
    const refs = top.flatMap((h, i) => (covers(h, g) ? ['E' + (i + 1)] : []));
    const missing = compare ? ids.filter((id) => !top.some((h) => covers(h, g, id))).length : 0;
    return {
      name: g.label,
      refs,
      missing,
      description:
        g.label +
        '：' +
        (refs.join('、') || '未命中') +
        (missing ? '，' + missing + ' 篇待补证' : ''),
    };
  });
  const trace =
    '本地补查 ' +
    calls +
    ' 次。' +
    work.map((w) => w.description).join('；') +
    (goals.length > tasks.length ? '；其余目标请拆分提问' : '') +
    '。首批只统计关键词命中，不能代替原文核验。';
  return { hits, trace, work };
}

/** A second, local pass where the initial evidence is missing, or per
 * paper for comparisons where model names can drown out the actual topic.
 * Restrict re-queries to the same library selection. Counts describe retrieval,
 * never whether the passages support the user's claim. */
export function searchWithCoverage(query: string, ids: string[], search: Search) {
  if (!ids.length) return { hits: [], trace: '' };
  const initial = search(query, 16);
  const compare = isPaperComparison(query, ids) || (ids.length > 1 && /分别/.test(query));
  const goals = followUps.filter((rule) => rule.ask.test(query));
  if (goals.length > 1) return planEvidence(initial, ids, goals, search, compare);
  const intent = goals[0];
  if (intent && (compare || intent.label === '训练目标')) {
    const groups = ids.slice(0, 12).map((id) => {
      const pool = new Map<string, RagSearchHit>();
      for (const hit of [...search(intent.query, 24, id), ...initial]) {
        if (hit.chunk.paperId !== id || pool.has(hit.chunk.id)) continue;
        const text = hit.chunk.text.replace(/-\s*\n/g, '').replace(/\s+/g, ' ');
        if (intent.matches.test(text)) pool.set(hit.chunk.id, hit);
      }
      const ranked = [...pool.values()];
      if (intent.label === '模型名称') ranked.sort((a, b) => identityRank(b) - identityRank(a));
      if (intent.label === '训练目标') {
        ranked.sort(
          (a, b) =>
            objectiveScore(b.chunk.text.replace(/\s+/g, ' ')) -
            objectiveScore(a.chunk.text.replace(/\s+/g, ' ')),
        );
      }
      return ranked;
    });
    const hits: RagSearchHit[] = [];
    for (let rank = 0; rank < 16 && hits.length < 16; rank++) {
      for (const group of groups) {
        const hit = group[rank];
        if (hit && hits.length < 16) hits.push(hit);
      }
    }
    if (!compare && !hits.length)
      return { hits: initial, trace: '未检出目标词，请核对下列候选原文。' };
    const n = new Set(hits.slice(0, 5).map((h) => h.chunk.paperId)).size;
    return {
      hits,
      trace:
        '逐篇补查，首批相关片段覆盖 ' +
        n +
        ' / ' +
        ids.length +
        ' 篇。' +
        (n < ids.length ? '未覆盖的文献需补证，不能据此推断差异。' : '候选片段请逐篇核对。'),
    };
  }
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
