import { useEffect, useRef, useState } from 'react';
import type { ResearchAntibody } from '@scholarweave/research-engine';
import { useWorkspace } from '../lib/workspace-store';

const LLM_PRESETS = [
  {
    label: 'Deepseek-v4-flash (内置通道)',
    baseUrl: 'https://chatapi.weixin.qq.com/openai/v1',
    model: 'Deepseek-v4-flash',
    clearKey: true,
  },
  {
    label: 'DeepSeek-V3',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    clearKey: false,
  },
  {
    label: 'DeepSeek-R1',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-reasoner',
    clearKey: false,
  },
  {
    label: 'OpenAI GPT-4o',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    clearKey: false,
  },
];

export function StudioAuditPanel() {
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
    researchProfile,
    setResearchProfile,
  } = useWorkspace();

  const [tab, setTab] = useState<'audit' | 'immune' | 'llm' | 'profile'>('audit');
  const [newTrigger, setNewTrigger] = useState('');
  const [newAvoid, setNewAvoid] = useState('');
  const [newPrescription, setNewPrescription] = useState('');
  const [selectedAuditId, setSelectedAuditId] = useState<string | null>(null);
  const [newTopic, setNewTopic] = useState('');
  const [promptCopied, setPromptCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const activeAudit = auditLogs.find((a) => a.id === selectedAuditId) ?? auditLogs[0] ?? null;

  function handleCopyPrompt(text: string) {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).catch(() => {});
    }
    setPromptCopied(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setPromptCopied(false), 1800);
  }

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

  function handleAddTopic() {
    const trimmed = newTopic.trim();
    if (!trimmed) return;
    if (!researchProfile.courseTopics.includes(trimmed)) {
      setResearchProfile({
        ...researchProfile,
        courseTopics: [...researchProfile.courseTopics, trimmed],
      });
    }
    setNewTopic('');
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
              `- 事实落地分：${(rec.groundednessScore * 100).toFixed(0)}% · 拦截未证实数字：${rec.unverifiedNumbersBlocked.length ? rec.unverifiedNumbersBlocked.join(', ') : '无'} · 拦截虚假引用：${rec.unverifiedCitationsBlocked?.length ? rec.unverifiedCitationsBlocked.join(', ') : '无'}`,
              `- 工具链：${rec.plannedTools.join(' → ')}`,
              ...(rec.reasoningText
                ? ['', '### 深度思考过程', '```text', rec.reasoningText, '```']
                : []),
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
    <div className="sw-enter flex flex-col gap-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="sw-segmented">
          {[
            { id: 'audit', label: `Prompt 审计 (${auditLogs.length})` },
            { id: 'immune', label: `免疫库 (${antibodies.length})` },
            { id: 'llm', label: '模型配置' },
            { id: 'profile', label: '学术画像' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              data-active={tab === item.id}
              onClick={() => setTab(item.id as typeof tab)}
              className="sw-segmented-btn tabular-nums"
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'audit' && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-ink-2">
              记录真实发送的 System Prompt、唤醒的免疫记忆、ReAct 工具轨迹与抗幻觉拦截结果。
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={auditLogs.length === 0}
                onClick={() => exportAuditReport('md')}
                className="rounded-full bg-cta px-3 py-1 text-[11px] font-semibold text-cta-ink transition-colors hover:bg-cta-hover disabled:opacity-40"
              >
                导出 Markdown
              </button>
              <button
                type="button"
                disabled={auditLogs.length === 0}
                onClick={() => exportAuditReport('json')}
                className="rounded-full bg-surface-1 px-3 py-1 text-[11px] font-medium text-ink-2 hover:bg-surface-hover hover:text-ink disabled:opacity-40"
              >
                导出 JSON
              </button>
              {auditLogs.length > 0 && (
                <button
                  type="button"
                  onClick={clearAuditLogs}
                  className="rounded-full bg-surface-1 px-2.5 py-1 text-[11px] text-ink-3 hover:text-danger"
                >
                  清空
                </button>
              )}
            </div>
          </div>

          {auditLogs.length === 0 ? (
            <div className="rounded-2xl bg-surface-1 p-6 text-center text-ink-3">
              尚无审计记录。在对话区发起一次提问，系统将自动记录完整的 Prompt 与核验链路。
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap gap-1.5">
                {auditLogs.map((rec) => (
                  <button
                    key={rec.id}
                    type="button"
                    onClick={() => setSelectedAuditId(rec.id)}
                    className={`max-w-[240px] truncate rounded-xl px-3 py-1.5 text-left text-[11px] transition-colors ${
                      activeAudit?.id === rec.id
                        ? 'bg-accent-soft font-semibold text-accent'
                        : 'bg-surface-1 text-ink-2 hover:bg-surface-hover hover:text-ink'
                    }`}
                  >
                    {rec.goal}
                  </button>
                ))}
              </div>

              {activeAudit && (
                <div className="flex flex-col gap-3 rounded-2xl bg-surface-1 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong className="text-sm text-ink">{activeAudit.goal}</strong>
                    <span className="font-mono text-[11px] text-ink-3 tabular-nums">
                      {activeAudit.modelUsed} · {activeAudit.latencyMs}ms
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 tabular-nums">
                    <span className="rounded-full bg-ok-wash px-2.5 py-0.5 text-[11px] font-medium text-ok-ink">
                      事实落地分 {(activeAudit.groundednessScore * 100).toFixed(0)}%
                    </span>
                    <span className="rounded-full bg-gold-wash px-2.5 py-0.5 text-[11px] font-medium text-gold-ink">
                      唤醒免疫 {activeAudit.recalledAntibodies.length} 条
                    </span>
                    {activeAudit.unverifiedNumbersBlocked.length > 0 && (
                      <span className="rounded-full bg-danger-wash px-2.5 py-0.5 text-[11px] font-medium text-danger">
                        拦截数字：{activeAudit.unverifiedNumbersBlocked.join(', ')}
                      </span>
                    )}
                    {activeAudit.unverifiedCitationsBlocked &&
                      activeAudit.unverifiedCitationsBlocked.length > 0 && (
                        <span className="rounded-full bg-danger-wash px-2.5 py-0.5 text-[11px] font-medium text-danger">
                          拦截引用：{activeAudit.unverifiedCitationsBlocked.join(', ')}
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
                        onClick={() => handleCopyPrompt(activeAudit.systemPrompt)}
                        className={
                          promptCopied
                            ? 'rounded-full bg-ok-wash px-2.5 py-0.5 text-[10.5px] font-medium text-ok-ink'
                            : 'rounded-full bg-card px-2.5 py-0.5 text-[10.5px] font-medium text-ink-2 hover:text-ink'
                        }
                      >
                        {promptCopied ? '已复制 ✓' : '复制'}
                      </button>
                    </div>
                    <pre className="sw-code-frame-body max-h-60 whitespace-pre-wrap text-ink-2">
                      {activeAudit.systemPrompt}
                    </pre>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {tab === 'immune' && (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-ink-2">
              拦截未证实数字或虚假引用后自动蒸馏因果规则，并在后续推理前注入 <code>&lt;immune_memory&gt;</code>。
            </span>
            <button
              type="button"
              onClick={resetAntibodies}
              className="shrink-0 rounded-full bg-surface-1 px-3 py-1 text-[11px] text-ink-2 hover:bg-surface-hover hover:text-ink"
            >
              恢复默认
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2 rounded-2xl bg-surface-1 p-3 sm:grid-cols-3">
            <input
              value={newTrigger}
              onChange={(e) => setNewTrigger(e.target.value)}
              placeholder="触发关键词（空格或逗号分隔）"
              className="rounded-xl bg-card px-3 py-2 text-xs text-ink outline-none"
            />
            <input
              value={newAvoid}
              onChange={(e) => setNewAvoid(e.target.value)}
              placeholder="避坑行为（Avoid）"
              className="rounded-xl bg-card px-3 py-2 text-xs text-ink outline-none"
            />
            <div className="flex gap-1.5">
              <input
                value={newPrescription}
                onChange={(e) => setNewPrescription(e.target.value)}
                placeholder="标准处方"
                className="min-w-0 flex-1 rounded-xl bg-card px-3 py-2 text-xs text-ink outline-none"
              />
              <button
                type="button"
                onClick={handleAddAntibody}
                className="shrink-0 rounded-xl bg-cta px-3 py-1.5 text-[11px] font-semibold text-cta-ink hover:bg-cta-hover"
              >
                添加
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            {antibodies.map((ab) => (
              <div
                key={ab.id}
                className="flex items-start justify-between gap-3 rounded-2xl bg-surface-1 p-3.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[11px] font-semibold text-ink">{ab.id}</span>
                    <span className="rounded-full bg-gold-wash px-2 py-0.5 text-[10px] font-medium text-gold-ink tabular-nums">
                      评分 {ab.rubricScore}
                    </span>
                    <span className="text-[11px] text-ink-3">{ab.triggers.join(' / ')}</span>
                  </div>
                  <div className="mt-1.5 text-ink-2">
                    <strong className="text-danger">忌：</strong>
                    {ab.avoid}
                  </div>
                  <div className="mt-0.5 text-ink">
                    <strong className="text-ok-ink">宜：</strong>
                    {ab.prescription}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => removeAntibody(ab.id)}
                  className="rounded-full bg-card px-2.5 py-1 text-[11px] text-ink-3 hover:text-danger"
                >
                  删除
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'llm' && (
        <div className="flex flex-col gap-4">
          <div className="rounded-2xl bg-surface-1 p-3.5 text-ink-2">
            当前云端状态：
            <strong className="ml-1 text-ok-ink">
              {serverLlm.ready
                ? `${serverLlm.model} 云端就绪（免填 Key）`
                : '本地零幻觉确定性内核就绪'}
            </strong>
            。也可填写任意 OpenAI 兼容 API Key（仅存本机浏览器）。
          </div>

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
                className="rounded-full bg-surface-1 px-3 py-1 text-[11px] font-medium text-ink-2 transition-colors hover:bg-surface-hover hover:text-ink"
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5 text-ink-2">
              <span className="font-medium text-ink">推理模式</span>
              <select
                value={llmConfig.mode}
                onChange={(e) =>
                  setLlmConfig({
                    ...llmConfig,
                    mode: e.target.value as 'auto' | 'byok' | 'deterministic',
                  })
                }
                className="rounded-xl bg-surface-1 px-3 py-2 text-xs text-ink outline-none"
              >
                <option value="auto">自动（流式 LLM + 防幻觉复核）</option>
                <option value="deterministic">纯离线确定性引擎</option>
              </select>
            </label>

            <label className="flex flex-col gap-1.5 text-ink-2">
              <span className="font-medium text-ink">模型名称</span>
              <input
                value={llmConfig.model}
                onChange={(e) => setLlmConfig({ ...llmConfig, model: e.target.value })}
                placeholder="deepseek-chat"
                className="rounded-xl bg-surface-1 px-3 py-2 text-xs text-ink outline-none"
              />
            </label>

            <label className="flex flex-col gap-1.5 text-ink-2 sm:col-span-2">
              <span className="font-medium text-ink">API Base URL</span>
              <input
                value={llmConfig.baseUrl}
                onChange={(e) => setLlmConfig({ ...llmConfig, baseUrl: e.target.value })}
                placeholder="https://api.deepseek.com/v1"
                className="rounded-xl bg-surface-1 px-3 py-2 text-xs text-ink outline-none"
              />
            </label>

            <label className="flex flex-col gap-1.5 text-ink-2 sm:col-span-2">
              <span className="font-medium text-ink">API Key（留空即使用云端内置通道或离线内核）</span>
              <input
                type="password"
                value={llmConfig.apiKey}
                onChange={(e) => setLlmConfig({ ...llmConfig, apiKey: e.target.value })}
                placeholder="sk-..."
                className="rounded-xl bg-surface-1 px-3 py-2 text-xs text-ink outline-none"
              />
            </label>
          </div>
        </div>
      )}

      {tab === 'profile' && (
        <div className="flex flex-col gap-4 rounded-2xl bg-surface-1 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="text-sm text-ink">研究者学术画像</strong>
            <span className="text-[11px] text-ok-ink">实时联动对话上下文与 arXiv 推荐权重</span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5 text-ink-2">
              <span className="font-medium text-ink">专业方向</span>
              <input
                type="text"
                value={researchProfile.major}
                onChange={(e) =>
                  setResearchProfile({ ...researchProfile, major: e.target.value })
                }
                className="rounded-xl bg-card px-3 py-2 text-xs text-ink outline-none"
              />
            </label>
            <label className="flex flex-col gap-1.5 text-ink-2">
              <span className="font-medium text-ink">研究方向</span>
              <input
                type="text"
                value={researchProfile.direction}
                onChange={(e) =>
                  setResearchProfile({ ...researchProfile, direction: e.target.value })
                }
                className="rounded-xl bg-card px-3 py-2 text-xs text-ink outline-none"
              />
            </label>
          </div>

          <div className="flex flex-col gap-2">
            <span className="font-medium text-ink">核心课程与研究标签</span>
            <div className="flex flex-wrap gap-1.5">
              {researchProfile.courseTopics.map((topic) => (
                <span
                  key={topic}
                  className="inline-flex items-center gap-1.5 rounded-full bg-card px-3 py-1 text-xs text-ink"
                >
                  <span>{topic}</span>
                  <button
                    type="button"
                    aria-label={`移除标签 ${topic}`}
                    onClick={() =>
                      setResearchProfile({
                        ...researchProfile,
                        courseTopics: researchProfile.courseTopics.filter((t) => t !== topic),
                      })
                    }
                    className="text-ink-3 hover:text-danger"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={newTopic}
                onChange={(e) => setNewTopic(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddTopic();
                  }
                }}
                placeholder="新增关键词（如：光神经网络、扩散模型）"
                className="min-w-0 flex-1 rounded-xl bg-card px-3 py-2 text-xs text-ink outline-none"
              />
              <button
                type="button"
                onClick={handleAddTopic}
                className="shrink-0 rounded-xl bg-cta px-3.5 py-1.5 text-xs font-semibold text-cta-ink hover:bg-cta-hover"
              >
                + 添加
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
