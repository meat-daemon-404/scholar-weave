import { describe, expect, it } from 'vitest';
import {
  buildBidirectionalIndex,
  locateLine,
  hierarchicalChunk,
  searchChunks,
  verifyClaimAgainstSources,
  answerQuestionFromCorpus,
  DEMO_PAPER_V7,
} from '../src/index';

describe('evidence scope', () => {
  const hits = searchChunks(
    hierarchicalChunk(
      'study-v2',
      'Trees produced 76 fruits in group Alpine and 42 fruits in group Coast.',
    ),
    'fruits',
  );
  it('prefers a distant exact source over a local distractor', () => {
    const pages = [
      'A long shared preface for the wrong trial',
      'unrelated',
      'A long shared preface in Alpine',
    ].map((text, i) => ({ num: i + 1, text, lines: [{ str: text, x: 0, y: 0 }] }));
    expect(locateLine(pages, 'A long shared preface in Alpine', 1)?.page).toBe(3);
  });
  it('keeps arrays and math out of the reference index', () => {
    const index = buildBidirectionalIndex(
      'See array[2], `array[2]` and $X[2]$. Actual source [2].\n\nReferences\n[2] A. Example. Results.',
    );
    expect(index.byRefNum[2]).toHaveLength(1);
  });
  it('checks both range endpoints without dropping unary minus signs', () => {
    const ranges = searchChunks(hierarchicalChunk('ranges', 'Alpine change 76-85 kg.'), 'Alpine');
    expect(
      verifyClaimAgainstSources('Alpine change 76-99 kg [E1].', ranges).unverifiedNumbers,
    ).toContain('99');
    expect(
      verifyClaimAgainstSources('Alpine change 76–85 kg [E1].', ranges).unverifiedNumbers,
    ).toEqual([]);
  });
  it('preserves unary signs and detects an omitted percent unit', () => {
    const metric = (value: string) =>
      searchChunks(hierarchicalChunk('result', 'Alpine change ' + value + '.'), 'Alpine');
    expect(
      verifyClaimAgainstSources('Alpine change -76 kg [E1].', metric('76 kg')).unverifiedNumbers,
    ).toContain('-76');
    expect(
      verifyClaimAgainstSources('Alpine change 76 kg [E1].', metric('−76 kg')).unverifiedNumbers,
    ).toContain('76');
    expect(
      verifyClaimAgainstSources('Alpine change −76 kg [E1].', metric('-76 kg')).unverifiedNumbers,
    ).toEqual([]);
    expect(
      verifyClaimAgainstSources('Alpine change 76.', metric('76%')).unverifiedNumbers,
    ).toContain('76');
  });
  it('keeps bibliography numbers inside their referenced paper', () => {
    const pair = [
      ...hits,
      ...searchChunks(hierarchicalChunk('another', 'Elsewhere another trial [9].'), 'trial'),
    ];
    expect(
      verifyClaimAgainstSources('Alpine produced 76 fruits [E1] [9].', pair).unverifiedCitations,
    ).toContain('[9]');
    expect(
      verifyClaimAgainstSources('Alpine produced 76 fruits [9].', pair).unverifiedCitations,
    ).toContain('[9]');
    expect(verifyClaimAgainstSources('Another trial [E2] [9].', pair).unverifiedCitations).toEqual(
      [],
    );
  });
  it('checks each named group and unit', () => {
    expect(
      verifyClaimAgainstSources('Alpine produced 76 fruits, Coast produced 42 fruits.', hits)
        .unverifiedNumbers,
    ).toEqual([]);
    expect(
      verifyClaimAgainstSources('Alpine produced 42 fruits, Coast produced 76 fruits.', hits)
        .unverifiedNumbers,
    ).toEqual(['42', '76']);
    expect(
      verifyClaimAgainstSources('Alpine 组有 42 个果实，Coast 组有 76 个果实。', hits)
        .unverifiedNumbers,
    ).toHaveLength(2);
    expect(verifyClaimAgainstSources('Alpine produced 76 kg.', hits).unverifiedNumbers).toContain(
      '76',
    );
  });
  it('requires an existing source and page', () => {
    expect(
      verifyClaimAgainstSources('Alpine produced 76 fruits [E1] [P.92].', hits).unverifiedCitations,
    ).toContain('P.92');
    expect(
      verifyClaimAgainstSources('Alpine produced 76 fruits [E99].', hits).unverifiedCitations,
    ).toContain('[E99]');
    expect(verifyClaimAgainstSources('The mean is 8942.5 kg [9999].', []).groundednessScore).toBe(
      0,
    );
  });
  it('preserves original citations over PDF line breaks', () => {
    const qa = answerQuestionFromCorpus(
      hierarchicalChunk(DEMO_PAPER_V7.id, DEMO_PAPER_V7.text),
      'Transformer achieves how many BLEU on WMT 2014 English-to-German?',
    );
    expect([...qa.audit.unverifiedNumbers, ...qa.audit.unverifiedCitations]).toEqual([]);
  });
});
