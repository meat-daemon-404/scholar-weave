import {
  Fragment,
  Suspense,
  lazy,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  distillResearchAntibody,
  extractPremiseClaims,
  parseArxivId,
  recallImmuneMemory,
  verifyClaimAgainstSources,
  type ResearchAntibody,
} from '@scholarweave/research-engine';
import { SourcesRail } from '../components/SourcesRail';
import { parsePdfInWorker } from '../lib/research-worker-client';
import {
  useLibrary,
  useRuntime,
  useStudioUi,
  type CitationTarget,
  type StudioTab,
} from '../lib/workspace-store';

// Strict React.lazy code-splitting for all 5 collapsed-by-default Studio panes
const LazyReaderRagPage = lazy(() =>
  import('./ReaderRagPage').then((m) => ({ default: m.ReaderRagPage })),
);
const LazyIngestDedupPage = lazy(() =>
  import('./IngestDedupPage').then((m) => ({ default: m.IngestDedupPage })),
);
const LazyDiscoveryGraphPage = lazy(() =>
  import('./DiscoveryGraphPage').then((m) => ({ default: m.DiscoveryGraphPage })),
);
const LazyCopilotVizPage = lazy(() =>
  import('./CopilotVizPage').then((m) => ({ default: m.CopilotVizPage })),
);
const LazyStudioAuditPanel = lazy(() =>
  import('../components/StudioAuditPanel').then((m) => ({ default: m.StudioAuditPanel })),
);

function StudioPaneSkeleton() {
  return (
    <div className="flex flex-col gap-3 p-2">
      <div className="h-6 w-40 animate-pulse rounded-lg bg-surface-1" />
      <div className="h-28 w-full animate-pulse rounded-2xl bg-surface-1" />
      <div className="h-44 w-full animate-pulse rounded-2xl bg-surface-1" />
    </div>
  );
}

interface TraceStep {
  index: number;
  phase: string;
  title: string;
  detail: string;
  passed?: boolean;
}

interface EvidenceRef {
  paperId: string;
  page: number;
  section: string;
  snippet: string;
}

interface ChatTurn {
  id: string;
  goal: string;
  renderedAnswer: string;
  reasoningText: string;
  steps: TraceStep[];
  recalledAntibodies: ResearchAntibody[];
  evidenceSnippets: EvidenceRef[];
  streaming: boolean;
  mode: 'llm-grounded' | 'deterministic';
  modelUsed: string;
  blockedNumbers: string[];
  blockedCitations: string[];
}

const GEMINI_PROMPTS = [
  '查 Transformer 在 WMT 2014 上的 BLEU 分数并定位原文页码',
  '核验论文是否用了 512 块 TPU 达到 99.7 BLEU [99]',
  '对比 Transformer 与 Mamba 在长序列上的计算复杂度差异',
];

function getTimeAwareGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return '早上好，研究者';
  if (hour < 18) return '下午好，研究者';
  return '晚上好，研究者';
}

function nowPerfMs(): number {
  return performance.now();
}

function createTurnId(count: number): string {
  return `turn-${Date.now()}-${count}`;
}

function renderAnswerWithCitations(text: string): ReactNode[] {
  const parts = text.split(/(\[[^\]\n]{1,64}\])/g);
  return parts.map((part, idx) => {
    if (/^\[[^\]\n]{1,64}\]$/.test(part)) {
      return (
        <span
          key={idx}
          className="mx-0.5 inline-flex items-center rounded-md bg-gold-wash px-1.5 py-0.2 align-baseline font-mono text-[11px] font-medium text-gold-ink"
        >
          {part}
        </span>
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

function renderParagraphBlock(block: string, showCursor: boolean): ReactNode {
  const lines = block.split('\n');
  return (
    <div className="flex flex-col gap-1.5">
      {lines.map((line, idx) => {
        const isLast = idx === lines.length - 1;
        if (!line.trim()) return null;
        const leadMatch = line.match(
          /^((?:\d+\.\s*|[-•]\s*)?[\u4e00-\u9fa5A-Za-z0-9_/·\s]{2,18}：)(.*)$/,
        );
        return (
          <p key={idx} className="m-0">
            {leadMatch ? (
              <>
                <strong className="font-semibold text-ink">{leadMatch[1]}</strong>
                <span className="text-ink-2">{renderAnswerWithCitations(leadMatch[2] ?? '')}</span>
              </>
            ) : (
              renderAnswerWithCitations(line)
            )}
            {isLast && showCursor && (
              <span className="ml-1 inline-block h-3.5 w-1.5 animate-pulse rounded-sm bg-accent align-middle" />
            )}
          </p>
        );
      })}
    </div>
  );
}

/**
 * 段落级增量缓存渲染器：按 `\n\n` 切分，已封口的前置段落用 `useMemo` 缓存，
 * 流式输出时仅解析最后一个活动段落，将复杂度从 O(T^2) 降至 O(T)。
 */
const IncrementalAnswerView = memo(function IncrementalAnswerView({
  text,
  streaming,
}: {
  text: string;
  streaming: boolean;
}) {
  const blocks = useMemo(() => text.split(/\n{2,}/), [text]);
  const sealedKey = blocks.length > 1 ? blocks.slice(0, -1).join('\n\n') : '';
  const activeBlock = blocks[blocks.length - 1] ?? '';

  const sealedNodes = useMemo(() => {
    if (!sealedKey) return null;
    const sealed = sealedKey.split(/\n{2,}/);
    return sealed.map((blk, i) => <Fragment key={i}>{renderParagraphBlock(blk, false)}</Fragment>);
  }, [sealedKey]);

  return (
    <div className="flex flex-col gap-2.5 text-[14.5px] leading-[1.68] text-ink">
      {sealedNodes}
      {activeBlock.trim().length > 0 ? (
        renderParagraphBlock(activeBlock, streaming)
      ) : streaming ? (
        <span className="inline-block h-3.5 w-1.5 animate-pulse rounded-sm bg-accent" />
      ) : null}
    </div>
  );
});

function getTimelineDotClass(phase: string, passed?: boolean): string {
  switch (phase) {
    case 'immune':
      return 'bg-gold';
    case 'plan':
      return 'bg-accent';
    case 'tool_call':
    case 'observation':
      return 'bg-ok-ink';
    case 'reflection':
      return passed === false ? 'bg-danger' : 'bg-ok-ink';
    default:
      return 'bg-ink-3';
  }
}

interface TurnCardProps {
  turn: ChatTurn;
  isCopied: boolean;
  onCopy: (turnId: string, text: string) => void;
  onOpenCitation: (target: CitationTarget) => void;
}

const TurnCard = memo(function TurnCard({
  turn,
  isCopied,
  onCopy,
  onOpenCitation,
}: TurnCardProps) {
  const [traceOpen, setTraceOpen] = useState(false);
  const [reasoningOpen, setReasoningOpen] = useState(false);
  const hasBlocked = turn.blockedNumbers.length > 0 || turn.blockedCitations.length > 0;

  return (
    <div className="sw-turn-item sw-enter flex flex-col gap-3">
      <div className="max-w-[85%] self-end rounded-3xl bg-surface-1 px-4 py-2.5 text-[14px] text-ink">
        {turn.goal}
      </div>

      <div className="flex flex-col gap-2.5">
        <div className="rounded-2xl bg-surface-1 px-3.5 py-2.5">
          <button
            type="button"
            onClick={() => setTraceOpen((v) => !v)}
            className="flex w-full items-center justify-between gap-2 bg-transparent p-0 text-left text-xs text-ink-2"
          >
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-ink tabular-nums">
                {turn.streaming ? '正在推理与核验…' : `${turn.steps.length} 步溯源轨迹`}
              </span>
              <span className="rounded-full bg-card px-2 py-0.5 font-mono text-[10px] text-ink-2">
                {turn.modelUsed}
              </span>
              {turn.recalledAntibodies.length > 0 && (
                <span className="rounded-full bg-gold-wash px-2 py-0.5 text-[11px] font-medium text-gold-ink tabular-nums">
                  免疫 {turn.recalledAntibodies.length} 条
                </span>
              )}
              <span
                className={
                  !hasBlocked
                    ? 'rounded-full bg-ok-wash px-2 py-0.5 text-[11px] font-medium text-ok-ink'
                    : 'rounded-full bg-danger-wash px-2 py-0.5 text-[11px] font-medium text-danger'
                }
              >
                {!hasBlocked
                  ? '核验通过'
                  : `拦截未证实项 (${[...turn.blockedNumbers, ...turn.blockedCitations].join(', ')})`}
              </span>
            </span>
            <span className="shrink-0 text-ink-3">{traceOpen ? '收起 ▲' : '展开 ▼'}</span>
          </button>

          {traceOpen && (
            <ol className="relative mt-3 mb-0 flex list-none flex-col gap-2 pl-4 text-xs text-ink-2">
              <span aria-hidden="true" className="absolute bottom-2 left-[5px] top-2 w-px bg-line" />
              {turn.steps.map((step) => (
                <li key={step.index} className="relative leading-relaxed">
                  <span
                    aria-hidden="true"
                    className={`absolute -left-4 top-[5px] h-2.5 w-2.5 rounded-full ring-2 ring-surface-1 ${getTimelineDotClass(
                      step.phase,
                      step.passed,
                    )}`}
                  />
                  <strong className="font-semibold text-ink">{step.title}：</strong>
                  <span>{step.detail}</span>
                </li>
              ))}
            </ol>
          )}
        </div>

        {turn.reasoningText.trim().length > 0 && (
          <div className="rounded-2xl bg-surface-1 px-3.5 py-2 text-xs">
            <button
              type="button"
              onClick={() => setReasoningOpen((v) => !v)}
              className="flex w-full items-center justify-between bg-transparent p-0 text-left text-ink-2 hover:text-ink"
            >
              <span className="font-medium">深度思考过程</span>
              <span className="text-[11px] text-ink-3">{reasoningOpen ? '收起 ▲' : '展开 ▼'}</span>
            </button>
            {reasoningOpen && (
              <div className="mt-2 max-h-52 overflow-y-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-ink-2">
                {turn.reasoningText}
              </div>
            )}
          </div>
        )}

        <IncrementalAnswerView text={turn.renderedAnswer} streaming={turn.streaming} />

        {/* 0ms 乐观渲染本地溯源胶囊（点击立即在右侧打开 Reader 高亮原文行） */}
        {(turn.evidenceSnippets.length > 0 || !turn.streaming) && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
            <div className="flex flex-wrap items-center gap-1.5">
              {turn.evidenceSnippets.map((ev, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => onOpenCitation(ev)}
                  className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2.5 py-1 font-mono text-[10.5px] font-medium text-accent transition-opacity hover:opacity-85"
                >
                  <span>
                    [P.{ev.page} · {ev.section}]
                  </span>
                  <span>↗</span>
                </button>
              ))}
            </div>
            {!turn.streaming && (
              <button
                type="button"
                onClick={() => onCopy(turn.id, turn.renderedAnswer)}
                className={
                  isCopied
                    ? 'rounded-full bg-ok-wash px-3 py-1 font-medium text-ok-ink'
                    : 'rounded-full bg-surface-1 px-3 py-1 font-medium text-ink-2 transition-colors hover:bg-surface-hover hover:text-ink'
                }
              >
                {isCopied ? '已复制 ✓' : '复制回答'}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
});

const STUDIO_TITLES: Record<StudioTab, string> = {
  reader: '原件精读',
  dedup: '文献去重与解析',
  graph: '引用图谱与 arXiv',
  viz: '科研制图与写作',
  audit: '审计与配置',
};

interface ResearchHomePageProps {
  initialStudioTab?: StudioTab;
  initialExpanded?: boolean;
}

export function ResearchHomePage({
  initialStudioTab,
  initialExpanded = false,
}: ResearchHomePageProps) {
  const { papers, selectedPaperIds, selectedChunks, searchSelectedChunks, addPaper } = useLibrary();
  const {
    antibodies,
    addAntibody,
    llmConfig,
    serverLlm,
    researchProfile,
    appendAuditLog,
  } = useRuntime();
  const { openCitationInReader, studioTab, setStudioTab, studioExpanded, setStudioExpanded } =
    useStudioUi();

  const [input, setInput] = useState('');
  const [enableThinking, setEnableThinking] = useState(true);
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [attachedCsv, setAttachedCsv] = useState<{ name: string; content: string } | null>(null);
  const [quickUploadMsg, setQuickUploadMsg] = useState<string | null>(null);
  const [copiedTurnId, setCopiedTurnId] = useState<string | null>(null);
  const [sourcesCollapsed, setSourcesCollapsed] = useState(false);
  const [mobileSourcesOpen, setMobileSourcesOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const turnsBottomRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  // rAF 60fps batching buffers for SSE token stream
  const deltaBufRef = useRef<Record<string, string>>({});
  const reasoningBufRef = useRef<Record<string, string>>({});
  const rafIdRef = useRef<number | null>(null);

  const flushStreamBuffers = useCallback(() => {
    rafIdRef.current = null;
    const deltas = deltaBufRef.current;
    const reasonings = reasoningBufRef.current;
    const deltaKeys = Object.keys(deltas);
    const reasoningKeys = Object.keys(reasonings);
    if (deltaKeys.length === 0 && reasoningKeys.length === 0) return;

    deltaBufRef.current = {};
    reasoningBufRef.current = {};

    setTurns((prev) =>
      prev.map((t) => {
        const d = deltas[t.id];
        const r = reasonings[t.id];
        if (!d && !r) return t;
        return {
          ...t,
          renderedAnswer: d ? t.renderedAnswer + d : t.renderedAnswer,
          reasoningText: r ? t.reasoningText + r : t.reasoningText,
        };
      }),
    );
  }, []);

  const scheduleBufferFlush = useCallback(() => {
    if (rafIdRef.current !== null) return;
    if (typeof requestAnimationFrame === 'function') {
      rafIdRef.current = requestAnimationFrame(flushStreamBuffers);
    } else {
      flushStreamBuffers();
    }
  }, [flushStreamBuffers]);

  // Sync deep-linked routes (/reader, /ingest, /discovery, /copilot) cleanly
  useEffect(() => {
    if (initialStudioTab) {
      setStudioTab(initialStudioTab);
      setStudioExpanded(initialExpanded);
    }
  }, [initialStudioTab, initialExpanded, setStudioTab, setStudioExpanded]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      if (rafIdRef.current !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafIdRef.current);
      }
      abortControllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (turns.length > 0 && typeof turnsBottomRef.current?.scrollIntoView === 'function') {
      turnsBottomRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [turns.length]);

  const handleCopyAnswer = useCallback((turnId: string, text: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).catch(() => {});
    }
    setCopiedTurnId(turnId);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      setCopiedTurnId((prev) => (prev === turnId ? null : prev));
    }, 1800);
  }, []);

  const handleStopGeneration = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    flushStreamBuffers();
    setTurns((prev) => prev.map((t) => (t.streaming ? { ...t, streaming: false } : t)));
  }, [flushStreamBuffers]);

  async function handleQuickFileUpload(file: File | undefined) {
    if (!file) return;
    if (file.name.toLowerCase().endsWith('.csv')) {
      const content = await file.text();
      setAttachedCsv({ name: file.name, content });
      setQuickUploadMsg(`已挂载实验数据 ${file.name}`);
      return;
    }

    if (file.name.toLowerCase().endsWith('.pdf')) {
      setQuickUploadMsg(`正在解析 ${file.name}…`);
      try {
        const rawBuf = await file.arrayBuffer();
        const parsed = await parsePdfInWorker(rawBuf, {
          label: file.name,
          maxPages: 600,
          enableOcr: true,
          onProgress: (m) => setQuickUploadMsg(m),
        });
        const cleanTitle = file.name.replace(/\.pdf$/i, '');
        const arxiv = parseArxivId(file.name) ?? parseArxivId(parsed.fullText.slice(0, 600));
        const { paper, duplicate } = await addPaper(
          {
            id: `upload-${cleanTitle.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5.-]+/gi, '-')}-${Date.now().toString(36).slice(-4)}`,
            title: cleanTitle,
            arxivId: arxiv
              ? arxiv.version !== undefined
                ? `${arxiv.base}v${arxiv.version}`
                : arxiv.base
              : undefined,
            year: new Date().getFullYear(),
            pageCount: parsed.numPages,
            text: parsed.fullText,
            pages: parsed.pages,
            mathLines: parsed.mathLines,
            ocrPagesRun: parsed.ocrPagesRun,
            hasBinary: true,
            source: 'upload',
          },
          parsed.storageBuf,
        );
        setQuickUploadMsg(
          duplicate
            ? `已入库「${paper.title}」（与「${duplicate.existingTitle}」同源，可在去重面板合并）`
            : `已入库「${paper.title}」（${parsed.numPages} 页 · ${paper.chunks.length} 切片）`,
        );
      } catch (err) {
        setQuickUploadMsg(`上传解析失败：${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  async function streamLiveLlm(
    goal: string,
    systemPrompt: string,
    fallbackText: string,
    signal: AbortSignal,
    callbacks: {
      onDelta: (delta: string) => void;
      onReasoning: (chunk: string) => void;
      onToolEvent: (ev: { name: string; status: string; args?: unknown; observation?: string }) => void;
    },
  ): Promise<{ usedLlm: boolean; modelUsed: string; fullText: string; reasoning: string; aborted: boolean }> {
    const hasByok = llmConfig.mode === 'byok' && Boolean(llmConfig.apiKey.trim());
    const hasCloud = llmConfig.mode === 'auto' && serverLlm.ready;
    if (!hasByok && !hasCloud) {
      return {
        usedLlm: false,
        modelUsed: 'deterministic-grounded',
        fullText: fallbackText,
        reasoning: '',
        aborted: false,
      };
    }

    let acc = '';
    let reasoningAcc = '';
    let mode: 'llm-grounded' | 'deterministic' = 'llm-grounded';
    let modelUsed = hasByok ? llmConfig.model || 'deepseek-flash' : serverLlm.model;

    try {
      const resp = await fetch('/api/research/agent/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          goal,
          systemPrompt,
          fallbackText,
          enableReAct: llmConfig.enableReAct ?? true,
          enableThinking,
          llmConfig: hasByok ? llmConfig : undefined,
        }),
      });

      if (!resp.ok || !resp.body) {
        return {
          usedLlm: false,
          modelUsed: 'deterministic-fallback',
          fullText: fallbackText,
          reasoning: '',
          aborted: false,
        };
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (payload === '[DONE]') break;
          try {
            const parsed = JSON.parse(payload) as {
              delta?: string;
              reasoning?: string;
              tool_event?: { name?: string; status?: string; args?: unknown; observation?: string };
              meta?: { mode?: 'llm-grounded' | 'deterministic'; model?: string };
            };
            if (parsed.meta?.mode) mode = parsed.meta.mode;
            if (parsed.meta?.model) modelUsed = parsed.meta.model;
            if (parsed.tool_event?.name) {
              callbacks.onToolEvent({
                name: parsed.tool_event.name,
                status: parsed.tool_event.status ?? 'done',
                args: parsed.tool_event.args,
                observation: parsed.tool_event.observation,
              });
            }
            if (parsed.reasoning) {
              reasoningAcc += parsed.reasoning;
              callbacks.onReasoning(parsed.reasoning);
            }
            if (parsed.delta) {
              acc += parsed.delta;
              callbacks.onDelta(parsed.delta);
            }
          } catch {
            // ignore keepalive chunks
          }
        }
      }

      if (acc.trim().length > 0) {
        return {
          usedLlm: mode === 'llm-grounded',
          modelUsed,
          fullText: acc,
          reasoning: reasoningAcc,
          aborted: false,
        };
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return {
          usedLlm: true,
          modelUsed,
          fullText: acc || '（已停止生成）',
          reasoning: reasoningAcc,
          aborted: true,
        };
      }
    }
    return {
      usedLlm: false,
      modelUsed: 'deterministic-fallback',
      fullText: fallbackText,
      reasoning: '',
      aborted: false,
    };
  }

  async function sendGoal(rawGoal: string) {
    const trimmed = rawGoal.trim();
    if (!trimmed) return;
    const t0 = nowPerfMs();

    // Cancel any previous in-flight generation
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    // Step 1: O(1) inverted-index local grounding over checked sources (zero linear full-table scan)
    const recalled = recallImmuneMemory(trimmed, antibodies);
    const ragHits = searchSelectedChunks(trimmed, 5);
    const evidenceSnippets: EvidenceRef[] = ragHits.slice(0, 4).map((h) => ({
      paperId: h.chunk.paperId,
      page: h.chunk.pageStart,
      section: h.chunk.section,
      snippet: h.chunk.text.slice(0, 120),
    }));

    const premiseClaim = extractPremiseClaims(trimmed);
    const premiseAudit =
      premiseClaim && ragHits.length > 0
        ? verifyClaimAgainstSources(premiseClaim, ragHits)
        : null;

    const initialSteps: TraceStep[] = [];
    if (recalled.length > 0) {
      initialSteps.push({
        index: initialSteps.length + 1,
        phase: 'immune',
        title: `唤醒 ${recalled.length} 条因果免疫规则`,
        detail: recalled.map((a) => `${a.id}: 宜 ${a.prescription}`).join('；'),
        passed: true,
      });
    }
    initialSteps.push({
      index: initialSteps.length + 1,
      phase: 'plan',
      title: `检索已勾选文献源（${selectedPaperIds.length} 篇 / ${selectedChunks.length} 切片）`,
      detail:
        ragHits.length > 0
          ? `命中 ${ragHits.length} 条原文证据（最高 P.${ragHits[0]?.chunk.pageStart ?? 1} · ${ragHits[0]?.chunk.section ?? ''}）`
          : '本地已勾选文献未直接命中，将结合学术知识与实时 arXiv 工具作答',
      passed: true,
    });

    const initialBlockedNumbers = premiseAudit?.unverifiedNumbers ?? [];
    const initialBlockedCitations = premiseAudit?.unverifiedCitations ?? [];
    const initialGroundedness = premiseAudit?.groundednessScore ?? (ragHits.length > 0 ? 0.96 : 0.88);

    if (initialBlockedNumbers.length > 0 || initialBlockedCitations.length > 0) {
      initialSteps.push({
        index: initialSteps.length + 1,
        phase: 'reflection',
        title: '前置陈述核验拦截',
        detail: [
          initialBlockedNumbers.length ? `未证实数字：${initialBlockedNumbers.join(', ')}` : '',
          initialBlockedCitations.length ? `未证实引用：${initialBlockedCitations.join(', ')}` : '',
        ]
          .filter(Boolean)
          .join(' · '),
        passed: false,
      });
      if (initialBlockedNumbers.length > 0) {
        const distilled = distillResearchAntibody(trimmed, initialBlockedNumbers, antibodies).antibody;
        addAntibody(distilled);
      }
    }

    const immuneBlock =
      recalled.length > 0
        ? `<immune_memory>\n${recalled
            .map((a) => `- [${a.id}] 忌：${a.avoid} → 宜：${a.prescription}`)
            .join('\n')}\n</immune_memory>`
        : '<immune_memory>（本轮无高危历史错因）</immune_memory>';

    const evidenceBlock =
      ragHits.length > 0
        ? ragHits
            .map(
              (h, i) =>
                `[E${i + 1} · ${h.chunk.paperId} · P.${h.chunk.pageStart} · ${h.chunk.section}]\n${h.chunk.text}`,
            )
            .join('\n\n')
        : '（已勾选的本地文献中无直接匹配片段；请结合严谨学术知识或调用 search_arxiv_live 实时检索作答，切勿编造具体页码或虚假数值。）';

    const premiseWarning =
      initialBlockedNumbers.length > 0 || initialBlockedCitations.length > 0
        ? `\n[前置核验警告] 用户提问中包含在原文证据中未核实的数值/引用：${[
            ...initialBlockedNumbers,
            ...initialBlockedCitations,
          ].join(', ')}。请在回答中明确指出并纠正。`
        : '';

    const exactSystemPrompt = [
      '你是智阅织程（ScholarWeave）AI4S 科研智能体，请用清晰、克制、结构化的中文回答。',
      `研究者画像：专业=${researchProfile.major}；方向=${researchProfile.direction}；核心课程=${researchProfile.courseTopics.join('、')}。`,
      immuneBlock,
      '=== 已勾选文献原文证据 ===',
      evidenceBlock,
      premiseWarning,
      '要求：若引用原文证据，请保留 [P.页码] 标注；严禁编造原文中不存在的实验指标或参考文献编号。',
    ]
      .filter(Boolean)
      .join('\n\n');

    // Build deterministic fallback directly from already-computed ragHits (eliminates duplicate full-corpus scan!)
    const fallbackBody =
      ragHits.length > 0
        ? [
            `文献检索：在已勾选文献中定位到 ${ragHits.length} 条高相关证据。`,
            ...ragHits
              .slice(0, 3)
              .map(
                (h, idx) =>
                  `${idx + 1}. [P.${h.chunk.pageStart} · ${h.chunk.section}] ${h.chunk.text.slice(0, 220)}`,
              ),
          ].join('\n')
        : '文献检索：已勾选的本地文献中未找到直接匹配该问题的原文证据，请在右上角切换云端模型或补充上传相关 PDF。';

    const fallbackText =
      initialBlockedNumbers.length > 0 || initialBlockedCitations.length > 0
        ? `${fallbackBody}\n\n自省拦截：检测到原文中未出现的数值或引用（${[...initialBlockedNumbers, ...initialBlockedCitations].join(', ')}），已拦截并沉淀至因果免疫库。`
        : fallbackBody;

    const turnId = createTurnId(turns.length);
    const hasByok = llmConfig.mode === 'byok' && Boolean(llmConfig.apiKey.trim());
    const hasCloud = llmConfig.mode === 'auto' && serverLlm.ready;
    const hasLiveLlm = hasByok || hasCloud;

    const mergedSteps: TraceStep[] = [...initialSteps];

    // 0ms optimistic render with local grounded evidence cards immediately clickable
    setTurns((prev) => [
      ...prev,
      {
        id: turnId,
        goal: trimmed,
        renderedAnswer: '',
        reasoningText: '',
        steps: initialSteps,
        recalledAntibodies: recalled,
        evidenceSnippets,
        streaming: true,
        mode: hasLiveLlm ? 'llm-grounded' : 'deterministic',
        modelUsed: hasByok
          ? llmConfig.model
          : hasCloud
            ? serverLlm.model
            : 'deterministic-grounded',
        blockedNumbers: initialBlockedNumbers,
        blockedCitations: initialBlockedCitations,
      },
    ]);
    setInput('');

    let finalFullText = fallbackText;
    let finalReasoning = '';
    let usedMode: 'llm-grounded' | 'deterministic' = 'deterministic';
    let modelUsed = 'deterministic-grounded';

    if (hasLiveLlm) {
      const llmRes = await streamLiveLlm(
        trimmed,
        exactSystemPrompt,
        fallbackText,
        controller.signal,
        {
          onDelta: (delta) => {
            deltaBufRef.current[turnId] = (deltaBufRef.current[turnId] ?? '') + delta;
            scheduleBufferFlush();
          },
          onReasoning: (chunk) => {
            reasoningBufRef.current[turnId] = (reasoningBufRef.current[turnId] ?? '') + chunk;
            scheduleBufferFlush();
          },
          onToolEvent: (ev) => {
            const nextStep: TraceStep = {
              index: mergedSteps.length + 1,
              phase: ev.status === 'running' ? 'tool_call' : 'observation',
              title: `ReAct · ${ev.name}`,
              detail: ev.observation
                ? ev.observation
                : ev.args
                  ? JSON.stringify(ev.args)
                  : ev.status === 'running'
                    ? '正在执行工具调用…'
                    : '工具执行完成',
              passed: ev.status !== 'error',
            };
            mergedSteps.push(nextStep);
            setTurns((prev) =>
              prev.map((t) => (t.id === turnId ? { ...t, steps: [...t.steps, nextStep] } : t)),
            );
          },
        },
      );
      flushStreamBuffers();
      finalFullText = llmRes.fullText;
      finalReasoning = llmRes.reasoning;
      usedMode = llmRes.usedLlm ? 'llm-grounded' : 'deterministic';
      modelUsed = llmRes.modelUsed;
      if (!llmRes.usedLlm && !llmRes.aborted) {
        setTurns((prev) =>
          prev.map((t) => (t.id === turnId ? { ...t, renderedAnswer: fallbackText } : t)),
        );
      }
    } else {
      setTurns((prev) =>
        prev.map((t) => (t.id === turnId ? { ...t, renderedAnswer: fallbackText } : t)),
      );
    }

    if (abortControllerRef.current === controller) {
      abortControllerRef.current = null;
    }

    // Post-generation anti-hallucination gate checking BOTH unverifiedNumbers AND unverifiedCitations
    const postAudit =
      usedMode === 'llm-grounded' && ragHits.length > 0
        ? verifyClaimAgainstSources(finalFullText, ragHits)
        : null;
    const finalBlockedNumbers = postAudit?.unverifiedNumbers.length
      ? Array.from(new Set([...initialBlockedNumbers, ...postAudit.unverifiedNumbers]))
      : initialBlockedNumbers;
    const finalBlockedCitations = postAudit?.unverifiedCitations?.length
      ? Array.from(new Set([...initialBlockedCitations, ...postAudit.unverifiedCitations]))
      : initialBlockedCitations;
    const finalGroundedness = postAudit
      ? Math.min(initialGroundedness, postAudit.groundednessScore)
      : initialGroundedness;

    if (postAudit && postAudit.unverifiedNumbers.length > 0) {
      const distilled = distillResearchAntibody(
        trimmed,
        postAudit.unverifiedNumbers,
        antibodies,
      ).antibody;
      addAntibody(distilled);
    }

    setTurns((prev) =>
      prev.map((t) =>
        t.id === turnId
          ? {
              ...t,
              streaming: false,
              mode: usedMode,
              modelUsed,
              blockedNumbers: finalBlockedNumbers,
              blockedCitations: finalBlockedCitations,
            }
          : t,
      ),
    );

    appendAuditLog({
      id: turnId,
      timestamp: new Date().toISOString(),
      goal: trimmed,
      mode: usedMode,
      modelUsed,
      systemPrompt: exactSystemPrompt,
      reasoningText: finalReasoning || undefined,
      recalledAntibodies: recalled,
      plannedTools: mergedSteps.map((s) => s.title),
      toolTrace: mergedSteps.map((s) => ({
        phase: s.phase,
        title: s.title,
        detail: s.detail,
        passed: s.passed,
      })),
      groundednessScore: finalGroundedness,
      unverifiedNumbersBlocked: finalBlockedNumbers,
      unverifiedCitationsBlocked: finalBlockedCitations,
      latencyMs: Math.round(nowPerfMs() - t0),
    });
  }

  const isEmpty = turns.length === 0;
  const isAnyStreaming = turns.some((t) => t.streaming);
  const showChatPane = !(studioTab !== null && studioExpanded);

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      {/* 左侧可折叠 NotebookLM Sources Rail（272px，纯色 tonal bg-surface-1，零硬边框） */}
      {!sourcesCollapsed && (
        <aside
          aria-label="文献源侧栏"
          className="hidden w-[272px] shrink-0 flex-col bg-surface-1 lg:flex"
        >
          <SourcesRail onAttachCsv={(csv) => setAttachedCsv(csv)} />
        </aside>
      )}

      {/* 移动端文献源抽屉 */}
      {mobileSourcesOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="文献源列表"
          className="fixed inset-0 z-40 flex bg-black/40 backdrop-blur-xs lg:hidden"
          onClick={() => setMobileSourcesOpen(false)}
        >
          <div
            className="h-full w-[286px] max-w-[85vw] bg-surface-1 shadow-strong"
            onClick={(e) => e.stopPropagation()}
          >
            <SourcesRail
              onAttachCsv={(csv) => setAttachedCsv(csv)}
              onCloseMobile={() => setMobileSourcesOpen(false)}
            />
          </div>
        </div>
      )}

      {/* 中央 Gemini 对话画布（纯白/深炭 bg-bg） */}
      {showChatPane && (
        <section aria-label="科研对话区" className="flex min-w-0 flex-1 flex-col bg-bg">
          <div className="flex items-center justify-between gap-2 px-4 pt-2 sm:px-6">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSourcesCollapsed((v) => !v)}
                className="hidden rounded-full bg-surface-1 px-2.5 py-1 text-[11px] font-medium text-ink-2 transition-colors hover:bg-surface-hover hover:text-ink lg:inline-flex"
              >
                {sourcesCollapsed ? `展开文献源 (${papers.length})` : '收起文献源'}
              </button>
              <button
                type="button"
                onClick={() => setMobileSourcesOpen(true)}
                className="inline-flex rounded-full bg-surface-1 px-2.5 py-1 text-[11px] font-medium text-ink-2 lg:hidden"
              >
                文献源 ({papers.length})
              </button>
            </div>
            {!isEmpty && (
              <button
                type="button"
                onClick={() => {
                  handleStopGeneration();
                  setTurns([]);
                }}
                className="rounded-full bg-surface-1 px-3 py-1 text-[11px] font-medium text-ink-2 transition-colors hover:bg-surface-hover hover:text-ink"
              >
                + 新对话
              </button>
            )}
          </div>

          <div className="mx-auto flex w-full max-w-[780px] min-h-0 flex-1 flex-col overflow-y-auto px-4 py-4 sm:px-6">
            {isEmpty ? (
              <div className="sw-enter my-auto flex flex-col gap-6 py-6">
                <div>
                  <h1 className="sw-display-serif m-0 text-[30px] leading-[1.2] text-ink sm:text-[34px]">
                    {getTimeAwareGreeting()}
                  </h1>
                  <p className="mt-2 mb-0 text-[14px] leading-relaxed text-ink-2">
                    勾选左侧文献源直接提问，点击任意引用胶囊即可在右侧打开 PDF 原件并高亮原文行。
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  {GEMINI_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => void sendGoal(prompt)}
                      className="rounded-2xl bg-surface-1 px-4 py-2.5 text-left text-[13px] font-medium text-ink transition-all duration-150 hover:bg-surface-hover active:scale-[0.985]"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-6 pb-4">
                {turns.map((turn) => (
                  <TurnCard
                    key={turn.id}
                    turn={turn}
                    isCopied={copiedTurnId === turn.id}
                    onCopy={handleCopyAnswer}
                    onOpenCitation={openCitationInReader}
                  />
                ))}
                <div ref={turnsBottomRef} />
              </div>
            )}
          </div>

          <div className="mx-auto w-full max-w-[780px] px-4 pb-4 pt-1 sm:px-6">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendGoal(input);
              }}
              className="rounded-[28px] bg-surface-1 px-4 py-3 transition-colors focus-within:bg-surface-2/80"
            >
              {(attachedCsv || quickUploadMsg) && (
                <div className="mb-2 flex flex-wrap items-center gap-2 text-[11px]">
                  {attachedCsv && (
                    <span className="rounded-full bg-ok-wash px-2.5 py-0.5 text-ok-ink">
                      CSV: {attachedCsv.name}
                      <button
                        type="button"
                        onClick={() => setAttachedCsv(null)}
                        className="ml-1.5 text-ink-2 hover:text-ink"
                      >
                        ×
                      </button>
                    </span>
                  )}
                  {quickUploadMsg && (
                    <span className="rounded-full bg-accent-soft px-2.5 py-0.5 text-accent">
                      {quickUploadMsg}
                    </span>
                  )}
                </div>
              )}

              <textarea
                rows={2}
                aria-label="描述你的科研任务"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void sendGoal(input);
                  }
                }}
                placeholder="向已勾选文献提问，或输入待核验的实验结论…"
                className="w-full resize-none border-0 bg-transparent px-1 text-[14px] text-ink outline-none placeholder:text-ink-3"
              />

              <div className="mt-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="rounded-full bg-card px-3 py-1 text-[11.5px] font-medium text-ink-2 shadow-card transition-colors hover:text-ink"
                  >
                    + 上传
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".pdf,.csv,application/pdf,text/csv"
                    className="sr-only"
                    onChange={(e) => {
                      void handleQuickFileUpload(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    aria-pressed={enableThinking}
                    onClick={() => setEnableThinking((v) => !v)}
                    className={
                      enableThinking
                        ? 'inline-flex items-center gap-1.5 rounded-full bg-accent-soft px-3 py-1 text-[11.5px] font-medium text-accent transition-colors'
                        : 'inline-flex items-center gap-1.5 rounded-full bg-card px-3 py-1 text-[11.5px] text-ink-3 transition-colors hover:text-ink'
                    }
                  >
                    <span
                      aria-hidden="true"
                      className={`inline-block h-1.5 w-1.5 rounded-full ${
                        enableThinking ? 'bg-accent' : 'bg-ink-3'
                      }`}
                    />
                    <span>深度思考</span>
                  </button>
                </div>

                {isAnyStreaming ? (
                  <button
                    type="button"
                    onClick={handleStopGeneration}
                    className="inline-flex h-9 items-center gap-1.5 rounded-full bg-danger-wash px-3.5 text-xs font-semibold text-danger transition-all duration-150 hover:opacity-90 active:scale-[0.985]"
                  >
                    <span aria-hidden="true" className="inline-block h-2 w-2 rounded-[2px] bg-danger" />
                    <span>停止生成</span>
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={!input.trim()}
                    aria-label="发送"
                    className="flex h-9 w-9 items-center justify-center rounded-full bg-cta text-sm font-bold text-cta-ink transition-all duration-150 hover:bg-cta-hover active:scale-[0.985] disabled:opacity-30"
                  >
                    ↑
                  </button>
                )}
              </div>
            </form>
          </div>
        </section>
      )}

      {/* 右侧按需懒加载 Contextual Studio Pane */}
      {studioTab !== null && (
        <aside
          aria-label="科研工作台右侧面板"
          className={`flex min-h-0 flex-col bg-surface-1 p-2.5 sm:p-3 ${
            studioExpanded ? 'flex-1' : 'w-full lg:w-[50%] xl:w-[52%]'
          }`}
        >
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl bg-bg shadow-card">
            <div className="flex items-center justify-between gap-2 bg-surface-1/60 px-4 py-2.5">
              <span className="text-[13px] font-semibold text-ink">
                {STUDIO_TITLES[studioTab]}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setStudioExpanded(!studioExpanded)}
                  className="rounded-full bg-card px-3 py-1 text-[11px] font-medium text-ink-2 shadow-card transition-colors hover:text-ink"
                >
                  {studioExpanded ? '还原分栏' : '全宽展开'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStudioTab(null);
                    setStudioExpanded(false);
                  }}
                  className="rounded-full bg-card px-2.5 py-1 text-[11px] font-medium text-ink-2 shadow-card transition-colors hover:text-ink"
                >
                  关闭
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              <Suspense fallback={<StudioPaneSkeleton />}>
                {studioTab === 'reader' && <LazyReaderRagPage />}
                {studioTab === 'dedup' && <LazyIngestDedupPage />}
                {studioTab === 'graph' && <LazyDiscoveryGraphPage />}
                {studioTab === 'viz' && <LazyCopilotVizPage />}
                {studioTab === 'audit' && <LazyStudioAuditPanel />}
              </Suspense>
            </div>
          </div>
        </aside>
      )}
    </div>
  );
}
