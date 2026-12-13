import { expect, it } from 'vitest';
import { comparePaperVersions, hierarchicalChunk, extractOutlineTree } from '../src/pdf-dedup';
import { DEMO_PAPER_V7 } from '../src/demo-corpus';

it('binds evidence to its own section after crossing from a subsection to a new section', () => {
  const chunks = hierarchicalChunk('attention', DEMO_PAPER_V7.text);
  const training = chunks.find((chunk) => chunk.text.includes('28.4 BLEU'));
  expect(training).toMatchObject({ section: '5 Training', pageStart: 4, pageEnd: 4 });
  expect(chunks.find((chunk) => chunk.text.includes('Bahdanau'))?.section).toBe('References');
});
it('keeps the headings for two sections on the same page in step with the table of contents', () => {
  const paper =
    '1 Background\nPreviously reported.\n2 Results\nMeasured here.\f参考文献\n[1] A. Author, 2025.';
  const sections = hierarchicalChunk('file', paper);
  expect(sections.map((c) => c.section)).toEqual(['1 Background', '2 Results', '参考文献']);
  expect(sections.map((c) => c.section)).toEqual(extractOutlineTree(paper).map((n) => n.title));
  expect(sections[1]?.text).not.toContain('Previously');
});
it('keeps section titles and source pages across PDF rows without turning years and footnotes into headings', () => {
  const paper = [
    '5 Training',
    'Earlier experiments addressed English text.',
    '5.1 Dataset',
    'We used the WMT',
    '2014 English-French dataset consisting of paired translations.',
    '5 We used the estimates from the previous experiment in our analysis.',
    '5.2 Hardware',
    'This run used eight GPUs.',
  ].join('\n');
  const titles = ['5 Training', '5.1 Dataset', '5.2 Hardware'];
  expect(extractOutlineTree(paper).map((row) => row.title)).toEqual(titles);
  expect(hierarchicalChunk('wmt', paper).map((c) => c.section)).toEqual(titles);
  const a = { id: 'a', title: 'Training data', text: paper };
  const b = { id: 'b', title: a.title, text: paper.replace('eight', 'sixteen') };
  const result = comparePaperVersions(a, b);
  expect(result.hunks.find((h) => h.kind === 'modified')).toMatchObject({
    section: '5.2 Hardware',
    v1Page: 1,
    v2Page: 1,
  });
});
