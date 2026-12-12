import { expect, test } from 'vitest';
import {
  buildChunkSearchIndex,
  hierarchicalChunk,
  locateLine,
  searchChunksIndexed,
  verifyClaimAgainstSources,
  type HierarchicalChunk,
} from '../src/index';

function corpus(size: number): HierarchicalChunk[] {
  return Array.from({ length: size }, (_, i) => ({
    id: 'chunk-' + i,
    paperId: 'paper-' + (i % 8),
    chapter: i % 2 ? 'South' : 'North',
    section: 'Results',
    pageStart: i + 1,
    pageEnd: i + 1,
    chunkIndex: i,
    hasMath: false,
    text: (i % 2 ? 'coral' : 'amber') + ' orchard 果园 plot' + i,
  }));
}

test('equal scores retain query encounter order, original identity and source scope', () => {
  const chunks = corpus(4096);
  const index = buildChunkSearchIndex(chunks);
  // The last coral and first amber straddle a top-K boundary. Sorting ties by
  // chunk number instead of first matched term silently changes citations.
  const hits = searchChunksIndexed(index, 'coral amber', 2049);
  expect(hits).toHaveLength(2049);
  expect(hits[0]?.chunk).toBe(chunks[1]);
  expect(hits[2047]?.chunk).toBe(chunks[4095]);
  expect(hits[2048]?.chunk).toBe(chunks[0]);
  expect(hits[2047]?.score).toBe(hits[2048]?.score);
  expect(hits[0]?.score).toBe(0.6931);
  expect(hits[2048]?.matchedTerms).toEqual(['amber']);
  expect(searchChunksIndexed(index, 'orchard', { paperIds: [] })).toEqual([]);
  expect(searchChunksIndexed(index, 'plot4095', { paperId: 'paper-0' })).toEqual([]);
  const scoped = searchChunksIndexed(index, '果园 coral', {
    paperIds: new Set(['paper-0', 'paper-7']),
    chapterPrefix: 'SOUTH',
    topK: 3,
  });
  expect(scoped.map((hit) => hit.chunk.id)).toEqual(['chunk-7', 'chunk-15', 'chunk-23']);
  expect(scoped[0]?.matchedTerms).toEqual(['coral', '果园']);
});

const claim = 'OrchidDelta produced 76 fruits in group Alpine.';
function workflow(pageCount: number) {
  const pages = Array.from({ length: pageCount }, (_, i) => {
    const text = i === pageCount - 1 ? claim : 'Field observations recorded in orchard plot' + i;
    return { num: i + 1, text, lines: [{ str: text, x: 0, y: 0 }] };
  });
  const chunks = hierarchicalChunk('orchard', pages.map((p) => p.text).join('\f'));
  const index = buildChunkSearchIndex(chunks);
  const hits = searchChunksIndexed(index, 'OrchidDelta');
  const audit = verifyClaimAgainstSources(claim, hits);
  const rejected = verifyClaimAgainstSources(claim.replace('76', '912345'), hits);
  const line = locateLine(pages, hits[0]?.chunk.text ?? '', hits[0]?.chunk.pageStart);
  return { audit, rejected, line, hits };
}

function checkWorkflow(result: ReturnType<typeof workflow>, pageCount: number) {
  expect(result.hits).toHaveLength(1);
  expect(result.hits[0]?.chunk.pageStart).toBe(pageCount);
  expect(result.audit.verdict).toBe('grounded');
  expect(result.rejected.unverifiedNumbers).toContain('912345');
  expect(result.line).toMatchObject({ page: pageCount, lineText: claim, matchType: 'exact' });
}

test('local text-to-citation workflow grounds only the supported number', () => {
  checkWorkflow(workflow(17), 17);
});

// SW_PERF=1 pnpm --filter @scholarweave/research-engine exec vitest run test/scale.test.ts --silent=false
// Use the same file on both revisions. Quantiles describe this run, not confidence
// intervals. Keep raw observations for paired comparisons across fresh processes.
test.skipIf(process.env.SW_PERF !== '1')(
  'synthetic local scale profile',
  () => {
    const samples = Number(process.env.SW_SAMPLES ?? 30);
    if (!Number.isSafeInteger(samples) || samples < 1 || samples > 1000)
      throw new Error('SW_SAMPLES must be 1..1000');
    function measure<T>(stage: string, run: () => T, check: (value: T) => void) {
      const ms: number[] = [];
      for (let i = -3; i < samples; i++) {
        const start = performance.now();
        const result = run();
        const elapsed = performance.now() - start;
        check(result);
        if (i >= 0) ms.push(elapsed);
      }
      const sorted = [...ms].sort((a, b) => a - b);
      const quantile = (q: number) => sorted[Math.ceil(samples * q) - 1];
      console.log(
        JSON.stringify({
          kind: 'synthetic-local',
          node: process.version,
          platform: process.platform,
          stage,
          samples,
          warmups: 3,
          p50Ms: quantile(0.5),
          p95Ms: quantile(0.95),
          ms,
        }),
      );
    }

    // No PDF parsing, OCR, model, persistence, network or browser rendering.
    measure(
      'text-to-citation:541-pages',
      () => workflow(541),
      (result) => checkWorkflow(result, 541),
    );
    const chunks = corpus(50000);
    measure(
      'build:50000',
      () => buildChunkSearchIndex(chunks),
      (index) => {
        expect(index.chunks).toHaveLength(chunks.length);
        expect(searchChunksIndexed(index, 'plot49999')[0]?.chunk).toBe(chunks[49999]);
      },
    );
    const index = buildChunkSearchIndex(chunks);
    for (const [name, query, expected] of [
      ['broad', 'orchard', [0, 1, 2, 3, 4]],
      ['tie', 'coral amber', [1, 3, 5, 7, 9]],
      ['rare', 'plot49999', [49999]],
      ['missing', 'plot50000', []],
    ] as const) {
      measure(
        'warm:50000:' + name,
        () => searchChunksIndexed(index, query),
        (hits) => {
          expect(hits).toHaveLength(expected.length);
          expected.forEach((id, i) => expect(hits[i]?.chunk).toBe(chunks[id]));
        },
      );
    }
  },
  600000,
);
