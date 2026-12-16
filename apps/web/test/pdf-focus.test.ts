import { describe, it, expect } from 'vitest';
import type { PdfPage, LineLocateResult } from '@scholarweave/research-engine';
import {
  literalSpan,
  originalLine,
  originalLines,
  referenceHit,
  pageBounds,
} from '../src/lib/pdf-focus';

const row = { str: 'A score of 28.4 BLEU was recorded.', x: 32, y: 111, w: 125, h: 10 };
const page: PdfPage = { num: 4, text: row.str, lines: [row] };
const hit: LineLocateResult = {
  page: 4,
  lineIdx: 0,
  lineText: row.str,
  matchType: 'exact',
  score: 14,
};
const target = { page: 4, snippet: '28.4 BLEU' };

describe('matching a citation against the original PDF', () => {
  it('requires the same consecutive reference lines on the target page and preserves each PDF box', () => {
    const referenceLines = ['A. Apple and J. Orange.', 'Orchard studies.', 'Venue, 2019.'];
    const target = { page: 6, snippet: referenceLines[0]!, referenceLines };
    const lines = [referenceLines[0]!, 'Other study.', ...referenceLines, 'Next entry.'].map(
      (str, index) => ({ ...row, str, y: 240 - index * 12 }),
    );
    const p = { num: 6, text: lines.map((l) => l.str).join('\n'), lines };
    const hit = referenceHit(p, target);
    expect(hit).toMatchObject({ lineIdx: 2, matchType: 'exact' });
    expect(originalLines(p, hit, target)).toEqual(lines.slice(2, 5));
    expect(referenceHit({ ...p, num: 7 }, target)).toBeNull();
    expect(referenceHit({ ...p, lines: lines.slice(0, 4) }, target)).toBeNull();
    expect(referenceHit({ ...p, lines: [...lines, ...lines] }, target)).toBeNull();
    expect(referenceHit(p, { ...target, referenceLines: referenceLines.slice(1) })).toBeNull();
    expect(originalLines({ ...p, ocrStatus: 'recognized' }, hit, target)).toEqual([]);
    expect(
      originalLines(
        { ...p, lines: lines.map((l, i) => (i === 3 ? { ...l, w: undefined } : l)) },
        hit,
        target,
      ),
    ).toEqual([]);
  });
  it('uses only a complete match on the same page and indexed line', () => {
    expect(originalLine(page, hit, target)).toEqual(row);
    expect(originalLine(page, { ...hit, matchType: 'lcs' }, target)).toBeNull();
    expect(originalLine(page, { ...hit, page: 3 }, target)).toBeNull();
    expect(originalLine(page, hit, { ...target, page: 5 })).toBeNull();
    expect(originalLine(page, hit, { ...target, snippet: '28.4 BLEU on another line' })).toBeNull();
    expect(originalLine(page, { ...hit, lineIdx: 1 }, target)).toBeNull();
    expect(originalLine(page, { ...hit, lineText: 'stale' }, target)).toBeNull();
    expect(originalLine(page, hit, { ...target, original: false })).toBeNull();
  });
  it('refuses OCR and synthetic text coordinates, including a fallback after OCR failure', () => {
    for (const ocrStatus of ['recognized', 'empty', 'failed'] as const)
      expect(originalLine({ ...page, ocrStatus }, hit, target)).toBeNull();
    for (const change of [{ w: 0 }, { h: undefined }, { x: NaN }, { y: Infinity }, { w: -20 }])
      expect(originalLine({ ...page, lines: [{ ...row, ...change }] }, hit, target)).toBeNull();
  });
  it('skips numeric substrings and finds the next literal occurrence', () => {
    const s = '128.4 vs 28.4 BLEU';
    expect(literalSpan(s, '28.4')).toEqual({ start: 9, end: 13 });
    for (const prefix of ['-', '+', '−', '.', 't', '7'])
      expect(literalSpan(prefix + '28.4', '28.4')).toBeNull();
    expect(literalSpan('28.44', '28.4')).toBeNull();
    expect(literalSpan('28.4', '28')).toBeNull();
    expect(literalSpan('28.4', '')).toBeNull();
    expect(literalSpan('28.4, verified', '28.4')).toEqual({ start: 0, end: 4 });
  });
});
describe('matching the displayed PDF page at different zooms', () => {
  it('lets the PDF viewport map the crop and Y-axis before normalizing', () => {
    for (const scale of [1, 1.25, 3]) {
      const view = {
        width: 500 * scale,
        height: 700 * scale,
        convertToViewportPoint: (x: number, y: number) => [(x - 12) * scale, (735 - y) * scale],
      };
      const box = pageBounds(row, view)!;
      expect(box.left).toBeCloseTo(0.04);
      expect(box.width).toBeCloseTo(0.25);
      expect(box.top).toBeCloseTo((735 - 111 - 8.8) / 700);
      expect(box.height).toBeCloseTo(10.8 / 700);
    }
  });
  it('keeps a rotated line inside the page and does not clamp off-page locations to a fake hit', () => {
    const rotated = {
      width: 700,
      height: 500,
      convertToViewportPoint: (x: number, y: number) => [y, x],
    };
    const box = pageBounds(row, rotated)!;
    expect(box.left).toBeCloseTo(109 / 700);
    expect(box.top).toBeCloseTo(32 / 500);
    expect(box.height).toBeCloseTo(0.25);
    expect(box.width).toBeCloseTo(10.8 / 700);
    expect(pageBounds({ ...row, x: -2 }, rotated)?.top).toBe(0);
    expect(pageBounds({ ...row, x: -25 }, rotated)).toBeNull();
    expect(pageBounds({ ...row, x: 515 }, rotated)).toBeNull();
    expect(pageBounds(row, { ...rotated, width: 0 })).toBeNull();
  });
});
