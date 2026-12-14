import { expect, it } from 'vitest';
import {
  comparePaperVersions,
  extractTableEvidence,
  orderLines,
  type PdfPage,
} from '../src/pdf-dedup';

function study(version: number, result: string, slot = 1) {
  const item = (str: string, x: number, y: number, w: number) => ({ str, x, y, w, h: 10 });
  const input = [
    item('Table 6: Models compared across two distinct datasets.', 0, 140, 300),
    item('French', 98, 120, 38),
    item('Chinese', 150, 120, 44),
    item('Experimental run', 0, 105, 78),
    item(result, slot ? 158 : 104, 105, 20),
    item('Our best result on the second dataset was 72.3, after regularization.', 0, 65, 335),
    item(
      'The experiment used a balanced training corpus and held out validation data.',
      0,
      50,
      370,
    ),
  ];
  const lines = orderLines(input);
  const text = lines.map((l) => l.str).join('\n');
  const page: PdfPage = { num: version, text, lines, ...extractTableEvidence(input, lines) };
  return {
    id: 'trial' + version,
    arxivId: '2301.45678v' + version,
    title: 'Test of sparse tables',
    text,
    pages: [page],
  };
}

it('compares a physical column after a missing value and preserves verbatim evidence in both directions', () => {
  const a = study(1, '72.3'),
    b = study(2, '73.7');
  const forward = comparePaperVersions(a, b),
    backward = comparePaperVersions(b, a);
  expect(forward.tableChanges).toHaveLength(1);
  const change = forward.tableChanges![0]!;
  expect(change.a).toMatchObject({
    table: 'Table 6',
    page: 1,
    row: 'Experimental run',
    column: 'Chinese',
    value: '72.3',
    line: 'Experimental run 72.3',
  });
  expect(change.b).toMatchObject({ page: 2, column: 'Chinese', value: '73.7' });
  expect(change.mentions).toEqual([
    { paperId: b.id, page: 2, line: b.pages[0]!.lines[3]!.str, value: '72.3' },
  ]);
  expect(backward.tableChanges![0]).toEqual({
    a: change.b,
    b: change.a,
    mentions: change.mentions,
  });
  expect(backward.recommendedKeepId).toBe(forward.recommendedKeepId);
});

it('does not compare another column, OCR, duplicate labels, changed units or formatting alone', () => {
  const a = study(1, '72.3');
  const b = study(2, '72.9');
  const page = b.pages[0]!;
  for (const other of [
    study(2, '72.9', 0),
    study(2, '72.30'),
    study(2, '72.9%'),
    { ...b, pages: [{ ...page, ocrStatus: 'recognized' as const }] },
    { ...b, pages: [page, { ...page, num: 3 }] },
  ])
    expect(comparePaperVersions(a, other).tableChanges).toEqual([]);
});

it('keeps colliding revisions and additions paired through a swap', () => {
  const shared = 'The experiment measured fresh fruit yield under controlled light. ';
  const a = {
    id: 'old',
    title: 'Growth experiment',
    text: [shared + '12.0', shared + '12.0 with less water'].join('\f'),
  };
  const b = {
    id: 'new',
    title: a.title,
    text: [
      shared + '12.0 with less water and air',
      shared + '12.0 during dry weather',
      'Appendix',
    ].join('\f'),
  };
  const one = comparePaperVersions(a, b),
    two = comparePaperVersions(b, a);
  expect(one.isSameWork).toBe(true);
  expect(one.hunks.length).toBeGreaterThan(1);
  expect(one.hunks.map((h) => [h.section, h.v1Page, h.v2Page, h.v1Text, h.v2Text])).toEqual(
    two.hunks.map((h) => [h.section, h.v2Page, h.v1Page, h.v2Text, h.v1Text]),
  );
  expect(one.summary.addedParagraphs).toBe(two.summary.removedParagraphs);
  expect(one.summary.modifiedParagraphs).toBe(two.summary.modifiedParagraphs);
});
