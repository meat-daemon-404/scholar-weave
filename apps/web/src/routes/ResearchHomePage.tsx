import { useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { runResearchAgent } from '@scholarweave/research-engine';

const PRESET_GOALS = [
  {
    label: 'v1/v7 去重 + 查 BLEU + 画对比图',
    goal: '把 1706.03762 v1 和 v7 去重对比，查 WMT 2014 的 BLEU 分数，画一张实验对比图并给出后续研究方向',
  },
  {
    label: '扫描件 OCR + 推荐 arXiv',
    goal: '规划扫描件 OCR 页码，检查参考文献双向引用，并结合光电专业推荐 arXiv 论文',
  },
  {
    label: '幻觉数字拦截测试',
    goal: '查 Transformer 在 WMT 2014 上的 BLEU 指标，并核验是否真的用了 512 块 TPU 达到 99.7 BLEU',
  },
];

const QUICK_LINKS = [
  { to: '/ingest' as const, title: '文献解析', sub: 'PDF 上传 / 去重 / OCR' },
  { to: '/reader' as const, title: '精读问答', sub: '双语对照 / 引文跳转' },
  { to: '/discovery' as const, title: '发现图谱', sub: 'arXiv / 引用网络' },
  { to: '/copilot' as const, title: '写作制图', sub: 'CSV → SVG / TikZ' },
  { to: '/plan' as const, title: '学业核对', sub: '学分与排课校验' },
];

export function ResearchHomePage() {
  const [goal, setGoal] = useState<string>(PRESET_GOALS[0]?.goal ?? '');
  const [submittedGoal, setSubmittedGoal] = useState<string>(PRESET_GOALS[0]?.goal ?? '');
  const [showTrace, setShowTrace] = useState<boolean>(false);

  const agentResult = useMemo(() => {
    const hallucinationProbe = submittedGoal.includes('99.7')
      ? 'Our model achieves 99.7 BLEU using 512 TPUs.'
      : undefined;
    return runResearchAgent(submittedGoal, {
      claimToVerify: hallucinationProbe,
      major: '光电信息科学与工程',
    });
  }, [submittedGoal]);

  const reflectionStep = agentResult.steps.find((s) => s.phase === 'reflection');

  return (
    <div className="flex flex-col gap-5">
      {/* 极简对话式科研 Agent 主卡片 */}
      <section className="zhicheng-card flex flex-col gap-4">
        <div>
          <h1 className="m-0 text-2xl font-bold tracking-tight text-ink">
            智阅织程科研助手
          </h1>
          <p className="mt-1 mb-0 text-sm text-ink-2">
            输入你的科研任务，Agent 会自动拆解步骤、调用工具并核对原文数字。
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (goal.trim()) setSubmittedGoal(goal.trim());
          }}
          className="flex flex-col gap-2 sm:flex-row"
        >
          <input
            aria-label="输入科研任务"
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder="例如：帮我把 v1 和 v7 去重，查 BLEU 分数并画对比图…"
            className="flex-1 rounded-[var(--r-md)] border border-line-field bg-bg-soft px-3.5 py-2.5 text-sm text-ink"
          />
          <button
            type="submit"
            className="min-h-11 rounded-[var(--r-pill)] bg-gold-fill-deep px-5 text-sm font-semibold text-white transition-opacity hover:opacity-95"
          >
            执行
          </button>
        </form>

        <div className="flex flex-wrap gap-2">
          {PRESET_GOALS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => {
                setGoal(preset.goal);
                setSubmittedGoal(preset.goal);
              }}
              className="rounded-[var(--r-pill)] border border-line bg-bg-soft px-3 py-1 text-xs text-ink-2 hover:bg-gold-wash"
            >
              {preset.label}
            </button>
          ))}
        </div>

        {/* 简洁结果区：一句话状态 + 可折叠过程 + 结论 + 配图 */}
        <div className="rounded-[var(--r-md)] border border-line bg-bg-soft p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {agentResult.recalledAntibodies.length > 0 && (
                <span className="rounded-[var(--r-pill)] bg-gold-wash px-2.5 py-0.5 font-semibold text-gold-ink">
                  免疫记忆命中 {agentResult.recalledAntibodies.length} 条
                </span>
              )}
              <span className="rounded-[var(--r-pill)] bg-teal-wash px-2.5 py-0.5 font-semibold text-teal">
                调用了 {agentResult.plannedTools.length} 个工具
              </span>
              {reflectionStep && (
                <span
                  className={
                    reflectionStep.passed
                      ? 'rounded-[var(--r-pill)] bg-ok-wash px-2.5 py-0.5 font-semibold text-ok-ink'
                      : 'rounded-[var(--r-pill)] bg-danger-wash px-2.5 py-0.5 font-semibold text-danger'
                  }
                >
                  {reflectionStep.passed
                    ? `核验通过 (${(agentResult.groundednessScore * 100).toFixed(0)}%)`
                    : '已拦截未证实数字'}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setShowTrace((v) => !v)}
              className="rounded-[var(--r-pill)] border border-line bg-card px-3 py-1 text-xs text-ink-2 hover:bg-gold-wash"
            >
              {showTrace ? '收起思考与调用过程' : `查看思考过程 (${agentResult.steps.length} 步)`}
            </button>
          </div>

          {showTrace && (
            <div className="mt-3 flex flex-col gap-1.5 border-b border-line pb-3">
              {agentResult.steps.map((step) => (
                <div key={step.index} className="text-xs text-ink-2">
                  <strong className="text-ink">
                    {step.index}. [{step.phase}] {step.title}：
                  </strong>
                  <span>{step.detail}</span>
                </div>
              ))}
            </div>
          )}

          <pre className="mt-3 mb-0 whitespace-pre-wrap font-sans text-sm leading-relaxed text-ink">
            {agentResult.finalAnswer}
          </pre>

          {agentResult.svgArtifact && (
            <div
              className="mt-3 overflow-hidden rounded-[var(--r-sm)] border border-line bg-white p-2"
              dangerouslySetInnerHTML={{ __html: agentResult.svgArtifact }}
            />
          )}
        </div>
      </section>

      {/* 精简工具直达栏 */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {QUICK_LINKS.map((item) => (
          <Link
            key={item.to}
            to={item.to}
            className="zhicheng-card flex flex-col gap-1 p-4 text-inherit no-underline transition-transform hover:-translate-y-0.5"
          >
            <div className="text-sm font-bold text-ink">{item.title}</div>
            <div className="text-xs text-ink-3">{item.sub}</div>
          </Link>
        ))}
      </section>
    </div>
  );
}
