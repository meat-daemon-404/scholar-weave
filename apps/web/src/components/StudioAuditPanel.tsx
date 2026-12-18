import { useEffect, useLayoutEffect, useId, useRef, useState } from 'react';
import {
  ArrowRight,
  MessagesSquare,
  Cloud,
  KeyRound,
  Laptop,
  Check,
  Trash2,
  Search,
} from 'lucide-react';
import '../styles/studio-tools.css';
import type { ResearchAntibody } from '@scholarweave/research-engine';
import {
  useLibrary,
  useRuntime,
  useStudioUi,
  type AuditSubTab,
  type PromptAuditRecord,
} from '../lib/workspace-store';

interface ByokPreset {
  id: string;
  label: string;
  vendor: string;
  baseUrl: string;
  model: string;
  hint: string;
}

const BYOK_PRESETS: ByokPreset[] = [
  {
    id: 'deepseek-flash',
    label: 'DeepSeek-V4.1 Flash',
    vendor: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-flash',
    hint: '至多 32 段候选证据 · 极速多模态',
  },
  {
    id: 'deepseek-v4-pro',
    label: 'DeepSeek-V4 Pro',
    vendor: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-v4-pro',
    hint: '旗舰深度推理 · 复杂科研',
  },
  {
    id: 'gpt-5.4',
    label: 'OpenAI GPT-5.4',
    vendor: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-5.4',
    hint: 'OpenAI 旗舰模型',
  },
  {
    id: 'gpt-5-mini',
    label: 'OpenAI GPT-5 mini',
    vendor: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-5-mini',
    hint: '高性价比轻量推理',
  },
  {
    id: 'gemini-3.8-flash',
    label: 'Gemini 3.8 Flash',
    vendor: 'Google',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-3.8-flash',
    hint: 'Google OpenAI 兼容端点',
  },
  {
    id: 'qwen4-max',
    label: '通义 Qwen4 Max',
    vendor: '阿里云百炼',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen4-max',
    hint: '1M 上下文 · 中文科研',
  },
  {
    id: 'glm-5.4',
    label: '智谱 GLM-5.4',
    vendor: '智谱清言',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'glm-5.4',
    hint: '原生工具调用 · 学术检索',
  },
];

interface ProbeFeedback {
  state: 'idle' | 'testing' | 'ok' | 'error';
  message: string;
  latencyMs?: number;
}

const COPY_LABEL = {
  idle: '复制',
  pending: '复制中…',
  copied: '已复制 ✓',
  failed: '重试复制',
};

// Keep feedback inside the keyed audit entry, including when a write finishes after switching records.
function AuditPrompt({ audit }: { audit: PromptAuditRecord }) {
  const [state, setState] = useState<keyof typeof COPY_LABEL>('idle');
  const prompt = useRef<HTMLPreElement>(null);

  useEffect(() => {
    if (state !== 'copied') return;
    const timer = setTimeout(() => setState('idle'), 1800);
    return () => clearTimeout(timer);
  }, [state]);

  async function copy() {
    setState('pending');
    try {
      await navigator.clipboard.writeText(audit.systemPrompt);
      setState('copied');
    } catch {
      setState('failed');
    }
  }

  return (
    <div className="sw-code-frame">
      <div className="sw-code-frame-bar">
        <div className="flex items-center gap-2">
          <span className="font-mono text-[10.5px] font-semibold text-ink">
            {audit.mode === 'llm-grounded'
              ? 'System Prompt'
              : audit.modelUsed === 'deterministic-fallback'
                ? '请求记录 · 本地回退'
                : '本地记录 · 未向模型发送'}
          </span>
          <span className="font-mono text-[10px] text-ink-3 tabular-nums">
            {audit.systemPrompt.split('\n').length} 行
          </span>
        </div>

        <button
          type="button"
          aria-live="polite"
          disabled={state === 'pending'}
          onClick={copy}
          className={`min-h-7 shrink-0 rounded-full px-2.5 py-0.5 text-[10.5px] font-medium ${
            state === 'copied' ? 'bg-ok-wash text-ok-ink' : 'bg-card text-ink-2 hover:text-ink'
          }`}
        >
          {COPY_LABEL[state]}
        </button>
      </div>
      {state === 'failed' && (
        <div className="flex flex-wrap items-center justify-between gap-1 px-3 pt-2 text-xs">
          <span role="status" className="text-ink-2">
            复制失败，请手动复制下方文本。
          </span>
          <button
            type="button"
            className="min-h-7 rounded-full bg-surface-1 px-2 font-medium text-ink"
            onClick={() => {
              if (prompt.current) window.getSelection()?.selectAllChildren(prompt.current);
            }}
          >
            全选文本
          </button>
        </div>
      )}
      <pre ref={prompt} className="sw-code-frame-body max-h-60 whitespace-pre-wrap text-ink-2">
        {audit.systemPrompt}
      </pre>
    </div>
  );
}

// Show scope, not a promise of recall: matching also depends on this turn's evidence.
function ruleSummary({ source, scope, rubricScore }: ResearchAntibody) {
  if (source === 'seed') return `内置 · 评分 ${rubricScore}`;
  if (scope) return `限关联文献 · 评分 ${rubricScore}`;
  return '未关联文献 · 不参与问答';
}

export function StudioAuditPanel() {
  const { papers } = useLibrary();
  const {
    auditSubTab: tab,
    setAuditSubTab: setTab,
    selectedAuditId,
    setSelectedAuditId,
    setStudioTab,
    setStudioExpanded,
  } = useStudioUi();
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
    researchProfile,
    setResearchProfile,
  } = useRuntime();

  const manualRuleHint = useId();
  const [newTrigger, setNewTrigger] = useState('');
  const [newAvoid, setNewAvoid] = useState('');
  const [newPrescription, setNewPrescription] = useState('');
  const [newTopic, setNewTopic] = useState('');
  const [showApiKey, setShowApiKey] = useState(false);
  const [probeFeedback, setProbeFeedback] = useState<ProbeFeedback>({ state: 'idle', message: '' });
  const [fetchingModels, setFetchingModels] = useState(false);
  const [discoveredModels, setDiscoveredModels] = useState<string[]>([]);
  const [modelFilter, setModelFilter] = useState('');
  const [auditFilter, setAuditFilter] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const requests = auditLogs.filter(
    (log) => log.delivery === 'failed' || log.delivery === 'complete',
  );
  const failed = requests.filter((log) => log.delivery === 'failed').length;
  const matchingAudits = auditLogs.filter((log) =>
    log.goal.toLowerCase().includes(auditFilter.trim().toLowerCase()),
  );
  const history = useRef<HTMLDivElement>(null);
  const activeAudit = selectedAuditId
    ? matchingAudits.find((a) => a.id === selectedAuditId)
    : matchingAudits[0];

  // An explicit jump from the conversation wins over an old split-pane search.
  // Typing a filter releases an excluded selection in the same event below.
  if (selectedAuditId && auditFilter && !activeAudit) setAuditFilter('');

  useLayoutEffect(() => {
    const strip = history.current;
    const current = strip?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    if (!strip || !current) return;
    const bounds = strip.getBoundingClientRect();
    const button = current.getBoundingClientRect();
    if (button.left < bounds.left || button.right > bounds.right) {
      strip.scrollLeft += button.left - bounds.left - (bounds.width - button.width) / 2;
    }
    if (selectedAuditId && !strip.closest('.studio')?.contains(document.activeElement)) {
      const pane = strip.closest('.studio-scroll');
      if (pane) pane.scrollTop = 0;
    }
  }, [activeAudit?.id, matchingAudits.length, selectedAuditId, tab]);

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

  async function handleTestConnectivity(target: 'cloud' | 'byok') {
    if (target === 'byok' && !llmConfig.apiKey.trim()) {
      setProbeFeedback({ state: 'error', message: '请先填写 API Key 再测试连通性' });
      return;
    }
    setProbeFeedback({ state: 'testing', message: '正在探测端点延迟...' });
    try {
      const resp = await fetch('/api/research/models/probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'test',
          llmConfig:
            target === 'byok'
              ? {
                  baseUrl: llmConfig.baseUrl.trim(),
                  model: llmConfig.model.trim(),
                  apiKey: llmConfig.apiKey.trim(),
                }
              : undefined,
        }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        model?: string;
        latencyMs?: number;
        fallbackFrom?: string;
        retried?: boolean;
        error?: string;
      };
      if (resp.ok && data.ok) {
        setProbeFeedback({
          state: 'ok',
          latencyMs: data.latencyMs,
          message:
            (data.retried ? '重试后' : '') +
            '已连通 · ' +
            (data.fallbackFrom ? '备用模型 ' : '') +
            `${data.model || (target === 'cloud' ? serverLlm.model : llmConfig.model)}`,
        });
      } else {
        setProbeFeedback({
          state: 'error',
          latencyMs: data.latencyMs,
          message: data.error || `连接失败 (HTTP ${resp.status})`,
        });
      }
    } catch {
      setProbeFeedback({ state: 'error', message: '无法连接 Edge 探测接口，请检查网络' });
    }
  }

  async function handleFetchModels() {
    if (!llmConfig.apiKey.trim()) {
      setProbeFeedback({ state: 'error', message: '请先填写 API Key 再拉取可用模型列表' });
      return;
    }
    setFetchingModels(true);
    setProbeFeedback({ state: 'testing', message: '正在服务端拉取 /models（无跨域限制）...' });
    try {
      const resp = await fetch('/api/research/models/probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'list',
          llmConfig: {
            baseUrl: llmConfig.baseUrl.trim(),
            apiKey: llmConfig.apiKey.trim(),
          },
        }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        models?: string[];
        latencyMs?: number;
        error?: string;
      };
      if (resp.ok && data.ok && Array.isArray(data.models)) {
        setDiscoveredModels(data.models);
        setModelFilter('');
        setProbeFeedback({
          state: 'ok',
          latencyMs: data.latencyMs,
          message:
            data.models.length > 0
              ? `已发现 ${data.models.length} 个可用模型，点击下方标签即可一键切换`
              : '接口已响应，但未返回公开模型列表（可手动填写 Model ID）',
        });
      } else {
        setProbeFeedback({
          state: 'error',
          latencyMs: data.latencyMs,
          message: data.error || `拉取失败 (HTTP ${resp.status})`,
        });
      }
    } catch {
      setProbeFeedback({ state: 'error', message: '拉取模型列表失败，请检查 Base URL' });
    } finally {
      setFetchingModels(false);
    }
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
              records: auditLogs.map((rec) => ({ ...rec, isolatedDraft: undefined })),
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
              `- 时间：${rec.timestamp} · 模式：\`${rec.mode}\` · 模型：\`${rec.fallbackFrom ? rec.modelUsed + ' (备用，默认 ' + rec.fallbackFrom + ')' : rec.modelUsed}\` · 耗时：${rec.latencyMs}ms`,
              `- 文本匹配参考值：${(rec.groundednessScore * 100).toFixed(0)}% · 拦截未证实数字：${rec.unverifiedNumbersBlocked.length ? rec.unverifiedNumbersBlocked.join(', ') : '无'} · 拦截虚假引用：${rec.unverifiedCitationsBlocked?.length ? rec.unverifiedCitationsBlocked.join(', ') : '无'}`,
              ...(rec.candidateCount !== undefined
                ? [
                    '- 片段数：' +
                      rec.candidateCount +
                      ' · 首段正文：' +
                      (rec.firstTextMs === undefined ? '未测得' : rec.firstTextMs + ' ms') +
                      ' · 可定位编号：' +
                      (rec.citedSources ? rec.resolvedSources + ' / ' + rec.citedSources : '无') +
                      ' · 通道：' +
                      (rec.delivery ?? 'local'),
                  ]
                : []),
              `- 本轮状态：${rec.evidenceStatus ?? '未记录'} · 记忆${rec.memoryEnabled === false ? '关' : '开'}`,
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
    <div className="sw-enter audit-view flex flex-col gap-4 text-xs">
      <div className="audit-nav flex flex-wrap items-center justify-between gap-2">
        <div className="sw-segmented" role="group" aria-label="审计与配置">
          {[
            {
              id: 'audit',
              label: `Prompt 审计 (${auditLogs.length})`,
              short: `审计 (${auditLogs.length})`,
            },
            { id: 'immune', label: `免疫库 (${antibodies.length})`, short: '免疫库' },
            { id: 'llm', label: '模型配置', short: '模型' },
            { id: 'profile', label: '学术画像', short: '画像' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              aria-label={item.label}
              aria-pressed={tab === item.id}
              data-active={tab === item.id}
              onClick={() => {
                setTab(item.id as AuditSubTab);
                setConfirmClear(false);
                setShowApiKey(false);
              }}
              className="sw-segmented-btn tabular-nums"
            >
              <span className="tab-long">{item.label}</span>
              <span className="tab-short">{item.short}</span>
            </button>
          ))}
        </div>
      </div>

      {tab === 'audit' && (
        <div className="flex flex-col gap-3">
          {auditLogs.length === 0 ? (
            <div className="audit-empty">
              <span>
                <MessagesSquare size={25} aria-hidden />
              </span>
              <h2>还没有问答记录</h2>
              <p>提问后，你可以在这里核对每一步的原始记录。未通过核对的草稿会单独存放。</p>
              <button
                type="button"
                onClick={() => {
                  setStudioTab(null);
                  setStudioExpanded(false);
                }}
              >
                返回问答 <ArrowRight size={16} aria-hidden />
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {(auditLogs.length > 3 || !!auditFilter) && (
                <label className="audit-filter">
                  <Search size={15} aria-hidden />
                  <input
                    type="search"
                    aria-label="搜索问答记录"
                    placeholder="搜索问题"
                    value={auditFilter}
                    onChange={(event) => {
                      const filter = event.target.value;
                      if (
                        selectedAuditId &&
                        !activeAudit?.goal.toLowerCase().includes(filter.trim().toLowerCase())
                      ) {
                        setSelectedAuditId(null);
                      }
                      setAuditFilter(filter);
                    }}
                  />
                  <span role="status">
                    {matchingAudits.length} / {auditLogs.length}
                  </span>
                </label>
              )}
              <div ref={history} className="audit-history" role="group" aria-label="问答记录">
                {!matchingAudits.length && (
                  <p role="status">没有匹配的问题。请换个关键词，或清空搜索。</p>
                )}
                {matchingAudits.map((rec) => (
                  <button
                    key={rec.id}
                    type="button"
                    aria-pressed={activeAudit?.id === rec.id}
                    title={rec.goal}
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

              {!activeAudit && !auditFilter && selectedAuditId && (
                <p role="status" className="text-sm text-ink-3">
                  本轮记录已清除或已超出最近 40 条记录。
                </p>
              )}
              {activeAudit && (
                <div
                  className="audit-entry flex flex-col gap-3 rounded-2xl bg-surface-1 p-4"
                  data-isolated={!!activeAudit.isolatedDraft}
                  key={activeAudit.id}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong className="text-sm text-ink">{activeAudit.goal}</strong>
                    <span className="font-mono text-[11px] text-ink-3 tabular-nums">
                      <span title={activeAudit.modelUsed}>
                        {activeAudit.mode === 'llm-grounded'
                          ? activeAudit.fallbackFrom
                            ? '备用 · ' +
                              activeAudit.modelUsed +
                              '（默认 ' +
                              activeAudit.fallbackFrom +
                              '）'
                            : activeAudit.modelUsed
                          : activeAudit.modelUsed === 'deterministic-fallback'
                            ? '本地回退'
                            : '本地检索'}
                      </span>{' '}
                      · {activeAudit.latencyMs} ms
                    </span>
                  </div>
                  <p className="audit-verdict" role="status">
                    <strong>{activeAudit.evidenceStatus || '未记录核验状态'}</strong>
                  </p>
                  <div className="audit-labels audit-blocks flex flex-wrap gap-1.5 tabular-nums">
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
                  {activeAudit.isolatedDraft && (
                    <details className="audit-draft rounded-xl bg-gold-wash p-3 text-xs">
                      <summary>未核实草稿 · 仅供审计</summary>
                      <div className="mt-2 whitespace-pre-wrap break-words">
                        {activeAudit.isolatedDraft}
                      </div>
                    </details>
                  )}
                  {activeAudit.toolTrace?.length > 0 && (
                    <details className="audit-steps" open={!!activeAudit.isolatedDraft}>
                      <summary>本轮溯源轨迹 · {activeAudit.toolTrace.length} 步</summary>
                      <ol>
                        {activeAudit.toolTrace.map((step, index) => (
                          <li key={index} data-warning={step.passed === false}>
                            <strong>{step.title}</strong>
                            <p>{step.detail}</p>
                          </li>
                        ))}
                      </ol>
                    </details>
                  )}
                  {activeAudit.candidateCount !== undefined && (
                    <details className="text-xs leading-relaxed text-ink-2">
                      <summary className="cursor-pointer">
                        证据与响应 · {activeAudit.candidateCount} 条候选
                        {activeAudit.firstTextMs !== undefined
                          ? ' · 首段正文 ' + activeAudit.firstTextMs + ' ms'
                          : ''}
                      </summary>
                      <p>
                        {activeAudit.citedSources
                          ? '可定位引用编号 ' +
                            activeAudit.resolvedSources +
                            ' / ' +
                            activeAudit.citedSources
                          : '本轮无可统计的模型引用编号'}
                        。可定位不代表内容已证实。
                      </p>
                      {!!requests.length && (
                        <p>
                          本机保留记录中 {requests.length} 次模型请求，{failed}{' '}
                          次失败。取消、冷却和纯本地轮次不计。首段正文从发起请求计时，包含尚未核验的草稿。
                        </p>
                      )}
                    </details>
                  )}
                  <div className="audit-labels flex flex-wrap gap-1.5 tabular-nums">
                    <span className="rounded-full bg-card px-2.5 py-0.5 text-[11px] font-medium text-ink-2">
                      {activeAudit.mode === 'llm-grounded'
                        ? '文本匹配参考值 ' + (activeAudit.groundednessScore * 100).toFixed(0) + '%'
                        : '本地结果'}
                    </span>
                    <span className="rounded-full bg-gold-wash px-2.5 py-0.5 text-[11px] font-medium text-gold-ink">
                      唤醒免疫 {activeAudit.recalledAntibodies.length} 条
                    </span>
                    <span>历史记忆{activeAudit.memoryEnabled === false ? '关' : '开'}</span>
                  </div>
                  {activeAudit.mode === 'llm-grounded' && (
                    <p className="text-xs text-ink-2">文本匹配度不能衡量回答的准确率。</p>
                  )}
                  <AuditPrompt audit={activeAudit} />
                </div>
              )}
            </div>
          )}
          <div className="audit-exports flex flex-wrap items-center justify-between gap-2">
            <span className="text-ink-2">
              导出本机保留的全部记录（最多 40 轮），包含提示词和引用片段，不含隔离草稿。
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
                  aria-expanded={confirmClear}
                  onClick={() => setConfirmClear(!confirmClear)}
                  className="rounded-full bg-surface-1 px-2.5 py-1 text-[11px] text-ink-3 hover:text-danger"
                >
                  清空
                </button>
              )}
            </div>
          </div>

          {confirmClear && auditLogs.length > 0 && (
            <div className="audit-clear">
              <span>清空全部 {auditLogs.length} 条问答记录后无法恢复。</span>
              <button type="button" onClick={() => setConfirmClear(false)}>
                取消
              </button>
              <button
                type="button"
                onClick={() => {
                  clearAuditLogs();
                  setSelectedAuditId(null);
                  setAuditFilter('');
                  setConfirmClear(false);
                }}
              >
                <Trash2 size={14} />
                确认清空
              </button>
            </div>
          )}
        </div>
      )}

      {tab === 'immune' && (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-ink-2">
              共 {antibodies.length}{' '}
              条，实际调用见「审计」。开启记忆并找到证据时，问答会按关键词匹配规则，也可能从拦截结果中生成新规则。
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
            <p id={manualRuleHint} className="col-span-full text-xs text-ink-2">
              手动添加的规则仅供本地查阅，不参与问答。
            </p>
            <input
              aria-describedby={manualRuleHint}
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
                aria-describedby={manualRuleHint}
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
                    <span className="rounded-full bg-gold-wash px-2 py-0.5 text-[12px] font-medium text-gold-ink tabular-nums">
                      {ruleSummary(ab)}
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

      {tab === 'llm' &&
        (() => {
          const tempValue = llmConfig.temperature ?? 0.2;
          const tempLabel =
            tempValue <= 0.25 ? '严谨溯源' : tempValue <= 0.55 ? '均衡推理' : '发散探索';
          const reactEnabled = llmConfig.enableReAct !== false;
          const filteredModels = discoveredModels.filter((m) =>
            modelFilter.trim() ? m.toLowerCase().includes(modelFilter.trim().toLowerCase()) : true,
          );

          return (
            <div className="flex flex-col gap-3.5">
              {/* 1. 三态互斥引擎选择器（消除模式歧义） */}
              <div className="model-choices" role="group" aria-label="选择问答方式">
                {[
                  {
                    id: 'auto' as const,
                    title: '内置云端',
                    Icon: Cloud,
                    sub: serverLlm.ready ? serverLlm.model : '未配置',
                  },
                  {
                    id: 'byok' as const,
                    title: '自定义 BYOK',
                    Icon: KeyRound,
                    sub: 'OpenAI 兼容',
                  },
                  {
                    id: 'deterministic' as const,
                    title: '纯离线内核',
                    Icon: Laptop,
                    sub: '本地检索',
                  },
                ].map((opt) => {
                  const active = llmConfig.mode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setLlmConfig({ ...llmConfig, mode: opt.id });
                        setShowApiKey(false);
                        setProbeFeedback({ state: 'idle', message: '' });
                      }}
                      className="model-choice"
                      title={opt.title + ' · ' + opt.sub}
                    >
                      <opt.Icon size={19} aria-hidden />
                      <span>
                        <strong>{opt.title}</strong>
                        <small>{opt.sub}</small>
                      </span>
                      {active && <Check size={16} aria-hidden />}
                    </button>
                  );
                })}
              </div>

              {/* 2A. 内置云端通道详情卡 */}
              {llmConfig.mode === 'auto' && (
                <div className="flex flex-col gap-3 rounded-2xl bg-surface-1 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        aria-hidden="true"
                        className={`h-2 w-2 rounded-full ${serverLlm.ready && probeFeedback.state === 'ok' ? 'bg-ok-ink' : 'bg-ink-3'}`}
                      />
                      <strong className="text-sm text-ink">
                        {serverLlm.ready ? serverLlm.model : '云端通道未配置'}
                      </strong>
                      {serverLlm.ready && (
                        <span className="rounded-full bg-surface px-2 py-0.5 text-[11px] font-medium text-ink-2">
                          已配置 · 免填 Key
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={!serverLlm.ready || probeFeedback.state === 'testing'}
                      onClick={() => void handleTestConnectivity('cloud')}
                      className="rounded-full bg-card px-3 py-1 text-[11px] font-medium text-ink transition-colors hover:bg-surface-hover disabled:opacity-40"
                    >
                      {probeFeedback.state === 'testing' ? '探测中...' : '测试云端连通性'}
                    </button>
                  </div>

                  <p className="text-[11.5px] leading-relaxed text-ink-2">
                    {serverLlm.ready
                      ? '联网问答会发送问题、研究方向及所选文献的相关片段。翻译时会发送所选原文。'
                      : '当前问答使用本地检索，问题不会发送给模型。若要使用自己的模型，请切换到「自定义 BYOK」。'}
                  </p>
                </div>
              )}

              {/* 2B. 自定义 BYOK（2026 旗舰模型预设 + 服务端 /models 拉取 + 连通性测试） */}
              {llmConfig.mode === 'byok' && (
                <div className="flex flex-col gap-3 rounded-2xl bg-surface-1 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-ink">模型预设</span>
                    <span className="text-[10.5px] text-ink-3">
                      密钥保存在此浏览器，联网调用时随请求发送。
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {BYOK_PRESETS.map((preset) => {
                      const selected =
                        llmConfig.baseUrl.replace(/\/+$/, '') === preset.baseUrl &&
                        llmConfig.model === preset.model;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          title={`${preset.vendor} · ${preset.hint}`}
                          onClick={() => {
                            setLlmConfig({
                              ...llmConfig,
                              mode: 'byok',
                              baseUrl: preset.baseUrl,
                              model: preset.model,
                            });
                            setDiscoveredModels([]);
                            setProbeFeedback({ state: 'idle', message: '' });
                          }}
                          className={`rounded-full px-3 py-1 text-[11px] font-medium transition-colors ${
                            selected
                              ? 'bg-accent-soft font-semibold text-accent'
                              : 'bg-card text-ink-2 hover:bg-surface-hover hover:text-ink'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <label className="flex flex-col gap-1 text-ink-2 sm:col-span-2">
                      <span className="font-medium text-ink">
                        API Base URL（OpenAI 兼容 HTTPS 端点）
                      </span>
                      <input
                        value={llmConfig.baseUrl}
                        onChange={(e) => setLlmConfig({ ...llmConfig, baseUrl: e.target.value })}
                        placeholder="https://api.deepseek.com/v1"
                        className="rounded-xl bg-card px-3 py-2 font-mono text-xs text-ink outline-none"
                      />
                    </label>

                    <label className="flex flex-col gap-1 text-ink-2 sm:col-span-2">
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-ink">API Key</span>
                        <button
                          type="button"
                          onClick={() => setShowApiKey((v) => !v)}
                          className="text-[10.5px] text-accent hover:underline"
                        >
                          {showApiKey ? '隐藏密钥' : '显示密钥'}
                        </button>
                      </div>
                      <input
                        type={showApiKey ? 'text' : 'password'}
                        value={llmConfig.apiKey}
                        onChange={(e) => setLlmConfig({ ...llmConfig, apiKey: e.target.value })}
                        placeholder="sk-..."
                        autoComplete="off"
                        className="rounded-xl bg-card px-3 py-2 font-mono text-xs text-ink outline-none"
                      />
                    </label>

                    <label className="flex flex-col gap-1 text-ink-2 sm:col-span-2">
                      <span className="font-medium text-ink">模型名称（Model ID）</span>
                      <div className="flex flex-wrap gap-1.5">
                        <input
                          value={llmConfig.model}
                          onChange={(e) => setLlmConfig({ ...llmConfig, model: e.target.value })}
                          placeholder="deepseek-flash"
                          className="min-w-[160px] flex-1 rounded-xl bg-card px-3 py-2 font-mono text-xs text-ink outline-none"
                        />
                        <button
                          type="button"
                          disabled={fetchingModels || !llmConfig.apiKey.trim()}
                          onClick={() => void handleFetchModels()}
                          className="shrink-0 rounded-xl bg-card px-3 py-2 text-[11px] font-medium text-ink-2 transition-colors hover:bg-surface-hover hover:text-ink disabled:opacity-40"
                        >
                          {fetchingModels ? '拉取中...' : '拉取模型列表'}
                        </button>
                        <button
                          type="button"
                          disabled={probeFeedback.state === 'testing' || !llmConfig.apiKey.trim()}
                          onClick={() => void handleTestConnectivity('byok')}
                          className="shrink-0 rounded-xl bg-cta px-3.5 py-2 text-[11px] font-semibold text-cta-ink transition-colors hover:bg-cta-hover disabled:opacity-40"
                        >
                          {probeFeedback.state === 'testing' ? '测试中...' : '测试连通性'}
                        </button>
                      </div>
                    </label>
                  </div>

                  {discoveredModels.length > 0 && (
                    <div className="flex flex-col gap-2 rounded-xl bg-card p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-ink">
                          已发现模型（{filteredModels.length}/{discoveredModels.length}）
                        </span>
                        {discoveredModels.length > 10 && (
                          <input
                            value={modelFilter}
                            onChange={(e) => setModelFilter(e.target.value)}
                            placeholder="筛选模型 ID..."
                            className="w-36 rounded-lg bg-surface-1 px-2 py-1 font-mono text-[10.5px] text-ink outline-none"
                          />
                        )}
                      </div>
                      <div className="flex max-h-28 flex-wrap gap-1 overflow-y-auto">
                        {filteredModels.map((modelId) => (
                          <button
                            key={modelId}
                            type="button"
                            onClick={() => setLlmConfig({ ...llmConfig, model: modelId })}
                            className={`rounded-full px-2.5 py-0.5 font-mono text-[10.5px] transition-colors ${
                              llmConfig.model === modelId
                                ? 'bg-accent-soft font-semibold text-accent'
                                : 'bg-surface-1 text-ink-2 hover:bg-surface-hover hover:text-ink'
                            }`}
                          >
                            {modelId}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* 2C. 纯离线确定性内核 */}
              {llmConfig.mode === 'deterministic' && (
                <div className="flex flex-col gap-2 rounded-2xl bg-surface-1 p-4">
                  <strong className="text-sm text-ink">本地检索与证据核对</strong>
                  <p className="text-[11.5px] leading-relaxed text-ink-2">
                    在浏览器中查找相关片段，核对数值和引用。问答不会调用模型，仍可点击证据查看对应原文。
                  </p>
                </div>
              )}

              {/* 连通性探测结果条 */}
              {probeFeedback.state !== 'idle' && (
                <div
                  role="status"
                  className={`flex items-center justify-between gap-2 rounded-xl px-3.5 py-2 text-[11.5px] ${
                    probeFeedback.state === 'ok'
                      ? 'bg-ok-wash text-ok-ink'
                      : probeFeedback.state === 'error'
                        ? 'bg-danger-wash text-danger'
                        : 'bg-surface-1 text-ink-2'
                  }`}
                >
                  <span className="truncate font-medium">
                    {probeFeedback.state === 'ok'
                      ? '✓ '
                      : probeFeedback.state === 'error'
                        ? '✕ '
                        : ''}
                    {probeFeedback.message}
                  </span>
                  {typeof probeFeedback.latencyMs === 'number' && probeFeedback.latencyMs > 0 && (
                    <span className="shrink-0 font-mono text-[11px] tabular-nums">
                      {probeFeedback.latencyMs}ms
                    </span>
                  )}
                </div>
              )}

              {/* 3. 推理参数微调（云端 & BYOK 模式可见） */}
              {llmConfig.mode !== 'deterministic' && (
                <div className="grid grid-cols-1 gap-3 rounded-2xl bg-surface-1 p-4 sm:grid-cols-2">
                  <label className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-ink">采样温度 (Temperature)</span>
                      <span className="font-mono text-[11px] text-accent tabular-nums">
                        {tempValue.toFixed(2)} · {tempLabel}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={0.8}
                      step={0.05}
                      value={tempValue}
                      onChange={(e) =>
                        setLlmConfig({ ...llmConfig, temperature: Number(e.target.value) })
                      }
                      className="accent-accent"
                    />
                  </label>

                  <div className="flex items-center justify-between gap-2 rounded-xl bg-card px-3 py-2">
                    <div className="min-w-0">
                      <div className="font-medium text-ink">ReAct 联网工具调用</div>
                      <div className="truncate text-[10.5px] text-ink-3">
                        联网问答可检索 arXiv 和核对引用
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-label="ReAct 联网工具调用"
                      aria-checked={reactEnabled}
                      onClick={() => setLlmConfig({ ...llmConfig, enableReAct: !reactEnabled })}
                      className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${
                        reactEnabled
                          ? 'bg-accent-soft text-accent'
                          : 'bg-surface-1 text-ink-3 hover:text-ink'
                      }`}
                    >
                      {reactEnabled ? '已开启' : '已关闭'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })()}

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
                onChange={(e) => setResearchProfile({ ...researchProfile, major: e.target.value })}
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
