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

export type AcademicCitationStyle = 'bibtex' | 'apa' | 'ieee';

export interface PaperMetadata {
  title: string;
  authors: string[];
  year: number;
  arxivId?: string;
  bibtex: string;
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
  return value
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}');
}

function cleanFallbackTitle(fallbackTitle?: string): string {
  const cleaned = String(fallbackTitle ?? '')
    .trim()
    .replace(/\.pdf$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || 'Untitled Paper';
}

function parseAuthorLine(line: string): string[] {
  const hasExplicitLabel = /^(?:authors?|作者)\s*[:：]/i.test(line);
  const withoutLabel = line.replace(/^(?:authors?|作者)\s*[:：]\s*/i, '').trim();
  if (!hasExplicitLabel && /(?:[a-z]{2,}\.|[!?。！？])$/.test(withoutLabel)) {
    return [];
  }
  const stripped = withoutLabel
    .replace(/[*†‡§∗]+/g, '')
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
          /^[A-ZÀ-ÖØ-Þ]/.test(w) ||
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
  const trimmed = String(rawName || '').replace(/\s+/g, ' ').trim();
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
  const frontMatterLines = (
    bodyStartIdx === -1 ? firstPageLines.slice(0, 12) : firstPageLines.slice(0, bodyStartIdx)
  ).slice(0, 15);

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
    for (let i = titleLineIdx + 1; i < frontMatterLines.length; i++) {
      const line = frontMatterLines[i];
      if (!line || HEADER_NOISE_RE.test(line)) continue;
      if (AFFILIATION_RE.test(line)) {
        if (authors.length > 0) break;
        continue;
      }
      const parsed = parseAuthorLine(line);
      if (parsed.length > 0) {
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
