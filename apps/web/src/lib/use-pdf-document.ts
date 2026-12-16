import { useEffect, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { loadPdfBinary } from './pdf-idb';

export type PdfSource = { doc: PDFDocumentProxy } | { error: string } | null;
export const pdfFallback = (err: unknown) =>
  'PDF 渲染降级为文本版面：' + (err instanceof Error ? err.message : String(err));

export async function openLocalPdf(paperId: string, signal: AbortSignal) {
  const buf = await loadPdfBinary(paperId);
  if (!buf) return null;
  signal.throwIfAborted();
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  signal.throwIfAborted();
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  // loadPdfBinary returns a new IndexedDB clone (or a copy of the memory
  // fallback). Transfer it once. The copy held by the library is untouched.
  const task = pdfjs.getDocument({
    cMapUrl: new URL('/cmaps/', location.origin).href,
    cMapPacked: true,
    useWorkerFetch: true,
    data: new Uint8Array(buf),
  });
  signal.addEventListener(
    'abort',
    () => {
      void task.destroy().catch(() => {});
    },
    { once: true },
  );
  return task.promise;
}

// The reader is keyed by paper. Keep one document alive across page turns,
// bilingual reading and visual zoom. A real page is rendered only on demand.
export function usePdfDocument(paperId: string | null) {
  const [source, setSource] = useState<PdfSource>(null);
  useEffect(() => {
    if (!paperId) return;
    const controller = new AbortController();
    const { signal } = controller;
    void openLocalPdf(paperId, signal)
      .then((doc) => {
        if (!signal.aborted)
          setSource(doc ? { doc } : { error: '本地原件缓存不存在，已切换为结构化版面文本视图。' });
      })
      .catch((error) => {
        if (!signal.aborted) setSource({ error: pdfFallback(error) });
      });
    return () => controller.abort();
  }, [paperId]);
  return source;
}
