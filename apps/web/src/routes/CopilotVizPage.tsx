import { useMemo, useState } from 'react';
import {
  DEMO_ABLATION_CSV,
  auditWritingDraft,
  renderMermaidFlowchartSvg,
  runVizCopilot,
  type ChartKind,
  type FigureTheme,
} from '@scholarweave/research-engine';
import { useWorkspace } from '../lib/workspace-store';

const DEFAULT_MERMAID_FLOW = `flowchart LR
  A[PDF多模态解析] --> B[双栏重排与OCR]
  B --> C[分层向量索引]
  C --> D[免疫抗幻觉核验]
  D --> E[出版级图表与综述]`;

export function CopilotVizPage() {
  const { papers } = useWorkspace();

  const [mode, setMode] = useState<'chart' | 'mermaid'>('chart');
  const [csv, setCsv] = useState(DEMO_ABLATION_CSV);
  const [mermaidFlow, setMermaidFlow] = useState(DEFAULT_MERMAID_FLOW);
  const [theme, setTheme] = useState<FigureTheme>('nature');
  const [chartKind, setChartKind] = useState<ChartKind>('bar');
  const [yCol, setYCol] = useState('BLEU');
  const [codeTab, setCodeTab] = useState<'tikz' | 'table' | 'mermaid'>('tikz');
  const [copied, setCopied] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [draft, setDraft] = useState(
    '## 1. 引言 (Introduction)\n研究长文档溯源与跨版本语义去重 [1]。\n## 2. 方法 (Methodology)\n采用双栏重排、本地 OCR 与因果免疫门禁核验 [2]。\n## 3. 实验 (Experiments)\nWMT14 英德任务达到 29.1 BLEU [3]。',
  );

  const viz = useMemo(
    () => runVizCopilot(csv, { theme, yCol, chartKind, title: `${yCol} Comparison` }),
    [csv, theme, yCol, chartKind],
  );
  const mermaidSvg = useMemo(
    () => renderMermaidFlowchartSvg(mermaidFlow, theme),
    [mermaidFlow, theme],
  );
  const writingAudit = useMemo(() => auditWritingDraft(draft), [draft]);

  const activeSvg = mode === 'chart' ? viz.svg : mermaidSvg;

  function copyCode() {
    const code =
      codeTab === 'tikz' ? viz.tikz : codeTab === 'table' ? viz.latexTable : viz.mermaid;
    void navigator.clipboard?.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  function downloadFile(filename: string, content: string, mime: string) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    setExportStatus(`已导出 ${filename}`);
    setTimeout(() => setExportStatus(null), 2000);
  }

  function downloadHighResPng() {
    const svgBlob = new Blob([activeSvg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const scale = 3; // 300-DPI equivalent HiDPI raster export
      const canvas = document.createElement('canvas');
      canvas.width = (img.width || 620) * scale;
      canvas.height = (img.height || 340) * scale;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0);
        const pngUrl = canvas.toDataURL('image/png');
        const a = document.createElement('a');
        a.href = pngUrl;
        a.download = `scholarweave-figure-${mode}-300dpi.png`;
        a.click();
        setExportStatus('已导出 300-DPI 高清 PNG');
        setTimeout(() => setExportStatus(null), 2000);
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  }

  async function handleCsvUpload(file: File | undefined) {
    if (!file) return;
    const text = await file.text();
    if (text.trim()) setCsv(text);
  }

  function insertCitationFromLibrary(title: string, arxivId?: string) {
    const nextNum = writingAudit.citationCount + 1;
    setDraft(
      (prev) =>
        `${prev.trimEnd()}\n- 引用支撑 [${nextNum}]：${title}${arxivId ? ` (arXiv:${arxivId})` : ''}。`,
    );
  }

  return (
    <div className="sw-enter flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
        <h1 className="m-0 text-[22px] font-semibold tracking-[-0.02em] text-ink">
          科研制图与写作
        </h1>
        <div className="sw-segmented">
          <button
            type="button"
            data-active={mode === 'chart'}
            onClick={() => setMode('chart')}
            className="sw-segmented-btn"
          >
            实验数据图表 (CSV)
          </button>
          <button
            type="button"
            data-active={mode === 'mermaid'}
            onClick={() => setMode('mermaid')}
            className="sw-segmented-btn"
          >
            方法架构图 (Mermaid SVG)
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="zhicheng-card flex flex-col gap-3">
          {mode === 'chart' ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-ink">实验 CSV 数据</span>
                  <label className="cursor-pointer rounded-full border border-line bg-bg-soft px-2.5 py-0.5 text-[11px] text-ink-2 hover:text-ink">
                    导入 CSV
                    <input
                      type="file"
                      accept=".csv,.tsv,text/csv"
                      className="sr-only"
                      onChange={(e) => void handleCsvUpload(e.target.files?.[0])}
                    />
                  </label>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <select
                    aria-label="图表类型"
                    value={chartKind}
                    onChange={(e) => setChartKind(e.target.value as ChartKind)}
                    className="rounded-lg border border-line-field bg-bg-soft px-2 py-1 text-xs"
                  >
                    <option value="bar">柱状图</option>
                    <option value="line">折线图</option>
                    <option value="scatter">散点回归 (R²)</option>
                    <option value="radar">多维雷达图</option>
                  </select>
                  <select
                    aria-label="期刊主题"
                    value={theme}
                    onChange={(e) => setTheme(e.target.value as FigureTheme)}
                    className="rounded-lg border border-line-field bg-bg-soft px-2 py-1 text-xs"
                  >
                    <option value="nature">Nature</option>
                    <option value="science">Science</option>
                    <option value="ieee">IEEE</option>
                    <option value="okabeIto">Okabe-Ito</option>
                  </select>
                  <select
                    aria-label="指标列"
                    value={yCol}
                    onChange={(e) => setYCol(e.target.value)}
                    className="rounded-lg border border-line-field bg-bg-soft px-2 py-1 text-xs"
                  >
                    {viz.dataset.numericColumns.map((col) => (
                      <option key={col} value={col}>
                        {col}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <textarea
                rows={6}
                value={csv}
                onChange={(e) => setCsv(e.target.value)}
                className="w-full rounded-xl border border-line-field bg-bg-soft p-2.5 font-mono text-xs text-ink"
              />
            </>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-ink">Mermaid 方法流程图代码</span>
                <select
                  aria-label="配色主题"
                  value={theme}
                  onChange={(e) => setTheme(e.target.value as FigureTheme)}
                  className="rounded-lg border border-line-field bg-bg-soft px-2 py-1 text-xs"
                >
                  <option value="nature">Nature</option>
                  <option value="science">Science</option>
                  <option value="ieee">IEEE</option>
                  <option value="okabeIto">Okabe-Ito</option>
                </select>
              </div>
              <textarea
                rows={6}
                value={mermaidFlow}
                onChange={(e) => setMermaidFlow(e.target.value)}
                className="w-full rounded-xl border border-line-field bg-bg-soft p-2.5 font-mono text-xs text-ink"
              />
            </>
          )}

          <div className="border-t border-line pt-2.5">
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-ink">学术写作蓝图自查</span>
              <span className="text-teal">
                {writingAudit.score}/100 · {writingAudit.citationCount} 处引用
              </span>
            </div>
            <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="text-ink-3">从文献库插入引用：</span>
              {papers.slice(0, 4).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => insertCitationFromLibrary(p.title, p.arxivId)}
                  className="rounded-full border border-line bg-bg-soft px-2 py-0.5 text-[10px] text-ink-2 hover:text-ink"
                >
                  + {p.title.slice(0, 16)}
                </button>
              ))}
            </div>
            <textarea
              rows={5}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              className="w-full rounded-xl border border-line-field bg-bg-soft p-2.5 text-xs text-ink"
            />
            {writingAudit.missingSections.length > 0 && (
              <p className="mt-1.5 mb-0 text-[11px] text-warn">
                待补全章节：{writingAudit.missingSections.join(' · ')}
              </p>
            )}
            <p className="mt-1 mb-0 text-[11px] text-ink-3">{writingAudit.aiDisclosureLine}</p>
          </div>
        </section>

        <section className="zhicheng-card flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-ink-2">
              {mode === 'chart'
                ? `出版级矢量预览${viz.rSquared !== undefined ? ` · R²=${viz.rSquared}` : ''}`
                : 'Mermaid 矢量架构图实时渲染'}
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  downloadFile(`scholarweave-${mode}.svg`, activeSvg, 'image/svg+xml;charset=utf-8')
                }
                className="rounded-lg border border-line bg-bg-soft px-2.5 py-1 text-[11px] text-ink-2 hover:text-ink"
              >
                下载 SVG
              </button>
              <button
                type="button"
                onClick={downloadHighResPng}
                className="rounded-lg bg-cta px-2.5 py-1 text-[11px] font-semibold text-cta-ink transition-all duration-150 hover:bg-cta-hover active:scale-[0.985]"
              >
                导出 300-DPI PNG
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadFile(
                    'scholarweave-figure.tex',
                    `${viz.tikz}\n\n${viz.latexTable}`,
                    'text/plain;charset=utf-8',
                  )
                }
                className="rounded-lg border border-line bg-bg-soft px-2.5 py-1 text-[11px] text-ink-2 hover:text-ink"
              >
                下载 .tex
              </button>
            </div>
          </div>

          {exportStatus && <div className="text-[11px] text-teal">{exportStatus}</div>}

          <div
            className="overflow-hidden rounded-xl border border-line bg-white p-2"
            dangerouslySetInnerHTML={{ __html: activeSvg }}
          />
          {mode === 'chart' && (
            <div className="flex flex-col gap-1 text-xs leading-relaxed text-ink-2">
              <p className="m-0">{viz.captionZh}</p>
              <p className="m-0 text-[11px] text-ink-3">{viz.captionEn}</p>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-1.5">
              {[
                { id: 'tikz', label: 'TikZ' },
                { id: 'table', label: 'LaTeX 三线表' },
                { id: 'mermaid', label: 'Mermaid' },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setCodeTab(t.id as typeof codeTab)}
                  className={
                    codeTab === t.id
                      ? 'rounded-full bg-cta px-3 py-1 text-xs font-semibold text-cta-ink transition-all duration-150 active:scale-[0.985]'
                      : 'rounded-full border border-line bg-bg-soft px-3 py-1 text-xs text-ink-2 transition-colors hover:border-line-strong hover:text-ink'
                  }
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          {(() => {
            const activeCode =
              codeTab === 'tikz' ? viz.tikz : codeTab === 'table' ? viz.latexTable : viz.mermaid;
            const langLabel =
              codeTab === 'tikz'
                ? 'LaTeX · TikZ'
                : codeTab === 'table'
                  ? 'LaTeX · booktabs'
                  : 'Mermaid';
            const lineCount = activeCode.split('\n').length;
            return (
              <div className="sw-code-frame">
                <div className="sw-code-frame-bar">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[10.5px] font-semibold text-ink">
                      {langLabel}
                    </span>
                    <span className="font-mono text-[10px] text-ink-3 tabular-nums">
                      {lineCount} lines
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={copyCode}
                    className={
                      copied
                        ? 'rounded-md border border-teal/40 bg-teal-wash px-2.5 py-0.5 text-[11px] font-medium text-teal'
                        : 'rounded-md border border-line bg-card px-2.5 py-0.5 text-[11px] font-medium text-ink-2 transition-colors hover:border-line-strong hover:text-ink'
                    }
                  >
                    {copied ? '已复制 ✓' : '复制'}
                  </button>
                </div>
                <pre className="sw-code-frame-body max-h-48">{activeCode}</pre>
              </div>
            );
          })()}
        </section>
      </div>
    </div>
  );
}
