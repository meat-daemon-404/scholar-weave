import type { BenchmarkPage } from './benchmark-records';
import type { MeasurementGroup, Observation } from './consistency';
import { compareRecords } from './measurement-context';

type Source = Pick<
  Observation,
  'page' | 'anchorLine' | 'kind' | 'value' | 'location' | 'tablePosition' | 'excerpt'
>;
type Subject = Pick<Observation, 'dataset' | 'metric' | 'scope' | 'variant'>;

function link(subject: Subject, table: Source, claims: Source[], attribution: string) {
  const records = [...claims, table].map((s) => ({ ...subject, ...s, unit: '' }));
  return compareRecords({ ...subject, records, differs: false, attribution });
}

const year = (text: string) => text.match(/\bWMT\s*[-’']?\s*(?:20)?(\d{2})\b/i)?.[1];

// A one-column table may be followed by its caption, then prose that names
// the table instead of repeating the language pair. Do not treat a gain as a
// second absolute score or select the highest-scoring system by default.
function translation(
  page: BenchmarkPage,
  i: number,
  first: BenchmarkPage | undefined,
  direction: (s: string) => string,
) {
  const { lines, num } = page;
  const rows = lines.slice(i + 1, i + 32);
  const end = rows.findIndex((s) => /^Table\s+\d+[.:]/i.test(s));
  if (end < 1) return [];
  const label = rows[end]!.match(/^Table\s+(\d+)/i)![1]!;
  const caption = rows
    .slice(end, end + 4)
    .join(' ')
    .split(/\.\s/)[0]!;
  const scope = direction(caption);
  const task = year(caption);
  if (!scope || !task || !/\bBLEU\b/i.test(caption)) return [];
  const test = caption.match(/\bnewstest(20\d\d)\b/i);
  if (test && test[1]!.slice(-2) !== task) return [];
  const own = rows.slice(0, end).filter((s) => /^Our (?:\w+ )?ensemble\b/i.test(s));
  if (own.length !== 1) return [];
  const anchorLine = own[0]!;
  const row = anchorLine.match(/^(.{1,100}?)\s+(\d+(?:\.\d+)?)$/);
  if (!row || +row[2]! > 100 || /\s\d+(?:\.\d+)?$/.test(row[1]!)) return [];
  const variant = row[1]!;
  const value = row[2]!;
  const table: Source = {
    page: num,
    kind: 'table',
    location: '表 ' + label,
    anchorLine,
    value,
    tablePosition:
      variant +
      ' × ' +
      (caption.match(/\b(?:NIST|tokenized|case-sensitive)\s+BLEU\b/i)?.[0] ?? 'BLEU'),
  };
  const claims: Source[] = [];
  function collect(input: string[], kind: 'abstract' | 'body') {
    for (const [index, line] of input.entries()) {
      const text = input
        .slice(Math.max(0, index - 6), index + 1)
        .join(' ')
        .replace(/- /g, '')
        .split(/\.\s/)
        .at(-1)!;
      const score = text.match(
        /\b(?:of|with|achieves?|reaches?|attains?)\s+(\d+(?:\.\d+)?)\s+BLEU\b/i,
      )?.[1];
      if (
        !score ||
        +score !== +value ||
        !line.includes(score) ||
        /\b(?:gain|improvement|increase|drop)\b/i.test(text.split(score)[0]!)
      )
        continue;
      if (kind === 'abstract') {
        if (year(text) !== task || direction(text) !== scope || !/\bour ensemble\b/i.test(text))
          continue;
      } else if (
        text.match(/\bTable\s+(\d+)/i)?.[1] !== label ||
        (direction(text) && direction(text) !== scope) ||
        (year(text) && year(text) !== task) ||
        !/\bour (?:best )?(?:ensemble|system|model)\b/i.test(text)
      )
        continue;
      claims.push({
        kind,
        page: kind === 'abstract' ? 1 : num,
        value: score,
        anchorLine: line,
        excerpt: text,
        location: kind === 'abstract' ? '摘要' : '正文',
      });
    }
  }
  const start = first?.lines.findIndex((s) => /^Abstract\s*:?$/i.test(s)) ?? -1;
  if (first && start >= 0) {
    const abstract = first.lines.slice(start + 1, start + 75);
    const stop = abstract.findIndex((s) => /^(?:\d+\.?\s+)?Introduction\b/i.test(s));
    collect(stop < 0 ? abstract : abstract.slice(0, stop), 'abstract');
  }
  const afterCaption = i + end + 2;
  collect(lines.slice(afterCaption, afterCaption + 15), 'body');
  if (!claims.length || new Set(claims.map((c) => c.kind)).size !== claims.length) return [];
  return link(
    { dataset: 'WMT 20' + task, metric: 'BLEU', scope, variant },
    table,
    claims,
    '表 ' +
      label +
      ' 的作者集成行与所列原文同值。' +
      (test ? '表注指定 ' + test[0] + '。' : '') +
      '请核对集成配置和评分方式。',
  );
}

// In "Task test (subgroup A/subgroup B)" the aggregate is the unparenthesized
// value. A same-value hit only counts inside a named task/split and row group.
function aggregate({ lines, num }: BenchmarkPage, i: number) {
  const header = lines[i]!;
  const group = header.match(/\b([\w-]+)\s+(test|dev)\s+\(([\w-]+\/[\w-]+)\)$/i);
  if (!group) return [];
  const [column, task, split] = group;
  const count = [...header.matchAll(/\b(?:test|dev)\b/gi)].length;
  const before = lines.slice(Math.max(0, i - 18), i);
  const claims = before.flatMap((line, k) =>
    [
      ...line.matchAll(
        /\b([\w-]+)\s+(test|dev)\s+accuracy (?:of|is|was)\s+(\d+(?:\.\d+)?)(?![\d%]|\.\d)/gi,
      ),
    ]
      .filter((m) => m[1] === task && m[2]!.toLowerCase() === split!.toLowerCase() && +m[3]! <= 100)
      .map((m) => ({
        line,
        value: m[3]!,
        context: before
          .slice(Math.max(0, k - 3), k)
          .concat(line.slice(0, m.index))
          .join(' ')
          .replace(/- /g, '')
          .split(/\.\s/)
          .at(-1)!,
      })),
  );
  if (claims.length !== 1) return [];
  const { line, value, context } = claims[0]!;
  let mode = '',
    label = '';
  const hits: { source: Source; variant: string }[] = [];
  for (const row of lines.slice(i + 1, i + 50)) {
    const caption = row.match(/^Table\s+(\d+)[.:]/i);
    if (caption) {
      if (row.split(/[^\w-]+/).includes(task!)) label = caption[1]!;
      break;
    }
    if (/^Single[- ]models?\b/i.test(row)) mode = '单模型';
    if (/^Ensembles?\b/i.test(row)) mode = '集成';
    const data = row.match(
      /^(([A-Za-z][\w-]*)(?: \([^)]+\))?) ((?:\d+(?:\.\d+)?\/\d+(?:\.\d+)? )*)(\d+(?:\.\d+)?) \(\d+(?:\.\d+)?\/\d+(?:\.\d+)?\)$/,
    );
    if (
      !mode ||
      !data ||
      !context.split(/[^\w-]+/).includes(data[2]!) ||
      +data[4]! !== +value ||
      data[3]!.split(' ').length !== count
    )
      continue;
    const variant = mode + ' · ' + data[1];
    hits.push({
      variant,
      source: {
        page: num,
        anchorLine: row,
        kind: 'table',
        value: data[4]!,
        location: '',
        tablePosition: variant + ' × ' + column + ' 整体',
      },
    });
  }
  if (!label || hits.length !== 1) return [];
  const { source: hit, variant } = hits[0]!;
  hit.location = '表 ' + label;
  const claim: Source = {
    page: num,
    anchorLine: line,
    kind: 'body',
    value,
    location: '正文',
    excerpt: line.slice(line.indexOf(task!)),
  };
  return link(
    {
      dataset: task!,
      scope: /test/i.test(split!) ? '测试集' : '验证集',
      metric: '准确率',
      variant,
    },
    hit,
    [claim],
    '正文明确任务和划分，表中该模型仅一行整体分数相符。括号内是分组结果，请核对推理配置。',
  );
}

// Align within a complete header block, bounded by its own Score/Average pair.
// Missing labels in earlier blocks (e.g. a title spanning EM and F1) must not
// shift the requested subtask into a neighboring metric.
function subtaskColumn(tasks: string[], metrics: string[], task: string, metric: string) {
  const starts = (labels: string[], label: string) =>
    labels.flatMap((s, i) => (s === label ? [i] : []));
  const groups = starts(tasks, 'Score'),
    columns = starts(metrics, 'Average');
  if (groups.length !== columns.length) return;
  const hits: number[] = [];
  for (const [i, begin] of (groups.length ? groups : [0]).entries()) {
    const names = tasks.slice(begin, groups[i + 1]);
    const start = columns[i] ?? 0;
    const measures = metrics.slice(start, columns[i + 1]);
    if (names.length !== measures.length) {
      if (names.includes(task)) return;
      continue;
    }
    names.forEach((name, k) => {
      if (name === task && measures[k] === metric) hits.push(start + k);
    });
  }
  return hits.length === 1 ? hits[0] : undefined;
}

type BaselineClaim = { source: Source; task: string; metric: string; deviation?: string };
function baselineClaims(pages: BenchmarkPage[]) {
  const claims = new Map<string, BaselineClaim[]>();
  for (const { lines, num } of pages) {
    for (const [k, line] of lines.entries()) {
      if (/^(?:References|Bibliography)$/i.test(line)) break;
      if (!/\d/.test(line)) continue;
      const sentence = lines.slice(Math.max(0, k - 2), k + 1).join(' ');
      if (!/\b(?:average|mean)\b/i.test(sentence)) continue;
      const text = sentence + ' ' + lines.slice(k + 1, k + 3).join(' ');
      const claim = text.match(
        /\bon ([\w-]+) (?:our |the )?baseline(?: model)? (?:had|has|achieved|reported) an? (?:average|mean) (F1|EM)(?: score)? of (\d+(?:\.\d+)?)(?![\d%]|\.\d)([^()]{0,85})\((?:see )?Table (\d+)\)/i,
      );
      if (!claim || +claim[3]! > 100) continue;
      const scoreAt = claim.index! + claim[0].indexOf(' ' + claim[3]!) + 1;
      if (scoreAt < sentence.length - line.length || scoreAt + claim[3]!.length > sentence.length)
        continue;
      const table = claim[5]!;
      const matches = claims.get(table) ?? [];
      matches.push({
        task: claim[1]!,
        metric: claim[2]!.toUpperCase(),
        source: {
          page: num,
          kind: 'body',
          value: claim[3]!,
          location: '正文',
          anchorLine: line,
          excerpt: claim[0],
        },
        deviation: claim[4]!.match(/standard deviation of (\d+(?:\.\d+)?)/i)?.[1],
      });
      claims.set(table, matches);
    }
  }
  return claims;
}

function baseline({ lines, num }: BenchmarkPage, i: number, claims: Map<string, BaselineClaim[]>) {
  const tasks = lines[i - 1]?.split(/\s+/);
  if (!tasks) return [];
  const metrics = lines[i]!.split(/\s+/).slice(2);
  const body = lines.slice(i + 1, i + 121);
  const end = body.findIndex((s) => /^Table \d+[.:]/i.test(s));
  if (end < 1) return [];
  const table = body[end]!.match(/^Table (\d+)/i)![1]!;
  const rowLabel = /^\d+\s+[⋆★*]?\s*(Baseline (?:average|mean))\s+/i;
  const average = body.slice(0, end).filter((s) => rowLabel.test(s));
  if (average.length !== 1) return [];
  const anchorLine = average[0]!;
  const row = anchorLine.match(rowLabel)!;
  const values = anchorLine.slice(row[0].length).split(/\s+/);
  if (values.length !== metrics.length || !values.every((s) => /^\d+(?:\.\d+)?$/.test(s)))
    return [];
  const groups: MeasurementGroup[] = [];
  for (const { task, metric, source, deviation: sd } of claims.get(table) ?? []) {
    const col = subtaskColumn(tasks, metrics, task, metric);
    if (col === undefined || +values[col]! > 100) continue;
    const variant = '基线模型';
    const tableSource: Source = {
      page: num,
      kind: 'table',
      value: values[col]!,
      location: '表 ' + table,
      anchorLine,
      tablePosition: row[1] + ' × ' + task + ' · ' + metric + '（第 ' + (col + 1) + ' 个得分列）',
    };
    groups.push(
      ...link(
        { dataset: task, metric, scope: '平均值', variant },
        tableSource,
        [source],
        '正文引用表 ' +
          table +
          '，按任务和指标两层表头定位基线均值。' +
          (sd ? '正文中的 ' + sd + ' 是标准差。' : ''),
      ),
    );
  }
  return groups;
}

export function benchmarkColumns(pages: BenchmarkPage[], direction?: (text: string) => string) {
  const first = pages.find((p) => p.num === 1);
  let claims: Map<string, BaselineClaim[]> | undefined;
  const groups: MeasurementGroup[] = [];
  for (const page of pages) {
    for (const [i, line] of page.lines.entries()) {
      if (direction && /^(?:System|Model|Method)\s+BLEU$/i.test(line))
        groups.push(...translation(page, i, first, direction));
      if (/^Models?\s+.+\b(?:test|dev)\s+\(/i.test(line)) groups.push(...aggregate(page, i));
      if (/^Table Experiment\s+/i.test(line)) {
        claims ??= baselineClaims(pages);
        groups.push(...baseline(page, i, claims));
      }
    }
  }
  return groups;
}
