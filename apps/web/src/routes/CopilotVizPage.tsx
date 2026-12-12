import { useEffect, useMemo, useRef, useState } from 'react';
import {
  DEMO_ABLATION_CSV,
  auditWritingDraft,
  buildGroundedWritingOutline,
  renderMermaidFlowchartSvg,
  prepareVizData,
  planVizChart,
  describeVizChart,
  renderVizCode,
  renderVizSvg,
  splitWritingReferences,
  type ChartKind,
  type FigureTheme,
  type MetricDirection,
} from '@scholarweave/research-engine';
import { translateAcademicText, translationAvailable } from '../lib/academic-translation';
import { useWorkspace, type WorkspacePaper } from '../lib/workspace-store';

const DEFAULT_MERMAID_FLOW = `flowchart LR
  A[PDF多模态解析] --> B[双栏重排与OCR]
  B --> C[分层倒排索引]
  C --> D[免疫抗幻觉核验]
  D --> E[出版级图表与综述]`;

type AttachedCsv = { name: string; content: string };

function citationEntry(paper: WorkspacePaper): string {
  const metadata = [paper.year, paper.arxivId ? `arXiv:${paper.arxivId}` : '本地文献库'].filter(
    Boolean,
  );
  return `${paper.title} (${metadata.join(' · ')})`;
}

export function CopilotVizPage({
  attachedCsv,
  onCsvChange,
}: {
  attachedCsv?: AttachedCsv | null;
  onCsvChange?: (csv: AttachedCsv | null) => void;
} = {}) {
  const { papers, selectedPaperIds, llmConfig, serverLlm } = useWorkspace();
  const library = useMemo(
    () => papers.filter((paper) => paper.source !== 'demo' && selectedPaperIds.includes(paper.id)),
    [papers, selectedPaperIds],
  );

  const [mode, setMode] = useState<'chart' | 'mermaid'>('chart');
  const [localCsv, setLocalCsv] = useState<AttachedCsv | null>(null);
  const csvSource = attachedCsv === undefined ? localCsv : attachedCsv;
  const csv = csvSource?.content ?? DEMO_ABLATION_CSV;
  const [mermaidFlow, setMermaidFlow] = useState(DEFAULT_MERMAID_FLOW);
  const [theme, setTheme] = useState<FigureTheme>('nature');
  const [chartKind, setChartKind] = useState<ChartKind>('bar');
  const [yCol, setYCol] = useState('');
  const [xCol, setXCol] = useState('');
  const [direction, setDirection] = useState<MetricDirection>('auto');
  const [summaryRow, setSummaryRow] = useState(true);
  const [codeTab, setCodeTab] = useState<'tikz' | 'table' | 'mermaid'>('tikz');
  const [copied, setCopied] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [idea, setIdea] = useState('');
  const [writingStatus, setWritingStatus] = useState('');
  const [translation, setTranslation] = useState('');
  const [translating, setTranslating] = useState(false);
  const translationAbort = useRef<AbortController | null>(null);

  useEffect(() => () => translationAbort.current?.abort(), []);

  const data = useMemo(() => prepareVizData(csv), [csv]);
  const viz = useMemo(
    () => planVizChart(data, { yCol, xCol, chartKind }),
    [data, yCol, xCol, chartKind],
  );
  const captions = useMemo(() => describeVizChart(viz, direction), [viz, direction]);
  const activeSvg = useMemo(
    () =>
      mode === 'chart' ? renderVizSvg(viz, theme) : renderMermaidFlowchartSvg(mermaidFlow, theme),
    [mode, viz, theme, mermaidFlow],
  );
  // Only TikZ uses the palette; the summary checkbox affects just booktabs.
  const codeTheme = codeTab === 'tikz' ? theme : undefined;
  const includeSummaryRow = codeTab === 'table' ? summaryRow : undefined;
  const copyableCode = useMemo(() => {
    if (mode === 'mermaid') return mermaidFlow;
    if (codeTab === 'table' && !viz.dataset.rows.length) return '';
    return renderVizCode(viz, codeTab, { theme: codeTheme, includeSummaryRow });
  }, [mode, mermaidFlow, viz, codeTab, codeTheme, includeSummaryRow]);
  const writingAudit = useMemo(
    () =>
      auditWritingDraft(
        draft,
        library.map((paper) => paper.title),
      ),
    [draft, library],
  );
  const svgAvailable = mode === 'chart' ? viz.chartAvailable : activeSvg.includes('<marker');
  const activeCode =
    copyableCode ||
    (mode === 'mermaid' ? '请在左侧输入流程图代码。' : '') ||
    (codeTab === 'mermaid' && viz.chartAvailable
      ? 'Mermaid XY Chart 支持柱状图和折线图。可使用 TikZ 导出当前图表。'
      : '请导入数据并配置图表。');
  const langLabel =
    mode === 'mermaid' || codeTab === 'mermaid'
      ? 'Mermaid'
      : codeTab === 'table'
        ? 'LaTeX · booktabs'
        : 'LaTeX · TikZ / pgfplots';

  function changeCsv(value: AttachedCsv | null) {
    if (attachedCsv === undefined) setLocalCsv(value);
    onCsvChange?.(value);
  }

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(copyableCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setExportStatus('复制失败，请选择下方代码手动复制。');
    }
  }

  function generateOutline() {
    const outline = buildGroundedWritingOutline(idea, library, citationEntry);
    if (!outline) {
      setWritingStatus('未找到与想法匹配的文献原文。请导入相关论文，或改用论文中的关键词。');
      return;
    }
    setDraft(outline);
    setWritingStatus('提纲已引用文献原文与页码。请结合自己的实验补写结果。');
  }

  async function translateDraft(target: 'zh' | 'en') {
    const controller = new AbortController();
    translationAbort.current = controller;
    setTranslating(true);
    setTranslation('');
    setWritingStatus('');
    try {
      const { body, bibliography } = splitWritingReferences(draft);
      const result = await translateAcademicText(body, {
        llmConfig,
        serverLlm,
        target,
        signal: controller.signal,
      });
      if (!controller.signal.aborted)
        setTranslation([result, bibliography].filter(Boolean).join('\n\n'));
    } catch {
      if (!controller.signal.aborted) setWritingStatus('翻译失败，请检查模型设置后重试。');
    } finally {
      if (translationAbort.current === controller) setTranslating(false);
    }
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
      const scale = 3;
      const [, width, height] = /viewBox="0 0 (\d+) (\d+)"/.exec(activeSvg) ?? [];
      const canvas = document.createElement('canvas');
      canvas.width = (Number(width) || img.width || 620) * scale;
      canvas.height = (Number(height) || img.height || 340) * scale;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const pngUrl = canvas.toDataURL('image/png');
        const a = document.createElement('a');
        a.href = pngUrl;
        a.download = `scholarweave-figure-${mode}-3x.png`;
        a.click();
        setExportStatus('已导出 3× 高清 PNG');
        setTimeout(() => setExportStatus(null), 2000);
      }
      URL.revokeObjectURL(url);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setExportStatus('PNG 导出失败。');
    };
    img.src = url;
  }

  async function handleCsvUpload(file: File | undefined) {
    if (!file) return;
    try {
      const text = await file.text();
      if (!text.trim()) {
        setExportStatus('CSV 文件为空。');
        return;
      }
      changeCsv({ name: file.name, content: text });
      setYCol('');
      setXCol('');
      setDirection('auto');
      setExportStatus(null);
    } catch {
      setExportStatus('无法读取 CSV 文件。');
    }
  }

  function insertCitationFromLibrary(paper: WorkspacePaper) {
    setDraft((previous) => {
      const { body, bibliography, entries } = splitWritingReferences(previous);
      const reference = citationEntry(paper);
      const existing = entries.find((entry) => entry.text === reference);
      const seen = Array.from(previous.matchAll(/\[(\d+)\]/g), (match) => Number(match[1]));
      const number = existing?.number ?? Math.max(0, ...seen.filter(Number.isSafeInteger)) + 1;
      const newEntry = existing ? '' : `\n[${number}] ${reference}`;
      return `${body.trimEnd()} [${number}]\n\n${bibliography.trimEnd() || '## 参考文献'}${newEntry}`.trimStart();
    });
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
                      onChange={(e) => {
                        void handleCsvUpload(e.target.files?.[0]);
                        e.target.value = '';
                      }}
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
                    <option value="scatter">散点图</option>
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
                  {chartKind !== 'radar' && (
                    <>
                      <select
                        aria-label="指标列"
                        value={viz.yColumn ?? ''}
                        onChange={(e) => {
                          setYCol(e.target.value);
                          setDirection('auto');
                        }}
                        className="rounded-lg border border-line-field bg-bg-soft px-2 py-1 text-xs"
                      >
                        {!viz.yColumn && <option value="">无数值列</option>}
                        {viz.dataset.numericColumns.map((col) => (
                          <option key={col}>{col}</option>
                        ))}
                      </select>
                      <select
                        aria-label="指标方向"
                        value={direction}
                        onChange={(e) => setDirection(e.target.value as MetricDirection)}
                        className="rounded-lg border border-line-field bg-bg-soft px-2 py-1 text-xs"
                      >
                        <option value="auto">自动识别</option>
                        <option value="lower">越小越好</option>
                        <option value="higher">越大越好</option>
                        <option value="neutral">仅描述</option>
                      </select>
                    </>
                  )}
                  {chartKind === 'scatter' && (
                    <select
                      aria-label="散点图横轴"
                      value={viz.xColumn ?? ''}
                      onChange={(e) => setXCol(e.target.value)}
                      className="rounded-lg border border-line-field bg-bg-soft px-2 py-1 text-xs"
                    >
                      <option value="">选择横轴数值列</option>
                      {viz.dataset.numericColumns
                        .filter((col) => col !== viz.yColumn)
                        .map((col) => (
                          <option key={col}>{col}</option>
                        ))}
                    </select>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 text-xs text-ink-3">
                <span className="min-w-0 truncate">{csvSource?.name ?? '演示数据'}</span>
                {csvSource && (
                  <button
                    type="button"
                    onClick={() => changeCsv(null)}
                    className="shrink-0 underline"
                  >
                    恢复示例
                  </button>
                )}
              </div>
              <textarea
                aria-label="实验 CSV 数据"
                rows={6}
                value={csv}
                onChange={(e) =>
                  changeCsv({ name: csvSource?.name ?? '手动录入.csv', content: e.target.value })
                }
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
                aria-label="Mermaid 方法流程图代码"
                rows={6}
                value={mermaidFlow}
                onChange={(e) => setMermaidFlow(e.target.value)}
                className="w-full rounded-xl border border-line-field bg-bg-soft p-2.5 font-mono text-xs text-ink"
              />
            </>
          )}

          <div className="flex flex-col gap-2 border-t border-line pt-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-ink">学术写作蓝图自查</span>
              <span className="text-teal">
                结构与引用 {writingAudit.score}/100 · {writingAudit.validCitationCount} 条已匹配文献
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <input
                value={idea}
                onChange={(e) => setIdea(e.target.value)}
                aria-label="研究想法"
                placeholder="输入研究想法或文献关键词"
                className="min-w-0 flex-1 rounded-lg border border-line-field bg-bg-soft p-2 text-xs"
              />
              <button
                type="button"
                onClick={generateOutline}
                disabled={!idea.trim() || translating}
                className="rounded-lg border border-line px-2 py-1 text-xs disabled:opacity-50"
              >
                {draft.trim() ? '以文献提纲替换草稿' : '从文献生成提纲'}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              {library.length ? (
                <select
                  aria-label="从文献库插入引用"
                  value=""
                  onChange={(event) => {
                    const paper = library.find((entry) => entry.id === event.target.value);
                    if (paper) insertCitationFromLibrary(paper);
                  }}
                  className="w-full min-w-0 rounded-lg border border-line-field bg-bg-soft p-1.5"
                >
                  <option value="">从文献库插入引用</option>
                  {library.map((paper) => (
                    <option key={paper.id} value={paper.id}>
                      {paper.title}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="text-ink-3">导入并勾选论文后即可生成提纲和插入引用。</span>
              )}
            </div>
            <textarea
              aria-label="学术草稿"
              rows={8}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="在此编辑草稿，或从文献生成带参考文献的提纲。"
              className="w-full rounded-xl border border-line-field bg-bg-soft p-2.5 text-xs text-ink"
            />
            {writingAudit.missingSections.length > 0 && (
              <p className="m-0 text-[11px] text-warn">
                待补全章节 · {writingAudit.missingSections.join(' · ')}
              </p>
            )}
            {writingAudit.unresolvedCitations.length > 0 && (
              <p className="m-0 text-[11px] text-warn">
                未匹配文献库条目 ·{' '}
                {writingAudit.unresolvedCitations.map((number) => `[${number}]`).join('、')}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {(
                [
                  { target: 'en', label: '学术中译英' },
                  { target: 'zh', label: '学术英译中' },
                ] as const
              ).map(({ target, label }) => (
                <button
                  key={target}
                  type="button"
                  onClick={() => void translateDraft(target)}
                  disabled={
                    !draft.trim() || translating || !translationAvailable(llmConfig, serverLlm)
                  }
                  className="rounded-lg border border-line px-2 py-1 disabled:opacity-50"
                >
                  {label}
                </button>
              ))}
              {translating && (
                <button
                  type="button"
                  onClick={() => translationAbort.current?.abort()}
                  className="rounded-lg border border-line px-2 py-1"
                >
                  取消翻译
                </button>
              )}
              {!translationAvailable(llmConfig, serverLlm) && (
                <span className="text-ink-3">连接可用的语言模型后可翻译。</span>
              )}
            </div>
            {writingStatus && (
              <p role="status" className="m-0 text-xs text-ink-2">
                {writingStatus}
              </p>
            )}
            {translation && (
              <textarea
                aria-label="学术翻译结果"
                readOnly
                rows={7}
                value={translation}
                className="w-full rounded-xl border border-line-field bg-bg-soft p-2.5 text-xs"
              />
            )}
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
                disabled={!svgAvailable}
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
                disabled={!svgAvailable}
                className="rounded-lg bg-cta px-2.5 py-1 text-[11px] font-semibold text-cta-ink transition-all duration-150 hover:bg-cta-hover active:scale-[0.985]"
              >
                导出 3× PNG
              </button>
              {copyableCode && (
                <button
                  type="button"
                  onClick={() =>
                    downloadFile(
                      mode === 'mermaid' || codeTab === 'mermaid'
                        ? 'scholarweave-figure.mmd'
                        : codeTab === 'table'
                          ? 'scholarweave-table.tex'
                          : 'scholarweave-figure.tex',
                      copyableCode,
                      'text/plain;charset=utf-8',
                    )
                  }
                  className="rounded-lg border border-line bg-bg-soft px-2.5 py-1 text-[11px] text-ink-2 hover:text-ink"
                >
                  {mode === 'mermaid' || codeTab === 'mermaid' ? '下载 .mmd' : '下载 .tex'}
                </button>
              )}
            </div>
          </div>

          {exportStatus && <div className="text-[11px] text-teal">{exportStatus}</div>}

          <div
            className="overflow-hidden rounded-xl border border-line bg-white p-2"
            dangerouslySetInnerHTML={{ __html: activeSvg }}
          />
          {mode === 'chart' && (
            <div className="flex flex-col gap-1 text-xs leading-relaxed text-ink-2">
              <p className="m-0">{captions.captionZh}</p>
              <p className="m-0 text-[11px] text-ink-3">{captions.captionEn}</p>
            </div>
          )}

          {mode === 'chart' && (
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
          )}
          {mode === 'chart' && codeTab === 'table' && viz.dataset.rows.length > 0 && (
            <>
              <label className="flex items-center gap-2 text-xs text-ink-2">
                <input
                  type="checkbox"
                  checked={summaryRow}
                  onChange={(e) => setSummaryRow(e.target.checked)}
                />
                汇总行（均值 ± 总体标准差）
              </label>
              <div className="max-h-64 overflow-auto rounded-lg border border-line">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr>
                      {viz.dataset.headers.map((column) => (
                        <th key={column} className="border-b border-line px-2 py-1">
                          {column}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {viz.dataset.rows.map((row, index) => (
                      <tr key={index}>
                        {viz.dataset.headers.map((column) => (
                          <td key={column} className="px-2 py-1">
                            {row[column]}
                          </td>
                        ))}
                      </tr>
                    ))}
                    {summaryRow && viz.stats.length > 0 && (
                      <tr aria-label="均值 ± 总体标准差">
                        {viz.dataset.headers.map((column) => {
                          const stat = viz.stats.find((entry) => entry.column === column);
                          return (
                            <td key={column} className="border-t border-line px-2 py-1">
                              {stat
                                ? `${stat.mean.toFixed(2)} ± ${stat.std.toFixed(2)}`
                                : '均值 ± SD'}
                            </td>
                          );
                        })}
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}
          <div className="sw-code-frame">
            <div className="sw-code-frame-bar">
              <span className="font-mono text-[10.5px] font-semibold text-ink">{langLabel}</span>
              <button
                type="button"
                onClick={() => void copyCode()}
                disabled={!copyableCode}
                className="rounded-md border border-line bg-card px-2.5 py-0.5 text-[11px] font-medium text-ink-2 disabled:opacity-50"
              >
                {copied ? '已复制 ✓' : '复制'}
              </button>
            </div>
            <pre className="sw-code-frame-body max-h-48">{activeCode}</pre>
          </div>
        </section>
      </div>
    </div>
  );
}
