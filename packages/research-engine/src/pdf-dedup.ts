/**
 * PDF 排版解析、扫描件 OCR 选页、语义去重与长教材分层分块引擎（纯函数，零 IO）
 * 融合自 ScholarMatrix (pdf.js / ocr.js / refLink.js) 并针对传智杯 id=10040 增强：
 * - 双栏阅读顺序重排 (orderLines)
 * - 数学公式行启发式识别 (detectMath)
 * - 扫描件 OCR 选页规划 (planOcrPages)
 * - 同源论文跨版本语义去重与差异对比 (comparePaperVersions: e.g. 1706.03762v1 vs v7)
 * - 超长教材（500+ 页）章节→页→段落分层分块 (hierarchicalChunk)
 */

import { tableAxis } from './measurement-context';
import { readerParagraphs } from './ref-jump';

export interface PdfTextLine {
  str: string;
  x: number;
  y: number;
  w?: number;
  h?: number;
  isMath?: boolean;
}

export interface PdfPage {
  tableRows?: string[][];
  tableCells?: TableCell[];
  num: number;
  text: string;
  lines: PdfTextLine[];
  ocrStatus?: 'pending' | 'blank' | 'recognized' | 'low-quality' | 'empty' | 'failed';
  /** Unreliable OCR is available for inspection, never copied into indexed text. */
  ocrDraft?: string;
  ocrConfidence?: number;
}

export interface TableCell {
  table: string;
  row: string;
  column: string;
  /** Retained even when the other column has no numeric cells on this row. */
  repeatedColumn?: true;
  columnGroup?: string;
  slot: number;
  value: string;
  line: string;
}

export interface OcrPagePlan {
  page: number;
  reason: string;
}

export interface PaperFingerprint {
  arxivBase?: string;
  arxivVersion: number | null;
  titleNorm: string;
  /** 64-bit SimHash encoded as 16-char hex (JSON & IDB structured-clone safe) */
  simhashHex: string;
  /** Sorted bottom-K 32-bit shingle hashes for O(1) Jaccard estimation */
  sketch: number[];
  textLength: number;
}

export interface PaperInput {
  id: string;
  title: string;
  arxivId?: string;
  text: string;
  pages?: PdfPage[];
  hasBinary?: boolean;
  fingerprint?: PaperFingerprint;
}

export interface VersionDiffHunk {
  kind: 'same' | 'added' | 'removed' | 'modified';
  section: string;
  v1Text?: string;
  v2Text?: string;
  v1Page?: number;
  v2Page?: number;
}

export interface PaperDedupResult {
  isSameWork: boolean;
  reason: 'arxiv_base_match' | 'title_similarity' | 'text_similarity' | 'distinct';
  baseArxivId?: string;
  titleSimilarity: number;
  textSimilarity: number;
  sampled?: boolean;
  recommendedKeepId: string;
  tableChanges?: TableChange[];
  hunks: VersionDiffHunk[];
  summary: {
    addedParagraphs: number;
    removedParagraphs: number;
    modifiedParagraphs: number;
    unchangedParagraphs: number;
  };
}

export interface TableChange {
  a: TableCell & { page: number };
  b: TableCell & { page: number };
  mentions: { paperId: string; page: number; line: string; value: string }[];
}

export interface HierarchicalChunk {
  arxivId?: string;
  id: string;
  paperId: string;
  chapter: string;
  section: string;
  pageStart: number;
  pageEnd: number;
  chunkIndex: number;
  text: string;
  hasMath: boolean;
}

export interface OutlineNode {
  id: string;
  title: string;
  level: 1 | 2 | 3;
  page: number;
}

export interface ExtractedCaption {
  kind: 'figure' | 'table';
  label: string;
  caption: string;
  page: number;
}

export interface DuplicateMatch {
  existingId: string;
  existingTitle: string;
  diff: PaperDedupResult;
}

export type AcademicCitationStyle = 'bibtex' | 'apa' | 'ieee';

export interface PaperMetadata {
  title: string;
  authors: string[];
  year: number;
  arxivId?: string;
  bibtex: string;
}

/** 在单栏内部按 |y_i - y_j| <= 0.45 * h 聚类同一物理行，并按 x 升序合并 PDF.js 词级碎片 */
function mergeColumnLines(items: PdfTextLine[]): PdfTextLine[] {
  if (items.length <= 1) return items.slice();
  const sorted = items.slice().sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: PdfTextLine[][] = [];

  for (const item of sorted) {
    const lastRow = rows[rows.length - 1];
    const anchor = lastRow?.[0];
    if (anchor) {
      const refH = Math.max(anchor.h ?? 0, item.h ?? 0, 12);
      const tol = Math.max(2.5, 0.45 * refH);
      if (Math.abs(item.y - anchor.y) <= tol) {
        lastRow.push(item);
        continue;
      }
    }
    rows.push([item]);
  }

  return rows.map((row) => {
    if (row.length === 1) {
      return row[0]!;
    }
    row.sort((a, b) => a.x - b.x);
    let combined = '';
    let minX = Infinity;
    let maxRight = -Infinity;
    let maxH = 0;
    let hasMath = false;
    let previous: PdfTextLine | undefined;

    for (const part of row) {
      const piece = part.str.trim();
      if (!piece) continue;
      // In typeset numbers the integer, decimal point and fraction can
      // use three fonts. Join a split fraction only for touching glyphs;
      // a real space after a sentence or a list number must survive.
      const decimalContinuation =
        previous?.w &&
        previous.h &&
        part.h &&
        /\d\.$/.test(combined) &&
        previous.str.endsWith('.') &&
        /^\d/.test(part.str) &&
        Math.abs(part.x - (previous.x + previous.w)) <= Math.min(previous.h, part.h) * 0.06 &&
        Math.abs(part.y - previous.y) <= Math.min(previous.h, part.h) * 0.1;
      previous = part;
      if (!combined) {
        combined = piece;
      } else if (decimalContinuation || /^[,.;:!?%)}\]]/.test(piece) || combined.endsWith('-')) {
        combined = `${combined}${piece}`;
      } else {
        combined = `${combined} ${piece}`;
      }
      if (part.x < minX) minX = part.x;
      const rightEdge = part.x + (part.w ?? 0);
      if (rightEdge > maxRight) maxRight = rightEdge;
      if ((part.h ?? 0) > maxH) maxH = part.h ?? 0;
      if (part.isMath) hasMath = true;
    }

    const first = row[0]!;
    const merged: PdfTextLine = {
      str: combined || first.str,
      x: Number.isFinite(minX) ? minX : first.x,
      y: first.y,
    };
    if (Number.isFinite(maxRight) && Number.isFinite(minX) && maxRight > minX) {
      merged.w = maxRight - minX;
    } else if (first.w !== undefined) {
      merged.w = first.w;
    }
    if (maxH > 0) merged.h = maxH;
    else if (first.h !== undefined) merged.h = first.h;
    if (hasMath) merged.isMath = true;
    return merged;
  });
}

/** Reconstruct only rows with separated cell positions, before two-column
 * reflow loses the alignment. Preserve original cell strings and omit guessed headers. */
export function extractTableRows(lines: PdfTextLine[]): string[][] {
  return extractTableEvidence(lines).tableRows;
}

/** Keep the permissive candidate list for browsing. Comparing numbers requires
 * an explicit caption and a column header above the measured cell centre.
 * Positional slots survive blank cells and repeated subheaders in grouped tables. */
export function trailingCaptions(ordered: PdfTextLine[]) {
  // Learn the direction from the first table, not the nearest number.
  // A trailing caption must immediately follow a continuous run of rows.
  const captions = new Map<string, string>();
  const seen = new Set<string>();
  let bottom: boolean | undefined;
  for (const [i, line] of ordered.entries()) {
    const caption = line.str.trim().match(/^(Table\s*\d+|表\s*\d+)\s*[:：.-]/i)?.[1];
    if (!caption) continue;
    const run: string[] = [];
    for (let j = i - 1; j >= Math.max(0, i - 80); j--) {
      const row = ordered[j]!,
        next = ordered[j + 1]!;
      const gap = row.y - next.y;
      if (
        gap < 0 ||
        gap > 3.6 * (row.h || 10) ||
        Math.abs(row.x - line.x) > (line.w || 400) * 0.85 ||
        !/\p{L}/u.test(row.str) ||
        !/(?:[\s/](?:--)?\d+(?:\.\d+)?[%x×]?|\sN\/A)\s*$/i.test(row.str) ||
        /^(?:table|figure|表|图)\s*\d/i.test(row.str)
      )
        break;
      run.push(row.str);
    }
    if (bottom === undefined)
      bottom =
        run.length >= 2 ||
        (run.length === 1 && /(?:Model|Method|模型|方法)\s+/i.test(ordered[i - 2]?.str ?? ''));
    if (!bottom) break;
    for (const raw of run) {
      if (seen.has(raw)) captions.delete(raw);
      else captions.set(raw, caption);
      seen.add(raw);
    }
  }
  return captions;
}

const hasStub = (line: PdfTextLine) => /^(?:method|model|方法|模型)$/i.test(line.str.trim());

/** Pair a two-level header only if the same sequence of leaves is repeated
 * under distinct, geometrically aligned spans. Never count populated cells. */
function tableHeader(upper: PdfTextLine[], leaves: PdfTextLine[]) {
  const start = hasStub(leaves[0]!) ? 1 : 0;
  const parents = upper.length && hasStub(upper[0]!) ? upper.slice(1) : upper;
  const names = leaves.map((l) => l.str.toLowerCase().replace(/\s+|\(%\)|%/g, ''));
  const frequency = new Map<string, number>();
  for (const name of names) frequency.set(name, (frequency.get(name) ?? 0) + 1);
  const width = parents.length ? (leaves.length - start) / parents.length : 0;
  const axes = parents.map((p) => tableAxis(p.str.trim()));
  const grouped =
    parents.length >= 2 &&
    Number.isInteger(width) &&
    axes.every((a) => a.kind === axes[0]!.kind) &&
    new Set(axes.map((a) => a.value)).size === parents.length &&
    new Set(names.slice(start, start + width)).size === width &&
    names.slice(start).every((name, i) => name === names[start + (i % width)]) &&
    parents.every((parent, i) => {
      const left = leaves[start + i * width]!;
      const right = leaves[start + (i + 1) * width - 1]!;
      const midpoint = (left.x + right.x + (right.w ?? 0)) / 2;
      const centre = parent.x + (parent.w ?? 0) / 2;
      return Math.abs(centre - midpoint) <= Math.max(4, (right.x + (right.w ?? 0) - left.x) * 0.22);
    });
  return leaves.map((leaf, i) => ({
    column: leaf.str,
    ...(frequency.get(names[i]!)! > 1 ? { repeatedColumn: true as const } : {}),
    ...(grouped && i >= start
      ? { columnGroup: parents[Math.floor((i - start) / width)]!.str.trim() }
      : {}),
  }));
}

export function extractTableEvidence(lines: PdfTextLine[], ordered = orderLines(lines)) {
  const bands: PdfTextLine[][] = [];
  for (const item of [...lines].sort((a, b) => b.y - a.y)) {
    const last = bands.at(-1);
    if (last?.[0] && Math.abs(last[0].y - item.y) < 2.5) last.push(item);
    else bands.push([item]);
  }
  const lower = trailingCaptions(ordered);
  const tableRows: string[][] = [];
  const tableCells: TableCell[] = [];
  let table = '';
  let header: PdfTextLine[] = [];
  let columns: ReturnType<typeof tableHeader> = [];
  let adjacentHeader = false;
  let previousY = Infinity;
  for (const band of bands) {
    const segments: PdfTextLine[][] = [];
    let end = -Infinity;
    for (const part of band.sort((a, b) => a.x - b.x)) {
      if (!segments.length || part.x - end >= Math.max(5, (part.h ?? 9) * 0.6)) segments.push([]);
      segments.at(-1)!.push(part);
      end = part.x + (part.w ?? 0);
    }
    const cells = segments.map((parts) => parts.map((p) => p.str.trim()).join(' '));
    const first = band[0]!;
    const caption = cells.join(' ').match(/^(Table\s*\d+|表\s*\d+)\s*[:：.-]/i);
    if (caption || previousY - first.y > (table && !header.length ? 5 : 3) * (first.h || 10)) {
      table = caption?.[1] ?? '';
      header = [];
    }
    previousY = first.y;
    const upper: PdfTextLine[] = adjacentHeader ? header : [];
    // A vertically centred row label can occupy its own baseline
    // between a spanning header and the metric names.
    adjacentHeader =
      !!upper[0] &&
      cells.length === 1 &&
      hasStub(first) &&
      first.x + (first.w ?? 0) < upper[0].x &&
      upper[0].y - first.y < 2 * (first.h || 10);
    if (caption) continue;
    if (
      cells.length >= 2 &&
      cells.some((c) => /[\p{L}]/u.test(c)) &&
      cells.every((c) => c.length <= 85) &&
      cells.slice(1).some((c) => /^-?\d+(?:\.\d+)?(?:%|[eE][-+]?\d+)?(?:\s|$)/.test(c))
    ) {
      tableRows.push(cells);
      if ((!table && !lower.size) || !header.length) continue;
      const rowLines = ordered.filter((l) => Math.abs(l.y - first.y) < 2.5);
      for (const parts of segments.slice(1)) {
        const value = mergeColumnLines(parts)[0]?.str;
        if (!value || !/^[+−-]?\d+(?:\.\d+)?%?$/.test(value)) continue;
        const last = parts.at(-1)!;
        const centre = (parts[0]!.x + last.x + (last.w ?? 0)) / 2;
        const slot = header.findIndex((h) => h.x - 2 <= centre && h.x + (h.w ?? 0) + 2 >= centre);
        // A wide table can straddle the gutter of the ordered text.
        const line =
          rowLines.find(
            (l) => l.str.includes(value) && l.x - 2 <= centre && centre <= l.x + (l.w ?? 0) + 2,
          )?.str ??
          (rowLines.length === 1 && rowLines[0]!.str.includes(value)
            ? rowLines[0]!.str
            : undefined);
        if (slot < 0 || !line) continue;
        const owner = lower.size ? lower.get(line) : table;
        if (!owner) continue;
        tableCells.push({
          table: owner,
          row: cells[0]!,
          ...columns[slot]!,
          slot,
          value,
          line,
        });
      }
    } else if (
      (table || lower.size) &&
      segments.length >= 2 &&
      cells.every((c) => /\p{L}/u.test(c))
    ) {
      header = segments.map((parts) => mergeColumnLines(parts)[0]!);
      columns = tableHeader(upper, header);
      adjacentHeader = true;
    }
  }
  return { tableRows, tableCells };
}

/** Infer a gutter from repeated gaps between text runs, before merging baselines. */
export function orderLines(lines: PdfTextLine[]): PdfTextLine[] {
  if (lines.length < 6) return mergeColumnLines(lines);
  const edge = (l: PdfTextLine) => l.x + (l.w ?? 0);
  const start = Math.min(...lines.map((l) => l.x));
  const width = Math.max(...lines.map(edge)) - start;
  if (width < 80) return mergeColumnLines(lines);

  const rows: PdfTextLine[][] = [];
  for (const item of [...lines].sort((a, b) => b.y - a.y)) {
    const row = rows.at(-1);
    // Allow staggered baselines (half a line) when looking for nearby text in the opposite column.
    if (row && row[0]!.y - item.y <= 0.65 * (row[0]!.h || 11)) row.push(item);
    else rows.push([item]);
  }

  // A gutter separates two substantial runs of text. Spaces between isolated
  // table cells and short line endings on a single-column page cannot vote.
  const gaps: { left: number; right: number; index: number }[] = [];
  rows.forEach((row, index) => {
    const runs: { x: number; end: number }[] = [];
    for (const item of row.sort((a, b) => a.x - b.x)) {
      const last = runs.at(-1);
      if (last && item.x - last.end < (item.h || 10) * 1.1) {
        last.end = Math.max(last.end, edge(item));
      } else runs.push({ x: item.x, end: edge(item) });
    }
    // Aligned model/metric headers can repeat down a page without a
    // text gutter. A column of numeric values is not a second paragraph.
    if (
      /^(?:model|method|模型|方法)$/i.test(row[0]?.str.trim() ?? '') &&
      row
        .slice(1)
        .some((cell) =>
          /^(?:F1|accuracy|precision|recall|BLEU|AUC|准确率|精确率|召回率)\b/i.test(
            cell.str.trim(),
          ),
        )
    )
      return;
    const blocks = runs.filter((r) => r.end - r.x >= width * 0.2);
    if (blocks.length !== 2) return;
    // Two wide cells in a centred table can still leave broad outer margins.
    if (blocks[1]!.end - blocks[0]!.x < width * 0.75) return;
    const left = blocks[0]!.end;
    const right = blocks[1]!.x;
    if (left < start + width * 0.65 && right > start + width * 0.35) {
      gaps.push({ left, right, index });
    }
  });
  if (gaps.length < Math.max(2, rows.length * 0.08)) return mergeColumnLines(lines);
  // Use the inner edges, not the centres of text fragments. Ragged line
  // endings and indented paragraphs widen the gap on some baselines.
  const leftEdge = gaps.map((g) => g.left).sort((a, b) => b - a)[Math.floor(gaps.length / 5)]!;
  const rightEdge = gaps.map((g) => g.right).sort((a, b) => a - b)[Math.floor(gaps.length / 5)]!;
  if (rightEdge <= leftEdge) return mergeColumnLines(lines);
  const split = (leftEdge + rightEdge) / 2;
  const paired = gaps.filter((g) => g.left < split && g.right > split);
  if (paired.length < 2) return mergeColumnLines(lines);

  // Keep full-width front matter / tables outside the two-column region.
  // A vertical margin stamp may have an apparent page-wide width in PDF.js;
  // overlapping the real text on that baseline does not make it a heading.
  const spans = (row: PdfTextLine[]) =>
    row.some(
      (part, i) =>
        part.x < split && edge(part) > split && edge(part) <= (row[i + 1]?.x ?? Infinity) + 1,
    );
  const first = paired[0]!.index;
  const last = paired.at(-1)!.index;
  const from = rows.slice(0, first).findLastIndex(spans) + 1;
  const after = rows.findIndex((row, i) => i > last && spans(row));
  const until = after < 0 ? rows.length : after;
  const body = rows.slice(from, until).flat();
  return [
    ...mergeColumnLines(rows.slice(0, from).flat()),
    ...mergeColumnLines(body.filter((l) => l.x < split)),
    ...mergeColumnLines(body.filter((l) => l.x >= split)),
    ...mergeColumnLines(rows.slice(until).flat()),
  ];
}

/** 启发式数学公式行检测 */
export function detectMath(str: string): boolean {
  if (!str || str.length < 6) return false;
  const mathSym = (str.match(/[∫∑∏√∂∞≈≠≤≥±×÷∈∉⊆∪∩∀∃→⇒⇔∼≡∇∆ℏ]/g) ?? []).length;
  if (mathSym >= 2) return true;
  const letters = (str.match(/[A-Za-zα-ωΑ-Ω]/g) ?? []).length;
  const symbols = (str.match(/[∫∑∏√∂∞≈≠≤≥±×÷∈∉⊆∪∩∀∃→⇒⇔∼≡∇∆ℏ()[\]{}=+\-*/^_]/g) ?? []).length;
  return symbols > 0 && letters > 0 && symbols / (symbols + letters) > 0.45;
}

/** 扫描件 OCR 选页规划：首页必选 + 文字层贫瘠页 (< textFloor 字符) */
export function planOcrPages(
  pages: Array<{ num?: number; page?: number; text?: string }>,
  opts: { maxPages?: number; textFloor?: number } = {},
): OcrPagePlan[] {
  const max = opts.maxPages && opts.maxPages > 0 ? Math.floor(opts.maxPages) : 60;
  const floor = typeof opts.textFloor === 'number' ? opts.textFloor : 20;
  if (!pages.length || max <= 0) return [];

  const scored = pages.map((p) => ({
    page: Number(p.num ?? p.page ?? 0),
    len: String(p.text ?? '').trim().length,
  }));
  const first = scored.reduce((a, b) => (b.page < a.page ? b : a), scored[0]!);
  const rest = scored
    .filter((s) => s.page !== first.page && s.len < floor)
    .sort((a, b) => a.len - b.len || a.page - b.page);

  return [first, ...rest.slice(0, Math.max(0, max - 1))]
    .sort((a, b) => a.page - b.page)
    .map((s) => ({
      page: s.page,
      reason:
        s.page === first.page
          ? '首页必选（提取标题、作者与摘要）'
          : `文字层仅 ${s.len} 字符（< ${floor}），需本地 Tesseract OCR 重建`,
    }));
}

/** 提取 arXiv 基础编号与版本号，例如 1706.03762v7 -> { base: '1706.03762', version: 7 } */
export function parseArxivId(input?: string): { base: string; version: number | null } | null {
  if (!input) return null;
  const match = input.match(/(\d{4}\.\d{4,5})(?:v(\d+))?/i);
  if (!match || !match[1]) return null;
  return {
    base: match[1],
    version: match[2] ? Number(match[2]) : null,
  };
}

function normalizeForCompare(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function characterGrams(s: string, size = 3): Set<string> {
  const compact = normalizeForCompare(s).replace(/ /g, '');
  const set = new Set<string>();
  if (compact.length < size) {
    if (compact) set.add(compact);
    return set;
  }
  for (let i = 0; i <= compact.length - size; i++) {
    set.add(compact.slice(i, i + size));
  }
  return set;
}

export function trigramJaccard(a: string, b: string): number {
  return jaccardFromSets(characterGrams(a), characterGrams(b));
}

// A numerical table row may be adjacent to unrelated prose in the PDF
// text stream. Isolate it before diffing, and never pair it with prose.
function numericRowKey(row: string) {
  const m = row
    .trim()
    .match(/^([^\n]{1,74}?)\s+([−+-]?\d+(?:\.\d+)?%?(?:\s+[−+-]?\d+(?:\.\d+)?%?){1,})(?=\s|$)/);
  if (!m || !/[a-z\u3400-\u9fff]/i.test(m[1]!) || /[.?!。！？]/.test(m[1]!)) return '';
  return m[1]!.trim().replace(/\s+/g, ' ').toLowerCase();
}
interface TaggedParagraph {
  rowKey: string;
  page: number;
  section: string;
  text: string;
  norm: string;
}

function splitTaggedParagraphs(text: string): TaggedParagraph[] {
  // PDF.js emits one newline per visual row and a form feed between
  // pages. Use the reader's passage boundaries and preserve both page maps.
  // Ignore a running page counter only when it recurs at the bottom of many
  // pages. Keep every original line in the reader and in the retrieval index.
  const pages = text.split('\f');
  const bodies = pages.map((body, index) => {
    const footer = /\r?\n[ \t]*(\d+)\s*$/.exec(body);
    return footer?.[1] === String(index + 1) ? body.slice(0, footer.index) : body;
  });
  const counters = bodies.filter((body, i) => body !== pages[i]).length;
  const blocks = readerParagraphs(
    counters >= 3 && counters * 2 >= pages.length ? bodies.join('\f') : text,
  );
  let currentSection = 'Front Matter';
  const out: TaggedParagraph[] = [];
  for (const { text: block, page } of blocks) {
    const lines = block.split('\n');
    let start = 0;
    const flush = (end: number) => {
      if (end <= start) return;
      const passage = lines.slice(start, end).join('\n');
      out.push({
        section: numericRowKey(passage) ? '数值行 · ' + numericRowKey(passage) : currentSection,
        page,
        text: passage,
        rowKey: numericRowKey(passage),
        // Keep signs, punctuation, case and digits when deciding if a passage is unchanged.
        norm: passage.replace(/\s+/g, ' '),
      });
      start = end;
    };
    for (const [i, row] of lines.entries()) {
      const title = row.trim();
      if (numericRowKey(title)) {
        flush(i);
        flush(i + 1);
        continue;
      }
      if (!headingLevel(title)) continue;
      flush(i);
      currentSection = title.replace(/^#+\s*/, '');
    }
    flush(lines.length);
  }
  return out;
}

function jaccardFromSets(ta: Set<string>, tb: Set<string>, minRequired = 0): number {
  if (!ta.size || !tb.size) return 0;
  const smaller = ta.size <= tb.size ? ta : tb;
  const larger = ta.size <= tb.size ? tb : ta;
  if (minRequired > 0 && smaller.size / larger.size < minRequired) {
    return 0;
  }
  let inter = 0;
  for (const t of smaller) {
    if (larger.has(t)) inter += 1;
  }
  return inter / (ta.size + tb.size - inter);
}

function hash32Pair(str: string): [number, number] {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + (i & 31);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return [h1 >>> 0, h2 >>> 0];
}

function sampleTextForFingerprint(text: string, maxBudget = 24_000): string {
  if (text.length <= maxBudget) return text;
  const third = Math.floor(maxBudget / 3);
  const midStart = Math.floor((text.length - third) / 2);
  return `${text.slice(0, third)} ${text.slice(midStart, midStart + third)} ${text.slice(-third)}`;
}

/** 计算轻量可持久化文献指纹（64-bit SimHash + 48-shingle Bottom-K Sketch，O(1) 上界耗时 <0.3ms） */
export function computePaperFingerprint(
  title: string,
  text: string,
  arxivId?: string,
): PaperFingerprint {
  const parsed = parseArxivId(arxivId ?? title);
  const titleNorm = normalizeForCompare(title);
  const sampled = normalizeForCompare(sampleTextForFingerprint(String(text || ''))).replace(
    / /g,
    '',
  );

  const weights = new Int32Array(64);
  const SKETCH_K = 48;
  const sketchSet = new Set<number>();
  const step = sampled.length > 12_000 ? 3 : 1;

  if (sampled.length < 4) {
    if (sampled) {
      const [lo, hi] = hash32Pair(sampled);
      sketchSet.add(lo);
      for (let b = 0; b < 32; b++) {
        weights[b] = (weights[b] ?? 0) + ((lo >>> b) & 1 ? 1 : -1);
        weights[b + 32] = (weights[b + 32] ?? 0) + ((hi >>> b) & 1 ? 1 : -1);
      }
    }
  } else {
    let maxInSketch = 0xffffffff;
    for (let i = 0; i <= sampled.length - 4; i += step) {
      const shingle = sampled.slice(i, i + 4);
      const [lo, hi] = hash32Pair(shingle);
      for (let b = 0; b < 32; b++) {
        weights[b] = (weights[b] ?? 0) + ((lo >>> b) & 1 ? 1 : -1);
        weights[b + 32] = (weights[b + 32] ?? 0) + ((hi >>> b) & 1 ? 1 : -1);
      }
      if (sketchSet.size < SKETCH_K) {
        sketchSet.add(lo);
        if (sketchSet.size === SKETCH_K) {
          maxInSketch = Math.max(...sketchSet);
        }
      } else if (lo < maxInSketch && !sketchSet.has(lo)) {
        sketchSet.delete(maxInSketch);
        sketchSet.add(lo);
        maxInSketch = Math.max(...sketchSet);
      }
    }
  }

  let loBits = 0;
  let hiBits = 0;
  for (let b = 0; b < 32; b++) {
    if ((weights[b] ?? 0) > 0) loBits |= 1 << b;
    if ((weights[b + 32] ?? 0) > 0) hiBits |= 1 << b;
  }
  const simhashHex =
    (hiBits >>> 0).toString(16).padStart(8, '0') + (loBits >>> 0).toString(16).padStart(8, '0');
  const sketch = Array.from(sketchSet).sort((a, b) => a - b);

  return {
    arxivBase: parsed?.base,
    arxivVersion: parsed?.version ?? null,
    titleNorm,
    simhashHex,
    sketch,
    textLength: text.length,
  };
}

function popcount32(x: number): number {
  let n = x >>> 0;
  n = n - ((n >>> 1) & 0x55555555);
  n = (n & 0x33333333) + ((n >>> 2) & 0x33333333);
  return (((n + (n >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

export function compareFingerprints(
  a: PaperFingerprint,
  b: PaperFingerprint,
): { simhashSim: number; sketchJaccard: number } {
  const hiA = Number.parseInt(a.simhashHex.slice(0, 8), 16) >>> 0;
  const loA = Number.parseInt(a.simhashHex.slice(8, 16), 16) >>> 0;
  const hiB = Number.parseInt(b.simhashHex.slice(0, 8), 16) >>> 0;
  const loB = Number.parseInt(b.simhashHex.slice(8, 16), 16) >>> 0;
  const hamming = popcount32(hiA ^ hiB) + popcount32(loA ^ loB);
  const simhashSim = 1 - hamming / 64;

  const sa = a.sketch;
  const sb = b.sketch;
  if (!sa.length || !sb.length) {
    return { simhashSim, sketchJaccard: 0 };
  }
  let i = 0;
  let j = 0;
  let inter = 0;
  while (i < sa.length && j < sb.length) {
    const va = sa[i]!;
    const vb = sb[j]!;
    if (va === vb) {
      inter += 1;
      i += 1;
      j += 1;
    } else if (va < vb) {
      i += 1;
    } else {
      j += 1;
    }
  }
  const union = sa.length + sb.length - inter;
  return {
    simhashSim,
    sketchJaccard: union > 0 ? inter / union : 0,
  };
}

const EMPTY_DIFF_SUMMARY = {
  addedParagraphs: 0,
  removedParagraphs: 0,
  modifiedParagraphs: 0,
  unchangedParagraphs: 0,
} as const;

/** Ambiguous repeated rows, OCR and cells with incompatible units are never paired. */
function compareTables(a: PaperInput, b: PaperInput): TableChange[] {
  function cells(paper: PaperInput) {
    const map = new Map<string, TableChange['a'] | null>();
    for (const page of paper.pages ?? []) {
      if (page.ocrStatus) continue;
      for (const cell of page.tableCells ?? []) {
        const row = cell.row.replace(/\s*\[\d+\]$/, '');
        // A slot alone cannot identify a repeated leaf across revisions.
        if (cell.repeatedColumn && !cell.columnGroup) continue;
        const key = JSON.stringify([cell.table, row, cell.slot, cell.column, cell.columnGroup]);
        map.set(key, map.has(key) ? null : { ...cell, page: page.num });
      }
    }
    return map;
  }
  const left = cells(a);
  const right = cells(b);
  const changes: TableChange[] = [];
  const numeric = (value: string) => Number(value.replace('−', '-').replace('%', ''));
  for (const [key, first] of left) {
    const second = right.get(key);
    if (
      !first ||
      !second ||
      first.value.endsWith('%') !== second.value.endsWith('%') ||
      numeric(first.value) === numeric(second.value)
    )
      continue;
    changes.push({ a: first, b: second, mentions: [] });
  }
  // An identical numeral elsewhere is a reading cue, not proof of a contradiction.
  // Index only requested literals once per document, even for very large tables.
  function addMentions(paper: PaperInput, other: 'a' | 'b') {
    const requested = new Map(changes.map((c) => [c[other].value, c]));
    for (const page of paper.pages ?? []) {
      if (!requested.size) return;
      if (page.ocrStatus) continue;
      const rows = new Set(page.tableCells?.map((c) => c.line));
      for (const { str: line } of page.lines) {
        if (rows.has(line) || !/\p{L}{3,}/u.test(line) || !/[.。,:，：]/.test(line)) continue;
        for (const match of line.matchAll(/(?<![\w.+−-])[+−-]?\d+\.\d+%?(?![\w%]|\.\d)/g)) {
          const value = match[0];
          requested.get(value)?.mentions.push({ paperId: paper.id, page: page.num, line, value });
          requested.delete(value);
        }
      }
    }
  }
  if (changes.length) {
    addMentions(a, 'b');
    addMentions(b, 'a');
  }
  return changes;
}

/** 三级漏斗语义版本去重与段落差异比对（覆盖 1706.03762v1 vs v7，无关长文档 O(1) 提前终止） */
export function comparePaperVersions(paperA: PaperInput, paperB: PaperInput): PaperDedupResult {
  const arxivA = parseArxivId(paperA.arxivId ?? paperA.id ?? paperA.title);
  const arxivB = parseArxivId(paperB.arxivId ?? paperB.id ?? paperB.title);
  const titleSimilarity = Number(trigramJaccard(paperA.title, paperB.title).toFixed(4));

  let recommendedKeepId =
    paperA.text.length === paperB.text.length
      ? [paperA.id, paperB.id].sort()[0]!
      : paperA.text.length > paperB.text.length
        ? paperA.id
        : paperB.id;
  if (arxivA && arxivB && arxivA.base === arxivB.base) {
    const delta = (arxivA.version ?? 0) - (arxivB.version ?? 0);
    if (delta) recommendedKeepId = delta > 0 ? paperA.id : paperB.id;
  }

  if (
    paperA.hasBinary !== undefined &&
    paperB.hasBinary !== undefined &&
    paperA.hasBinary !== paperB.hasBinary
  ) {
    recommendedKeepId = paperA.hasBinary ? paperA.id : paperB.id;
  }

  // Stage 1: O(1) distinct arXiv base IDs with non-matching titles -> immediate distinct
  if (arxivA && arxivB && arxivA.base !== arxivB.base && titleSimilarity < 0.72) {
    return {
      isSameWork: false,
      reason: 'distinct',
      baseArxivId: undefined,
      titleSimilarity,
      textSimilarity: 0,
      recommendedKeepId,
      hunks: [],
      summary: { ...EMPTY_DIFF_SUMMARY },
    };
  }

  const sameArxivBase = Boolean(arxivA && arxivB && arxivA.base === arxivB.base);
  const fpA =
    paperA.fingerprint ?? computePaperFingerprint(paperA.title, paperA.text, paperA.arxivId);
  const fpB =
    paperB.fingerprint ?? computePaperFingerprint(paperB.title, paperB.text, paperB.arxivId);
  const fpCmp = compareFingerprints(fpA, fpB);

  // Stage 2: Fast fingerprint filter before full-text trigram allocation on large documents
  if (
    !sameArxivBase &&
    titleSimilarity < 0.72 &&
    (paperA.text.length > 3000 || paperB.text.length > 3000) &&
    fpCmp.sketchJaccard < 0.25 &&
    fpCmp.simhashSim < 0.72
  ) {
    return {
      isSameWork: false,
      reason: 'distinct',
      baseArxivId: undefined,
      titleSimilarity,
      textSimilarity: Number(fpCmp.sketchJaccard.toFixed(4)),
      recommendedKeepId,
      hunks: [],
      summary: { ...EMPTY_DIFF_SUMMARY },
    };
  }

  // SimHash admits candidates, but word frequencies alone can match a textbook to a paper.
  // For long inputs compare actual five-character spans in bounded opening, middle and end samples.
  const sampled = paperA.text.length + paperB.text.length > 80_000;
  const overlap = sampled
    ? jaccardFromSets(
        characterGrams(sampleTextForFingerprint(paperA.text), 5),
        characterGrams(sampleTextForFingerprint(paperB.text), 5),
      )
    : trigramJaccard(paperA.text, paperB.text);
  const textSimilarity = Number(overlap.toFixed(4));

  let reason: PaperDedupResult['reason'] = 'distinct';
  if (sameArxivBase && (textSimilarity >= 0.08 || !paperA.text.trim() || !paperB.text.trim()))
    reason = 'arxiv_base_match';
  else if (titleSimilarity >= 0.72 && textSimilarity >= 0.35) reason = 'title_similarity';
  else if (textSimilarity >= 0.55) reason = 'text_similarity';

  const isSameWork = reason !== 'distinct';
  if (!isSameWork) {
    return {
      isSameWork: false,
      reason: 'distinct',
      baseArxivId: undefined,
      titleSimilarity,
      textSimilarity,
      sampled,
      recommendedKeepId,
      hunks: [],
      summary: { ...EMPTY_DIFF_SUMMARY },
    };
  }

  // Reserve exact paragraphs before matching revisions. This also avoids a quadratic
  // comparison for re-imported textbooks and repeated headers on multiple pages.
  // Greedy revision matching has a direction. Match once in canonical order and
  // project back into the caller's A/B orientation so search and anchors survive a swap.
  const reversed =
    sameArxivBase && arxivA?.version !== arxivB?.version
      ? (arxivA?.version ?? 0) > (arxivB?.version ?? 0)
      : paperA.id > paperB.id;
  const parasA = splitTaggedParagraphs(reversed ? paperB.text : paperA.text);
  const parasB = splitTaggedParagraphs(reversed ? paperA.text : paperB.text);
  const positions = new Map<string, number[]>();
  for (let j = parasB.length - 1; j >= 0; j--) {
    const key = parasB[j]!.norm;
    const list = positions.get(key) ?? [];
    list.push(j);
    positions.set(key, list);
  }
  const exact = parasA.map((p) => positions.get(p.norm)?.pop());
  const matchedB = new Set(exact.filter((j) => j !== undefined));
  const candidates = parasB.flatMap((p, j) =>
    matchedB.has(j) ? [] : [{ j, grams: characterGrams(p.text) }],
  );
  // Repeated row labels may refer to different tables. Preserve exact matches,
  // but do not invent a correspondence for changed numbers.
  const duplicates = new Set<string>();
  for (const items of [parasA, parasB]) {
    const seen = new Set<string>();
    for (const { rowKey } of items)
      if (rowKey) {
        if (seen.has(rowKey)) duplicates.add(rowKey);
        seen.add(rowKey);
      }
  }
  const hunks: VersionDiffHunk[] = [];
  for (const [i, pa] of parasA.entries()) {
    let bestIdx = exact[i];
    if (bestIdx === undefined && candidates.length && !duplicates.has(pa.rowKey)) {
      const grams = characterGrams(pa.text);
      let bestSim = 0;
      for (const { j, grams: other } of candidates) {
        if (matchedB.has(j) || pa.rowKey !== parasB[j]!.rowKey) continue;
        const score = jaccardFromSets(grams, other, Math.max(0.35, bestSim));
        if (score >= 0.35 && score > bestSim) {
          bestSim = score;
          bestIdx = j;
        }
      }
    }
    const previous = { v1Text: pa.text, v1Page: pa.page };
    if (bestIdx === undefined) {
      hunks.push({ kind: 'removed', section: pa.section, ...previous });
      continue;
    }
    const next = parasB[bestIdx]!;
    matchedB.add(bestIdx);
    hunks.push({
      kind: pa.norm === next.norm ? 'same' : 'modified',
      section: next.section,
      ...previous,
      v2Text: next.text,
      v2Page: next.page,
    });
  }
  for (const [j, pb] of parasB.entries()) {
    if (!matchedB.has(j)) {
      hunks.push({ kind: 'added', section: pb.section, v2Text: pb.text, v2Page: pb.page });
    }
  }

  if (reversed) {
    for (const h of hunks) {
      [h.v1Page, h.v2Page] = [h.v2Page, h.v1Page];
      [h.v1Text, h.v2Text] = [h.v2Text, h.v1Text];
      if (h.kind === 'added') h.kind = 'removed';
      else if (h.kind === 'removed') h.kind = 'added';
    }
  }
  return {
    isSameWork,
    reason,
    baseArxivId: sameArxivBase ? arxivA?.base : undefined,
    titleSimilarity,
    textSimilarity,
    sampled,
    recommendedKeepId,
    tableChanges: compareTables(paperA, paperB),
    hunks,
    summary: {
      addedParagraphs: hunks.filter((h) => h.kind === 'added').length,
      removedParagraphs: hunks.filter((h) => h.kind === 'removed').length,
      modifiedParagraphs: hunks.filter((h) => h.kind === 'modified').length,
      unchangedParagraphs: hunks.filter((h) => h.kind === 'same').length,
    },
  };
}

// Share the same boundaries between the outline, retrieval and version comparison.
// The first token on a wrapped PDF line can also be a four-digit year or a footnote.
function headingLevel(title: string): OutlineNode['level'] | null {
  if (!title || title.length > 96) return null;
  const hashes = title.match(/^(#{1,4})\s+\S/)?.[1];
  if (hashes) return hashes.length === 1 ? 1 : hashes.length === 2 ? 2 : 3;
  if (
    /^(?:Chapter\s+\d+\b|第[一二三四五六七八九十\d]+章|Abstract\b|References\b|Bibliography\b|Appendix\b|参考文献|Introduction$|Conclusion$)/i.test(
      title,
    )
  )
    return 1;
  if (
    /[.。]$/.test(title) ||
    /^0\.\d+\s+(?:F1|BLEU|points?|ms)\b/i.test(title) ||
    /^\d+\s+(?:[A-Z][A-Z0-9_-]*\s+){1,3}\([^)]*\)$/.test(title) ||
    /[.。]\s+[A-Z]/.test(title.replace(/^\d+(?:\.\d+)*\s+/, ''))
  )
    return null;
  if (/^\d{1,3}\s+[A-Z\u4e00-\u9fa5]/.test(title)) return 1;
  if (/^\d{1,3}\.\d+\s+\p{L}/u.test(title)) return 2;
  if (/^\d{1,3}\.\d+\.\d+\s+\p{L}/u.test(title)) return 3;
  return null;
}

/**
 * 超长教材分层分块（支持 500+ 页教材如 Understanding Deep Learning）：
 * 按 \f 换页符切分页码，追踪 Chapter / Section 标题层级，产出带页码范围的可检索分块。
 */
export function hierarchicalChunk(
  paperId: string,
  fullText: string,
  opts: { maxChunkChars?: number } = {},
): HierarchicalChunk[] {
  const maxChars = opts.maxChunkChars ?? 650;
  const rawPages = String(fullText || '').split('\f');
  let currentChapter = 'Chapter 0 · Overview';
  let currentSection = 'Overview';
  const chunks: HierarchicalChunk[] = [];
  let idx = 0;

  for (let p = 0; p < rawPages.length; p++) {
    const pageNum = p + 1;
    const pageText = (rawPages[p] ?? '').trim();
    if (!pageText) continue;

    const lines = pageText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    let buffer = '';

    const flush = () => {
      const trimmed = buffer.trim();
      if (!trimmed) return;
      chunks.push({
        id: `${paperId}#c${idx}`,
        paperId,
        chapter: currentChapter,
        section: currentSection,
        pageStart: pageNum,
        pageEnd: pageNum,
        chunkIndex: idx,
        text: trimmed,
        hasMath: trimmed.split('\n').some((l) => detectMath(l)),
      });
      idx += 1;
      buffer = '';
    };

    for (const line of lines) {
      const level = headingLevel(line);
      if (level) {
        flush();
        currentSection = line.replace(/^#+\s*/, '');
        if (/^(?:Chapter\s+\d+\b|第[一二三四五六七八九十\d]+章)/i.test(currentSection)) {
          currentChapter = currentSection;
          continue;
        }
        // A top-level heading stays in the source passage for line-level links.
        if (level > 1 || line.startsWith('#')) continue;
      }
      if (buffer.length + line.length + 1 > maxChars && buffer.length > 0) {
        flush();
      }
      buffer = buffer ? `${buffer}\n${line}` : line;
    }
    flush();
  }

  return chunks;
}

/** 从带 \f 分页符的论文/教材全文中提取层级标题树（TOC），供阅读器一键跳转 */
export function extractOutlineTree(fullText: string): OutlineNode[] {
  const rawPages = String(fullText || '').split('\f');
  const nodes: OutlineNode[] = [];
  const seen = new Set<string>();

  for (let p = 0; p < rawPages.length; p++) {
    const pageNum = p + 1;
    const lines = (rawPages[p] ?? '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    for (const line of lines) {
      const level = headingLevel(line);
      const cleanTitle = line.replace(/^#{1,4}\s*/, '');

      if (level) {
        const key = `${pageNum}:${cleanTitle.toLowerCase()}`;
        if (!seen.has(key)) {
          seen.add(key);
          nodes.push({
            id: `toc-${nodes.length + 1}`,
            title: cleanTitle,
            level,
            page: pageNum,
          });
        }
      }
    }
  }

  return nodes;
}

/** 提取全文中的图表题注（Figure / Table / 图 / 表） */
export function extractFiguresAndTables(fullText: string): ExtractedCaption[] {
  const rawPages = String(fullText || '').split('\f');
  const items: ExtractedCaption[] = [];

  for (let p = 0; p < rawPages.length; p++) {
    const pageNum = p + 1;
    const lines = (rawPages[p] ?? '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    for (const line of lines) {
      const figMatch = line.match(/^(Fig(?:ure)?\.?\s*\d+|图\s*\d+)[:.\s-]+(.+)$/i);
      if (figMatch && figMatch[1] && figMatch[2]) {
        items.push({
          kind: 'figure',
          label: figMatch[1].trim(),
          caption: figMatch[2].trim().slice(0, 180),
          page: pageNum,
        });
        continue;
      }
      const tabMatch = line.match(/^(Table\s*\d+|表\s*\d+)[:.\s-]+(.+)$/i);
      if (tabMatch && tabMatch[1] && tabMatch[2]) {
        items.push({
          kind: 'table',
          label: tabMatch[1].trim(),
          caption: tabMatch[2].trim().slice(0, 180),
          page: pageNum,
        });
      }
    }
  }

  return items;
}

/** 上传新论文时自动扫描库内全部文献，复用预计算指纹以毫秒级检测语义重复/版本演进 */
export function findDuplicateInLibrary(
  candidate: PaperInput,
  existingPapers: PaperInput[],
): DuplicateMatch | null {
  const candidateWithFp: PaperInput = candidate.fingerprint
    ? candidate
    : {
        ...candidate,
        fingerprint: computePaperFingerprint(candidate.title, candidate.text, candidate.arxivId),
      };

  let best: DuplicateMatch | null = null;
  for (const existing of existingPapers) {
    if (existing.id === candidateWithFp.id) continue;
    const diff = comparePaperVersions(existing, candidateWithFp);
    if (!diff.isSameWork) continue;
    if (!best || diff.textSimilarity > best.diff.textSimilarity) {
      best = {
        existingId: existing.id,
        existingTitle: existing.title,
        diff,
      };
    }
  }
  return best;
}

const BIBTEX_TITLE_STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'via',
  'using',
  'towards',
  'toward',
  'into',
  'over',
  'under',
  'about',
  'based',
  'study',
]);

const HEADER_NOISE_RE =
  /^(?:arXiv[:\s]|https?:\/\/|doi[:\s]|preprint\b|published\s+as\b|proceedings\s+of\b|accepted\s+(?:at|to)\b|under\s+review\b|copyright\b|©|\d+$|\d{1,2}\s+[A-Z][a-z]+\s+\d{4}$)/i;

const BODY_START_RE =
  /^(?:#{1,4}\s*)?(?:abstract|摘要|keywords?|关键词|references|bibliography|参考文献|chapter\s+\d+|第[一二三四五六七八九十\d]+章|(?:1|I)\.?\s+(?:introduction|引言|绪论))(?![A-Za-z0-9])/i;

const AFFILIATION_RE =
  /\b(?:university|institute|laboratory|lab|department|dept|college|school|academy|google|microsoft|meta|openai|deepmind|nvidia|tencent|alibaba|baidu|huawei|center|centre|research|corporation|inc|ltd)\b|大学|学院|研究所|实验室|中心|研究院|公司|@|https?:\/\//i;

function escapeBibtexValue(value: string): string {
  return value.replace(/\s+/g, ' ').trim().replace(/\{/g, '\\{').replace(/\}/g, '\\}');
}

function cleanFallbackTitle(fallbackTitle?: string): string {
  const cleaned = String(fallbackTitle ?? '')
    .trim()
    .replace(/\.pdf$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || 'Untitled Paper';
}

// A reuse statement can wrap over several physical rows. Keep the arXiv
// dateline before it and require a complete grant for a specific reuse action.
function withoutReuseNotice(lines: string[]): string[] {
  const start = lines.findIndex((line) => !HEADER_NOISE_RE.test(line));
  if (start < 0) return lines;
  const notice = lines.slice(start, start + 5);
  const end = notice.findIndex((line) => /[.。]$/.test(line));
  if (end < 0) return lines;
  const text = notice
    .slice(0, end + 1)
    .join(' ')
    .replace(/\s+/g, ' ');
  const grant =
    /^provided (?:proper )?attribution\b.*\bgrants? permission to /i.test(text) ||
    /^permission is (?:hereby )?granted to /i.test(text) ||
    /^permission to .+ is (?:hereby )?granted\b/i.test(text);
  if (
    !grant ||
    !/\bto (?:reproduce|reprint|reuse|use|copy|make|distribute|publish|adapt)\b/i.test(text)
  ) {
    return lines;
  }
  return [...lines.slice(0, start), ...lines.slice(start + end + 1)];
}

const AUTHOR_NOTE_END = /[*†‡§∗]$/;

function parseAuthorLine(line: string): string[] {
  const hasExplicitLabel = /^(?:authors?|作者)\s*[:：]/i.test(line);
  const withoutLabel = line.replace(/^(?:authors?|作者)\s*[:：]\s*/i, '').trim();
  if (!hasExplicitLabel && /(?:[a-z]{2,}\.|[!?。！？])$/.test(withoutLabel)) {
    return [];
  }
  // PDF.js may emit the whole row as "First Name ∗ Second Name ∗".
  // In a marked byline these notes separate names, not just decorations.
  const stripped = withoutLabel
    .replace(/[*†‡§∗]+/g, AUTHOR_NOTE_END.test(withoutLabel) ? ',' : '')
    .replace(/(?<=[A-Za-z\u4e00-\u9fa5])\d+(?:,\s*\d+)*/g, '')
    .replace(/\([^)]*\)/g, '')
    .trim();
  if (!stripped || AFFILIATION_RE.test(stripped)) return [];

  const rawParts = stripped
    .split(/\s*(?:,|，|、|;|；|\band\b|&)\s*/i)
    .map((p) => p.replace(/^[\d.\s-]+/, '').trim())
    .filter(Boolean);

  const authors: string[] = [];
  const seen = new Set<string>();
  for (const part of rawParts) {
    if (part.length < 2 || part.length > 50) continue;
    if (/\d|@|https?:\/\//i.test(part) || AFFILIATION_RE.test(part)) continue;
    if (/^(?:abstract|keywords?|introduction|preprint|arXiv|摘要|关键词)$/i.test(part)) continue;
    const isCjk = /[\u4e00-\u9fa5]/.test(part);
    if (isCjk) {
      if (!/^[\u4e00-\u9fa5·•]{2,6}$/.test(part)) continue;
      if (/[的了在是我本提出研究方法模型实验章节]/.test(part)) continue;
    } else {
      const words = part.split(/\s+/);
      if (words.length > 5) continue;
      if (!/[A-Za-z]{2,}/.test(part)) continue;
      const validCap = words.every(
        (w) =>
          /^\p{Lu}/u.test(w) ||
          /^(?:van|von|de|del|della|di|da|dos|du|la|le|el|al|bin|ibn)$/.test(w),
      );
      if (!validCap) continue;
    }
    const key = part.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      authors.push(part);
    }
  }
  return authors;
}

function yearFromArxivBase(base?: string): number | null {
  if (!base) return null;
  const yyMatch = base.match(/^(\d{2})\d{2}\.\d{4,5}$/);
  if (!yyMatch || !yyMatch[1]) return null;
  const yy = Number(yyMatch[1]);
  if (!Number.isInteger(yy)) return null;
  return yy >= 91 ? 1900 + yy : 2000 + yy;
}

function buildBibtexKey(title: string, authors: string[], year: number, arxivId?: string): string {
  let authorSlug = '';
  const firstAuthor = authors[0];
  if (firstAuthor) {
    const latinWords = firstAuthor.match(/[A-Za-z]+/g);
    const surname = latinWords ? latinWords[latinWords.length - 1] : undefined;
    if (surname && surname.length >= 2) {
      authorSlug = surname.toLowerCase();
    }
  }

  const titleWords = (title.toLowerCase().match(/[a-z]{3,}/g) ?? []).filter(
    (w) => !BIBTEX_TITLE_STOPWORDS.has(w),
  );
  const titleSlug = titleWords[0] ?? '';

  if (authorSlug && titleSlug) return `${authorSlug}${year}${titleSlug}`;
  if (authorSlug) return `${authorSlug}${year}`;
  if (titleSlug) return `${titleSlug}${year}`;
  if (arxivId) return `arxiv${arxivId.replace(/\D/g, '')}`;
  return `paper${year}`;
}

function buildBibtexString(
  title: string,
  authors: string[],
  year: number,
  arxivId?: string,
): string {
  const bibKey = buildBibtexKey(title, authors, year, arxivId);
  const authorField =
    authors.length > 0 ? authors.map(escapeBibtexValue).join(' and ') : 'Unknown Author';

  return arxivId
    ? [
        `@article{${bibKey},`,
        `  title = {${escapeBibtexValue(title)}},`,
        `  author = {${authorField}},`,
        `  year = {${year}},`,
        `  journal = {arXiv preprint arXiv:${arxivId}},`,
        `  eprint = {${arxivId}},`,
        `  archivePrefix = {arXiv}`,
        `}`,
      ].join('\n')
    : [
        `@misc{${bibKey},`,
        `  title = {${escapeBibtexValue(title)}},`,
        `  author = {${authorField}},`,
        `  year = {${year}}`,
        `}`,
      ].join('\n');
}

const NOBILIARY_PARTICLES = new Set([
  'van',
  'von',
  'de',
  'del',
  'della',
  'di',
  'da',
  'dos',
  'du',
  'la',
  'le',
  'der',
  'den',
]);

function splitAuthorForCitation(
  rawName: string,
): { isCjk: true; display: string } | { isCjk: false; surname: string; initials: string[] } {
  const trimmed = String(rawName || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!trimmed || /[\u4e00-\u9fa5]/.test(trimmed)) {
    return { isCjk: true, display: trimmed || 'Unknown Author' };
  }

  let surname: string;
  let givenTokens: string[];

  if (trimmed.includes(',')) {
    const [left, ...rest] = trimmed.split(',');
    surname = (left ?? '').trim();
    givenTokens = rest.join(' ').trim().split(/\s+/).filter(Boolean);
  } else {
    const words = trimmed.split(/\s+/).filter(Boolean);
    if (words.length <= 1) {
      surname = words[0] ?? 'Unknown';
      givenTokens = [];
    } else {
      let surnameStart = words.length - 1;
      while (
        surnameStart > 1 &&
        NOBILIARY_PARTICLES.has((words[surnameStart - 1] ?? '').toLowerCase())
      ) {
        surnameStart -= 1;
      }
      surname = words.slice(surnameStart).join(' ');
      givenTokens = words.slice(0, surnameStart);
    }
  }

  const initials: string[] = [];
  for (const tok of givenTokens) {
    const firstLetter = tok.match(/[A-Za-zÀ-ÖØ-Þ]/)?.[0];
    if (firstLetter) {
      initials.push(`${firstLetter.toUpperCase()}.`);
    }
  }

  return { isCjk: false, surname, initials };
}

/** 将提取的论文元数据格式化为规范 BibTeX / APA 7th / IEEE 学术引用文本 */
export function formatAcademicCitation(
  meta: Pick<PaperMetadata, 'title' | 'authors' | 'year'> & {
    arxivId?: string;
    bibtex?: string;
  },
  style: AcademicCitationStyle,
): string {
  const cleanTitle =
    String(meta.title || 'Untitled Paper')
      .replace(/\s+/g, ' ')
      .trim() || 'Untitled Paper';
  const cleanTitleNoDot = cleanTitle.replace(/\.+$/, '');
  const cleanAuthors = (meta.authors ?? []).map((a) => a.trim()).filter(Boolean);
  const year =
    Number.isFinite(meta.year) && meta.year > 0 ? Math.floor(meta.year) : new Date().getFullYear();
  const arxivId =
    parseArxivId(meta.arxivId)?.base ?? (meta.arxivId ? meta.arxivId.trim() : undefined);

  if (style === 'bibtex') {
    if (meta.bibtex && meta.bibtex.trim()) {
      return meta.bibtex.trim();
    }
    return buildBibtexString(cleanTitle, cleanAuthors, year, arxivId);
  }

  if (style === 'apa') {
    const apaList = cleanAuthors.map((name) => {
      const parsed = splitAuthorForCitation(name);
      if (parsed.isCjk) return parsed.display;
      return parsed.initials.length > 0
        ? `${parsed.surname}, ${parsed.initials.join(' ')}`
        : parsed.surname;
    });

    let authorText: string;
    if (apaList.length === 0) {
      authorText = 'Unknown Author';
    } else if (apaList.length === 1) {
      authorText = apaList[0]!;
    } else if (apaList.length <= 20) {
      authorText = `${apaList.slice(0, -1).join(', ')}, & ${apaList[apaList.length - 1]!}`;
    } else {
      authorText = `${apaList.slice(0, 19).join(', ')}, ... ${apaList[apaList.length - 1]!}`;
    }

    const authorWithPeriod = authorText.endsWith('.') ? authorText : `${authorText}.`;
    return arxivId
      ? `${authorWithPeriod} (${year}). ${cleanTitleNoDot}. arXiv:${arxivId}. https://arxiv.org/abs/${arxivId}`
      : `${authorWithPeriod} (${year}). ${cleanTitleNoDot}.`;
  }

  const ieeeList = cleanAuthors.map((name) => {
    const parsed = splitAuthorForCitation(name);
    if (parsed.isCjk) return parsed.display;
    return parsed.initials.length > 0
      ? `${parsed.initials.join(' ')} ${parsed.surname}`
      : parsed.surname;
  });

  let ieeeAuthors: string;
  if (ieeeList.length === 0) {
    ieeeAuthors = 'Unknown Author';
  } else if (ieeeList.length === 1) {
    ieeeAuthors = ieeeList[0]!;
  } else if (ieeeList.length === 2) {
    ieeeAuthors = `${ieeeList[0]!} and ${ieeeList[1]!}`;
  } else if (ieeeList.length <= 6) {
    ieeeAuthors = `${ieeeList.slice(0, -1).join(', ')}, and ${ieeeList[ieeeList.length - 1]!}`;
  } else {
    ieeeAuthors = `${ieeeList[0]!}, et al.`;
  }

  return arxivId
    ? `${ieeeAuthors}, "${cleanTitleNoDot}," arXiv preprint arXiv:${arxivId}, ${year}.`
    : `${ieeeAuthors}, "${cleanTitleNoDot}," ${year}.`;
}

/** 确定性提取上传论文的标题、作者、年份、arXiv 编号与规范 BibTeX 引文 */
export function extractPaperMetadata(
  text: string,
  fallbackTitle?: string,
  fallbackArxivId?: string,
): PaperMetadata {
  const safeText = String(text || '');
  const headerSlice = safeText.slice(0, 2500);

  const explicitArxivMatch =
    headerSlice.match(/arXiv[:\s]+(\d{4}\.\d{4,5}(?:v\d+)?)/i) ??
    headerSlice.match(/arxiv\.org\/(?:abs|pdf)\/(\d{4}\.\d{4,5}(?:v\d+)?)/i);
  const parsedArxiv = parseArxivId(fallbackArxivId) ?? parseArxivId(explicitArxivMatch?.[1]);
  const arxivId = parsedArxiv?.base;

  const firstPage = safeText.split('\f')[0] ?? '';
  const firstPageLines = firstPage
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const bodyStartIdx = firstPageLines.findIndex((line) => BODY_START_RE.test(line));
  const frontMatterLines = withoutReuseNotice(
    firstPageLines.slice(0, bodyStartIdx === -1 ? 12 : Math.min(bodyStartIdx, 15)),
  );

  let title = '';
  let titleLineIdx = -1;
  const authors: string[] = [];

  for (let i = 0; i < frontMatterLines.length; i++) {
    const line = frontMatterLines[i];
    if (!line) continue;
    const explicitTitle = line.match(/^(?:title|标题)\s*[:：]\s*(.+)$/i);
    if (explicitTitle && explicitTitle[1]) {
      title = explicitTitle[1].trim();
      titleLineIdx = i;
      break;
    }
  }

  if (!title) {
    for (let i = 0; i < frontMatterLines.length; i++) {
      const line = frontMatterLines[i];
      if (!line) continue;
      if (HEADER_NOISE_RE.test(line)) continue;
      if (/^(?:authors?|作者)\s*[:：]/i.test(line)) continue;
      if (/@|https?:\/\//i.test(line)) continue;
      const cleaned = line.replace(/^#{1,4}\s*/, '').trim();
      if (cleaned.length >= 4 && cleaned.length <= 220) {
        title = cleaned;
        titleLineIdx = i;
        break;
      }
    }
  }

  if (!title) {
    title = cleanFallbackTitle(fallbackTitle);
  }

  for (let i = 0; i < frontMatterLines.length; i++) {
    const line = frontMatterLines[i];
    if (!line) continue;
    if (/^(?:authors?|作者)\s*[:：]/i.test(line)) {
      authors.push(...parseAuthorLine(line));
      break;
    }
  }

  if (authors.length === 0 && titleLineIdx !== -1) {
    let markedByline = false;
    let afterAffiliation = false;
    for (let i = titleLineIdx + 1; i < frontMatterLines.length; i++) {
      const line = frontMatterLines[i];
      if (!line || HEADER_NOISE_RE.test(line)) continue;
      if (AFFILIATION_RE.test(line)) {
        if (authors.length > 0 && !markedByline) break;
        afterAffiliation = authors.length > 0;
        continue;
      }
      // Only cross affiliations when both bylines carry footnote marks.
      if (afterAffiliation && !AUTHOR_NOTE_END.test(line)) break;
      const parsed = parseAuthorLine(line);
      if (parsed.length > 0) {
        markedByline = AUTHOR_NOTE_END.test(line);
        afterAffiliation = false;
        for (const name of parsed) {
          if (!authors.includes(name)) authors.push(name);
        }
        if (authors.length >= 8) break;
      }
    }
  }

  const frontMatterText = frontMatterLines.join('\n');
  const frontYearMatch = frontMatterText.match(/\b(19\d{2}|20[0-3]\d)\b/);
  const arxivYear = yearFromArxivBase(arxivId);
  const textBeforeRefs =
    safeText.split(/^\s*(?:#{1,3}\s*)?(?:references|bibliography|参考文献)\s*$/im)[0] ?? safeText;
  const pubYearMatch = textBeforeRefs.match(
    /(?:published|copyright|©|neurips|nips|iclr|icml|cvpr|iccv|eccv|acl|emnlp|aaai|ieee|acm|nature|science|arxiv)\D{0,24}\b(19\d{2}|20[0-3]\d)\b/i,
  );
  const earlyYearMatch = safeText.slice(0, 400).match(/\b(19\d{2}|20[0-3]\d)\b/);

  const year = frontYearMatch?.[1]
    ? Number(frontYearMatch[1])
    : arxivYear !== null
      ? arxivYear
      : pubYearMatch?.[1]
        ? Number(pubYearMatch[1])
        : earlyYearMatch?.[1]
          ? Number(earlyYearMatch[1])
          : new Date().getFullYear();

  const bibtex = buildBibtexString(title, authors, year, arxivId);

  return {
    title,
    authors,
    year,
    arxivId,
    bibtex,
  };
}
