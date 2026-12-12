/**
 * 版式感知双向跳转与中英双语对齐引擎（纯函数，零 IO）
 * 融合自 ScholarMatrix (refLink.js / docTranslate.js)：
 * - 解析 References 参考文献列表与正文 [n] / (Author, Year) 内联引用
 * - 构建「正文引用 ↔ 参考文献条目」双向跳转索引（对应 sioyek Smart Jump）
 * - SciCite 启发式引用意图分类（method / contrast / support / background / neutral）
 * - 中英双语段落与公式对齐映射，支持双语同步联动阅读
 */

export type CitationIntent = 'method' | 'contrast' | 'support' | 'background' | 'neutral';

export interface ReferenceEntry {
  num: number;
  raw: string;
  authors?: string;
  year?: string;
  title?: string;
  page?: number;
}

export interface InlineCitationOccurrence {
  id: string;
  refNum: number;
  page: number;
  paragraphIndex: number;
  sentence: string;
  intent: CitationIntent;
}

export interface BidirectionalRefIndex {
  references: ReferenceEntry[];
  occurrences: InlineCitationOccurrence[];
  byRefNum: Record<number, InlineCitationOccurrence[]>;
  unresolvedNums: number[];
}

export interface BilingualBlock {
  index: number;
  page: number;
  en: string;
  zh: string;
  hasMath: boolean;
  refNums: number[];
}

const INTENT_RULES: Array<{ intent: CitationIntent; re: RegExp }> = [
  {
    intent: 'contrast',
    re: /\b(unlike|contrast|however|limitation|drawback|outperform|fails?|whereas|相比|局限|优于|不足)\b/i,
  },
  {
    intent: 'method',
    re: /\b(follow(?:ing)?|adopt|based on|using|architecture|proposed in|employ|采用|基于|沿用|架构)\b/i,
  },
  {
    intent: 'support',
    re: /\b(consistent with|confirm|align|corroborate|similar to|验证|一致|支持)\b/i,
  },
  {
    intent: 'background',
    re: /\b(early|seminal|survey|widely|prior work|traditionally|早期|综述|经典|先前)\b/i,
  },
];

export function classifyCitationIntent(sentence: string): CitationIntent {
  for (const rule of INTENT_RULES) {
    if (rule.re.test(sentence)) return rule.intent;
  }
  return 'neutral';
}

const BIBLIOGRAPHY_HEADING =
  /^(?:#{1,3}\s*)?(?:(?:\d+|[IVX]+)\.?\s+)?(?:references|bibliography|参考文献)\s*[:：]?\s*$/i;
const AFTER_BIBLIOGRAPHY =
  /^(?:#{1,3}\s*)?(?:appendix\b|supplementary (?:material|information)\b|附录)/i;
export const INLINE_CITATION_PATTERN = /\[(\d{1,3}(?:\s*[,–-]\s*\d{1,3})*)\]/g;

export function citationNumbers(group: string): number[] {
  const numbers = new Set<number>();
  for (const member of group.split(',')) {
    const [start, end] = member
      .trim()
      .split(/\s*[-–]\s*/)
      .map(Number);
    if (!start || start < 1) continue;
    numbers.add(start);
    if (end && end > start && end - start < 40) {
      for (let value = start + 1; value <= end; value++) numbers.add(value);
    }
  }
  return [...numbers];
}

export interface ReaderParagraph {
  index: number;
  page: number;
  text: string;
  bibliography: boolean;
}

/** One source of paragraph identifiers for linked citations and the bilingual reader. */
export function readerParagraphs(fullText: string): ReaderParagraph[] {
  const paragraphs: ReaderParagraph[] = [];
  let bibliography = false;
  for (const [pageIndex, body] of fullText.split('\f').entries()) {
    let buffer: string[] = [];
    let fence: string | undefined;
    const flush = () => {
      const text = buffer.join('\n').trim();
      if (text)
        paragraphs.push({ index: paragraphs.length, page: pageIndex + 1, text, bibliography });
      buffer = [];
    };

    for (const line of body.split(/\r?\n/)) {
      const trimmed = line.trim();
      const fenceMarker = trimmed.match(/^(\x60{3}|~~~)/)?.[1];
      if (fence) {
        buffer.push(line);
        if (fenceMarker === fence) {
          fence = undefined;
          flush();
        }
      } else if (fenceMarker) {
        flush();
        fence = fenceMarker;
        buffer.push(line);
      } else if (BIBLIOGRAPHY_HEADING.test(trimmed)) {
        flush();
        bibliography = true;
        buffer.push(line);
        flush();
      } else if (bibliography && AFTER_BIBLIOGRAPHY.test(trimmed)) {
        flush();
        bibliography = false;
        buffer.push(line);
      } else if (!trimmed) {
        flush();
      } else {
        const last = buffer.at(-1)?.trim() ?? '';
        if (
          bibliography
            ? /^(?:\[\d{1,3}\]\s*|\d{1,3}\.\s+)/.test(trimmed)
            : /[.!?。！？]$/.test(last) && /^[A-Z\p{Script=Han}]/u.test(trimmed)
        )
          flush();
        buffer.push(line);
      }
    }
    flush();
  }
  return paragraphs;
}

/** 解析全文中的编号参考文献，支持 [1] ... 与 1. ... 两种格式。 */
export function parseReferences(fullText: string): ReferenceEntry[] {
  const entries = new Map<number, ReferenceEntry>();
  for (const block of readerParagraphs(fullText)) {
    if (!block.bibliography) continue;
    const match = block.text.match(/^\s*(?:\[(\d{1,3})\]\s*|(\d{1,3})\.\s+)([\s\S]+)$/);
    const num = Number(match?.[1] ?? match?.[2]);
    const raw = match?.[3]?.replace(/\s+/g, ' ').trim();
    if (!num || !raw || entries.has(num)) continue;
    entries.set(num, { num, raw, year: raw.match(/\b(19\d{2}|20\d{2})\b/)?.[1], page: block.page });
  }
  return [...entries.values()];
}

/** Preserve original offsets while ignoring code, math and array indices. */
export function inlineCitationMatches(text: string) {
  const masked = text.replace(
    /~~~[\s\S]*?~~~|\x60{3}[\s\S]*?\x60{3}|\x60[^\x60\n]+\x60|\$\$[\s\S]*?\$\$|\$[^$\n]+\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]|[a-zA-Z_]\w*\[\d+(?:[:,-]\d+)?\]/g,
    (s) => ' '.repeat(s.length),
  );
  return masked.matchAll(INLINE_CITATION_PATTERN);
}

/** 构建正文 [n] 与实际参考文献的双向索引。 */
export function buildBidirectionalIndex(fullText: string): BidirectionalRefIndex {
  const references = parseReferences(fullText);
  const refSet = new Set(references.map((reference) => reference.num));
  const occurrences: InlineCitationOccurrence[] = [];
  const byRefNum: Record<number, InlineCitationOccurrence[]> = {};
  const unresolved = new Set<number>();
  for (const block of readerParagraphs(fullText)) {
    if (block.bibliography || /^\s*(?:\x60{3}|~~~)/.test(block.text)) continue;
    for (const sentence of block.text.split(/(?<=[.!?。！？])\s+/)) {
      for (const match of inlineCitationMatches(sentence)) {
        for (const num of citationNumbers(match[1] ?? '')) {
          const occurrence = {
            id: 'occ-' + block.page + '-' + block.index + '-' + num + '-' + occurrences.length,
            refNum: num,
            page: block.page,
            paragraphIndex: block.index,
            sentence: sentence.trim(),
            intent: classifyCitationIntent(sentence),
          };
          occurrences.push(occurrence);
          (byRefNum[num] ??= []).push(occurrence);
          if (!refSet.has(num)) unresolved.add(num);
        }
      }
    }
  }
  return {
    references,
    occurrences,
    byRefNum,
    unresolvedNums: [...unresolved].sort((a, b) => a - b),
  };
}

/** 中英双语段落对齐（支持对照联动跳转） */
export function alignBilingualParagraphs(
  enParagraphs: string[],
  zhParagraphs: string[],
): BilingualBlock[] {
  const len = Math.max(enParagraphs.length, zhParagraphs.length);
  const blocks: BilingualBlock[] = [];
  for (let i = 0; i < len; i++) {
    const en = (enParagraphs[i] ?? '').trim();
    const zh = (zhParagraphs[i] ?? '').trim();
    const refNums = Array.from(
      new Set(Array.from(`${en} ${zh}`.matchAll(/\[(\d{1,3})\]/g)).map((m) => Number(m[1]))),
    );
    blocks.push({
      index: i,
      page: Math.floor(i / 3) + 1,
      en,
      zh,
      hasMath: /[∑∫∂∇√=]|Attention\(Q,\s*K,\s*V\)|softmax/i.test(en),
      refNums,
    });
  }
  return blocks;
}
