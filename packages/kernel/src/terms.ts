import type { TermOrdinal } from './model';

export interface ParseTermContext {
  currentTerm: TermOrdinal;
  durationTerms: number;
}

export type TermRelation = 'past' | 'current' | 'future';

export type TermParseResult =
  | {
      kind: 'exact';
      term: TermOrdinal;
      matchedText: string;
      relation: TermRelation;
      outOfRange: boolean;
    }
  | {
      kind: 'ambiguous_year';
      year: number;
      matchedText: string;
      candidateTerms: [TermOrdinal, TermOrdinal];
      outOfRange: boolean;
    }
  | {
      kind: 'none';
    };

const CN_DIGITS: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

function parseChineseOrArabicInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) {
    return Number.parseInt(trimmed, 10);
  }
  if (trimmed === '十') return 10;
  if (trimmed.length === 1) {
    return CN_DIGITS[trimmed] ?? null;
  }
  if (trimmed.startsWith('十') && trimmed.length === 2) {
    const ones = CN_DIGITS[trimmed[1]!];
    return ones !== undefined ? 10 + ones : null;
  }
  if (trimmed.endsWith('十') && trimmed.length === 2) {
    const tens = CN_DIGITS[trimmed[0]!];
    return tens !== undefined ? tens * 10 : null;
  }
  if (trimmed.length === 3 && trimmed[1] === '十') {
    const tens = CN_DIGITS[trimmed[0]!];
    const ones = CN_DIGITS[trimmed[2]!];
    return tens !== undefined && ones !== undefined ? tens * 10 + ones : null;
  }
  return null;
}

function buildExactResult(
  term: TermOrdinal,
  matchedText: string,
  ctx: ParseTermContext,
): TermParseResult {
  const relation: TermRelation =
    term < ctx.currentTerm ? 'past' : term === ctx.currentTerm ? 'current' : 'future';
  const outOfRange = term < 1 || term > ctx.durationTerms;
  return {
    kind: 'exact',
    term,
    matchedText,
    relation,
    outOfRange,
  };
}

export function parseTerm(text: string, ctx: ParseTermContext): TermParseResult {
  const normalized = text.trim();
  if (!normalized) {
    return { kind: 'none' };
  }

  // 1. Explicit year + half ("大二下", "大二上学期", "大2第一学期", "大三第二学期")
  // Must run BEFORE relative "上学期/下学期" and bare "第N学期" so "大五上学期" / "大3第二学期" match completely.
  const exactYearHalfMatch = normalized.match(
    /大([一二三四五1-5])(?:第([一二12])学期|([上下])(?:学期)?)/,
  );
  if (exactYearHalfMatch) {
    const year = parseChineseOrArabicInt(exactYearHalfMatch[1]!);
    const halfRaw = exactYearHalfMatch[2] ?? exactYearHalfMatch[3];
    if (year !== null && halfRaw) {
      const halfOffset = halfRaw === '上' || halfRaw === '一' || halfRaw === '1' ? 1 : 2;
      const term = (year - 1) * 2 + halfOffset;
      return buildExactResult(term, exactYearHalfMatch[0], ctx);
    }
  }

  // 2. Relative expressions (check 下下 before 下)
  const nextNextMatch = normalized.match(/下下(?:个)?学期/);
  if (nextNextMatch) {
    return buildExactResult(ctx.currentTerm + 2, nextNextMatch[0], ctx);
  }

  const nextMatch = normalized.match(/下(?:一个?|个)?学期/);
  if (nextMatch) {
    return buildExactResult(ctx.currentTerm + 1, nextMatch[0], ctx);
  }

  const prevMatch = normalized.match(/上(?:一个?|个)?学期/);
  if (prevMatch) {
    return buildExactResult(ctx.currentTerm - 1, prevMatch[0], ctx);
  }

  const currMatch = normalized.match(/(?:这|本)(?:一?个?)?学期/);
  if (currMatch) {
    return buildExactResult(ctx.currentTerm, currMatch[0], ctx);
  }

  // 3. Explicit "第N学期" (Arabic or Chinese numerals)
  const ordinalMatch = normalized.match(/第([零〇一二两三四五六七八九十\d]+)学期/);
  if (ordinalMatch) {
    const n = parseChineseOrArabicInt(ordinalMatch[1]!);
    if (n !== null) {
      return buildExactResult(n, ordinalMatch[0], ctx);
    }
  }

  // 4. Bare academic year ("大二") -> ambiguous_year
  const bareYearMatch = normalized.match(/大([一二三四五1-5])/);
  if (bareYearMatch) {
    const year = parseChineseOrArabicInt(bareYearMatch[1]!);
    if (year !== null) {
      const autumn = (year - 1) * 2 + 1;
      const spring = (year - 1) * 2 + 2;
      return {
        kind: 'ambiguous_year',
        year,
        matchedText: bareYearMatch[0],
        candidateTerms: [autumn, spring],
        outOfRange: autumn < 1 || spring > ctx.durationTerms,
      };
    }
  }

  return { kind: 'none' };
}
