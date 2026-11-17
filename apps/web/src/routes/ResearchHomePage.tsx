import { useState } from 'react';
import {
  SEED_RESEARCH_ANTIBODIES,
  runResearchAgent,
  type AgentRunResult,
  type ResearchAntibody,
} from '@scholarweave/research-engine';

interface ChatTurn {
  id: string;
  goal: string;
  result: AgentRunResult;
}

const BENTO_TASKS = {
  research:
    '把 1706.03762 v1 和 v7 去重对比，查 WMT 2014 的 BLEU 分数，画一张实验对比图并给出后续研究方向',
  guides:
    '查 Transformer 在 WMT 2014 上的 BLEU 指标，并核验是否真的用了 512 块 TPU 达到 99.7 BLEU',
  handoff:
    '规划扫描件 OCR 页码，检查参考文献双向引用，并结合光电专业推荐 arXiv 论文',
};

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
    <div className="flex flex-1 flex-col justify-between gap-6">
      {isEmpty ? (
        <div className="my-auto flex flex-col gap-5 py-4">
          <div>
            <h1 className="m-0 text-3xl font-bold tracking-tight text-white">晚上好，研究者</h1>
            <p className="mt-1.5 mb-0 text-sm text-ink-2">
              我是智阅织程 Science Agent，为文献推理、溯源核验与端到端科研工作流而设计。
            </p>
          </div>

          {/* ClawsGO 同款三格非对称 Bento 卡片 */}
          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-12">
            {/* 左侧大卡：研究 RESEARCH */}
            <button
              type="button"
              onClick={() => sendGoal(BENTO_TASKS.research)}
              className="group relative flex min-h-[260px] flex-col justify-between overflow-hidden rounded-2xl border border-white/[0.08] bg-[#202020] p-5 text-left transition-colors hover:border-[#7dd3a8]/40 hover:bg-[#242424] md:col-span-6"
            >
              <div>
                <div className="flex items-baseline gap-2">
                  <span className="text-base font-bold text-white">研究</span>
                  <span className="text-[11px] tracking-widest text-ink-3">RESEARCH</span>
                </div>
                <p className="mt-2 mb-0 max-w-xs text-xs leading-relaxed text-ink-2">
                  从文献版本去重、原文问答到实验对比绘图，一键跑通完整研究闭环
                </p>
              </div>
              <svg
                viewBox="0 0 180 140"
                className="ml-auto mt-2 h-36 w-44 text-[#7dd3a8]/80 transition-transform group-hover:scale-105"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
              >
                <path d="M98 20 L114 26 L96 76 L80 70 Z" />
                <path d="M104 16 L112 19" strokeWidth="3" strokeLinecap="round" />
                <path d="M74 74 C56 80 54 108 76 116" />
                <rect x="64" y="88" width="44" height="5" rx="2" />
                <path d="M52 122 H126 L132 130 H46 Z" />
                <circle cx="42" cy="52" r="14" strokeOpacity="0.45" />
                <circle cx="42" cy="52" r="5" strokeOpacity="0.45" />
                <path d="M138 38 v8 M134 42 h8 M142 96 v6 M139 99 h6" strokeOpacity="0.5" />
              </svg>
            </button>

            {/* 右侧双小卡 */}
            <div className="flex flex-col gap-3.5 md:col-span-6">
              <button
                type="button"
                onClick={() => sendGoal(BENTO_TASKS.guides)}
                className="group relative flex min-h-[123px] items-center justify-between overflow-hidden rounded-2xl border border-white/[0.08] bg-[#202020] p-5 text-left transition-colors hover:border-[#d4b475]/40 hover:bg-[#242424]"
              >
                <div className="max-w-[200px]">
                  <div className="flex items-baseline gap-2">
                    <span className="text-base font-bold text-white">核验</span>
                    <span className="text-[11px] tracking-widest text-ink-3">VERIFY</span>
                  </div>
                  <p className="mt-1.5 mb-0 text-xs leading-relaxed text-ink-2">
                    信源检索、因果免疫避坑与虚假数字拦截测试
                  </p>
                </div>
                <svg
                  viewBox="0 0 100 100"
                  className="h-20 w-20 shrink-0 text-[#d4b475]/80 transition-transform group-hover:rotate-12"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                >
                  <circle cx="50" cy="52" r="32" />
                  <circle cx="50" cy="52" r="24" strokeDasharray="3 3" strokeOpacity="0.5" />
                  <polygon points="50,28 57,52 50,76 43,52" fill="currentColor" fillOpacity="0.2" />
                  <circle cx="50" cy="14" r="4" />
                </svg>
              </button>

              <button
                type="button"
                onClick={() => sendGoal(BENTO_TASKS.handoff)}
                className="group relative flex min-h-[123px] items-center justify-between overflow-hidden rounded-2xl border border-white/[0.08] bg-[#202020] p-5 text-left transition-colors hover:border-sky-400/40 hover:bg-[#242424]"
              >
                <div className="max-w-[200px]">
                  <div className="flex items-baseline gap-2">
                    <span className="text-base font-bold text-white">接力</span>
                    <span className="text-[11px] tracking-widest text-ink-3">HANDOFF</span>
                  </div>
                  <p className="mt-1.5 mb-0 text-xs leading-relaxed text-ink-2">
                    扫描件 OCR、引文跳转与 arXiv 文献推荐
                  </p>
                </div>
                <svg
                  viewBox="0 0 110 90"
                  className="h-20 w-24 shrink-0 text-sky-300/75 transition-transform group-hover:translate-x-0.5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                >
                  <rect x="14" y="34" width="38" height="36" rx="4" />
                  <path d="M22 46 H44 M22 56 H38" strokeOpacity="0.6" />
                  <rect x="58" y="18" width="40" height="52" rx="4" />
                  <path d="M66 32 H90 M66 42 H88 M66 52 H80" strokeOpacity="0.6" />
                </svg>
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-1 flex-col gap-5 overflow-y-auto pb-2">
          <div className="flex items-center justify-between border-b border-white/[0.08] pb-2.5">
            <span className="text-xs text-ink-3">
              当前研究任务 · {turns.length} 轮 · 免疫规则 {antibodies.length} 条
            </span>
            <button
              type="button"
              onClick={() => setTurns([])}
              className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-ink-2 hover:bg-white/10 hover:text-ink"
            >
              + 新任务
            </button>
          </div>

          {turns.map((turn) => {
            const isOpen = Boolean(openTraceIds[turn.id]);
            const reflection = turn.result.steps.find((s) => s.phase === 'reflection');
            return (
              <div key={turn.id} className="flex flex-col gap-3">
                <div className="max-w-[82%] self-end rounded-2xl bg-white/10 px-4 py-2.5 text-sm text-white">
                  {turn.goal}
                </div>

                <div className="flex flex-col gap-2.5">
                  <div className="rounded-xl border border-white/[0.08] bg-[#202020] px-3.5 py-2">
                    <button
                      type="button"
                      onClick={() => toggleTrace(turn.id)}
                      className="flex w-full items-center justify-between bg-transparent p-0 text-left text-xs text-ink-2"
                    >
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-white">
                          已调度 {turn.result.plannedTools.length} 个工具
                        </span>
                        {turn.result.recalledAntibodies.length > 0 && (
                          <span className="rounded-full bg-[#d4b475]/15 px-2 py-0.5 text-[11px] font-medium text-[#e9cf96]">
                            免疫记忆 {turn.result.recalledAntibodies.length} 条
                          </span>
                        )}
                        {reflection && (
                          <span
                            className={
                              reflection.passed
                                ? 'rounded-full bg-[#7dd3a8]/15 px-2 py-0.5 text-[11px] font-medium text-[#7dd3a8]'
                                : 'rounded-full bg-red-400/15 px-2 py-0.5 text-[11px] font-medium text-red-400'
                            }
                          >
                            {reflection.passed ? '数值核验通过' : '已拦截未证实数字'}
                          </span>
                        )}
                      </span>
                      <span className="text-ink-3">{isOpen ? '收起 ▲' : '展开 ▼'}</span>
                    </button>

                    {isOpen && (
                      <div className="mt-2.5 flex flex-col gap-1.5 border-t border-white/[0.08] pt-2.5 text-xs text-ink-2">
                        {turn.result.steps.map((step) => (
                          <div key={step.index} className="leading-relaxed">
                            <strong className="text-white">
                              {step.index}. [{step.phase}] {step.title}：
                            </strong>
                            <span>{step.detail}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <pre className="m-0 whitespace-pre-wrap font-sans text-sm leading-relaxed text-zinc-200">
                    {turn.result.finalAnswer}
                  </pre>

                  {turn.result.svgArtifact && (
                    <div
                      className="overflow-hidden rounded-xl border border-white/10 bg-white p-3"
                      dangerouslySetInnerHTML={{ __html: turn.result.svgArtifact }}
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 底部停靠式 ClawsGO 风格输入框 */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendGoal(input);
        }}
        className="rounded-2xl border border-white/10 bg-[#222222] p-3 shadow-lg"
      >
        <div className="mb-2 flex items-center gap-3 border-b border-white/[0.06] pb-2 text-[11px] text-ink-3">
          <span className="text-ink-2">● 本地科研沙盒</span>
          <span>1706.03762 + UDL 教材</span>
        </div>
        <textarea
          rows={2}
          aria-label="描述你的科研任务"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              sendGoal(input);
            }
          }}
          placeholder="描述你的科研任务，例如：把 v1 和 v7 去重、核验 BLEU 指标并画图…"
          className="w-full resize-none border-0 bg-transparent p-0 text-sm text-white outline-none placeholder:text-zinc-500"
        />
        <div className="mt-2 flex items-center justify-between">
          <span className="text-[11px] text-ink-3">
            已挂载 {antibodies.length} 条免疫规则 · 抗幻觉核验就绪
          </span>
          <button
            type="submit"
            disabled={!input.trim()}
            aria-label="发送"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-sm font-bold text-black transition-opacity disabled:bg-white/20 disabled:text-white/40"
          >
            ↑
          </button>
        </div>
      </form>
    </div>
  );
}
