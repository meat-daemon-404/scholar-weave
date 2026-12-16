import { describe, expect, it } from 'vitest';
import type { PdfPage } from '@scholarweave/research-engine';
import {
  findMeasurements,
  manualNote,
  pairKey,
  restorePair,
  sourceContext,
} from '../src/lib/source-pair';

function page(num: number, text: string): PdfPage {
  return { num, text, lines: [] };
}

describe('manual source review', () => {
  it('keeps the table header, the prior page and the continued sentence separate', () => {
    const pages = [
      page(
        1,
        'Table 2: Evaluation on the dev set.\nModel Task\nEM/F1\nModel A 71.5/84.1\nWe repeated the evaluation using a\n1',
      ),
      page(
        2,
        'Table 3: Unrelated results.\nModel F1\nOther 1 2\nteacher trained on more data.\nIn this case we were able to reach a score of 75.8 F1 and\n66.2 EM.',
      ),
    ];
    const pair = [findMeasurements(pages, '84.1')[0]!, findMeasurements(pages, '75.8')[0]!];
    const note = manualNote(pages, pair);
    expect(note).toContain('未经自动核验');
    expect(note).toContain('Table 2');
    expect(note).toContain('表头候选 · Model Task  EM/F1');
    expect(note).toContain('第 1 页末');
    expect(note).toContain('下文 · 66.2 EM.');
    expect(note).not.toContain('Table 3');
  });
  it('only restores the exact positions for the same document and same text', () => {
    const pages = [page(1, 'Study 13.25% results\nA 3.25％'), page(2, 'B 3.75%')];
    const rows = [...findMeasurements(pages, '3.25%'), ...findMeasurements(pages, '3.75')];
    expect(rows).toHaveLength(2);
    expect(findMeasurements(pages, '3.2')).toEqual([]);
    const key = pairKey('paper1', rows);
    expect(restorePair(pages, 'paper1', key)).toEqual(rows);
    expect(restorePair(pages, 'paper2', key)).toEqual([]);
    expect(restorePair([pages[0]!, page(2, 'Another B 3.75%')], 'paper1', key)).toEqual([]);
    expect(restorePair([pages[0]!, page(2, '\nB 3.75%')], 'paper1', key)).toEqual([]);
  });
  it('keeps OCR opt-in and never borrows table context for its candidates', () => {
    const pages: PdfPage[] = [
      { ...page(1, 'Table 1: Results\nModel EM/F1\nB 3.25/4.28'), ocrStatus: 'recognized' },
    ];
    expect(findMeasurements(pages, '3.25')).toEqual([]);
    const rows = findMeasurements(pages, '3.25', true);
    expect(sourceContext(pages, rows[0]!)).toEqual([]);
    expect(manualNote(pages, rows)).toContain('OCR 候选');
    expect(restorePair([page(1, pages[0]!.text)], 'id', pairKey('id', rows))).toEqual([]);
  });
});
