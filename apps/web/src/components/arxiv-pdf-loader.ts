import { parsePdfBuffer } from '../lib/pdf-parser';
import type { WorkspacePaper } from '../lib/workspace-store';

export interface LoadedArxivPdfResult {
  paperInput: Omit<WorkspacePaper, 'outline' | 'captions' | 'chunks' | 'addedAt'>;
  storageBuf: ArrayBuffer;
  numPages: number;
  mathLines: number;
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
  opts.onProgress?.(`正在通过边缘代理拉取 arXiv:${cleanId} 真实 PDF 原件…`);

  const resp = await fetch(`/api/research/arxiv/pdf?id=${encodeURIComponent(cleanId)}`);
  if (!resp.ok) {
    throw new Error(`arXiv PDF 拉取失败 (HTTP ${resp.status})`);
  }

  const rawBuf = await resp.arrayBuffer();
  if (rawBuf.byteLength < 1024) {
    throw new Error('返回的 PDF 内容无效或为空');
  }

  opts.onProgress?.(`已下载 ${(rawBuf.byteLength / 1024).toFixed(0)} KB，正在解析 PDF 页面与双栏版式…`);

  const parsed = await parsePdfBuffer(rawBuf, {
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
