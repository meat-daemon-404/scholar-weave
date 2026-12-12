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
