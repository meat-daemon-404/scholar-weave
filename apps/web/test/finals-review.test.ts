import { catalogueHit } from '../shared/arxiv-receipt';
import { arxivQueries } from '../functions/api/research/_shared';
import { expect, it } from 'vitest';
import {
  scanConsistency,
  hierarchicalChunk,
  verifyClaimAgainstSources,
} from '@scholarweave/research-engine';
import { isPaperComparison } from '../src/lib/evidence-search';
const hits = ['1706.03762v7', '1706.03762v1', '2301.01234v2'].map((id) => ({
  chunk: hierarchicalChunk(
    'arxiv-' + id,
    'Our model achieves 28.4 BLEU on WMT 2014 English-to-German.',
  )[0]!,
  score: 0,
  matchedTerms: [],
}));
const check = (text: string) => verifyClaimAgainstSources(text, hits, { evidenceIds: [1, 2, 3] });
it('matches manuscript identifiers against the cited document and still checks readings', () => {
  const a = check('1706.03762v7 的英译德 BLEU 为 28.4 [E1]；现有材料无法确定原因。');
  expect(a.unverifiedNumbers).toEqual([]);
  expect(a.unverifiedCitations).toEqual([]);
  expect(
    check(
      '1706.03762v1 中，WMT 2014 英译德 BLEU 为 28.4 [E2]\n1706.03762v7 中，WMT 2014 英译德 BLEU 为 28.4 [E1]',
    ).issues,
  ).toEqual([]);
  expect(check('arXiv:1706.03762v7 英译德 28.9 BLEU [E1]').unverifiedNumbers).toContain('28.9');
  expect(check('准确率为 1706.03762 [E1]').unverifiedNumbers).toContain('1706.03762');
});
it.each(['1706.03762v1', 'arXiv:2301.01234v2', 'arXiv:2301.01234', 'arXiv:2000.00001v7'])(
  'flags a mismatched work %s even when the score exists',
  (id) => {
    expect(check(id + ' 英译德 28.4 BLEU [E1]').unverifiedCitations.length).toBeGreaterThan(0);
  },
);
it.each([
  ['training', 'inference', 'conditions'],
  ['training', 'training', 'different'],
  ['pre-training', 'fine-tuning', 'conditions'],
  ['inference', 'serving', 'conditions'],
  ['training', '', 'uncertain'],
])('checks latency phase %s versus %s', (a, b, status) => {
  const groups = scanConsistency(
    [a, b].map((phase, i) => ({
      num: i + 1,
      text:
        (i ? '3. Results' : 'Abstract') +
        '\nModel T had a ' +
        phase +
        ' latency of ' +
        (i ? 7 : 21) +
        ' ms.',
      lines: [],
    })),
  ).groups;
  const g = groups.find((g) => g.records.length === 2);
  if (status === 'different') expect(g?.differs).toBe(true);
  else expect(g?.status).toBe(status);
});
it('separates multiple metrics from a comparison of papers', () => {
  const ids = ['p1', 'p2', 'p3'];
  expect(isPaperComparison('分别查证英译德 BLEU、训练所用 GPU 数量、总耗电量。', ids)).toBe(false);
  expect(isPaperComparison('两篇论文的准确率分别是多少？', ids)).toBe(true);
  expect(isPaperComparison('对照 v1 和 v7 的性能', ids)).toBe(true);
});

it('uses title and id lookups without changing ordinary topic queries', () => {
  const queries = arxivQueries('Learning from Incomplete Observations', 4).map(
    (url) => new URL(url).searchParams,
  );
  expect(queries.map((q) => q.get('search_query'))).toEqual([
    'ti:"Learning from Incomplete Observations"',
    'all:Learning from Incomplete Observations',
  ]);
  expect(arxivQueries('transformer attention', 4)).toHaveLength(1);
  expect(new URL(arxivQueries('arXiv:2011.01234v3', 5)[0]!).searchParams.get('id_list')).toBe(
    '2011.01234v3',
  );
});

it('separates a catalogue hit from related papers and malformed references', () => {
  const row = '1. [arXiv:1706.03762v7] (2017) Attention Is All You Need — We propose';
  expect(catalogueHit(row, '查找 Attention is All you need')?.exact).toBe(true);
  expect(catalogueHit(row, '查找 Efficient Attention')?.exact).toBe(false);
  expect(catalogueHit(row.replace('1706.03762v7', 'unknown'), 'query')).toBeUndefined();
  expect(catalogueHit('No arXiv papers found.\n' + row, 'query')).toBeUndefined();
});
