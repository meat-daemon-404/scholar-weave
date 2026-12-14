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
    ['Model A accuracy 91%.', 'Model B accuracy 92%.'],
    ['模型A准确率为91%。', '模型B准确率为95%。'],
    ['测试集准确率为92%。', '训练集准确率为90%。'],
    ['Accuracy 91% on CIFAR-10.', 'Accuracy 92% on ImageNet.'],
    ['Recall was 75%.', 'Precision was 73%.'],
    ['Accuracy 80–86%.', 'Accuracy 92%.'],
    ['Sample size 1,200.', 'Sample size 800.'],
    ['Latency 2 ms.', 'Latency 3 s.'],
    ['WMT 2017 English-to-French 35.1 BLEU.', 'WMT 2018 English-to-French 38.5 BLEU.'],
    ['English-to-French 35.1 BLEU.', 'English-to-German 38.5 BLEU.'],
    ['English-to-French base 35.1 BLEU.', 'English-to-French big 38.5 BLEU.'],
  ])('prevents inappropriate comparison of %s and %s', (a, b) => {
    expect(compare(a, b).some((g) => g.differs)).toBe(false);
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
