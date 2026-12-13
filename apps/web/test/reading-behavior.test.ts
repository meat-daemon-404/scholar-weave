import { expect, it, vi } from 'vitest';
import {
  DEMO_PAPER_V1,
  DEMO_PAPER_V7,
  DEMO_TEXTBOOK_EXCERPT,
  readerParagraphs,
} from '@scholarweave/research-engine';
import { focusTerms, focusLine, excerptRanges, excerptWindow } from '../src/lib/excerpt-focus';
import { chapterLinks, correspondingMeasure, headingMatches } from '../src/lib/reading-links';
import { sampleTranslation } from '../src/lib/sample-translations';
import { versionRanges } from '../src/lib/version-ranges';
import { pdfOutline } from '../src/lib/pdf-outline';

it('keeps one verbatim experimental sentence rather than the section label or the next claim', () => {
  const source =
    'OrchidDelta trial\nDetails. Trees produced 76 fruits in group Alpine. Coast had 42 fruits.';
  const hit = focusLine(source, focusTerms('OrchidDelta Alpine fruits'));
  expect(hit).toBe('Trees produced 76 fruits in group Alpine.');
  expect(source.includes(hit)).toBe(true);
  const line = 'The score is 28.4 BLEU and not 128.4 points.';
  const matched = excerptRanges(line, focusTerms('What was the 28.4 BLEU score?'));
  expect(matched.map((range) => line.slice(range.start, range.end))).toEqual([
    'score',
    '28.4 BLEU',
  ]);
  expect(matched[1]?.measure).toBe(true);
});

it('keeps the measurement in a bounded literal highlight when the text layer is a single long row', () => {
  const row =
    'Introductory paragraph '.repeat(45) +
    'Training achieved 41.8 BLEU ' +
    'after training '.repeat(120);
  const result = focusLine(row, focusTerms('BLEU'));
  expect(row).toContain(result);
  expect(result).toContain('41.8 BLEU');
  expect(result.length).toBeLessThanOrEqual(300);
});

it('selects the literal score following a metric, even with a more keyword-dense heading', () => {
  const terms = focusTerms('Transformer 在 WMT 2014 上的 BLEU 得分是多少？');
  const line =
    'BLEU, establishing a new state-of-the-art BLEU score of 28.4. The configuration of this model is';
  const sample =
    'On the WMT 2014 English-to-German translation task, the big transformer model (Transformer (big)\n' +
    line;
  expect(focusLine(sample, terms)).toBe(
    'BLEU, establishing a new state-of-the-art BLEU score of 28.4.',
  );
  const values = excerptRanges(line, terms).filter((r) => r.measure);
  expect(values.map((r) => line.slice(r.start, r.end))).toEqual(['BLEU score of 28.4']);
  const percent = 'Accuracy: 96.3% versus a baseline of 90%.';
  const [match] = excerptRanges(percent, focusTerms('Accuracy 96.3'));
  expect(percent.slice(match?.start, match?.end)).toBe('Accuracy: 96.3%');
  expect(excerptRanges('BLEU in table 2', terms).some((r) => r.measure)).toBe(false);
  expect(excerptRanges('BLEU score of\n41.8', terms).some((r) => r.measure)).toBe(false);
});
it('keeps the opened excerpt visible on the matching evidence card', () => {
  const row = 'Our experiment achieved 41.8 BLEU on the held-out test set.';
  const source =
    'Background from another line. '.repeat(21) + '\n' + row + '\n' + 'Following text. '.repeat(60);
  const card = excerptWindow(source, row);
  expect(card).toContain(row);
  expect(card.length).toBeLessThanOrEqual(482);
  expect(source).toContain(card.replace(/^…|…$/g, ''));
  expect(excerptWindow('A short line', 'not found')).toBe('A short line');
});

it('pairs every bundled paragraph and never presents it as a translation of a real document', () => {
  const sources = [DEMO_PAPER_V7.text, DEMO_PAPER_V1.text, DEMO_TEXTBOOK_EXCERPT];
  for (const source of sources) {
    for (const block of readerParagraphs(source)) {
      expect(sampleTranslation('demo', block.text)).toBeTruthy();
      expect(sampleTranslation('upload', block.text)).toBeUndefined();
      expect(sampleTranslation('arxiv', block.text)).toBeUndefined();
    }
  }
  expect(sampleTranslation('demo', 'A new paragraph')).toBeUndefined();
});

it('matches a translated measurement only with a complete, equal number and the same unit', () => {
  expect(correspondingMeasure('after training for 3.5 days on 8 P100 GPUs', '用时 3.5 天')).toBe(
    '3.5 天',
  );
  expect(correspondingMeasure('28.4 BLEU', '128.4 BLEU')).toBeUndefined();
  expect(correspondingMeasure('28.4 BLEU', '28.4 天')).toBeUndefined();
  expect(correspondingMeasure('41.8 BLEU', '达到 41.8 BLEU。')).toBe('41.8 BLEU');
});

it('anchors two titles inside a paragraph and distinguishes a repeated title on another page', () => {
  const links = chapterLinks(
    readerParagraphs('1 Introduction\nSome context.\n2 Analysis\nDATA\f3 Analysis\nMORE'),
    [
      { title: 'Introduction', page: 1, id: 'intro', level: 1 },
      { title: '2 Analysis', page: 1, id: 'one', level: 2 },
      { title: 'Analysis', page: 2, id: 'two', level: 2 },
    ],
  );
  expect(links.byParagraph.get(0)?.get(0)).toBe('intro');
  expect(links.byParagraph.get(0)?.get(2)).toBe('one');
  expect(links.byId.get('two')).toBe(1);
  expect(headingMatches('Analysis', '3.1 Analysis')).toBe(true);
  expect(headingMatches('3.2 Analysis', '3.1 Analysis')).toBe(false);
  expect(headingMatches('Analysis', 'Analysis is repeated here.')).toBe(false);
});

it('resolves nested PDF bookmarks and skips invalid targets without losing their children', async () => {
  const ref = { num: 37, gen: 0 };
  const getPageIndex = vi.fn(async () => 3);
  const headings = await pdfOutline(
    {
      getOutline: async () => [
        { title: '  Front  matter ', dest: [0] },
        {
          title: 'External',
          dest: null,
          items: [
            { title: 'Train', dest: 'named', items: [{ title: 'Costs', dest: [ref] }] },
            { title: 'Train', dest: [ref] },
            { title: 'Unavailable', dest: 'broken' },
            { title: 'Off the end', dest: [5] },
          ],
        },
      ],
      getDestination: async (name) => {
        if (name === 'named') return [ref, { name: 'Fit' }];
        throw Error('Invalid name');
      },
      getPageIndex,
    },
    5,
  );
  expect(headings.map(({ page, title, level }) => [page, title, level])).toEqual([
    [1, 'Front matter', 1],
    [4, 'Train', 2],
    [4, 'Costs', 3],
  ]);
  expect(getPageIndex).toHaveBeenCalledTimes(1);
  expect(new Set(headings.map((item) => item.id)).size).toBe(3);
});

it('allows the extracted text outline to take over when a PDF has corrupt bookmarks', async () => {
  expect(
    await pdfOutline(
      {
        getOutline: async () => {
          throw new Error('Damaged bookmark stream');
        },
        getDestination: async () => null,
        getPageIndex: async () => 0,
      },
      8,
    ),
  ).toEqual([]);
});

it('isolates distant revisions without coloring unchanged sentences or splitting Unicode content', () => {
  const a = 'The old model scored 28.4 BLEU.\n结果提高 7% 🧪';
  const b = 'The new model scored 28.9 BLEU. 结果提高 8% 📈';
  const { left, right } = versionRanges(a, b);
  expect(left.map(({ start, end }) => a.slice(start, end))).toEqual(['old', '4', '7', '🧪']);
  expect(right.map(({ start, end }) => b.slice(start, end))).toEqual(['new', '9', '8', '📈']);
  expect(versionRanges('two words', 'two\nwords')).toEqual({ left: [], right: [] });
});

it('keeps the surrounding text outside an insertion and a large OCR replacement', () => {
  expect(versionRanges('raw data', 'raw tabular data')).toEqual({
    left: [],
    right: [{ start: 4, end: 11 }],
  });
  const a = 'a ' + '中'.repeat(1000) + ' end';
  const b = 'a ' + '英'.repeat(1200) + ' end';
  expect(versionRanges(a, b)).toEqual({
    left: [{ start: 2, end: 1002 }],
    right: [{ start: 2, end: 1202 }],
  });
});
