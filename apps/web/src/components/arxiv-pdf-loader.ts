import { parsePdfInWorker } from '../lib/research-worker-client';
import type { WorkspacePaperInput } from '../lib/workspace-store';

export interface LoadedArxivPdfResult {
  paperInput: WorkspacePaperInput;
  storageBuf: ArrayBuffer;
  numPages: number;
  mathLines: number;
}

const ARXIV_PDF_CACHE_NAME = 'sw-arxiv-pdf-v1';

async function cachedPdf(url: string) {
  try {
    const cache = await caches.open(ARXIV_PDF_CACHE_NAME);
    const response = await cache.match(url);
    return response?.ok ? await response.arrayBuffer() : undefined;
  } catch {
    // Cache Storage can be unavailable in private browsing.
    return undefined;
  }
}

export async function fetchAndParseArxivPdf(
  arxivId: string,
  opts: {
    id?: string;
    title?: string;
    year?: number;
    signal?: AbortSignal;
    onParsing?: () => void;
    onProgress?: (msg: string) => void;
  } = {},
): Promise<LoadedArxivPdfResult> {
  const cleanId = arxivId.trim();
  const url = `/api/research/arxiv/pdf?id=${encodeURIComponent(cleanId)}`;
  const cached = await cachedPdf(url);
  opts.signal?.throwIfAborted();
  let rawBuf = cached;
  if (!rawBuf) {
    opts.onProgress?.(`正在下载 arXiv:${cleanId} 原件…`);
    const resp = await fetch(url, { signal: opts.signal });
    if (!resp.ok) throw new Error(`arXiv PDF 拉取失败 (HTTP ${resp.status})`);
    rawBuf = await resp.arrayBuffer();
  }
  opts.signal?.throwIfAborted();
  let parsed;
  try {
    if (rawBuf.byteLength < 1024) throw new Error('返回的 PDF 内容无效或为空');
    opts.onParsing?.();
    opts.onProgress?.(
      `${cached ? '本地缓存' : '已下载'} ${(rawBuf.byteLength / 1024).toFixed(0)} KB，正在解析 PDF…`,
    );
    parsed = await parsePdfInWorker(rawBuf, {
      label: `arXiv:${cleanId}`,
      maxPages: 600,
      enableOcr: false,
      onProgress: opts.onProgress,
    });
  } catch (error) {
    // Evict broken entries from earlier versions so a manual retry can recover.
    if (cached && !opts.signal?.aborted && typeof caches !== 'undefined')
      await caches
        .open(ARXIV_PDF_CACHE_NAME)
        .then((cache) => cache.delete(url))
        .catch(() => {});
    throw error;
  }
  opts.signal?.throwIfAborted();
  // A 200 from the proxy is not proof of a readable PDF.
  if (!cached && typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(ARXIV_PDF_CACHE_NAME);
      if (!opts.signal?.aborted)
        await cache.put(
          url,
          new Response(parsed.storageBuf, { headers: { 'Content-Type': 'application/pdf' } }),
        );
    } catch {
      // Quota errors must not prevent reading the parsed document.
    }
  }
  opts.signal?.throwIfAborted();

  const yearMatch = cleanId.match(/^(\d{2})/);
  const derivedYear = yearMatch ? 2000 + Number(yearMatch[1]) : new Date().getFullYear();

  return {
    paperInput: {
      id: opts.id ?? `arxiv-pdf-${cleanId.replace(/[^a-z0-9.-]/gi, '-')}`,
      title: opts.title ?? `arXiv:${cleanId}`,
      arxivId: cleanId,
      year: opts.year ?? derivedYear,
      pageCount: parsed.numPages,
      text: parsed.fullText,
      pages: parsed.pages,
      outline: parsed.bookmarks,
      mathLines: parsed.mathLines,
      ocrPagesRun: parsed.ocrPagesRun,
      hasBinary: true,
      source: 'arxiv',
    },
    storageBuf: parsed.storageBuf,
    numPages: parsed.numPages,
    mathLines: parsed.mathLines,
  };
}
