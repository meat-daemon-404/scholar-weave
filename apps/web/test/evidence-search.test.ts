import { expect, it, vi } from 'vitest';
import { searchWithCoverage } from '../src/lib/evidence-search';
import { extractPremiseClaims, verifyClaimAgainstSources } from '@scholarweave/research-engine';
import {
  checkForQuestion,
  completeTableHit,
  directReadout,
  comparisonEvidence,
  focusedAnswer,
} from '../src/lib/inspect-paper';
import type { WorkspacePaper } from '../src/lib/workspace-store';

const hit = (paperId: string, id: string, text: string) => ({
  score: 1,
  matchedTerms: ['test'],
  chunk: {
    id,
    paperId,
    text,
    section: 'Results',
    chapter: 'Results',
    chunkIndex: 0,
    hasMath: false,
    pageStart: 1,
    pageEnd: 1,
  },
});
it('covers a second selected document when one long paper fills the first page of results', () => {
  const first = Array.from({ length: 16 }, (_, i) => hit('a', 'a' + i, 'method'));
  const search = vi.fn((_q: string, _n: number, id?: string) =>
    id === 'b' ? [hit('b', 'b1', 'method')] : first,
  );
  const { hits, trace } = searchWithCoverage('比较 method 差异', ['a', 'b'], search);
  expect(hits.slice(0, 2).map((r) => r.chunk.paperId)).toEqual(['a', 'b']);
  expect(hits).toHaveLength(16);
  expect(trace).toContain('2 / 2');
  expect(search).toHaveBeenCalledTimes(2);
});
it('rephrases an unsupported premise without asserting the suggested quantity or losing selection', () => {
  const search = vi.fn((q: string) => (q.startsWith('hardware') ? [hit('a', 'a1', '8 GPUs')] : []));
  expect(searchWithCoverage('512 TPU?', [], search).hits).toEqual([]);
  expect(search).not.toHaveBeenCalled();
  const { hits, trace } = searchWithCoverage('512 TPU?', ['a'], search);
  expect(hits[0]?.chunk.text).toBe('8 GPUs');
  expect(trace).toContain('补查');
  expect(trace).not.toContain('512');
});
it('does not attach an unrelated conflict to a question on a different metric', () => {
  const input = {
    source: 'upload',
    id: 'a',
    hasBinary: true,
    pages: [
      { num: 1, text: 'Abstract\nAccuracy 91%.' },
      { num: 3, text: 'Results\nAccuracy 88%.' },
    ],
  } as WorkspacePaper;
  expect(checkForQuestion(input, 'Is the accuracy consistent?')?.groups).toHaveLength(1);
  expect(checkForQuestion(input, '样本量是否一致？')).toBeUndefined();
});

const training = [
  hit(
    'a',
    'a1',
    'Our hidden size is 512. We trained on 8 NVIDIA P100 GPUs. The base models ran for 12 hours. Our big model ran for 3.5 days.',
  ),
];
it('binds the accelerator class and model to the count even with a Chinese classifier', () => {
  for (const goal of ['512 块 TPU', '8 张 TPU', '8 台 H100 GPUs']) {
    expect(extractPremiseClaims(goal)).toBe(goal);
    expect(verifyClaimAgainstSources(goal, training).unverifiedNumbers).toContain(
      goal.split(' ')[0],
    );
  }
  for (const goal of ['8 张 GPU', '8 张 P100 GPU', '8 NVIDIA P100 GPUs']) {
    expect(verifyClaimAgainstSources(goal, training).unverifiedNumbers).toEqual([]);
  }
});
it('does not assign the base training time to the big model', () => {
  const readout = directReadout('请核对 512 块 TPU 训练', training, ['512']);
  expect(readout?.missing).toEqual(['512 TPU']);
  expect(readout?.items.map((row) => row.value)).toEqual(['8 NVIDIA P100 GPUs']);
  expect(directReadout('大模型训练时长', training, [])?.items.map((row) => row.value)).toEqual([
    '8 NVIDIA P100 GPUs',
    '3.5 days',
  ]);
});

it('retrieves introductions for model names across the selected English PDFs, without manufacturing missing evidence', () => {
  const papers = [
    hit('a', 'a1', 'We propose a new architecture called Aster.'),
    hit('b', 'b1', 'We introduce a model named Birch.'),
    hit('x', 'x1', 'We present an unrelated model.'),
  ];
  const result = searchWithCoverage('比较这两篇论文分别研究的模型名称。', ['a', 'b'], (q) =>
    q.includes('abstract') ? papers : [],
  );
  expect(result.hits.map((h) => h.chunk.id)).toEqual(['a1', 'b1']);
  expect(result.trace).toContain('2 / 2');
});

it('fills missing goal/document pairs and reports actual visible evidence only', () => {
  const first = hit('a', '1', 'Test accuracy 87%.');
  const search = vi.fn((q: string, k: number, id?: string) => {
    if (!id) return [first, hit('bad', 'x', 'latency accuracy')];
    return [
      hit('bad', 'b', 'latency 2 ms.'),
      ...(q.includes('latency') ? [hit(id, '2', 'Latency 4 ms.')] : []),
    ];
  });
  const { hits, trace } = searchWithCoverage('比较两篇的准确率和延迟', ['a', 'b'], search);
  expect(hits).toHaveLength(3);
  expect(hits.map((h) => h.chunk.paperId)).not.toContain('bad');
  expect(trace).toMatch(/准确率：E\d，1 篇待补证/);
  expect(trace).toMatch(/延迟：E\d、E\d/);
  expect(search).toHaveBeenCalledTimes(4);
});
it('does not count matches in an omitted tail or exceed the local search budget', () => {
  const s = vi.fn(() => [hit('p0', 'r', 'x'.repeat(1200) + ' accuracy latency')]);
  const { hits, trace } = searchWithCoverage(
    '比较准确率与延迟',
    Array.from({ length: 20 }, (_, i) => 'p' + i),
    s,
  );
  expect(hits).toEqual([]);
  expect(trace).toContain('20 篇待补证');
  expect(s).toHaveBeenCalledTimes(13);
});

it('shares twelve probes across both axes even when the first metric is missing everywhere', () => {
  const ids = Array.from({ length: 12 }, (_, i) => 'paper-' + i);
  const probes: { goal: string; id: string }[] = [];
  const result = searchWithCoverage('比较各篇准确率、召回率与延迟', ids, (q, _n, id) => {
    if (!id) return [];
    const goal = q.split(' ')[0]!;
    probes.push({ goal, id });
    return goal === 'accuracy'
      ? []
      : [hit(id, goal, goal === 'recall' ? 'Recall 79%.' : 'Latency 8 ms.')];
  });
  expect(probes).toHaveLength(12);
  expect(new Set(probes.map((p) => p.id)).size).toBe(12);
  expect(
    ['accuracy', 'recall', 'inference'].map((g) => probes.filter((p) => p.goal === g).length),
  ).toEqual([4, 4, 4]);
  expect(result.trace).toMatch(/召回率：E\d/);
  expect(result.trace).toMatch(/延迟：E\d/);
  expect(result.trace).toContain('准确率：未命中，12 篇待补证');
});
it('does not turn negative mentions into reported results or stop a later local lookup', () => {
  const initial = hit('a', '0', 'Accuracy was 89%. Recall was not reported. 未评估延迟。');
  const s = vi.fn((q: string) =>
    q.startsWith('recall') ? [hit('a', '1', 'The held-out recall was 77%.')] : [initial],
  );
  const result = searchWithCoverage('核对准确率、召回率、延迟', ['a'], s);
  expect(result.hits.map((h) => h.chunk.id)).toEqual(['0', '1']);
  expect(result.trace).toContain('准确率：E1');
  expect(result.trace).toContain('召回率：E2');
  expect(result.trace).toContain('延迟：未命中');
  expect(result.trace).toContain('缺报线索 E1');
});
it('respects the evidence boundary for one goal and keeps local keys separate across papers', () => {
  const list = [
    hit('a', 'row', 'x'.repeat(1160) + ' Accuracy 97%.'),
    hit('b', 'row', 'Accuracy 80%.'),
    hit('other', 'z', 'Accuracy 99%.'),
  ];
  const { hits, trace } = searchWithCoverage('比较准确率', ['a', 'b'], () => list);
  expect(hits.map((h) => h.chunk.paperId)).toEqual(['b']);
  expect(trace).toContain('1 / 2');
  const generic = searchWithCoverage('比较方法', ['a', 'b'], () => list);
  expect(generic.hits.map((h) => h.chunk.paperId)).toEqual(['a', 'b']);
});
it('does not ask about TPUs in output, or treat inaccuracy and imprecision as metric records', () => {
  const s = () => [
    hit('a', 'r', 'Output inaccuracy and imprecision were discussed. Latency was 6 ms.'),
  ];
  const { trace } = searchWithCoverage(
    'Compare output accuracy, precision and latency',
    ['a', 'b'],
    s,
  );
  expect(trace).not.toContain('训练设备');
  expect(trace).toContain('准确率：未命中');
  expect(trace).toContain('精确率：未命中');
});
it('keeps the first five requested goals rather than rule registration order', () => {
  const { trace } = searchWithCoverage(
    '检查延迟、F1、精确率、召回率、准确率、样本量',
    ['a'],
    () => [],
  );
  expect(trace).toContain('延迟：未命中');
  expect(trace).not.toContain('样本量：未命中');
  expect(trace).toContain('拆分');
});

it('keeps a new goal visible even when many papers already have the first metric', () => {
  const ids = ['a', 'b', 'c', 'd', 'e'];
  const initial = [
    ...ids.map((id) => hit(id, '1', 'Accuracy 82%.')),
    hit('a', '2', 'Latency 9 ms.'),
  ];
  const plan = searchWithCoverage('比较每篇论文的准确率与延迟', ids, (_q, _k, id) =>
    id ? [] : initial,
  );
  expect(plan.trace).toMatch(/延迟：E[1-5]/);
  expect(plan.hits.slice(0, 5).map((h) => h.chunk.text)).toContain('Latency 9 ms.');
});
it.each([
  'We did not report precision or recall.',
  'Precision and recall were not reported.',
  '精确率和召回率均未提供。',
  '没有报告精确率和召回率。',
])('does not convert a coordinated gap into a second measurement: %s', (text) => {
  const plan = searchWithCoverage('核对精确率与召回率', ['a'], () => [hit('a', 'a', text)]);
  expect(plan.trace).toContain('精确率：未命中');
  expect(plan.trace).toContain('召回率：未命中');
});
it('keeps affirmative readings separate from negative mentions in the same sentence', () => {
  const plan = searchWithCoverage('核对精确率与召回率', ['a'], () => [
    hit('a', 'a', 'Precision was 83% but recall was not measured.'),
  ]);
  expect(plan.trace).toContain('精确率：E1');
  expect(plan.trace).toContain('召回率：未命中');
});

it('uses spare local budget for a later paper instead of treating the first twelve IDs as a hard boundary', () => {
  const ids = Array.from({ length: 13 }, (_, i) => 'p' + i);
  const initial = ids.slice(0, 12).map((id) => hit(id, 'r', 'Accuracy 78%. Recall 83%.'));
  const probes: string[] = [];
  searchWithCoverage('比较准确率和召回率', ids, (_q, _k, id) => {
    if (!id) return initial;
    probes.push(id);
    return [hit(id, 'r', 'Accuracy 91%. Recall 89%.')];
  });
  expect(probes).toEqual(['p12']);
});
it('does not turn a negative noun into missing data or treat missed thresholds as results', () => {
  const list = [
    hit('a', 'a', 'No change in accuracy was seen. The model did not reach 89% recall.'),
  ];
  const { trace } = searchWithCoverage('核对准确率和召回率', ['a'], () => list);
  expect(trace).toContain('准确率：E1');
  expect(trace).toContain('召回率：未命中');
});

it('separates a literal numeric occurrence from evidence supporting a premise', () => {
  const lookalikes = '173% -73% −73% 7.73% 73.1% 1,073% 1e73% x73% [73%]';
  const wrong = hit('other', 'o', lookalikes);
  const line = 'Model A accuracy was 73%.';
  const source = hit('one', 'a', 'Results\n' + line);
  const context = directReadout('Model B 73%', [wrong, source], ['73%'], ['73%']);
  expect(context?.missing).toEqual(['73%']);
  expect(context?.items).toEqual([]);
  expect(context?.context).toMatchObject({
    sourceIndex: 2,
    target: { paperId: 'one', anchorLine: line, snippet: '73%', page: 1 },
  });
  expect(directReadout('Model B 73%', [wrong], ['73%'], ['73%'])?.context).toBeUndefined();
  expect(directReadout('Model B 73', [source], ['73'], ['73'])?.context).toBeUndefined();
  expect(
    directReadout('citation [73]', [hit('one', 'b', 'score 73')], ['73'])?.context,
  ).toBeUndefined();
  const ambiguous = hit('one', 'c', '73% vs 73');
  expect(directReadout('Model B 73', [ambiguous], ['73'], ['73'])?.context).toBeUndefined();
  const multiPage = { ...source, chunk: { ...source.chunk, pageEnd: 2 } };
  expect(directReadout('Model B 73%', [multiPage], ['73%'], ['73%'])?.context).toBeUndefined();
});

it('uses the exact subject to open a group without reordering or removing any evidence', () => {
  const input = {
    source: 'upload',
    id: 'group-focus',
    hasBinary: true,
    pageCount: 2,
    pages: [
      {
        num: 1,
        text: 'Abstract\nModel A accuracy was 72%.\nModel B accuracy was 81%.\nModel B2 accuracy was 87%.',
      },
      {
        num: 2,
        text: 'Results\nModel A accuracy was 73%.\nModel B accuracy was 81%.\nModel B2 accuracy was 86%.',
      },
    ],
  } as WorkspacePaper;
  const groups = checkForQuestion(input, 'Accuracy?')!.groups;
  expect(groups).toHaveLength(3);
  for (const question of [
    'Model B accuracy was 73%?',
    '模型Ｂ的准确率是多少？',
    'model b accuracy',
  ]) {
    const check = checkForQuestion(input, question)!;
    expect(check.groups).toEqual(groups);
    expect(check.questionFocus?.matches).toEqual([groups.findIndex((g) => g.scope === 'model b')]);
  }
  expect(checkForQuestion(input, 'Model B2 accuracy')?.questionFocus?.matches).toEqual([
    groups.findIndex((g) => g.scope === 'model b2'),
  ]);
  expect(checkForQuestion(input, 'Method B accuracy')?.questionFocus?.matches).toEqual([]);
  expect(
    checkForQuestion(input, 'Model B and Model A accuracy')?.questionFocus?.subjects,
  ).toHaveLength(2);
  expect(checkForQuestion(input, '模型B和A的准确率')?.questionFocus?.subjects).toHaveLength(2);
  expect(
    checkForQuestion(input, 'What accuracy did the model achieve?')?.questionFocus,
  ).toBeUndefined();
});

it('only discounts a rejected premise when the same named model has consistent direct evidence', () => {
  const question = 'Model B accuracy was 73%?';
  const paper = {
    id: 'control',
    hasBinary: true,
    pageCount: 2,
    pages: ['Abstract', 'Results'].map((name, i) => ({
      num: i + 1,
      text: name + '\nModel B accuracy was 81%.',
    })),
  } as WorkspacePaper;
  const group = comparisonEvidence([paper], question)!.group!;
  expect(focusedAnswer('Model B 的准确率为 81% [E1]，并非 73%。', question, group).text).toBe(
    'Model B 的准确率为 81% [E1]。',
  );
  for (const text of [
    'Model B 的准确率为 81%，并非 77% [E1]。',
    'Model B 的准确率为 81%，另有 73% [E1]。',
    'Model B 的准确率为 81%，不是 73% 或 93% [E1]。',
    'Model B 的准确率为 79%，并非 73% [E1]。',
    'Model B 的准确率为 81%，并非 73%。',
    'Model B 的准确率为 81%，而 Model A 并非 73% [E1]。',
  ]) {
    expect(focusedAnswer(text, question, group).text).toBe(text);
  }
  const badRef = focusedAnswer('Model B 的准确率 81%，并非 73% [E9]。', question, group);
  expect(
    verifyClaimAgainstSources(badRef.text, comparisonEvidence([paper], question)!.hits)
      .unverifiedCitations,
  ).toContain('[E9]');
  expect(focusedAnswer('Model A accuracy 81% [E1].', question, group).wrongSubject).toBe(true);
  expect(comparisonEvidence([paper], 'Model X accuracy?')).toBeUndefined();
  expect(comparisonEvidence([paper], 'Model B and Model C accuracy?')).toBeUndefined();
});

it('requires the requested direction and metric in visible evidence, without filling empty slots', () => {
  const pool = [
    hit('p', '1', 'WMT English-to-German training took three days.'),
    hit('p', '2', 'English-to-French BLEU 30.1.'),
    hit('p', '3', 'Denoising score matching.'),
    hit('p', '4', 'x'.repeat(1151) + ' EN-DE BLEU 23'),
    hit('other', '5', 'EN-DE BLEU 50.'),
  ];
  const lookup = (q: string) =>
    q.startsWith('English') ? [...pool, hit('p', '6', 'EN-DE BLEU 27.2')] : pool;
  const r = searchWithCoverage('英译德的 BLEU 分数是多少？', ['p'], lookup);
  expect(r.hits.map((h) => h.chunk.id)).toEqual(['6']);
  expect(searchWithCoverage('英译德 BLEU', ['p'], () => pool).hits).toHaveLength(0);
  expect(searchWithCoverage('英译法 BLEU', ['p'], () => pool).hits.map((h) => h.chunk.id)).toEqual([
    '2',
  ]);
});
it('only keeps relevant metric passages for a single task including missing reports', () => {
  const pool = [
    hit('p', '1', 'Introduction.'),
    hit('p', '2', 'We did not report recall.'),
    hit('p', '3', 'Recall 65%.'),
    hit('p', '4', 'Precision 82%.'),
  ];
  expect(searchWithCoverage('查召回率', ['p'], () => pool).hits.map((h) => h.chunk.id)).toEqual([
    '3',
    '2',
  ]);
});

it('keeps the literal score sentence but retains context for training questions and conditional results', () => {
  const score = 'Our large model achieves 32.7 BLEU on English-to-German.';
  const context = 'We trained on 2 million sentence pairs. ';
  const q = '英译德的 BLEU 分数是多少？';
  const search = (query: string, text: string) =>
    searchWithCoverage(query, ['p'], () => [hit('p', 'r', text)]).hits[0]?.chunk.text;
  expect(search(q, context + score)).toBe(score);
  expect(search(q + '训练数据集多大？', context + score)).toBe(context + score);
  expect(search(q, 'We trained only on test labels. ' + score)).toBe(
    'We trained only on test labels. ' + score,
  );
});

it('fills architecture gaps by paper and field, without using decoder counts for an encoder', () => {
  const unrelated = hit('other', 'z', 'Our encoder uses 12 layers and 16 attention heads.');
  const model = hit(
    'a',
    'A',
    'Model BASE (L=12, H=768, A=12) and Model LARGE (L=24, H=1024, A=16).',
  );
  const layers = hit('b', 'l', 'The encoder is composed of a stack of N = 7 identical layers.');
  const heads = hit('b', 'h', 'We employ h = 9 parallel attention layers, or heads.');
  const search = vi.fn((_q: string, _n: number, id?: string) =>
    id === 'b'
      ? [unrelated, layers, heads]
      : [model, hit('b', 'bad', 'The decoder is composed of a stack of N = 6 identical layers.')],
  );
  const plan = searchWithCoverage(
    '比较两篇的编码器层数和注意力头数，区分 Base 和 Large。',
    ['a', 'b'],
    search,
  );
  expect(plan.goals?.rows.map((r) => [r.name, r.missing])).toEqual([
    ['编码器层数', 0],
    ['注意力头数', 0],
  ]);
  expect(plan.hits.map((h) => h.chunk.id).sort()).toEqual(['A', 'h', 'l']);
  for (const question of [
    '两篇的编码器各有几层，用几个注意力头？',
    '这两篇编码器分别包含多少层，各有几个注意力头？',
  ]) {
    expect(searchWithCoverage(question, ['a', 'b'], search).goals?.rows.map((r) => r.name)).toEqual(
      ['编码器层数', '注意力头数'],
    );
  }
  const missing = searchWithCoverage('两篇论文各有多少个注意力头？', ['a', 'b'], () => [model]);
  expect(missing.goals?.rows[0]?.missingIds).toEqual(['b']);
});

it('keeps unstructured comparisons balanced even when the global ranking is dominated by one paper', () => {
  const group = (id: string) =>
    Array.from({ length: 16 }, (_, i) => hit(id, id + i, 'inference pipeline'));
  const result = searchWithCoverage('对比两篇的推断流程', ['one', 'two'], (_q, n, id) =>
    group(id ?? 'one').slice(0, n),
  );
  expect(new Set(result.hits.slice(0, 4).map((h) => h.chunk.paperId))).toEqual(
    new Set(['one', 'two']),
  );
  expect(result.hits.slice(0, 4).filter((h) => h.chunk.paperId === 'two')).toHaveLength(2);
});

it('recovers only adjacent rows on the same original page and validates their bilingual order', () => {
  const start =
    'Table 5: Model results\nBLEU Training Cost (FLOPs)\nModel\nEN-FR EN-DE EN-FR EN-DE\nOther [5] 24.6 33.2 2.3 · 10 19';
  const table =
    start + '\nVega (base model) 33.1 21.0 1.3 · 10 19\nVega (big) 35.7 23.9 1.4 · 10 19';
  const h = hit('p', 'p1', start);
  const extend = (text: string) =>
    completeTableHit(h, {
      id: 'p',
      hasBinary: true,
      pages: [
        { num: 1, text },
        { num: 2, text: 'Next 39.9 11.4' },
      ],
    } as WorkspacePaper);
  const full = extend(table + '\nResults and Discussion\nOrion 19.5 20.0');
  expect(full.chunk.text).toBe(table);
  expect(extend(start)).toBe(h);
  expect(extend(table + '\n' + table)).toBe(h);
  const verify = (score: string, src = full) =>
    verifyClaimAgainstSources('表 5 Vega (big) 英译法 BLEU = ' + score + ' [E1]', [src], {
      evidenceIds: [1],
    });
  expect(verify('35.7').issues).toEqual([]);
  for (const n of ['23.9', '33.2', '33.1', '1.4'])
    expect(verify(n).issues?.length, n).toBeGreaterThan(0);
  expect(
    verify('35.7', hit('p', 'p2', table.replace('EN-FR EN-DE', 'EN-DE EN-FR'))).issues?.length,
  ).toBeGreaterThan(0);
});

it('includes the exact preceding translation direction in a wrapped score with a separate table and body', () => {
  const passage =
    'On the WMT 2014 English-to-French translation task,\nour model establishes a new single-model state-of-the-art BLEU score of 41.8 after';
  const pdf = {
    id: 'wrapped',
    hasBinary: true,
    pageCount: 2,
    pages: [
      {
        num: 1,
        text: 'Abstract\nA different sentence. ' + passage + '\ntraining for several days.',
      },
      {
        num: 2,
        text: 'Table 2: newstest2014\nBLEU\nModel EN-DE EN-FR\nTransformer (base) 27.3 38.1\nTransformer (big) 28.4 41.8\n6.1 Machine Translation\nOn the WMT 2014 English-to-French translation task, our big model achieves a BLEU score of 41.0.',
      },
    ],
  } as WorkspacePaper;
  const result = comparisonEvidence([pdf], '英译法 BLEU 摘要、表 2 和正文各是多少？')!;
  expect(result.hits[0]!.chunk.text).toBe(passage);
  expect(result.group!.differs).toBe(true);
  const check = (s: string) =>
    verifyClaimAgainstSources(s + ' BLEU = 41.8 [E1]', result.hits, { evidenceIds: [1, 2, 3] });
  expect(check('摘要中的英译法').issues).toEqual([]);
  expect(check('摘要中的英译德').issues?.length).toBeGreaterThan(0);
});
