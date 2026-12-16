import { expect, it } from 'vitest';
import { extractTableEvidence, orderLines } from '../src/pdf-dedup';

const line = (str: string, x: number, y: number, w: number) => ({ str, x, y, w, h: 11 });

it('reads a staggered abstract before the opposite column despite wide front matter and a margin stamp', () => {
  const input = [
    line('Full-width title', 80, 760, 430),
    line('Authors and affiliations', 100, 730, 390),
    line('Abstract', 160, 600, 48),
    line('left one', 90, 580, 180),
    line('left two', 90, 566, 180),
    line('left three', 90, 552, 180),
    line('left four', 90, 538, 180),
    line('right one', 308, 600, 210),
    line('right two', 308, 586, 210),
    line('right three', 308, 572, 210),
    line('right four', 308, 558, 210),
    line('margin stamp', 30, 450, 360),
  ];
  expect(orderLines(input.reverse()).map((l) => l.str)).toEqual([
    'Full-width title',
    'Authors and affiliations',
    'Abstract',
    'left one',
    'left two',
    'left three',
    'left four',
    'right one',
    'right two',
    'right three',
    'right four',
    'margin stamp',
  ]);
});

it('keeps a narrow table and opposing text separate, with a full-width table above both', () => {
  const input = [
    line('Method', 70, 740, 40),
    line('Validation', 230, 740, 55),
    line('Test', 350, 740, 25),
    line('Combined', 70, 725, 55),
    line('88.5', 230, 725, 25),
    line('86.4', 350, 725, 25),
    line('Table 1. Combined scores', 70, 710, 450),
    line('System', 90, 670, 40),
    line('EM', 210, 670, 20),
    line('F1', 266, 670, 15),
    line('Single', 90, 655, 35),
    line('80.0', 210, 655, 18),
    line('83.1', 260, 655, 21),
    line('Table 2. Test results', 70, 630, 220),
    line('Setup', 70, 615, 220),
    line('Right heading', 308, 670, 60),
    line('Unrelated text', 308, 655, 210),
    line('Right body', 308, 630, 210),
    line('Next sentence', 308, 615, 210),
  ];
  expect(orderLines(input).map((l) => l.str)).toEqual([
    'Method Validation Test',
    'Combined 88.5 86.4',
    'Table 1. Combined scores',
    'System EM F1',
    'Single 80.0 83.1',
    'Table 2. Test results',
    'Setup',
    'Right heading',
    'Unrelated text',
    'Right body',
    'Next sentence',
  ]);
});

it('retains each physical row of a sparse single-column results table for evidence links', () => {
  const input = [
    line('Table 1: Classification results', 45, 742, 145),
    line('Model', 60, 704, 30),
    line('Accuracy', 210, 704, 45),
    line('Recall', 360, 704, 31),
    line('Model A', 60, 686, 40),
    line('94%', 210, 686, 22),
    line('81%', 360, 686, 22),
    line('Model B', 60, 668, 40),
    line('96%', 210, 668, 22),
    line('87%', 360, 668, 22),
  ];
  const ordered = orderLines(input);
  expect(ordered.map((l) => l.str)).toEqual([
    'Table 1: Classification results',
    'Model Accuracy Recall',
    'Model A 94% 81%',
    'Model B 96% 87%',
  ]);
  expect(extractTableEvidence(input, ordered).tableCells).toContainEqual(
    expect.objectContaining({
      row: 'Model A',
      column: 'Recall',
      value: '81%',
      line: 'Model A 94% 81%',
    }),
  );
});

it('keeps a centred table of long descriptive cells in reading order between wide paragraphs', () => {
  const rows = ['A', 'B', 'C', 'D'].flatMap((name, i) => [
    line('Training run ' + name, 165, 665 - i * 12, 105),
    line('supervised baseline', 305, 665 - i * 12, 95),
    line('90.4', 430, 665 - i * 12, 20),
  ]);
  const page = [
    line('Table 4: Training results', 108, 710, 396),
    ...rows,
    line('The baseline uses a smaller vocabulary.', 108, 580, 396),
  ];
  expect(orderLines(page)[1]?.str).toBe('Training run A supervised baseline 90.4');
});
