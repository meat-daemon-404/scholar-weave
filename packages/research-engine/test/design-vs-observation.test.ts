import { expect, it } from 'vitest';
import { scanConsistency } from '../src/index';
const scan = (a: string, b: string) =>
  scanConsistency([a, b].map((text, i) => ({ text, num: i + 1, lines: [] }))).groups;
it.each([
  ['The target sample size was 900.', 'The sample size was 864.'],
  ['The planned sample size was 700.', 'Sample size was 650.'],
  ['本研究预计样本量为620名。', '实际样本量为586名。'],
  ['计划样本量为300例。', '样本量为287例。'],
  ['The minimum required sample size was 220.', 'Sample size was 241.'],
])('does not turn study design into an observed conflict: %s', (a, b) => {
  const pair = scan(a, b).find((g) => g.records.length === 2);
  expect(pair?.differs).toBe(false);
  expect(pair?.normalized).toBeUndefined();
  expect(pair?.reason).toContain('样本口径');
  expect(pair?.records.map((r) => r.anchorLine)).toEqual([a, b]);
});
it.each([
  ['In women, Model Y accuracy was 90%.', 'In men, Model Y accuracy was 84%.', 'conditions'],
  ['女性患者中模型A的准确率为80%。', '男性患者中模型A的准确率为87%。', 'conditions'],
  ['In women, Model Y accuracy was 90%.', 'Model Y accuracy was 84%.', 'uncertain'],
  [
    'In female patients, Model C accuracy was 80%.',
    'In women, Model C accuracy was 72%.',
    'difference',
  ],
  ['The final sample size was 200.', 'Sample size was 207.', 'uncertain'],
  ['The final sample size was 200.', 'The final sample size was 207.', 'difference'],
  ['In women and men, Model P accuracy was 73%.', 'In men, Model P accuracy was 72%.', 'uncertain'],
  [
    'In the male cohort, Model P accuracy was 73%.',
    'In men, Model P accuracy was 72%.',
    'difference',
  ],
  ['The sample size was 120 in the target population.', 'Sample size was 127.', 'difference'],
])('handles subgroup labels and positive controls: %s', (a, b, status) => {
  expect(scan(a, b).find((g) => g.records.length === 2)?.status).toBe(status);
});
