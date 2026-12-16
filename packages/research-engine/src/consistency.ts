import { benchmarkLinks } from './benchmark-records';
import { compareRecords, conditions, numericValue } from './measurement-context';
import type { PdfPage } from './pdf-dedup';

export interface Observation {
  conditions?: Record<string, string>;
  paragraph?: number;
  tablePosition?: string;
  /** Literal text, minus the unit, retained for exact PDF search and display. */
  value: string;
  unit: string;
  page: number;
  anchorLine: string;
  /** Optional excerpt with line wraps rejoined. Navigation always uses anchorLine. */
  excerpt?: string;
  location: string;
  kind: 'abstract' | 'table' | 'body';
  metric: string;
  scope: string;
  variant: string;
  dataset: string;
}

export interface MeasurementGroup {
  status?: 'conditions' | 'uncertain' | 'equal' | 'difference';
  reason?: string;
  normalized?: number[];
  comparisonUnit?: string;
  conversion?: string;
  attribution?: string;
  metric: string;
  scope: string;
  variant: string;
  dataset: string;
  records: Observation[];
  differs: boolean;
}

export interface ConsistencyReport {
  groups: MeasurementGroup[];
  measurements?: number;
  unmatchedTables?: number;
  skippedPages?: number[];
  scanned: number;
  skipped: number;
  truncated: boolean;
}

const pair =
  /\b(english|en|french|german|fr|de|zh|chinese|spanish|es|japanese|ja|italian|it|russian|ru|korean|ko)\s*(?:[-→–](?:\s*to\s*[-→–])?|\s+to\s+)\s*(english|en|french|german|fr|de|zh|chinese|spanish|es|japanese|ja|italian|it|russian|ru|korean|ko)\b|([英法德中汉日西意俄韩])(?:语|文)?(?:译|到|至|→|[-–])([英法德中汉日西意俄韩])|英([法德中])/gi;
function direction(text: string) {
  const matches = Array.from(text.matchAll(pair));
  if (matches.length !== 1) return '';
  const m = matches[0]!;
  const languages: Record<string, string> = {
    en: '英',
    english: '英',
    fr: '法',
    french: '法',
    de: '德',
    german: '德',
    zh: '中',
    汉: '中',
    chinese: '中',
    es: '西',
    spanish: '西',
    ja: '日',
    japanese: '日',
    it: '意',
    italian: '意',
    ru: '俄',
    russian: '俄',
    ko: '韩',
    korean: '韩',
  };
  const language = (name: string) => languages[name.toLowerCase()] ?? name;
  const from = language(m[1] ?? m[3] ?? '英'),
    to = language(m[2] ?? m[4] ?? m[5]!);
  return from === to ? '' : from + '译' + to;
}

function datasetOf(text: string) {
  const speech = text.match(/\biwslt\s*[-’']?\s*(?:20)?(\d{2})\b/i);
  if (speech) return 'IWSLT 20' + speech[1];
  const year = text.match(/\b(?:wmt|newstest)\s*[-’']?\s*(?:20)?(\d{2})\b/i);
  if (year) return 'WMT 20' + year[1];
  const corpus = text.match(
    /\b(?:ag[- ]?news|yelp|sst[- ]?2|imdb|cifar[- ]?\d+|imagenet(?:[- ]?\d+)?|mnist|squad(?:\s*v?\d\.\d)?|glue|coco(?:\s*20\d\d)?)\b/i,
  );
  if (corpus) return corpus[0].toUpperCase().replace(/[- ]/g, '');
  const named = text.match(
    /\b(?:on|using|from)\s+(?:the\s+)?([A-Z][\w-]{1,28})\s+(?:corpus|dataset)\b|\b(?:dataset|corpus)\s+([A-Z][\w-]{0,28})\b/,
  );
  return (named?.[1] ?? named?.[2] ?? '').toUpperCase();
}

function variantOf(text: string) {
  const model = text.match(
    /\b(?:ResNet|BERT|RoBERTa|GPT|ViT|T5|LSTM|CNN)(?:[- ]?(?:base|large|\d+))?\b/i,
  );
  if (model) return model[0].toLowerCase();
  const id = text.match(
    /\b(?:[Mm]odel|[Mm]ethod)\s+([A-Z0-9]\d{0,2})\b|(?:模型|方法)\s*([A-Z0-9]+)\b/,
  );
  if (id) return id[1] ?? id[2]!;
  if (/\bbase\b(?!\s+station)|基础模型|基线/i.test(text)) return 'base';
  if (/\b(?:big|large)\b|大模型/i.test(text)) return 'big';
  if (/\b(?:small|tiny)\b|小模型/i.test(text)) return 'small';
  return '';
}

function mention(metric: string) {
  if (/bleu/i.test(metric)) return 'BLEU';
  if (/accuracy|准确率/i.test(metric)) return '准确率';
  if (/precision|精确率/i.test(metric)) return '精确率';
  if (/recall|召回率/i.test(metric)) return '召回率';
  if (/延迟|latency/i.test(metric)) return '延迟';
  if (/F1/i.test(metric)) return 'F1';
  if (/AUC/i.test(metric)) return 'AUC';
  return '样本量';
}

type Place = Pick<Observation, 'page' | 'location' | 'kind' | 'anchorLine' | 'paragraph'>;
const measure =
  /\b(?:BLEU|accuracy|precision|recall|F1(?:[- ]score)?|(?:ROC[- ])?AUC|latency|sample size|n(?=\s*=\s*\d+[,\d]*\s*\)))\b|准确率|精确率|召回率|延迟|样本量/gi;

// Keep subjects when explicitly named. Reject multi-experiment comparisons
// rather than merging two conditions just because they share the same unit.
function subject(text: string) {
  const model = text.match(
    /(?:model|method|group|cohort|模型|方法|组别|实验组|对照组)\s*([A-Z0-9][\w-]{0,18})\b/i,
  );
  const label =
    model &&
    !/^(?:is|was|has|achiev\w*|with|on|for|of|in|score|accuracy|attain\w*|reach\w*|yields?|obtains?|reports?|records?|establish\w*|would|could|should|can|will|concatenates?|uses?|provides?|performs?|combines?)$/i.test(
      model[1]!,
    )
      ? model[0].toLowerCase()
      : '';
  const named =
    text
      .match(
        /\b(?:ResNet|BERT|RoBERTa|GPT|ViT|T5|LSTM|CNN)(?:[- ]?(?:base|large|\d+))?\b|(?:实验组|对照组|治疗组|控制组|第[一二三四五\d]+组)/i,
      )?.[0]
      ?.toLowerCase() ?? '';
  const task = text.match(/\b([A-Z][A-Z0-9-]{1,15})\s+(?:task|benchmark|evaluation)\b/)?.[1] ?? '';
  const cohort =
    text.match(/(?:\d+\s*(?:epochs?|hours?|days?|months?|轮|小时|天|个月))\b/i)?.[0] ?? '';
  const canonical = label.replace(/^模型\s*/, 'model ').replace(/^方法\s*/, 'method ');
  return [canonical || named, task, cohort].filter(Boolean).join(' · ');
}

function prose(sentence: string, line: string, place: Place, push: (o: Observation) => void) {
  if (
    !sentence ||
    /(?:improved? by|between\s+\d|大约|高于|低于|超过|约为|compared (?:with|to)|\bvs\.?\s|respectively|baseline|置信区间|分别|相比|对比|区间|下降|降低|提升了|±|[<>≈≥≤])/i.test(
      sentence,
    )
  )
    return;
  const metrics = Array.from(sentence.matchAll(measure));
  if (!metrics.length) return;
  if (
    new Set(
      Array.from(
        sentence.matchAll(/\b(?:wmt|newstest)\s*[-’']?\s*(?:20)?(\d{2})\b/gi),
        (m) => m[1],
      ),
    ).size > 1
  )
    return;
  if (
    metrics.length > 1 &&
    metrics.some((m) => mention(m[0]) !== 'BLEU') &&
    new Set(metrics.map((m) => mention(m[0]))).size !== metrics.length
  )
    return;
  const dataset = datasetOf(sentence);
  if (
    /(?:training|train|test|validation)\s+(?:set|split|data)/i.test(sentence) &&
    /(?:and|while|vs)\s+(?:training|train|test|validation)/i.test(sentence)
  )
    return;
  for (const match of metrics) {
    const at = match.index!;
    const metric = mention(match[0]);
    const left = sentence.slice(0, at),
      right = sentence.slice(at + match[0].length);
    const post =
      metric === 'BLEU' && /^\s+on\b/i.test(right)
        ? null
        : right.match(
            /^\s*(?:(?:score|值|@\s*\d+\b|[的在]?\s*第?\s*\d{1,2}(?:\.\d+)?\s*百分位(?:数|处)?)\s*)?(?:(?:of|on|for|from)\s+(?:[a-z][\w-]*\s+){1,9}?(?=(?:of|at|is|was|reaches|reached|equals|stands at|achieves|[:=])\s*\d))?(?:(?:of|at|is|was|reaches|reached|equals|stands at|achieves|(?:最终)?(?:确定)?为|达到|可达|达|是|共|(?:缩短|延长|提高|上升|增加|降|下降|降低)\s*(?:到|至)|约为|[:=：])\s*){0,2}(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(%|ms\b|s\b|毫秒|秒)?/i,
          );
    const before = left.match(/(?:^|[^\w.+-])(\d+(?:\.\d+)?)\s*(%|ms|s|秒|毫秒)?\s*(?:的\s*)?$/);
    const m = post ?? before;
    if (!m || !line.includes(m[1]!)) continue;
    // A gap to a baseline (e.g. "0.3 F1 behind") is not an absolute score.
    if (
      !post &&
      /^\s*(?:points?\s+)?(?:behind|ahead\b|below|above|(?:better|worse|higher|lower) than|(?:gain|improvement|increase|decrease|drop)\b)/i.test(
        right,
      )
    )
      continue;
    const numberAt = post
      ? at + match[0].length + post[0].lastIndexOf(m[1]!)
      : before!.index! + before![0].indexOf(m[1]!);
    if (/^(?:,\d|\.\d|\s*(?:±|[-–]\s*\d))/.test(sentence.slice(numberAt + m[1]!.length))) continue;
    const value = m[1]!,
      unit = m[2] ?? '';
    if (
      (/BLEU|率|F1|AUC/.test(metric) && numericValue(value) > 100) ||
      (metric === '延迟' && !unit) ||
      (metric === '样本量' && (unit || !Number.isSafeInteger(numericValue(value))))
    )
      continue;
    if (
      !post &&
      /(?:\bWSJ|\bsection|\btable|over|by|about|around|more than|less than|increase(?: of)?|improvement(?: of)?|gain(?: of)?|约|超过|提高|不足)\s*$/i.test(
        left.slice(0, before!.index! + 1),
      )
    )
      continue;
    if (post && /^\s*(?:[-–~]\s*\d|to\s+\d|and\s+\d|或|至|、)/i.test(right.slice(post[0].length)))
      continue;
    const scope = metric === 'BLEU' ? direction(sentence) : subject(sentence);
    if (metric === 'BLEU' && !scope) continue;
    if (
      /^n$/i.test(match[0]) &&
      !/participants|patients|enroll|sample|subjects|cohort|受试|样本/i.test(sentence)
    )
      continue;
    const qualifiers = conditions(sentence);
    push({
      ...place,
      metric,
      value,
      unit,
      dataset,
      scope,
      variant: variantOf(sentence),
      conditions: qualifiers,
    });
  }
}

// Accept a table column only under a named metric, with an explicit direction
// header. The column position comes from the header, not a known model or score.
function tableRecords(lines: string[], source: PdfPage, push: (o: Observation) => void) {
  const page = source.num;
  for (let i = 0; i < lines.length; i++) {
    const heading = lines[i]!.match(/^(?:Table|表)\s*(\d+)\b/i);
    if (!heading) continue;
    const window = lines.slice(i, i + 8);
    const cells = source.tableCells?.filter((c) => c.table.match(/\d+/)?.[0] === heading[1]) ?? [];
    // Linearized tables are safe only with one explicit metric, one named row
    // and a single value. Never infer missing slots from a multi-column row.
    if (!cells.length) {
      const header = window[1]?.match(
        /^(?:Model|Method|模型|方法)\s+(Accuracy|Precision|Recall|F1|AUC|准确率|召回率|精确率)(\s*\(%\))?$/i,
      );
      if (header) {
        for (const line of lines.slice(i + 2, i + 42)) {
          const row = line.match(
            /^((?:Model|Method|模型|方法)\s*[A-Z0-9][\w-]{0,18})\s+(\d+(?:\.\d+)?%?)$/i,
          );
          if (!row) break;
          cells.push({
            table: heading[0],
            column: header[1]! + (header[2] ?? ''),
            row: row[1]!,
            slot: 1,
            value: row[2]!,
            line,
          });
        }
      }
    }
    for (const cell of cells) {
      const label = cell.column.trim();
      const metrics = Array.from(label.matchAll(measure));
      if (metrics.length !== 1 || metrics[0]!.index !== 0) continue;
      const metric = mention(metrics[0]![0]);
      const number = cell.value.match(/^(\d+(?:\.\d+)?)(%)?$/);
      if (metric === 'BLEU' || !number || !cell.line.includes(cell.value)) continue;
      const value = number[1]!;
      const unit = number[2] ?? label.match(/%|\bms\b|\bs\b|毫秒|秒/i)?.[0] ?? '';
      if (
        (metric === '延迟' && !unit) ||
        (metric === '样本量' && (unit || !Number.isInteger(+value))) ||
        (!['样本量', '延迟'].includes(metric) && +value > 100)
      )
        continue;
      const scope = subject(cell.row),
        variant = variantOf(cell.row);
      if (!scope && !variant) continue;
      push({
        metric,
        scope,
        variant,
        value,
        unit,
        conditions: conditions(lines[i] + ' ' + cell.row + ' ' + cell.column),
        dataset: datasetOf(lines[i] + ' ' + cell.row),
        kind: 'table',
        location: '表 ' + heading[1],
        page,
        anchorLine: cell.line,
        tablePosition: cell.row + ' × ' + cell.column,
      });
    }
    const hdr = window.findIndex((s) => /^\s*(?:Model\s+)?EN[-→](?:FR|DE|ZH)\b/i.test(s));
    if (hdr < 0 || !window.slice(0, hdr + 1).some((s) => /\bBLEU\b/i.test(s))) continue;
    const columns = Array.from(window[hdr]!.matchAll(pair), (m) => direction(m[0]));
    const unique = [...new Set(columns)];
    if (unique.length < 2 || columns.slice(0, unique.length).join() !== unique.join()) continue;
    const dataset = datasetOf(window.slice(0, hdr + 1).join(' '));
    // Native column geometry survives empty cells. Never shift a number into
    // a blank column by counting whitespace when coordinates are available.
    if (cells.length) {
      for (const c of cells) {
        const scope = direction(c.column),
          variant = variantOf(c.row);
        if (
          !scope ||
          !variant ||
          !unique.includes(scope) ||
          c.slot !== unique.indexOf(scope) ||
          /\[\d|ensemble/i.test(c.row) ||
          !/^\d+(?:\.\d+)?$/.test(c.value) ||
          Number(c.value) > 100 ||
          !c.line.includes(c.value)
        )
          continue;
        push({
          metric: 'BLEU',
          scope,
          dataset,
          variant,
          value: c.value,
          unit: '',
          kind: 'table',
          location: '表 ' + heading[1],
          page,
          anchorLine: c.line,
        });
      }
      continue;
    }
    for (const line of lines.slice(i + hdr + 1, i + hdr + 42)) {
      if (/^(?:Table|Figure|表|图)\s*\d|^\d+(?:\.\d+)?\s+[A-Z]/.test(line)) break;
      const match = line.match(
        /^(.{1,72}?)\s+(\d{1,3}(?:\.\d+)?(?:\s+\d{1,3}(?:\.\d+)?)+)(?:\s|$)/,
      );
      if (!match) continue;
      const model = match[1]!,
        values = match[2]!.split(/\s+/);
      const variant = variantOf(model);
      if (!variant || /\[\d|ensemble/i.test(model) || values.length < unique.length) continue;
      unique.forEach((scope, index) => {
        const value = values[index]!;
        if (Number(value) <= 100)
          push({
            metric: 'BLEU',
            scope,
            dataset,
            variant,
            value,
            unit: '',
            kind: 'table',
            location: '表 ' + heading[1],
            page,
            anchorLine: line,
          });
      });
    }
  }
}

// Only finish an incomplete unit, direction or condition. Inheriting
// the rest of the next sentence could change the experiment being compared.
function continuation(sentence: string, next: string) {
  if (!next) return '';
  if (/\d\s*毫$/.test(sentence) && next.startsWith('秒')) return '秒';
  // An explicit trailing device is relevant to latency, but may refer to
  // training in a BLEU claim. Stop at punctuation or another measurement.
  if (/\blatency\b/i.test(sentence) && !/[.?!。；;]$/.test(sentence)) {
    const tail = next.match(
      /^(?:[a-z-]+\s+){0,6}(?:on|using|with)\s+(?:the |a )?(?:[CGT]PU|[AHV]\d00|T4|L4)\b/i,
    )?.[0];
    if (tail && !/\b(?:latency|accuracy|recall|precision|training)\b/i.test(tail))
      return ' ' + tail;
  }
  let suffix: string | undefined;
  if (/\b(?:test|train(?:ing)?|validation|dev)$/i.test(sentence))
    suffix = next.match(/^(?:set|data|split)\b/i)?.[0];
  else if (/\b(?:threshold|cutoff|batch size)(?: of)?$/i.test(sentence))
    suffix = next.match(/^(?:one|\d*\.?\d+%?)(?=$|[\s.,;])/i)?.[0];
  else if (/\bBLEU\s+(?:in|for|on)(?: the)?$/i.test(sentence)) {
    const task = next.match(/^[a-z]+(?:-to-|\s+to\s+)[a-z]+\b/i)?.[0];
    if (task && direction(task)) suffix = task;
  } else if (/\d$/.test(sentence))
    suffix = next.match(/^(?:BLEU\b|F1\b|AUC\b|%|ms\b|毫秒|秒)/i)?.[0];
  return suffix ? ' ' + suffix : '';
}

/** Scan one edition at a time. Locations are review candidates, not verdicts. */
export function scanConsistency(pages: readonly PdfPage[]): ConsistencyReport {
  const rows: Observation[] = [];
  let scanned = 0,
    skipped = 0,
    truncated = false;
  const links = benchmarkLinks(pages);
  const linkedPages = new Set(links.map((g) => g.records[1]!.page));
  let unmatchedTables = 0;
  const skippedPages: number[] = [];
  let section = '正文',
    kind: Place['kind'] = 'body';
  const push = (r: Observation) => {
    if (rows.length < 1800) rows.push(r);
    else truncated = true;
  };
  for (const page of pages) {
    if (page.ocrStatus || !page.text.trim()) {
      skipped++;
      skippedPages.push(page.num);
      continue;
    }
    if (kind === 'abstract') {
      kind = 'body';
      section = '正文';
    }
    scanned++;
    if (page.text.length > 90000) truncated = true;
    const lines = page.text
      .slice(0, 90000)
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const beforeTable = rows.length;
    tableRecords(lines, page, push);
    if (page.tableRows?.length && beforeTable === rows.length && !linkedPages.has(page.num))
      unmatchedTables++;
    let paragraph = 0,
      lastY: number | undefined;
    const linePositions = new Map((page.lines ?? []).map((l) => [l.str.trim(), l]));
    const tableLines = new Set(page.tableCells?.map((c) => c.line));
    let previous = '';
    for (const [lineIndex, raw] of lines.entries()) {
      const pos = linePositions.get(raw);
      if (pos && lastY !== undefined && Math.abs(pos.y - lastY) > 2.3 * (pos.h || 10)) {
        paragraph++;
        previous = '';
      }
      lastY = pos?.y;
      if (/^(?:abstract|摘要)\s*[:：]?$/i.test(raw)) {
        section = '摘要';
        kind = 'abstract';
        previous = '';
        continue;
      }
      const heading = raw.match(
        /^(\d{1,2}(?:\.\d+){0,3})\.?\s+[A-Z\p{Script=Han}][^\d.。]{1,68}$/u,
      );
      if (
        heading ||
        /^(?:Introduction|Results|Methods|Discussion|Conclusion|结果|方法|结论|讨论)$/i.test(raw)
      ) {
        kind = 'body';
        section = heading ? '§' + heading[1] : raw;
        previous = '';
        continue;
      }
      if (/^(?:references|bibliography|参考文献)\s*$/i.test(raw)) break;
      if (raw.length > 2400) {
        truncated = true;
        previous = '';
        continue;
      }
      const current = raw.replace(/^(Abstract|摘要)\s*[:：]\s*/i, () => {
        kind = 'abstract';
        section = '摘要';
        return '';
      });
      // A row can run straight into the next prose line across a page break.
      // Never inherit its model or units as the next sentence's subject.
      const tabular = tableLines.has(raw) || /^.{1,55}\s+\d+\.\d+\s+\d+\.\d+\b/.test(raw);
      if (kind === 'abstract' && /^(?:Table|表)\s*\d/i.test(raw)) {
        kind = 'body';
        section = '正文';
      }
      if (tabular || /^(?:Table|表)\s*\d/.test(raw)) previous = '';
      if (tabular) continue;
      const combined = previous + (previous.endsWith('-') ? '' : ' ') + current;
      const sentences = combined.split(/(?<=[。!?；;！?])|(?<=\.)\s+(?=[^\d])/u);
      let offset = 0;
      for (const sentence of sentences) {
        offset += sentence.length;
        if (offset <= previous.length) continue;
        if (!/\d/.test(sentence)) continue;
        let context = sentence;
        if (sentence === sentences.at(-1)) {
          const next = lines[lineIndex + 1] ?? '';
          const target = linePositions.get(next);
          const near = !pos || !target || Math.abs(pos.y - target.y) <= 2.3 * (pos.h || 10);
          if (near && !tableLines.has(next)) context += continuation(sentence, next);
        }
        prose(
          context,
          raw,
          { kind, location: section, anchorLine: raw, page: page.num, paragraph },
          push,
        );
      }
      previous = /[.?!。；;]$/.test(current) ? '' : (sentences.at(-1) ?? '').trim().slice(-285);
    }
  }
  // A reverse direction is useful context for a reviewer. Only surface it
  // when there are exactly two claims and neither has a matching table row.
  const translations = rows.filter((r) => r.metric === 'BLEU');
  if (translations.length === 2) {
    const [a, b] = translations as [Observation, Observation];
    if (
      a.dataset &&
      a.dataset === b.dataset &&
      a.scope !== b.scope &&
      a.variant === b.variant &&
      a.kind !== 'table' &&
      b.kind !== 'table'
    ) {
      for (const row of translations) {
        row.conditions = { ...row.conditions, 翻译方向: row.scope };
        row.scope = '';
      }
    }
  }
  const scopes = new Map<string, Observation[]>();
  for (const row of rows) {
    const key = JSON.stringify([row.metric, row.scope, row.dataset]);
    const list = scopes.get(key) ?? [];
    list.push(row);
    scopes.set(key, list);
  }
  const groups: MeasurementGroup[] = [...links];
  for (const records of scopes.values()) {
    const variants = [
      ...new Set(records.filter((r) => r.kind === 'body' && r.variant).map((r) => r.variant)),
    ];
    const buckets = new Map<string, Observation[]>();
    for (const record of records) {
      // An unqualified abstract can only join a single attributed result,
      // when the table corroborates the same variant and abstract value.
      const variant =
        record.variant ||
        (record.kind === 'abstract' &&
        variants.length === 1 &&
        records.some(
          (t) =>
            t.kind === 'table' &&
            t.variant === variants[0] &&
            t.unit === record.unit &&
            numericValue(t.value) === numericValue(record.value),
        )
          ? variants[0]!
          : '');
      const bucket = buckets.get(variant) ?? [];
      if (
        !bucket.some(
          (r) =>
            r.page === record.page &&
            r.anchorLine === record.anchorLine &&
            r.value === record.value,
        )
      )
        bucket.push(record);
      buckets.set(variant, bucket);
    }
    for (const [variant, list] of buckets) {
      const first = list[0]!;
      groups.push(
        ...compareRecords({
          metric: first.metric,
          scope: first.scope,
          dataset: first.dataset,
          variant,
          records: list,
          differs: false,
        }),
      );
    }
  }
  groups.sort(
    (a, b) => Number(b.differs) - Number(a.differs) || b.records.length - a.records.length,
  );
  return {
    groups,
    scanned,
    skipped,
    truncated,
    measurements: rows.length + links.length * 2,
    unmatchedTables,
    skippedPages,
  };
}
