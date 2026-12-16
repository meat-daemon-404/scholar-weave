import { it, expect } from 'vitest';
import {
  scanConsistency,
  extractTableEvidence,
  orderLines,
  runVizCopilot,
  type PdfPage,
} from '../src';
function page(num: number, text: string): PdfPage {
  return {
    num,
    text,
    lines: text
      .split('\n')
      .map((str, n) => ({ x: 40, y: 620 - n * 16, w: str.length * 10, h: 10, str })),
  };
}
function compare(a: string, b: string) {
  return scanConsistency([page(1, 'Abstract\n' + a), page(2, 'Results\n' + b)]).groups.find(
    (g) => g.records.length > 1,
  );
}
it('joins only adjacent, aligned wrapped decimals and retains both source lines', () => {
  const a = '模型 K 在病例测试集上的召回率为 7\n6.9%。';
  const b = '模型 K 在病例测试集上的召回率为 7\n5.2%。';
  const group = compare(a, b);
  expect(group?.normalized).toEqual([76.9, 75.2]);
  expect(group?.records[0]?.wrappedLines).toEqual(a.split('\n'));
  const first = page(1, a);
  first.lines[1]!.x = 220;
  const uncertain = scanConsistency([first, page(2, b)]);
  expect(uncertain.groups.some((g) => g.differs || g.records.some((r) => r.value === '7'))).toBe(
    false,
  );
});
it.each([
  [
    '模型 B 在输入长度为 64 个词元时的延迟为 8 毫秒。',
    '模型 B 在输入长度为 256 个词元时的延迟为 16 毫秒。',
    'conditions',
  ],
  [
    '模型 C 在英译法任务上采用分词评估，BLEU 为 22.5。',
    '模型 C 在英译法任务上 BLEU 为 21.8。',
    'uncertain',
  ],
  ['模型 D 对阳性类别的精确率为 78%。', '模型 D 的精确率为 84%。', 'uncertain'],
  [
    'For Model L the best accuracy across ten runs was 97%.',
    'For Model L the mean accuracy across ten runs was 93%.',
    'conditions',
  ],
  ['Model A achieved macro F1 0.83.', 'Model A achieved micro F1 0.72.', 'conditions'],
])('keeps experimental scope for %s', (a, b, status) => {
  const result = compare(a, b);
  expect(result).toMatchObject({ status, differs: false });
  expect(result?.normalized).toBeUndefined();
});
it('requires matching components and phases for opposite parameter statements', () => {
  const a = 'We froze the audio decoder throughout training.';
  expect(
    compare(a, 'We updated all parameters of the audio decoder during training.'),
  ).toMatchObject({ metric: '参数更新', status: 'uncertain', differs: false });
  expect(compare('我们在微调时冻结了图像编码器。', '我们在微调时更新了图像编码器。')?.metric).toBe(
    '参数更新',
  );
  for (const b of [
    'We updated the audio decoder during pretraining.',
    'We updated the image decoder during training.',
    'We never updated the audio decoder during training.',
  ])
    expect(compare(a, b)).toBeUndefined();
});
it('uses the caption immediately beneath each table rather than the previous caption', () => {
  const line = (str: string, x: number, y: number, w: number) => ({ str, x, y, w, h: 10 });
  const blocks = [4, 5].flatMap((n, i) => {
    const y = 640 - i * 100;
    return [
      line('Model', 24, y, 45),
      line('Recall', 130, y, 50),
      line('Model K', 24, y - 16, 60),
      line(String(n + 80), 136, y - 16, 20),
      line('Model P', 24, y - 32, 60),
      line(String(n + 85), 136, y - 32, 20),
      line('Table ' + n + ': Study results', 24, y - 50, 195),
    ];
  });
  const { tableCells } = extractTableEvidence(blocks, orderLines(blocks));
  expect(tableCells.map((c) => [c.table, c.value])).toEqual([
    ['Table 4', '84'],
    ['Table 4', '89'],
    ['Table 5', '85'],
    ['Table 5', '90'],
  ]);
});
it('binds reversed benchmark versions to the actual F1 columns, and rejects ambiguous rows', () => {
  const claim = 'The network obtains 71.3% and 78.2% F1 on Atlas 2.0 and 1.0 respectively.';
  const table = 'Atlas 1.0 Atlas 2.0\nEM F1 EM F1\nNetwork 44.5 78.2 55.1 71.3\n';
  const caption = 'Table 9: Test performance on Atlas';
  const matches = (s: string) =>
    scanConsistency([page(1, 'Abstract\n' + claim), page(3, s + caption)]).groups.filter(
      (g) => g.attribution,
    );
  expect(matches(table).map((g) => [g.dataset, g.records[1]?.value, g.status])).toEqual([
    ['Atlas 2.0', '71.3', 'uncertain'],
    ['Atlas 1.0', '78.2', 'uncertain'],
  ]);
  expect(matches(table + 'Other 31.0 78.2 51.0 71.3\n')).toHaveLength(0);
});
it('separates parallel tables by split and model name', () => {
  const a = page(
    3,
    'EM F1 EM F1\nRival 82.5 91.1 Audio (single) 67.3 70.2\n(b) Ablations on the Atlas dev set\nTable 3: Test and dev.',
  );
  const b = page(7, 'EM F1\nAudio (single) 68.3 70.2\nTable 8: Scores on the dev data of Atlas.');
  const group = scanConsistency([a, b]).groups.find((g) => g.metric === 'EM');
  expect(group?.records.map((r) => [r.value, r.location])).toEqual([
    ['67.3', '表 3b'],
    ['68.3', '表 8'],
  ]);
  expect(group?.records[0]?.excerpt).not.toContain('Rival');
  expect(group?.differs).toBe(false);
});
it('renders distinct long names and visible small values with room below negative bars', () => {
  const names = ['LongSharedMethodName+Alpha', 'LongSharedMethodName+Beta'];
  const { svg } = runVizCopilot('Method,Time\n' + names[0] + ',0.0032\n' + names[1] + ',0.0042', {
    chartKind: 'bar',
  });
  for (const name of names) expect(svg).toContain(name);
  const heights = Array.from(svg.matchAll(/<rect [^>]*height="([\d.]+)"/g), (m) => Number(m[1]));
  expect(heights).toHaveLength(2);
  expect(Math.min(...heights)).toBeGreaterThan(100);
  const neg = runVizCopilot('Name,Delta\nA,2\nB,-3', { chartKind: 'bar' }).svg;
  const y = (value: string) =>
    Number(
      Array.from(neg.matchAll(/<text [^>]*y="([\d.]+)"[^>]*>([^<]+)<\/text>/g)).find(
        (m) => m[2] === value,
      )?.[1],
    );
  expect(y('B') - y('-3')).toBeGreaterThan(20);
});

it.each([
  [
    'With post-processing, Model P achieved a test F1 of 0.73.',
    'Without post-processing, Model P achieved a test F1 of 0.82.',
    '后处理',
  ],
  [
    '模型 P 使用后处理，测试集上的准确率为 90%。',
    '模型 P 未使用后处理，测试集上的准确率为 92%。',
    '后处理',
  ],
  [
    '批量大小为 8 时，模型 B 的平均延迟为 34 毫秒。',
    '批量大小为 16 时，模型 B 的平均延迟为 55 毫秒。',
    '批大小',
  ],
  [
    'After 6 epochs, Model C achieved a test accuracy of 70%.',
    'After 12 epochs, Model C achieved a test accuracy of 75%.',
    '训练轮数',
  ],
  [
    'Model Z had a mean latency of 21 ms with BF16 inference.',
    'Model Z had a mean latency of 26 ms with FP32 inference.',
    '计算精度',
  ],
  [
    'Model U had a mean latency of 11 ms for inputs of 32 tokens.',
    'Model U had a mean latency of 23 ms for inputs of 256 tokens.',
    '输入长度',
  ],
])('compares experimental conditions before raw scores: %s', (a, b, condition) => {
  for (const pair of [
    [a, b],
    [b, a],
  ]) {
    const g = compare(pair[0]!, pair[1]!);
    expect(g).toMatchObject({ status: 'conditions', differs: false });
    expect(g?.reason).toContain(condition);
    expect(g?.normalized).toBeUndefined();
  }
});
it('never assumes implicit token length, and preserves scientific notation anchors', () => {
  expect(
    compare(
      'Model N had a mean latency of 14 ms for sequences of 94 tokens.',
      'Model N had a mean latency of 9 ms.',
    ),
  ).toMatchObject({ status: 'uncertain', differs: false });
  const g = compare('Model T had a latency of 4.2e-3 seconds.', 'Model T had a latency of 4.2 ms.');
  expect(g?.status).toBe('equal');
  expect(g?.records[0]?.value).toBe('4.2e-3');
});
it('surfaces only opposite explicit statements, never a measurement verdict', () => {
  const a = 'No data augmentation was applied during training.';
  const b = 'We used horizontal flips during training.';
  expect(compare(a, b)).toMatchObject({ metric: '训练增强', status: 'uncertain', differs: false });
  expect(compare(a, 'We used horizontal flips during pre-training.')).toBeUndefined();
  expect(compare(a, 'We did not use horizontal flips during training.')).toBeUndefined();
  expect(
    compare(
      'The training and test sets were disjoint.',
      'We included all test samples in the training set.',
    ),
  ).toMatchObject({ metric: '数据划分', status: 'uncertain', differs: false });
});
it('pairs a named accuracy with its uncertainty column without certifying equality', () => {
  const table =
    '(Alpha) (Beta)\nCitySet 87.75 ± 0.8 76.1 ± 0.4\nTable 3: Classification accuracy over three runs.';
  const found = compare('Our model attains an accuracy of 87.75% on CitySet.', table);
  expect(found?.status).toBe('uncertain');
  expect(found?.records[1]?.location).toContain('Alpha');
  expect(compare('Our model attains an accuracy of 87.75% on UrbanSet.', table)).toBeUndefined();
});
it('keeps WER subcolumns and FPS models distinct', () => {
  const wer = compare(
    'The WER 2.7/4.9 on the clean/other test sets was observed.',
    'Table 2: WER dev test\nclean other clean other\nStream 2.0 4.1 2.7 4.9',
  );
  expect(wer?.records[1]?.value).toBe('2.7 4.9');
  const fps = compare(
    'Nova runs at 48 frames per second.',
    'Detectors Train mAP FPS\nFast Nova 2030 27.9 55\nNova 2030 32.0 48\nTable 7: Evaluation',
  );
  expect(fps?.records[1]?.anchorLine).toBe('Nova 2030 32.0 48');
});

function contrast(a: string, b: string) {
  return scanConsistency([page(1, 'Abstract\n' + a), page(2, 'Results\n' + b)]).groups.filter(
    (g) => g.records.length > 1,
  );
}
it.each([
  [
    'At 224x224 resolution, Model V achieved a test accuracy of 81.2%.',
    'At 384x384 resolution, Model V achieved a test accuracy of 84.5%.',
    'conditions',
  ],
  [
    'At 224x224 resolution, Model V achieved a test accuracy of 81.2%.',
    'Model V achieved a test accuracy of 84.5%.',
    'uncertain',
  ],
  [
    'At temperature 0.2, Model G achieved a test accuracy of 79.2%.',
    'At temperature 0.9, Model G achieved a test accuracy of 69.1%.',
    'conditions',
  ],
  ['Model L has 125 million parameters.', 'Model L has 0.125 billion parameters.', 'equal'],
  [
    'On one A100, Model K achieved a throughput of 380 samples per second.',
    'On one A100, Model K achieved a throughput of 308 samples per second.',
    'difference',
  ],
  [
    'We trained Model K without data augmentation.',
    'We applied random crops during training of Model K.',
    'uncertain',
  ],
  ['模型甲训练时未使用数据增强。', '模型甲训练时采用了随机裁剪。', 'uncertain'],
])('checks the experiment before comparing %s', (a, b, expected) => {
  const groups = contrast(a, b);
  expect(groups.map((g) => g.status)).toEqual([expected]);
  expect(groups[0]?.differs).toBe(expected === 'difference');
});
it('does not compare relative gains with scores or protocols across models', () => {
  expect(
    contrast('Our model achieved accuracy of 83.1%.', 'EMA provides 0.1 accuracy points.'),
  ).toEqual([]);
  expect(contrast('模型甲训练时未使用数据增强。', '模型乙训练时采用了随机裁剪。')).toEqual([]);
  expect(
    contrast(
      'No data augmentation was applied during training of Model A.',
      'We applied random crops during training of Model B.',
    ),
  ).toEqual([]);
});
it('requires an unambiguous row and a numbered reference for ensemble errors', () => {
  const claim = 'This leads to 2.47% top-5 error on the test set (Table 9).';
  const caption = 'Table 9. Error rates (%) of ensembles. The top-5 error is on the test set.';
  expect(contrast(claim, 'NetA 2.47\n' + caption)[0]?.status).toBe('uncertain');
  expect(contrast(claim, 'NetB 2.47\nNetA 2.47\n' + caption)).toEqual([]);
});
