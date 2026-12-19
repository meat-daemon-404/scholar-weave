import { architectureValues, type RagSearchHit } from '@scholarweave/research-engine';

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

// "分别列出" can describe two variants in one appendix. Only narrow an
// explicit page request when the named title stem identifies one original.
export function namedPagePaper<T extends { title: string; hasBinary?: boolean }>(
  query: string,
  papers: T[],
) {
  if (
    /跨文献|对照|两篇|逐篇|各篇|其他论文|compare|contrast|(?:和|与|及)\s*[A-Za-z]+\s*(?:附录|论文)/i.test(
      query,
    )
  )
    return;
  const names = Array.from(
    query.matchAll(/\b([A-Za-z][\w-]{2,40})\s*(?:论文的?)?(?:附录|文中|原文)?\s*第\s*\d+\s*页/g),
    (m) => m[1]!.toLowerCase(),
  );
  if (names.length !== 1) return;
  const matches = papers.filter(
    (p) => p.hasBinary && p.title.split(/[:：]/)[0]!.trim().toLowerCase() === names[0],
  );
  return matches.length === 1 ? matches[0] : undefined;
}

export function isPaperComparison(query: string, ids: string[]) {
  return (
    ids.length > 1 &&
    (/比较|有何不同|不同论文|各篇|逐篇|对比|跨文献|compare|contrast|(?:两|三|多|各|每|\d+)\s*(?:篇|版)|对照.*(?:版本|v\d)|版本差异/i.test(
      query,
    ) ||
      (/分别|差异/i.test(query) && followUps.filter((rule) => rule.ask.test(query)).length < 2))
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
  {
    label: '编码器层数',
    ask: /编码器(?:的|各|分别)?(?:层数|深度|(?:有|含有|包含|使用|采用|堆叠了?)?(?:几|多少)层)|层数|encoder (?:layers?|depth)|how many (?:encoder )?layers/i,
    query: 'encoder stack identical layers depth Transformer blocks 编码器 层数',
    matches: /\blayers?\b|编码器/i,
  },
  {
    label: '注意力头数',
    ask: /注意力头|多头数|几(?:个)?头|多少(?:个)?头|attention heads?|\bheads?\b/i,
    query: 'heads parallel attention self-attention number hidden size 注意力头',
    matches: /heads?|注意力头/i,
  },
  { ...modelIdentity, label: '模型名称' },
  { ...objective, label: '训练目标' },
  {
    label: '训练设备',
    ask: /硬件|显卡|设备|算力配置|加速卡|hardware|accelerators?|\b(?:TPUs?|GPUs?)\b/i,
    query: 'hardware GPU GPUs TPU TPUs Cloud NVIDIA chips accelerators',
    matches: /\b(?:GPUs?|TPUs?)\b|显卡|加速卡/i,
  },
  {
    label: '耗电量',
    ask: /耗电|电量|能耗|energy consumption|electricity usage|kwh/i,
    query: 'electricity energy consumption kWh MWh 耗电量 能耗',
    matches:
      /\b(?:kWh|MWh|electricity (?:consumption|usage)|energy (?:consumption|usage|consumed))\b|耗电量?|能耗|千瓦时/i,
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
    ask: /准确率|\baccuracy\b/i,
    query: 'accuracy 准确率',
    matches: /\baccuracy\b|准确率/i,
  },
  {
    label: '召回率',
    ask: /召回率|\brecall\b/i,
    query: 'recall 召回率',
    matches: /\brecall\b|召回率/i,
  },
  {
    label: '精确率',
    ask: /精确率|\bprecision\b/i,
    query: 'precision 精确率',
    matches: /\bprecision\b|精确率/i,
  },
  { label: 'F1', ask: /\bF1\b/i, query: 'F1 F1-score', matches: /\bF1\b/i },
  {
    label: '延迟',
    ask: /延迟|\blatency\b/i,
    query: 'inference latency 延迟',
    matches: /\blatency\b|延迟/i,
  },
  {
    label: '英译德',
    ask: /英译德|英德|英语(?:翻)?译(?:成|为)?德语|English[-\s]to[-\s]German|EN[-→]DE\b/i,
    query: 'English German BLEU EN-DE',
    matches: /English[-\s](?:to[-\s])?German|EN[-→]DE\b|英译德|英语译为德语/i,
  },
  {
    label: '英译法',
    ask: /英译法|英法|英语(?:翻)?译(?:成|为)?法语|English[-\s]to[-\s]French|EN[-→]FR\b/i,
    query: 'English French BLEU EN-FR',
    matches: /English[-\s](?:to[-\s])?French|EN[-→]FR\b|英译法|英语译为法语/i,
  },
];

export interface EvidenceRetrieval {
  hits: RagSearchHit[];
  trace: string;
  // The same relevance boundary applies to tool inputs and visible citations.
  targeted?: boolean;
  singleScore?: boolean;
  goals?: { rows: GoalEvidence[]; summary: string };
}
type Mention = {
  settings?: ReturnType<typeof architectureValues>;
  equipment?: { name: string; devices: string; chips: string; snippet: string }[];
  snippet: string;
  caveat: '' | '缺报线索' | '未达线索';
};
export interface GoalEvidence {
  refs: string[];
  name: string;
  missing: number;
  missingIds?: string[];
  missingTitles?: string[];
  added?: number[];
  matches: (Mention & { id: number })[];
}

const chunkKey = (h: RagSearchHit) => JSON.stringify([h.chunk.paperId, h.chunk.id]);
const visible = (hit: RagSearchHit) => hit.chunk.text.slice(0, 1150);

// A missing measurement can be valuable evidence, but must not close a task.
// Keep the literal matched line for the reader, even when E1 serves two tasks.
function goalMention(text: string, pattern: RegExp): Mention | undefined {
  let gap: Mention | undefined;
  const all = new RegExp(pattern.source, 'gi');
  for (const raw of text.split(/\n+|(?<=[。！？])|(?<=[.!?])\s+/)) {
    const line = raw.trim();
    for (const match of line.matchAll(all)) {
      const at = match.index;
      // Only inherit a denial across an explicit list of metric labels;
      // never carry it past a number, a sentence boundary or "but".
      const before = line
        .slice(Math.max(0, at - 95), at)
        .replace(
          /(?:(?:\b(?:precision|recall|accuracy|latency|F1)\b|精确率|召回率|准确率|延迟)\s*(?:\band\b|\bor\b|和|与|或|、|,)\s*){1,4}$/i,
          '',
        );
      const after = line
        .slice(at + match[0].length, at + match[0].length + 95)
        .replace(
          /^(?:\s*(?:\band\b|\bor\b|和|与|或|、|,)\s*(?:\b(?:precision|recall|accuracy|latency|F1)\b|精确率|召回率|准确率|延迟)){1,4}/i,
          '',
        );
      const missed =
        /(?:\b(?:did not|failed to|never)\s+(?:reach|attain|achieve)|未能?达到?)\s*\d+(?:\.\d+)?\s*%?\s*(?:的)?$/i.test(
          before,
        ) ||
        /^\s*(?:did not (?:reach|attain|achieve)|failed to (?:reach|attain|achieve)|未能?达到?)\s*\d/i.test(
          after,
        );
      const unavailable =
        /(?:\b(?:not|never)\s+(?:report|provide|measure|evaluate|include|disclose)(?:d|ed)?(?:\s+the)?\s+|\bno\s+(?:data (?:on|for)\s+)?|(?:未|没有)(?:报告|给出|提供|测量|评估|披露|公布)(?:了|其|该)?\s*)$/i.test(
          before,
        ) ||
        /^(?:\s*(?::|：|=)?\s*(?:(?:was|is|were|are|has been)\s+)?(?:not\s+(?:reported|provided|available|evaluated|measured|given|disclosed)|unavailable|n\/a)\b|\s*[:：]?\s*(?:均|都)?(?:未(?:报告|提供|给出|披露|测量|评估|公布)|暂无|缺失))/i.test(
          after,
        );
      const start = Math.max(0, Math.min(at - 80, line.length - 300));
      const snippet = line.slice(start, start + 300);
      if (!unavailable && !missed) return { snippet, caveat: '' };
      gap ??= { snippet, caveat: missed ? '未达线索' : '缺报线索' };
    }
  }
  return gap;
}

// A goal is a retrieval target, not a verified claim. Only count the excerpt
// actually shown to the model, never a match in the omitted tail.
function equipmentLineScore(s: string) {
  return (
    Number(/\b(?:BASE|LARGE)\b/i.test(s)) * 40 +
    Number(/\d/.test(s)) * 100 +
    Number(/Cloud TPUs?/i.test(s)) * 20 +
    Math.min(18, s.length)
  );
}
function metricMention(text: string, rule: (typeof followUps)[number], bleu: boolean) {
  if (rule.label === '编码器层数' || rule.label === '注意力头数') {
    const settings = architectureValues(text).filter((f) => f.field === rule.label);
    return settings[0]
      ? { snippet: settings[0].snippet, settings, caveat: '' as const }
      : undefined;
  }
  if (rule.label === '训练设备') {
    const compact = text.replace(/\s*\n\s*/g, ' ');
    const lines = compact.split(/(?<=[。!?])|(?<=\.)\s+(?=[A-Z\d])/);
    const measured = lines
      .filter((line) => hardwareStrength(line) > 0)
      .sort((a, b) => hardwareStrength(b) - hardwareStrength(a));
    const mention =
      goalMention(measured.join('\n'), rule.matches) ?? goalMention(compact, rule.matches);
    if (!mention || mention.caveat) return mention;
    const equipment = Array.from(
      text.matchAll(
        /\bTraining of ([A-Za-z][\w-]*)\s+(?:(BASE|LARGE)\s+was performed|was performed\s+(BASE|LARGE))\s+on\s+(\d+\s+Cloud\s+TPUs?)(?:\s+in\s+Pod\s+configuration)?\s*\((\d+\s+TPU\s+chips?)\s+total\)/gi,
      ),
      (m) => ({
        name: m[1] + ' ' + (m[2] ?? m[3]),
        devices: m[4]!.replace(/\s+/g, ' '),
        chips: m[5]!.replace(/\s+/g, ' '),
        // Use an actual PDF line for navigation. The reader only marks
        // contiguous spans; a reconstructed multi-line sentence cannot match.
        snippet: m[0]
          .split(/\r?\n/)
          .map((s) => s.trim())
          .sort((a, b) => equipmentLineScore(b) - equipmentLineScore(a))[0]!,
      }),
    ).slice(0, 4);
    return equipment.length ? { ...mention, equipment } : mention;
  }
  if (!bleu || !isDirection(rule.label)) return goalMention(text, rule.matches);
  // Direction and score must share a sentence or a table header, even
  // when the question asks about several metrics at once.
  const parts = text.split(/[。！？]|(?<=[.!?])\s+/).filter((s) => /\bBLEU\b/i.test(s));
  return goalMention(parts.join('\n'), rule.matches);
}
function isDirection(label: string) {
  return label === '英译德' || label === '英译法';
}

function hardwareStrength(text: string) {
  const quoted = text.replace(/\s+/g, ' ');
  if (
    !/\d+\s*(?:(?:台|块|张|个)\s*)?(?:(?:nvidia|cloud|[a-z]\d{2,4})\s+){0,2}(?:gpu|tpu)s?\b/i.test(
      quoted,
    )
  )
    return 0;
  return /chips? total|trained our models|training of|training took/i.test(quoted) ? 2 : 1;
}
function planEvidence(
  initial: RagSearchHit[],
  ids: string[],
  goals: typeof followUps,
  search: Search,
  compare: boolean,
  bleu: boolean,
) {
  const tasks = goals.slice(0, 5);
  // Initial hits can cover an entire paper without spending a probe.
  // At most one such skip per initial hit; no need to scan unbounded IDs.
  const budget = 12;
  const targets = compare ? ids.slice(0, budget + initial.length) : [undefined];
  const pool = new Map<string, RagSearchHit>();
  const mentions = new Map<RagSearchHit, ReturnType<typeof goalMention>[]>();
  const take = (hit: RagSearchHit, id?: string, requested?: number) => {
    if (!ids.includes(hit.chunk.paperId) || (id !== undefined && id !== hit.chunk.paperId)) return;
    const key = chunkKey(hit);
    if (pool.has(key)) return;
    const found = tasks.map((g) => metricMention(visible(hit), g, bleu));
    if (requested !== undefined && !found[requested]) return;
    if (!found.some(Boolean)) return;
    mentions.set(hit, found);
    pool.set(key, hit);
  };
  for (const hit of initial) take(hit);
  const initialKeys = new Set(pool.keys());
  const covers = (hit: RagSearchHit, goal: (typeof tasks)[number], id?: string) =>
    (id === undefined || hit.chunk.paperId === id) &&
    mentions.get(hit)?.[tasks.indexOf(goal)]?.caveat === '';
  // Balance attempts on both axes. With 12 papers, an absent first goal must
  // not consume every probe before the second goal gets a single chance.
  const pending = tasks.flatMap((goal, g) => targets.map((id, p) => ({ goal, g, id, p })));
  const byGoal = tasks.map(() => 0),
    byPaper = targets.map(() => 0);
  let calls = 0;
  while (calls < budget && pending.length) {
    pending.sort((a, b) => byGoal[a.g]! - byGoal[b.g]! || byPaper[a.p]! - byPaper[b.p]!);
    const { goal, g, id, p } = pending.shift()!;
    if (
      [...pool.values()].some(
        (h) =>
          covers(h, goal, id) && (goal.label !== '训练设备' || hardwareStrength(visible(h)) > 0),
      )
    )
      continue;
    calls++;
    byGoal[g]!++;
    byPaper[p]!++;
    const architecture = goal.label === '编码器层数' || goal.label === '注意力头数';
    for (const h of search(goal.query, architecture || goal.label === '训练设备' ? 32 : 8, id))
      take(h, id, g);
  }
  const remaining = [...pool.values()];
  if (tasks.some((g) => g.label === '训练设备')) {
    const strength = (h: RagSearchHit) => hardwareStrength(visible(h));
    remaining.sort((a, b) => strength(b) - strength(a));
  }
  const hits: RagSearchHit[] = [];
  // A new goal must outrank even a new paper with every already-seen
  // goal (paper bonus 3, plus at most one point per task). Otherwise a
  // single common metric can crowd every other one out of the visible five.
  const newGoalWeight = tasks.length + 4;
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
            Number(!hits.some((x) => covers(x, g))) * newGoalWeight +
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
  // Never displace a candidate with a negative mention. Surface the latter
  // as reviewable source material when there is still room.
  hits.push(...remaining.slice(0, 16 - hits.length));
  const top = hits.slice(0, 5);
  const work = tasks.map((g, index) => {
    const matches = top
      .flatMap((h, i) => {
        const match = mentions.get(h)?.[index];
        return match ? [{ id: i + 1, ...match }] : [];
      })
      .sort((a, b) => Number(!!a.caveat) - Number(!!b.caveat));
    const refs = matches.filter((m) => !m.caveat).map((m) => 'E' + m.id);
    const negative = matches.filter((m) => m.caveat).map((m) => m.caveat + ' E' + m.id);
    const missingIds = compare ? ids.filter((id) => !top.some((h) => covers(h, g, id))) : [];
    const missing = missingIds.length;
    const added = matches
      .filter((m) => !m.caveat && !initialKeys.has(chunkKey(top[m.id - 1]!)))
      .map((m) => m.id);
    return {
      name: g.label,
      missingIds,
      added,
      matches,
      refs,
      missing,
      description:
        g.label +
        '：' +
        (refs.join('、') || '未命中') +
        (missing ? '，' + missing + ' 篇待补证' : '') +
        (negative.length ? '，' + negative.join('、') : ''),
    };
  });
  const summary =
    '本地补查 ' +
    calls +
    ' 次 · 首批候选仍需核对原文。' +
    (goals.length > tasks.length ? '其余目标请拆分提问。' : '');
  const trace =
    '本地补查 ' +
    calls +
    ' 次。' +
    work.map((w) => w.description).join('；') +
    (goals.length > tasks.length ? '；其余目标请拆分提问' : '') +
    '。首批只统计关键词命中，不能代替原文核验。';
  return { hits, trace, targeted: true, goals: { rows: work, summary } };
}

/** A second, local pass where the initial evidence is missing, or per
 * paper for comparisons where model names can drown out the actual topic.
 * Restrict re-queries to the same library selection. Counts describe retrieval,
 * never whether the passages support the user's claim. */
export function searchWithCoverage(
  query: string,
  ids: string[],
  search: Search,
): EvidenceRetrieval {
  if (!ids.length) return { hits: [], trace: '' };
  const selected = new Set(ids);
  const initial = search(query, 16).filter((h) => selected.has(h.chunk.paperId));
  const compare = isPaperComparison(query, ids);
  const goals = followUps
    .filter((rule) => rule.ask.test(query))
    .sort((a, b) => query.search(a.ask) - query.search(b.ask));
  const bleu = /\bBLEU\b/i.test(query);
  if (bleu && !goals.some((g) => isDirection(g.label)))
    goals.push({ label: 'BLEU', ask: /\bBLEU\b/i, query: 'BLEU score', matches: /\bBLEU\b/i });
  if (goals.length > 1 || ['训练设备', '编码器层数', '注意力头数'].includes(goals[0]?.label ?? ''))
    return planEvidence(initial, ids, goals, search, compare, bleu);
  const intent = goals[0];
  const metric =
    intent &&
    ['英译德', '英译法', 'BLEU', '准确率', '召回率', '精确率', 'F1', '延迟', '样本量'].includes(
      intent.label,
    );
  // Match the words the model will actually receive. For a paired direction
  // and metric, a training-only mention or a different task is not evidence.
  function relevance(h: RagSearchHit) {
    if (!intent) return 0;
    const text = visible(h)
      .replace(/-\s*\n/g, '')
      .replace(/\s+/g, ' ');
    const m = metricMention(text, intent, bleu);
    if (!m) return 0;
    if (m.caveat) return 1;
    return /\d/.test(m.snippet.replace(/F1/gi, '')) ? 3 : 2;
  }
  if (intent && metric && !compare) {
    const ranked = new Map<string, { hit: RagSearchHit; score: number }>();
    function add(h: RagSearchHit) {
      if (!selected.has(h.chunk.paperId)) return;
      const score = relevance(h);
      if (score && !ranked.has(chunkKey(h))) ranked.set(chunkKey(h), { hit: h, score });
    }
    initial.forEach(add);
    const supplement = ![...ranked.values()].some((x) => x.score === 3);
    if (supplement) search(intent.query, 16).forEach(add);
    const hits = [...ranked.values()]
      .sort((a, b) => b.score - a.score)
      .slice(0, 16)
      .map((x) => x.hit);
    // A standalone score sentence can be used verbatim without the preceding
    // training-corpus description. Never clip a table, comparison or qualifier.
    const singleScore =
      bleu &&
      isDirection(intent.label) &&
      !/训练|条件|数据集|版本差异|对照|差别|局限|training|dataset|联网|arxiv|search online/i.test(
        query,
      );
    const evidence = singleScore
      ? hits.map((hit) => {
          const text = visible(hit);
          const lines = text.split(/(?<=[.!?])\s+/);
          const score = lines.at(-1)!;
          if (
            lines.length !== 2 ||
            !/\b(?:trained|training)\b/i.test(lines[0]!) ||
            /\bBLEU\b|\b(?:except|without|not|only|unless|if|when)\b/i.test(lines[0]!) ||
            !/^(?:Our |The )?[A-Za-z][\w -]{0,60}\b(?:model|transformer)\b.*\d+(?:\.\d+)?\s+BLEU\b/i.test(
              score,
            ) ||
            !intent.matches.test(score) ||
            !/[.!?]$/.test(score)
          )
            return hit;
          return { ...hit, chunk: { ...hit.chunk, text: score } };
        })
      : hits;
    return {
      hits: evidence,
      singleScore,
      targeted: true,
      trace:
        (supplement ? '已补查 · ' : '') +
        intent.label +
        '相关片段 ' +
        hits.length +
        ' 条，仍需核对原文。',
    };
  }
  if (intent && (compare || intent.label === '训练目标')) {
    const groups = ids.slice(0, 12).map((id) => {
      const pool = new Map<string, RagSearchHit>();
      for (const hit of [...search(intent.query, 24, id), ...initial]) {
        if (hit.chunk.paperId !== id || pool.has(hit.chunk.id)) continue;
        const text = visible(hit)
          .replace(/-\s*\n/g, '')
          .replace(/\s+/g, ' ');
        if (metric ? relevance(hit) > 0 : intent.matches.test(text)) pool.set(hit.chunk.id, hit);
      }
      const ranked = [...pool.values()];
      if (metric) ranked.sort((a, b) => relevance(b) - relevance(a));
      if (intent.label === '模型名称') ranked.sort((a, b) => identityRank(b) - identityRank(a));
      if (intent.label === '训练目标') {
        ranked.sort(
          (a, b) =>
            objectiveScore(visible(b).replace(/\s+/g, ' ')) -
            objectiveScore(visible(a).replace(/\s+/g, ' ')),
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
      targeted: true,
      trace:
        '逐篇补查，首批相关片段覆盖 ' +
        n +
        ' / ' +
        ids.length +
        ' 篇。' +
        (n < ids.length ? '未覆盖的文献需补证，不能据此推断差异。' : '候选片段请逐篇核对。'),
    };
  }
  const index = new Map(initial.map((h) => [chunkKey(h), h]));
  const front: RagSearchHit[] = [];
  const trace: string[] = [];
  if (intent && !initial.slice(0, 5).some((h) => intent.matches.test(visible(h)))) {
    const extra = search(intent.query, 10).filter(
      (h) => selected.has(h.chunk.paperId) && intent.matches.test(visible(h)),
    );
    if (extra[0]) front.push(extra[0]);
    for (const h of extra) if (!index.has(chunkKey(h))) index.set(chunkKey(h), h);
    trace.push('改用「' + intent.query + '」补查，找到 ' + extra.length + ' 条包含目标词的片段');
  }
  if (compare) {
    const covered = new Set([...front, ...initial.slice(0, 5)].map((h) => h.chunk.paperId));
    for (const id of ids.slice(0, 12)) {
      const count = initial.filter((h) => h.chunk.paperId === id).length;
      if (covered.has(id) && count >= 3) continue;
      for (const h of search(query, 5, id)) {
        if (h.chunk.paperId === id) index.set(chunkKey(h), h);
      }
    }
    const best = new Map<string, RagSearchHit>();
    for (const hit of [...front, ...index.values()])
      if (!best.has(hit.chunk.paperId)) best.set(hit.chunk.paperId, hit);
    const groups = [...best.keys()].map((id) =>
      [...index.values()].filter((h) => h.chunk.paperId === id),
    );
    for (let rank = 0; rank < 5; rank++)
      for (const group of groups) if (group[rank]) front.push(group[rank]!);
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
    new Map([...front, ...index.values()].map((h) => [chunkKey(h), h])).values(),
  ).slice(0, 16);
  return { hits, trace: trace.join('。') };
}
