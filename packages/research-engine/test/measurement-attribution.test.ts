import { describe, expect, it } from 'vitest';
import { scanConsistency, type PdfPage } from '../src/index';

function page(num: number, text: string): PdfPage {
  return {
    num,
    text,
    lines: text.split('\n').map((str, i) => ({ str, x: 10, y: 780 - i * 18, h: 11 })),
  };
}

function compare(a: string, b: string) {
  return scanConsistency([page(1, 'Abstract\n' + a), page(5, 'Results\n' + b)]);
}

describe('attributing a measurement to an experiment', () => {
  it('keeps previous work separate from the current experiment', () => {
    const result = compare(
      'Earlier research reported accuracy at 42.6%.',
      'Our single model achieves accuracy of 76%, which is 3% better than the ensemble.',
    );
    expect(result.groups.map((g) => g.records.length)).toEqual([1, 1]);
    expect(result.groups[1]?.records[0]?.conditions?.['推理方式']).toBe('单模型');
  });

  it.each([
    ['We compared Model A and Model C. Accuracy reached 92%.', 'Model C accuracy was 76%.', '模型'],
    [
      'We compared a linear classifier with a deep detector. Precision reached 78%.',
      'Precision of the linear classifier was 71%.',
      '模型',
    ],
    ['We evaluated BERT and RoBERTa. F1 was 0.8.', 'BERT F1 was 0.72.', '模型'],
    ['我们分别测试手机和平板。平均延迟为 30 毫秒。', '在平板上平均延迟为 20 毫秒。', '设备'],
    ['We used both macro and micro averaging. F1 was 0.88.', 'Macro F1 was 0.88.', '聚合方式'],
    ['在南区和北区的样本上开展测试。准确率达到 75%。', '在南区样本上准确率达到 73%。', '地区'],
    [
      'We tested French to German translation on separate corpora. BLEU was 25.',
      'French to German reached 19 BLEU.',
      '数据集',
    ],
    ['Accuracy was 87% on both AG News and Yelp.', 'Accuracy 76% on AG News.', '数据集'],
    ['Accuracy was 89%. Accuracy was 93%.', 'Accuracy was 85%.', '多个候选值'],
  ])('keeps all candidates without a numeric verdict for %s', (a, b, why) => {
    const [group] = compare(a, b).groups;
    expect(group).toMatchObject({
      status: 'uncertain',
      reason: expect.stringContaining(why),
      differs: false,
    });
    expect(group?.normalized).toBeUndefined();
    expect(group?.conversion).toBeUndefined();
    expect(group?.records.length).toBeGreaterThan(1);
  });

  it.each([
    [
      'We compared Model A and Model C. Model C accuracy reached 92%.',
      'Model C accuracy was 76%.',
      'difference',
    ],
    [
      'We tested Model A on a GPU. Model B latency was 10 ms.',
      'Model B latency was 20 ms on GPU.',
      'uncertain',
    ],
    ['Latency was 5 ms on a T4 GPU.', 'Latency was 6 ms on NVIDIA T4.', 'difference'],
    ['在花卉测试集上，准确率为 96%。', '在鸟类测试集上，准确率为 96%。', 'conditions'],
    [
      'On the east test set, recall was 79%.',
      'On the west test set, recall was 70%.',
      'conditions',
    ],
    [
      'The sample size for the baseline visit was 1,234.',
      'The follow-up visit had a sample size of 800.',
      'conditions',
    ],
    [
      '在铜板测试集上评估模型。阈值设为 0.8 时，精确\n率为 79%。',
      '阈值降至 0.5 后，铜板测试集上的精确率为 70%。',
      'conditions',
    ],
    [
      'The final analytical sample comprised 321 participants.',
      'The final sample included 360 participants.',
      'difference',
    ],
    [
      'The ROC AUC on the evening test set was\n0.821. Most errors were reviewed.',
      'On the evening test set ROC AUC was 0.829.',
      'difference',
    ],
    [
      '雨天测试集上取得了 82% 的实体级 F1 分数。',
      '雨天测试集上的实\n体级 F1 得分为 82.0%。',
      'equal',
    ],
    [
      'Our model scored 25.1 BLEU for Italian\nto English translation.',
      'English to Italian translation reached 29 BLEU.',
      'conditions',
    ],
  ])('recognizes the described experiment in %s', (a, b, status) => {
    const [group] = compare(a, b).groups;
    expect(group).toMatchObject({ status, differs: status === 'difference' });
    for (const row of group!.records) {
      expect((row.page === 1 ? a : b).split('\n')).toContain(row.anchorLine);
      expect(row.anchorLine).toContain(row.value);
    }
  });

  it('carries only a local direction and split, preserving the original number line', () => {
    const setup = '设备测试集的日译德评测采用分词。';
    const claim = '我们得到的 BLEU 得分为 27.8。';
    const body = '设备测试集的日译德 BLEU 为 31.5。';
    const record = compare(setup + '\n' + claim, body).groups[0];
    expect(record).toMatchObject({ scope: '日译德', status: 'difference' });
    expect(record?.records[0]).toMatchObject({
      anchorLine: claim,
      excerpt: expect.stringContaining(setup),
    });
    for (const boundary of ['\n\n', '\nMethods\n', '\nTable 2: BLEU\n', '另一句话结束。']) {
      expect(compare(setup + boundary + claim, body).groups.some((g) => g.differs)).toBe(false);
    }
  });
});

describe('split abbreviations, curve families and survey periods', () => {
  it.each([
    [
      'On the Summit test set, French to Italian scored 23.7 BLEU.',
      'We reached 24.2 BLEU on Summit test for French to Italian.',
      'difference',
    ],
    ['Recall was 75% on the Pine Ridge dev split.', 'Recall on Pine Ridge dev was 75%.', 'equal'],
    ['Recall was 75% on the Summit test set.', 'Recall was 75% on Valley test.', 'conditions'],
    ['Recall 78% on Summit test.', 'Recall 75% on Summit dev.', 'conditions'],
    ['Recall was 75% on the Summit test set.', 'Recall was 75% on the test set.', 'uncertain'],
    ['ROC AUC was 0.75.', 'AUC was 0.75.', 'uncertain'],
    ['PR-AUC 为 0.57。', 'ROC AUC 为 0.81。', 'conditions'],
    ['AUROC was 0.77.', 'ROC-AUC was 0.770.', 'equal'],
    ['AUPRC was 0.71.', 'PR AUC was 0.76.', 'difference'],
    ['夏季采样的样本量为 525。', '冬季采样的样本量为 680。', 'conditions'],
    [
      'The winter survey had a sample size of 440.',
      'Our summer survey had a sample size of 330.',
      'conditions',
    ],
    ['Sample size was 295 in the fall.', 'The autumn survey had a sample size of 295.', 'equal'],
    ['The summer campaign had a sample size of 780.', 'The sample size was 793.', 'uncertain'],
    ['A fall prevention study had a sample size of 340.', 'Sample size was 344.', 'difference'],
  ])('respects stated conditions in %s', (a, b, status) => {
    const [group] = compare(a, b).groups;
    expect(group).toMatchObject({ status, differs: status === 'difference' });
    if (status === 'uncertain' || status === 'conditions')
      expect(group?.normalized).toBeUndefined();
  });
});

describe('measurement units and non-absolute values', () => {
  it.each([
    [
      'Median latency was 0.031\nseconds.',
      'Median latency was 31 milliseconds.',
      'equal',
      [31, 31],
    ],
    ['Latency was 4250 μs.', 'Latency was 4 ms.', 'difference', [4.25, 4]],
    ['Precision 61 percent.', 'Precision 0.61.', 'equal', [61, 61]],
    ['Accuracy 0.62.', 'Accuracy 78.', 'uncertain', undefined],
  ])('normalizes compatible units only in %s', (a, b, status, normalized) => {
    const [group] = compare(a, b).groups;
    expect(group?.status).toBe(status);
    expect(group?.normalized).toEqual(normalized);
  });
  it.each([
    'Accuracy 70%–80%.',
    'We achieved 70–80% accuracy.',
    'Accuracy was 83 +/- 3%.',
    'Accuracy was 5% higher than expected.',
    'Accuracy was 5 to 8%.',
  ])('rejects ranges and relative measurements in %s', (text) => {
    expect(compare(text, 'Accuracy 62%.').measurements).toBe(1);
  });
});
