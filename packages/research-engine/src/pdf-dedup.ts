/**
 * PDF 排版解析、扫描件 OCR 选页、语义去重与长教材分层分块引擎（纯函数，零 IO）
 * 融合自 ScholarMatrix (pdf.js / ocr.js / refLink.js) 并针对传智杯 id=10040 增强：
 * - 双栏阅读顺序重排 (orderLines)
 * - 数学公式行启发式识别 (detectMath)
 * - 扫描件 OCR 选页规划 (planOcrPages)
 * - 同源论文跨版本语义去重与差异对比 (comparePaperVersions: e.g. 1706.03762v1 vs v7)
 * - 超长教材（500+ 页）章节→页→段落分层分块 (hierarchicalChunk)
 */

export interface PdfTextLine {
  str: string;
  x: number;
  y: number;
  w?: number;
  h?: number;
  isMath?: boolean;
}

export interface PdfPage {
  num: number;
  text: string;
  lines: PdfTextLine[];
}

export interface OcrPagePlan {
  page: number;
  reason: string;
}

export interface PaperInput {
  id: string;
  title: string;
  arxivId?: string;
  text: string;
  pages?: PdfPage[];
}

export interface VersionDiffHunk {
  kind: 'same' | 'added' | 'removed' | 'modified';
  section: string;
  v1Text?: string;
  v2Text?: string;
}

export interface PaperDedupResult {
  isSameWork: boolean;
  reason: 'arxiv_base_match' | 'title_similarity' | 'text_similarity' | 'distinct';
  baseArxivId?: string;
  titleSimilarity: number;
  textSimilarity: number;
  recommendedKeepId: string;
  hunks: VersionDiffHunk[];
  summary: {
    addedParagraphs: number;
    removedParagraphs: number;
    modifiedParagraphs: number;
    unchangedParagraphs: number;
  };
}

export interface HierarchicalChunk {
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

/** 双栏阅读顺序重排：利用 x 中心直方图寻找栏间空隙，左栏自上而下接右栏自上而下 */
export function orderLines(lines: PdfTextLine[]): PdfTextLine[] {
  if (lines.length < 6) {
    return lines.slice().sort((a, b) => b.y - a.y || a.x - b.x);
  }
  const centers = lines.map((l) => l.x + (l.w ?? 0) / 2);
  const minC = Math.min(...centers);
  const maxC = Math.max(...centers);
  const span = maxC - minC;
  if (span < 80) {
    return lines.slice().sort((a, b) => b.y - a.y || a.x - b.x);
  }
  const B = 40;
  const bw = span / B;
  const hist = new Array<number>(B).fill(0);
  for (const c of centers) {
    const b = Math.min(B - 1, Math.floor((c - minC) / bw));
    hist[b] = (hist[b] ?? 0) + 1;
  }
  const minBin = Math.min(...hist);
  const gapIdx = hist.indexOf(minBin);
  if ((hist[gapIdx] ?? 0) > lines.length * 0.04) {
    return lines.slice().sort((a, b) => b.y - a.y || a.x - b.x);
  }
  const splitX = minC + (gapIdx + 0.5) * bw;
  const left = lines
    .filter((l) => l.x + (l.w ?? 0) / 2 < splitX)
    .sort((a, b) => b.y - a.y);
  const right = lines
    .filter((l) => l.x + (l.w ?? 0) / 2 >= splitX)
    .sort((a, b) => b.y - a.y);
  return [...left, ...right];
}

/** 启发式数学公式行检测 */
export function detectMath(str: string): boolean {
  if (!str || str.length < 6) return false;
  const mathSym = (str.match(/[∫∑∏√∂∞≈≠≤≥±×÷∈∉⊆∪∩∀∃→⇒⇔∼≡∇∆ℏ]/g) ?? []).length;
  if (mathSym >= 2) return true;
  const letters = (str.match(/[A-Za-zα-ωΑ-Ω]/g) ?? []).length;
  const symbols = (
    str.match(/[∫∑∏√∂∞≈≠≤≥±×÷∈∉⊆∪∩∀∃→⇒⇔∼≡∇∆ℏ()[\]{}=+\-*/^_]/g) ?? []
  ).length;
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

function trigrams(s: string): Set<string> {
  const compact = normalizeForCompare(s).replace(/ /g, '');
  const set = new Set<string>();
  if (compact.length < 3) {
    if (compact) set.add(compact);
    return set;
  }
  for (let i = 0; i <= compact.length - 3; i++) {
    set.add(compact.slice(i, i + 3));
  }
  return set;
}

export function trigramJaccard(a: string, b: string): number {
  const ta = trigrams(a);
  const tb = trigrams(b);
  if (!ta.size || !tb.size) return 0;
  let inter = 0;
  for (const t of ta) {
    if (tb.has(t)) inter += 1;
  }
  return inter / (ta.size + tb.size - inter);
}

interface TaggedParagraph {
  section: string;
  text: string;
  norm: string;
}

function splitTaggedParagraphs(text: string): TaggedParagraph[] {
  const blocks = text
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);
  let currentSection = 'Front Matter';
  const out: TaggedParagraph[] = [];
  for (const block of blocks) {
    const firstLine = (block.split('\n')[0] ?? '').trim();
    if (/^(?:\d+(?:\.\d+)*\s+[A-Z\u4e00-\u9fa5]|#{1,4}\s+|Abstract|Introduction|Conclusion|References)/i.test(firstLine) && firstLine.length < 100) {
      currentSection = firstLine.replace(/^#+\s*/, '');
    }
    out.push({
      section: currentSection,
      text: block,
      norm: normalizeForCompare(block),
    });
  }
  return out;
}

/** 语义级版本去重与段落差异比对（覆盖 1706.03762v1 vs v7 等场景） */
export function comparePaperVersions(paperA: PaperInput, paperB: PaperInput): PaperDedupResult {
  const arxivA = parseArxivId(paperA.arxivId ?? paperA.id ?? paperA.title);
  const arxivB = parseArxivId(paperB.arxivId ?? paperB.id ?? paperB.title);
  const titleSimilarity = Number(trigramJaccard(paperA.title, paperB.title).toFixed(4));
  const textSimilarity = Number(trigramJaccard(paperA.text, paperB.text).toFixed(4));

  const sameArxivBase = Boolean(arxivA && arxivB && arxivA.base === arxivB.base);
  let reason: PaperDedupResult['reason'] = 'distinct';
  if (sameArxivBase) reason = 'arxiv_base_match';
  else if (titleSimilarity >= 0.72) reason = 'title_similarity';
  else if (textSimilarity >= 0.55) reason = 'text_similarity';

  const isSameWork = reason !== 'distinct';

  let recommendedKeepId = paperB.id;
  if (arxivA && arxivB && arxivA.base === arxivB.base) {
    recommendedKeepId = (arxivA.version ?? 0) >= (arxivB.version ?? 0) ? paperA.id : paperB.id;
  } else if (paperA.text.length > paperB.text.length * 1.1) {
    recommendedKeepId = paperA.id;
  }

  const parasA = splitTaggedParagraphs(paperA.text);
  const parasB = splitTaggedParagraphs(paperB.text);
  const matchedB = new Set<number>();
  const hunks: VersionDiffHunk[] = [];

  for (const pa of parasA) {
    let bestIdx = -1;
    let bestSim = 0;
    for (let j = 0; j < parasB.length; j++) {
      if (matchedB.has(j)) continue;
      const pb = parasB[j];
      if (!pb) continue;
      if (pa.norm === pb.norm) {
        bestIdx = j;
        bestSim = 1;
        break;
      }
      const sim = trigramJaccard(pa.text, pb.text);
      if (sim > bestSim) {
        bestSim = sim;
        bestIdx = j;
      }
    }
    const matchedPara = bestIdx !== -1 ? parasB[bestIdx] : undefined;
    if (matchedPara && bestSim >= 0.92) {
      matchedB.add(bestIdx);
      hunks.push({ kind: 'same', section: matchedPara.section, v1Text: pa.text, v2Text: matchedPara.text });
    } else if (matchedPara && bestSim >= 0.35) {
      matchedB.add(bestIdx);
      hunks.push({
        kind: 'modified',
        section: matchedPara.section,
        v1Text: pa.text,
        v2Text: matchedPara.text,
      });
    } else {
      hunks.push({ kind: 'removed', section: pa.section, v1Text: pa.text });
    }
  }

  for (let j = 0; j < parasB.length; j++) {
    const pb = parasB[j];
    if (!matchedB.has(j) && pb) {
      hunks.push({ kind: 'added', section: pb.section, v2Text: pb.text });
    }
  }

  return {
    isSameWork,
    reason,
    baseArxivId: sameArxivBase ? arxivA?.base : undefined,
    titleSimilarity,
    textSimilarity,
    recommendedKeepId,
    hunks,
    summary: {
      addedParagraphs: hunks.filter((h) => h.kind === 'added').length,
      removedParagraphs: hunks.filter((h) => h.kind === 'removed').length,
      modifiedParagraphs: hunks.filter((h) => h.kind === 'modified').length,
      unchangedParagraphs: hunks.filter((h) => h.kind === 'same').length,
    },
  };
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

    const lines = pageText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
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
      if (/^(?:Chapter\s+\d+|第[一二三四五六七八九十\d]+章)\b/i.test(line)) {
        flush();
        currentChapter = line;
        currentSection = line;
        continue;
      }
      if (/^(?:\d+\.\d+(?:\.\d+)?\s+\S+|#{1,3}\s+\S+)/.test(line) && line.length < 100) {
        flush();
        currentSection = line.replace(/^#+\s*/, '');
        continue;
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
      if (line.length > 96) continue;
      let level: 1 | 2 | 3 | null = null;
      const cleanTitle = line.replace(/^#{1,4}\s*/, '');

      if (/^(?:Chapter\s+\d+|第[一二三四五六七八九十\d]+章|Abstract|References|Bibliography|Appendix|参考文献)\b/i.test(cleanTitle)) {
        level = 1;
      } else if (/^\d+\s+[A-Z\u4e00-\u9fa5]/.test(cleanTitle)) {
        level = 1;
      } else if (/^\d+\.\d+\s+\S/.test(cleanTitle)) {
        level = 2;
      } else if (/^\d+\.\d+\.\d+\s+\S/.test(cleanTitle)) {
        level = 3;
      }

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

/** 上传新论文时自动扫描库内全部文献，检测语义重复/版本演进（如 v1 vs v7） */
export function findDuplicateInLibrary(
  candidate: PaperInput,
  existingPapers: PaperInput[],
): DuplicateMatch | null {
  let best: DuplicateMatch | null = null;
  for (const existing of existingPapers) {
    if (existing.id === candidate.id) continue;
    const diff = comparePaperVersions(existing, candidate);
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
