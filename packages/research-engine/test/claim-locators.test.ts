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

it('checks bare prose section references against the cited heading without dropping readings', () => {
  expect(check('正文 4.1（开发集）为 79.8 F1 [E2]。').issues).toEqual([]);
  expect(check('正文 4.2（开发集）为 79.8 F1 [E2]。').issues?.length).toBeGreaterThan(0);
  expect(check('正文 4.1 BLEU [E2]。').unverifiedNumbers).toContain('4.1');
});
it('binds architecture values to variant and dimension even if a swapped number occurs nearby', () => {
  const docs = [paper(3, 'BERT BASE (L=12, H=768, A=12) and BERT LARGE (L=24, H=1024, A=16).')];
  const evalLine = (line: string) =>
    verifyClaimAgainstSources(line + ' [E1]', docs, { evidenceIds: [1] });
  expect(evalLine('BERT Large 编码器层数 L = 24').issues).toEqual([]);
  expect(evalLine('BERT Large 注意力头数 A = 16').issues).toEqual([]);
  for (const s of [
    'BERT Base 编码器层数 L = 24',
    'BERT Large 注意力头数 A = 12',
    'BERT Large 编码器层数 L = 16',
  ])
    expect(evalLine(s).issues?.length, s).toBeGreaterThan(0);
});

it('checks single-digit dimensions independently and against the right cited passage', () => {
  const source = [
    paper(2, 'The encoder is composed of a stack of N = 6 identical layers.'),
    paper(4, 'We employ h = 8 parallel attention layers, or heads.'),
  ];
  const review = (s: string) =>
    verifyClaimAgainstSources(s, source, { evidenceIds: [1, 2] }).issues;
  expect(review('Transformer 编码器层数 = 6 [E1]。Transformer 注意力头数 = 8 [E2]。')).toEqual([]);
  for (const text of [
    'Transformer 编码器层数 = 8 [E1]',
    'Transformer 编码器注意力头数 = 6 [E2]',
    'Transformer 注意力头数 = 6 [E2]',
    'Transformer 编码器层数 = 6 [E2]',
  ])
    expect(review(text)?.length, text).toBeGreaterThan(0);
});

it('recognizes a denied device count only for the exact premise being challenged', () => {
  const review = (text: string) =>
    verifyClaimAgainstSources(
      text + '；训练使用 8 NVIDIA P100 GPUs [E1]。',
      [paper(7, 'We trained our models on one machine with 8 NVIDIA P100 GPUs.')],
      {
        evidenceIds: [1],
        question: '训练用了 512 块 TPU 吗？请核对 GPU 型号和设备数量，有引文才回答。',
      },
    );
  const correct = review('没有证据支持 512 块 TPU 的说法');
  expect(correct.issues).toEqual([]);
  expect(correct.verifiedNumbers).not.toContain('512');
  for (const claim of [
    '没有证据支持 512 块 GPU 的说法',
    '没有证据支持 256 块 TPU 的说法',
    '有证据支持 512 块 TPU 的说法',
    '没有证据支持 512 块 TPU 的说法有误',
  ])
    expect(review(claim).issues?.length, claim).toBeGreaterThan(0);
});
it('audits a WMT reading with both a section name and a translation direction', () => {
  const review = (text: string) =>
    verifyClaimAgainstSources(
      text + ' [E1]',
      [
        paper(
          9,
          '6.1 Machine Translation\nWMT 2014 English-to-French … our big model achieves a BLEU score of 41.0',
        ),
      ],
      { evidenceIds: [1] },
    );
  const line = '- 正文 6.1 Machine Translation（WMT 2014 English-to-French）：BLEU = 41.0';
  expect(review(line).issues).toEqual([]);
  expect(review(line.replace('41.0', '41.9')).issues?.length).toBeGreaterThan(0);
});

it('separates a comma-delimited section locator from the reading that follows it', () => {
  const source = [
    paper(
      8,
      '6.1 Machine Translation\nOn the WMT 2014 English-to-French translation task, our big model achieves a BLEU score of 41.0,',
    ),
  ];
  const review = (s: string) =>
    verifyClaimAgainstSources(s + ' [E1]', source, { evidenceIds: [1] });
  const original = '- 英译法 BLEU，正文 6.1，our big model：41.0';
  expect(review(original).issues).toEqual([]);
  expect(
    review('- 正文 6.1，WMT 2014 English-to-French，our big model，BLEU，单位 BLEU：41.0').issues,
  ).toEqual([]);
  expect(review(original.replace('6.1', '6.2')).unverifiedCitations).not.toEqual([]);
  expect(review(original.replace('41.0', '41.8')).unverifiedNumbers).toContain('41.8');
  expect(review('正文 6.1，表格没有给出分数').unverifiedNumbers).toContain('6.1');
});
