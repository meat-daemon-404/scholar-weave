import { useEffect, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { loadPdfBinary } from './pdf-idb';

type PdfSource = { doc: PDFDocumentProxy } | { error: 'missing' | 'open' };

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
export function usePdfDocument(paperId: string | null, attempt: number) {
  const [result, setResult] = useState<{ attempt: number; source: PdfSource } | null>(null);
  useEffect(() => {
    if (!paperId) return;
    const controller = new AbortController();
    const { signal } = controller;
    void openLocalPdf(paperId, signal)
      .then((doc) => {
        if (!signal.aborted) setResult({ attempt, source: doc ? { doc } : { error: 'missing' } });
      })
      .catch(() => {
        if (!signal.aborted) setResult({ attempt, source: { error: 'open' } });
      });
    return () => controller.abort();
  }, [paperId, attempt]);
  return result?.attempt === attempt ? result.source : null;
}
