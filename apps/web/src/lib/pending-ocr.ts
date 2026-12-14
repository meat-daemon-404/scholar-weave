import { computePaperFingerprint, hierarchicalChunk } from '@scholarweave/research-engine';
import { loadPdfBinary, savePaperColdHot } from './pdf-idb';
import { parsePdfBuffer } from './pdf-parser';
import type { WorkspacePaper } from './workspace-store';

export function failedOcr(paper: WorkspacePaper): WorkspacePaper {
  return {
    ...paper,
    pages: paper.pages?.map((p) => (p.ocrStatus === 'pending' ? { ...p, ocrStatus: 'failed' } : p)),
  };
}

export async function finishPendingOcr(paper: WorkspacePaper, signal: AbortSignal) {
  const binary = await loadPdfBinary(paper.id);
  signal.throwIfAborted();
  if (!binary || !paper.pages) return failedOcr(paper);
  const parsed = await parsePdfBuffer(binary, {
    parsedPages: paper.pages,
    bookmarks: paper.outline,
    retainStorageBuffer: false,
    signal,
  });
  signal.throwIfAborted();
  // Keep every previous citation ID, chapter and page stable. Append only
  // newly searchable OCR passages, then order the reading view by page.
  const extra = parsed.pages.flatMap((p, i) => {
    const original = paper.pages?.[i];
    if (original?.ocrStatus !== 'pending' || p.ocrStatus !== 'recognized') return [];
    const text = p.text
      .split('\n')
      .filter((line) => line !== original.text.trim())
      .join('\n');
    return hierarchicalChunk(paper.id + '#ocr-' + p.num, text).map((chunk) => ({
      ...chunk,
      paperId: paper.id,
      pageStart: p.num,
      pageEnd: p.num,
    }));
  });
  const result: WorkspacePaper = {
    ...paper,
    pages: parsed.pages,
    text: parsed.fullText,
    ocrPagesRun: parsed.ocrPagesRun,
    mathLines: parsed.mathLines,
    ...(extra.length
      ? {
          fingerprint: computePaperFingerprint(paper.title, parsed.fullText, paper.arxivId),
          chunks: [
            ...paper.chunks,
            ...extra.map((c, i) => ({ ...c, chunkIndex: paper.chunks.length + i })),
          ].sort((a, b) => a.pageStart - b.pageStart),
        }
      : {}),
  };
  await savePaperColdHot(result, undefined, { addedAt: paper.addedAt });
  return result;
}
