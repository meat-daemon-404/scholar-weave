import type { LineLocateResult, PdfPage, PdfTextLine } from '@scholarweave/research-engine';
import type { PageViewport } from 'pdfjs-dist';

// The retrieval engine also returns prefix and approximate matches. Only a
// complete, literal excerpt warrants a mark. Do not mark 28.4 inside 128.4.
export function literalSpan(line: string, snippet: string) {
  if (!snippet.trim()) return null;
  for (let start = line.indexOf(snippet); start >= 0; start = line.indexOf(snippet, start + 1)) {
    if (/^\d/.test(snippet) && /[\w.+−-]/.test(line[start - 1] ?? '')) continue;
    const end = start + snippet.length;
    if (/\w$/.test(snippet) && /\w/.test(line[end] ?? '')) continue;
    if (/\d$/.test(snippet) && /^[.,]\d/.test(line.slice(end))) continue;
    return { start, end };
  }
  return null;
}

type PositionedLine = Required<Pick<PdfTextLine, 'x' | 'y' | 'w' | 'h' | 'str'>>;

// OCR rows have synthetic layout coordinates. They are useful in the text
// transcript only. A cached summary or a neighbouring page is not an original.
export function originalLine(
  page: PdfPage | undefined,
  hit: LineLocateResult | null,
  target: { snippet: string; page: number; original?: boolean },
): PositionedLine | null {
  if (
    !page ||
    page.ocrStatus ||
    target.original === false ||
    target.page !== page.num ||
    !hit ||
    hit.matchType !== 'exact' ||
    hit.page !== page.num
  )
    return null;
  const line = page.lines[hit.lineIdx];
  if (!line || line.str !== hit.lineText || !literalSpan(line.str, target.snippet)) return null;
  const { x, y, w, h, str } = line;
  if (!w || !h || w <= 0 || h <= 0 || ![x, y, w, h].every(Number.isFinite)) return null;
  return { x, y, w, h, str };
}

export interface PaperBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

// The stored y is the baseline in PDF coordinates. Let PDF.js apply the
// page's crop, user units and rotation before normalising to the painted page.
export function pageBounds(
  line: PositionedLine,
  viewport: Pick<PageViewport, 'width' | 'height' | 'convertToViewportPoint'>,
): PaperBox | null {
  const { x, y, w, h } = line;
  const { width, height } = viewport;
  if (!(width > 0 && height > 0)) return null;
  const [x1, y1] = viewport.convertToViewportPoint(x, y - h * 0.2);
  const [x2, y2] = viewport.convertToViewportPoint(x + w, y + h * 0.88);
  const left = Math.min(x1, x2) / width,
    top = Math.min(y1, y2) / height;
  const right = Math.max(x1, x2) / width,
    bottom = Math.max(y1, y2) / height;
  if (
    ![left, top, right, bottom].every(Number.isFinite) ||
    right <= left ||
    bottom <= top ||
    left < -0.01 ||
    top < -0.01 ||
    right > 1.01 ||
    bottom > 1.01
  )
    return null;
  const l = Math.max(0, left),
    t = Math.max(0, top);
  const clippedWidth = Math.min(1, right) - l,
    clippedHeight = Math.min(1, bottom) - t;
  return clippedWidth > 0 && clippedHeight > 0
    ? { left: l, top: t, width: clippedWidth, height: clippedHeight }
    : null;
}
