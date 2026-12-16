import type { BenchmarkPage } from './benchmark-records';
import type { MeasurementGroup, Observation } from './consistency';
import { compareRecords } from './measurement-context';

const pair = /^(?:EM\/F1|F1\/EM)$/i;
const twice =
  /\b(?:(?:two|2)(?: successive)? (?:steps|stages|rounds) of distillation|(?:a )?(?:second|another|additional) (?:step|stage|round) of distillation|double distillation|distilled twice)\b/i;
const split = (text: string) => {
  const dev = /\b(?:dev|development|validation)\b/i.test(text);
  const test = /\btest\b/i.test(text);
  return dev === test ? '' : dev ? '验证集' : '测试集';
};

interface ScoreRow {
  task: string;
  version: string;
  name: string;
  tag?: string;
  double: boolean;
  order: string[];
  split: string;
  table: string;
  line: string;
  page: number;
  scores: string[];
}

// A dash touching the first score can denote an empty preceding column. Only
// accept that reading when it accounts for every header and both subscores.
function rows({ lines, num }: BenchmarkPage, i: number): ScoreRow[] {
  const tasks = lines[i]!.split(/\s+/).slice(1);
  const labels = lines[i + 1]!.replace(/\s*\/\s*/g, '/')
    .split(/\s+/)
    .map((s) => s.replace(/[()]/g, ''));
  if (tasks.length !== labels.length || !labels.some((s) => pair.test(s))) return [];
  const before = lines.slice(Math.max(0, i - 10), i);
  const start = before.findLastIndex((s) => /^(?:Table|Figure)\s+\d+/i.test(s));
  if (start < 0) return [];
  const caption = before
    .slice(start)
    .join(' ')
    .replace(/- /g, '')
    .replace(/\s*\/\s*/g, '/');
  const table = caption.match(/^Table\s+(\d+)\s*[:.]/i)?.[1];
  if (!table) return [];
  const notes = [...caption.matchAll(/\b([\w-]+)(?:\s+v?(\d+\.\d+))?\s*\(([^()]+)\)/gi)];
  const legends = [...caption.matchAll(/\b([A-Za-z][\w-]*)\s*:\s*([^.]{1,120})/g)];
  const out: ScoreRow[] = [];
  for (const line of lines.slice(i + 2, i + 42)) {
    const row = line.match(
      /^([A-Za-z][\w-]*(?:\s+[A-Za-z][\w-]*){0,3})(?:\s+\(([\w-]+)\))?\s+([\d./\s–—-]+)$/,
    );
    if (!row) break;
    const data = row[3]!
      .replace(/\s*\/\s*/g, '/')
      .replace(/(^|\s)([-–—])(?=\d)/g, '$1$2 ')
      .split(/\s+/);
    if (
      data.length !== tasks.length ||
      !data.every(
        (v, k) =>
          /^[-–—]+$/.test(v) ||
          (v.split('/').length === labels[k]!.split('/').length &&
            v.split('/').every((n) => /^\d{1,3}(?:\.\d+)?$/.test(n) && +n <= 100)),
      )
    )
      continue;
    for (const [col, task] of tasks.entries()) {
      const label = labels[col]!;
      if (
        !pair.test(label) ||
        !data[col]!.includes('/') ||
        tasks.indexOf(task) !== tasks.lastIndexOf(task)
      )
        continue;
      const matching = notes.filter((m) => m[1] === task);
      if (matching.length !== 1) continue;
      const note = matching[0]!;
      if (!note[3]!.toUpperCase().includes(label.toUpperCase())) continue;
      const tag = row[2];
      const legend = legends.find((m) => m[1] === tag);
      out.push({
        task,
        version: note[2] ?? '',
        name: row[1]!,
        tag,
        double: !!legend && twice.test(legend[2]!),
        order: label.toUpperCase().split('/'),
        split: split(note[3]!),
        table,
        line,
        page: num,
        scores: data[col]!.split('/'),
      });
    }
  }
  return out;
}

// A floating table can precede a paragraph continued from the previous page.
// Bound the carry to one adjacent, readable page and an unfinished sentence.
// Do not borrow a dataset or model across a section boundary.
const section =
  /^\d+(?:\.\d+)*\s+(?!(?:EM|F1)\b)[A-Z]|^(?:Introduction|Results|Discussion|Conclusion|References)$/i;
const tableRow = /^(?:Table|Figure)\s+\d+|\s[-+−]?\d+\.\d+(?:\s*\/\s*\d+(?:\.\d+)?)?$/;
function context(page: BenchmarkPage, previous: BenchmarkPage | undefined, index: number) {
  const lines = page.lines.slice(Math.max(0, index - 15), index);
  const boundary = lines.findLastIndex((s) => section.test(s) || tableRow.test(s));
  const local = lines
    .slice(boundary + 1)
    .slice(-4)
    .concat(page.lines[index]!);
  const excerpt = local.join(' ').replace(/- /g, '');
  let continued = false;
  if (
    index < 16 &&
    previous &&
    previous.num + 1 === page.num &&
    !lines.some((s) => section.test(s))
  ) {
    const tail = previous.lines.slice(-6).filter((s) => !/^\d+(?:$|\s+(?:We |https?:))/i.test(s));
    if (tail.length && !/[.!?]$/.test(tail.at(-1)!) && /^[a-z]/.test(local[0]!)) {
      const end = tail.findLastIndex((s) => section.test(s) || tableRow.test(s));
      const preceding = tail.slice(end + 1).slice(-3);
      continued = preceding.length > 0;
      local.unshift(...preceding);
    }
  }
  return { text: local.join(' ').replace(/- /g, ''), excerpt, continued };
}

function matches(r: ScoreRow, text: string) {
  const words = text.split(/[^\w-]+/);
  if (!words.includes(r.task) || !(' ' + words.join(' ') + ' ').includes(' ' + r.name + ' '))
    return false;
  for (const m of text.matchAll(/\b([\w-]+)\s+v?(\d+\.\d+)\b/g))
    if (m[1] === r.task && m[2] !== r.version) return false;
  // An explicit change of task or tagged variant overrides the nearby setup.
  const target = [...text.matchAll(/\b[Oo]n (?:the )?([A-Z][\w-]+)/g)].at(-1)?.[1];
  if (target && target !== r.task) return false;
  if (r.tag && text.includes(r.name + ' (') && !text.includes(r.name + ' (' + r.tag + ')'))
    return false;
  if (/\b(?:without|no|not)\b[^.]{0,40}\bdistillation\b/i.test(text)) return false;
  if (twice.test(text)) return r.double;
  return r.tag ? text.includes(r.name + ' (' + r.tag + ')') : !text.includes(r.name + ' (');
}

export function pairedScoreLinks(pages: BenchmarkPage[]): MeasurementGroup[] {
  const candidates = pages.flatMap((page) =>
    page.lines.flatMap((s, i) =>
      /^(?:Model|System|Method)s?\s+/i.test(s) &&
      /(?:EM|F1)\s*\/\s*(?:F1|EM)/i.test(page.lines[i + 1] ?? '')
        ? rows(page, i)
        : [],
    ),
  );
  if (!candidates.length) return [];
  const result: MeasurementGroup[] = [];
  for (const [p, page] of pages.entries()) {
    for (const [i, anchorLine] of page.lines.entries()) {
      if (/^(?:References|Bibliography)$/i.test(anchorLine)) break;
      for (const m of anchorLine.matchAll(
        /(?<![\w+./-])(\d{1,3}(?:\.\d+)?)\s+(F1|EM)\b|\b(F1|EM)(?: score)?\s+(?:of|is|was|=|:)\s+(\d{1,3}(?:\.\d+)?)(?![\d%/]|\.\d)/gi,
      )) {
        const metric = (m[2] ?? m[3]!).toUpperCase();
        const value = m[1] ?? m[4]!;
        const { text, excerpt, continued } = context(page, pages[p - 1], i);
        const preceding = text.slice(0, text.lastIndexOf(m[0]));
        if (
          +value > 100 ||
          /(?:improv\w*|gain|by|within|above|below|increase)\s+(?:of\s+)?$/i.test(preceding) ||
          /^\s*(?:points?\s+)?(?:behind|above|below|higher|lower|improvement|gain)/i.test(
            anchorLine.slice(m.index! + m[0].length),
          )
        )
          continue;
        const hits = candidates.filter((r) => matches(r, text));
        if (hits.length !== 1) continue;
        const r = hits[0]!;
        const col = r.order.indexOf(metric);
        const dataset = [r.task, r.version].filter(Boolean).join(' ');
        const variant = r.name + (r.tag ? ' (' + r.tag + ')' : '');
        const common = { dataset, metric, scope: r.double ? '二次蒸馏' : '', variant };
        const bodySplit = split(text);
        const records: Observation[] = [
          {
            ...common,
            kind: 'table',
            page: r.page,
            anchorLine: r.line,
            location: '表 ' + r.table,
            unit: '',
            value: r.scores[col]!,
            conditions: r.split ? { 数据划分: r.split } : {},
            tablePosition:
              variant + ' × ' + r.task + ' · ' + r.order.join('/') + ' 第 ' + (col + 1) + ' 项',
          },
          {
            ...common,
            kind: 'body',
            page: page.num,
            anchorLine,
            excerpt,
            location: continued ? '正文续段' : '正文',
            unit: '',
            value,
            ambiguity: !r.split && !bodySplit ? '缺少可确认的数据划分' : undefined,
            conditions: bodySplit ? { 数据划分: bodySplit } : {},
          },
        ];
        result.push(
          ...compareRecords({
            ...common,
            records,
            differs: false,
            attribution:
              (continued ? '模型和任务见第 ' + (page.num - 1) + ' 页末的上文。' : '') +
              (r.double ? '表注中 ' + r.tag + ' 表示追加一次蒸馏。' : '') +
              '按 ' +
              r.order.join('/') +
              ' 顺序读取 ' +
              metric +
              '，请复核数据划分。',
          }),
        );
      }
    }
  }
  return result;
}
