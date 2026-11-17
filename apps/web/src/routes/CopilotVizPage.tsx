import { useMemo, useState } from 'react';
import {
  DEMO_ABLATION_CSV,
  auditWritingDraft,
  runVizCopilot,
  type FigureTheme,
} from '@scholarweave/research-engine';

export function CopilotVizPage() {
  const [csv, setCsv] = useState<string>(DEMO_ABLATION_CSV);
  const [theme, setTheme] = useState<FigureTheme>('nature');
  const [yCol, setYCol] = useState<string>('BLEU');
  const [codeTab, setCodeTab] = useState<'tikz' | 'mermaid'>('tikz');
  const [draft, setDraft] = useState<string>(
    '## 1. 提出问题 (Introduction)\n针对科研长文档解析与大模型幻觉问题，本文提出双核架构 [1]。\n## 2. 方法设计 (Methodology)\n采用双栏重排与 LCS 行级溯源验证机制 [2]。\n## 3. 实验结果 (Experiments)\n在 WMT 2014 与自建消融集上达到 29.1 BLEU [3]。',
  );

  const viz = useMemo(
    () => runVizCopilot(csv, { theme, yCol, title: `${yCol} Ablation Comparison` }),
    [csv, theme, yCol],
  );
  const writingAudit = useMemo(() => auditWritingDraft(draft), [draft]);

  return (
    <div className="flex flex-col gap-5">
      <section className="zhicheng-card">
        <span className="rounded-[var(--r-pill)] bg-gold-wash px-3 py-1 text-xs font-semibold text-gold-ink">
          Module 6 · 学术写作与 CSV → SVG / TikZ / Mermaid 可视化 Copilot
        </span>
        <h1 className="mt-2 text-2xl font-bold text-ink">
          实验数据一键生成出版级 SVG、LaTeX TikZ 与 Mermaid 图表及确定性双语图注
        </h1>
      </section>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        {/* 左：CSV 输入 + 控制 + 写作自查 */}
        <section className="zhicheng-card flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="m-0 text-lg font-bold text-ink">1. 实验数据 (CSV / TSV)</h2>
            <div className="flex flex-wrap gap-2">
              <select
                aria-label="期刊主题"
                value={theme}
                onChange={(e) => setTheme(e.target.value as FigureTheme)}
                className="rounded-[var(--r-sm)] border border-line-field bg-bg-soft px-2.5 py-1 text-xs"
              >
                <option value="nature">Nature 风</option>
                <option value="science">Science 风</option>
                <option value="ieee">IEEE 风</option>
                <option value="okabeIto">Okabe-Ito 色盲友好</option>
              </select>
              <select
                aria-label="指标列"
                value={yCol}
                onChange={(e) => setYCol(e.target.value)}
                className="rounded-[var(--r-sm)] border border-line-field bg-bg-soft px-2.5 py-1 text-xs"
              >
                {viz.dataset.numericColumns.map((col) => (
                  <option key={col} value={col}>
                    指标：{col}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <textarea
            rows={7}
            value={csv}
            onChange={(e) => setCsv(e.target.value)}
            className="w-full rounded-[var(--r-md)] border border-line-field bg-bg-soft p-3 font-mono text-xs text-ink"
          />

          <div className="grid grid-cols-3 gap-2 text-xs">
            {viz.stats.map((s) => (
              <div key={s.column} className="rounded-[var(--r-sm)] border border-line bg-bg-soft p-2.5">
                <div className="font-bold text-ink">{s.column}</div>
                <div className="mt-1 text-ink-2">
                  均值 {s.mean} · SD {s.std}
                </div>
                <div className="text-ink-3">
                  [{s.min}, {s.max}]
                </div>
              </div>
            ))}
          </div>

          <div className="border-t border-line pt-3">
            <div className="flex items-center justify-between">
              <h3 className="m-0 text-sm font-bold text-ink">2. 学术论文写作蓝图自查</h3>
              <span className="rounded-[var(--r-pill)] bg-teal-wash px-2.5 py-0.5 text-xs font-semibold text-teal">
                结构完整度 {writingAudit.score}/100 · 引用 {writingAudit.citationCount} 处
              </span>
            </div>
            <textarea
              rows={5}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              className="mt-2 w-full rounded-[var(--r-md)] border border-line-field bg-bg-soft p-2.5 text-xs text-ink"
            />
            <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
              {writingAudit.matchedSections.map((s) => (
                <span key={s} className="rounded bg-ok-wash px-2 py-0.5 text-ok-ink">
                  ✓ {s}
                </span>
              ))}
              {writingAudit.missingSections.map((s) => (
                <span key={s} className="rounded bg-warn-wash px-2 py-0.5 text-warn">
                  待补充：{s}
                </span>
              ))}
            </div>
            <p className="mt-2 mb-0 text-xs text-ink-3">{writingAudit.aiDisclosureLine}</p>
          </div>
        </section>

        {/* 右：SVG 预览 + 双语图注 + TikZ / Mermaid 代码 */}
        <section className="zhicheng-card flex flex-col gap-4">
          <h2 className="m-0 text-lg font-bold text-ink">3. 出版级 SVG 预览 &amp; TikZ / Mermaid 代码</h2>
          <div
            className="overflow-hidden rounded-[var(--r-md)] border border-line bg-white p-2"
            dangerouslySetInnerHTML={{ __html: viz.svg }}
          />
          <div className="rounded-[var(--r-md)] border border-line bg-bg-soft p-3 text-xs leading-relaxed">
            <div className="font-semibold text-ink">{viz.captionZh}</div>
            <div className="mt-1 text-ink-2">{viz.captionEn}</div>
          </div>

          <div>
            <div className="mb-2 flex gap-2">
              <button
                type="button"
                onClick={() => setCodeTab('tikz')}
                className={
                  codeTab === 'tikz'
                    ? 'rounded-[var(--r-pill)] bg-gold-ink px-3.5 py-1 text-xs font-semibold text-white'
                    : 'rounded-[var(--r-pill)] border border-line bg-bg-soft px-3.5 py-1 text-xs text-ink-2'
                }
              >
                LaTeX TikZ (pgfplots)
              </button>
              <button
                type="button"
                onClick={() => setCodeTab('mermaid')}
                className={
                  codeTab === 'mermaid'
                    ? 'rounded-[var(--r-pill)] bg-gold-ink px-3.5 py-1 text-xs font-semibold text-white'
                    : 'rounded-[var(--r-pill)] border border-line bg-bg-soft px-3.5 py-1 text-xs text-ink-2'
                }
              >
                Mermaid (xychart-beta)
              </button>
            </div>
            <pre className="m-0 max-h-60 overflow-auto rounded-[var(--r-md)] border border-line bg-bg-soft p-3 font-mono text-xs text-ink">
              {codeTab === 'tikz' ? viz.tikz : viz.mermaid}
            </pre>
          </div>
        </section>
      </div>
    </div>
  );
}
