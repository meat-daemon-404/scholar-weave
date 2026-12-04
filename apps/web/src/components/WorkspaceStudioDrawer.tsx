import { useEffect, useRef, useState } from 'react';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import type { ResearchAntibody } from '@scholarweave/research-engine';
import { useWorkspace } from '../lib/workspace-store';
import { ThemeSegmentedControl } from './ThemeSegmentedControl';

interface WorkspaceStudioDrawerProps {
  open: boolean;
  initialTab?: 'llm' | 'immune' | 'audit';
  onClose: () => void;
}

const QUICK_JUMP_ROUTES = [
  { to: '/' as const, label: '科研对话', hint: 'Chat' },
  { to: '/ingest' as const, label: '文献解析', hint: 'PDF' },
  { to: '/reader' as const, label: '双语精读', hint: 'RAG' },
  { to: '/discovery' as const, label: '引用图谱', hint: 'Graph' },
  { to: '/copilot' as const, label: '科研制图', hint: 'SVG' },
  { to: '/plan' as const, label: '学术画像', hint: 'Profile' },
];

const LLM_PRESETS = [
  { label: 'Deepseek-v4-flash (内置免费通道)', baseUrl: 'https://chatapi.weixin.qq.com/openai/v1', model: 'Deepseek-v4-flash', clearKey: true },
  { label: 'DeepSeek-V3', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', clearKey: false },
  { label: 'DeepSeek-R1', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-reasoner', clearKey: false },
  { label: 'OpenAI GPT-4o', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', clearKey: false },
  { label: '通义千问 Qwen', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus', clearKey: false },
  { label: '智谱 GLM-4', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash', clearKey: false },
];

export function WorkspaceStudioDrawer({
  open,
  initialTab = 'llm',
  onClose,
}: WorkspaceStudioDrawerProps) {
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [promptCopied, setPromptCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  function handleCopySystemPrompt(text: string) {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).catch(() => {});
    }
    setPromptCopied(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setPromptCopied(false), 1800);
  }
  const {
    llmConfig,
    setLlmConfig,
    serverLlm,
    antibodies,
    addAntibody,
    removeAntibody,
    resetAntibodies,
    auditLogs,
    clearAuditLogs,
    papers,
  } = useWorkspace();

  const [tabSelection, setTabSelection] = useState<{
    forInitial: 'llm' | 'immune' | 'audit';
    tab: 'llm' | 'immune' | 'audit';
  } | null>(null);
  const [newTrigger, setNewTrigger] = useState('');
  const [newAvoid, setNewAvoid] = useState('');
  const [newPrescription, setNewPrescription] = useState('');
  const [selectedAuditId, setSelectedAuditId] = useState<string | null>(null);

  const tab =
    tabSelection && tabSelection.forInitial === initialTab ? tabSelection.tab : initialTab;

  if (!open) return null;

  function handleClose() {
    setTabSelection(null);
    onClose();
  }

  function handleQuickJump(to: (typeof QUICK_JUMP_ROUTES)[number]['to']) {
    handleClose();
    void navigate({ to });
  }

  const activeAudit = auditLogs.find((a) => a.id === selectedAuditId) ?? auditLogs[0] ?? null;

  function handleAddAntibody() {
    if (!newTrigger.trim() || !newAvoid.trim() || !newPrescription.trim()) return;
    const ab: ResearchAntibody = {
      id: `ab-custom-${Date.now().toString(36)}`,
      triggers: newTrigger
        .split(/[,，\s]+/)
        .map((s) => s.trim())
        .filter(Boolean),
      avoid: newAvoid.trim(),
      prescription: newPrescription.trim(),
      rubricScore: 92,
      hits: 1,
      source: 'distilled',
    };
    addAntibody(ab);
    setNewTrigger('');
    setNewAvoid('');
    setNewPrescription('');
  }

  function exportAuditReport(format: 'md' | 'json') {
    const content =
      format === 'json'
        ? JSON.stringify(
            {
              project: '智阅织程 ScholarWeave',
              exportedAt: new Date().toISOString(),
              papersCount: papers.length,
              antibodiesCount: antibodies.length,
              records: auditLogs,
            },
            null,
            2,
          )
        : [
            '# 智阅织程（ScholarWeave）Prompt 与抗幻觉审计报告',
            '',
            `- 导出时间：${new Date().toLocaleString('zh-CN')}`,
            `- 当前文献库：${papers.length} 篇`,
            `- 因果免疫规则：${antibodies.length} 条`,
            `- 记录轮次：${auditLogs.length} 轮`,
            '',
            ...auditLogs.flatMap((rec, i) => [
              `## ${i + 1}. ${rec.goal}`,
              `- 时间：${rec.timestamp} · 模式：\`${rec.mode}\` · 模型：\`${rec.modelUsed}\` · 耗时：${rec.latencyMs}ms`,
              `- 事实落地分：${(rec.groundednessScore * 100).toFixed(0)}% · 拦截未证实数字：${rec.unverifiedNumbersBlocked.length ? rec.unverifiedNumbersBlocked.join(', ') : '无'}`,
              `- 规划工具链：${rec.plannedTools.join(' → ')}`,
              '',
              '### System Prompt (<immune_memory> + 原文证据)',
              '```text',
              rec.systemPrompt,
              '```',
              '',
            ]),
          ].join('\n');

    const blob = new Blob([content], {
      type: format === 'json' ? 'application/json;charset=utf-8' : 'text/markdown;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `scholarweave-prompt-audit.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="模型配置与 Prompt 审计台"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
      onClick={handleClose}
    >
      <div
        className="sw-enter flex max-h-[86vh] w-full max-w-3xl flex-col overflow-hidden rounded-[18px] border border-line-field bg-surface-1 text-ink shadow-strong"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2 border-b border-line px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="text-sm font-semibold tracking-tight text-ink">科研引擎控制与审计台</span>
            <span className="rounded-full border border-line bg-card px-2.5 py-0.5 font-mono text-[10px] text-teal">
              {llmConfig.apiKey.trim() && llmConfig.mode !== 'deterministic'
                ? `LLM · ${llmConfig.model}`
                : serverLlm.ready && llmConfig.mode !== 'deterministic'
                  ? `● ${serverLlm.model} 云端就绪（免填 Key）`
                  : '本地零幻觉引擎'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <ThemeSegmentedControl />
            <button
              type="button"
              onClick={handleClose}
              className="flex items-center gap-1.5 rounded-lg border border-transparent px-2 py-1 text-xs text-ink-3 transition-colors hover:border-line hover:bg-bg-soft hover:text-ink"
            >
              <kbd className="sw-kbd">ESC</kbd>
              <span>关闭</span>
            </button>
          </div>
        </div>

        {/* Raycast Quick-Jump Route Command Bar */}
        <div
          role="navigation"
          aria-label="快速跳转工作区页面"
          className="border-b border-line bg-bg/70 px-5 py-2.5"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="font-mono text-[10px] font-medium tracking-[0.08em] text-ink-3 uppercase">
              QUICK JUMP · 工作区直达
            </span>
            <span className="font-mono text-[10px] text-ink-3">点击即跳转并关闭面板</span>
          </div>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 md:grid-cols-6">
            {QUICK_JUMP_ROUTES.map((item) => {
              const isCurrent = pathname === item.to;
              return (
                <button
                  key={item.to}
                  type="button"
                  onClick={() => handleQuickJump(item.to)}
                  aria-current={isCurrent ? 'page' : undefined}
                  className={
                    isCurrent
                      ? 'flex items-center justify-between gap-1.5 rounded-[10px] border border-line-strong bg-bg-soft px-2.5 py-1.5 text-left text-xs font-semibold text-ink shadow-card transition-all duration-150 active:scale-[0.985]'
                      : 'flex items-center justify-between gap-1.5 rounded-[10px] border border-line bg-card px-2.5 py-1.5 text-left text-xs font-medium text-ink-2 transition-all duration-150 hover:border-line-strong hover:bg-bg-soft hover:text-ink active:scale-[0.985]'
                  }
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <span
                      className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${
                        isCurrent ? 'bg-teal' : 'bg-line-strong'
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </span>
                  <span className="shrink-0 font-mono text-[9.5px] text-ink-3">{item.hint}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="border-b border-line px-5 py-2.5">
          <div className="sw-segmented">
            {[
              { id: 'llm', label: '模型配置 (BYOK)' },
              { id: 'immune', label: `因果免疫库 (${antibodies.length})` },
              { id: 'audit', label: `Prompt 审计台 (${auditLogs.length})` },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                data-active={tab === item.id}
                onClick={() =>
                  setTabSelection({
                    forInitial: initialTab,
                    tab: item.id as 'llm' | 'immune' | 'audit',
                  })
                }
                className="sw-segmented-btn tabular-nums"
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {tab === 'llm' && (
            <div className="flex flex-col gap-4 text-xs">
              <p className="m-0 leading-relaxed text-ink-2">
                支持接入任意 OpenAI 兼容大模型（DeepSeek-V3/R1、GPT-4o、通义千问等）。API Key
                仅保存在当前浏览器的 <code>localStorage</code>，通过流式代理直连上游，绝不落盘服务器；不填 Key
                时自动无缝运行本地零幻觉确定性科研引擎。
              </p>

              <div className="flex flex-wrap gap-1.5">
                {LLM_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() =>
                      setLlmConfig({
                        ...llmConfig,
                        baseUrl: preset.baseUrl,
                        model: preset.model,
                        apiKey: preset.clearKey ? '' : llmConfig.apiKey,
                        mode: 'auto',
                      })
                    }
                    className="rounded-full border border-line bg-bg-soft px-3 py-1 text-[11px] text-ink-2 transition-colors hover:border-line-strong hover:text-ink"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-ink-2">
                  <span>推理模式</span>
                  <select
                    value={llmConfig.mode}
                    onChange={(e) =>
                      setLlmConfig({
                        ...llmConfig,
                        mode: e.target.value as 'auto' | 'byok' | 'deterministic',
                      })
                    }
                    className="rounded-xl border border-line-field bg-bg-soft px-3 py-2 text-xs text-ink"
                  >
                    <option value="auto">自动（配置 Key 时流式调用 LLM + 确定性防幻觉复核）</option>
                    <option value="deterministic">纯离线确定性引擎（零 API 成本，毫秒响应）</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1 text-ink-2">
                  <span>模型名称 (Model)</span>
                  <input
                    value={llmConfig.model}
                    onChange={(e) => setLlmConfig({ ...llmConfig, model: e.target.value })}
                    placeholder="deepseek-chat"
                    className="rounded-xl border border-line-field bg-bg-soft px-3 py-2 text-xs text-ink"
                  />
                </label>

                <label className="flex flex-col gap-1 text-ink-2 sm:col-span-2">
                  <span>兼容 API Base URL</span>
                  <input
                    value={llmConfig.baseUrl}
                    onChange={(e) => setLlmConfig({ ...llmConfig, baseUrl: e.target.value })}
                    placeholder="https://api.deepseek.com/v1"
                    className="rounded-xl border border-line-field bg-bg-soft px-3 py-2 text-xs text-ink"
                  />
                </label>

                <label className="flex flex-col gap-1 text-ink-2 sm:col-span-2">
                  <span>API Key（仅存本机浏览器，留空即使用离线确定性引擎）</span>
                  <input
                    type="password"
                    value={llmConfig.apiKey}
                    onChange={(e) => setLlmConfig({ ...llmConfig, apiKey: e.target.value })}
                    placeholder="sk-..."
                    className="rounded-xl border border-line-field bg-bg-soft px-3 py-2 text-xs text-ink"
                  />
                </label>
              </div>
            </div>
          )}

          {tab === 'immune' && (
            <div className="flex flex-col gap-4 text-xs">
              <div className="flex items-center justify-between">
                <p className="m-0 text-ink-2">
                  每次拦截未证实数字或越界结论后，系统会自动蒸馏新的因果规则（触发词 → 避坑 → 处方），在后续推理前自动注入
                  <code>&lt;immune_memory&gt;</code>。
                </p>
                <button
                  type="button"
                  onClick={resetAntibodies}
                  className="shrink-0 rounded-lg border border-line bg-bg-soft px-2.5 py-1 text-[11px] text-ink-2 hover:text-ink"
                >
                  恢复默认规则
                </button>
              </div>

              <div className="grid grid-cols-1 gap-2 rounded-xl border border-line bg-bg-soft p-3 sm:grid-cols-3">
                <input
                  value={newTrigger}
                  onChange={(e) => setNewTrigger(e.target.value)}
                  placeholder="触发关键词（空格或逗号分隔）"
                  className="rounded-lg border border-line-field bg-card px-2.5 py-1.5 text-xs text-ink"
                />
                <input
                  value={newAvoid}
                  onChange={(e) => setNewAvoid(e.target.value)}
                  placeholder="避坑行为（Avoid）"
                  className="rounded-lg border border-line-field bg-card px-2.5 py-1.5 text-xs text-ink"
                />
                <div className="flex gap-1.5">
                  <input
                    value={newPrescription}
                    onChange={(e) => setNewPrescription(e.target.value)}
                    placeholder="标准处方（Prescription）"
                    className="min-w-0 flex-1 rounded-lg border border-line-field bg-card px-2.5 py-1.5 text-xs text-ink"
                  />
                  <button
                    type="button"
                    onClick={handleAddAntibody}
                    className="shrink-0 rounded-lg bg-cta px-2.5 py-1.5 text-[11px] font-semibold text-cta-ink transition-all duration-150 hover:bg-cta-hover active:scale-[0.985]"
                  >
                    添加
                  </button>
                </div>
              </div>

              <div className="flex flex-col gap-2">
                {antibodies.map((ab) => (
                  <div
                    key={ab.id}
                    className="flex items-start justify-between gap-3 rounded-xl border border-line bg-bg-soft p-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[11px] font-semibold text-ink">{ab.id}</span>
                        <span className="rounded bg-gold-wash px-1.5 py-0.5 text-[10px] text-gold-ink tabular-nums">
                          评分 {ab.rubricScore}
                        </span>
                        <span className="text-[11px] text-ink-3">触发词：{ab.triggers.join(' / ')}</span>
                      </div>
                      <div className="mt-1 text-ink-2">
                        <strong className="text-danger">忌：</strong>
                        {ab.avoid}
                      </div>
                      <div className="mt-0.5 text-ink">
                        <strong className="text-teal">宜：</strong>
                        {ab.prescription}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeAntibody(ab.id)}
                      className="rounded-lg border border-line bg-card px-2 py-1 text-[11px] text-ink-3 hover:text-danger"
                    >
                      删除
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'audit' && (
            <div className="flex flex-col gap-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-ink-2">
                  完整记录每次 Agent 调用的 System Prompt、唤醒的免疫记忆、工具轨迹与抗幻觉拦截结果（可直接导出用于答辩举证）。
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={auditLogs.length === 0}
                    onClick={() => exportAuditReport('md')}
                    className="rounded-lg bg-cta px-2.5 py-1 text-[11px] font-semibold text-cta-ink transition-all duration-150 hover:bg-cta-hover active:scale-[0.985] disabled:opacity-40"
                  >
                    导出 Markdown 报告
                  </button>
                  <button
                    type="button"
                    disabled={auditLogs.length === 0}
                    onClick={() => exportAuditReport('json')}
                    className="rounded-lg border border-line bg-bg-soft px-2.5 py-1 text-[11px] text-ink-2 hover:text-ink disabled:opacity-40"
                  >
                    导出 JSON
                  </button>
                  {auditLogs.length > 0 && (
                    <button
                      type="button"
                      onClick={clearAuditLogs}
                      className="rounded-lg border border-line bg-bg-soft px-2 py-1 text-[11px] text-ink-3 hover:text-danger"
                    >
                      清空
                    </button>
                  )}
                </div>
              </div>

              {auditLogs.length === 0 ? (
                <div className="rounded-xl border border-line bg-bg-soft p-6 text-center text-ink-3">
                  尚无审计记录。在首页发起一次科研对话或点击任意 Bento 任务卡片，系统将自动生成完整的 Prompt 审计链路。
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
                  <div className="flex flex-col gap-1.5 md:col-span-4">
                    {auditLogs.map((rec) => (
                      <button
                        key={rec.id}
                        type="button"
                        onClick={() => setSelectedAuditId(rec.id)}
                        className={`rounded-xl border p-2.5 text-left transition ${
                          activeAudit?.id === rec.id
                            ? 'border-line-strong bg-card text-ink shadow-card'
                            : 'border-line bg-bg-soft text-ink-2 hover:border-line-field hover:text-ink'
                        }`}
                      >
                        <div className="truncate font-semibold">{rec.goal}</div>
                        <div className="mt-1 flex items-center justify-between text-[10px] text-ink-3 tabular-nums">
                          <span>{rec.modelUsed}</span>
                          <span>{(rec.groundednessScore * 100).toFixed(0)}% 可信</span>
                        </div>
                      </button>
                    ))}
                  </div>

                  {activeAudit && (
                    <div className="flex flex-col gap-2.5 rounded-xl border border-line bg-bg-soft p-3.5 md:col-span-8">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2">
                        <strong className="text-ink">{activeAudit.goal}</strong>
                        <span className="text-[11px] text-ink-3 tabular-nums">
                          {activeAudit.mode} · {activeAudit.latencyMs}ms
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5 tabular-nums">
                        <span className="rounded bg-teal-wash px-2 py-0.5 text-[10px] font-medium text-teal">
                          事实落地分 {(activeAudit.groundednessScore * 100).toFixed(0)}%
                        </span>
                        <span className="rounded bg-gold-wash px-2 py-0.5 text-[10px] font-medium text-gold-ink">
                          唤醒免疫规则 {activeAudit.recalledAntibodies.length} 条
                        </span>
                        {activeAudit.unverifiedNumbersBlocked.length > 0 && (
                          <span className="rounded bg-danger-wash px-2 py-0.5 text-[10px] font-medium text-danger">
                            拦截虚假数字：{activeAudit.unverifiedNumbersBlocked.join(', ')}
                          </span>
                        )}
                      </div>
                      <div className="sw-code-frame">
                        <div className="sw-code-frame-bar">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[10.5px] font-semibold text-ink">
                              System Prompt
                            </span>
                            <span className="font-mono text-[10px] text-ink-3 tabular-nums">
                              {activeAudit.systemPrompt.split('\n').length} lines
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleCopySystemPrompt(activeAudit.systemPrompt)}
                            className={
                              promptCopied
                                ? 'rounded-md border border-teal/40 bg-teal-wash px-2 py-0.5 text-[10.5px] font-medium text-teal'
                                : 'rounded-md border border-line bg-card px-2 py-0.5 text-[10.5px] font-medium text-ink-2 transition-colors hover:border-line-strong hover:text-ink'
                            }
                          >
                            {promptCopied ? '已复制 ✓' : '复制'}
                          </button>
                        </div>
                        <pre className="sw-code-frame-body max-h-56 whitespace-pre-wrap text-ink-2">
                          {activeAudit.systemPrompt}
                        </pre>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
