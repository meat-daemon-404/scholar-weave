import { describe, expect, it } from 'vitest';
import { scanConsistency, type PdfPage } from '../src/index';

function page(num: number, text: string): PdfPage {
  return {
    num,
    text,
    lines: text.split('\n').map((str, i) => ({ str, x: 24, y: 700 - i * 25, h: 13 })),
  };
}
function compare(a: string, b: string) {
  return scanConsistency([page(1, 'Abstract\n' + a), page(3, 'Results\n' + b)]).groups;
}
describe('scope of wrapped measurements', () => {
  it.each([
    ['在日间测试集上准确率为 82%。', '夜间测试集准确率为 78%。', 'conditions'],
    [
      'Using all training samples, recall is 85%.',
      'Using 25% of the training samples, recall is 73%.',
      'conditions',
    ],
    ['输入长度为 12 秒，延迟为 56 ms。', '延迟缩短至 43 ms。', 'uncertain'],
    [
      'Median latency 56 ms on a CPU.',
      'Median latency 56 ms when running checks\none at a time on the GPU.',
      'conditions',
    ],
    ['汉语到德语翻译取得 21.9 BLEU。', '中译德翻译取得 22.6 BLEU。', 'difference'],
    ['在测试集上延迟在第 90 百分位处为 55 毫\n秒。', 'Test set p90 latency is 55 ms.', 'equal'],
    ['F1 可达 0.79，采用部分重叠。', '严格匹配的 F1 提高\n到 0.82。', 'conditions'],
    ['Latency at 22 ms on-device.', 'Latency at 55 ms via the cloud.', 'conditions'],
    [
      'WMT22 Chinese-to-Japanese translation reached 17.8\nBLEU.',
      'WMT22 中译日翻译得到 17.8 BLEU。',
      'equal',
    ],
    ['Forecast AUC of 0.753.', 'AUC of 0.751 one month ahead.', 'uncertain'],

    [
      'Recall on the rural test\nsplit is 0.52 at a cutoff of\n0.75.',
      'Rural test recall is 0.65 at a threshold of 75%.',
      'difference',
    ],
    ['Recall@5 was 0.59.', '召回率为 0.6，取前 20 条。', 'conditions'],
    ['Micro F1 score of our tagger was\n0.832.', '微平均 F1 值为 0.832。', 'equal'],
    ['The latency on the NVIDIA T4 is 32 ms.', 'Latency on the H100 is 12 ms.', 'conditions'],
    [
      'The sample size for the review was 900.',
      'Sample size was 890 after deduplication.',
      'uncertain',
    ],
    [
      'WMT22 French-to-English test set reaches\n31.2 BLEU.',
      'WMT22 英语到法语测试集为 33.4 BLEU。',
      'conditions',
    ],
    ['Precision of our method is 82%.', 'Precision is 83% at a threshold of 0.4.', 'uncertain'],
  ])('%s then %s → %s', (a, b, status) => {
    expect(compare(a, b)[0]).toMatchObject({ status, differs: status === 'difference' });
  });
  it('preserves the exact numeric line rather than a reconstructed sentence', () => {
    const g = compare(
      'On WMT21 English-to-German our model reaches\n26.1 BLEU.',
      'We attain 27.3 BLEU on WMT21 English-to-German.',
    )[0];
    expect(g?.records[0]?.anchorLine).toBe('26.1 BLEU.');
  });
  it('keeps threshold, unit, percentage and top-k numbers out of the score', () => {
    const result = compare(
      'Recall@50 is 83% at a threshold of 0.2.',
      'Recall@50 is 89% at a threshold of 0.2.',
    );
    expect(result[0]?.normalized).toEqual([83, 89]);
  });
});

describe('versioned benchmark links', () => {
  const claim = 'DatasetX v3.1 question answer-\ning Test F1 to 82.6.';
  const header = 'System Dev Test\nEM F1 EM F1\nOther 70 80 72 82.6\nOurs\n';
  const row = 'OurEncoder (Single) 72.1 83.2 71.1 82.6';
  const table = (body: string) => header + body + '\nTable 5: DatasetX 3.1 results.';
  it('exposes the matching column, qualification and raw anchor', () => {
    const link = compare(claim, table(row)).find((g) => g.attribution);
    expect(link).toMatchObject({
      scope: '测试集',
      dataset: 'DatasetX 3.1',
      differs: false,
      status: 'equal',
    });
    expect(link?.records.map((r) => r.anchorLine)).toEqual([claim.split('\n')[1], row]);
    expect(link?.records[1]?.tablePosition).toBe('OurEncoder (Single) × Test F1');
  });
  it('follows header order when the test split comes first', () => {
    const link = compare(
      claim,
      table('OtherEncoder 70.3 82.6 73 84.2').replace('Dev Test', 'Test Dev'),
    ).find((g) => g.attribution);
    expect(link?.records[1]?.value).toBe('82.6');
  });
  it.each([
    table(row).replace('3.1 results', '3.0 results'),
    table(row).replace('Ours', 'Others'),
    table(row).replace('Test', 'Eval'),
    table(row + '\nSecondEncoder 71.2 82.1 71.0 82.6'),
    table('OtherEncoder 72.1 82.6 71.1 82.5'),
    table('OtherEncoder 72.1 82.6 --'),
    table('OtherEncoder 72.1 82.6 82.6'),
    table('OtherEncoder 72.1 82.6 71.1 82.6 19'),
  ])('does not infer confirmation from external rows or ambiguous matches (%#)', (text) => {
    expect(compare(claim, text).some((g) => g.attribution || g.differs)).toBe(false);
  });
  it('skips OCR and never matches a claim outside the abstract', () => {
    for (const pages of [
      [page(1, 'Abstract\n' + claim), { ...page(2, table(row)), ocrStatus: 'recognized' as const }],
      [page(1, 'Abstract\nFirst.\n1 Introduction\n' + claim), page(2, table(row))],
    ])
      expect(scanConsistency(pages).groups.some((g) => g.attribution)).toBe(false);
  });
});
