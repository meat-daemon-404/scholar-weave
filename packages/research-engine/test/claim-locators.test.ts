import { describe, expect, it } from 'vitest';
import { extractPremiseClaims, verifyClaimAgainstSources } from '../src/rag-verify';

const paper = (page: number, text: string) => ({
  chunk: {
    text,
    id: 'source:' + page,
    paperId: 'source-v4',
    chapter: '',
    section: '',
    pageStart: page,
    pageEnd: page,
    chunkIndex: 0,
    hasMath: false,
  },
  score: 1,
  matchedTerms: [],
});
const hits = [
  paper(3, 'Table 2: SQuAD v1.1 (EM/F1 on dev set).\nDistilBERT (D) -79.1/86.9'),
  paper(4, '4.1 Downstream tasks\nThe experiment reached 79.8 F1 and 70.4 EM.'),
];
const check = (text: string) => verifyClaimAgainstSources(text, hits, { evidenceIds: [1, 2] });

describe('locators, versions and measurements', () => {
  it('does not treat a request for specific passages as a numerical premise', () => {
    for (const question of [
      '请只比较文中第 3 页表 2 和第 4 页正文中 DistilBERT (D) 的 SQuAD 1.1 F1，两处一致吗？分别给出原句和出处。',
      '请只看第 99 页和第 4.1 节，解释表 12 与图 27 的区别。',
      'Compare Table 12 with section 4.1 and Fig. 12 on pages 12–13.',
      '请介绍 SQuAD v1.1 和 SQuAD 2.0',
    ])
      expect(extractPremiseClaims(question)).toBeUndefined();
    const comparison = check('第 3 页表 2 列出 SQuAD 1.1 [E1]。第 4.1 节见 [E2]。');
    expect(comparison.verifiedNumbers).toEqual([]);
    expect(comparison.unverifiedNumbers).toEqual([]);
    expect(comparison.unverifiedCitations).toEqual([]);
  });

  it('still checks an identifier against the referenced passage and rejects unsupported page ranges', () => {
    for (const claim of [
      '图 2 [E1]',
      '表 2 [E2]',
      'SQuAD 2.0 [E1]',
      '第 4.2 节 [E2]',
      '第 3–5 页 [E1] [E2]',
      '[P.3-4] [E1]',
      'pages 3-5 [E1] [E2]',
      '第 3 页 [E2]，第 4 页 [E1]。',
      '表 2 [E2]，第 4.1 节 [E1]。',
      '[P.99 · Results] [E1]',
      '[证据 1 · P.99 · Results]',
    ])
      expect(check(claim).unverifiedCitations, claim).not.toEqual([]);
    expect(check('第 3–4 页 [E1] [E2]').unverifiedCitations).toEqual([]);
    expect(check('第 3 页表 2 [E1]，第 4.1 节 [E2]。').unverifiedCitations).toEqual([]);
  });

  it('never borrows a locator as a score or loses a quantity beside a locator', () => {
    for (const [question, value] of [
      ['第 3 页表 2 中是 512 块 TPU 吗？', '512'],
      ['第 3 页表 2 中使用 8 张 GPU？', '8'],
      ['SQuAD 1.1 F1 是 94.1 吗？', '94.1'],
      ['SQuAD 1.1% [E1]', '1.1%'],
      ['SQuAD 1.1 分 [E1]', '1.1'],
      ['第 4.1 节中得到 4.1 分 [E2]', '4.1'],
    ] as const) {
      expect(extractPremiseClaims(question), question).toBe(question);
      expect(check(question).unverifiedNumbers, question).toEqual([value]);
    }
    expect(check('得分 1.1 [E1]').unverifiedNumbers).toEqual(['1.1']);
    expect(check('相差 7.1 分 [E1] [E2]').unverifiedNumbers).toEqual(['7.1']);
    expect(check('第 4 页测得 79.8 F1 [E2]').unverifiedNumbers).toEqual([]);
  });

  it('returns only review coordinates and reasons, with sparse delivered IDs intact', () => {
    const audit = verifyClaimAgainstSources('secret 9621 [E8]。相差 9.9 分 [E23]。', hits, {
      evidenceIds: [8, 23],
    });
    expect(audit.issues).toEqual([
      { sentence: 1, reason: 'number', evidenceIds: [8] },
      { sentence: 2, reason: 'calculation', evidenceIds: [23] },
    ]);
  });

  it('keeps the EM and F1 assignments separate in a shared sentence', () => {
    expect(check('第 4 页 F1 为 79.8，EM 为 70.4 [E2]').unverifiedNumbers).toEqual([]);
    expect(check('第 4 页 EM 为 79.8，F1 为 70.4 [E2]').unverifiedNumbers).toEqual([
      '79.8',
      '70.4',
    ]);
    expect(check('70.4 F1 [E2]').issues).toEqual([
      { sentence: 1, reason: 'assignment', evidenceIds: [2] },
    ]);
  });
});
