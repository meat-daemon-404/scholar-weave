import { expect, it } from 'vitest';
import { scanConsistency, comparePaperVersions } from '../src/index';

const inspect = (...sentences: string[]) =>
  scanConsistency(sentences.map((text, i) => ({ text, num: i + 1, lines: [] }))).groups;
it.each([
  ['The study included 1,825 patients.', 'The study included 1,285 patients.', 'difference'],
  ['We screened 600 participants.', 'We enrolled 393 participants.', 'conditions'],
  ['共纳入了348名患者。', '本研究纳入了384名患者。', 'difference'],
  ['In adults, Model X accuracy was 92%.', 'In children, Model X accuracy was 83%.', 'conditions'],
  ['In adolescents, Model H accuracy was 90%.', 'Model H accuracy was 88%.', 'uncertain'],
  [
    'Before fine-tuning, Model R accuracy was 71%.',
    'After fine-tuning, Model R accuracy was 92%.',
    'conditions',
  ],
  [
    'In adults and children, Model R accuracy was 70%.',
    'In adults, Model R accuracy was 87%.',
    'uncertain',
  ],
])('checks the measurement context for %s', (a, b, status) => {
  const pair = inspect(a, b).find((g) => g.records.length === 2);
  expect(pair?.status).toBe(status);
  if (status !== 'difference') expect(pair?.normalized).toBeUndefined();
});
it('rejects planned, negated, and non-human counts', () => {
  for (const a of [
    'We never enrolled 125 participants.',
    'The target sample included 125 patients.',
    'We included 125 variables.',
    '本研究未纳入125名患者。',
  ]) {
    expect(inspect(a, 'We enrolled 137 participants.').some((g) => g.differs)).toBe(false);
  }
});
it('does not bind a numeric row to the prose of an adjacent section', () => {
  const paper = (id: string, score: string) => ({
    id,
    arxivId: '1706.03762v' + id,
    title: 'Attention Is All You Need',
    text:
      'Abstract\nThis is a shared overview of our controlled paper revision.\fTable 2\nTransformer (big) 28.4 ' +
      score +
      ' 2.3 · 10 19\nResidual Dropout We apply dropout to input embeddings before training the entire model.',
  });
  const diff = comparePaperVersions(paper('1', '41.0'), paper('7', '41.8'));
  expect(diff.hunks.find((h) => h.v2Text?.includes('41.8'))).toMatchObject({
    v1Text: 'Transformer (big) 28.4 41.0 2.3 · 10 19',
    v2Text: 'Transformer (big) 28.4 41.8 2.3 · 10 19',
    v1Page: 2,
    v2Page: 2,
  });
});
