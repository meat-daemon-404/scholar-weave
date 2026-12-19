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
// Printed page numbers belong only to the scanner. Reader excerpts have their own indices.
// Run exactly the same scanner over the demonstration and the user's native text.
export const comparisonExcerpts = [
  'Abstract\nWMT 2014 English-to-French … BLEU score of 41.8',
  'Table 2 · newstest2014\nBLEU\nModel EN-DE EN-FR\nTransformer (big) 28.4 41.8',
  '6.1 Machine Translation\nWMT 2014 English-to-French … our big model achieves a BLEU score of 41.0',
] as const;
const sample: PdfPage[] = [
  { num: 1, lines: [], text: comparisonExcerpts[0] },
  {
    num: 8,
    lines: [],
    text: comparisonExcerpts.slice(1).join('\n'),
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

// Keep the detector's order, evidence, and review keys intact.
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

export function asksForSections(q: string) {
  return (
    [/摘要|abstract/i, /表格|表\s*\d+|\btable\b/i, /正文|结果|\bresults?\b|§\s*6/i].filter((re) =>
      re.test(q),
    ).length >= 2 &&
    !/跨篇|逐篇|各篇|不同论文|两篇|不同版本|跨版本|两版|分别比较.*论文|compare papers/i.test(q)
  );
}

// An indexed passage can end midway through a table. Recover contiguous
// rows from its unique original location, including previously indexed PDFs.
export function completeTableHit(hit: RagSearchHit, paper: WorkspacePaper) {
  const c = hit.chunk;
  if (
    !paper.hasBinary ||
    c.paperId !== paper.id ||
    c.pageStart !== c.pageEnd ||
    !/^(?:Table|表)\s*\d+\s*[:：.]/im.test(c.text)
  )
    return hit;
  const page = paper.pages?.find((p) => p.num === c.pageStart);
  if (!page || page.ocrStatus) return hit;
  const start = page.text.indexOf(c.text);
  if (start < 0 || start !== page.text.lastIndexOf(c.text)) return hit;
  const tail = page.text.slice(start + c.text.length);
  let text = c.text;
  for (const match of tail.matchAll(/\r?\n([^\r\n]+)/g)) {
    if (
      match.index !== text.length - c.text.length ||
      text.length + match[0].length > 1150 ||
      !/^[\p{L}][^。:：]{0,72}\s\d+(?:\.\d+)?%?(?:\s+[-+·\d.%±]+)*\s*$/u.test(match[1]!)
    )
      break;
    text += match[0];
  }
  return text === c.text ? hit : { ...hit, chunk: { ...c, text } };
}

function readingHit(
  id: string,
  page: number,
  section: string,
  text: string,
  i: number,
): RagSearchHit {
  return {
    score: 1,
    matchedTerms: [],
    chunk: {
      paperId: id,
      id: id + '#reading-' + page + '-' + i,
      section,
      chapter: section,
      pageStart: page,
      pageEnd: page,
      chunkIndex: i,
      text,
      hasMath: false,
    },
  };
}

// Only authorized, literal passages can become new evidence. Keep the full
// comparison report separate from the question's narrower citation scope.
export function comparisonEvidence(papers: WorkspacePaper[], question: string) {
  const sections = asksForSections(question);
  // Comparing two translation tasks is not comparing two locations for
  // the same task. Require both directions in the very same selected passage.
  if (
    !sections &&
    /英译法|EN-FR|English-to-French/i.test(question) &&
    /英译德|EN-DE|English-to-German/i.test(question) &&
    /同一实验|不同任务|不同方向|可比|直接.*矛盾|直接.*比较/.test(question) &&
    !/摘要|表格|正文|版本|各篇|逐篇|跨篇|训练|延迟|准确率|[0-9]+\.[0-9]+/.test(question) &&
    papers.every((p) => p.source === 'demo')
  ) {
    const chunk = papers
      .find((p) => p.id === DEMO_PAPER_V7.id && !p.hasBinary)
      ?.chunks?.find(
        (c) =>
          /English-to-German/i.test(c.text) &&
          /English-to-French/i.test(c.text) &&
          /BLEU/.test(c.text),
      );
    if (chunk)
      return {
        hits: [{ chunk, score: 1, matchedTerms: ['BLEU'] }],
        trace: '同一节选，两个翻译方向分别核对',
        directions: true,
      };
  }
  if (
    sections &&
    /BLEU|英译法|English-to-French/i.test(question) &&
    !/\bv1\b|1706\.03762v1|英译德|English-to-German|基础模型|\bbase\b/i.test(question)
  ) {
    const demo = papers.find(
      (p) => p.source === 'demo' && p.id === DEMO_PAPER_V7.id && !p.hasBinary,
    );
    if (demo && demo.pages?.length && papers.every((p) => p.source === 'demo')) {
      const hits = comparisonExcerpts.flatMap((text, i) => {
        const page = demo.pages?.find((p) => p.text === text);
        return page ? [readingHit(demo.id, page.num, text.split('\n')[0]!, text, i)] : [];
      });
      if (hits.length === 3)
        return { hits, trace: '同一版本的摘要、表格与正文 · 人工转录示例，非原件', demo: true };
    }
  }
  const paper = papers[0];
  if (
    papers.length !== 1 ||
    !paper?.hasBinary ||
    !paper.pages?.length ||
    !/(accuracy|准确率|BLEU|延迟|latency|精确率|precision|召回率|recall|F1|AUC)/i.test(question)
  )
    return;
  const metrics = [
    /accuracy|准确率/i,
    /precision|精确率/i,
    /recall|召回率/i,
    /latency|延迟/i,
    /BLEU/i,
    /F1/i,
    /AUC/i,
    /样本量|sample size/i,
    /训练目标|损失函数|训练时间|训练时长|training (?:time|loss|objective)/i,
  ];
  if (metrics.filter((m) => m.test(question)).length !== 1) return;
  const check = checkForQuestion(paper, question, true);
  const f = check?.questionFocus;
  const group =
    f?.subjects.length === 1 && f.matches.length === 1
      ? check?.groups[f.matches[0]!]
      : !f && sections && check?.groups.length === 1
        ? check.groups[0]
        : undefined;
  if (
    !group ||
    group.records.length > 5 ||
    group.records.some((r) => r.ambiguity || r.wrappedLines)
  )
    return;
  const hits = group.records.flatMap((r, i) => {
    const page = paper.pages?.find((p) => p.num === r.page);
    const text = r.anchorLine.trim();
    if (
      !page ||
      !text ||
      text.length > 1150 ||
      !page.text.split(/\r?\n/).some((s) => s.trim() === text)
    )
      return [];
    if (f && questionFocus(text, check!.groups)?.subjects.join() !== f.subjects.join()) return [];
    if (r.kind === 'table') {
      // A standalone cell has no column identity. Keep the literal headings
      // with the row, or defer to ordinary retrieval when they don't fit.
      const lines = page.text.split(/\r?\n/);
      const row = lines.findIndex((s) => s.trim() === text);
      if (row !== lines.findLastIndex((s) => s.trim() === text)) return [];
      const header = lines.slice(0, row).findLastIndex((s) => /^\s*(?:Table|表)\s*\d+/i.test(s));
      if (header < 0 || row - header > 24) return [];
      const block = lines.slice(header, row + 1).join('\n');
      if (block.length > 1150) return [];
      return [readingHit(paper.id, r.page, r.location, block, i)];
    }
    // A PDF line can contain just the score while the translation
    // direction appears one line earlier in the very same sentence.
    // Only use an exact, unique span on this page; never splice in a label.
    let passage = text;
    if (r.metric === 'BLEU' && !f && !/English[- ]|EN-(?:DE|FR)|英译/i.test(text)) {
      const start = page.text.indexOf(text);
      if (start > 0 && page.text.lastIndexOf(text) === start) {
        const prefix = page.text.slice(Math.max(0, start - 320), start);
        const prior = prefix.split(/(?<=[.!?。！？])\s+|\r?\n\s*\r?\n/).at(-1) ?? '';
        if (
          /\bEnglish(?:-to-|[- ]| to )(?:French|German)\b|英译[法德]/i.test(prior) &&
          !/\bBLEU\b|\d+\.\d+/.test(prior) &&
          prior.length + text.length <= 1150
        )
          passage = (prior + text).trim();
      }
    }
    const heading = page.text
      .split(text)[0]
      ?.split(/\r?\n/)
      .reverse()
      .find((s) =>
        /^\s*(?:\d+(?:\.\d+)*\.?\s+)?(?:Abstract|Results?|Discussion|摘要|结果|实验结果)\s*$/i.test(
          s,
        ),
      );
    return [
      readingHit(
        paper.id,
        r.page,
        heading?.trim() || (r.kind === 'abstract' ? '摘要' : '正文'),
        passage,
        i,
      ),
    ];
  });
  if (!sections && /Results?|结果|正文/i.test(question)) {
    const rank = (hit: RagSearchHit) => Number(/Results?|结果|正文/i.test(hit.chunk.section));
    hits.sort((a, b) => rank(b) - rank(a));
  }
  if (hits.length === group.records.length)
    return { hits, trace: '按同一指标定位原件中的各处读数', demo: false, group };
}

// A rejected premise is not a second measurement. Only discount an exact
// trailing contrast from the question after finding a unique, equal reading
// for that same subject. Citation, page and positive-claim checks still run.
export function focusedAnswer(
  answer: string,
  question: string,
  group?: PaperCheck['groups'][number],
) {
  if (!group) return { text: answer, wrongSubject: false };
  const ids = questionFocus(answer, [group]);
  const scope = group.scope.trim().toLowerCase();
  const wrongSubject =
    !!scope &&
    /^(model|method) /.test(scope) &&
    !!ids &&
    (ids.subjects.length !== 1 || ids.subjects[0] !== scope);
  if (
    wrongSubject ||
    !ids ||
    group.status !== 'equal' ||
    group.differs ||
    group.attribution ||
    group.conversion ||
    group.metric !== '准确率'
  )
    return { text: answer, wrongSubject };
  const first = group.records[0];
  if (
    !first ||
    first.unit !== '%' ||
    !group.records.every((r) => r.unit === first.unit && r.value === first.value && !r.ambiguity)
  )
    return { text: answer, wrongSubject };
  const simple = answer.replace(/\*\*/g, '');
  const match = simple.match(
    /^[^。！？!?\n%]{1,100}?(?<![\d.+-])(\d+(?:\.\d+)?)%((?:\s*\[E\d+\])*)\s*[,，]\s*(?:而?并非|而?不是|而非|not|rather than)\s*(\d+(?:\.\d+)?)%((?:\s*\[E\d+\])*)[.。]?\s*$/i,
  );
  if (
    !match ||
    match[1] !== first.value ||
    Number(match[1]) === Number(match[3]) ||
    !(match[2] || match[4]) ||
    !/(?:准确率|accuracy)/i.test(simple) ||
    /不|未|否|并非|\b(?:not|never|no)\b/i.test(simple.split('%')[0]!) ||
    !Array.from(question.matchAll(/(?<![\d.+-])\d+(?:\.\d+)?%/g), (m) => m[0]).includes(
      match[3] + '%',
    )
  )
    return { text: answer, wrongSubject };
  return {
    text: simple.slice(0, simple.indexOf('%') + 1) + match[2] + match[4] + '。',
    wrongSubject,
  };
}

export function checkForQuestion(
  paper: WorkspacePaper | undefined,
  question: string,
  includeEqual = false,
) {
  if (!paper) return;
  const explicit =
    /矛盾|一致[吗么性？?]|不一致|冲突|分歧|出入|前后|是否一致|inconsisten|contradic|discrepanc/i.test(
      question,
    );
  if (
    !explicit &&
    ((!paper.hasBinary && !(asksForSections(question) && paper.source === 'demo')) ||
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
  return groups.length &&
    (includeEqual || explicit || groups.some((g) => g.differs) || metrics.includes('BLEU'))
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
  const column = r.scope === '英译法' ? 'EN-FR' : r.scope === '英译德' ? 'EN-DE' : r.scope;
  const context =
    r.tablePosition ||
    [
      r.variant === 'big' ? '大模型 (big)' : r.variant === 'base' ? '基础模型 (base)' : r.variant,
      column,
      r.dataset,
      r.metric,
    ]
      .filter(Boolean)
      .join(' · ');
  return {
    paperId: id,
    page: r.page,
    snippet: r.value,
    anchorLine: r.anchorLine,
    ...(r.kind === 'table' && context
      ? { tableReading: { location: r.location, context, value: r.value + ' ' + r.unit } }
      : {}),
  };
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
