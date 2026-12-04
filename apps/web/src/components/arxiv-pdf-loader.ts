import {
  detectMath,
  orderLines,
  type PdfPage,
  type PdfTextLine,
} from '@scholarweave/research-engine';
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

  const storageBuf = rawBuf.slice(0);
  opts.onProgress?.(`已下载 ${(rawBuf.byteLength / 1024).toFixed(0)} KB，正在解析 PDF 页面与双栏版式…`);

  const pdfjs = await import('pdfjs-dist');
  const workerMod = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = workerMod.default;

  const doc = await pdfjs.getDocument({ data: new Uint8Array(rawBuf) }).promise;
  const maxPages = Math.min(doc.numPages, 200);
  const parsedPages: PdfPage[] = [];
  let mathLines = 0;

  for (let p = 1; p <= maxPages; p++) {
    if (p === 1 || p % 5 === 0 || p === maxPages) {
      opts.onProgress?.(`正在解析 arXiv:${cleanId} · 第 ${p} / ${doc.numPages} 页…`);
      await new Promise((r) => setTimeout(r, 0));
    }
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const lines: PdfTextLine[] = content.items
      .filter(
        (
          item,
        ): item is {
          str: string;
          transform: number[];
          width: number;
          height: number;
          dir: string;
          fontName: string;
          hasEOL: boolean;
        } =>
          'str' in item &&
          'transform' in item &&
          typeof item.str === 'string' &&
          item.str.trim().length > 0,
      )
      .map((item) => ({
        str: item.str,
        x: item.transform[4] ?? 0,
        y: item.transform[5] ?? 0,
        w: item.width ?? 0,
        h: item.height ?? 0,
      }));
    const ordered = orderLines(lines);
    for (const l of ordered) {
      if (detectMath(l.str)) mathLines += 1;
    }
    parsedPages.push({
      num: p,
      text: ordered.map((l) => l.str).join('\n'),
      lines: ordered,
    });
  }

  const fullText = parsedPages.map((p) => p.text).join('\f');
  const yearMatch = cleanId.match(/^(\d{2})/);
  const derivedYear = yearMatch ? 2000 + Number(yearMatch[1]) : new Date().getFullYear();

  return {
    paperInput: {
      id: opts.id ?? `arxiv-pdf-${cleanId.replace(/[^a-z0-9.-]/gi, '-')}`,
      title: opts.title ?? `arXiv:${cleanId}`,
      arxivId: cleanId,
      year: opts.year ?? derivedYear,
      pageCount: doc.numPages,
      text: fullText,
      pages: parsedPages,
      mathLines,
      ocrPagesRun: 0,
      hasBinary: true,
      source: 'arxiv',
    },
    storageBuf,
    numPages: doc.numPages,
    mathLines,
  };
}
