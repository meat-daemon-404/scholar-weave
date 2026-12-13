import {
  detectMath,
  orderLines,
  planOcrPages,
  extractTableRows,
  type PdfPage,
  type OutlineNode,
  type PdfTextLine,
} from '@scholarweave/research-engine';

import { startOcr } from './start-ocr';
import { pdfOutline } from './pdf-outline';

export interface ParsedPdfDocument {
  bookmarks: OutlineNode[];
  numPages: number;
  pages: PdfPage[];
  fullText: string;
  mathLines: number;
  ocrPagesRun: number;
  storageBuf: ArrayBuffer;
}

export interface ParsePdfOptions {
  label?: string;
  maxPages?: number;
  enableOcr?: boolean;
  retry?: { page: number; previous: PdfPage[] };
  parsedPages?: PdfPage[];
  bookmarks?: OutlineNode[];
  /** 若调用方无需保留返回后的 storageBuf（或自行持有原件），设为 false 可彻底省去 1 次缓冲区克隆 */
  retainStorageBuffer?: boolean;
  onProgress?: (msg: string) => void;
}

/**
 * 统一 PDF.js 多模态解析管线（最高 600 页 + 双栏同行聚类重排 + 公式特征识别 + 稀疏扫描页 Tesseract OCR）。
 */
export async function parsePdfBuffer(
  rawBuf: ArrayBuffer,
  opts: ParsePdfOptions = {},
): Promise<ParsedPdfDocument> {
  const retainStorage = opts.retainStorageBuffer !== false;
  // PDF.js transfers and detaches the ArrayBuffer passed to getDocument({ data });
  // clone at most once only when storageBuf must remain readable for IndexedDB persistence.
  const pdfJsInputBuf = retainStorage ? rawBuf.slice(0) : rawBuf;
  const storageBuf = retainStorage ? rawBuf : new ArrayBuffer(0);
  const label = opts.label ?? 'PDF';
  const maxPagesCap = opts.maxPages ?? 600;
  const enableOcr = opts.enableOcr ?? true;

  const pdfjs = await import('pdfjs-dist');
  const workerMod = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = workerMod.default;

  const doc = await pdfjs.getDocument({ data: new Uint8Array(pdfJsInputBuf) }).promise;
  try {
    const maxPages = Math.min(doc.numPages, maxPagesCap);
    const parsedPages: PdfPage[] = [];
    let mathLines = 0;

    for (let p = 1; p <= maxPages; p++) {
      const previous = (opts.retry?.previous ?? opts.parsedPages)?.[p - 1];
      if (previous) {
        parsedPages.push({ ...previous });
        mathLines += previous.lines.filter((line) => line.isMath).length;
        continue;
      }
      if (p === 1 || p % 15 === 0 || p === maxPages) {
        opts.onProgress?.(`正在解析 ${label} · 第 ${p} / ${maxPages} 页…`);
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
        if (detectMath(l.str)) {
          l.isMath = true;
          mathLines += 1;
        }
      }
      parsedPages.push({
        num: p,
        text: ordered.map((l) => l.str).join('\n'),
        lines: ordered,
        tableRows: extractTableRows(lines),
      });
    }

    const retry = opts.retry;
    if (enableOcr && typeof document !== 'undefined') {
      const ocrTargets = retry
        ? [{ page: retry.page }]
        : planOcrPages(parsedPages, { maxPages: parsedPages.length }).filter((t) => {
            const pg = parsedPages.find((r) => r.num === t.page);
            return pg && pg.text.trim().length < 20;
          });

      if (ocrTargets.length > 0) {
        opts.onProgress?.(`准备本地 OCR · ${ocrTargets.length} 页文字较少，正在加载识别资源…`);
        const worker = await startOcr(opts.onProgress);
        let completed = 0;
        try {
          for (const target of ocrTargets) {
            const original = parsedPages[target.page - 1];
            if (!original) continue;
            original.ocrStatus = 'failed';
            if (!worker) continue;
            opts.onProgress?.(`OCR ${++completed} / ${ocrTargets.length} · 第 ${target.page} 页`);
            try {
              const page = await doc.getPage(target.page);
              const viewport = page.getViewport({ scale: 1.5 });
              const canvas = document.createElement('canvas');
              canvas.width = viewport.width;
              canvas.height = viewport.height;
              const ctx = canvas.getContext('2d');
              if (ctx) {
                await page.render({ canvasContext: ctx, viewport, canvas }).promise;
                const ocrRes = await worker.recognize(canvas);
                const idx = parsedPages.findIndex((r) => r.num === target.page);
                const recognized = ocrRes.data.text.trim();
                if (!recognized) original.ocrStatus = 'empty';
                if (idx !== -1 && recognized) {
                  parsedPages[idx] = {
                    num: target.page,
                    ocrStatus: 'recognized',
                    text: recognized,
                    lines: recognized
                      .split(/\r?\n/)
                      .map((s) => s.trim())
                      .filter(Boolean)
                      .map((str, i) => ({
                        str,
                        x: 40,
                        y: Math.max(20, 760 - i * 18),
                        w: 480,
                        h: 14,
                      })),
                  };
                }
              }
            } catch {
              // A corrupt page must not discard the text already read from other pages.
              original.ocrStatus = 'failed';
            }
          }
        } finally {
          await worker?.terminate();
        }
      }
    }

    return {
      numPages: doc.numPages,
      pages: parsedPages,
      bookmarks: opts.bookmarks ?? (await pdfOutline(doc, maxPages)),
      fullText: parsedPages.map((p) => p.text).join('\f'),
      mathLines,
      ocrPagesRun: parsedPages.filter((p) => p.ocrStatus === 'recognized').length,
      storageBuf,
    };
  } finally {
    const disposable = doc as unknown as {
      destroy?: () => Promise<void>;
      cleanup?: () => Promise<void>;
    };
    if (typeof disposable.destroy === 'function') {
      await disposable.destroy();
    } else if (typeof disposable.cleanup === 'function') {
      await disposable.cleanup();
    }
  }
}
