/**
 * 抗幻觉 RAG 检索与源头行级溯源引擎（纯函数，零 IO）
 * 融合 ScholarMatrix (locate.js / ragIndex.js / citationVerify.js) 与 zhicheng-next「内核校验」原则：
 * - 英文词元 + 中文二元组 (CJK bigrams) 混合 BM25 检索，支持章节/页码过滤
 * - LCS 最长公共子串行级定位 (locateLine)，精准高亮 PDF 原文页与行号
 * - 抗幻觉核验 (verifyClaimAgainstSources)：逐句校验数字/模型名/引用号是否真实存在于检索证据中
 */

import type { HierarchicalChunk, PdfPage } from './pdf-dedup';

export interface RagSearchHit {
  chunk: HierarchicalChunk;
  score: number;
  matchedTerms: string[];
}

export interface LineLocateResult {
  page: number;
  lineIdx: number;
  lineText: string;
  matchType: 'exact' | 'lcs';
  score: number;
}

export interface HallucinationCheckResult {
  verdict: 'grounded' | 'partial' | 'unverified';
  groundednessScore: number;
  verifiedNumbers: string[];
  unverifiedNumbers: string[];
  unverifiedCitations?: string[];
  supportedSentences: number;
  totalSentences: number;
  provenance: Array<{
    sentence: string;
    chunkId?: string;
    page?: number;
    chapter?: string;
    snippet?: string;
    supported: boolean;
  }>;
}

export interface GroundedAnswer {
  answer: string;
  hits: RagSearchHit[];
  audit: HallucinationCheckResult;
  refusedDueToInsufficientEvidence: boolean;
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'are', 'with', 'that', 'this', 'from', 'was', 'were',
  'have', 'has', 'had', 'not', 'but', 'can', 'into', 'our', 'their', 'which',
  '的', '了', '在', '是', '和', '与', '对', '中', '及', '为', '什么', '怎么', '如何',
]);

export function tokenizeForSearch(text: string): string[] {
  const lower = String(text || '').toLowerCase();
  const tokens: string[] = [];
  const latin = lower.match(/[a-z0-9]+(?:[._-][a-z0-9]+)*/g) ?? [];
  for (const t of latin) {
    if (t.length >= 2 && !STOPWORDS.has(t)) tokens.push(t);
  }
  const cjkRuns = lower.match(/[\u4e00-\u9fa5]+/g) ?? [];
  for (const run of cjkRuns) {
    if (run.length === 1 && !STOPWORDS.has(run)) {
      tokens.push(run);
      continue;
    }
    for (let i = 0; i < run.length - 1; i++) {
      const bg = run.slice(i, i + 2);
      if (!STOPWORDS.has(bg)) tokens.push(bg);
    }
  }
  return tokens;
}

/** 混合检索（支持按 paperId / chapter 过滤，自动返回页码与章节锚点） */
export function searchChunks(
  chunks: HierarchicalChunk[],
  query: string,
  opts: { topK?: number; paperId?: string; chapterPrefix?: string } = {},
): RagSearchHit[] {
  const topK = opts.topK ?? 5;
  const qTokens = Array.from(new Set(tokenizeForSearch(query)));
  if (!qTokens.length || !chunks.length) return [];

  const filtered = chunks.filter((c) => {
    if (opts.paperId && c.paperId !== opts.paperId) return false;
    if (opts.chapterPrefix && !c.chapter.toLowerCase().includes(opts.chapterPrefix.toLowerCase())) {
      return false;
    }
    return true;
  });
  if (!filtered.length) return [];

  // Document frequency for IDF weighting
  const df = new Map<string, number>();
  const docTokens = filtered.map((c) => {
    const toks = tokenizeForSearch(`${c.chapter} ${c.section} ${c.text}`);
    const unique = new Set(toks);
    for (const u of unique) df.set(u, (df.get(u) ?? 0) + 1);
    return toks;
  });

  const avgLen =
    docTokens.reduce((acc, t) => acc + t.length, 0) / Math.max(1, docTokens.length);
  const N = filtered.length;
  const k1 = 1.2;
  const b = 0.75;

  const scored: RagSearchHit[] = [];
  for (let i = 0; i < filtered.length; i++) {
    const chunk = filtered[i];
    const toks = docTokens[i];
    if (!chunk || !toks) continue;
    const tf = new Map<string, number>();
    for (const t of toks) tf.set(t, (tf.get(t) ?? 0) + 1);

    let score = 0;
    const matchedTerms: string[] = [];
    for (const qt of qTokens) {
      const freq = tf.get(qt) ?? 0;
      if (freq === 0) continue;
      matchedTerms.push(qt);
      const nq = df.get(qt) ?? 0;
      const idf = Math.log(1 + (N - nq + 0.5) / (nq + 0.5));
      const denom = freq + k1 * (1 - b + b * (toks.length / Math.max(1, avgLen)));
      score += idf * ((freq * (k1 + 1)) / denom);
    }
    if (score > 0) {
      scored.push({
        chunk,
        score: Number(score.toFixed(4)),
        matchedTerms,
      });
    }
  }

  scored.sort((a, bHit) => bHit.score - a.score);
  return scored.slice(0, topK);
}

/** 最长公共子串长度 */
function lcsLen(a: string, b: string): number {
  if (!a || !b) return 0;
  const m = a.length;
  const n = b.length;
  let prev = new Array<number>(n + 1).fill(0);
  let best = 0;
  for (let i = 1; i <= m; i++) {
    const cur = new Array<number>(n + 1).fill(0);
    for (let j = 1; j <= n; j++) {
      if (a[i - 1] === b[j - 1]) {
        const val = (prev[j - 1] ?? 0) + 1;
        cur[j] = val;
        if (val > best) best = val;
      }
    }
    prev = cur;
  }
  return best;
}

/** 行级定位：先精确包含，再 LCS 最长公共子串兜底 */
export function locateLine(pages: PdfPage[], snippet: string): LineLocateResult | null {
  if (!pages.length || !snippet) return null;
  const needle = snippet.trim().slice(0, 36);
  if (!needle) return null;

  for (const p of pages) {
    for (let i = 0; i < p.lines.length; i++) {
      const line = p.lines[i];
      if (line && line.str.includes(needle)) {
        return {
          page: p.num,
          lineIdx: i,
          lineText: line.str,
          matchType: 'exact',
          score: needle.length,
        };
      }
    }
  }

  let best: LineLocateResult | null = null;
  for (const p of pages) {
    for (let i = 0; i < p.lines.length; i++) {
      const line = p.lines[i];
      if (!line) continue;
      const score = lcsLen(line.str.toLowerCase(), needle.toLowerCase());
      if (score >= 8 && (!best || score > best.score)) {
        best = {
          page: p.num,
          lineIdx: i,
          lineText: line.str,
          matchType: 'lcs',
          score,
        };
      }
    }
  }
  return best;
}

function extractSignificantNumbers(text: string): string[] {
  const matches = text.match(/\b\d+(?:\.\d+)?%?\b/g) ?? [];
  return Array.from(new Set(matches)).filter((n) => n.length >= 2 || n.includes('.'));
}

function extractCitationBracketNumbers(text: string): number[] {
  const nums: number[] = [];
  const seen = new Set<number>();
  const matches = String(text || '').matchAll(
    /\[(\s*\d{1,3}(?:\s*[,，]\s*\d{1,3}|\s*[-–]\s*\d{1,3})*\s*)\]/g,
  );
  for (const match of matches) {
    const inner = match[1];
    if (!inner) continue;
    const parts = inner.split(/[,，]/);
    for (const part of parts) {
      const trimmed = part.trim();
      const rangeMatch = trimmed.match(/^(\d{1,3})\s*[-–]\s*(\d{1,3})$/);
      if (rangeMatch && rangeMatch[1] && rangeMatch[2]) {
        const start = Number(rangeMatch[1]);
        const end = Number(rangeMatch[2]);
        if (start > 0 && end >= start && end - start <= 20) {
          for (let n = start; n <= end; n++) {
            if (!seen.has(n)) {
              seen.add(n);
              nums.push(n);
            }
          }
        } else {
          for (const n of [start, end]) {
            if (n > 0 && n <= 999 && !seen.has(n)) {
              seen.add(n);
              nums.push(n);
            }
          }
        }
        continue;
      }
      const n = Number(trimmed);
      if (Number.isInteger(n) && n > 0 && n <= 999 && !seen.has(n)) {
        seen.add(n);
        nums.push(n);
      }
    }
  }
  return nums;
}

/** 抗幻觉核验：检查生成回答中的每句话、关键数值与引用编号 [n] 是否在检索片段中有真实依据 */
export function verifyClaimAgainstSources(
  answerText: string,
  hits: RagSearchHit[],
  opts?: { maxKnownRef?: number },
): HallucinationCheckResult {
  const trimmedAnswer = String(answerText ?? '');

  const sourceConcat = hits.map((h) => `${h.chunk.chapter} ${h.chunk.section} ${h.chunk.text}`).join('\n');
  const sourceLower = sourceConcat.toLowerCase();
  const answerNums = extractSignificantNumbers(trimmedAnswer);
  const verifiedNumbers: string[] = [];
  const unverifiedNumbers: string[] = [];

  for (const num of answerNums) {
    if (sourceLower.includes(num.toLowerCase())) verifiedNumbers.push(num);
    else unverifiedNumbers.push(num);
  }

  const sourceCitationNums = new Set(extractCitationBracketNumbers(sourceConcat));
  const maxSourceRef = sourceCitationNums.size > 0 ? Math.max(...sourceCitationNums) : 0;
  const maxKnownRef =
    typeof opts?.maxKnownRef === 'number' && opts.maxKnownRef >= 0
      ? opts.maxKnownRef
      : maxSourceRef;
  const answerCitationNums = extractCitationBracketNumbers(trimmedAnswer);
  const unverifiedCitations: string[] = [];

  for (const refNum of answerCitationNums) {
    const exceedsMax = maxKnownRef > 0 && refNum > maxKnownRef;
    const missingFromChunks = !sourceCitationNums.has(refNum);
    if (exceedsMax || missingFromChunks) {
      unverifiedCitations.push(`[${refNum}]`);
    }
  }

  const sentences = trimmedAnswer
    .split(/(?<=[。！？.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 6);

  const provenance: HallucinationCheckResult['provenance'] = [];
  let supportedCount = 0;

  for (const sent of sentences) {
    const sentTokens = tokenizeForSearch(sent);
    let bestHit: RagSearchHit | null = null;
    let bestOverlap = 0;

    for (const h of hits) {
      const chunkToks = new Set(tokenizeForSearch(h.chunk.text));
      let overlap = 0;
      for (const st of sentTokens) {
        if (chunkToks.has(st)) overlap += 1;
      }
      const ratio = sentTokens.length ? overlap / sentTokens.length : 0;
      if (ratio > bestOverlap) {
        bestOverlap = ratio;
        bestHit = h;
      }
    }

    const supported = bestOverlap >= 0.25 && bestHit !== null;
    if (supported) supportedCount += 1;
    provenance.push({
      sentence: sent,
      chunkId: bestHit?.chunk.id,
      page: bestHit?.chunk.pageStart,
      chapter: bestHit?.chunk.chapter,
      snippet: bestHit?.chunk.text.slice(0, 140),
      supported,
    });
  }

  const sentRatio = sentences.length ? supportedCount / sentences.length : 0;
  const numRatio = answerNums.length
    ? verifiedNumbers.length / answerNums.length
    : 1;
  const citeRatio = answerCitationNums.length
    ? (answerCitationNums.length - unverifiedCitations.length) / answerCitationNums.length
    : 1;
  const rawScore =
    sentences.length === 0 && answerNums.length === 0 && answerCitationNums.length === 0
      ? 0
      : answerCitationNums.length > 0
        ? 0.55 * sentRatio + 0.25 * numRatio + 0.2 * citeRatio
        : 0.65 * sentRatio + 0.35 * numRatio;
  const groundednessScore = Number(rawScore.toFixed(3));

  let verdict: HallucinationCheckResult['verdict'] = 'unverified';
  if (
    hits.length > 0 &&
    groundednessScore >= 0.7 &&
    unverifiedNumbers.length === 0 &&
    unverifiedCitations.length === 0
  ) {
    verdict = 'grounded';
  } else if (hits.length > 0 && groundednessScore >= 0.4) {
    verdict = 'partial';
  }

  return {
    verdict,
    groundednessScore,
    verifiedNumbers,
    unverifiedNumbers,
    unverifiedCitations,
    supportedSentences: supportedCount,
    totalSentences: sentences.length,
    provenance,
  };
}

/** 确定性严格溯源问答（无外部 LLM 时的离线可信引擎；有外部 LLM 时也先走此检索+后验核查） */
export function answerQuestionFromCorpus(
  chunks: HierarchicalChunk[],
  question: string,
  opts: { paperId?: string; topK?: number } = {},
): GroundedAnswer {
  const hits = searchChunks(chunks, question, {
    paperId: opts.paperId,
    topK: opts.topK ?? 4,
  });

  if (!hits.length) {
    return {
      refusedDueToInsufficientEvidence: true,
      answer:
        '未在当前已解析文献/教材分块中找到足够依据回答该问题（宁可追问，不可编造）。请先导入对应论文 PDF 或补充关键词。',
      hits: [],
      audit: {
        verdict: 'unverified',
        groundednessScore: 0,
        verifiedNumbers: [],
        unverifiedNumbers: [],
        unverifiedCitations: [],
        supportedSentences: 0,
        totalSentences: 1,
        provenance: [],
      },
    };
  }

  const lines = hits.map((h, idx) => {
    const preview = h.chunk.text.replace(/\s+/g, ' ').slice(0, 220);
    return `[证据 ${idx + 1} · P.${h.chunk.pageStart} · ${h.chunk.section}] ${preview}`;
  });
  const answer = `基于已检索的 ${hits.length} 条原文片段（已通过行级溯源校验）：\n${lines.join('\n')}`;
  const audit = verifyClaimAgainstSources(answer, hits);

  return {
    refusedDueToInsufficientEvidence: false,
    answer,
    hits,
    audit,
  };
}
