import {
  DEMO_PAPER_V7,
  scanConsistency,
  type ConsistencyReport,
  type Observation,
  type PdfPage,
  type RagSearchHit,
} from '@scholarweave/research-engine';
import { literalSpan } from './pdf-focus';
import type { WorkspacePaper, CitationTarget } from './workspace-store';

// Short, manually transcribed excerpts from arXiv:1706.03762v7, pp. 1 and 8.
// These retain the PDF's printed page numbers but are never a PDF or a chat source.
// Run exactly the same scanner over the demonstration and the user's native text.
const sample: PdfPage[] = [
  { num: 1, lines: [], text: 'Abstract\nWMT 2014 English-to-French … BLEU score of 41.8' },
  {
    num: 8,
    lines: [],
    text: 'Table 2 · newstest2014\nBLEU\nModel EN-DE EN-FR\nTransformer (big) 28.4 41.8\n6.1 Machine Translation\nWMT 2014 English-to-French … our big model achieves a BLEU score of 41.0',
  },
];
const cached = new WeakMap<PdfPage[], ConsistencyReport>();
export type PaperCheck = ConsistencyReport & {
  id: string;
  title: string;
  demo: boolean;
  digest?: string;
  total: number;
  explicit: boolean;
  questionFocus?: { subjects: string[]; matches: number[] };
};
export type EvidenceNote = {
  paperId: string;
  text: string;
  digest?: string;
  reviewKey?: string;
  excerpt?: { id: number; page: number };
};

export function checkPaper(paper: WorkspacePaper, explicit = true): PaperCheck | undefined {
  const demo = paper.source === 'demo' && paper.id === DEMO_PAPER_V7.id;
  const pages = demo ? sample : paper.hasBinary ? paper.pages : null;
  if (!pages?.length) return;
  let report = cached.get(pages);
  if (!report) {
    report = scanConsistency(pages);
    cached.set(pages, report);
  }
  return {
    ...report,
    id: paper.id,
    title: paper.arxivId || paper.title,
    demo,
    digest: paper.sha256,
    total: paper.pageCount,
    explicit,
  };
}

// Navigation only. Keep the detector's order, evidence, and review keys intact.
// Match a complete model or method label, never the value proposed by the user.
function questionFocus(question: string, groups: PaperCheck['groups']) {
  const ids = new Set<string>();
  const text = question.normalize('NFKC');
  for (const match of text.matchAll(
    /(?:\b(models?|methods?)\s+|(模型|方法)\s*)([A-Z0-9][\w-]{0,18})(?![\w-]|\.\d)/gi,
  )) {
    const id = match[3]!;
    // Don't treat English prose ("the model achieved") or metrics as names.
    const kind = match[2] === '模型' || /^model/i.test(match[1] ?? '') ? 'model' : 'method';
    const key = kind + ' ' + id.toLowerCase();
    // Unrecognized identifiers should be short labels, not words in prose.
    if (!/^[a-z]\d{0,2}$|^\d{1,3}$/i.test(id) && !groups.some((g) => g.scope.toLowerCase() === key))
      continue;
    if (/^f1$/i.test(id) || text[match.index + match[0].length] === '%') continue;
    ids.add(key);
    const tail = text.slice(match.index + match[0].length);
    const extra = tail.match(
      /^\s*(?:and\b|or\b|vs\.?|\bto\b|[/,、&和或与及])\s*([A-Z]\d{0,2})(?![\w-]|[.%])/i,
    );
    if (extra) ids.add(kind + ' ' + extra[1]!.toLowerCase());
  }
  if (!ids.size) return;
  const matches = groups.flatMap((group, index) => {
    const scope = group.scope.toLowerCase().replace(/\s+/g, ' ').trim();
    return ids.has(scope) ? [index] : [];
  });
  return { subjects: [...ids], matches };
}

export function checkForQuestion(paper: WorkspacePaper | undefined, question: string) {
  if (!paper) return;
  const explicit =
    /矛盾|一致[吗么性？?]|不一致|冲突|分歧|出入|前后|是否一致|inconsisten|contradic|discrepanc/i.test(
      question,
    );
  if (
    !explicit &&
    (!paper.hasBinary ||
      !/BLEU|准确率|精确率|召回率|F1|AUC|延迟|样本量|accuracy|latency|precision|recall/i.test(
        question,
      ))
  )
    return;
  const report = checkPaper(paper, false);
  if (!report) return;
  const requested = [
    ['BLEU', /BLEU/i],
    ['准确率', /准确率|accuracy/i],
    ['精确率', /精确率|precision/i],
    ['召回率', /召回率|recall/i],
    ['延迟', /延迟|latency/i],
    ['样本量', /样本量|sample size/i],
    ['F1', /F1/i],
    ['EM', /\bEM\b|exact match/i],
    ['AUC', /AUC/i],
  ] as const;
  const metrics = requested.filter(([, pattern]) => pattern.test(question)).map(([name]) => name);
  const directions = new Set(
    Array.from(question.matchAll(/[英法德中日西意俄韩]译[英法德中日西意俄韩]/g), (m) => m[0]),
  );
  if (/\ben-de\b|english-to-german/i.test(question)) directions.add('英译德');
  if (/\ben-fr\b|english-to-french/i.test(question)) directions.add('英译法');
  const groups = report.groups.filter((g) => {
    if (g.records.length < 2) return false;
    if (
      g.metric === 'BLEU' &&
      directions.size &&
      !g.records.every((r) => directions.has(r.conditions?.['翻译方向'] ?? r.scope))
    )
      return false;
    if (/基础模型|\bbase\b/i.test(question) && g.variant === 'big') return false;
    if (/大模型|\bbig\b/i.test(question) && g.variant === 'base') return false;
    return metrics.length ? metrics.some((m) => m === g.metric) : explicit;
  });
  return groups.length && (explicit || groups.some((g) => g.differs) || metrics.includes('BLEU'))
    ? { ...report, groups, questionFocus: questionFocus(question, groups) }
    : undefined;
}

export function pointTarget(id: string, r: Observation): CitationTarget {
  if (r.wrappedLines?.length)
    return {
      paperId: id,
      page: r.page,
      snippet: r.wrappedLines[0]!,
      referenceLines: r.wrappedLines,
    };
  return { paperId: id, page: r.page, snippet: r.value, anchorLine: r.anchorLine };
}

export function matchPoint(paper: WorkspacePaper, r: Observation) {
  const check = checkPaper(paper);
  if (!check || check.demo) return;
  return check.groups
    .flatMap((g) => g.records)
    .find(
      (o) =>
        o.kind === r.kind &&
        o.value === r.value &&
        o.page === r.page &&
        o.scope === r.scope &&
        o.metric === r.metric &&
        o.variant === r.variant &&
        o.dataset === r.dataset,
    );
}

// A literal occurrence is a navigation hint only. Never add it to the
// extracted measurements, the audit, the prompt, or the copied answer.
function numberContext(hits: RagSearchHit[], numbers: readonly string[]) {
  if (!numbers.length) return;
  const wanted = new Set(numbers);
  for (const [i, { chunk }] of hits.entries()) {
    if (chunk.pageStart !== chunk.pageEnd) continue;
    for (const raw of chunk.text.split('\n')) {
      const line = raw.trim();
      for (const match of line.matchAll(
        /(?<![A-Za-z0-9_.,+\-−[])-?\d+(?:,\d{3})*(?:\.\d+)?(?:e[+-]?\d+)?%?(?![A-Za-z0-9_%％\]]|[.,]\d|\s+[%％])/gi,
      )) {
        const snippet = match[0];
        // If the reader would mark a different occurrence (e.g. the 73
        // in "73% vs 73"), don't offer an ambiguous shortcut.
        if (!wanted.has(snippet) || literalSpan(line, snippet)?.start !== match.index) continue;
        const left = line.slice(0, match.index);
        const right = line.slice(match.index + snippet.length);
        return {
          sourceIndex: i + 1,
          target: { paperId: chunk.paperId, page: chunk.pageStart, anchorLine: line, snippet },
          before: left.length > 42 ? '…' + left.slice(-42) : left,
          after: right.length > 30 ? right.slice(0, 30) + '…' : right,
        };
      }
    }
  }
}

export interface DirectReadout {
  missing: string[];
  context?: ReturnType<typeof numberContext>;
  items: { name: string; value: string; target: CitationTarget; sourceIndex: number }[];
}

// Literal, scoped measurements remain usable while a generated draft is pending or withheld.
// They must never come from the draft or from an unselected document.
export function directReadout(
  goal: string,
  hits: RagSearchHit[],
  missing: string[],
  unverifiedNumbers: readonly string[] = [],
): DirectReadout | undefined {
  const items: DirectReadout['items'] = [];
  const time = /训练时长|训练时间|训练了多久|多久|多少天|几天|how long|duration/i.test(goal);
  const hardware = time || /GPU|TPU|显卡|硬件|P100/i.test(goal);
  const score = /BLEU|英译德|英译法|翻译得分/i.test(goal);
  let owner = '';
  for (const [index, { chunk }] of hits.entries()) {
    if (owner && owner !== chunk.paperId) continue;
    const add = (name: string, value: string, line: string, snippet = value) => {
      if (!line.includes(snippet) || items.some((i) => i.name === name)) return;
      owner = chunk.paperId;
      items.push({
        name,
        value,
        sourceIndex: index + 1,
        target: { paperId: chunk.paperId, page: chunk.pageStart, anchorLine: line, snippet },
      });
    };
    for (const line of chunk.text.split('\n')) {
      if (hardware) {
        const device = line.match(/\b\d+\s+(?:NVIDIA\s+)?(?:[A-Z]+\d+\w*\s+)?(?:GPU|TPU)s?\b/i);
        if (device) add('训练设备', device[0], line);
        if (time) {
          for (const d of line.matchAll(/\b\d+(?:\.\d+)?\s+(?:days?|hours?)\b/gi)) {
            const subject = Array.from(line.slice(0, d.index).matchAll(/\b(base|big|large)\b/gi))
              .at(-1)?.[1]
              ?.toLowerCase();
            if (
              (subject === 'base' && /大模型|\bbig\b/i.test(goal)) ||
              (subject && subject !== 'base' && /基础模型|\bbase\b/i.test(goal))
            )
              continue;
            add(
              subject === 'base' ? '基础模型时长' : subject ? '大模型时长' : '训练时长',
              d[0],
              line,
            );
          }
        }
      }
      if (score) {
        for (const m of line.matchAll(
          /(\d+(?:\.\d+)? BLEU) on (?:the )?(?:WMT 20\d\d )?English-to-(German|French)/g,
        )) {
          add(m[2] === 'German' ? '英译德' : '英译法', m[1]!, line);
        }
      }
    }
    if (items.length && (!time || items.some((i) => i.name.includes('时长')))) break;
  }
  const claims = missing.map((x) => {
    if (!/^\d+(?:\.\d+)?$/.test(x)) return x;
    const unit = goal
      .slice(goal.indexOf(x) + x.length)
      .match(/^\s*(?:块|张|个|台)?\s*(TPU|GPU|BLEU|P100|小时|天|%)/i);
    return unit ? x + ' ' + unit[1] : x;
  });
  if (!items.length && !missing.length) return;
  return {
    items,
    missing: claims,
    context: items.length ? undefined : numberContext(hits, unverifiedNumbers),
  };
}

export function reviewKey(check: PaperCheck, group: PaperCheck['groups'][number]) {
  const signature = JSON.stringify([
    group.metric,
    group.scope,
    group.variant,
    group.dataset,
    group.records.map((r) => [r.page, r.location, r.anchorLine, r.unit, r.value]),
  ]);
  let hash = 2166136261;
  for (const char of signature) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return 'scholarweave:review:1:' + (check.digest || check.id) + ':' + hash.toString(36);
}

// A saved block links only to the identical PDF and the same ordered sources.
// Recompute observations instead of persisting article text or stale coordinates.
export function restoreAutomatic(paper: WorkspacePaper, key: string) {
  const check = checkPaper(paper);
  if (!check?.digest || check.demo) return [];
  const [base, subset] = key.split('/');
  const hits = check.groups.filter((g) => reviewKey(check, g) === base);
  if (hits.length !== 1) return [];
  const group = hits[0]!;
  const indexes = subset ? subset.split(',').map(Number) : group.records.map((_, i) => i);
  if (indexes.some((i) => !Number.isInteger(i) || !group.records[i])) return [];
  return indexes.map((i) => group.records[i]!);
}
