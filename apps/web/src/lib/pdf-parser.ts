import {
  detectMath,
  orderLines,
  planOcrPages,
  extractTableEvidence,
  type PdfPage,
  type OutlineNode,
  type PdfTextLine,
} from '@scholarweave/research-engine';

import { startOcr } from './start-ocr';
import { pdfOutline } from './pdf-outline';

export interface ParsedPdfDocument {
  marginId?: string;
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
  deferSparseOcr?: boolean;
  signal?: AbortSignal;
  retry?: { page: number; previous: PdfPage[] };
  parsedPages?: PdfPage[];
  bookmarks?: OutlineNode[];
  /** 若调用方无需保留返回后的 storageBuf（或自行持有原件），设为 false 可彻底省去 1 次缓冲区克隆 */
  retainStorageBuffer?: boolean;
  onProgress?: (msg: string) => void;
}

// Large text-first books can open immediately. Only their sparse pages go
// through the second pass, including after a reload during recognition.
export function deferSparsePages(pages: PdfPage[]) {
  if (pages.length < 100) return false;
  const sparse = pages.filter((p) => !p.ocrStatus && p.text.trim().length < 20);
  if (!sparse.length || sparse.length * 2 >= pages.length) return false;
  for (const p of sparse) p.ocrStatus = 'pending';
  return true;
}

function blankBody(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D) {
  // Ignore narrow printer crop marks at the edge, but never skip a manual retry.
  if (!ctx.getImageData || canvas.width < 100 || canvas.height < 100) return false;
  const x = Math.floor(canvas.width * 0.04);
  const y = Math.floor(canvas.height * 0.04);
  const { data } = ctx.getImageData(x, y, canvas.width - 2 * x, canvas.height - 2 * y);
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3]! && Math.min(data[i]!, data[i + 1]!, data[i + 2]!) < 232) return false;
  }
  return true;
}

export function readOcrPage(original: PdfPage, text: string, confidence?: number): PdfPage {
  const draft = text.trim();
  if (!draft) return { ...original, ocrStatus: 'empty' };
  const lines = draft
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const noisy = lines.filter((s) => {
    const words = s.split(/\s+/);
    const isolated = words.filter((w) => w.length === 1).length;
    return !/\p{L}{2,}/u.test(s) || (words.length >= 4 && isolated > words.length / 2);
  });
  // Confidence is the recognizer's score, never a claim of factual accuracy.
  // Keep an inspectable draft, without adding it to retrieval, if the page
  // consists mostly of diagram fragments or has a low recognition score.
  const ocrConfidence = Number.isFinite(confidence) ? Math.round(confidence!) : undefined;
  if ((ocrConfidence !== undefined && ocrConfidence < 75) || noisy.length * 2 >= lines.length) {
    return { ...original, ocrStatus: 'low-quality', ocrDraft: draft, ocrConfidence };
  }
  const accepted = lines.map((str, i) => ({
    str,
    x: 40,
    y: Math.max(20, 760 - i * 18),
    w: 480,
    h: 14,
    isMath: detectMath(str) && /[=∫∑∏√≈≠≤≥]/.test(str),
  }));
  // Sparse text may still have a native label. Preserve existing anchors.
  const native =
    original.text.trim() &&
    original.text.trim().length < 20 &&
    !lines.includes(original.text.trim())
      ? original.lines
      : [];
  return {
    num: original.num,
    ocrStatus: 'recognized',
    ocrConfidence,
    text: [...native.map((l) => l.str), ...lines].join('\n'),
    lines: [...native, ...accepted],
  };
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

  const doc = await pdfjs.getDocument({
    cMapUrl: new URL('/cmaps/', location.origin).href,
    cMapPacked: true,
    useWorkerFetch: true,
    data: new Uint8Array(pdfJsInputBuf),
  }).promise;
  try {
    const maxPages = Math.min(doc.numPages, maxPagesCap);
    const parsedPages: PdfPage[] = [];
    let marginId: string | undefined;

    for (let p = 1; p <= maxPages; p++) {
      const previous = (opts.retry?.previous ?? opts.parsedPages)?.[p - 1];
      if (previous) {
        parsedPages.push({ ...previous });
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
        .filter((item) => {
          const [a = 0, b = 0, , , x = 0] = item.transform;
          if (!page.view || Math.abs(b) <= Math.abs(a) * 3) return true;
          const margin = Math.min(Math.abs(x - page.view[0]!), Math.abs(page.view[2]! - x));
          const stamp = margin < 58 && item.str.match(/arxiv\s*:\s*(\d{4}\.\d{4,5}(?:v\d+)?)/i);
          if (stamp && p === 1) marginId = stamp[1];
          return !stamp;
        })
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
        }
      }
      parsedPages.push({
        num: p,
        text: ordered.map((l) => l.str).join('\n'),
        lines: ordered,
        ...extractTableEvidence(lines, ordered),
      });
    }

    const retry = opts.retry;
    const deferred = opts.deferSparseOcr && !retry && deferSparsePages(parsedPages);
    if (enableOcr && !deferred && typeof document !== 'undefined') {
      const ocrTargets = retry
        ? [{ page: retry.page }]
        : planOcrPages(parsedPages, { maxPages: parsedPages.length }).filter((t) => {
            const pg = parsedPages.find((r) => r.num === t.page);
            return (
              pg && (!pg.ocrStatus || pg.ocrStatus === 'pending') && pg.text.trim().length < 20
            );
          });

      // Scanned submissions should open after the first useful page.
      // The persisted pending markers resume on reload via finishPendingOcr.
      if (opts.deferSparseOcr && !retry && ocrTargets.length >= 6) {
        for (const target of ocrTargets.splice(1)) {
          const page = parsedPages[target.page - 1];
          if (page) page.ocrStatus = 'pending';
        }
      }
      if (ocrTargets.length > 0) {
        let worker: Awaited<ReturnType<typeof startOcr>> | undefined;
        let completed = 0;
        try {
          for (const target of ocrTargets) {
            opts.signal?.throwIfAborted();
            const original = parsedPages[target.page - 1];
            if (!original) continue;
            original.ocrStatus = 'failed';
            if (worker === null) continue;
            opts.onProgress?.(`OCR ${++completed} / ${ocrTargets.length} · 第 ${target.page} 页`);
            try {
              const page = await doc.getPage(target.page);
              const normal = page.getViewport({ scale: 1 });
              const viewport = page.getViewport({
                scale: Math.min(2, 2200 / Math.max(normal.width, normal.height)),
              });
              const canvas = document.createElement('canvas');
              canvas.width = viewport.width;
              canvas.height = viewport.height;
              const ctx = canvas.getContext('2d');
              if (ctx) {
                await page.render({ canvasContext: ctx, viewport, canvas }).promise;
                if (!retry && !original.text.trim() && blankBody(canvas, ctx)) {
                  original.ocrStatus = 'blank';
                  continue;
                }
                if (worker === undefined) worker = await startOcr(opts.onProgress);
                if (!worker || opts.signal?.aborted) continue;
                const { data } = await worker.recognize(canvas);
                parsedPages[target.page - 1] = readOcrPage(original, data.text, data.confidence);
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
      marginId,
      numPages: doc.numPages,
      pages: parsedPages,
      bookmarks: opts.bookmarks ?? (await pdfOutline(doc, maxPages)),
      fullText: parsedPages.map((p) => p.text).join('\f'),
      mathLines: parsedPages.reduce(
        (count, p) => count + p.lines.filter((l) => l.isMath).length,
        0,
      ),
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

// Show intact lines near a caption as leads. Never invent cell boundaries
// from OCR whitespace, or send these candidates to the numeric comparison.
export function scanTableLines(p: PdfPage) {
  if (p.ocrStatus !== 'recognized') return [];
  const rows: string[] = [];
  let distance = Infinity;
  for (const { str } of p.lines) {
    if (/^(?:table|表)\s*\d+\s*[:：.]/i.test(str)) {
      distance = 0;
    } else if (
      ++distance <= 6 &&
      str.length < 105 &&
      /\p{L}{2,}/u.test(str) &&
      (str.match(/(?:^|\s)[+−-]?\d+(?:\.\d+)?%?(?=\s|$)/g)?.length ?? 0) >= 2 &&
      !/[。.!?,，]$/.test(str)
    ) {
      rows.push(str);
      distance = 0;
    } else if (/[。.!?]$/.test(str) && rows.length && distance > 0) distance = Infinity;
  }
  return rows;
}
