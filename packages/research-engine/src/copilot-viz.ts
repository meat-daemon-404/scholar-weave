/**
 * 学术写作与 CSV -> SVG / TikZ / LaTeX Table / Mermaid 可视化 Copilot 引擎（纯函数，零 IO）
 * - 解析实验 CSV/TSV 数据，确定性计算均值/标准差/最小值/最大值/线性回归 R²
 * - 生成 Nature / Science / IEEE / Okabe-Ito 出版级 SVG 图表（柱状图、折线图、散点回归 R²、多维雷达图）
 * - 生成 LaTeX TikZ (pgfplots)、LaTeX booktabs 三线表与 Mermaid (xychart-beta / flowchart SVG 预览)
 * - 自动生成基于确定性统计值的中英双语 Figure Caption（绝不编造数字）
 * - 写作蓝图自查 + AI 披露声明生成
 */

export type FigureTheme = 'nature' | 'science' | 'ieee' | 'okabeIto';
export type ChartKind = 'bar' | 'line' | 'scatter' | 'radar';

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
  aiDisclosureLine: string;
  score: number;
}

const THEME_PALETTES: Record<FigureTheme, string[]> = {
  nature: ['#E64B35', '#4DBBD5', '#00A087', '#3C5488', '#F39B7F'],
  science: ['#3B4992', '#EE0000', '#008B45', '#631879', '#008280'],
  ieee: ['#0072B2', '#D55E00', '#009E73', '#CC79A7', '#495057'],
  okabeIto: ['#0072B2', '#E69F00', '#009E73', '#CC79A7', '#56B4E9'],
};

/** 解析 CSV/TSV 数据集 */
export function parseCsvDataset(csvText: string): CsvDataset {
  const lines = String(csvText || '')
    .trim()
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const headerLine = lines[0];
  if (lines.length < 2 || !headerLine) {
    return { headers: [], rows: [], numericColumns: [], labelColumn: '' };
  }
  const sep = headerLine.includes('\t') ? '\t' : ',';
  const headers = headerLine.split(sep).map((h) => h.trim());
  const rows: Array<Record<string, string | number>> = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const cells = line.split(sep).map((c) => c.trim());
    const row: Record<string, string | number> = {};
    for (let j = 0; j < headers.length; j++) {
      const header = headers[j];
      if (!header) continue;
      const raw = cells[j] ?? '';
      const num = Number(raw);
      row[header] = raw !== '' && Number.isFinite(num) ? num : raw;
    }
    rows.push(row);
  }

  const numericColumns = headers.filter((h) => rows.every((r) => typeof r[h] === 'number'));
  const labelColumn = headers.find((h) => !numericColumns.includes(h)) ?? headers[0] ?? '';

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
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return undefined;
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
  if (denX === 0) return undefined;
  const slope = num / denX;
  const intercept = meanY - slope * meanX;
  const rSquared = denY === 0 ? 1 : (num * num) / (denX * denY);
  return {
    slope: Number(slope.toFixed(4)),
    intercept: Number(intercept.toFixed(4)),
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

function buildRadarSvg(dataset: CsvDataset, theme: FigureTheme, title: string): string {
  const palette = THEME_PALETTES[theme];
  const cols = dataset.numericColumns.slice(0, 6);
  const width = 620;
  const height = 340;
  const cx = 250;
  const cy = 180;
  const radius = 112;

  if (cols.length < 3 || dataset.rows.length === 0) {
    return buildPublicationChartSvg(dataset, { title, theme, chartKind: 'bar' });
  }

  const maxPerCol = cols.map((c) => Math.max(...dataset.rows.map((r) => Math.abs(Number(r[c]))), 1));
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
        `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" font-size="11" font-weight="600" fill="#1e293b">${escapeXml(c)}</text>`
      );
    })
    .join('\n  ');

  const polygons = dataset.rows
    .slice(0, 5)
    .map((row, rIdx) => {
      const color = palette[rIdx % palette.length] ?? '#0072B2';
      const pts = cols
        .map((c, cIdx) => {
          const angle = (Math.PI * 2 * cIdx) / cols.length - Math.PI / 2;
          const norm = Math.max(0.08, Math.abs(Number(row[c])) / (maxPerCol[cIdx] ?? 1));
          return `${(cx + Math.cos(angle) * radius * norm).toFixed(1)},${(cy + Math.sin(angle) * radius * norm).toFixed(1)}`;
        })
        .join(' ');
      const label = String(row[dataset.labelColumn] ?? `Row ${rIdx + 1}`);
      const ly = 72 + rIdx * 24;
      return (
        `<polygon points="${pts}" fill="${color}" fill-opacity="0.18" stroke="${color}" stroke-width="2" />` +
        `<rect x="442" y="${ly - 9}" width="12" height="12" rx="2" fill="${color}" />` +
        `<text x="460" y="${ly + 1}" font-size="11" fill="#1e293b">${escapeXml(label.slice(0, 18))}</text>`
      );
    })
    .join('\n  ');

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" style="background:#ffffff;font-family:Helvetica,Arial,sans-serif">`,
    `  <text x="28" y="28" font-size="14" font-weight="700" fill="#0f172a">${escapeXml(title)} (Multi-Metric Radar)</text>`,
    `  ${rings}`,
    `  ${axes}`,
    `  ${polygons}`,
    `</svg>`,
  ].join('\n');
}

/** 生成出版级 SVG（柱状图 / 折线图 / 散点线性回归 R² / 多维雷达图） */
export function buildPublicationChartSvg(
  dataset: CsvDataset,
  opts: { title?: string; theme?: FigureTheme; yCol?: string; chartKind?: ChartKind } = {},
): string {
  const theme = opts.theme ?? 'nature';
  const chartKind = opts.chartKind ?? 'bar';
  const palette = THEME_PALETTES[theme];
  const yCol =
    opts.yCol && dataset.numericColumns.includes(opts.yCol)
      ? opts.yCol
      : dataset.numericColumns[0];

  if (!yCol || !dataset.rows.length) {
    return '<svg xmlns="http://www.w3.org/2000/svg" width="560" height="240"><text x="20" y="40" font-size="14">No numeric data to plot</text></svg>';
  }

  const title = opts.title || `${yCol} Comparison (${theme.toUpperCase()} Style)`;
  if (chartKind === 'radar') {
    return buildRadarSvg(dataset, theme, title);
  }

  const width = 620;
  const height = 340;
  const pad = { top: 48, right: 28, bottom: 64, left: 64 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  if (chartKind === 'scatter') {
    const xCol = dataset.numericColumns.find((c) => c !== yCol) ?? 'Index';
    const xs = dataset.rows.map((r, idx) => (xCol === 'Index' ? idx + 1 : Number(r[xCol])));
    const ys = dataset.rows.map((r) => Number(r[yCol]));
    const reg = computeLinearRegression(xs, ys, xCol, yCol);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const spanX = Math.max(1e-6, maxX - minX);
    const minY = Math.min(...ys) * 0.92;
    const maxY = Math.max(...ys) * 1.08;
    const spanY = Math.max(1e-6, maxY - minY);

    const mapX = (x: number) => pad.left + ((x - minX) / spanX) * plotW;
    const mapY = (y: number) => pad.top + plotH - ((y - minY) / spanY) * plotH;

    const trendSvg = reg
      ? `<line x1="${mapX(minX).toFixed(1)}" y1="${mapY(reg.slope * minX + reg.intercept).toFixed(1)}" x2="${mapX(maxX).toFixed(1)}" y2="${mapY(reg.slope * maxX + reg.intercept).toFixed(1)}" stroke="${palette[0] ?? '#E64B35'}" stroke-width="2" stroke-dasharray="6 4" />` +
        `<rect x="${pad.left + plotW - 165}" y="${pad.top + 6}" width="158" height="24" rx="4" fill="#f8fafc" stroke="#cbd5e1" />` +
        `<text x="${pad.left + plotW - 86}" y="${pad.top + 22}" text-anchor="middle" font-size="11" font-weight="700" fill="#0f172a">R² = ${reg.rSquared.toFixed(3)} · slope = ${reg.slope.toFixed(2)}</text>`
      : '';

    const dotsSvg = dataset.rows
      .map((row, idx) => {
        const cx = mapX(xs[idx] ?? 0);
        const cy = mapY(ys[idx] ?? 0);
        const color = palette[idx % palette.length] ?? '#0072B2';
        const label = String(row[dataset.labelColumn] ?? idx + 1);
        return (
          `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="6" fill="${color}" stroke="#ffffff" stroke-width="1.5" />` +
          `<text x="${cx.toFixed(1)}" y="${(cy - 10).toFixed(1)}" text-anchor="middle" font-size="10" fill="#1e293b">${escapeXml(label.slice(0, 12))}</text>`
        );
      })
      .join('\n  ');

    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
      const val = minY + t * spanY;
      const y = pad.top + plotH - t * plotH;
      return `<line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${pad.left + plotW}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-width="1" /><text x="${pad.left - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10.5" fill="#475569">${val.toFixed(1)}</text>`;
    });

    return [
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" style="background:#ffffff;font-family:Helvetica,Arial,sans-serif">`,
      `  <text x="${pad.left}" y="26" font-size="14" font-weight="700" fill="#0f172a">${escapeXml(title)} (${escapeXml(xCol)} vs ${escapeXml(yCol)})</text>`,
      `  ${yTicks.join('\n  ')}`,
      `  <line x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${pad.top + plotH}" stroke="#0f172a" stroke-width="1.2" />`,
      `  <line x1="${pad.left}" y1="${pad.top + plotH}" x2="${pad.left + plotW}" y2="${pad.top + plotH}" stroke="#0f172a" stroke-width="1.2" />`,
      `  ${trendSvg}`,
      `  ${dotsSvg}`,
      `  <text x="${pad.left + plotW / 2}" y="${height - 14}" text-anchor="middle" font-size="12" fill="#0f172a">${escapeXml(xCol)}</text>`,
      `</svg>`,
    ].join('\n');
  }

  const vals = dataset.rows.map((r) => Number(r[yCol]));
  const maxVal = Math.max(...vals, 1) * 1.12;
  const minVal = Math.min(0, ...vals);
  const range = Math.max(1e-6, maxVal - minVal);

  const barSlot = plotW / dataset.rows.length;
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
        (pt) =>
          `<circle cx="${pt.cx.toFixed(1)}" cy="${pt.cy.toFixed(1)}" r="5" fill="${pt.color}" stroke="#ffffff" stroke-width="1.5" />` +
          `<text x="${pt.cx.toFixed(1)}" y="${(pt.cy - 10).toFixed(1)}" text-anchor="middle" font-size="11" fill="#1e293b">${pt.val}</text>` +
          `<text x="${pt.cx.toFixed(1)}" y="${pad.top + plotH + 18}" text-anchor="middle" font-size="11" fill="#334155">${escapeXml(pt.label.slice(0, 14))}</text>`,
      ),
    ].join('\n  ');
  } else {
    marksSvg = dataset.rows
      .map((row, idx) => {
        const val = Number(row[yCol]);
        const label = String(row[dataset.labelColumn] ?? idx + 1);
        const h = ((val - minVal) / range) * plotH;
        const x = pad.left + idx * barSlot + (barSlot - barW) / 2;
        const y = pad.top + plotH - h;
        const color = palette[idx % palette.length];
        return [
          `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" fill="${color}" rx="2" />`,
          `<text x="${(x + barW / 2).toFixed(1)}" y="${(y - 6).toFixed(1)}" text-anchor="middle" font-size="11" fill="#1e293b">${val}</text>`,
          `<text x="${(x + barW / 2).toFixed(1)}" y="${pad.top + plotH + 18}" text-anchor="middle" font-size="11" fill="#334155">${escapeXml(label.slice(0, 14))}</text>`,
        ].join('');
      })
      .join('\n  ');
  }

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const val = minVal + t * range;
    const y = pad.top + plotH - t * plotH;
    return [
      `<line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${pad.left + plotW}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-width="1" />`,
      `<text x="${pad.left - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10.5" fill="#475569">${val.toFixed(1)}</text>`,
    ].join('');
  });

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" style="background:#ffffff;font-family:Helvetica,Arial,sans-serif">`,
    `  <text x="${pad.left}" y="26" font-size="14" font-weight="700" fill="#0f172a">${escapeXml(title)}</text>`,
    `  ${yTicks.join('\n  ')}`,
    `  <line x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${pad.top + plotH}" stroke="#0f172a" stroke-width="1.2" />`,
    `  <line x1="${pad.left}" y1="${pad.top + plotH}" x2="${pad.left + plotW}" y2="${pad.top + plotH}" stroke="#0f172a" stroke-width="1.2" />`,
    `  ${marksSvg}`,
    `  <text x="${pad.left + plotW / 2}" y="${height - 12}" text-anchor="middle" font-size="12" fill="#0f172a">${escapeXml(dataset.labelColumn)}</text>`,
    `</svg>`,
  ].join('\n');
}

/** 生成出版级 LaTeX booktabs 三线表（默认附带数值列底部 Mean ± SD 汇总行） */
export function generateLatexTable(
  dataset: CsvDataset,
  captionOrOpts:
    | string
    | { caption?: string; includeSummaryRow?: boolean } = 'Experimental Results',
  opts?: { includeSummaryRow?: boolean },
): string {
  if (!dataset.headers.length || !dataset.rows.length) return '% Empty dataset';
  const caption =
    typeof captionOrOpts === 'string'
      ? captionOrOpts
      : (captionOrOpts.caption ?? 'Experimental Results');
  const includeSummaryRow =
    typeof captionOrOpts === 'object' && captionOrOpts !== null
      ? (captionOrOpts.includeSummaryRow ?? true)
      : (opts?.includeSummaryRow ?? true);

  const colSpec = dataset.headers
    .map((h) => (dataset.numericColumns.includes(h) ? 'r' : 'l'))
    .join(' ');
  const headerRow = dataset.headers.map((h) => `\\textbf{${h}}`).join(' & ') + ' \\\\';
  const bodyRows = dataset.rows.map(
    (r) => dataset.headers.map((h) => String(r[h] ?? '')).join(' & ') + ' \\\\',
  );

  const summaryLines: string[] = [];
  if (includeSummaryRow && dataset.numericColumns.length > 0) {
    const statsMap = new Map(computeColumnStats(dataset).map((s) => [s.column, s]));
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
    `\\caption{${caption}}`,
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

/** 生成 LaTeX TikZ / pgfplots 可编译代码 */
export function generateTikzCode(dataset: CsvDataset, yCol?: string, title = 'Experimental Results'): string {
  const targetCol =
    yCol && dataset.numericColumns.includes(yCol) ? yCol : dataset.numericColumns[0];
  if (!targetCol || !dataset.rows.length) return '% No numeric data';
  const labels = dataset.rows.map((r) => String(r[dataset.labelColumn])).join(', ');
  const coords = dataset.rows
    .map((r) => `(${String(r[dataset.labelColumn])}, ${Number(r[targetCol])})`)
    .join(' ');
  return [
    '\\begin{tikzpicture}',
    '\\begin{axis}[',
    `  title={${title}},`,
    '  ybar, bar width=16pt,',
    `  ylabel={${targetCol}},`,
    `  symbolic x coords={${labels}},`,
    '  xtick=data,',
    '  nodes near coords,',
    '  ymajorgrids=true, grid style=dashed,',
    '  width=0.92\\linewidth, height=6.5cm',
    ']',
    `\\addplot+[fill=blue!55!teal] coordinates { ${coords} };`,
    '\\end{axis}',
    '\\end{tikzpicture}',
  ].join('\n');
}

/** 生成 Mermaid xychart-beta 代码 */
export function generateMermaidCode(
  dataset: CsvDataset,
  yCol?: string,
  title = 'Experimental Comparison',
): string {
  const targetCol =
    yCol && dataset.numericColumns.includes(yCol) ? yCol : dataset.numericColumns[0];
  if (!targetCol || !dataset.rows.length) return '%% No numeric data';
  const labels = dataset.rows.map((r) => `"${String(r[dataset.labelColumn])}"`).join(', ');
  const values = dataset.rows.map((r) => Number(r[targetCol])).join(', ');
  const maxVal = Math.ceil(Math.max(...dataset.rows.map((r) => Number(r[targetCol])), 1) * 1.15);
  return [
    'xychart-beta',
    `  title "${title}"`,
    `  x-axis [${labels}]`,
    `  y-axis "${targetCol}" 0 --> ${maxVal}`,
    `  bar [${values}]`,
  ].join('\n');
}

/** 将 Mermaid flowchart LR/TD 文本实时渲染为矢量 SVG（离线零依赖，可直接下载） */
export function renderMermaidFlowchartSvg(source: string, theme: FigureTheme = 'nature'): string {
  const palette = THEME_PALETTES[theme];
  const nodeMap = new Map<string, string>();
  const edges: Array<{ from: string; to: string }> = [];

  for (const rawLine of String(source || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('%%') || /^(?:flowchart|graph)\b/i.test(line)) continue;
    const match = line.match(/^([A-Za-z0-9_]+)(?:\[([^\]]+)\])?\s*-->\s*([A-Za-z0-9_]+)(?:\[([^\]]+)\])?/);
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
  const width = Math.max(600, padX * 2 + nodeIds.length * boxW + (nodeIds.length - 1) * gap);
  const height = 160;
  const pos = new Map<string, { x: number; y: number }>();

  nodeIds.forEach((id, idx) => {
    pos.set(id, { x: padX + idx * (boxW + gap), y: 56 });
  });

  const edgeSvg = edges
    .map((e) => {
      const a = pos.get(e.from);
      const b = pos.get(e.to);
      if (!a || !b) return '';
      const x1 = a.x + boxW;
      const y1 = a.y + boxH / 2;
      const x2 = b.x;
      const y2 = b.y + boxH / 2;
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

/** 一键运行 CSV -> SVG + TikZ + LaTeX Table + Mermaid + 确定性统计图注 Copilot */
export function runVizCopilot(
  csvText: string,
  opts: {
    title?: string;
    theme?: FigureTheme;
    yCol?: string;
    chartKind?: ChartKind;
    includeSummaryRow?: boolean;
  } = {},
): VizCopilotResult {
  const dataset = parseCsvDataset(csvText);
  const stats = computeColumnStats(dataset);
  const yCol =
    opts.yCol && dataset.numericColumns.includes(opts.yCol)
      ? opts.yCol
      : dataset.numericColumns[0];
  const xCol = dataset.numericColumns.find((c) => c !== yCol) ?? 'Index';
  const regression =
    yCol && dataset.rows.length >= 2
      ? computeLinearRegression(
          dataset.rows.map((r, i) => (xCol === 'Index' ? i + 1 : Number(r[xCol]))),
          dataset.rows.map((r) => Number(r[yCol])),
          xCol,
          yCol,
        )
      : undefined;

  const primaryStat = stats.find((s) => s.column === yCol) ?? stats[0];
  const title = opts.title || (yCol ? `${yCol} Performance Comparison` : 'Chart');

  const bestRow =
    yCol && dataset.rows.length
      ? dataset.rows.reduce((a, b) => (Number(b[yCol]) > Number(a[yCol]) ? b : a), dataset.rows[0]!)
      : null;

  const r2NoteZh = regression ? `，线性回归 R²=${regression.rSquared}` : '';
  const r2NoteEn = regression ? `, linear R²=${regression.rSquared}` : '';

  const captionZh =
    primaryStat && bestRow
      ? `图注：不同 ${dataset.labelColumn} 在 ${primaryStat.column} 指标上的对比（n=${primaryStat.count}，均值=${primaryStat.mean}，标准差=${primaryStat.std}，区间 [${primaryStat.min}, ${primaryStat.max}]${r2NoteZh}）。其中 ${bestRow[dataset.labelColumn]} 取得最优值 ${bestRow[primaryStat.column]}。`
      : '图注：暂无足够数值列生成统计描述。';

  const captionEn =
    primaryStat && bestRow
      ? `Figure: Comparison of ${primaryStat.column} across ${dataset.labelColumn} (n=${primaryStat.count}, mean=${primaryStat.mean}, SD=${primaryStat.std}, range [${primaryStat.min}, ${primaryStat.max}]${r2NoteEn}). ${bestRow[dataset.labelColumn]} achieves the highest value (${bestRow[primaryStat.column]}).`
      : 'Figure: Insufficient numeric columns for statistical captioning.';

  return {
    dataset,
    stats,
    rSquared: regression?.rSquared,
    regression,
    svg: buildPublicationChartSvg(dataset, {
      title,
      theme: opts.theme,
      yCol,
      chartKind: opts.chartKind,
    }),
    tikz: generateTikzCode(dataset, yCol, title),
    latexTable: generateLatexTable(dataset, title, {
      includeSummaryRow: opts.includeSummaryRow,
    }),
    mermaid: generateMermaidCode(dataset, yCol, title),
    captionZh,
    captionEn,
  };
}

const BLUEPRINT_SECTIONS: Array<{ name: string; re: RegExp }> = [
  { name: '提出问题 / Introduction', re: /(?:提出问题|引言|Introduction|Background)/i },
  { name: '方法设计 / Methodology', re: /(?:方法|Methodology|Approach|Architecture)/i },
  { name: '实验结果 / Experiments', re: /(?:实验|Experiments|Evaluation|Results)/i },
  { name: '结论与展望 / Conclusion & Future Work', re: /(?:结论|展望|Conclusion|Future Work)/i },
];

export function auditWritingDraft(draft: string): WritingAuditResult {
  const text = String(draft || '');
  const matchedSections: string[] = [];
  const missingSections: string[] = [];
  for (const s of BLUEPRINT_SECTIONS) {
    if (s.re.test(text)) matchedSections.push(s.name);
    else missingSections.push(s.name);
  }
  const citations = text.match(/\[\d+\]/g) ?? [];
  const wordCount = text.replace(/\s+/g, '').length;
  const score = Math.min(
    100,
    Math.round((matchedSections.length / BLUEPRINT_SECTIONS.length) * 75 + Math.min(25, citations.length * 5)),
  );
  return {
    wordCount,
    matchedSections,
    missingSections,
    citationCount: citations.length,
    aiDisclosureLine:
      'AI Assistance Statement: Chart scripting and structural proofreading were assisted by ScholarWeave; all experimental data and scientific conclusions were verified by the authors.',
    score,
  };
}
