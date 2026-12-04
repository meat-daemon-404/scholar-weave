import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearMemoryIdbFallback,
  deletePaperDocument,
  loadAllPaperDocuments,
  loadPdfBinary,
  savePaperDocument,
  savePdfBinary,
} from '../src/lib/pdf-idb';
import type { WorkspacePaper } from '../src/lib/workspace-store';

describe('IndexedDB v2 lossless paper persistence', () => {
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
});
