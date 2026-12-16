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

interface TextTarget {
  page: number;
  snippet: string;
  original?: boolean;
  referenceLines?: string[];
}

// Match one whole entry, never a fuzzy prefix or a line on a nearby page.
// Repeated first lines are common for successive papers by the same authors.
export function referenceHit(
  page: PdfPage | undefined,
  target: TextTarget,
): LineLocateResult | null {
  const lines = target.referenceLines;
  if (!page || page.num !== target.page || !lines?.length || lines[0] !== target.snippet)
    return null;
  let start = -1;
  for (const [index, row] of page.lines.entries()) {
    if (
      row.str.trim() !== lines[0] ||
      !lines.every((s, offset) => s.trim() && page.lines[index + offset]?.str.trim() === s)
    )
      continue;
    if (start !== -1) return null;
    start = index;
  }
  return start < 0
    ? null
    : {
        page: page.num,
        lineIdx: start,
        lineText: page.lines[start]!.str,
        matchType: 'exact',
        score: target.snippet.length,
      };
}

function position({ x, y, w, h, str }: PdfTextLine): PositionedLine | null {
  if (!w || !h || w <= 0 || h <= 0 || ![x, y, w, h].every(Number.isFinite)) return null;
  return { x, y, w, h, str };
}

// OCR rows have synthetic layout coordinates. They are useful in the text
// transcript only. A cached summary or a neighbouring page is not an original.
export function originalLine(
  page: PdfPage | undefined,
  hit: LineLocateResult | null,
  target: TextTarget,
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
  return position(line);
}

export function originalLines(
  page: PdfPage | undefined,
  hit: LineLocateResult | null,
  target: TextTarget,
): PositionedLine[] {
  const first = originalLine(page, hit, target);
  if (!page || !hit || !first) return [];
  const rows = [first];
  if (target.referenceLines) {
    if (referenceHit(page, target)?.lineIdx !== hit.lineIdx) return [];
    for (let i = 1; i < target.referenceLines.length; i++) {
      const line = position(page.lines[hit.lineIdx + i]!);
      if (!line) return [];
      rows.push(line);
    }
  }
  return rows;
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
