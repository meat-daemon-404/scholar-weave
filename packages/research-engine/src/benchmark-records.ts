import { layoutLinks, protocolLinks } from './review-links';
import type { MeasurementGroup, Observation } from './consistency';
import { contextLinks, methodLinks } from './context-links';
import { benchmarkColumns } from './benchmark-columns';
import { pairedScoreLinks } from './paired-scores';
import type { PdfPage } from './pdf-dedup';

export interface BenchmarkPage {
  num: number;
  lines: string[];
}

export function benchmarkLinks(
  pages: readonly PdfPage[],
  direction?: (text: string) => string,
): MeasurementGroup[] {
  // Ordinary prose and long textbooks need no second layout pass.
  const possible =
    /^[ \t]*(?:(?:System|Model|Method)s?[ \t]+|Table (?:\d+|Experiment))|\b(?:encoder|decoder|backbone)\b|编码器|解码器|主干网络|augmentation|训练集|数据增强|train(?:ing)? and test|overlapping (?:samples|examples)/im;
  if (!pages.some((p) => !p.ocrStatus && possible.test(p.text.slice(0, 90000)))) return [];
  const native = pages
    .filter((p) => !p.ocrStatus && p.text.trim())
    .map(({ num, text }) => ({
      num,
      lines: text
        .slice(0, 90000)
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter((s) => s && s.length <= 2400),
    }));
  return [
    ...methodLinks(native),
    ...protocolLinks(native),
    ...layoutLinks(native),
    ...contextLinks(native, direction),
    ...pairedScoreLinks(native),
    ...benchmarkColumns(native, direction),
    ...versionedLinks(native),
  ];
}

type Point = Pick<
  Observation,
  'anchorLine' | 'page' | 'dataset' | 'value' | 'tablePosition' | 'location' | 'excerpt'
> & {
  split: string;
};
const benchmark = (name: string, version: string) => name + ' ' + version;

// Only explicit versioned benchmark claims in the abstract. Keep the exact line
// containing the number for PDF navigation, even if the task name wraps.
function abstractClaims(lines: string[]): Point[] {
  const result: Point[] = [];
  const start = lines.findIndex((line) => /^abstract\s*[:：]?$/i.test(line));
  if (start < 0) return [];
  const context: string[] = [];
  for (const line of lines.slice(start + 1, start + 75)) {
    if (/^(?:1\.?\s+)?Introduction\b|^(?:Table|Figure)\s+\d/i.test(line)) break;
    context.push(line);
    if (context.length > 4) context.shift();
    const text = context.join(' ').replace(/- /g, '');
    const pattern =
      /\b([A-Z][A-Za-z-]{2,24})\s+v?(\d+\.\d+)\s+(?:question answering\s+)?(Test|Dev)\s+F1(?:\s+score)?\s+(?:to|of|is|was|reaches)\s+(\d{1,3}(?:\.\d+)?)(?![\d%]|\.\d)/gi;
    for (const m of text.matchAll(pattern)) {
      if (
        !line.includes(m[4]!) ||
        m.index! + m[0].length <= text.length - line.length ||
        +m[4]! > 100
      )
        continue;
      result.push({
        dataset: benchmark(m[1]!, m[2]!),
        split: m[3]!.toLowerCase(),
        page: 1,
        value: m[4]!,
        anchorLine: line,
        excerpt: m[0],
        location: '摘要',
      });
    }
  }
  return result;
}

// Two-tier tables with a trailing caption. Skip incomplete rows instead of
// sliding the next non-empty value into a missing test column.
function tablePoints(lines: string[], page: number): Point[] {
  const result: Point[] = [];
  for (const [i, line] of lines.entries()) {
    const caption = line.match(
      /^Table\s+(\d+)\s*[:.]\s*([A-Za-z][A-Za-z-]{2,24})\s+v?(\d+\.\d+)\b/i,
    );
    if (!caption) continue;
    const block = lines.slice(Math.max(0, i - 45), i);
    const header = block.findLastIndex((s) =>
      /^(?:system|model|method)\s+(?:dev\s+test|test\s+dev)$/i.test(s),
    );
    if (header < 0 || !/^EM F1 EM F1$/i.test(block[header + 1] ?? '')) continue;
    const body = block.slice(header + 2);
    if (body.some((s) => /^(?:Table|Figure)\s*\d/i.test(s))) continue;
    const ours = body.findIndex((s) => /^(?:ours|our (?:systems|models|methods))$/i.test(s));
    if (ours < 0) continue;
    const splits = block[header]!.toLowerCase().split(/\s+/).slice(1);
    for (const row of body.slice(ours + 1)) {
      // A row with explicit placeholders cannot be used for this join.
      if (/(?:--|[–—]|\s-\s)/.test(row)) continue;
      const cells = row.split(/\s+/);
      const data = cells.slice(-4);
      const name = cells.slice(0, -4).join(' ');
      if (
        !/^[A-Za-z]/.test(name) ||
        /\s\d+(?:\.\d+)?$/.test(name) ||
        !data.every((v) => /^\d{1,3}(?:\.\d+)?$/.test(v) && +v <= 100)
      )
        break;
      splits.forEach((split, col) =>
        result.push({
          page,
          location: '表 ' + caption[1],
          anchorLine: row,
          dataset: benchmark(caption[2]!, caption[3]!),
          value: data[col * 2 + 1]!,
          split,
          tablePosition: name + ' × ' + (split === 'test' ? 'Test' : 'Dev') + ' F1',
        }),
      );
    }
  }
  return result;
}

/** This is a locator, never automatic proof of model attribution. In particular,
 * do not use the nearest number when a claim has no unique same-value match. */
function versionedLinks(pages: BenchmarkPage[]): MeasurementGroup[] {
  const first = pages.find((p) => p.num === 1);
  if (!first) return [];
  const claims = abstractClaims(first.lines);
  if (!claims.length) return [];
  const points = pages.flatMap((p) => tablePoints(p.lines, p.num));
  const groups: MeasurementGroup[] = [];
  for (const claim of claims) {
    const sameTask = (p: Point) =>
      p.dataset.toLowerCase() === claim.dataset.toLowerCase() && p.split === claim.split;
    const hits = points.filter((p) => sameTask(p) && +claim.value === +p.value);
    if (hits.length !== 1 || claims.filter(sameTask).length !== 1) continue;
    const scope = claim.split === 'test' ? '测试集' : '验证集';
    const common = { metric: 'F1', scope, dataset: claim.dataset, variant: '' };
    const records = [claim, hits[0]!].map((p, i): Observation => ({
      ...common,
      value: p.value,
      page: p.page,
      anchorLine: p.anchorLine,
      excerpt: p.excerpt,
      location: p.location,
      tablePosition: p.tablePosition,
      kind: i ? 'table' : 'abstract',
      unit: '',
    }));
    groups.push({
      ...common,
      records,
      differs: false,
      status: 'equal',
      normalized: records.map((r) => +r.value),
      attribution: '同版本、同划分下，作者仅有一行 F1 与摘要同值。请确认两处是否采用同一模型配置。',
    });
  }
  return groups;
}
