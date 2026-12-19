import { expect, it } from 'vitest';
import { createEvidenceSelector, type HierarchicalChunk, type RagSearchHit } from '../src';

it.each(['sorted', 'unsorted', 'fragmented', 'repeated runs'])(
  'preserves reference order and cutoff: %s',
  (mode) => {
    const chunks: HierarchicalChunk[] = Array.from(
      { length: mode === 'fragmented' ? 1200 : 400 },
      (_, i) => ({
        id: 'duplicate-id',
        paperId:
          'paper#' +
          (mode === 'fragmented'
            ? i % 2
            : mode === 'repeated runs'
              ? Math.floor(i / 20) % 3
              : Math.floor(i / 100)),
        chapter: '',
        section: '',
        pageStart: mode === 'unsorted' ? i % 7 : Math.floor(i / 9),
        pageEnd: i % 7,
        chunkIndex: i,
        text: 'same',
        hasMath: false,
      }),
    );
    chunks.splice(2, 0, chunks[1]!, chunks[1]!, { ...chunks[1]! });
    const select = createEvidenceSelector(chunks);
    for (let round = 0; round < 96; round++) {
      const candidates: RagSearchHit[] = Array.from({ length: round % 17 }, (_, i) => ({
        chunk: chunks[(round * 7 + i * 31) % chunks.length]!,
        score: 1,
        matchedTerms: ['same'],
      }));
      const hits = candidates.slice(0, 5);
      const keys = new Set(hits.map(({ chunk: c }) => c.paperId + '#' + c.pageStart));
      const extra = chunks.filter((c) => keys.has(c.paperId + '#' + c.pageStart));
      const expected = [
        ...new Set([...hits.map((h) => h.chunk), ...extra, ...candidates.map((h) => h.chunk)]),
      ].slice(0, 32);
      const actual = select(hits, candidates);
      expect(actual).toHaveLength(expected.length);
      expect(actual.every((chunk, i) => chunk === expected[i])).toBe(true);
    }
  },
);

it('reserves cross-paper context without leaking another page or changing the leading ids', () => {
  const pool = ['a', 'b', 'c'].flatMap((paperId) =>
    Array.from({ length: 64 }, (_, i) => ({
      id: paperId + i,
      paperId,
      chapter: '',
      section: '',
      pageStart: i === 1 ? 2 : 1,
      pageEnd: 1,
      chunkIndex: i,
      text: 'test',
      hasMath: false,
    })),
  );
  const first = [pool[0]!, pool[64]!].map((chunk) => ({ chunk, score: 1, matchedTerms: [] }));
  const selected = createEvidenceSelector(pool)(first, first, true);
  expect(selected.slice(0, 2)).toEqual(first.map((h) => h.chunk));
  expect(selected.filter((c) => c.paperId === 'b')).toHaveLength(16);
  expect(selected.every((c) => c.pageStart === 1 && c.paperId !== 'c')).toBe(true);
});
