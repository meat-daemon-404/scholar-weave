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
  { intent: 'contrast', re: /\b(unlike|contrast|however|limitation|drawback|outperform|fails?|whereas|相比|局限|优于|不足)\b/i },
  { intent: 'method', re: /\b(follow(?:ing)?|adopt|based on|using|architecture|proposed in|employ|采用|基于|沿用|架构)\b/i },
  { intent: 'support', re: /\b(consistent with|confirm|align|corroborate|similar to|验证|一致|支持)\b/i },
  { intent: 'background', re: /\b(early|seminal|survey|widely|prior work|traditionally|早期|综述|经典|先前)\b/i },
];

export function classifyCitationIntent(sentence: string): CitationIntent {
  for (const rule of INTENT_RULES) {
    if (rule.re.test(sentence)) return rule.intent;
  }
  return 'neutral';
}

/** 解析全文中的 References 区域条目，支持 [1] ... 与 1. ... 两种格式 */
export function parseReferences(fullText: string): ReferenceEntry[] {
  const pages = String(fullText || '').split('\f');
  const entries: ReferenceEntry[] = [];
  let inRefs = false;

  for (let p = 0; p < pages.length; p++) {
    const pageNum = p + 1;
    const pageBody = pages[p] ?? '';
    const lines = pageBody.split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      if (/^(?:#{1,3}\s*)?(references|bibliography|参考文献)\s*$/i.test(line)) {
        inRefs = true;
        continue;
      }
      if (!inRefs) continue;

      const m = line.match(/^\[(\d{1,3})\]\s+(.+)$/) ?? line.match(/^(\d{1,3})\.\s+(.+)$/);
      if (m && m[1] && m[2]) {
        const num = Number(m[1]);
        const body = m[2].trim();
        const yearMatch = body.match(/\b(19\d{2}|20\d{2})\b/);
        entries.push({
          num,
          raw: body,
          year: yearMatch?.[1],
          page: pageNum,
        });
      } else if (entries.length > 0 && !/^(?:Appendix|附录|\d+\.\d+)/i.test(line)) {
        const last = entries[entries.length - 1];
        if (last) last.raw += ` ${line}`;
      }
    }
  }
  return entries;
}

/** 构建 [n] <-> References 双向索引 */
export function buildBidirectionalIndex(fullText: string): BidirectionalRefIndex {
  const references = parseReferences(fullText);
  const refSet = new Set(references.map((r) => r.num));
  const pages = String(fullText || '').split('\f');
  const occurrences: InlineCitationOccurrence[] = [];
  const byRefNum: Record<number, InlineCitationOccurrence[]> = {};
  const unresolvedSet = new Set<number>();

  let paraIdx = 0;
  for (let p = 0; p < pages.length; p++) {
    const pageNum = p + 1;
    const pageBody = pages[p] ?? '';
    // Skip lines after References heading on the same/later pages for inline citation extraction
    const textBeforeRefs = pageBody.split(/^\s*(?:#{1,3}\s*)?(?:references|bibliography|参考文献)\s*$/im)[0] ?? '';
    const paragraphs = textBeforeRefs.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean);

    for (const para of paragraphs) {
      const sentences = para.split(/(?<=[.!?。！？])\s+/);
      for (const sent of sentences) {
        const matches = Array.from(sent.matchAll(/\[(\d{1,3}(?:\s*,\s*\d{1,3})*)\]/g));
        for (const match of matches) {
          const group = match[1];
          if (!group) continue;
          const nums = group
            .split(',')
            .map((n) => Number(n.trim()))
            .filter((n) => Number.isFinite(n) && n > 0);
          for (const num of nums) {
            const occ: InlineCitationOccurrence = {
              id: `occ-${pageNum}-${paraIdx}-${num}-${occurrences.length}`,
              refNum: num,
              page: pageNum,
              paragraphIndex: paraIdx,
              sentence: sent.trim(),
              intent: classifyCitationIntent(sent),
            };
            occurrences.push(occ);
            if (!byRefNum[num]) byRefNum[num] = [];
            byRefNum[num].push(occ);
            if (!refSet.has(num)) unresolvedSet.add(num);
          }
        }
      }
      paraIdx += 1;
    }
  }

  return {
    references,
    occurrences,
    byRefNum,
    unresolvedNums: Array.from(unresolvedSet).sort((a, b) => a - b),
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
      new Set(
        Array.from(`${en} ${zh}`.matchAll(/\[(\d{1,3})\]/g)).map((m) => Number(m[1])),
      ),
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
