import { describe, expect, it } from 'vitest';
import {
  DEMO_PAPER_V7,
  extractPremiseClaims,
  hierarchicalChunk,
  searchChunks,
  verifyClaimAgainstSources,
} from '../src/index';

const hits = searchChunks(hierarchicalChunk(DEMO_PAPER_V7.id, DEMO_PAPER_V7.text), 'WMT BLEU');
const verify = (claim: string, sources = hits) =>
  verifyClaimAgainstSources(claim, sources).unverifiedNumbers;

describe('quantitative evidence', () => {
  it('does not mistake the fraction of a decimal for a model or paper identifier', () => {
    for (const q of [
      'Transformer 在 WMT 2014 取得了 3.5 BLEU 吗？',
      '训练了 3.5 天吗？',
      '有效率 0.8%',
      '差值 -3.5 BLEU',
      'BLEU score of 3.',
    ]) {
      expect(extractPremiseClaims(q)).toBe(q);
    }
    for (const q of ['WMT 2014', 'Compare GPT-3.5 with 1706.03762v7', 'https://example.org/3.5']) {
      expect(extractPremiseClaims(q)).toBeUndefined();
    }
  });

  it('matches the actual unit, not another metric elsewhere in the same excerpt', () => {
    expect(verify('Transformer 在 WMT 2014 训练了 3.5 天吗？')).toEqual([]);
    expect(verify('Transformer training for 3.5 days on 8 P100 GPUs.')).toEqual([]);
    expect(verify('Transformer 在 WMT 2014 取得了 3.5 BLEU 吗？')).toEqual(['3.5']);
    expect(verify('Transformer training for 28.4 days on 8 P100 GPUs.')).toEqual(['28.4']);
  });

  it('binds each score to the requested translation direction in its own clause', () => {
    for (const language of ['英译德', '英德翻译', 'English-to-German', 'EN→DE']) {
      expect(verify(language + ' 28.4 BLEU')).toEqual([]);
      expect(verify(language + ' 41.8 BLEU')).toEqual(['41.8']);
    }
    for (const language of ['英译法', '英语到法语', 'English to French', 'english-to-french']) {
      expect(verify(language + ' 41.8 BLEU')).toEqual([]);
      expect(verify(language + ' 28.4 BLEU')).toEqual(['28.4']);
    }
    expect(verify('For English-to-French, it scored 28.4 BLEU.')).toEqual(['28.4']);
    expect(verify('英译德任务上，取得了 28.4 BLEU。')).toEqual([]);
    expect(verify('英译法任务上，取得了 28.4 BLEU。')).toEqual(['28.4']);
    expect(verify('英译法 BLEU 得分是 3.5')).toEqual(['3.5']);
    expect(verify('德译英 28.4 BLEU')).toEqual(['28.4']);
    expect(verify('英译法 28.4 BLEU，英译德 41.8 BLEU。')).toEqual(['28.4', '41.8']);
  });

  it('checks both ordered translation scores before a quoted source independently', () => {
    const quote =
      '：“Our big Transformer model achieves 28.4 BLEU on WMT 2014 English-to-German and 41.8 BLEU on WMT 2014 English-to-French…” [E1]。';
    const stem = '原文将英译德与英译法列为两个并列的翻译方向，并分别报告 ';
    expect(verify(stem + '28.4 BLEU 与 41.8 BLEU' + quote)).toEqual([]);
    expect(verify(stem + '41.8 BLEU 与 28.4 BLEU' + quote)).toEqual(['41.8', '28.4']);
    expect(verify('英译德 28.4 BLEU 与英译法 41.8 BLEU [E1]。')).toEqual([]);
    expect(verify('英译德 41.8 BLEU 与英译法 28.4 BLEU [E1]。')).toEqual(['41.8', '28.4']);
    expect(verify('英译法 28.4 BLEU' + quote)).toEqual(['28.4']);
  });

  it('keeps prefix scores, numeric boundaries and named measurements distinct', () => {
    const source = searchChunks(
      hierarchicalChunk(
        'trial',
        'English-to-German BLEU score of 26.8 after 3.2 days. A baseline of 13.2 BLEU.',
      ),
      'BLEU',
    );
    expect(verify('英译德 26.8 BLEU', source)).toEqual([]);
    expect(verify('BLEU score of 26.8.', source)).toEqual([]);
    expect(verify('3.2 BLEU', source)).toEqual(['3.2']);
    expect(verify('BLEU score of 3.2.', source)).toEqual(['3.2']);
    expect(verify('26.8 BLEU on English-to-French.', source)).toEqual(['26.8']);
    expect(verify('3.2 天', source)).toEqual([]);
  });

  it('distinguishes a task introduction from a separate heading or a previous sentence', () => {
    const scoped = (text: string, section = '') =>
      searchChunks(hierarchicalChunk('trial', text), 'BLEU').map((hit) => ({
        ...hit,
        chunk: { ...hit.chunk, section },
      }));
    const intro = scoped(
      'On the WMT 2014 English-to-German translation task, we achieved a BLEU score of 26.8.',
    );
    expect(verify('英译德 26.8 BLEU', intro)).toEqual([]);
    expect(verify('英译法 26.8 BLEU', intro)).toEqual(['26.8']);
    const heading = scoped('26.8 BLEU on English-to-French.', 'English-to-German');
    expect(verify('English-to-German 26.8 BLEU', heading)).toEqual(['26.8']);
    expect(verify('英译法 26.8 BLEU', heading)).toEqual([]);
    expect(verify('英译德 26.8 BLEU', scoped('English-to-German. We scored 26.8 BLEU.'))).toEqual([
      '26.8',
    ]);
    expect(verify('BLEU score of 3.', scoped('3 days after a score of 26.8 BLEU.'))).toEqual(['3']);
  });

  it('cannot borrow a direction, score or version from another eligible hit', () => {
    const papers = [
      ...searchChunks(hierarchicalChunk('test-v1', '英译德得到 17.6 BLEU。'), 'BLEU'),
      ...searchChunks(hierarchicalChunk('test-v7', 'English-to-French scored 17.6 BLEU.'), 'BLEU'),
    ];
    const scoped = (claim: string) =>
      verifyClaimAgainstSources(claim, papers, { evidenceIds: [2, 8] });
    expect(scoped('English-to-German scored 17.6 BLEU [E2]').unverifiedNumbers).toEqual([]);
    expect(scoped('英译法 17.6 BLEU [E8]').unverifiedNumbers).toEqual([]);
    for (const claim of ['英译法 17.6 BLEU [E2]', '英译德 17.6 BLEU [E8]', 'v1 英译法 17.6 BLEU']) {
      expect(scoped(claim).unverifiedNumbers).toEqual(['17.6']);
      expect(scoped(claim).verdict).toBe('unverified');
    }
    expect(scoped('英译德 17.6 BLEU [E2]，英译法 17.6 BLEU [E8]。').unverifiedNumbers).toEqual([]);
    expect(scoped('英译德 17.6 BLEU [E8]，英译法 17.6 BLEU [E2]。').unverifiedNumbers).toEqual([
      '17.6',
    ]);
    expect(scoped('英译法 17.6 BLEU [E1]').unverifiedCitations).toContain('[E1]');
  });
});

it('checks the named bilingual metric even when the same numeral is present under the other metric', () => {
  const sources = [
    ...searchChunks(
      hierarchicalChunk('a', 'Accuracy was 87%. Recall was not reported.'),
      'Accuracy',
    ),
    ...searchChunks(hierarchicalChunk('b', 'The system reached 87% recall.'), 'recall'),
  ];
  const check = (claim: string) =>
    verifyClaimAgainstSources(claim, sources, { evidenceIds: [3, 7] }).unverifiedNumbers;
  expect(check('准确率为 87% [E3]。')).toEqual([]);
  expect(check('召回率为 87% [E7]。')).toEqual([]);
  expect(check('召回率为 87% [E3]。')).toEqual(['87%']);
  expect(check('准确率为 87% [E7]。')).toEqual(['87%']);
  expect(check('精确率为 87% [E7]。')).toEqual(['87%']);
});
it.each([
  ['模型召回率为 91%。', 'Accuracy was 91% [E1].'],
  ['The latency was 83 ms.', '吞吐量为 83 ms [E1]。'],
  ['The recall was not 94%.', '召回率为 94% [E1]。'],
  ['准确率并非 75%。', 'Accuracy was 75% [E1].'],
])('does not use a different or explicitly negated measure as support: %s', (text, claim) => {
  const corpus = hierarchicalChunk('sample', text);
  const source = corpus.map((chunk) => ({ chunk, score: 1, matchedTerms: [] }));
  expect(
    verifyClaimAgainstSources(claim, source, { evidenceIds: [1] }).unverifiedNumbers.length,
  ).toBeGreaterThan(0);
});

it.each([
  ['We did not reach 87% accuracy.', '87% accuracy [E1]'],
  ['The model did not achieve 87% recall.', '召回率为 87% [E1]。'],
  ['本研究未达到 87% 准确率。', '87% 准确率 [E1]'],
])(
  'does not turn an explicitly missed target into support by clipping the original: %s',
  (text, claim) => {
    const hits = hierarchicalChunk('test', text).map((chunk) => ({
      chunk,
      score: 1,
      matchedTerms: [],
    }));
    expect(
      verifyClaimAgainstSources(claim, hits, { evidenceIds: [1] }).unverifiedNumbers,
    ).toContain('87%');
    expect(
      verifyClaimAgainstSources(text + ' [E1]', hits, { evidenceIds: [1] }).unverifiedNumbers,
    ).toEqual([]);
  },
);
it('does not let an unrelated same-language paper veto a correctly cited translated metric', () => {
  const hits = [
    ...hierarchicalChunk('en', 'Accuracy was 70%.'),
    ...hierarchicalChunk('zh', '准确率为 83%。'),
  ].map((chunk) => ({ chunk, score: 1, matchedTerms: [] }));
  expect(
    verifyClaimAgainstSources('Accuracy was 83% [E2].', hits, { evidenceIds: [1, 2] })
      .unverifiedNumbers,
  ).toEqual([]);
});
