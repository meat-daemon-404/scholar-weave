import type { PdfPage } from './pdf-dedup';

export interface Observation {
  /** Literal text, minus the unit, retained for exact PDF search and display. */
  value: string;
  unit: string;
  page: number;
  anchorLine: string;
  location: string;
  kind: 'abstract' | 'table' | 'body';
  metric: string;
  scope: string;
  variant: string;
  dataset: string;
}

export interface MeasurementGroup {
  metric: string;
  scope: string;
  variant: string;
  dataset: string;
  records: Observation[];
  differs: boolean;
}

export interface ConsistencyReport {
  groups: MeasurementGroup[];
  scanned: number;
  skipped: number;
  truncated: boolean;
}

const pair =
  /(?:english|en)\s*[-→]\s*(?:to\s*[-→]\s*)?(french|german|fr|de|zh|chinese)\b|英(?:语)?(?:译|到|至|→|[-–])?(法|德|中)/gi;
function direction(text: string) {
  const matches = Array.from(text.matchAll(pair), (m) => m[1] ?? m[2]);
  if (matches.length !== 1) return '';
  return /^(?:fr|french|法)$/i.test(matches[0]!)
    ? '英译法'
    : /^(?:de|german|德)$/i.test(matches[0]!)
      ? '英译德'
      : '英译中';
}

function datasetOf(text: string) {
  const year = text.match(/\b(?:wmt|newstest)\s*[-’']?\s*(?:20)?(\d{2})\b/i);
  if (year) return 'WMT 20' + year[1];
  const corpus = text.match(
    /\b(?:cifar[- ]?\d+|imagenet(?:[- ]?\d+)?|mnist|squad(?:\s*v?\d\.\d)?|glue|coco(?:\s*20\d\d)?)\b/i,
  );
  return corpus?.[0].toUpperCase().replace(/[- ]/g, '') ?? '';
}

function variantOf(text: string) {
  const model = text.match(
    /\b(?:ResNet|BERT|RoBERTa|GPT|ViT|T5|LSTM|CNN)(?:[- ]?(?:base|large|\d+))?\b/i,
  );
  if (model) return model[0].toLowerCase();
  const id = text.match(/\b(?:model|method)\s+([A-Z0-9]\d{0,2})\b|(?:模型|方法)\s*([A-Z0-9]+)\b/);
  if (id) return id[1] ?? id[2]!;
  if (/\bbase\b|基础模型|基线/i.test(text)) return 'base';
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

type Place = Pick<Observation, 'page' | 'location' | 'kind' | 'anchorLine'>;
const measure =
  /\b(?:BLEU|accuracy|precision|recall|F1(?:[- ]score)?|(?:ROC[- ])?AUC|latency|sample size)\b|准确率|精确率|召回率|延迟|样本量/gi;

// Keep subjects when explicitly named. Reject multi-experiment comparisons
// rather than merging two conditions just because they share the same unit.
function subject(text: string) {
  const split =
    text
      .match(
        /\b(train(?:ing)?|validation|dev|test)(?:ing)?\s+(?:set|split|data)\b|训练集|验证集|测试集/i,
      )?.[0]
      ?.toLowerCase() ?? '';
  const model = text.match(
    /(?:model|method|group|cohort|模型|方法|组别|实验组|对照组)\s*([A-Z0-9][\w-]{0,18})\b/i,
  );
  const label =
    model &&
    !/^(?:is|was|has|achiev\w*|with|on|of|in|score|accuracy|attain\w*|reach\w*|yields?|obtains?|reports?|records?|establish\w*)$/i.test(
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
  return [label || named, task, split, cohort].filter(Boolean).join(' · ');
}

function prose(sentence: string, line: string, place: Place, push: (o: Observation) => void) {
  if (
    !sentence ||
    /(?:improved? by|between|大约|高于|低于|超过|约为|compared (?:with|to)|\bvs\.?\s|respectively|baseline|置信区间|分别|相比|对比|区间|下降|降低|提升了|±|[<>≈≥≤])/i.test(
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
    const post = right.match(
      /^\s*(?:score\s*)?(?:(?:of|is|was|reaches|reached|equals|stands at|achieves|为|达到|达|是|共|约为|[:=：])\s*){0,2}(\d+(?:\.\d+)?)\s*(%|ms\b|s\b|秒|毫秒)?/i,
    );
    const before = left.match(/(?:^|[^\w.+-])(\d+(?:\.\d+)?)\s*(%|ms|s|秒|毫秒)?\s*$/);
    const m = post ?? before;
    if (!m || !line.includes(m[1]!)) continue;
    const numberAt = post
      ? at + match[0].length + post[0].indexOf(m[1]!)
      : before!.index! + before![0].indexOf(m[1]!);
    if (/^(?:,\d|\.\d|\s*(?:±|[-–]\s*\d))/.test(sentence.slice(numberAt + m[1]!.length))) continue;
    const value = m[1]!,
      unit = m[2] ?? '';
    if (
      (/BLEU|率|F1|AUC/.test(metric) && Number(value) > 100) ||
      (metric === '延迟' && !unit) ||
      (metric === '样本量' && (unit || !Number.isInteger(Number(value))))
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
    push({ ...place, metric, value, unit, dataset, scope, variant: variantOf(sentence) });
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
        dataset: datasetOf(lines[i] + ' ' + cell.row),
        kind: 'table',
        location: '表 ' + heading[1],
        page,
        anchorLine: cell.line,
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

/** Scan one edition at a time. Locations are review candidates, not verdicts. */
export function scanConsistency(pages: readonly PdfPage[]): ConsistencyReport {
  const rows: Observation[] = [];
  let scanned = 0,
    skipped = 0,
    truncated = false;
  let section = '正文',
    kind: Place['kind'] = 'body';
  const push = (r: Observation) => {
    if (rows.length < 1800) rows.push(r);
    else truncated = true;
  };
  for (const page of pages) {
    if (page.ocrStatus || !page.text.trim()) {
      skipped++;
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
    tableRecords(lines, page, push);
    const tableLines = new Set(page.tableCells?.map((c) => c.line));
    let previous = '';
    for (const raw of lines) {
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
        if (
          !/\d/.test(sentence) ||
          !/(?:bleu|accuracy|precision|recall|F1|AUC|latency|sample size|准确率|精确率|召回率|延迟|样本量)/i.test(
            sentence,
          )
        )
          continue;
        prose(sentence, raw, { kind, location: section, anchorLine: raw, page: page.num }, push);
      }
      previous = /[.?!。；;]$/.test(current) ? '' : (sentences.at(-1) ?? '').trim().slice(-285);
    }
  }
  const scopes = new Map<string, Observation[]>();
  for (const row of rows) {
    const key = JSON.stringify([row.metric, row.scope, row.dataset, row.unit]);
    const list = scopes.get(key) ?? [];
    list.push(row);
    scopes.set(key, list);
  }
  const groups: MeasurementGroup[] = [];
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
            Number(t.value) === Number(record.value),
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
      const independent =
        new Set(list.map((r) => r.kind + '/' + r.location + '/' + r.page)).size > 1;
      const differs = independent && new Set(list.map((r) => Number(r.value))).size > 1;
      if (!independent && list.length > 1) continue;
      groups.push({
        metric: first.metric,
        scope: first.scope,
        dataset: first.dataset,
        variant,
        records: list,
        differs,
      });
    }
  }
  groups.sort(
    (a, b) => Number(b.differs) - Number(a.differs) || b.records.length - a.records.length,
  );
  return { groups, scanned, skipped, truncated };
}
