import { useMemo, useState } from 'react';
import {
  DEMO_ABLATION_CSV,
  auditWritingDraft,
  runVizCopilot,
  type ChartKind,
  type FigureTheme,
} from '@scholarweave/research-engine';

export function CopilotVizPage() {
  const [csv, setCsv] = useState(DEMO_ABLATION_CSV);
  const [theme, setTheme] = useState<FigureTheme>('nature');
  const [chartKind, setChartKind] = useState<ChartKind>('bar');
  const [yCol, setYCol] = useState('BLEU');
  const [codeTab, setCodeTab] = useState<'tikz' | 'mermaid'>('tikz');
  const [copied, setCopied] = useState(false);
  const [draft, setDraft] = useState(
    '## 1. 引言 (Introduction)\n研究长文档溯源 [1]。\n## 2. 方法 (Methodology)\n双栏重排与核验 [2]。\n## 3. 实验 (Experiments)\nWMT14 达到 29.1 BLEU [3]。',
  );

  const viz = useMemo(
    () => runVizCopilot(csv, { theme, yCol, chartKind, title: `${yCol} Comparison` }),
    [csv, theme, yCol, chartKind],
  );
  const writingAudit = useMemo(() => auditWritingDraft(draft), [draft]);

  function copyCode() {
    const code = codeTab === 'tikz' ? viz.tikz : viz.mermaid;
    void navigator.clipboard?.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="m-0 text-xl font-bold text-ink">写作与实验制图</h1>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="zhicheng-card flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-bold text-ink">CSV 数据</span>
            <div className="flex flex-wrap gap-1.5">
              <select
                aria-label="图表类型"
                value={chartKind}
                onChange={(e) => setChartKind(e.target.value as ChartKind)}
                className="rounded-lg border border-line-field bg-bg-soft px-2 py-1 text-xs"
              >
                <option value="bar">柱状图</option>
                <option value="line">折线图</option>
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
                  <option key={col} value={col}>{col}</option>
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

          <div className="border-t border-line pt-2.5">
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <span className="font-bold text-ink">草稿结构检查</span>
              <span className="text-teal">{writingAudit.score}/100 · {writingAudit.citationCount} 处引用</span>
            </div>
            <textarea
              rows={4}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              className="w-full rounded-xl border border-line-field bg-bg-soft p-2.5 text-xs text-ink"
            />
          </div>
        </section>

        <section className="zhicheng-card flex flex-col gap-3">
          <div className="overflow-hidden rounded-xl border border-line bg-white p-2" dangerouslySetInnerHTML={{ __html: viz.svg }} />
          <p className="m-0 text-xs leading-relaxed text-ink-2">{viz.captionZh}</p>

          <div className="flex items-center justify-between gap-2">
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => setCodeTab('tikz')}
                className={codeTab === 'tikz' ? 'rounded-full bg-white px-3 py-1 text-xs font-semibold text-black' : 'rounded-full border border-line bg-bg-soft px-3 py-1 text-xs text-ink-2'}
              >
                TikZ
              </button>
              <button
                type="button"
                onClick={() => setCodeTab('mermaid')}
                className={codeTab === 'mermaid' ? 'rounded-full bg-white px-3 py-1 text-xs font-semibold text-black' : 'rounded-full border border-line bg-bg-soft px-3 py-1 text-xs text-ink-2'}
              >
                Mermaid
              </button>
            </div>
            <button
              type="button"
              onClick={copyCode}
              className="rounded-full border border-line bg-bg-soft px-3 py-1 text-xs text-ink-2 hover:text-ink"
            >
              {copied ? '已复制 ✓' : '复制代码'}
            </button>
          </div>
          <pre className="m-0 max-h-48 overflow-auto rounded-xl border border-line bg-bg-soft p-2.5 font-mono text-xs text-ink">
            {codeTab === 'tikz' ? viz.tikz : viz.mermaid}
          </pre>
        </section>
      </div>
    </div>
  );
}
