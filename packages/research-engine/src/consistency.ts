import { benchmarkLinks } from './benchmark-records';
import {
  claimContext,
  compareRecords,
  conditions,
  corpusName,
  tableAxis,
  namedModel,
  numericValue,
} from './measurement-context';
import { trailingCaptions, type PdfPage } from './pdf-dedup';

export interface Observation {
  /** More than one plausible experiment owns this value. Never normalize it. */
  ambiguity?: string;
  conditions?: Record<string, string>;
  paragraph?: number;
  tablePosition?: string;
  /** Literal text, minus the unit, retained for exact PDF search and display. */
  value: string;
  unit: string;
  page: number;
  anchorLine: string;
  wrappedLines?: string[];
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
  const corpus = text.match(corpusName);
  if (corpus) return corpus[0].toUpperCase().replace(/[- ]/g, '');
  const named = text.match(
    /\b(?:on|using|from)\s+(?:the\s+)?([A-Z][\w-]{1,28})\s+(?:corpus|dataset)\b|\b(?:dataset|corpus)\s+([A-Z][\w-]{0,28})\b/,
  );
  return (named?.[1] ?? named?.[2] ?? '').toUpperCase();
}

function variantOf(text: string) {
  const model = text.match(namedModel);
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
  if (/AUC|AU(?:ROC|PRC?)/i.test(metric)) return 'AUC';
  if (/rmse|均方根误差/i.test(metric)) return 'RMSE';
  if (/throughput|吞吐量/i.test(metric)) return '吞吐量';
  if (/parameters?|参数量/i.test(metric)) return '参数量';
  if (/training (?:time|took|lasted)|训练耗时/i.test(metric)) return '训练耗时';
  return '样本量';
}

type Place = Pick<Observation, 'page' | 'location' | 'kind' | 'paragraph'>;
const measure =
  /\b(?:RMSE|throughput|training (?:time|took|lasted)|parameters?(?=\s*(?:[=:]\s*\d|[.,;]|$))|BLEU|accuracy|precision|recall|F1(?:[- ]score)?|(?:ROC|PR)[- ]?AUC|AUC(?:[- ]?(?:ROC|PR))?|AU(?:ROC|PRC?)|latency|sample size|(?<!sample )(?:included|enrolled|recruited|screened)(?=\s+\d[\d,]*\s+(?:(?:adult|pediatric|elderly)\s+)?(?:patients?|participants?|subjects?|individuals?|children|adults?)\b)|(?:final |analytic(?:al)? |final analytic(?:al)? )sample(?= (?:comprised|consisted of|included|contained|was|of)\b)|n(?=\s*=\s*\d+[,\d]*\s*\)))\b|(?:纳入|入组|招募|筛查|完成随访)(?=\s*(?:了|共)?\s*\d[\d,]*\s*(?:名|例|位|人)(?:患者|受试者|参与者|志愿者|儿童|成人|病人|(?=[，。；\s]|$)))|准确率|精确率|召回率|延迟|样本量|均方根误差|吞吐量|参数量|训练耗时|(?:训练集|验证集|测试集)(?=\s*(?:包含|共有|含有)\s*\d[\d,]*\s*(?:个|条|份)?样本)/gi;

// Keep subjects when explicitly named. Reject multi-experiment comparisons
// rather than merging two conditions just because they share the same unit.
function subject(text: string) {
  // Lowercase verbs in "the model achieved" and "the cohort comprised"
  // are not model identifiers. Keep the original case until after matching.
  const label =
    text
      .match(
        /\b(?:[Mm]odel|[Mm]ethod|[Gg]roup|[Cc]ohort|[Cc]lassifier|[Dd]etector)\s+(?!(?:AUC|ROC|F1|BLEU|Accuracy|Precision|Recall|Latency)\b)[A-Z0-9][\w-]{0,18}\b|(?:模型|方法|组别|实验组|对照组)\s*[A-Z0-9][\w-]{0,18}\b/,
      )?.[0]
      .toLowerCase() ?? '';
  const named =
    text.match(namedModel)?.[0]?.toLowerCase() ??
    text.match(/实验组|对照组|治疗组|控制组|第[一二三四五\d]+组/)?.[0] ??
    '';
  const task = text.match(/\b([A-Z][A-Z0-9-]{1,15})\s+(?:task|benchmark|evaluation)\b/)?.[1] ?? '';
  const cohort = text.match(/(?:\d+\s*(?:hours?|days?|months?|小时|天|个月))\b/i)?.[0] ?? '';
  const canonical = label.replace(/^模型\s*/, 'model ').replace(/^方法\s*/, 'method ');
  const historical =
    /\b(?:then state-of-the-art|(?:previous|prior|earlier) (?:work|studies|research) reported|original paper reported)\b|既有研究报告|先前研究报道/i.test(
      text,
    );
  return [historical ? '既有研究' : '', canonical || named, task, cohort]
    .filter(Boolean)
    .join(' · ');
}

const number = String.raw`((?:\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)(?:[eE][+-]?\d{1,3})?)(?![eE][+-]?\d)`;
const unit = String.raw`(%|％|per\s?cent\b|(?:milli|micro)?seconds?\b|(?:m|u|μ|µ)?s(?:ecs?)?\b|minutes?\b|hours?\b|hrs?\b|小时|samples?\s*(?:\/s\b|per second\b)|(?:images?|tokens?)\/s\b|样本\/秒|(?:million|billion|[mb])(?=\s*(?:parameters?\b|$))|百万|十亿|亿|万|毫秒|微秒|秒钟?|分钟)?`;
const following = new RegExp(
  String.raw`^\s*(?:(?:score|[得分数值]{1,2}|@\s*\d+\b|[的在]?\s*第?\s*\d{1,2}(?:\.\d+)?\s*百分位(?:数|处)?)\s*)?` +
    String.raw`(?:(?:across|over)\s+(?:\d+|two|three|four|five|ten)\s+(?:runs?|trials?)\s+)?(?:(?:of|on|for|from)\s+(?:[a-z][\w-]*\s+){1,12}?(?=(?:of|at|is|was|reaches|reached|equals|stands at|achieves|[:=])\s*\d))?` +
    String.raw`(?:(?:of|at|is|was|reaches|reached|equals|stands at|achieves|comprised|included|contained|consisted of|了|包含|共有|含有|(?:最终)?(?:确定)?为|达到|可达|达|是|共|(?:缩短|延长|提高|上升|增加|降|下降|降低)\s*(?:到|至)|[:=：])\s*){0,2}` +
    number +
    String.raw`\s*` +
    unit,
  'i',
);
const preceding = new RegExp(
  String.raw`(?:^|[^\w.,+-])` +
    number +
    String.raw`\s*` +
    unit +
    String.raw`\s*(?:的\s*)?(?:(?:实体|字符|词|句子?|文档|事件|片段|样本)级|(?:entity|token|word|sentence|document)[- ]level)?\s*$`,
  'i',
);

function prose(
  sentence: string,
  antecedent: string,
  place: Place,
  anchorAt: (at: number, length: number) => string[],
  push: (o: Observation) => void,
) {
  if (!/\d/.test(sentence)) return;
  const metrics = Array.from(sentence.matchAll(measure));
  if (!metrics.length) return;
  // A target, denial or one-sided bound is not an observed point estimate.
  // Keep the source readable, but never pass these values to the draft as results.
  if (
    /\b(?:(?:did|does|do|could|can|was|were|is|has|have)\s+not|never|failed to|didn't|couldn't)\s+(?:achiev\w*|reach\w*|attain\w*|obtain\w*|yield\w*|exceed\w*|report\w*|equal\w*)\b|\b(?:target|desired|expected|planned|required|minimum required)\s+(?:(?:test|validation|training|macro|micro)\s+)?(?:accuracy|precision|recall|f1|auc|bleu|latency)\b|(?:目标|预期|期望)(?:测试|验证)?(?:准确率|精确率|召回率|延迟)/i.test(
      sentence,
    )
  )
    return;
  // A change measured in points is not a score. Reject both word orders,
  // including a split across PDF lines (e.g. "0.2 accuracy points").
  if (
    /\b(?:accuracy|precision|recall|F1|percentage)\s+points?\b|(?:提高|提升|降低|增长|下降|增加|减少|领先|落后)(?:了)?\s*\d+(?:\.\d+)?\s*个?百分点|\b(?:advantage|edge|gain|increase|reduction)\s+of\b/i.test(
      sentence,
    )
  )
    return;
  if (
    /(?:improved? by|between\s+\d|大约|高于|低于|超过|约为|compared (?:with|to)|\bvs\.?\s|respectively|置信区间|分别|相比|对比|区间|下降|降低|提升了|±|[<>≈≥≤])/i.test(
      sentence,
    ) ||
    (/\bbaseline\b/i.test(sentence) &&
      !/\bbaseline (?:survey|visit|assessment|wave|cohort|sample)\b/i.test(sentence))
  )
    return;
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

  // Only the immediately preceding, non-numeric-claim sentence may provide
  // missing context. An earlier result is never a subject for the next score.
  const previous = /\d/.test(antecedent) && antecedent.match(measure) ? '' : antecedent;
  for (const match of metrics) {
    const at = match.index!;
    const metric = mention(match[0]);
    const left = sentence.slice(0, at),
      right = sentence.slice(at + match[0].length);
    if (
      metric === '样本量' &&
      /^(?:included|enrolled|recruited|screened|纳入|入组|招募|筛查|完成随访)$/i.test(match[0]) &&
      /(?:\b(?:not|never|excluded|planned|target|aimed to)\b|未(?:曾)?$|拟$|计划|排除)/i.test(left)
    )
      continue;
    const post = metric === 'BLEU' && /^\s+on\b/i.test(right) ? null : right.match(following);
    const before = left.match(preceding);
    const m = post ?? before;
    if (!m) continue;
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
    const value = m[1]!,
      unit = m[2] ?? '';
    if (!Number.isFinite(numericValue(value)) || (/[eE]/.test(value) && numericValue(value) === 0))
      continue;
    if (
      metric === '吞吐量' &&
      !/^(?:(?:samples?|images?|tokens?)(?:\/s| per second)|样本\/秒)$/i.test(unit)
    )
      continue;
    if (metric === '训练耗时' && !unit) continue;
    if (
      metric === '参数量' &&
      ((!unit && !Number.isSafeInteger(numericValue(value))) ||
        (unit && !/^(?:million|billion|M|B|百万|十亿|亿|万)$/.test(unit)))
    )
      continue;
    if (
      metric === '样本量' &&
      /^(?:训练集|验证集|测试集)$/.test(match[0]) &&
      numericValue(value) < 1
    )
      continue;
    const originals = anchorAt(numberAt, value.length);
    const anchorLine = originals[0]!;
    if (!originals.join('').includes(value)) continue;
    // A range, comparison, relative gain or confidence interval is not an
    // absolute measurement. Test both ends, including units inside the range.
    const prefix = sentence.slice(0, numberAt);
    const suffix = sentence.slice(numberAt + value.length);
    // Bounds qualify their own quantity. A later limit on training cost
    // must not erase a measured score from the same sentence.
    if (
      /(?:\b(?:at least|at most|no more than|no less than|above|below|greater than|less than|target of)|并非|未达到?|没有达到|未取得|并未达到|不低于|不高于|至少|至多|目标为|期望为)\s*$/i.test(
        prefix,
      )
    )
      continue;
    if (/^\s+\d+(?:\.\d+)?\s*(?:%|％|[。,.]|$)/.test(suffix) || /(?:^|[^\w])\d\s+$/.test(prefix))
      continue;
    if (
      /^(?:,\d|\.\d|\s*(?:±|[-–—~～]\s*\d))/.test(suffix) ||
      /\d\s*(?:[%％]|ms|秒)?\s*(?:to|[-–—~～至]|or|或|、)\s*$/i.test(prefix) ||
      /(?:\babout|\baround|\bmore than|\bless than|\bat (?:least|most)|\bup to|大约|约|不足|[+−])\s*$/i.test(
        prefix,
      )
    )
      continue;
    if (
      (/^(?:BLEU|准确率|精确率|召回率|F1|AUC)$/.test(metric) && numericValue(value) > 100) ||
      (metric === '延迟' && !unit) ||
      (metric === '样本量' && (unit || !Number.isSafeInteger(numericValue(value))))
    )
      continue;
    if (
      !post &&
      /(?:\bWSJ|\bsection|\btable|over|by|increase(?: of)?|improvement(?: of)?|gain(?: of)?|超过|提高)\s*$/i.test(
        prefix,
      )
    )
      continue;
    if (
      post &&
      /^\s*(?:\+\s*\/\s*[-−]|[-–—~～]\s*\d|(?:to|and|or)\s+\d|(?:higher|lower|better|worse) than|(?:points?\s+)?(?:gain|increase|improvement|decrease|drop)\b|或|至|、)/i.test(
        right.slice(post[0].length),
      )
    )
      continue;
    if (
      /^n$/i.test(match[0]) &&
      !/participants|patients|enroll|sample|subjects|cohort|受试|样本/i.test(sentence)
    )
      continue;
    // A trailing comparison or training cost qualifies a different claim.
    const claim =
      metric === 'BLEU'
        ? sentence.split(/,\s*(?:outperforming|improving|surpassing)\b|\s+after training\b/i)[0]!
        : sentence.split(
            /,\s*which is (?:still )?[\d.]+% (?:better|worse|higher|lower) than\b/i,
          )[0]!;
    const model = variantOf(claim);
    const dataset = datasetOf(claim);
    const target =
      metric === '训练耗时'
        ? subject(claim.replace(/\d+(?:\.\d+)?\s*(?:hours?|minutes?|小时|分钟)/gi, ''))
        : subject(claim);
    const changes = (a: string, b: string) => a && b && a !== b;
    const changedExperiment =
      changes(model, variantOf(previous)) ||
      changes(target, subject(previous)) ||
      changes(dataset, datasetOf(previous));
    const context = claimContext(
      claim,
      changedExperiment ? '' : previous,
      metric,
      Boolean(model || target),
      Boolean(dataset),
    );
    if (metric === '样本量' && /^(?:训练集|验证集|测试集)$/.test(match[0]))
      context.fields['数据划分'] = match[0];
    const prior = context.antecedent;
    const scope =
      metric === 'BLEU'
        ? direction(claim) || (!claim.match(pair) ? direction(prior) : '')
        : context.unresolvedModel
          ? ''
          : target || subject(prior);
    if (metric === 'BLEU' && !scope) continue;
    if (/^\s*(?:%|％)?\s*(?:F1\s+)?(?:im-?\s*provement|gain|increase|decrease)\b/i.test(suffix))
      continue;
    const excerpt = [prior, sentence].filter(Boolean).join(' ');
    push({
      ...place,
      anchorLine,
      ...(originals.length > 1 ? { wrappedLines: originals } : {}),
      ...(anchorLine === excerpt ? {} : { excerpt }),
      metric,
      value,
      unit,
      dataset: context.unresolvedDataset ? '' : dataset || datasetOf(prior),
      scope,
      variant: context.unresolvedModel ? '' : model || variantOf(prior),
      conditions: context.fields,
      ambiguity: context.ambiguity,
    });
  }
}

// Accept a table column only under a named metric, with an explicit direction
// header. The column position comes from the header, not a known model or score.
function tableRecords(lines: string[], source: PdfPage, push: (o: Observation) => void) {
  const page = source.num;
  // Also remap cached imports parsed before lower captions were supported.
  const lower = trailingCaptions(source.lines ?? []);
  const pageCells = lower.size
    ? source.tableCells?.flatMap((c) => {
        const table = lower.get(c.line);
        return table ? [{ ...c, table }] : [];
      })
    : source.tableCells;
  for (let i = 0; i < lines.length; i++) {
    const heading = lines[i]!.match(/^(?:Table|表)\s*(\d+)\b/i);
    if (!heading) continue;
    const window = lines.slice(i, i + 8);
    const cells = pageCells?.filter((c) => c.table.match(/\d+/)?.[0] === heading[1]) ?? [];
    // Some PDFs have ragged spacing but complete row tokens. Only accept a
    // single, flat, unique metric header with at least two corroborated
    // full-width rows. A gap or duplicate leaf disables this fallback.
    if (!cells.length && !lower.size && source.tableRows?.length) {
      const line = window[1] ?? '';
      const labels = Array.from(
        line.matchAll(/\b(?:Accuracy|Precision|Recall|F1|AUC)\b(?:\s*\(%\))?/gi),
        (m) => m[0],
      );
      if (
        labels.length >= 2 &&
        labels.length <= 6 &&
        new Set(labels.map((label) => label.split(/[ (%]/)[0]!.toLowerCase())).size ===
          labels.length &&
        line === 'Model ' + labels.join(' ')
      ) {
        const complete: string[][] = [];
        for (const raw of lines.slice(i + 2, i + 42)) {
          const parts = source.tableRows.find((r) => r.join(' ') === raw);
          if (!parts) break;
          if (
            parts.length !== labels.length + 1 ||
            !/^(?:Model )?[A-Z][\w-]{1,20}$/.test(parts[0]!) ||
            !parts.slice(1).every((v) => /^\d+(?:\.\d+)?%?$/.test(v))
          ) {
            complete.length = 0;
            break;
          }
          complete.push(parts);
        }
        if (complete.length >= 2 && new Set(complete.map((r) => r[0])).size === complete.length) {
          for (const row of complete)
            labels.forEach((column, j) =>
              cells.push({
                table: heading[0],
                column,
                row: row[0]!,
                slot: j + 1,
                value: row[j + 1]!,
                line: row.join(' '),
              }),
            );
        }
      }
    }
    // Plain text without table geometry still needs one unambiguous value.
    if (!cells.length && !lower.size) {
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
      // Old cached imports only have the occupied cells. Newly parsed pages
      // retain duplicate leaves even if a neighbouring measurement is absent.
      const repeated =
        cell.repeatedColumn ||
        cells.some((c) => c.line === cell.line && c.column === cell.column && c.slot !== cell.slot);
      const column = cell.columnGroup
        ? cell.columnGroup + ' / ' + label
        : repeated
          ? label + '（表头第 ' + (cell.slot + 1) + ' 列）'
          : label;
      const context = conditions(lines[i] + ' ' + cell.row + ' ' + label);
      let dataset = datasetOf(lines[i] + ' ' + cell.row);
      let ambiguity: string | undefined;
      if (repeated) {
        const axis = tableAxis(cell.columnGroup ?? '');
        if (axis.kind === 'split' && (!context['数据划分'] || context['数据划分'] === axis.value))
          context['数据划分'] = axis.value;
        else if (axis.kind === 'corpus' && (!dataset || dataset === axis.value))
          dataset = axis.value;
        else {
          context['指标列'] = column;
          ambiguity = '表中有同名指标列，无法确定正文对应哪一组';
        }
      }
      const namedRow = /^(?:our|google|previous|baseline|pretrained)\s/i.test(cell.row);
      // A bare row label is a model only under an explicit Model header.
      // Preserve the exact line/row for jumping to the original cell.
      const shortModel =
        /^[A-Z][a-z][\w-]{1,17}$/.test(cell.row) &&
        !/^(?:Mean|Average|Baseline|Overall|Total|Test|Train|Dev|Validation|Ours|Best)$/i.test(
          cell.row,
        ) &&
        window.slice(1, 3).some((line) => /^Model\s+/i.test(line));
      const scope = namedRow
          ? cell.row
          : subject(cell.row) || (shortModel ? 'model ' + cell.row.toLowerCase() : ''),
        variant = variantOf(cell.row);
      if (!scope && !variant) continue;
      push({
        metric,
        scope,
        variant,
        value,
        unit,
        conditions: context,
        ambiguity,
        dataset,
        kind: 'table',
        location: '表 ' + heading[1],
        page,
        anchorLine: cell.line,
        tablePosition: cell.row + ' × ' + column,
      });
    }
    if (lower.size) continue;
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
          // Costs and scores can use identical direction labels in either order.
          (c.repeatedColumn
            ? !/^BLEU(?: score[s]?)?$/i.test(c.columnGroup ?? '')
            : c.slot !== unique.indexOf(scope)) ||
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
    // Without coordinates, repeated directions cannot be assigned to a group.
    if (columns.length !== unique.length) continue;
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

type Segment = { raw: string; text: string; pos?: PdfPage['lines'][number] };

// Join visual wraps before recognizing metrics and qualifiers. Character
// offsets point back into the original lines, never into an inferred excerpt.
function scanParagraph(lines: Segment[], place: Place, push: (o: Observation) => void) {
  if (!lines.length) return;
  let text = '';
  const offsets: number[] = [];
  for (const [i, line] of lines.entries()) {
    // Only repair a split decimal on adjacent, left-aligned prose lines.
    // Keep both literal source lines for the PDF overlay and draft return.
    const prev = lines[i - 1]?.pos,
      here = line.pos;
    const decimal =
      prev &&
      here &&
      prev.h &&
      here.h &&
      Math.abs(here.x - prev.x) < prev.h &&
      Math.abs(here.h - prev.h) < prev.h * 0.2 &&
      prev.y > here.y &&
      prev.y - here.y <= 2.2 * prev.h &&
      (prev.w ?? 0) > prev.h * 9 &&
      /(?:为|是|达|[=:：]|\b(?:of|was|is))\s*\d{1,2}$/i.test(text) &&
      /^\d?\.\d+(?:[%％]|毫秒|ms|。|[.,;\s]|$)/.test(line.text);
    const join =
      decimal ||
      text.endsWith('-') ||
      (/\p{Script=Han}$/u.test(text) && /^\p{Script=Han}/u.test(line.text));
    if (text && !join) text += ' ';
    offsets.push(text.length);
    text += line.text;
  }
  const anchorAt = (at: number, length: number) => {
    const start = offsets.findLastIndex((x) => x <= at);
    const end = offsets.findLastIndex((x) => x < at + length);
    return lines.slice(start, end + 1).map((l) => l.raw);
  };
  let start = 0,
    antecedent = '';
  const visit = (end: number) => {
    const sentence = text.slice(start, end);
    prose(sentence, antecedent, place, (offset, length) => anchorAt(start + offset, length), push);
    antecedent = sentence.length <= 480 ? sentence : '';
  };
  for (const boundary of text.matchAll(/(?<=[。!?；;！？])\s*|(?<=\.)\s+/gu)) {
    visit(boundary.index);
    start = boundary.index + boundary[0].length;
  }
  if (start < text.length) visit(text.length);
}

/** Scan one edition at a time. Locations are review candidates, not verdicts. */
export function scanConsistency(pages: readonly PdfPage[]): ConsistencyReport {
  const rows: Observation[] = [];
  let scanned = 0,
    skipped = 0,
    truncated = false;
  const links = benchmarkLinks(pages, direction);
  const linked = links.flatMap((g) => g.records);
  const linkedPages = new Set(linked.filter((r) => r.kind === 'table').map((r) => r.page));
  const key = (r: Observation) => JSON.stringify([r.page, r.anchorLine, r.value, r.metric]);
  const linkedRecords = new Set(linked.map(key));
  let unmatchedTables = 0;
  const skippedPages: number[] = [];
  let section = '正文',
    kind: Place['kind'] = 'body';
  const push = (r: Observation) => {
    if (linkedRecords.has(key(r))) return;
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
      .map((l) => l.trim());
    const beforeTable = rows.length;
    tableRecords(lines.filter(Boolean), page, push);
    if (page.tableRows?.length && beforeTable === rows.length && !linkedPages.has(page.num))
      unmatchedTables++;
    let paragraph = 0,
      lastY: number | undefined;
    const linePositions = new Map((page.lines ?? []).map((l) => [l.str.trim(), l]));
    const tableLines = new Set(page.tableCells?.map((c) => c.line));
    let buffer: Segment[] = [],
      size = 0;
    const flush = () => {
      scanParagraph(buffer, { kind, location: section, page: page.num, paragraph }, push);
      buffer = [];
      size = 0;
    };
    for (const raw of lines) {
      if (!raw) {
        const boundary = buffer.length > 0;
        flush();
        if (boundary) paragraph++;
        lastY = undefined;
        continue;
      }
      const pos = linePositions.get(raw);
      if (pos && lastY !== undefined && Math.abs(pos.y - lastY) > 2.3 * (pos.h || 10)) {
        flush();
        paragraph++;
      }
      lastY = pos?.y;
      if (/^(?:abstract|摘要)\s*[:：]?$/i.test(raw)) {
        flush();
        section = '摘要';
        kind = 'abstract';
        continue;
      }
      // A wrapped decimal followed by the next sentence is not a heading.
      const heading = raw.match(
        /^([1-9]\d?(?:\.\d{1,2}){0,3})\.?\s+[A-Z\p{Script=Han}][^\d.。]{1,68}$/u,
      );
      if (
        heading ||
        /^(?:Introduction|Results|Methods|Discussion|Conclusion|结果|方法|结论|讨论)$/i.test(raw)
      ) {
        flush();
        kind = 'body';
        section = heading ? '§' + heading[1] : raw;
        continue;
      }
      if (/^(?:references|bibliography|参考文献)\s*$/i.test(raw)) break;
      if (raw.length > 2400) {
        truncated = true;
        flush();
        continue;
      }
      const current = raw.replace(/^(Abstract|摘要)\s*[:：]\s*/i, () => {
        flush();
        kind = 'abstract';
        section = '摘要';
        return '';
      });
      if (
        tableLines.has(raw) ||
        /^.{1,55}\s+\d+\.\d+\s+\d+\.\d+\b/.test(raw) ||
        /^(?:Table|表)\s*\d/.test(raw)
      ) {
        flush();
        if (kind === 'abstract') {
          kind = 'body';
          section = '正文';
        }
        continue;
      }
      // Bound malformed pages with no punctuation or paragraph geometry.
      if (size + current.length > 4800) flush();
      buffer.push({ raw, text: current, pos });
      size += current.length;
    }
    flush();
  }
  // A reverse direction is useful context for a reviewer. Only surface it
  // when there are exactly two claims and neither has a matching table row.
  const translations = rows.filter((r) => r.metric === 'BLEU');
  if (translations.length === 2) {
    const [a, b] = translations as [Observation, Observation];
    if (
      a.dataset === b.dataset &&
      (a.dataset || a.scope === [...b.scope].reverse().join('')) &&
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
  // An ambiguous claim has no model or dataset to index. Show a pair for
  // review only when there is just one other claim and no known mismatch.
  const byMetric = new Map<string, Observation[]>();
  for (const row of rows) {
    const list = byMetric.get(row.metric) ?? [];
    list.push(row);
    byMetric.set(row.metric, list);
  }
  const scopes = new Map<string, Observation[]>();
  const groups: MeasurementGroup[] = [...links];
  for (const [metric, claims] of byMetric) {
    const [a, b] = claims;
    if (
      claims.length === 2 &&
      a &&
      b &&
      (a.ambiguity || b.ambiguity) &&
      !(a.dataset && b.dataset && a.dataset !== b.dataset) &&
      !(a.scope && b.scope && a.scope !== b.scope) &&
      !(a.variant && b.variant && a.variant !== b.variant)
    ) {
      groups.push(
        ...compareRecords({
          metric,
          scope: a.scope === b.scope ? a.scope : '',
          dataset: a.dataset === b.dataset ? a.dataset : '',
          variant: a.variant === b.variant ? a.variant : '',
          records: claims,
          differs: false,
        }),
      );
      continue;
    }
    for (const row of claims) {
      const key = JSON.stringify([
        row.metric,
        row.scope,
        row.dataset,
        row.conditions?.['指标列'] ? [row.page, row.location, row.conditions['指标列']] : null,
      ]);
      const list = scopes.get(key) ?? [];
      list.push(row);
      scopes.set(key, list);
    }
  }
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
            r.tablePosition === record.tablePosition &&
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
    (a, b) =>
      Number(b.differs) - Number(a.differs) ||
      Number(!!b.attribution) - Number(!!a.attribution) ||
      b.records.length - a.records.length,
  );
  return {
    groups,
    scanned,
    skipped,
    truncated,
    measurements: rows.length + linkedRecords.size,
    unmatchedTables,
    skippedPages,
  };
}
