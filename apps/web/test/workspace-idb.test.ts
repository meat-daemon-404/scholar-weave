import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearMemoryIdbFallback,
  deletePaperAll,
  deletePaperDocument,
  getIdbMemoryStats,
  loadAllPaperDocuments,
  loadPaperMetaList,
  loadPaperPages,
  loadPdfBinary,
  savePaperColdHot,
  savePaperDocument,
  savePdfBinary,
} from '../src/lib/pdf-idb';
import { analyzePaperInWorker, findDuplicateInWorker } from '../src/lib/research-worker-client';
import type { WorkspacePaper } from '../src/lib/workspace-store';

describe('IndexedDB v3 cold/hot paper persistence & worker client fallback', () => {
  beforeEach(() => {
    clearMemoryIdbFallback();
  });

  it('roundtrips a 541-page textbook with >100k chars and >200 chunks without truncation', async () => {
    const pages = Array.from({ length: 541 }, (_, idx) => {
      const pageNum = idx + 1;
      const body = `Page ${pageNum}: Deep learning equations and derivations — ${'x'.repeat(210)}`;
      return {
        num: pageNum,
        text: body,
        lines: [{ str: body, x: 40, y: 740, w: 480, h: 14 }],
      };
    });
    const fullText = pages.map((p) => p.text).join('\f');
    const chunks = Array.from({ length: 220 }, (_, idx) => ({
      id: `udl-c-${idx + 1}`,
      paperId: 'udl-541-full',
      chapter: `Chapter ${Math.floor(idx / 20) + 1}`,
      section: `Section ${(idx % 20) + 1}`,
      pageStart: Math.min(541, idx * 2 + 1),
      pageEnd: Math.min(541, idx * 2 + 2),
      chunkIndex: idx,
      text: `Chunk ${idx + 1} content`,
      hasMath: idx % 3 === 0,
    }));

    const textbook: WorkspacePaper = {
      id: 'udl-541-full',
      title: 'Understanding Deep Learning (Full 541p)',
      arxivId: '2312.00001',
      year: 2023,
      pageCount: 541,
      text: fullText,
      pages,
      outline: [{ id: 'ch-1', title: 'Chapter 1', level: 1, page: 1 }],
      captions: [],
      chunks,
      mathLines: 74,
      ocrPagesRun: 0,
      hasBinary: true,
      source: 'upload',
      addedAt: '2026-12-04T18:00:00Z',
    };

    const dummyPdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]).buffer;
    await savePaperDocument(textbook.id, textbook);
    await savePdfBinary(textbook.id, dummyPdf);

    // 1. Hot meta list keeps preview <= 600 chars, omits heavy pages[], and precomputes fingerprint
    const metaList = await loadPaperMetaList<WorkspacePaper & { fingerprint?: { simhashHex: string } }>();
    expect(metaList).toHaveLength(1);
    const hotMeta = metaList[0]!;
    expect(hotMeta.pages).toBeUndefined();
    expect(hotMeta.text.length).toBeLessThanOrEqual(600);
    expect(hotMeta.chunks).toHaveLength(220);
    expect(hotMeta.fingerprint?.simhashHex).toHaveLength(16);

    // 2. Cold lazy loader restores full 541 pages and >100k text on demand
    const coldPages = await loadPaperPages(textbook.id);
    expect(coldPages?.pages).toHaveLength(541);
    expect(coldPages?.text.length).toBeGreaterThan(100_000);

    // 3. Backwards-compatible loadAllPaperDocuments merges hot + cold seamlessly
    const loadedDocs = await loadAllPaperDocuments<WorkspacePaper>();
    expect(loadedDocs).toHaveLength(1);
    const restored = loadedDocs[0]!;
    expect(restored.pageCount).toBe(541);
    expect(restored.pages).toHaveLength(541);
    expect(restored.pages?.[540]?.num).toBe(541);
    expect(restored.text.length).toBeGreaterThan(100_000);
    expect(restored.chunks).toHaveLength(220);

    const restoredBin = await loadPdfBinary(textbook.id);
    expect(restoredBin?.byteLength).toBe(8);

    await deletePaperDocument(textbook.id);
    const afterDelete = await loadAllPaperDocuments<WorkspacePaper>();
    expect(afterDelete).toHaveLength(0);
  });

  it('enforces capacity-3 LRU eviction on loadPaperPages and cleans up via deletePaperAll', async () => {
    for (let i = 1; i <= 4; i++) {
      await savePaperColdHot(
        {
          id: `paper-${i}`,
          title: `Paper ${i}`,
          text: `Body text for paper ${i} with equations.`,
          pages: [{ num: 1, text: `Body ${i}`, lines: [{ str: `Body ${i}`, x: 0, y: 0 }] }],
        },
        new Uint8Array([0x25, 0x50, 0x44, 0x46]).buffer,
      );
    }

    const statsAfter4 = getIdbMemoryStats();
    expect(statsAfter4.pagesLruIds).toEqual(['paper-2', 'paper-3', 'paper-4']);

    // Touching paper-2 promotes it to MRU; loading paper-1 evicts paper-3
    await loadPaperPages('paper-2');
    await loadPaperPages('paper-1');
    expect(getIdbMemoryStats().pagesLruIds).toEqual(['paper-4', 'paper-2', 'paper-1']);

    await deletePaperAll('paper-2');
    expect(getIdbMemoryStats().pagesLruIds).toEqual(['paper-4', 'paper-1']);
    expect(await loadPaperPages('paper-2')).toBeNull();
    expect(await loadPdfBinary('paper-2')).toBeNull();
  });

  it('runs worker client analysis and duplicate detection seamlessly via fallback in jsdom/Node', async () => {
    const analyzed = await analyzePaperInWorker(
      {
        id: 'arxiv-1706.03762v7',
        title: 'Attention Is All You Need',
        arxivId: '1706.03762v7',
        text: 'Chapter 1 Attention\n1.1 Scaled Dot-Product\nFigure 1: Transformer architecture.\nOur model achieves 28.4 BLEU.',
      },
      [
        {
          id: 'arxiv-1706.03762v1',
          title: 'Attention Is All You Need',
          arxivId: '1706.03762v1',
          text: 'Chapter 1 Attention\nOur model achieves 28.4 BLEU.',
        },
      ],
    );
    expect(analyzed.chunks.length).toBeGreaterThanOrEqual(1);
    expect(analyzed.captions).toHaveLength(1);
    expect(analyzed.fingerprint.arxivBase).toBe('1706.03762');
    expect(analyzed.duplicate?.existingId).toBe('arxiv-1706.03762v1');

    const noDup = await findDuplicateInWorker(
      {
        id: 'distinct-2402',
        title: 'Ribosome Kinetics',
        arxivId: '2402.99999v1',
        text: 'Ribosome translation kinetics in prokaryotic cells.',
      },
      [
        {
          id: 'arxiv-1706.03762v7',
          title: 'Attention Is All You Need',
          arxivId: '1706.03762v7',
          text: 'Scaled dot-product attention in sequence transduction.',
        },
      ],
    );
    expect(noDup).toBeNull();
  });
});
