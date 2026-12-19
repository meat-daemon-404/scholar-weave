import { describe, expect, it } from 'vitest';
import { scanConsistency, type PdfPage } from '../src/index';

function page(num: number, text: string, extra: Partial<PdfPage> = {}): PdfPage {
  return { num, text, lines: [], ...extra };
}
const compare = (a: string, b: string) =>
  scanConsistency([page(1, 'Abstract\n' + a), page(6, '3.2 Results\n' + b)]).groups;
describe('within-document measurement review', () => {
  it('uses header order, version-local records, original line anchors and arbitrary scores', () => {
    for (const value of ['35.1', '37.25']) {
      const row = 'Transformer (big) ' + value + ' 29.0';
      const report = scanConsistency([
        page(
          1,
          'Abstract\nOn WMT 2017 English-to-French translation we achieve a BLEU score of ' +
            value +
            '.',
        ),
        page(
          7,
          'Table 3: newstest2017\nBLEU\nModel EN-FR EN-DE\nTransformer (base) 33.1 22.5\n' +
            row +
            '\nOn WMT 2017 English-to-French translation our big model achieves a BLEU score of 35.1.',
        ),
      ]);
      expect(report.groups[0]).toMatchObject({
        variant: 'big',
        dataset: 'WMT 2017',
        scope: '英译法',
        differs: value !== '35.1',
      });
      expect(report.groups[0]!.records.map((o) => [o.kind, o.value])).toEqual([
        ['abstract', value],
        ['table', value],
        ['body', '35.1'],
      ]);
      expect(report.groups[0]!.records[1]).toMatchObject({ anchorLine: row, page: 7 });
    }
  });
  it('does not treat the cost following an empty score column as a second score', () => {
    const line = 'Transformer (big) 27.3 5.8';
    const report = scanConsistency([
      page(1, 'Table 4: BLEU on newstest2018\nModel EN-DE EN-FR\n' + line, {
        tableCells: [
          {
            table: 'Table 4',
            row: 'Transformer (big)',
            column: 'EN-DE',
            slot: 0,
            value: '27.3',
            line,
          },
        ],
      }),
      page(3, 'WMT 2018 English-to-French our big model achieves 32.1 BLEU.'),
    ]);
    expect(report.groups.flatMap((g) => g.records.map((o) => o.value))).not.toContain('5.8');
    expect(report.groups.some((g) => g.differs)).toBe(false);
  });
  it('checks a named metric column against the same method in prose', () => {
    const report = scanConsistency([
      page(1, 'Abstract\nModel A accuracy is 92%.'),
      page(4, 'Table 8: Results\nMethod Accuracy (%)\nModel A 90', {
        tableCells: [
          {
            table: 'Table 8',
            column: 'Accuracy (%)',
            slot: 1,
            row: 'Model A',
            value: '90',
            line: 'Model A 90',
          },
        ],
      }),
    ]);
    expect(report.groups.filter((g) => g.differs)).toHaveLength(1);
  });
  it.each([
    ['模型A准确率为92%。', '模型A准确率为90%。', '准确率'],
    ['样本量为120。', '样本量为125。', '样本量'],
    ['Latency was 4.2 ms.', 'Latency was 5.1 ms.', '延迟'],
    ['F1 score of 0.94.', 'F1 was 0.91.', 'F1'],
    ['AUC was 0.94.', 'AUC was 0.91.', 'AUC'],
  ])('compares independent records of %s', (a, b, metric) => {
    expect(
      compare(a, b)
        .filter((g) => g.differs)
        .map((g) => g.metric),
    ).toEqual([metric]);
  });
  it.each([
    ['Accuracy 93%.', 'Accuracy 93.0%.'],
    ['Accuracy 93% on Orchard dataset.', 'Accuracy 85% on Garden dataset.'],
    ['Model A accuracy 91%.', 'Model B accuracy 92%.'],
    ['模型A准确率为91%。', '模型B准确率为95%。'],
    ['测试集准确率为92%。', '训练集准确率为90%。'],
    ['Accuracy 91% on CIFAR-10.', 'Accuracy 92% on ImageNet.'],
    ['Recall was 75%.', 'Precision was 73%.'],
    ['Accuracy 80–86%.', 'Accuracy 92%.'],
    ['Model A accuracy 91% on AG News.', 'Model A accuracy 89% on Yelp.'],
    ['Model A latency 90 ms on CPU.', 'Model A latency 120 ms.'],
    ['WMT 2017 English-to-French 35.1 BLEU.', 'WMT 2018 English-to-French 38.5 BLEU.'],
    ['English-to-French 35.1 BLEU.', 'English-to-German 38.5 BLEU.'],
    ['English-to-French base 35.1 BLEU.', 'English-to-French big 38.5 BLEU.'],
  ])('prevents inappropriate comparison of %s and %s', (a, b) => {
    expect(compare(a, b).some((g) => g.differs)).toBe(false);
  });
  it.each([
    ['Sample size 1,200.', 'Sample size 800.', [1200, 800], '1,200'],
    ['Latency 2 ms.', 'Latency 3 s.', [2, 3000], '2'],
    ['Model B accuracy is 0.95.', 'The accuracy of Model B is 92%.', [95, 92], '0.95'],
    ['模型A的召回率为 93%。', 'Model A recall is 92%.', [93, 92], '93'],
    ['We enrolled participants (n = 321).', 'Sample size 312.', [321, 312], '321'],
  ] as const)('normalizes %s without rewriting the source', (a, b, normalized, raw) => {
    const [g] = compare(a, b);
    expect(g).toMatchObject({ differs: true, normalized });
    expect(g?.records[0]).toMatchObject({ value: raw, anchorLine: a });
  });
  it.each([
    ['mean latency 50 ms.', 'p95 latency 63 ms.', '统计口径'],
    ['accuracy 80% with seed 5.', 'accuracy 93% with seed 6.', '随机种子'],
    ['macro F1 0.82.', 'micro F1 0.89.', '聚合方式'],
    ['latency 20 ms on GPU.', 'latency 70 ms on CPU.', '设备'],
    ['latency 20 ms for batch size 1.', 'latency 70 ms for batch size 64.', '批大小'],
    ['test accuracy 87%.', 'validation accuracy 81%.', '数据划分'],
    ['accuracy 91% with augmentation.', 'accuracy 73% without augmentation.', '数据增强'],
    ['accuracy 91% in 2021.', 'accuracy 92% in 2022.', '年份'],
  ])('explains different conditions for %s', (a, b, reason) => {
    expect(compare(a, b)[0]).toMatchObject({
      status: 'conditions',
      differs: false,
      reason: expect.stringContaining(reason),
    });
  });
  it('separates missing context, equivalent units and genuine differences inside one experiment', () => {
    expect(compare('Latency 1 s.', 'Latency 1000 ms.')[0]).toMatchObject({
      status: 'equal',
      conversion: '1s = 1000ms',
    });
    expect(compare('Latency 1 s on GPU.', 'Latency 5 ms.')[0]?.status).toBe('uncertain');
    const rows = scanConsistency([
      page(1, 'Latency 1 s on GPU.'),
      page(2, 'Latency 5 ms on GPU.'),
      page(3, 'Latency 50 ms on CPU.'),
    ]);
    expect(rows.groups.map((g) => g.status)).toEqual(['difference', 'conditions']);
    expect(rows.groups[0]?.records).toHaveLength(2);
  });
  it('uses paragraph geometry and single column headers without guessing across columns', () => {
    const lines = ['Accuracy 90%.', 'Accuracy 91%.'].map((str, i) => ({
      str,
      x: 25,
      y: 320 - 60 * i,
      h: 11,
    }));
    expect(
      scanConsistency([page(1, lines.map((l) => l.str).join('\n'), { lines })]).groups[0]?.differs,
    ).toBe(true);
    expect(
      compare('Model A accuracy 90%.', 'Table 1: Results\nModel Accuracy\nModel A 82%')[0]?.differs,
    ).toBe(true);
    expect(
      compare('Model A accuracy 90%.', 'Table 1: Results\nModel Accuracy Precision\nModel A 82%')[0]
        ?.differs,
    ).toBe(false);
  });
  it('excludes relative gaps from single measurements and potential pairings', () => {
    for (const phrase of [
      'only 0.3 F1 behind fine-tuning',
      '0.3 F1 points above the previous model',
      '0.3 F1 improvement',
    ]) {
      const report = scanConsistency([
        page(1, 'Our approach is ' + phrase + '.'),
        page(2, 'F1 score is 0.84.'),
      ]);
      expect(report.measurements).toBe(1);
      expect(report.groups.some((g) => g.differs)).toBe(false);
    }
  });
  it('skips blank and OCR pages including recognized numbers and limits repeated lines to one source', () => {
    const report = scanConsistency([
      page(1, 'Accuracy 90%.\nAccuracy 91%.'),
      page(2, 'Accuracy 80%.', { ocrStatus: 'recognized' }),
      page(3, ''),
      page(4, 'Accuracy 85%.', { ocrStatus: 'low-quality' }),
    ]);
    expect(report).toMatchObject({ scanned: 1, skipped: 3, truncated: false });
    expect(report.groups.some((g) => g.differs)).toBe(false);
  });
});

it('separates training sample counts and does not compare non-results', () => {
  const base = 'Model Vega achieved a test accuracy of 93.6%.';
  for (const other of [
    'Model Vega did not achieve a test accuracy of 90.1%.',
    'We set a target test accuracy of 90.1% for Model Vega.',
    'Model Vega achieved a test accuracy of at least 90.1%.',
  ]) {
    expect(
      compare(base, other).some((g) => g.differs),
      other,
    ).toBe(false);
  }
  const train = (n: number, score: string) =>
    'With ' + n + ' training examples, ' + base.replace('93.6', score);
  expect(compare(train(10, '93.6'), train(100, '90.1')).some((g) => g.differs)).toBe(false);
  expect(compare(train(10, '93.6'), train(10, '90.1')).some((g) => g.differs)).toBe(true);
});

it('aligns complete compact rows in header order and rejects missing slots', () => {
  const first = page(1, 'Abstract\nModel Vega achieved a test accuracy of 93.6%.');
  const scan = (header: string, row: string) => {
    const tableRows = [row.split(' '), ['Orion', '80.2', '74.2']];
    return scanConsistency([
      first,
      page(
        2,
        'Table 1: Results on the test set.\nModel ' + header + '\n' + row + '\nOrion 80.2 74.2',
        { tableRows },
      ),
    ]).groups.filter((g) => g.records.length > 1);
  };
  const valid = scan('Recall (%) Accuracy (%)', 'Vega 84.6 90.1');
  expect(valid[0]?.records.map((r) => r.value)).toEqual(['93.6', '90.1']);
  expect(valid[0]?.differs).toBe(true);
  expect(scan('Accuracy (%) Accuracy (%)', 'Vega 84.6 90.1')).toEqual([]);
  expect(scan('Accuracy (%) Recall (%)', 'Vega 90.1')).toEqual([]);
});

it('keeps the evaluation split independent of the training sample budget', () => {
  const trial = (n: string, split: string, v: string) =>
    'With ' + n + ' training samples, Model Audio achieved a ' + split + ' accuracy of ' + v + '%.';
  const first = trial('5,000', 'test', '87.4');
  expect(compare(first, trial('5,000', 'test', '90.2')).some((g) => g.differs)).toBe(true);
  expect(compare(first, trial('8,000', 'test', '90.2')).some((g) => g.differs)).toBe(false);
  expect(compare(first, trial('5,000', 'validation', '90.2')).some((g) => g.differs)).toBe(false);
});

it('keeps measured BLEU when a later bound applies to cost and never compares the bound as a score', () => {
  const abstract =
    'On the WMT 2014 English-to-French translation task, our big model achieves a BLEU score of 41.8.';
  const result =
    'On the WMT 2014 English-to-French translation task, our big model achieves a BLEU score of 41.0, outperforming previous models, with less than 1 / 4 the training cost.';
  const report = scanConsistency([
    page(1, 'Abstract\n' + abstract.replace('big model', 'model')),
    page(
      8,
      'Table 2: newstest2014\nBLEU\nModel EN-DE EN-FR\nTransformer (base) 27.3 38.1\nTransformer (big) 28.4 41.8\n6.1 Machine Translation\n' +
        result,
    ),
  ]);
  expect(report.groups.find((g) => g.differs)?.records.map((r) => [r.page, r.value])).toEqual([
    [1, '41.8'],
    [8, '41.8'],
    [8, '41.0'],
  ]);
  expect(
    compare(abstract, result).some((g) => g.differs && g.records.some((r) => r.value === '41.0')),
  ).toBe(true);
  expect(
    compare(abstract, result.replace('of 41.0', 'of at least 41.0')).some((g) => g.differs),
  ).toBe(false);
  expect(compare('准确率为 91%。', '准确率至少 89%。').some((g) => g.differs)).toBe(false);
});
