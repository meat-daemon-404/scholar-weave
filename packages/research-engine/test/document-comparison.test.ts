import { describe, expect, it } from 'vitest';
import {
  orderLines,
  extractPaperMetadata,
  comparePaperVersions,
  computePaperFingerprint,
  findDuplicateInLibrary,
} from '../src/pdf-dedup';

const chapter =
  'Activation functions connect the learned features of deep neural networks. Each chapter concludes with a summary and practice exercises. ';
const textbook = { id: 'textbook', title: 'Deep Learning', text: chapter.repeat(700) };

describe('document comparison when reviewing suggested duplicates', () => {
  it('retains reading order on a single-column page with centred body lines and short endings', () => {
    const lines = [
      '1 Introduction',
      'Paper A',
      'Chapter 2',
      'Paper B',
      'Final result',
      'Paper C',
    ].map((str, index) => ({
      str,
      x: 100,
      y: 710 - 20 * index,
      w: index % 2 ? 410 : 72,
      h: 10,
    }));
    expect(orderLines([...lines].reverse()).map((l) => l.str)).toEqual(lines.map((l) => l.str));
  });

  it('skips a wrapped reuse notice but retains the arXiv dateline before it', () => {
    const sample = [
      'arXiv:2103.00014v2 [cs.CL] 2 Aug 2023',
      'Provided proper attribution is given, the author grants permission to',
      'use the figures for',
      'scholarly works.',
      'An Investigation of Local Evidence',
      'Authors: Jane Doe',
      'Abstract',
      'Findings',
    ].join('\n');
    expect(extractPaperMetadata(sample)).toMatchObject({
      title: 'An Investigation of Local Evidence',
      authors: ['Jane Doe'],
      arxivId: '2103.00014',
      year: 2023,
    });
  });

  it('accepts typeset whitespace and a Chinese title after a permission sentence', () => {
    const sample = [
      'Permission   to reproduce the diagrams',
      'is hereby granted.',
      '城市街区的光照分析',
      '作者：王芳、李明',
      '摘要',
      '标题：不应读取正文',
    ].join('\r\n');
    expect(extractPaperMetadata(sample)).toMatchObject({
      title: '城市街区的光照分析',
      authors: ['王芳', '李明'],
    });
  });

  it.each([
    'Permission to Learn',
    'Provided Attribution in Academic Publishing',
    'Permission to Learn Is Granted by Feedback.',
  ])('does not discard a title about permissions: %s', (title) => {
    expect(extractPaperMetadata(title + '\nAuthors: Jane Doe\nAbstract\nFindings.').title).toBe(
      title,
    );
  });

  it('never finishes an incomplete notice with body text or a second page', () => {
    const header = 'Permission is hereby granted to reproduce figures';
    for (const boundary of ['\nAbstract\n', '\f']) {
      expect(extractPaperMetadata(header + boundary + 'with attribution.\nBody').title).toBe(
        header,
      );
    }
    expect(extractPaperMetadata(header + '.\nAbstract\nBody', 'Local Study.pdf').title).toBe(
      'Local Study',
    );
  });

  it('recovers author groups separated by institutions and email rows in PDF reading order', () => {
    const text = [
      'Multi-Site Evaluation',
      'Lin Chen ∗ Alice Brown ∗ Oscar Garcia ∗ Sara King ∗',
      'Example University',
      'team@example.edu',
      'Maria Smith ∗ Aidan N. Jones ∗ † Łukasz Miller ∗',
      'Example Research',
      'group@example.org',
      'John Doe ∗ ‡',
      'Abstract',
      'Not An Author ∗',
    ].join('\n');
    const expected = [
      'Lin Chen',
      'Alice Brown',
      'Oscar Garcia',
      'Sara King',
      'Maria Smith',
      'Aidan N. Jones',
      'Łukasz Miller',
      'John Doe',
    ];
    const meta = extractPaperMetadata(text);
    expect(meta.authors).toEqual(expected);
    expect(meta.bibtex).toContain('author = {' + expected.join(' and ') + '}');
  });

  it('does not promote an unrelated heading after a marked author or an unmarked byline', () => {
    for (const lines of [
      ['Jane Doe *', 'University of Examples', 'Project Overview'],
      ['Jane Doe', 'University of Examples', 'Different Section *'],
    ]) {
      const text = ['Research Article', ...lines, 'Abstract', 'Findings'].join('\n');
      expect(extractPaperMetadata(text).authors).toEqual(['Jane Doe']);
    }
  });

  it('keeps decimal glyphs together only when the PDF positions actually touch', () => {
    const fragments = (nextX: number) => [
      { str: 'BLEU score of', x: 253, y: 344.4, w: 87.65, h: 9.96 },
      { str: '28', x: 343.13, y: 344.4, w: 9.97, h: 9.96 },
      { str: '.', x: 353.1, y: 344.4, w: 2.77, h: 9.96 },
      { str: '4', x: nextX, y: 344.4, w: 4.98, h: 9.96 },
      { str: '. The configuration', x: nextX + 4.98, y: 344.4, w: 99, h: 9.96 },
    ];
    expect(orderLines(fragments(355.87))[0]?.str).toBe('BLEU score of 28.4. The configuration');
    expect(orderLines(fragments(358.4))[0]?.str).toBe('BLEU score of 28. 4. The configuration');
    expect(orderLines(fragments(355.87).map((p) => ({ ...p, w: undefined })))[0]?.str).toContain(
      '28. 4.',
    );
    expect(
      orderLines([
        { str: '1.', x: 0, y: 0, h: 10, w: 10 },
        { str: ' 2 apples', x: 10, y: 0, h: 10, w: 50 },
      ])[0]?.str,
    ).toBe('1. 2 apples');
  });

  it('breaks a PDF at page boundaries and preserves both source page numbers across insertions', () => {
    const intro = 'Introduction\nThe trial used fixed validation splits and two learning rates.';
    const result = '2 Results\nOur model improved the score to 28.4 BLEU on the held-out set.';
    const a = { id: 'v1', title: 'Translation experiment', text: intro + '\f' + result };
    const b = {
      id: 'v2',
      title: a.title,
      text: intro + '\fTable of hyperparameters\f' + result.replace('28.4', '29.1'),
    };
    const diff = comparePaperVersions(a, b);
    expect(diff.hunks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'same', v1Page: 1, v2Page: 1 }),
        expect.objectContaining({ kind: 'added', v2Page: 2, v2Text: 'Table of hyperparameters' }),
        expect.objectContaining({ kind: 'modified', v1Page: 2, v2Page: 3, v1Text: result }),
      ]),
    );
    expect(diff.hunks).toHaveLength(3);
  });
  it('excludes repeated PDF page counters from comparison while retaining standalone measurements', () => {
    const text = [1, 2, 3, 4]
      .map((n) => 'Trial observations for batch ' + n + '\nMeasured score\n42\n' + n)
      .join('\f');
    const same = { id: 'a', title: 'Trial measurements', text };
    const diff = comparePaperVersions(same, { ...same, id: 'b' });
    expect(diff.hunks).toHaveLength(4);
    expect(diff.hunks.every((h) => h.v1Text?.endsWith('42'))).toBe(true);
    const single = { id: 'a', title: 'Single trial', text: 'The result was\n1' };
    expect(comparePaperVersions(single, { ...single, id: 'b' }).hunks[0]?.v1Text).toBe(single.text);
  });

  it('requires matching passages even if a textbook and a paper collide in SimHash', () => {
    const paper = {
      id: 'study',
      title: 'An attention model',
      text: 'The English to German translation task uses a large parallel corpus of sentences. '.repeat(
        450,
      ),
    };
    const bookFp = computePaperFingerprint(textbook.title, textbook.text);
    const studyFp = computePaperFingerprint(paper.title, paper.text);
    // Simulate the worst case for the candidate filter without changing either document.
    studyFp.simhashHex = bookFp.simhashHex;
    expect(
      findDuplicateInLibrary({ ...paper, fingerprint: studyFp }, [
        { ...textbook, fingerprint: bookFp },
      ]),
    ).toBeNull();
  });

  it('keeps renamed long copies and detects a one-number revision', () => {
    const original = { ...textbook, text: textbook.text + 'The result is 28.4 BLEU.' };
    const revised = { id: 'new', title: 'new', text: original.text.replace('28.4', '28.9') };
    const result = comparePaperVersions(original, revised);
    expect(result.isSameWork).toBe(true);
    expect(result.summary.modifiedParagraphs).toBe(1);
    expect(result.hunks[0]?.v1Text).toContain('28.4');
    expect(result.hunks[0]?.v2Text).toContain('28.9');
    expect(
      comparePaperVersions(original, { ...revised, text: original.text }).summary
        .unchangedParagraphs,
    ).toBe(1);
  });

  it('marks a changed sign as a revision while ignoring line wrapping', () => {
    const a = {
      id: 'a',
      title: 'Study',
      text: 'Method and evaluation\n\nThe treatment effect was -0.3 in the control group.',
    };
    const b = {
      id: 'b',
      title: 'Study',
      text: 'Method and\nevaluation\n\nThe treatment effect was +0.3 in the control group.',
    };
    expect(comparePaperVersions(a, b).hunks.map((h) => h.kind)).toEqual(['same', 'modified']);
  });
});
