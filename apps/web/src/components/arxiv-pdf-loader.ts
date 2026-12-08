import { parsePdfInWorker } from '../lib/research-worker-client';
import type { WorkspacePaper } from '../lib/workspace-store';

export interface LoadedArxivPdfResult {
  paperInput: Omit<WorkspacePaper, 'outline' | 'captions' | 'chunks' | 'addedAt'>;
  storageBuf: ArrayBuffer;
  numPages: number;
  mathLines: number;
}

const ARXIV_PDF_CACHE_NAME = 'sw-arxiv-pdf-v1';

async function fetchArxivPdfBufferWithCache(
  cleanId: string,
  onProgress?: (msg: string) => void,
): Promise<ArrayBuffer> {
  const url = `/api/research/arxiv/pdf?id=${encodeURIComponent(cleanId)}`;
  const hasCacheStorage = typeof caches !== 'undefined';

  if (hasCacheStorage) {
    try {
      const cache = await caches.open(ARXIV_PDF_CACHE_NAME);
      const cachedResp = await cache.match(url);
      if (cachedResp && cachedResp.ok) {
        onProgress?.(`命中本地 CacheStorage 缓存，秒开 arXiv:${cleanId}…`);
        return await cachedResp.arrayBuffer();
      }
    } catch {
      // Ignore CacheStorage access errors (e.g. private browsing)
    }
  }

  onProgress?.(`正在通过边缘代理拉取 arXiv:${cleanId} 真实 PDF 原件…`);
  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`arXiv PDF 拉取失败 (HTTP ${resp.status})`);
  }

  if (hasCacheStorage) {
    try {
      const cache = await caches.open(ARXIV_PDF_CACHE_NAME);
      await cache.put(url, resp.clone());
    } catch {
      // Ignore quota errors
    }
  }

  return await resp.arrayBuffer();
}

export async function fetchAndParseArxivPdf(
  arxivId: string,
  opts: {
    id?: string;
    title?: string;
    year?: number;
    onProgress?: (msg: string) => void;
  } = {},
): Promise<LoadedArxivPdfResult> {
  const cleanId = arxivId.trim();
  const rawBuf = await fetchArxivPdfBufferWithCache(cleanId, opts.onProgress);
  if (rawBuf.byteLength < 1024) {
    throw new Error('返回的 PDF 内容无效或为空');
  }

  opts.onProgress?.(
    `已就绪 ${(rawBuf.byteLength / 1024).toFixed(0)} KB，正在解析 PDF 页面与双栏版式…`,
  );

  const parsed = await parsePdfInWorker(rawBuf, {
    label: `arXiv:${cleanId}`,
    maxPages: 600,
    enableOcr: false,
    onProgress: opts.onProgress,
  });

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
