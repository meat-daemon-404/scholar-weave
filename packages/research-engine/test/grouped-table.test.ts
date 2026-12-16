import { expect, it } from 'vitest';
import {
  comparePaperVersions,
  extractTableEvidence,
  orderLines,
  scanConsistency,
  type PdfPage,
} from '../src';

function cell(str: string, x: number, y: number, w: number) {
  return { str, x, y, w, h: 10 };
}
function table(
  parents: string[],
  values: string[],
  metrics = ['Accuracy (%)'],
  offset = 0,
): PdfPage {
  const width = metrics.length * 100;
  const items = [
    cell('Table 4: Model results', 24, 700, 325),
    ...parents.map((name, i) => cell(name, 130 + (width - 100) / 2 + i * width + offset, 682, 58)),
    cell('Model', 24, 666, 45),
    ...[...metrics, ...metrics].map((name, i) => cell(name, 130 + 100 * i, 666, 58)),
    cell('Model R', 24, 650, 45),
    ...values.flatMap((value, i) => (value ? [cell(value, 150 + 100 * i, 650, 17)] : [])),
  ];
  const lines = orderLines(items);
  return {
    num: 2,
    text: lines.map((l) => l.str).join('\n'),
    lines,
    ...extractTableEvidence(items, lines),
  };
}
function inspect(claim: string, page: PdfPage) {
  const text = 'Abstract\nModel R ' + claim;
  const lines = text.split('\n').map((s, i) => cell(s, 24, 700 - i * 16, 260));
  return scanConsistency([{ num: 1, text, lines }, page]).groups;
}

it('retains ambiguity when one of two identically named columns is blank', () => {
  for (const values of [
    ['', '85'],
    ['85', ''],
  ]) {
    const groups = inspect('accuracy was 92%.', table([], values));
    expect(groups.some((g) => g.differs)).toBe(false);
    expect(groups.flatMap((g) => g.records).find((r) => r.kind === 'table')).toMatchObject({
      value: '85',
      anchorLine: 'Model R 85',
    });
  }
});
it('distinguishes sparse test from validation even if there is only one number in the row', () => {
  const page = table(['Validation', 'Test'], ['', '88']);
  expect(inspect('validation accuracy was 92%.', page).some((g) => g.status === 'conditions')).toBe(
    true,
  );
  expect(inspect('accuracy was 92%.', page).some((g) => g.differs)).toBe(false);
  const conflict = inspect('test accuracy was 92%.', page).find((g) => g.differs);
  expect(conflict?.records.at(-1)).toMatchObject({
    value: '88',
    tablePosition: 'Model R × Test / Accuracy (%)',
    anchorLine: 'Model R 88',
  });
});
it.each([
  ['Validation', 'Test'],
  ['验证集', '测试集'],
])('binds the correct leaf in adjacent %s / %s spans', (dev, test) => {
  const page = table([dev, test], ['92', '84', '88', '86'], ['Accuracy (%)', 'Recall (%)']);
  const conflicts = inspect('test accuracy was 92%.', page).filter((g) => g.differs);
  expect(conflicts.map((g) => g.records.map((r) => r.value))).toEqual([['92', '88']]);
  expect(conflicts[0]!.records[1]!.tablePosition).toBe('Model R × ' + test + ' / Accuracy (%)');
  expect(inspect('validation accuracy was 92%.', page).some((g) => g.differs)).toBe(false);
});
it('does not infer a split from a misaligned header, duplicate labels or named experiments', () => {
  for (const page of [
    table(['Validation', 'Test'], ['', '85'], undefined, 55),
    table(['Test', 'Test'], ['', '85']),
    table(['Run X', 'Run Y'], ['', '85']),
  ]) {
    expect(inspect('accuracy was 92%.', page).some((g) => g.differs)).toBe(false);
  }
});
it('never describes reordered parent columns as a revision of the same measurement', () => {
  function study(version: number, page: PdfPage) {
    return {
      id: 'trial' + version,
      arxivId: '2301.45678v' + version,
      title: 'Comparing sparse grouped tables',
      text: page.text,
      pages: [page],
    };
  }
  const a = study(1, table(['Validation', 'Test'], ['92', '88']));
  const b = study(2, table(['Test', 'Validation'], ['88', '92']));
  expect(comparePaperVersions(a, b).tableChanges).toEqual([]);
  const c = study(3, table(['Validation', 'Test'], ['92', '89']));
  expect(comparePaperVersions(a, c).tableChanges?.map((x) => [x.a.value, x.b.value])).toEqual([
    ['88', '89'],
  ]);
});

it('keeps both physical readings when the same numeral occurs in two groups', () => {
  const page = table(['Test', 'Validation'], ['89', '89']);
  const conflicts = inspect('validation accuracy was 92%.', page).filter((g) => g.differs);
  expect(conflicts.map((g) => g.records.at(-1)?.tablePosition)).toEqual([
    'Model R × Validation / Accuracy (%)',
  ]);
});
it('attaches the benchmark heading, not just the leaf metric', () => {
  const page = table(['CIFAR-10', 'CIFAR-100'], ['92', '88']);
  const conflicts = inspect('accuracy was 92% on CIFAR-100.', page).filter((g) => g.differs);
  expect(conflicts.map((g) => g.records.map((r) => r.value))).toEqual([['92', '88']]);
  expect(inspect('accuracy was 92% on CIFAR-10.', page).some((g) => g.differs)).toBe(false);
});
it('does not discard a named test set when distinguishing model names from split names', () => {
  const groups = inspect(
    'accuracy was 92% on the Orchard test set.',
    table(['Validation', 'Test'], ['', '85']),
  );
  expect(groups.some((g) => g.differs)).toBe(false);
  expect(groups.some((g) => g.reason?.includes('orchard'))).toBe(true);
});

it.each([true, false])(
  'keeps costs out of BLEU when the cost group comes first: %s',
  (costFirst) => {
    const groups = costFirst ? ['Cost', 'BLEU'] : ['BLEU', 'Cost'];
    const values = costFirst ? ['3.2', '4.7', '32.8', '39.6'] : ['32.8', '39.6', '3.2', '4.7'];
    const items = [
      cell('Table 2: Translation results on WMT 2016', 24, 700, 426),
      ...groups.map((name, i) => cell(name, 178 + i * 190, 682, 46)),
      cell('Model', 24, 674, 50),
      ...['EN-DE', 'EN-FR', 'EN-DE', 'EN-FR'].map((name, i) => cell(name, 130 + 95 * i, 666, 48)),
      cell('Transformer (big)', 24, 650, 94),
      ...values.map((v, i) => cell(v, 142 + 95 * i, 650, 24)),
    ];
    const lines = orderLines(items);
    const page = {
      num: 3,
      text: lines.map((l) => l.str).join('\n'),
      lines,
      ...extractTableEvidence(items, lines),
    };
    const readings = scanConsistency([page])
      .groups.flatMap((g) => g.records)
      .filter((r) => r.kind === 'table' && r.metric === 'BLEU');
    expect(readings.map((r) => r.value).sort()).toEqual(['32.8', '39.6']);
  },
);
it('does not align indistinguishable aliases for the same split across two experiments', () => {
  const page = table(['Test set', 'Test'], ['', '85']);
  expect(inspect('test accuracy was 92%.', page).some((g) => g.differs)).toBe(false);
});
