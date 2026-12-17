/**
 * 学术写作与 CSV -> SVG / TikZ / LaTeX Table / Mermaid 可视化 Copilot 引擎（纯函数，零 IO）
 * - 解析实验 CSV/TSV 数据，确定性计算均值/标准差/最小值/最大值/线性回归 R²
 * - 生成 Nature / Science / IEEE / Okabe-Ito 出版级 SVG 图表（柱状图、折线图、散点回归 R²、多维雷达图）
 * - 生成 LaTeX TikZ (pgfplots)、LaTeX booktabs 三线表与 Mermaid (xychart-beta / flowchart SVG 预览)
 * - 自动生成基于确定性统计值的中英双语 Figure Caption（绝不编造数字）
 * - 写作蓝图自查 + AI 披露声明生成
 */

import type { HierarchicalChunk } from './pdf-dedup';
import { searchChunks } from './rag-verify';

export type FigureTheme = 'nature' | 'science' | 'ieee' | 'okabeIto';
export type ChartKind = 'bar' | 'line' | 'scatter' | 'radar';
export type MetricDirection = 'auto' | 'lower' | 'higher' | 'neutral';
interface ChartOptions {
  title?: string;
  theme?: FigureTheme;
  yCol?: string;
  xCol?: string;
  chartKind?: ChartKind;
}

export interface CsvDataset {
  headers: string[];
  rows: Array<Record<string, string | number>>;
  numericColumns: string[];
  labelColumn: string;
}

export interface ColumnStats {
  column: string;
  count: number;
  mean: number;
  std: number;
  min: number;
  max: number;
}

export interface LinearRegressionResult {
  slope: number;
  intercept: number;
  rSquared: number;
  xCol: string;
  yCol: string;
}

export interface VizCopilotResult {
  dataset: CsvDataset;
  stats: ColumnStats[];
  yColumn?: string;
  xColumn?: string;
  chartAvailable: boolean;
  rSquared?: number;
  regression?: LinearRegressionResult;
  svg: string;
  tikz: string;
  latexTable: string;
  mermaid: string;
  captionZh: string;
  captionEn: string;
}

export interface WritingAuditResult {
  wordCount: number;
  matchedSections: string[];
  missingSections: string[];
  citationCount: number;
  validCitationCount: number;
  unresolvedCitations: number[];
  aiDisclosureLine: string;
  score: number;
}

const THEME_PALETTES: Record<FigureTheme, string[]> = {
  nature: ['#E64B35', '#4DBBD5', '#00A087', '#3C5488', '#F39B7F'],
  science: ['#3B4992', '#EE0000', '#008B45', '#631879', '#008280'],
  ieee: ['#0072B2', '#D55E00', '#009E73', '#CC79A7', '#495057'],
  okabeIto: ['#0072B2', '#E69F00', '#009E73', '#CC79A7', '#56B4E9'],
};

/** Keep the editor swatches and exported figures on the same palette. */
export function figurePalette(theme: FigureTheme): readonly string[] {
  return [...THEME_PALETTES[theme]];
}

/** 解析 CSV/TSV 数据集 */
export function parseCsvDataset(csvText: string): CsvDataset {
  const input = csvText.replace(/^\uFEFF/, '').trim();
  const firstLine = input.split(/\r?\n/, 1)[0] ?? '';
  const separator = /\t/.test(firstLine.replace(/"(?:[^"]|"")*"/g, '')) ? '\t' : ',';
  const records: string[][] = [];
  let cells: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (char === '"' && !field && !quoted) {
      quoted = true;
    } else if (char === '"' && quoted) {
      if (input[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (!quoted && char === separator) {
      cells.push(field.trim());
      field = '';
    } else if (!quoted && (char === '\r' || char === '\n')) {
      cells.push(field.trim());
      if (cells.some(Boolean)) records.push(cells);
      cells = [];
      field = '';
      if (char === '\r' && input[i + 1] === '\n') i++;
    } else field += char;
  }
  cells.push(field.trim());
  if (!quoted && cells.some(Boolean)) records.push(cells);
  const usedHeaders = new Set<string>();
  const headers = (records.shift() ?? []).map((header, index) => {
    const base = header || 'Column ' + (index + 1);
    let unique = base;
    for (let suffix = 2; usedHeaders.has(unique); suffix++) unique = base + ' (' + suffix + ')';
    usedHeaders.add(unique);
    return unique;
  });
  const rows = records.map((record) =>
    Object.fromEntries(
      headers.map((header, index) => {
        const raw = record[index] ?? '';
        const number = Number(raw);
        return [header, raw && Number.isFinite(number) ? number : raw];
      }),
    ),
  );
  const numericColumns = headers.filter(
    (header) => rows.length > 0 && rows.every((row) => typeof row[header] === 'number'),
  );
  const labelColumn =
    headers.find((header) => !numericColumns.includes(header)) ?? headers[0] ?? '';

  return { headers, rows, numericColumns, labelColumn };
}

export function computeColumnStats(dataset: CsvDataset): ColumnStats[] {
  return dataset.numericColumns.map((col) => {
    const vals = dataset.rows.map((r) => Number(r[col]));
    const count = vals.length;
    const mean = vals.reduce((a, b) => a + b, 0) / Math.max(1, count);
    const variance = vals.reduce((acc, v) => acc + (v - mean) ** 2, 0) / Math.max(1, count);
    const std = Math.sqrt(variance);
    return {
      column: col,
      count,
      mean: Number(mean.toFixed(4)),
      std: Number(std.toFixed(4)),
      min: Math.min(...vals),
      max: Math.max(...vals),
    };
  });
}

/** 确定性 OLS 一元线性回归与决定系数 R² */
export function computeLinearRegression(
  xs: number[],
  ys: number[],
  xCol: string,
  yCol: string,
): LinearRegressionResult | undefined {
  const n = xs.length;
  if (
    n < 3 ||
    ys.length !== n ||
    xs.some((x) => !Number.isFinite(x)) ||
    ys.some((y) => !Number.isFinite(y))
  )
    return undefined;
  const meanX = xs.reduce((a, b) => a + b, 0) / n;
  const meanY = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i++) {
    const dx = (xs[i] ?? 0) - meanX;
    const dy = (ys[i] ?? 0) - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  if (!denX || !denY) return undefined;
  const slope = num / denX;
  const intercept = meanY - slope * meanX;
  const rSquared = (num * num) / (denX * denY);
  return {
    slope,
    intercept,
    rSquared: Number(Math.max(0, Math.min(1, rSquared)).toFixed(4)),
    xCol,
    yCol,
  };
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function columnRange(dataset: CsvDataset, column: string, stats?: ColumnStats[]) {
  const cached = stats?.find((stat) => stat.column === column);
  if (cached) return cached;
  let min = Infinity;
  let max = -Infinity;
  for (const row of dataset.rows) {
    const value = Number(row[column]);
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  return { column, min, max };
}

function radarMetrics(dataset: CsvDataset, stats?: ColumnStats[]) {
  return dataset.numericColumns.slice(0, 6).map((column) => columnRange(dataset, column, stats));
}

function radarRadius(value: number, min: number, max: number): number {
  return max === min ? 0.5 : (value - min) / (max - min);
}

function emptyChart(message: string): string {
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 560 120" width="100%"><text x="20" y="64" font-size="14" fill="#475569">' +
    escapeXml(message) +
    '</text></svg>'
  );
}

function chartColumns(dataset: CsvDataset, opts: ChartOptions) {
  const y =
    dataset.numericColumns.find((column) => column === opts.yCol) ?? dataset.numericColumns[0];
  const x = dataset.numericColumns.find((column) => column === opts.xCol && column !== y);
  return { x, y };
}

function scatterRegression(dataset: CsvDataset, x: string, y: string) {
  return computeLinearRegression(
    dataset.rows.map((row) => Number(row[x])),
    dataset.rows.map((row) => Number(row[y])),
    x,
    y,
  );
}

// The same SVG is used in the browser, PNG export and offline Markdown.
// Estimate widths without a DOM, keeping full text across adjacent tspans.
function chartLines(label: string, width: number, size: number) {
  const lines: string[] = [];
  let line = '';
  let used = 0;
  let split = 0;
  let splitWidth = 0;
  for (const ch of label) {
    const advance =
      size *
      (/[a-z0-9]/.test(ch) && ch !== 'm' && ch !== 'w'
        ? 0.64
        : /[ .,:;_-]/.test(ch)
          ? 0.58
          : /[A-Z]/.test(ch) && ch !== 'W'
            ? 0.88
            : 1.14);
    if (line && used + advance > width) {
      // Prefer a word or column-name boundary, but still wrap unbroken IDs.
      const cut = splitWidth >= width / 2 ? split : line.length;
      lines.push(line.slice(0, cut));
      line = line.slice(cut);
      used = line ? used - splitWidth : 0;
      splitWidth = 0;
    }
    line += ch;
    used += advance;
    if (/[ _-]/.test(ch)) {
      split = line.length;
      splitWidth = used;
    }
  }
  lines.push(line);
  return lines;
}

function radarKey(
  columns: string[],
  labels: string[],
  palette: readonly string[],
  title: string,
  compact: boolean,
) {
  const width = compact ? 340 : 640;
  const items: string[] = [];
  function text(value: string, x: number, y: number, size = 13, bold = false) {
    const lines = chartLines(value, width - x - 18, size);
    const spans = lines
      .map((line, i) => `<tspan x="${x}" y="${y + i * 18}">${escapeXml(line)}</tspan>`)
      .join('');
    items.push(
      `<text font-size="${size}" font-weight="${bold ? 700 : 400}" fill="#172b49">${spans}</text>`,
    );
    return y + lines.length * 18;
  }
  const top = text(title + ' (Multi-Metric Radar)', 18, 26, 14, true);
  const cy = top + 143;
  const axisX = compact ? 18 : 332;
  let y = compact ? cy + 166 : top + 24;
  for (const [i, metric] of columns.entries()) {
    items.push(
      `<text x="${axisX}" y="${y}" font-size="13" font-weight="700" fill="#2452bc">${String.fromCharCode(65 + i)}</text>`,
    );
    y = text(metric, axisX + 24, y) + 9;
  }
  y = Math.max(y, cy + 159);
  items.push(`<line x1="18" y1="${y - 6}" x2="${width - 18}" y2="${y - 6}" stroke="#cbd5e1"/>`);
  y += 18;
  for (const [i, label] of labels.entries()) {
    items.push(
      `<rect x="18" y="${y - 10}" width="12" height="12" rx="2" fill="${palette[i % palette.length]}"/>`,
    );
    y = text(label, 42, y) + 6;
  }
  return { width, height: y, cy, markup: items.join('\n  ') };
}

function buildRadarSvg(
  dataset: CsvDataset,
  theme: FigureTheme,
  title: string,
  stats?: ColumnStats[],
  compact = false,
): string {
  const palette = THEME_PALETTES[theme];
  const metrics = radarMetrics(dataset, stats);
  const cols = metrics.map(({ column }) => column);
  const labels = dataset.rows.map((row, i) => String(row[dataset.labelColumn] ?? `Row ${i + 1}`));
  const needsKey =
    cols.some((c) => chartLines(c, 100, 11).length > 1) ||
    labels.some((label) => label.length > 18 || chartLines(label, 145, 11).length > 1) ||
    chartLines(title + ' (Multi-Metric Radar)', 570, 14).length > 1;
  const key = needsKey ? radarKey(cols, labels, palette, title, compact) : undefined;
  const width = key?.width ?? 620;
  const height = key?.height ?? Math.max(340, 90 + dataset.rows.length * 24);
  const cx = key ? 166 : 250;
  const cy = key?.cy ?? 180;
  const radius = 112;

  if (cols.length < 3 || dataset.rows.length === 0) {
    return emptyChart('雷达图需要至少三个数值列');
  }

  const rings = [0.25, 0.5, 0.75, 1]
    .map((scale) => {
      const pts = cols
        .map((_, idx) => {
          const angle = (Math.PI * 2 * idx) / cols.length - Math.PI / 2;
          return `${(cx + Math.cos(angle) * radius * scale).toFixed(1)},${(cy + Math.sin(angle) * radius * scale).toFixed(1)}`;
        })
        .join(' ');
      return `<polygon points="${pts}" fill="none" stroke="#cbd5e1" stroke-width="1" />`;
    })
    .join('\n  ');

  const axes = cols
    .map((c, idx) => {
      const angle = (Math.PI * 2 * idx) / cols.length - Math.PI / 2;
      const x2 = cx + Math.cos(angle) * radius;
      const y2 = cy + Math.sin(angle) * radius;
      const lx = cx + Math.cos(angle) * (radius + 20);
      const ly = cy + Math.sin(angle) * (radius + 18);
      return (
        `<line x1="${cx}" y1="${cy}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="#94a3b8" stroke-width="1" />` +
        `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" font-size="${key ? 14 : 11}" font-weight="600" fill="${key ? '#2452bc' : '#1e293b'}">${key ? String.fromCharCode(65 + idx) : escapeXml(c)}</text>`
      );
    })
    .join('\n  ');

  const polygons = dataset.rows
    .map((row, rIdx) => {
      const color = palette[rIdx % palette.length] ?? '#0072B2';
      const pts = cols
        .map((c, cIdx) => {
          const angle = (Math.PI * 2 * cIdx) / cols.length - Math.PI / 2;
          const { min, max } = metrics[cIdx]!;
          const norm = radarRadius(Number(row[c]), min, max);
          return `${(cx + Math.cos(angle) * radius * norm).toFixed(1)},${(cy + Math.sin(angle) * radius * norm).toFixed(1)}`;
        })
        .join(' ');
      const label = labels[rIdx]!;
      const ly = 72 + rIdx * 24;
      return (
        `<polygon points="${pts}" fill="${color}" fill-opacity="0.18" stroke="${color}" stroke-width="2" />` +
        (key
          ? ''
          : `<rect x="442" y="${ly - 9}" width="12" height="12" rx="2" fill="${color}" />` +
            `<text x="460" y="${ly + 1}" font-size="11" fill="#1e293b">${escapeXml(label)}</text>`)
      );
    })
    .join('\n  ');

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" style="background:#ffffff;font-family:Helvetica,Arial,sans-serif">`,
    key
      ? key.markup
      : `  <text x="28" y="28" font-size="14" font-weight="700" fill="#0f172a">${escapeXml(title)} (Multi-Metric Radar)</text>`,
    `  ${rings}`,
    `  ${axes}`,
    `  ${polygons}`,
    `</svg>`,
  ].join('\n');
}

/** 生成出版级 SVG（柱状图 / 折线图 / 散点线性回归 R² / 多维雷达图） */
export function buildPublicationChartSvg(dataset: CsvDataset, opts: ChartOptions = {}): string {
  return renderChart(dataset, opts);
}

interface ScatterPoint {
  x: number;
  y: number;
  label: string;
  cx: number;
  cy: number;
}

// Keep unobstructed short plots byte-stable. Bound the pairwise test for dense CSVs.
function needsScatterKey(points: ScatterPoint[], right: number, top: number, fitted: boolean) {
  if (points.length > 24) return true;
  return points.some(({ cx, cy, label }, i) => {
    const half = label.length * 5;
    return (
      label.length > 12 ||
      cx + half > right + 25 ||
      (fitted && cx + half >= right - 170 && cy <= top + 48) ||
      points
        .slice(0, i)
        .some(
          (p) => Math.abs(p.cx - cx) < half + p.label.length * 5 + 6 && Math.abs(p.cy - cy) < 24,
        )
    );
  });
}

function scatterKey(
  points: ScatterPoint[],
  palette: readonly string[],
  width: number,
  height: number,
) {
  // Only identical numeric pairs share a key. Never bin by rounded SVG pixels
  // or move observations apart: both would misrepresent the original data.
  const groups = new Map<string, { point: ScatterPoint; labels: string[] }>();
  for (const point of points) {
    const key = point.x + ':' + point.y;
    const group = groups.get(key);
    if (group) group.labels.push(point.label);
    else groups.set(key, { point, labels: [point.label] });
  }
  const entries = [...groups.values()];
  const dots: string[] = [];
  const rows: string[] = [];
  const tags: { x: number; y: number }[] = [];
  let y = height + 12;
  entries.forEach(({ point, labels }, i) => {
    const { cx, cy, x, y: value } = point;
    const color = palette[i % palette.length] ?? '#0072B2';
    const id = String(i + 1);
    dots.push(
      `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="6" fill="${color}" stroke="#fff" stroke-width="1.5"><title>${escapeXml(labels.join(' · '))} (X=${x}, Y=${value})</title></circle>`,
    );
    // Some points can be arbitrarily close; leave keyed coordinates in the
    // legend rather than print colliding tags when neither side is free.
    if (entries.length <= 24) {
      const tag = [cy - 16, cy + 16].find(
        (t) =>
          entries.every((e) => Math.abs(e.point.cx - cx) > 16 || Math.abs(e.point.cy - t) > 14) &&
          tags.every((other) => Math.abs(other.x - cx) > 20 || Math.abs(other.y - t) > 16),
      );
      if (tag !== undefined) {
        tags.push({ x: cx, y: tag });
        dots.push(
          `<text x="${cx.toFixed(1)}" y="${(tag + 4).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="700" fill="#172b49" stroke="#fff" stroke-width="3" paint-order="stroke">${id}</text>`,
        );
      }
    }
    rows.push(
      `<line x1="16" y1="${y - 17}" x2="${width - 16}" y2="${y - 17}" stroke="#dae2ef"/>`,
      `<rect x="18" y="${y - 10}" width="11" height="11" rx="3" fill="${color}"/>`,
    );
    const pair =
      `${id}  ·  X = ${x}  Y = ${value}` + (labels.length > 1 ? `  ·  n = ${labels.length}` : '');
    for (const line of chartLines(pair, width - 60, 13)) {
      rows.push(
        `<text x="40" y="${y}" font-size="13" font-weight="700" fill="#172b49">${line}</text>`,
      );
      y += 18;
    }
    for (const label of labels) {
      const spans = chartLines(label, width - 60, 13).map((line) => {
        y += 18;
        return `<tspan x="40" y="${y - 18}">${escapeXml(line)}</tspan>`;
      });
      rows.push(`<text font-size="13" fill="#334155">${spans.join('')}</text>`);
    }
    y += 12;
  });
  return { dots: dots.join('\n'), rows: rows.join('\n'), height: y - 8 };
}

function renderChart(
  dataset: CsvDataset,
  opts: ChartOptions,
  plan?: VizChart,
  compact = false,
): string {
  const theme = opts.theme ?? 'nature';
  const chartKind = opts.chartKind ?? 'bar';
  const palette = THEME_PALETTES[theme];
  const { x: xCol, y: yCol } = chartColumns(dataset, opts);

  if (!yCol || !dataset.rows.length) {
    return '<svg xmlns="http://www.w3.org/2000/svg" width="560" height="240"><text x="20" y="40" font-size="14">No numeric data to plot</text></svg>';
  }

  const title = opts.title || `${yCol} Comparison (${theme.toUpperCase()} Style)`;
  if (chartKind === 'radar') {
    return buildRadarSvg(dataset, theme, title, plan?.stats, compact);
  }

  const width = chartKind === 'scatter' && compact ? 380 : 620;
  const height = 340;
  const pad = { top: 48, right: 28, bottom: compact ? 70 : 64, left: compact ? 88 : 64 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  if (chartKind === 'scatter') {
    if (!xCol) return emptyChart('请选择与纵轴不同的数值列作为散点图横轴');
    const reg = plan ? plan.regression : scatterRegression(dataset, xCol, yCol);
    const { min: minX, max: maxX } = columnRange(dataset, xCol, plan?.stats);
    const spanX = Math.max(1e-6, maxX - minX);
    const { min: minValue, max: maxValue } = columnRange(dataset, yCol, plan?.stats);
    const marginY = (maxValue - minValue || Math.abs(maxValue) || 1) * 0.08;
    const fitted = reg ? [reg.slope * minX + reg.intercept, reg.slope * maxX + reg.intercept] : [];
    const minY = Math.min(minValue, ...fitted) - marginY;
    const maxY = Math.max(maxValue, ...fitted) + marginY;
    const spanY = maxY - minY;

    const mapX = (x: number) => pad.left + (minX === maxX ? 0.5 : (x - minX) / spanX) * plotW;
    const mapY = (y: number) => pad.top + plotH - ((y - minY) / spanY) * plotH;

    const points = dataset.rows.map((row, idx) => {
      const x = Number(row[xCol]);
      const y = Number(row[yCol]);
      return { x, y, cx: mapX(x), cy: mapY(y), label: String(row[dataset.labelColumn] ?? idx + 1) };
    });
    const heading = title + ' (' + xCol + ' vs ' + yCol + ')';
    const longAxes =
      chartLines(yCol, plotH - 12, 12).length > 1 || chartLines(xCol, plotW - 12, 12).length > 1;
    const lines = longAxes
      ? [
          ...(title === yCol + ' Comparison' ? [] : chartLines(title, width - 44, 14)),
          ...chartLines('X · ' + xCol, width - 44, 14),
          ...chartLines('Y · ' + yCol, width - 44, 14),
        ]
      : chartLines(heading, width - pad.left - 20, 14);
    const keyed =
      longAxes || lines.length > 1 || needsScatterKey(points, width - pad.right, pad.top, !!reg);
    const key = keyed ? scatterKey(points, palette, width, height) : undefined;
    const extra = key ? (lines.length - 1) * 20 + (reg ? 28 : 0) + 6 : 0;
    const trendSvg = reg
      ? `<line x1="${mapX(minX).toFixed(1)}" y1="${mapY(reg.slope * minX + reg.intercept).toFixed(1)}" x2="${mapX(maxX).toFixed(1)}" y2="${mapY(reg.slope * maxX + reg.intercept).toFixed(1)}" stroke="${palette[0] ?? '#E64B35'}" stroke-width="2" stroke-dasharray="6 4" />` +
        (key
          ? `<text x="22" y="14" font-size="13" font-weight="600" fill="#2452bc">R² = ${reg.rSquared} · slope = ${Number(reg.slope.toPrecision(4))}</text>`
          : `<rect x="${pad.left + plotW - 165}" y="${pad.top + 6}" width="158" height="24" rx="4" fill="#f8fafc" stroke="#cbd5e1" />` +
            `<text x="${pad.left + plotW - 86}" y="${pad.top + 22}" text-anchor="middle" font-size="11" font-weight="700" fill="#0f172a">R² = ${reg.rSquared.toFixed(3)} · slope = ${reg.slope.toFixed(2)}</text>`)
      : '';

    const dotsSvg =
      key?.dots ??
      points
        .map(({ cx, cy, label }, idx) => {
          const color = palette[idx % palette.length] ?? '#0072B2';
          return (
            `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="6" fill="${color}" stroke="#ffffff" stroke-width="1.5" />` +
            `<text x="${cx.toFixed(1)}" y="${(cy - 10).toFixed(1)}" text-anchor="middle" font-size="10" fill="#1e293b">${escapeXml(label)}</text>`
          );
        })
        .join('\n  ');

    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
      const val = minY + t * spanY;
      const y = pad.top + plotH - t * plotH;
      return `<line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${pad.left + plotW}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-width="1" /><text x="${pad.left - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10.5" fill="#475569">${spanY < 0.4 ? Number(val.toPrecision(5)) : val.toFixed(1)}</text>`;
    });

    const xTicks = (minX === maxX ? [minX] : [minX, minX + spanX / 2, maxX]).map(
      (value) =>
        `<text x="${mapX(value)}" y="${pad.top + plotH + 18}" text-anchor="middle" font-size="10.5" fill="#475569">${Number(value.toPrecision(4))}</text>`,
    );
    return [
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${(key?.height ?? height) + extra}" width="100%" style="background:#ffffff;font-family:Helvetica,Arial,sans-serif">`,
      key
        ? lines
            .map(
              (line, i) =>
                `<text x="22" y="${25 + i * 20}" font-size="14" font-weight="700" fill="#0f172a">${escapeXml(line)}</text>`,
            )
            .join('') + `<g transform="translate(0 ${extra})">`
        : `  <text x="${pad.left}" y="26" font-size="14" font-weight="700" fill="#0f172a">${escapeXml(title)} (${escapeXml(xCol)} vs ${escapeXml(yCol)})</text>`,
      `  ${yTicks.join('\n  ')}`,
      `  <line x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${pad.top + plotH}" stroke="#0f172a" stroke-width="1.2" />`,
      `  <line x1="${pad.left}" y1="${pad.top + plotH}" x2="${pad.left + plotW}" y2="${pad.top + plotH}" stroke="#0f172a" stroke-width="1.2" />`,
      `  ${trendSvg}`,
      `  ${dotsSvg}`,
      ...xTicks,
      `  <text transform="translate(17 ${pad.top + plotH / 2}) rotate(-90)" text-anchor="middle" font-size="12" fill="#0f172a">${longAxes ? 'Y' : escapeXml(yCol)}</text>`,
      `  <text x="${pad.left + plotW / 2}" y="${height - 14}" text-anchor="middle" font-size="12" fill="#0f172a">${longAxes ? 'X' : escapeXml(xCol)}</text>`,
      ...(key ? [key.rows, '</g>'] : []),
      `</svg>`,
    ].join('\n');
  }

  const extent = columnRange(dataset, yCol, plan?.stats);
  const span = Math.max(0, extent.max) - Math.min(0, extent.min) || 1;
  const maxVal = Math.max(0, extent.max) + (extent.max >= 0 ? span * (compact ? 0.18 : 0.12) : 0);
  const minVal = Math.min(0, extent.min) - (extent.min < 0 ? span * (compact ? 0.2 : 0.12) : 0);
  const range = maxVal - minVal;
  const barSlot = plotW / dataset.rows.length;
  const names = dataset.rows.map((row, i) => String(row[dataset.labelColumn] ?? i + 1));
  const needsKey = names.some(
    (name) =>
      name.length >
      Math.min(
        14,
        (barSlot - 5) / (/[\u3400-\u9fff]/.test(name) ? (compact ? 20 : 12) : compact ? 12 : 7),
      ),
  );
  const tickLabel = (i: number) => (needsKey ? '[' + (i + 1) + ']' : names[i]!);
  const fontSize = compact ? 17 : 12;
  const keyRows: string[] = [];
  if (needsKey)
    names.forEach((name, i) => {
      const limit = Math.floor(
        (width - pad.left - pad.right - 46) / fontSize / (/[^\p{ASCII}]/u.test(name) ? 1 : 0.65),
      );
      const characters = Array.from(name);
      for (let j = 0; j < Math.max(1, characters.length); j += limit) {
        const y = height + fontSize + keyRows.length * (fontSize + 7);
        keyRows.push(
          (j === 0
            ? '<text x="' +
              pad.left +
              '" y="' +
              y +
              '" font-weight="700" fill="#334155">' +
              tickLabel(i) +
              '</text>'
            : '') +
            '<text x="' +
            (pad.left + 44) +
            '" y="' +
            y +
            '" fill="#334155">' +
            escapeXml(characters.slice(j, j + limit).join('')) +
            '</text>',
        );
      }
    });
  const totalHeight = height + (keyRows.length ? keyRows.length * (fontSize + 7) + 12 : 0);
  const barW = Math.min(48, barSlot * 0.62);

  let marksSvg: string;
  if (chartKind === 'line') {
    const pts = dataset.rows.map((row, idx) => {
      const val = Number(row[yCol]);
      const cx = pad.left + idx * barSlot + barSlot / 2;
      const cy = pad.top + plotH - ((val - minVal) / range) * plotH;
      const label = String(row[dataset.labelColumn] ?? idx + 1);
      return { cx, cy, val, label, color: palette[idx % palette.length] ?? '#0072B2' };
    });
    const pathD = pts
      .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.cx.toFixed(1)} ${pt.cy.toFixed(1)}`)
      .join(' ');
    marksSvg = [
      `<path d="${pathD}" fill="none" stroke="${palette[0] ?? '#0072B2'}" stroke-width="2.5" stroke-linejoin="round" />`,
      ...pts.map(
        (pt, i) =>
          `<circle cx="${pt.cx.toFixed(1)}" cy="${pt.cy.toFixed(1)}" r="5" fill="${pt.color}" stroke="#ffffff" stroke-width="1.5" />` +
          `<text x="${pt.cx.toFixed(1)}" y="${(pt.cy - 10).toFixed(1)}" text-anchor="middle" font-size="${compact ? 20 : 11}" fill="#1e293b">${pt.val}</text>` +
          `<text x="${pt.cx.toFixed(1)}" y="${pad.top + plotH + (compact ? 24 : 18)}" text-anchor="middle" font-size="${compact ? 20 : 11}" fill="#334155">${escapeXml(tickLabel(i))}</text>`,
      ),
    ].join('\n  ');
  } else {
    marksSvg = dataset.rows
      .map((row, idx) => {
        const val = Number(row[yCol]);
        const zeroY = pad.top + (maxVal / range) * plotH;
        const valueY = pad.top + ((maxVal - val) / range) * plotH;
        const h = Math.abs(zeroY - valueY);
        const x = pad.left + idx * barSlot + (barSlot - barW) / 2;
        const y = Math.min(zeroY, valueY);
        const color = palette[idx % palette.length];
        return [
          `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" fill="${color}" rx="2" />`,
          `<text x="${(x + barW / 2).toFixed(1)}" y="${(val < 0 ? valueY + (compact ? 21 : 14) : y - 6).toFixed(1)}" text-anchor="middle" font-size="${compact ? 20 : 11}" fill="#1e293b">${val}</text>`,
          `<text x="${(x + barW / 2).toFixed(1)}" y="${pad.top + plotH + (compact ? 24 : 18)}" text-anchor="middle" font-size="${compact ? 20 : 11}" fill="#334155">${escapeXml(tickLabel(idx))}</text>`,
        ].join('');
      })
      .join('\n  ');
  }

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const val = minVal + t * range;
    const y = pad.top + plotH - t * plotH;
    return [
      `<line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${pad.left + plotW}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-width="1" />`,
      `<text x="${pad.left - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="${compact ? 18 : 10.5}" fill="#475569">${Number(val.toPrecision(5))}</text>`,
    ].join('');
  });

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${totalHeight}" width="100%" style="background:#ffffff;font-family:Helvetica,Arial,sans-serif">`,
    `  <text x="${pad.left}" y="26" font-size="${compact ? 21 : 14}" font-weight="700" fill="#0f172a">${escapeXml(compact && title.length > 43 ? title.slice(0, 42) + '…' : title)}</text>`,
    `  ${yTicks.join('\n  ')}`,
    `  <line x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${pad.top + plotH}" stroke="#0f172a" stroke-width="1.2" />`,
    `  <line x1="${pad.left}" y1="${pad.top + plotH}" x2="${pad.left + plotW}" y2="${pad.top + plotH}" stroke="#0f172a" stroke-width="1.2" />`,
    `  ${marksSvg}`,
    `  <text transform="translate(${compact ? 21 : 17} ${pad.top + plotH / 2}) rotate(-90)" text-anchor="middle" font-size="${compact ? 19 : 12}" fill="#0f172a">${escapeXml(yCol)}</text>`,
    `  <text x="${pad.left + plotW / 2}" y="${height - 12}" text-anchor="middle" font-size="${compact ? 19 : 12}" fill="#0f172a">${escapeXml(dataset.labelColumn)}</text>`,
    '<g font-size="' + fontSize + '">' + keyRows.join('') + '</g>',
    '</svg>',
  ].join('\n');
}

function escapeLatex(value: string): string {
  const replacements: Record<string, string> = {
    '\\': '\\textbackslash{}',
    '{': '\\{',
    '}': '\\}',
    '%': '\\%',
    '&': '\\&',
    '#': '\\#',
    _: '\\_',
    $: '\\$',
    '~': '\\textasciitilde{}',
    '^': '\\textasciicircum{}',
  };
  return value
    .replace(/[\\{}%&#_$~^]/g, (char) => replacements[char] ?? char)
    .replace(/\s*\r?\n\s*/g, ' ');
}

/** 生成出版级 LaTeX booktabs 三线表（默认附带数值列底部 Mean ± SD 汇总行） */
export function generateLatexTable(
  dataset: CsvDataset,
  captionOrOpts:
    string | { caption?: string; includeSummaryRow?: boolean } = 'Experimental Results',
  opts?: { includeSummaryRow?: boolean },
): string {
  const caption =
    typeof captionOrOpts === 'string'
      ? captionOrOpts
      : (captionOrOpts.caption ?? 'Experimental Results');
  const includeSummaryRow =
    typeof captionOrOpts === 'object' && captionOrOpts !== null
      ? (captionOrOpts.includeSummaryRow ?? true)
      : (opts?.includeSummaryRow ?? true);

  return renderLatexTable(dataset, caption, includeSummaryRow);
}

function renderLatexTable(
  dataset: CsvDataset,
  caption: string,
  includeSummaryRow: boolean,
  stats?: ColumnStats[],
): string {
  if (!dataset.headers.length || !dataset.rows.length) return '% Empty dataset';
  const colSpec = dataset.headers
    .map((h) => (dataset.numericColumns.includes(h) ? 'r' : 'l'))
    .join(' ');
  const headerRow = dataset.headers.map((h) => `\\textbf{${escapeLatex(h)}}`).join(' & ') + ' \\\\';
  const bodyRows = dataset.rows.map(
    (r) => dataset.headers.map((h) => escapeLatex(String(r[h] ?? ''))).join(' & ') + ' \\\\',
  );

  const summaryLines: string[] = [];
  if (includeSummaryRow && dataset.numericColumns.length > 0) {
    const statsMap = new Map((stats ?? computeColumnStats(dataset)).map((s) => [s.column, s]));
    let labelPlaced = false;
    const summaryCells = dataset.headers.map((h) => {
      const stat = statsMap.get(h);
      if (stat) {
        return `$${stat.mean.toFixed(2)} \\pm ${stat.std.toFixed(2)}$`;
      }
      if (!labelPlaced) {
        labelPlaced = true;
        return '\\textbf{Mean $\\pm$ SD}';
      }
      return '--';
    });
    summaryLines.push('\\midrule', `${summaryCells.join(' & ')} \\\\`);
  }

  return [
    '\\begin{table}[t]',
    '\\centering',
    `\\caption{${escapeLatex(caption)}}`,
    `\\begin{tabular}{${colSpec}}`,
    '\\toprule',
    headerRow,
    '\\midrule',
    ...bodyRows,
    ...summaryLines,
    '\\bottomrule',
    '\\end{tabular}',
    '\\end{table}',
  ].join('\n');
}

/** 生成与 SVG 使用同一种图形的 LaTeX TikZ / pgfplots 片段 */
export function generateTikzCode(
  dataset: CsvDataset,
  yCol?: string,
  title = 'Experimental Results',
  options: Pick<ChartOptions, 'chartKind' | 'xCol' | 'theme'> = {},
): string {
  return renderTikz(dataset, yCol, title, options);
}

function renderTikz(
  dataset: CsvDataset,
  yCol: string | undefined,
  title: string,
  options: Pick<ChartOptions, 'chartKind' | 'xCol' | 'theme'>,
  plan?: VizChart,
): string {
  const { x, y } = chartColumns(dataset, {
    yCol,
    xCol: options.chartKind === 'scatter' ? options.xCol : undefined,
  });
  if (!y || !dataset.rows.length) return '% No numeric data';
  const kind = options.chartKind ?? 'bar';
  const palette = THEME_PALETTES[options.theme ?? 'nature'];
  const colors = palette.map((color, i) => `\\definecolor{swSeries${i}}{HTML}{${color.slice(1)}}`);
  if (kind === 'radar') {
    const metrics = radarMetrics(dataset, plan?.stats);
    if (metrics.length < 3) return '% Radar chart requires three numeric columns';
    const angle = (index: number) => 90 - index * (360 / metrics.length);
    const axes = metrics.map(
      ({ column }, index) =>
        `\\draw[gray] (0,0) -- (${angle(index)}:3) node[anchor=center] at (${angle(index)}:3.5) {${escapeLatex(column)}};`,
    );
    const series = dataset.rows.map((row, index) => {
      const points = metrics.map(
        ({ column, min, max }, i) =>
          `(${angle(i)}:${(3 * radarRadius(Number(row[column]), min, max)).toFixed(4)})`,
      );
      const color = `swSeries${index % palette.length}`;
      return [
        `\\draw[${color},fill=${color},fill opacity=.18,thick] ${points.join(' -- ')} -- cycle;`,
        `\\node[${color},anchor=west] at (4,${3 - index * 0.45}) {${escapeLatex(String(row[dataset.labelColumn]))}};`,
      ].join('\n');
    });
    return [
      '% Requires TikZ. Axes use observed min–max normalization.',
      '\\begin{tikzpicture}',
      ...colors,
      `\\node at (0,4.5) {${escapeLatex(title)}};`,
      ...axes,
      ...series,
      '\\end{tikzpicture}',
    ].join('\n');
  }
  if (kind === 'scatter' && !x) return '% Scatter requires a numeric X column';
  const coords = dataset.rows
    .map((row, index) => `(${x ? row[x] : index + 1},${row[y]})`)
    .join(' ');
  const axisLabel = x ?? dataset.labelColumn;
  const labels = dataset.rows.map((row) => `{${escapeLatex(String(row[dataset.labelColumn]))}}`);
  const style = kind === 'bar' ? 'ybar,bar width=12pt,' : '';
  const marks = kind === 'scatter' ? 'only marks,mark=*' : 'mark=*,thick';
  const fit = plan
    ? plan.regression
    : kind === 'scatter' && x
      ? scatterRegression(dataset, x, y)
      : undefined;
  const bounds = x ? columnRange(dataset, x, plan?.stats) : undefined;
  const trend =
    fit && bounds
      ? [bounds.min, bounds.max]
          .map((bound) => `(${bound},${fit.slope * bound + fit.intercept})`)
          .join(' ')
      : '';
  return [
    '% Requires pgfplots.',
    '\\begin{tikzpicture}',
    ...colors,
    '\\begin{axis}[',
    `  title={${escapeLatex(title)}},`,
    `  ${style} xlabel={${escapeLatex(axisLabel)}},ylabel={${escapeLatex(y)}},`,
    ...(x
      ? []
      : [
          `  xtick={${dataset.rows.map((_, index) => index + 1).join(',')}},`,
          `  xticklabels={${labels.join(',')}},`,
        ]),
    '  ymajorgrids=true, grid style=dashed, width=0.92\\linewidth, height=6.5cm',
    ']',
    // Draw one series per palette slot. Explicit zero shift keeps every
    // column centered on the same tick as in the on-screen figure.
    ...(kind === 'bar'
      ? palette.slice(0, dataset.rows.length).map((_, i) => {
          const points: string[] = [];
          for (let k = i; k < dataset.rows.length; k += palette.length)
            points.push(`(${k + 1},${dataset.rows[k]![y]})`);
          return `\\addplot[bar shift=0pt,draw=swSeries${i},fill=swSeries${i}] coordinates { ${points.join(' ')} };`;
        })
      : [`\\addplot[color=swSeries0,${marks}] coordinates { ${coords} };`]),
    ...(trend ? [`\\addplot[no markers,dashed,color=swSeries0] coordinates { ${trend} };`] : []),
    '\\end{axis}',
    '\\end{tikzpicture}',
  ].join('\n');
}

/** Mermaid xychart supports categorical bars and lines. */
export function generateMermaidCode(
  dataset: CsvDataset,
  yCol?: string,
  title = 'Experimental Comparison',
  kind: ChartKind = 'bar',
): string {
  const { y } = chartColumns(dataset, { yCol });
  if (!y || !dataset.rows.length || (kind !== 'bar' && kind !== 'line')) return '';
  const quoted = (value: string) => '"' + value.replace(/"/g, '″').replace(/[\r\n]/g, ' ') + '"';
  const labels = dataset.rows.map((row) => quoted(String(row[dataset.labelColumn]))).join(', ');
  const values = dataset.rows.map((row) => Number(row[y]));
  const min = Math.floor(Math.min(0, ...values));
  const max = Math.ceil(Math.max(0, ...values));
  return [
    'xychart-beta',
    `  title ${quoted(title)}`,
    `  x-axis ${quoted(dataset.labelColumn)} [${labels}]`,
    `  y-axis ${quoted(y)} ${min} --> ${max === min ? min + 1 : max}`,
    `  ${kind} [${values.join(', ')}]`,
  ].join('\n');
}

/** 将 Mermaid flowchart LR/TD 文本实时渲染为矢量 SVG（离线零依赖，可直接下载） */
export function renderMermaidFlowchartSvg(source: string, theme: FigureTheme = 'nature'): string {
  const palette = THEME_PALETTES[theme];
  const direction = /^(?:flowchart|graph)\s+(LR|TD|TB)\s*;?$/im.exec(source)?.[1];
  const vertical = direction === 'TD' || direction === 'TB';
  const nodeMap = new Map<string, string>();
  const edges: Array<{ from: string; to: string }> = [];

  for (const rawLine of String(source || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('%%') || /^(?:flowchart|graph)\s+(?:LR|TD|TB)\s*;?$/i.test(line))
      continue;
    const match = line.match(
      /^([A-Za-z0-9_]+)(?:\[([^\]]+)\])?\s*-->\s*([A-Za-z0-9_]+)(?:\[([^\]]+)\])?\s*;?$/,
    );
    if (!match) return emptyChart('流程图预览支持 LR / TD，每行一条 A[标题] --> B[标题] 连线');
    if (match && match[1] && match[3]) {
      const fromId = match[1];
      const toId = match[3];
      if (match[2]) nodeMap.set(fromId, match[2].trim());
      else if (!nodeMap.has(fromId)) nodeMap.set(fromId, fromId);
      if (match[4]) nodeMap.set(toId, match[4].trim());
      else if (!nodeMap.has(toId)) nodeMap.set(toId, toId);
      edges.push({ from: fromId, to: toId });
    }
  }

  const nodeIds = Array.from(nodeMap.keys());
  if (nodeIds.length === 0) {
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 120" width="100%" style="background:#ffffff"><text x="24" y="64" font-size="13" fill="#475569">请输入 Mermaid 流程图语句，例如：A[PDF解析] --&gt; B[双栏重排]</text></svg>';
  }

  const boxW = 128;
  const boxH = 48;
  const gap = 36;
  const padX = 24;
  const order = new Map(nodeIds.map((id, i) => [id, i]));
  const routed = edges.filter(({ from, to }) => order.get(to)! - order.get(from)! !== 1);
  const gutter = routed.length ? 48 + 14 * routed.length : 0;
  const width = vertical
    ? 400 + gutter
    : Math.max(600, padX * 2 + nodeIds.length * boxW + (nodeIds.length - 1) * gap);
  const height = vertical ? 80 + nodeIds.length * (boxH + gap) : 160 + gutter;
  const pos = new Map<string, { x: number; y: number }>();

  nodeIds.forEach((id, idx) => {
    pos.set(
      id,
      vertical
        ? { x: (width - gutter - boxW) / 2, y: 56 + idx * (boxH + gap) }
        : { x: padX + idx * (boxW + gap), y: 56 },
    );
  });

  let lane = 0;
  const edgeSvg = edges
    .map((e) => {
      const a = pos.get(e.from);
      const b = pos.get(e.to);
      if (!a || !b) return '';
      if (order.get(e.to)! - order.get(e.from)! !== 1) {
        const offset = 32 + lane++ * 14;
        const srcX = vertical ? a.x + boxW : a.x + boxW * 0.65;
        const srcY = vertical ? a.y + boxH * 0.7 : a.y + boxH;
        const dstX = vertical ? b.x + boxW : b.x + boxW * 0.35;
        const dstY = vertical ? b.y + boxH * 0.3 : b.y + boxH;
        const path = vertical
          ? `M ${srcX} ${srcY} h ${offset} V ${dstY} H ${dstX}`
          : `M ${srcX} ${srcY} v ${offset} H ${dstX} V ${dstY}`;
        return `<path d="${path}" fill="none" stroke="#475569" stroke-width="1.8" marker-end="url(#mm-arrow)" />`;
      }
      const forward = vertical ? b.y >= a.y : b.x >= a.x;
      const x1 = a.x + (vertical ? boxW / 2 : forward ? boxW : 0);
      const y1 = a.y + (vertical ? (forward ? boxH : 0) : boxH / 2);
      const x2 = b.x + (vertical ? boxW / 2 : forward ? 0 : boxW);
      const y2 = b.y + (vertical ? (forward ? 0 : boxH) : boxH / 2);
      return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#475569" stroke-width="1.8" marker-end="url(#mm-arrow)" />`;
    })
    .join('\n  ');

  const nodeSvg = nodeIds
    .map((id, idx) => {
      const p = pos.get(id)!;
      const label = nodeMap.get(id) ?? id;
      const color = palette[idx % palette.length] ?? '#0072B2';
      return (
        `<rect x="${p.x}" y="${p.y}" width="${boxW}" height="${boxH}" rx="8" fill="#ffffff" stroke="${color}" stroke-width="2" />` +
        `<rect x="${p.x}" y="${p.y}" width="${boxW}" height="6" rx="3" fill="${color}" />` +
        `<text x="${p.x + boxW / 2}" y="${p.y + 31}" text-anchor="middle" font-size="11.5" font-weight="600" fill="#0f172a">${escapeXml(label.slice(0, 14))}</text>`
      );
    })
    .join('\n  ');

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" style="background:#ffffff;font-family:Helvetica,Arial,sans-serif">`,
    '  <defs><marker id="mm-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#475569" /></marker></defs>',
    '  <text x="24" y="28" font-size="13" font-weight="700" fill="#0f172a">Methodology Architecture (Mermaid Live SVG)</text>',
    `  ${edgeSvg}`,
    `  ${nodeSvg}`,
    '</svg>',
  ].join('\n');
}

function metricDirection(column: string): Exclude<MetricDirection, 'auto'> {
  const normalized = column.replace(/([a-z ])([A-Z])/g, '$1 $2').replace(/_/g, ' ');
  if (
    /\b(?:loss|latency|runtime|duration|perplexity|error rate|mse|mae|rmse|wer|cer)\b|损失|延迟|耗时|错误率|困惑度/i.test(
      normalized,
    )
  )
    return 'lower';
  if (
    /\b(?:accuracy|acc|bleu|rouge|f1|precision|recall|auc|throughput)\b|准确率|召回率|吞吐量|精确率/i.test(
      normalized,
    )
  )
    return 'higher';
  return 'neutral';
}

/** Keep this snapshot local to the active CSV; visual settings do not affect it. */
export function prepareVizData(csvText: string) {
  const dataset = parseCsvDataset(csvText);
  return { dataset, stats: computeColumnStats(dataset) };
}

export function planVizChart(
  { dataset, stats }: ReturnType<typeof prepareVizData>,
  opts: Pick<ChartOptions, 'title' | 'chartKind' | 'xCol' | 'yCol'> = {},
) {
  const { x, y } = chartColumns(dataset, opts);
  const kind = opts.chartKind ?? 'bar';
  const chartAvailable = Boolean(
    y &&
    dataset.rows.length &&
    (kind !== 'scatter' || x) &&
    (kind !== 'radar' || dataset.numericColumns.length >= 3),
  );
  const regression = kind === 'scatter' && x && y ? scatterRegression(dataset, x, y) : undefined;
  const title =
    opts.title ?? (kind === 'radar' ? '多指标雷达图' : y ? y + ' Comparison' : '实验数据图表');
  return {
    dataset,
    stats,
    yColumn: y,
    xColumn: x,
    chartAvailable,
    rSquared: regression?.rSquared,
    regression,
    title,
    kind,
  };
}

type VizChart = ReturnType<typeof planVizChart>;

// Compact captions remain byte-compatible for existing batch exports.
export function describeVizChart(
  chart: VizChart,
  metric: MetricDirection = 'auto',
  style: 'compact' | 'explicit' = 'compact',
) {
  const { dataset, stats, yColumn: y, xColumn: x, chartAvailable, regression, kind } = chart;
  let captionZh = '图注：暂无足够数值列生成统计描述。';
  let captionEn = 'Figure: Insufficient numeric columns for statistical captioning.';
  const stat = stats.find((entry) => entry.column === y);
  if (chartAvailable && kind === 'radar') {
    const columns = radarMetrics(dataset, stats)
      .map(({ column }) => column)
      .join(', ');
    captionZh = `图注：${dataset.rows.length} 个样本的多指标对比（${columns}）。各轴按观测最小值和最大值独立归一化，恒定列绘在中点。`;
    captionEn = `Figure: ${dataset.rows.length} observations across ${columns}. Each axis is min–max normalized, with constant columns plotted at the midpoint.`;
  } else if (chartAvailable && stat && y) {
    const direction = metric !== 'auto' ? metric : metricDirection(y);
    const xDescription = kind === 'scatter' && x ? x : dataset.labelColumn;
    const explicit = style === 'explicit';
    const range = '[' + stat.min + ', ' + stat.max + ']';
    const limitsZh = explicit ? '最小值 ' + stat.min + '，最大值 ' + stat.max : '区间 ' + range;
    const limitsEn = explicit ? 'min=' + stat.min + ', max=' + stat.max : 'range ' + range;
    const metricLabel = explicit && /^latency[_ -]?ms$/i.test(y) ? '时延（ms，原列 ' + y + '）' : y;
    captionZh = `图注：${metricLabel} 随 ${xDescription} 的观测结果（n=${stat.count}，均值=${stat.mean}，总体标准差=${stat.std}，${limitsZh}）。`;
    captionEn = `Figure: Observed ${y} by ${xDescription} (n=${stat.count}, mean=${stat.mean}, population SD=${stat.std}, ${limitsEn}).`;
    if (direction !== 'neutral') {
      const best = direction === 'lower' ? stat.min : stat.max;
      const labels = dataset.rows
        .filter((row) => row[y] === best)
        .map((row) => row[dataset.labelColumn])
        .join(', ');
      captionZh += ` ${labels} 的观测值${direction === 'lower' ? '最低' : '最高'}（${best}，${direction === 'lower' ? '越低越好' : '越高越好'}）。`;
      captionEn += ` ${labels}: ${direction === 'lower' ? 'lowest' : 'highest'} observed value (${best}; ${direction === 'lower' ? 'lower' : 'higher'} is better).`;
    }
    if (direction === 'higher' && /accuracy|准确率/i.test(y)) {
      const latency = stats.find((s) => /^(?:latency(?:[_ -]?ms)?|延迟|时延)$/i.test(s.column));
      if (latency) {
        const leaders = dataset.rows.filter((row) => row[y] === stat.max);
        const higherDelay = leaders.length === 1 ? leaders[0]![latency.column] : undefined;
        if (typeof higherDelay === 'number' && higherDelay > latency.min) {
          captionZh +=
            ' 该组的 ' +
            latency.column +
            ' 为 ' +
            higherDelay +
            '，高于各组最低值 ' +
            latency.min +
            '。';
          captionEn +=
            ' Its ' +
            latency.column +
            ' is ' +
            higherDelay +
            ', above the observed minimum of ' +
            latency.min +
            '.';
        }
      }
    }
    if (regression) {
      captionZh += ` ${x} 与 ${y} 的线性拟合 R²=${regression.rSquared}。`;
      captionEn += ` Linear fit of ${y} on ${x}: R²=${regression.rSquared}.`;
    }
  } else if (y) {
    captionZh = '图注：请配置图表所需的数值列。';
    captionEn = 'Figure: Select the numeric columns required by this chart.';
  }

  return { captionZh, captionEn };
}

export function renderVizSvg(chart: VizChart, theme?: FigureTheme, compact = false): string {
  const { dataset, kind, xColumn, yColumn, title } = chart;
  return renderChart(
    dataset,
    {
      theme,
      chartKind: kind,
      title,
      yCol: yColumn,
      xCol: xColumn,
    },
    chart,
    compact,
  );
}

export function renderVizCode(
  chart: VizChart,
  format: 'tikz' | 'table' | 'mermaid',
  opts: { theme?: FigureTheme; includeSummaryRow?: boolean } = {},
): string {
  const { dataset, stats, yColumn, xColumn, chartAvailable, title, kind } = chart;
  switch (format) {
    case 'tikz':
      return chartAvailable
        ? renderTikz(
            dataset,
            yColumn,
            title,
            {
              chartKind: kind,
              xCol: xColumn,
              theme: opts.theme,
            },
            chart,
          )
        : '';
    case 'table':
      return renderLatexTable(dataset, title, opts.includeSummaryRow ?? true, stats);
    case 'mermaid':
      return generateMermaidCode(dataset, yColumn, title, kind);
  }
}

/** Batch callers still receive every export. The interactive view requests just the active one. */
export function runVizCopilot(
  csvText: string,
  opts: ChartOptions & { includeSummaryRow?: boolean; direction?: MetricDirection } = {},
): VizCopilotResult {
  const chart = planVizChart(prepareVizData(csvText), opts);
  const { dataset, stats, yColumn, xColumn, chartAvailable, rSquared, regression } = chart;
  return {
    dataset,
    stats,
    yColumn,
    xColumn,
    chartAvailable,
    rSquared,
    regression,
    svg: renderVizSvg(chart, opts.theme),
    tikz: renderVizCode(chart, 'tikz', opts),
    latexTable: renderVizCode(chart, 'table', opts),
    mermaid: renderVizCode(chart, 'mermaid'),
    ...describeVizChart(chart, opts.direction),
  };
}

const BLUEPRINT_SECTIONS = [
  { name: '摘要 / Abstract', re: /^(?:摘要|Abstract\b)/i, supplemental: true },
  {
    name: '提出问题 / Introduction',
    re: /^(?:提出问题|引言|Introduction|Background)\b|^(?:提出问题|引言)/i,
  },
  {
    name: '相关工作 / Related Work',
    re: /^(?:相关工作|相关研究|文献综述|Related Work(?:s)?\b|Literature Review\b)/i,
    supplemental: true,
  },
  {
    name: '方法设计 / Methodology',
    re: /^(?:方法|Methods?|Methodology|Approach|Architecture)\b|^方法/i,
  },
  { name: '实验结果 / Experiments', re: /^(?:实验|Experiments|Evaluation|Results)\b|^实验/i },
  {
    name: '结论与展望 / Conclusion & Future Work',
    re: /^(?:Conclusion|Future Work)\b|^(?:结论|展望)/i,
  },
];

export const WRITING_SECTIONS: readonly string[] = Object.freeze(
  BLUEPRINT_SECTIONS.map((section) => section.name),
);

const REFERENCE_HEADING =
  /^\s*(?:#{1,6}\s+)?(?:\d+[.)、]\s*)?(?:参考文献|references|bibliography)\s*[:：]?\s*$/im;
const REFERENCE_ENTRY = /^\s*(?:[-*]\s+)?\[(\d+)\]\s+(.+)$/gm;

export function splitWritingReferences(draft: string) {
  const heading = REFERENCE_HEADING.exec(draft);
  if (!heading)
    return {
      body: draft,
      bibliography: '',
      entries: [] as { number: number; text: string; offset: number }[],
    };
  const body = draft.slice(0, heading.index).trimEnd();
  const start = heading.index + heading[0].length;
  const entries = Array.from(draft.slice(start).matchAll(REFERENCE_ENTRY), (match) => ({
    number: Number(match[1]),
    text: match[2]!.trim(),
    offset: start + match.index! + match[0].indexOf('['),
  }));
  return { body, bibliography: draft.slice(heading.index).trimStart(), entries };
}

export function auditWritingDraft(
  draft: string,
  knownTitles: readonly (string | { title: string; sha256?: string })[] = [],
  boundSources?: ReadonlyMap<number, ReadonlySet<string>>,
): WritingAuditResult {
  const { body, entries } = splitWritingReferences(draft);
  const headings = body
    .split(/\r?\n/)
    .filter((line) => /^\s*(?:#+\s+|\d+[.)、]\s*)/.test(line))
    .map((line) =>
      line
        .trim()
        .replace(/^#+\s*/, '')
        .replace(/^\d+[.)、]\s*/, ''),
    );
  const matchedSections = BLUEPRINT_SECTIONS.filter((section) =>
    headings.some((line) => section.re.test(line)),
  ).map((section) => section.name);
  // Preserve the four-section format score for legacy API consumers. The editor
  // shows individual checks for the full manuscript instead of this score.
  const core = BLUEPRINT_SECTIONS.filter((s) => !s.supplemental);
  const coreMatches = core.filter((s) => matchedSections.includes(s.name)).length;
  const missingSections = WRITING_SECTIONS.filter((name) => !matchedSections.includes(name));
  const numbers = Array.from(body.matchAll(/\[(\d+)\](?!\()/g), (match) => Number(match[1]));
  const normalize = (text: string) =>
    text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
  const sources = knownTitles
    .map((item) =>
      typeof item === 'string'
        ? { title: normalize(item), sha256: undefined }
        : { title: normalize(item.title), sha256: item.sha256?.toLowerCase() },
    )
    .filter((source) => source.title);
  const referenced = [...new Set(numbers)];
  const unresolvedCitations = referenced.filter((number) => {
    const candidates = entries.filter((entry) => entry.number === number);
    if (number <= 0 || candidates.length !== 1) return true;
    const entry = normalize(candidates[0]!.text);
    // A generated file reference must match that file, not another PDF with the
    // same title. Older, untagged references still work when unambiguous.
    const tagged = entry.match(/ · pdf sha-256: ([^)]*)\)$/);
    // A valid library file is not necessarily the PDF that supplied this quotation.
    const bound = boundSources?.get(number);
    if (bound && bound.size !== 1) return true;
    const matches = sources.filter(({ title, sha256 }) => {
      if (tagged && (!/^[a-f0-9]{64}$/.test(tagged[1]!) || sha256 !== tagged[1])) return false;
      return (
        entry === title ||
        entry.startsWith(title + ' (') ||
        entry.startsWith(title + '。') ||
        entry.startsWith(title + '. ')
      );
    });
    const digest = matches[0]?.sha256;
    return matches.length !== 1 || !!(bound && (!digest || !bound.has(digest)));
  });
  const validCitationCount = referenced.length - unresolvedCitations.length;
  return {
    wordCount: body.replace(/\s+/g, '').length,
    matchedSections,
    missingSections,
    citationCount: numbers.length,
    validCitationCount,
    unresolvedCitations,
    aiDisclosureLine:
      'AI Assistance Statement: Disclose the ScholarWeave features used and describe the checks performed by the authors.',
    score: Math.min(
      unresolvedCitations.length ? 99 : 100,
      Math.round(
        (coreMatches / core.length) * 75 +
          (referenced.length ? (25 * validCitationCount) / referenced.length : 0),
      ),
    ),
  };
}

interface OutlinePaper {
  id: string;
  arxivId?: string;
  hasBinary?: boolean;
  chunks: HierarchicalChunk[];
}

/** Build a research plan anchored to excerpts in the user's library. */
export function buildGroundedWritingOutline<P extends OutlinePaper>(
  idea: string,
  papers: readonly P[],
  formatReference: (paper: P) => string,
): string | null {
  if (!idea.trim()) return null;
  const editions = new Map<string, P>();
  for (const paper of papers) {
    const key = paper.arxivId ? 'arxiv:' + paper.arxivId.replace(/v\d+$/i, '') : 'id:' + paper.id;
    const prev = editions.get(key);
    const version = (p: P) => Number(p.arxivId?.match(/v(\d+)$/i)?.[1] ?? 0);
    if (
      !prev ||
      (paper.hasBinary !== false && (prev.hasBinary === false || version(paper) > version(prev)))
    )
      editions.set(key, paper);
  }
  const byId = new Map([...editions.values()].map((paper) => [paper.id, paper]));
  const hits = searchChunks(
    [...byId.values()].flatMap((paper) => paper.chunks),
    idea,
    { topK: 30 },
  );
  const references: string[] = [];
  const excerpts: string[] = [];
  const used = new Set<string>();
  for (const { chunk, matchedTerms } of hits) {
    const paper = byId.get(chunk.paperId);
    if (!paper || used.has(chunk.paperId) || !matchedTerms.length) continue;
    const text = chunk.text
      .replace(/\s+/g, ' ')
      .replace(/\[(\d+)\]/g, '〔$1〕')
      .trim();
    if (!text) continue;
    const normalized = text.toLowerCase();
    const match = matchedTerms
      .map((term) => normalized.indexOf(term.toLowerCase()))
      .find((index) => index >= 0);
    if (match === undefined) continue;
    const start = Math.max(0, match - 75);
    const end = Math.min(text.length, start + 250);
    used.add(chunk.paperId);
    references.push(`[${references.length + 1}] ${formatReference(paper).replace(/\s+/g, ' ')}`);
    excerpts.push(
      `- [${references.length}] · ${paper.hasBinary === false ? '摘要' : `第 ${chunk.pageStart} 页${chunk.pageEnd > chunk.pageStart ? `–${chunk.pageEnd}` : ''}`} · “${start ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}”`,
    );
    if (references.length === 4) break;
  }
  if (!references.length) return null;
  return [
    '## 摘要',
    '研究目标 · ' + idea.trim().replace(/\s+/g, ' '),
    '【待补】用数据概括方法、主要结果与适用范围。',
    '',
    '## 1. 引言',
    `研究问题 · ${idea.trim().replace(/\s+/g, ' ')}`,
    '【待补】说明问题的背景、已有方法的不足和研究假设。',
    '',
    '## 2. 相关工作',
    '文献原文摘录',
    ...excerpts,
    '',
    '【待补】比较上述研究的实验条件和局限，说明本研究与它们的联系。',
    '',
    '## 3. 方法',
    '【待补】说明研究对象、变量、数据来源和拟采用的方法。',
    '',
    '## 4. 实验与结果',
    '【待补】列出对照组、评价指标与可复现的实验步骤。实验结果与不确定性待实际测量后填写。',
    '',
    '## 5. 结论与展望',
    '【待补】依据实验结果回答研究问题，说明限制，并提出可检验的后续假设。',
    '',
    '## 参考文献',
    ...references,
  ].join('\n');
}
