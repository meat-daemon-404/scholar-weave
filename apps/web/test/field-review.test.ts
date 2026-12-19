import { catalogueAnswer } from '../shared/arxiv-receipt';
import { it, expect } from 'vitest';
import {
  scanConsistency,
  verifyClaimAgainstSources,
  hierarchicalChunk,
} from '@scholarweave/research-engine';
import { namedPagePaper, searchWithCoverage } from '../src/lib/evidence-search';
const scenarios = [
  [
    '中文括号阶段',
    '分开',
    '模型甲的延迟为32毫秒（训练阶段）。',
    '模型甲的延迟为22毫秒（推理阶段）。',
  ],
  [
    '同阶段括号',
    '差异',
    '模型甲的延迟为32毫秒（训练阶段）。',
    '模型甲的延迟为22毫秒（训练阶段）。',
  ],
  [
    '同组延迟',
    '差异',
    'Model Vega had a training latency of 24 ms.',
    'Model Vega had a training latency of 17 ms.',
  ],
  [
    '阶段前置',
    '分开',
    'Model Vega had a training latency of 24 ms.',
    'Model Vega had an inference latency of 17 ms.',
  ],
  [
    '阶段后置',
    '分开',
    'The latency of Model Vega was 24 ms for training.',
    'The latency of Model Vega was 17 ms for inference.',
  ],
  [
    '阶段提到句首',
    '分开',
    'For training, Model Vega had a latency of 24 ms.',
    'For inference, Model Vega had a latency of 17 ms.',
  ],
  [
    '吞吐批量',
    '分开',
    'With a batch size of 8, Model S had a latency of 18 ms.',
    'With a batch size of 32, Model S had a latency of 48 ms.',
  ],
  [
    '预热前后',
    '分开',
    'Before warmup, Model Q had a latency of 80 ms.',
    'After warmup, Model Q had a latency of 12 ms.',
  ],
  [
    '长短输入',
    '分开',
    'At 128 tokens, Model K had a latency of 13 ms.',
    'At 512 tokens, Model K had a latency of 47 ms.',
  ],
  [
    '区分教师与学生',
    '分开',
    'The teacher model achieved a test accuracy of 94%.',
    'The student model achieved a test accuracy of 87%.',
  ],
  [
    '原始与校正',
    '分开',
    'Before calibration, Model H achieved a test accuracy of 92%.',
    'After calibration, Model H achieved a test accuracy of 87%.',
  ],
  [
    '干净与扰动',
    '分开',
    'On clean examples, Model Q achieved a test accuracy of 94%.',
    'On adversarial examples, Model Q achieved a test accuracy of 58%.',
  ],
  [
    '同数换单位',
    '等值',
    'Model L had a mean latency of 0.012 s.',
    'Model L had a mean latency of 12 ms.',
  ],
  [
    '缺少阶段',
    '待核',
    'Model A had a training latency of 21 ms.',
    'Model A had a latency of 7 ms.',
  ],
  ['中英切换', '差异', '模型A的测试准确率为92%。', 'Model A achieved a test accuracy of 85%.'],
  [
    '效应方向',
    '差异',
    'Model Z reached a test accuracy of 91.0%.',
    'Model Z reached a test accuracy of 91.5%.',
  ],
  [
    '末位等值',
    '等值',
    'Model Y achieved a test accuracy of 86.50%.',
    'Model Y achieved a test accuracy of 86.5%.',
  ],
  [
    '指标不同',
    '未配对',
    'Model C achieved a test accuracy of 92%.',
    'Model C had a latency of 13 ms.',
  ],
  [
    '中位和尾延迟',
    '分开',
    'Model R had a p50 latency of 18 ms.',
    'Model R had a p99 latency of 91 ms.',
  ],
  [
    '不同折次',
    '分开',
    'On fold 1, Model R achieved a test accuracy of 88%.',
    'On fold 2, Model R achieved a test accuracy of 91%.',
  ],
  [
    '同一阶段不同位置',
    '差异',
    'For inference, Model V had a latency of 14 ms.',
    'For inference, Model V had a latency of 18 ms.',
  ],
  ['中文延迟阶段', '分开', '模型A的训练延迟为21毫秒。', '模型A的推理延迟为7毫秒。'],
] as const;
it.each(scenarios)('%s keeps comparison boundaries', (_, kind, a, b) => {
  const { groups } = scanConsistency(
    [a, b].map((text, i) => ({
      num: i + 1,
      lines: [],
      text: (i ? '3. Results' : 'Abstract') + '\n' + text,
    })),
  );
  const group = groups[0];
  if (kind === '未配对') expect(groups.every((g) => g.records.length < 2)).toBe(true);
  else if (kind === '差异') expect(group?.differs).toBe(true);
  else if (kind === '等值') expect(group?.status).toBe('equal');
  else {
    expect(group?.status).toBe(kind === '待核' ? 'uncertain' : 'conditions');
    expect(group?.differs).toBeFalsy();
  }
});
function hit(id: string, text: string) {
  return { chunk: hierarchicalChunk(id, text)[0]!, score: 1, matchedTerms: [] };
}
const bert = hit(
  'b',
  'Training of BERT BASE was performed on 4 Cloud TPUs in Pod configuration (16 TPU chips total). Training of BERT LARGE was performed on 16 Cloud TPUs (64 TPU chips total).',
);
const transformer = hit('t', 'We trained our models on one machine with 8 NVIDIA P100 GPUs.');
it('supplements missing hardware per document even if both papers have generic hits', () => {
  const result = searchWithCoverage(
    '对比这两篇论文各自预训练或训练所用的设备，分别给出原文和出处，区分 BERT Base 和 Large。',
    ['t', 'b'],
    (q, _n, id) =>
      id === 'b' && /TPU/i.test(q)
        ? [bert]
        : [hit('b', 'BERT BASE and LARGE training results.'), transformer],
  );
  expect(result.hits.slice(0, 5)).toContain(bert);
  expect(result.hits.slice(0, 5)).toContain(transformer);
  expect(result.trace).toContain('训练设备');
  expect(result.goals?.rows[0]?.added).toContain(result.hits.indexOf(bert) + 1);
});
const adam = hit('a', 'We used the Adam optimizer [20] with β 1 = 0.9, β 2 = 0.98 and ϵ = 10 − 9.');
it.each([
  ['Adam 的 β1 为 0.9 [E1]。Adam 的 β2 为 0.98 [E1]。Adam 的 ε 为 10⁻⁹ [E1]。', true],
  ['Adam 的 β1 为 0.98 [E1]。', false],
  ['Adam 的 ε 为 10⁻⁸ [E1]。', false],
  ['BERT BASE 使用 4 台 Cloud TPUs（共 16 个 TPU chips）[E2]。', true],
  ['BERT LARGE 使用 16 台 Cloud TPUs（共 64 个 TPU chips）[E2]。', true],
  ['BERT BASE 使用 16 台 Cloud TPUs（共 64 个 TPU chips）[E2]。', false],
  ['BERT LARGE 使用 64 台 Cloud TPUs [E2]。', false],
  ['BERT BASE 使用 16 个 TPU chips [E1]。', false],
] as const)('binds %s', (text, good) => {
  const audit = verifyClaimAgainstSources(text, [adam, bert], { evidenceIds: [1, 2] });
  expect(
    !audit.issues?.length && !audit.unverifiedCitations.length && !audit.unverifiedNumbers.length,
  ).toBe(good);
});

it('keeps separate device counts and chips on a line-broken PDF quote', () => {
  const quote = 'Training of BERT LARGE was performed on 16 Cloud TPUs (64 TPU chips total).';
  expect(
    verifyClaimAgainstSources('原句：“' + quote + '” [E1]', [bert], { evidenceIds: [1] }).issues,
  ).toEqual([]);
  expect(
    verifyClaimAgainstSources(
      '原句：“' + quote.replace('16 Cloud', '64 Cloud') + '” [E1]',
      [bert],
      { evidenceIds: [1] },
    ).issues?.length,
  ).toBeGreaterThan(0);
});
it('uses only exact successful tool records for catalogue-only queries', () => {
  const goal = '请检索 arXiv 论文 “Attention Is All You Need” 的编号';
  const record = {
    tool: 'search_arxiv_live',
    phase: 'observation',
    passed: true,
    detail: '1. [arXiv:1706.03762v7] (2017) Attention Is All You Need — unrelated',
  };
  expect(catalogueAnswer(goal, [record])).toBe('Attention Is All You Need\narXiv:1706.03762v7');
  expect(catalogueAnswer(goal + '及实验分数', [record])).toBeUndefined();
  expect(catalogueAnswer(goal.replace('Need', 'Need Again'), [record])).toBeUndefined();
  expect(catalogueAnswer(goal, [{ ...record, passed: false }])).toBeUndefined();
  expect(catalogueAnswer(goal, [{ ...record, tool: 'read_chunk' }])).toBeUndefined();
});

it('rejects invented counts but excludes a denied question echo from both ledgers', () => {
  const opts = { evidenceIds: [1], question: '训练用了 512 块 TPU 吗？' };
  for (const text of ['材料中没有出现 512 块 TPU 的说法。', '证据缺口：无法核实 512 这一数值。']) {
    const a = verifyClaimAgainstSources(text, [transformer], opts);
    expect(a.verifiedNumbers).not.toContain('512');
    expect(a.unverifiedNumbers).not.toContain('512');
  }
  for (const text of [
    '使用了 512 块 TPU [E1]。',
    '无法核实 512 这一数值。使用了 512 块 TPU [E1]。',
    '材料中没有出现 512 块 GPU 的说法。',
    '无法核实 513 这一数值。',
  ]) {
    expect(
      verifyClaimAgainstSources(text, [transformer], opts).unverifiedNumbers.length,
    ).toBeGreaterThan(0);
  }
});
it('keeps the subject of the repeated chip count and rejects swapped fields', () => {
  const line =
    'BERT Base：训练设备为“4 Cloud TPUs in Pod configuration (16 TPU chips total)”（4 Cloud TPUs，16 TPU chips 总计）[E1]。';
  for (const [sentence, valid] of [
    [line, true],
    [line.replace('，16', '，64'), false],
    [line.replace('Base', 'Large'), false],
    [line.replace('4 Cloud', '16 Cloud'), false],
  ] as const) {
    expect(
      verifyClaimAgainstSources(sentence, [bert], { evidenceIds: [1] }).unverifiedNumbers.length ===
        0,
    ).toBe(valid);
  }
});
it('keeps section numbers with section labels, including spaced titles', () => {
  const h = hit('a', 'We used the Adam optimizer.');
  h.chunk.section = '5.3 Optimizer';
  const a = verifyClaimAgainstSources('出处为原文 5.3 Optimizer 一节 [E1]。', [h], {
    evidenceIds: [1],
  });
  expect(a.unverifiedNumbers).toEqual([]);
  expect(a.unverifiedCitations).toEqual([]);
  expect(
    verifyClaimAgainstSources('见 5.4 Optimizer 一节 [E1]。', [h], { evidenceIds: [1] })
      .unverifiedCitations.length,
  ).toBeGreaterThan(0);
});

it('checks labelled devices and PDF reading order without changing the original', () => {
  const h = hit(
    'b',
    'Training of BERT was performed\nLARGE\non 16 Cloud TPUs (64 TPU chips total).',
  );
  for (const [answer, ok] of [
    [
      '原文：“Training of BERT LARGE was performed on 16 Cloud TPUs (64 TPU chips total).” [E1]',
      true,
    ],
    ['BERT LARGE｜TPU chips 总数 = 64 个 [E1]', true],
    ['BERT LARGE｜Cloud TPUs 数量 = 64 台 [E1]', false],
    ['BERT BASE｜TPU chips 总数 = 64 个 [E1]', false],
  ] as const)
    expect(
      verifyClaimAgainstSources(answer, [h], { evidenceIds: [1] }).unverifiedNumbers.length === 0,
    ).toBe(ok);
});
it.each([
  [1, 8, true],
  [1, 1, false],
  [8, 8, false],
] as const)('keeps %i machines separate from %i GPUs', (machines, cards, ok) => {
  const line = 'Transformer 使用 ' + machines + ' 台机器、' + cards + ' 块 NVIDIA P100 GPUs [E1]。';
  expect(
    !verifyClaimAgainstSources(line, [transformer], { evidenceIds: [1] }).unverifiedNumbers.length,
  ).toBe(ok);
});
it('keeps BLEU scores bound to each table heading', () => {
  const h = hit('b', 'Table 2\nBLEU\nModel EN-DE EN-FR\nTransformer (big) 28.4 41.8');
  for (const score of ['41.8', '28.4']) {
    expect(
      !verifyClaimAgainstSources(
        '表 2：Transformer (big) 英译法 BLEU = ' + score + ' [E1]。',
        [h],
        { evidenceIds: [1] },
      ).unverifiedNumbers.length,
    ).toBe(score === '41.8');
  }
});

it('rejects an assignment to the opposite timing phase even for a present number', () => {
  const h = hit('s', 'The latency of Model Iris was 24 ms for training.');
  for (const stage of ['训练', '推理']) {
    expect(
      !verifyClaimAgainstSources(stage + '延迟 = 24 ms [E1]。', [h], { evidenceIds: [1] })
        .unverifiedNumbers.length,
    ).toBe(stage === '训练');
  }
});

it('binds a verbatim paper title to the cited document, and checks the machine count', () => {
  const h = { ...transformer, sourceTitle: 'Attention Is All You Need' };
  for (const n of [1, 8])
    expect(
      !verifyClaimAgainstSources(
        'Transformer（Attention Is All You Need）使用 ' +
          n +
          ' 台机器，配 8 块 NVIDIA P100 GPU [E1]。',
        [h, hit('other', 'Attention Is All You Need')],
        { evidenceIds: [1, 2] },
      ).unverifiedNumbers.length,
    ).toBe(n === 1);
});
it('keeps each variant accessible at the same citation', () => {
  const result = searchWithCoverage('训练设备数量？', ['b'], () => [bert]);
  expect(
    result.goals?.rows[0]?.matches[0]?.equipment?.map((item) => [
      item.name,
      item.devices,
      item.chips,
    ]),
  ).toEqual([
    ['BERT BASE', '4 Cloud TPUs', '16 TPU chips'],
    ['BERT LARGE', '16 Cloud TPUs', '64 TPU chips'],
  ]);
});

it('limits an inherited duration to its own translation task', () => {
  const h = hit(
    'a',
    'On the WMT 2014 English-to-German translation task, our big model leads. Training took 3.5 days on 8 P100 GPUs.\nOn the WMT 2014 English-to-French translation task, our model scored 41.0.',
  );
  for (const pair of ['英译德', '英译法']) {
    const audit = verifyClaimAgainstSources(pair + '训练时长 3.5 天 [E1]。', [h], {
      evidenceIds: [1],
    });
    expect(!audit.unverifiedNumbers.length).toBe(pair === '英译德');
  }
});

it('ties a repeated inline label to the same evidence and anchors both PDF lines', () => {
  const h = hit(
    'b',
    'Training of BERT BASE was performed on 4\nCloud TPUs in Pod configuration (16 TPU chips\ntotal). 13 Training of BERT was performed\nLARGE\non 16 Cloud TPUs (64 TPU chips total).',
  );
  const result = searchWithCoverage('训练设备', ['b'], () => [h]);
  expect(result.goals?.rows[0]?.matches[0]?.equipment?.map((m) => m.snippet)).toEqual([
    'Training of BERT BASE was performed on 4',
    'on 16 Cloud TPUs (64 TPU chips total)',
  ]);
  const a = verifyClaimAgainstSources(
    'BERT Base（E1）：使用 4 台 Cloud TPUs（共 16 个 TPU chips）[E1]。',
    [h],
    { evidenceIds: [1] },
  );
  expect(a.unverifiedNumbers).toEqual([]);
});

it('checks hardware subjects after a reading, including switches of subject', () => {
  for (const [role, n, ok] of [
    ['BASE', 4, true],
    ['LARGE', 4, false],
    ['LARGE', 16, true],
    ['BASE', 16, false],
  ] as const) {
    const text = 'Cloud TPUs 数量 = ' + n + '（BERT ' + role + '，Pod 配置）[E1]';
    expect(
      !verifyClaimAgainstSources(text, [bert], { evidenceIds: [1] }).unverifiedNumbers.length,
    ).toBe(ok);
  }
});
it('does not treat a premise as a verified observation', () => {
  const opts = { evidenceIds: [1], question: '训练用了 512 块 TPU 吗？' };
  const a = verifyClaimAgainstSources('没有证据显示使用了 512 块 TPU。', [transformer], opts);
  expect(a.unverifiedNumbers).toEqual([]);
  expect(a.verifiedNumbers).not.toContain('512');
  expect(
    verifyClaimAgainstSources('使用了 512 块 TPU。', [transformer], opts).unverifiedNumbers,
  ).toContain('512');
});

it('verifies attributed quotes without borrowing adjacent counts', () => {
  const orig =
    'BERT 原文：“Training of BERT BASE was performed on 4 Cloud TPUs in Pod configuration (16 TPU chips total).” [E1]';
  expect(verifyClaimAgainstSources(orig, [bert], { evidenceIds: [1] }).unverifiedNumbers).toEqual(
    [],
  );
  expect(
    verifyClaimAgainstSources(orig.replace('4 Cloud', '16 Cloud'), [bert], { evidenceIds: [1] })
      .unverifiedNumbers.length,
  ).toBeGreaterThan(0);
});

it('resolves an appendix against a unique selected original and not an ambiguous version', () => {
  const papers = [
    { title: 'Attention Is All You Need', hasBinary: true },
    { title: 'BERT: Pre-training of Deep Bidirectional Transformers', hasBinary: true },
  ];
  const q = '请用检索工具补查 BERT 附录第 13 页，分别列明 BASE 与 LARGE 的设备。';
  expect(namedPagePaper(q, papers)).toBe(papers[1]);
  expect(namedPagePaper(q, [...papers, papers[1]!])).toBeUndefined();
  expect(namedPagePaper('对照两篇论文，' + q, papers)).toBeUndefined();
});
it('keeps physical page checks when one source supports both variants', () => {
  const h = { ...bert, chunk: { ...bert.chunk, pageStart: 13 } };
  const text =
    'BERT 附录第 13 页：BASE 训练使用 4 台 Cloud TPUs（Pod 配置），TPU chips 总数为 16；LARGE 训练使用 16 台 Cloud TPUs，TPU chips 总数为 64 [E1][P.13]。';
  const inspect = (s: string) => verifyClaimAgainstSources(s, [h], { evidenceIds: [1] });
  expect(inspect(text).unverifiedNumbers).toEqual([]);
  expect(inspect(text).unverifiedCitations).toEqual([]);
  expect(inspect(text.replace('P.13', 'P.12')).unverifiedCitations.length).toBeGreaterThan(0);
  expect(inspect(text.replace('为 16', '为 64')).unverifiedNumbers.length).toBeGreaterThan(0);
  expect(
    inspect(
      '原句：Training of BERT LARGE was performed on 16 Cloud TPUs (64 TPU chips total) [E1][P.13]。',
    ).unverifiedNumbers,
  ).toEqual([]);
});

it('permits dimensionless parameter labels but checks each assigned value', () => {
  const title = '（Adam 优化器超参数，无量纲）[E1]';
  const check = (s: string) => verifyClaimAgainstSources(s + title, [adam], { evidenceIds: [1] });
  for (const s of ['β1 = 0.9', 'β2 = 0.98', 'ε = 10⁻⁹'])
    expect(check(s).unverifiedNumbers).toEqual([]);
  for (const s of ['β1 = 0.98', 'β2 = 0.9', 'ε = 10⁻⁸'])
    expect(check(s).unverifiedNumbers.length).toBeGreaterThan(0);
});
it('separates lack of evidence from the assertion that hardware was not used', () => {
  const opts = { evidenceIds: [1], question: '训练用了 512 块 TPU 吗？' };
  const audit = (s: string) => verifyClaimAgainstSources(s, [transformer], opts);
  const result = audit(
    '现有材料未提及 Cloud TPU 数量或 TPU chips 总数，无法确认 512 块 TPU 的说法。',
  );
  expect(result.unverifiedNumbers).toEqual([]);
  expect(result.verifiedNumbers).not.toContain('512');
  expect(audit('未提及使用 512 块 TPU；所给材料不能证实该配置。').unverifiedNumbers).toEqual([]);
  expect(audit('未提及使用 512 块 GPU。').unverifiedNumbers).toContain('512');
  expect(audit('未提及使用 512 块 TPU 的时间。').unverifiedNumbers).toContain('512');
  expect(audit('未使用 512 块 TPU。').unverifiedNumbers).toContain('512');
  expect(audit('无法确认 256 块 TPU 的说法。').unverifiedNumbers).toContain('256');
});

it('reads written GPU counts in the cited passage without inventing a model or a partial count', () => {
  const check = (source: string, reading = '8 块 GPU') =>
    verifyClaimAgainstSources(
      'Transformer 使用 ' + reading + ' [E2]。',
      [transformer, hit('abstract', source)],
      { evidenceIds: [1, 2] },
    );
  const original = 'Our model finished training for 3.5 days on eight GPUs.';
  expect(check(original).unverifiedNumbers).toEqual([]);
  expect(check('We trained with four P100 GPUs.', '4 块 P100 GPU').unverifiedNumbers).toEqual([]);
  for (const other of [
    'We trained on twenty eight GPUs.',
    'We trained on twenty-eight GPUs.',
    'We trained for eight hours on two GPUs.',
    'We trained on eight CPUs.',
    'We did not train on eight GPUs.',
  ])
    expect(check(other).unverifiedNumbers).toContain('8');
  expect(check(original, '8 块 P100 GPU').unverifiedNumbers).toContain('8');
  expect(check(original, '4 块 GPU').unverifiedNumbers).toContain('4');
});

it('binds training qualifiers to the cited BERT configuration, including split PDF lines', () => {
  const hardware =
    'Training of BERT BASE was performed on 4 Cloud TPUs in Pod configuration (16 TPU chips total). 13 Training of BERT was performed\nLARGE\non 16 Cloud TPUs (64 TPU chips total). Each pre-\ntraining took 4 days to complete.';
  const check = (line: string, source = hardware) =>
    verifyClaimAgainstSources(line, [transformer, hit('bert', source)], { evidenceIds: [1, 2] })
      .unverifiedNumbers;
  const large = 'BERT LARGE 预训练使用 16 台 Cloud TPUs（共 64 个 TPU chips）[E2]。';
  const base = 'BERT BASE 使用 4 台 Cloud TPUs（共 16 个 TPU chips）进行训练 [E2]。';
  expect(check(large)).toEqual([]);
  expect(check(base)).toEqual([]);
  expect(check(large.replace('LARGE', 'BASE')).length).toBeGreaterThan(0);
  expect(check(base.replace('16 个', '64 个')).length).toBeGreaterThan(0);
  expect(check(large.replace('E2', 'E1')).length).toBeGreaterThan(0);
  expect(check(large, hardware.split('Each')[0]!).length).toBeGreaterThan(0);
  expect(
    check(base, hardware.replace('Training of BERT BASE', 'Inference of BERT BASE')).length,
  ).toBeGreaterThan(0);
});

it('checks an inline Chinese reading and its English quote against the same device record', () => {
  const eq =
    'BERT Base：使用 4 台 Cloud TPUs（Pod configuration，共 16 个 TPU chips），原文“Training of BERT BASE was performed on 4 Cloud TPUs in Pod configuration (16 TPU chips total).” [E2]';
  const line =
    'BERT Large 使用 16 台 Cloud TPUs（共 64 个 TPU chips），原文：“Training of BERT LARGE was performed on 16 Cloud TPUs (64 TPU chips total).” [E2]';
  const check = (v: string) =>
    verifyClaimAgainstSources(v, [transformer, bert], { evidenceIds: [1, 2] }).unverifiedNumbers;
  expect(check(eq)).toEqual([]);
  expect(check(line)).toEqual([]);
  const attached = line.replace('，原文：', '进行训练：');
  expect(check(attached)).toEqual([]);
  expect(check(eq.replace('，原文', '进行训练：'))).toEqual([]);
  for (const v of [
    attached.replace('64 个', '16 个'),
    attached.replace('16 Cloud', '4 Cloud'),
    attached.replace('E2', 'E1'),
    eq.replace('4 台', '16 台'),
    eq.replace('16 个', '64 个'),
    line.replace('16 Cloud', '64 Cloud'),
    line.replace('E2', 'E1'),
    eq.replace('Base', 'Large'),
    line.replace('was performed', 'was not performed'),
    eq.replace(/“.*”/, '“' + line.split('“')[1]!.split('”')[0] + '”'),
  ])
    expect(check(v).length).toBeGreaterThan(0);
});
it('resolves a cited title stem separately from a machine count and GPU model', () => {
  const paper = { ...transformer, sourceTitle: 'Attention Is All You Need' };
  const other = hit('different', 'Attention was used for 42 hours.');
  const check = (v: string) =>
    verifyClaimAgainstSources(v, [paper, other], { evidenceIds: [1, 2] }).unverifiedNumbers;
  const text = 'Attention 模型使用 1 台机器、8 张 NVIDIA P100 GPU 训练 [E1]。';
  expect(check(text)).toEqual([]);
  for (const s of [
    text.replace('1 台', '8 台'),
    text.replace('8 张', '4 张'),
    text.replace('P100', 'H100'),
    text.replace('E1', 'E2'),
  ])
    expect(check(s).length).toBeGreaterThan(0);
});
