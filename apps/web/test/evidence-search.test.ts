import { expect, it, vi } from 'vitest';
import { searchWithCoverage } from '../src/lib/evidence-search';
import { extractPremiseClaims, verifyClaimAgainstSources } from '@scholarweave/research-engine';
import { checkForQuestion, directReadout } from '../src/lib/inspect-paper';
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
