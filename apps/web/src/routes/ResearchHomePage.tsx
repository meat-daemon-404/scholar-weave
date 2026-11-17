import { useState } from 'react';
import {
  runResearchAgent,
  type AgentRunResult,
  type ResearchAntibody,
  SEED_RESEARCH_ANTIBODIES,
} from '@scholarweave/research-engine';
import { XiaoZhiMascot } from '../components/XiaoZhiMascot';

interface ChatTurn {
  id: string;
  goal: string;
  result: AgentRunResult;
}

const SUGGESTIONS = [
  {
    label: 'v1 / v7 去重 + 查 BLEU + 画图',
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

export function ResearchHomePage() {
  const [input, setInput] = useState('');
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [openTraceIds, setOpenTraceIds] = useState<Record<string, boolean>>({});
  const [antibodies, setAntibodies] = useState<ResearchAntibody[]>(SEED_RESEARCH_ANTIBODIES);

  function sendGoal(rawGoal: string) {
    const trimmed = rawGoal.trim();
    if (!trimmed) return;
    const hallucinationProbe = trimmed.includes('99.7')
      ? 'Our model achieves 99.7 BLEU using 512 TPUs.'
      : undefined;
    const result = runResearchAgent(trimmed, {
      claimToVerify: hallucinationProbe,
      major: '光电信息科学与工程',
      antibodies,
    });
    if (result.distilledAntibody) {
      setAntibodies((prev) => [result.distilledAntibody!, ...prev]);
    }
    const id = `turn-${Date.now()}-${turns.length}`;
    setTurns((prev) => [...prev, { id, goal: trimmed, result }]);
    setInput('');
  }

  function toggleTrace(id: string) {
    setOpenTraceIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  const isEmpty = turns.length === 0;

  return (
    <div className="flex min-h-[calc(100dvh-6rem)] flex-col justify-between">
      {/* 居中欢迎态（无消息时）或极简对话流（有消息时） */}
      {isEmpty ? (
        <div className="mx-auto my-auto flex w-full max-w-2xl flex-col items-center gap-6 py-12 text-center">
          <div className="flex items-center gap-3">
            <XiaoZhiMascot size={44} />
            <h1 className="m-0 text-2xl font-bold tracking-tight text-ink sm:text-3xl">
              今天想研究哪篇论文？
            </h1>
          </div>
          <p className="m-0 max-w-lg text-sm text-ink-2">
            把需求直接打在下面。我会先对照历史避坑记忆，再自动拆解步骤、调用工具并核实原文数字。
          </p>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendGoal(input);
            }}
            className="w-full rounded-2xl border border-line bg-card p-3 shadow-card"
          >
            <textarea
              rows={2}
              aria-label="输入科研任务"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  sendGoal(input);
                }
              }}
              placeholder="例如：把 1706.03762 v1 和 v7 去重对比，查 BLEU 分数并画实验图…"
              className="w-full resize-none border-0 bg-transparent p-1 text-sm text-ink outline-none placeholder:text-ink-3"
            />
            <div className="mt-2 flex items-center justify-between">
              <span className="text-xs text-ink-3">
                已加载 {antibodies.length} 条免疫记忆规则
              </span>
              <button
                type="submit"
                disabled={!input.trim()}
                className="rounded-full bg-gold-fill-deep px-4 py-1.5 text-xs font-semibold text-white transition-opacity disabled:opacity-40"
              >
                发送
              </button>
            </div>
          </form>

          <div className="flex flex-wrap justify-center gap-2">
            {SUGGESTIONS.map((s) => (
              <button
                key={s.label}
                type="button"
                onClick={() => sendGoal(s.goal)}
                className="rounded-full border border-line bg-card px-3.5 py-1.5 text-xs text-ink-2 transition-colors hover:bg-gold-wash hover:text-ink"
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <>
          {/* 对话流 */}
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 pb-6">
            <div className="flex items-center justify-between border-b border-line pb-2">
              <span className="text-xs text-ink-3">
                当前会话 · {turns.length} 轮 · 免疫库 {antibodies.length} 条
              </span>
              <button
                type="button"
                onClick={() => setTurns([])}
                className="rounded-full border border-line bg-card px-3 py-1 text-xs text-ink-2 hover:bg-gold-wash"
              >
                + 新建对话
              </button>
            </div>

            {turns.map((turn) => {
              const isOpen = Boolean(openTraceIds[turn.id]);
              const reflection = turn.result.steps.find((s) => s.phase === 'reflection');
              return (
                <div key={turn.id} className="flex flex-col gap-3">
                  {/* 用户消息气泡 */}
                  <div className="self-end rounded-2xl bg-gold-wash px-4 py-2.5 text-sm text-ink max-w-[85%]">
                    {turn.goal}
                  </div>

                  {/* Agent 回复 */}
                  <div className="flex flex-col gap-2.5">
                    {/* DeepSeek 式可折叠思考与核验栏 */}
                    <div className="rounded-xl border border-line bg-bg-soft/70 px-3.5 py-2">
                      <button
                        type="button"
                        onClick={() => toggleTrace(turn.id)}
                        className="flex w-full items-center justify-between bg-transparent p-0 text-left text-xs text-ink-2"
                      >
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-ink">
                            已思考并调用 {turn.result.plannedTools.length} 个工具
                          </span>
                          {turn.result.recalledAntibodies.length > 0 && (
                            <span className="rounded-full bg-gold-wash px-2 py-0.5 text-[11px] font-medium text-gold-ink">
                              唤醒免疫记忆 {turn.result.recalledAntibodies.length} 条
                            </span>
                          )}
                          {reflection && (
                            <span
                              className={
                                reflection.passed
                                  ? 'rounded-full bg-ok-wash px-2 py-0.5 text-[11px] font-medium text-ok-ink'
                                  : 'rounded-full bg-danger-wash px-2 py-0.5 text-[11px] font-medium text-danger'
                              }
                            >
                              {reflection.passed ? '数值核验通过' : '已拦截未证实数字'}
                            </span>
                          )}
                        </span>
                        <span className="text-ink-3">{isOpen ? '收起 ▲' : '展开 ▼'}</span>
                      </button>

                      {isOpen && (
                        <div className="mt-2.5 flex flex-col gap-1.5 border-t border-line pt-2.5 text-xs text-ink-2">
                          {turn.result.steps.map((step) => (
                            <div key={step.index} className="leading-relaxed">
                              <strong className="text-ink">
                                {step.index}. [{step.phase}] {step.title}：
                              </strong>
                              <span>{step.detail}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* 最终正文结论 */}
                    <pre className="m-0 whitespace-pre-wrap font-sans text-sm leading-relaxed text-ink">
                      {turn.result.finalAnswer}
                    </pre>

                    {turn.result.svgArtifact && (
                      <div
                        className="overflow-hidden rounded-xl border border-line bg-white p-3"
                        dangerouslySetInnerHTML={{ __html: turn.result.svgArtifact }}
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* 底部固定极简输入框 */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendGoal(input);
            }}
            className="sticky bottom-3 mx-auto w-full max-w-3xl rounded-2xl border border-line bg-card p-2.5 shadow-card"
          >
            <div className="flex items-end gap-2">
              <textarea
                rows={1}
                aria-label="继续提问"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    sendGoal(input);
                  }
                }}
                placeholder="继续追问或切换新任务…"
                className="flex-1 resize-none border-0 bg-transparent p-1.5 text-sm text-ink outline-none placeholder:text-ink-3"
              />
              <button
                type="submit"
                disabled={!input.trim()}
                className="rounded-full bg-gold-fill-deep px-4 py-1.5 text-xs font-semibold text-white transition-opacity disabled:opacity-40"
              >
                发送
              </button>
            </div>
          </form>
        </>
      )}
    </div>
  );
}
