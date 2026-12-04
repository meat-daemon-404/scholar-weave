import { Fragment, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { useNavigate } from '@tanstack/react-router';
import {
  detectMath,
  distillResearchAntibody,
  orderLines,
  parseArxivId,
  runResearchAgent,
  verifyClaimAgainstSources,
  type AgentRunResult,
  type PdfPage,
  type PdfTextLine,
} from '@scholarweave/research-engine';
import { WorkspaceStudioDrawer } from '../components/WorkspaceStudioDrawer';
import { useThemeMode } from '../components/theme';
import { useWorkspace } from '../lib/workspace-store';

function renderAnswerWithCitations(text: string): ReactNode[] {
  const parts = text.split(/(\[[^\]\n]{1,64}\])/g);
  return parts.map((part, idx) => {
    if (/^\[[^\]\n]{1,64}\]$/.test(part)) {
      return (
        <span
          key={idx}
          className="mx-0.5 inline-flex items-center rounded-md border border-gold/30 bg-gold-wash px-1.5 py-0.2 align-baseline font-mono text-[11px] font-medium text-gold-ink"
        >
          {part}
        </span>
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

function renderStructuredAnswer(text: string, streaming: boolean): ReactNode {
  const lines = text.split('\n');
  return (
    <div className="flex flex-col gap-1.5 text-sm leading-relaxed text-ink">
      {lines.map((line, idx) => {
        const isLast = idx === lines.length - 1;
        if (!line.trim()) {
          return <div key={idx} className="h-1" />;
        }
        const leadMatch = line.match(/^((?:\d+\.\s*|[-•]\s*)?[\u4e00-\u9fa5A-Za-z0-9_/·\s]{2,18}：)(.*)$/);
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
            {isLast && streaming && (
              <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse bg-teal align-middle" />
            )}
          </p>
        );
      })}
    </div>
  );
}

function getTimelineDotClass(phase: string, passed?: boolean): string {
  switch (phase) {
    case 'immune':
      return 'bg-gold';
    case 'plan':
      return 'bg-info';
    case 'tool_call':
    case 'observation':
      return 'bg-teal';
    case 'reflection':
      return passed === false ? 'bg-danger' : 'bg-teal';
    case 'answer':
      return 'bg-ink';
    default:
      return 'bg-ink-3';
  }
}

function handleSpotlightMove(e: MouseEvent<HTMLButtonElement>) {
  const rect = e.currentTarget.getBoundingClientRect();
  e.currentTarget.style.setProperty('--mx', `${Math.round(e.clientX - rect.left)}px`);
  e.currentTarget.style.setProperty('--my', `${Math.round(e.clientY - rect.top)}px`);
}

interface ChatTurn {
  id: string;
  goal: string;
  result: AgentRunResult;
  renderedAnswer: string;
  reasoningText: string;
  liveToolSteps: Array<{
    index: number;
    phase: string;
    title: string;
    detail: string;
    passed?: boolean;
  }>;
  visibleStepCount: number;
  streaming: boolean;
  mode: 'llm-grounded' | 'deterministic';
  modelUsed: string;
  postAuditBlocked: string[];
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
  const navigate = useNavigate();
  const { theme, toggleTheme } = useThemeMode();
  const {
    papers,
    allChunks,
    antibodies,
    auditLogs,
    addAntibody,
    addPaper,
    llmConfig,
    serverLlm,
    researchProfile,
    appendAuditLog,
  } = useWorkspace();

  const [input, setInput] = useState('');
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [openTraceIds, setOpenTraceIds] = useState<Record<string, boolean>>({});
  const [openReasoningIds, setOpenReasoningIds] = useState<Record<string, boolean>>({});
  const [attachedCsv, setAttachedCsv] = useState<{ name: string; content: string } | null>(null);
  const [quickUploadMsg, setQuickUploadMsg] = useState<string | null>(null);
  const [auditDrawerOpen, setAuditDrawerOpen] = useState(false);
  const [auditDrawerTab, setAuditDrawerTab] = useState<'llm' | 'immune' | 'audit'>('audit');
  const [copiedTurnId, setCopiedTurnId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const turnsBottomRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  function openStudioOn(targetTab: 'llm' | 'immune' | 'audit') {
    setAuditDrawerTab(targetTab);
    setAuditDrawerOpen(true);
  }

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (turns.length > 0 && typeof turnsBottomRef.current?.scrollIntoView === 'function') {
      turnsBottomRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [turns.length]);

  function handleCopyAnswer(turnId: string, text: string) {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).catch(() => {});
    }
    setCopiedTurnId(turnId);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      setCopiedTurnId((prev) => (prev === turnId ? null : prev));
    }, 1800);
  }

  async function handleQuickFileUpload(file: File | undefined) {
    if (!file) return;
    if (file.name.toLowerCase().endsWith('.csv')) {
      const content = await file.text();
      setAttachedCsv({ name: file.name, content });
      setQuickUploadMsg(`已挂载实验数据 ${file.name}，下一轮绘图将直接使用该 CSV`);
      return;
    }

    if (file.name.toLowerCase().endsWith('.pdf')) {
      setQuickUploadMsg(`正在快速解析 ${file.name}…`);
      try {
        const pdfjs = await import('pdfjs-dist');
        const workerMod = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
        pdfjs.GlobalWorkerOptions.workerSrc = workerMod.default;
        const rawBuf = await file.arrayBuffer();
        const storageBuf = rawBuf.slice(0);
        const doc = await pdfjs.getDocument({ data: new Uint8Array(rawBuf) }).promise;
        const maxPages = Math.min(doc.numPages, 200);
        const parsedPages: PdfPage[] = [];
        let mathLines = 0;

        for (let p = 1; p <= maxPages; p++) {
          const page = await doc.getPage(p);
          const content = await page.getTextContent();
          const lines: PdfTextLine[] = content.items
            .filter(
              (
                item,
              ): item is {
                str: string;
                transform: number[];
                width: number;
                height: number;
                dir: string;
                fontName: string;
                hasEOL: boolean;
              } => 'str' in item && 'transform' in item && typeof item.str === 'string' && item.str.trim().length > 0,
            )
            .map((item) => ({
              str: item.str,
              x: item.transform[4] ?? 0,
              y: item.transform[5] ?? 0,
              w: item.width ?? 0,
              h: item.height ?? 0,
            }));
          const ordered = orderLines(lines);
          for (const l of ordered) {
            if (detectMath(l.str)) mathLines += 1;
          }
          parsedPages.push({ num: p, text: ordered.map((l) => l.str).join('\n'), lines: ordered });
        }

        const fullText = parsedPages.map((p) => p.text).join('\f');
        const cleanTitle = file.name.replace(/\.pdf$/i, '');
        const arxiv = parseArxivId(file.name) ?? parseArxivId(fullText.slice(0, 500));
        const { paper, duplicate } = await addPaper(
          {
            id: `upload-${cleanTitle.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5.-]+/gi, '-')}-${Date.now().toString(36).slice(-4)}`,
            title: cleanTitle,
            arxivId: arxiv ? (arxiv.version !== undefined ? `${arxiv.base}v${arxiv.version}` : arxiv.base) : undefined,
            year: new Date().getFullYear(),
            pageCount: doc.numPages,
            text: fullText,
            pages: parsedPages,
            mathLines,
            ocrPagesRun: 0,
            hasBinary: true,
            source: 'upload',
          },
          storageBuf,
        );
        setQuickUploadMsg(
          duplicate
            ? `已入库「${paper.title}」（${doc.numPages} 页，检测到与「${duplicate.existingTitle}」同源，可在文献解析页合并）`
            : `已入库「${paper.title}」（${doc.numPages} 页 · ${paper.chunks.length} 切片），现在可直接提问该论文`,
        );
      } catch (err) {
        setQuickUploadMsg(`上传解析失败：${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  async function streamLiveLlmIfConfigured(
    goal: string,
    result: AgentRunResult,
    callbacks: {
      onDelta: (delta: string) => void;
      onReasoning: (chunk: string) => void;
      onToolEvent: (ev: { name: string; status: string; args?: unknown; observation?: string }) => void;
    },
  ): Promise<{ usedLlm: boolean; modelUsed: string; fullText: string }> {
    const hasByok = Boolean(llmConfig.apiKey.trim()) && llmConfig.mode !== 'deterministic';
    const hasCloud = !hasByok && serverLlm.ready && llmConfig.mode !== 'deterministic';
    if (!hasByok && !hasCloud) {
      return { usedLlm: false, modelUsed: 'deterministic-grounded', fullText: result.finalAnswer };
    }

    const openEndedHint =
      result.ragHits.length === 0
        ? `\n\n[Open Research Mode]\n研究者专业：${researchProfile.major}；研究方向：${researchProfile.direction}；核心课程：${researchProfile.courseTopics.join('、')}。\n若问题超出当前本地演示文献库范围，请结合你的前沿学术知识与实时 arXiv 检索工具（如有）直接给出严谨、结构化的中文学术解答，无需因本地演示库未命中而拒答。`
        : `\n\n[Researcher Profile]\n专业：${researchProfile.major}；方向：${researchProfile.direction}。`;

    try {
      const resp = await fetch('/api/research/agent/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          goal,
          systemPrompt: `${result.systemPrompt}${openEndedHint}`,
          fallbackText: result.finalAnswer,
          enableReAct: true,
          llmConfig: hasByok ? llmConfig : undefined,
        }),
      });

      if (!resp.ok || !resp.body) {
        return { usedLlm: false, modelUsed: 'deterministic-fallback', fullText: result.finalAnswer };
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let acc = '';
      let mode: 'llm-grounded' | 'deterministic' = 'llm-grounded';
      let modelUsed = hasByok ? llmConfig.model || 'deepseek-chat' : serverLlm.model;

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
        return { usedLlm: mode === 'llm-grounded', modelUsed, fullText: acc };
      }
    } catch {
      // Fallback cleanly to deterministic streaming
    }
    return { usedLlm: false, modelUsed: 'deterministic-fallback', fullText: result.finalAnswer };
  }

  async function sendGoal(rawGoal: string) {
    const trimmed = rawGoal.trim();
    if (!trimmed) return;
    const t0 = performance.now();

    const hallucinationProbe = trimmed.includes('99.7')
      ? 'Our model achieves 99.7 BLEU using 512 TPUs.'
      : undefined;

    const result = runResearchAgent(trimmed, {
      csv: attachedCsv?.content,
      claimToVerify: hallucinationProbe,
      major: researchProfile.major,
      antibodies,
      customChunks: allChunks,
      papers: papers.map((p) => ({ id: p.id, title: p.title, arxivId: p.arxivId, text: p.text })),
    });

    if (result.distilledAntibody) {
      addAntibody(result.distilledAntibody);
    }

    const turnId = `turn-${Date.now()}-${turns.length}`;
    const hasByokKey = Boolean(llmConfig.apiKey.trim()) && llmConfig.mode !== 'deterministic';
    const hasCloudKey = !hasByokKey && serverLlm.ready && llmConfig.mode !== 'deterministic';
    const hasLiveKey = hasByokKey || hasCloudKey;
    const initialModel = hasByokKey
      ? llmConfig.model
      : hasCloudKey
        ? serverLlm.model
        : 'deterministic-grounded';

    setTurns((prev) => [
      ...prev,
      {
        id: turnId,
        goal: trimmed,
        result,
        renderedAnswer: '',
        reasoningText: '',
        liveToolSteps: [],
        visibleStepCount: 1,
        streaming: true,
        mode: hasLiveKey ? 'llm-grounded' : 'deterministic',
        modelUsed: initialModel,
        postAuditBlocked: result.unverifiedNumbers,
      },
    ]);
    setInput('');

    // Progressive step trace animation
    for (let s = 2; s <= result.steps.length; s++) {
      await new Promise((r) => setTimeout(r, 70));
      setTurns((prev) =>
        prev.map((t) => (t.id === turnId ? { ...t, visibleStepCount: s } : t)),
      );
    }

    // Stream either live LLM synthesis or deterministic grounded output
    let finalFullText = result.finalAnswer;
    let usedMode: 'llm-grounded' | 'deterministic' = 'deterministic';
    let modelUsed = 'deterministic-grounded';

    if (hasLiveKey) {
      const llmRes = await streamLiveLlmIfConfigured(trimmed, result, {
        onDelta: (delta) => {
          setTurns((prev) =>
            prev.map((t) =>
              t.id === turnId ? { ...t, renderedAnswer: t.renderedAnswer + delta } : t,
            ),
          );
        },
        onReasoning: (chunk) => {
          setTurns((prev) =>
            prev.map((t) =>
              t.id === turnId ? { ...t, reasoningText: t.reasoningText + chunk } : t,
            ),
          );
        },
        onToolEvent: (ev) => {
          setTurns((prev) =>
            prev.map((t) => {
              if (t.id !== turnId) return t;
              const detail = ev.observation
                ? ev.observation
                : ev.args
                  ? JSON.stringify(ev.args)
                  : ev.status === 'running'
                    ? '正在调用云端工具…'
                    : '工具调用完成';
              return {
                ...t,
                liveToolSteps: [
                  ...t.liveToolSteps,
                  {
                    index: t.result.steps.length + t.liveToolSteps.length + 1,
                    phase: ev.status === 'running' ? 'tool_call' : 'observation',
                    title: `ReAct · ${ev.name}`,
                    detail,
                    passed: ev.status !== 'error',
                  },
                ],
              };
            }),
          );
        },
      });
      finalFullText = llmRes.fullText;
      usedMode = llmRes.usedLlm ? 'llm-grounded' : 'deterministic';
      modelUsed = llmRes.modelUsed;
      if (!llmRes.usedLlm) {
        const pieces = result.finalAnswer.match(/.{1,14}/gs) ?? [result.finalAnswer];
        for (const piece of pieces) {
          setTurns((prev) =>
            prev.map((t) =>
              t.id === turnId ? { ...t, renderedAnswer: t.renderedAnswer + piece } : t,
            ),
          );
          await new Promise((r) => setTimeout(r, 14));
        }
      }
    } else {
      const pieces = result.finalAnswer.match(/.{1,16}/gs) ?? [result.finalAnswer];
      for (const piece of pieces) {
        setTurns((prev) =>
          prev.map((t) =>
            t.id === turnId ? { ...t, renderedAnswer: t.renderedAnswer + piece } : t,
          ),
        );
        await new Promise((r) => setTimeout(r, 12));
      }
    }

    // Post-generation anti-hallucination gate on LLM output
    let postBlocked = result.unverifiedNumbers;
    let finalGroundedness = result.groundednessScore;
    if (usedMode === 'llm-grounded' && result.ragHits.length > 0) {
      const postAudit = verifyClaimAgainstSources(finalFullText, result.ragHits);
      if (postAudit.unverifiedNumbers.length > 0) {
        postBlocked = Array.from(new Set([...postBlocked, ...postAudit.unverifiedNumbers]));
        finalGroundedness = Math.min(finalGroundedness, postAudit.groundednessScore);
        const distilled = distillResearchAntibody(trimmed, postAudit.unverifiedNumbers, antibodies).antibody;
        addAntibody(distilled);
      }
    }

    setTurns((prev) =>
      prev.map((t) =>
        t.id === turnId
          ? {
              ...t,
              streaming: false,
              mode: usedMode,
              modelUsed,
              postAuditBlocked: postBlocked,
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
      systemPrompt: result.systemPrompt,
      recalledAntibodies: result.recalledAntibodies,
      plannedTools: result.plannedTools,
      toolTrace: result.steps.map((s) => ({
        phase: s.phase,
        title: s.title,
        detail: s.detail,
        passed: s.passed,
      })),
      groundednessScore: finalGroundedness,
      unverifiedNumbersBlocked: postBlocked,
      latencyMs: Math.round(performance.now() - t0),
    });
  }

  function toggleTrace(id: string) {
    setOpenTraceIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  function toggleReasoning(id: string) {
    setOpenReasoningIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  const isEmpty = turns.length === 0;
  const hasByokLlm = Boolean(llmConfig.apiKey.trim()) && llmConfig.mode !== 'deterministic';
  const hasCloudLlm = !hasByokLlm && serverLlm.ready && llmConfig.mode !== 'deterministic';
  const activeEngineLabel = hasByokLlm
    ? llmConfig.model
    : hasCloudLlm
      ? `${serverLlm.model} 云端就绪（免填 Key）`
      : '配置模型 / 审计台';

  return (
    <div className="flex flex-1 flex-col justify-between gap-6">
      {isEmpty ? (
        <div className="sw-enter my-auto flex flex-col gap-6 py-4">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="mb-2.5 inline-flex items-center gap-2 rounded-full border border-line bg-card px-3 py-1 text-[11px] font-medium text-ink-2 shadow-card">
                <span className="inline-block h-1.5 w-1.5 rounded-full bg-teal" />
                <span>
                  {hasCloudLlm
                    ? `● ${serverLlm.model} 云端就绪（免填 Key）· 因果免疫抗幻觉`
                    : 'ScholarWeave AI4S · 因果免疫抗幻觉内核就绪'}
                </span>
              </div>
              <h1 className="sw-display-serif m-0 text-[32px] leading-[1.15] text-ink sm:text-[36px]">
                晚上好，研究者
              </h1>
              <p className="mt-1.5 mb-0 text-[13.5px] leading-relaxed text-ink-2">
                模型负责听懂，内核负责算对；执行前唤醒免疫记忆，输出前逐句核验原文数字。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={theme === 'obsidian' ? '切换为晨光宣纸主题' : '切换为暗夜黑曜石主题'}
                className="flex items-center gap-1.5 rounded-full border border-line bg-card px-3 py-1.5 text-xs font-medium text-ink-2 shadow-card transition-all duration-150 hover:border-line-strong hover:bg-bg-soft hover:text-ink active:scale-[0.985]"
              >
                <span
                  aria-hidden="true"
                  className={`inline-block h-1.5 w-1.5 rounded-full ${
                    theme === 'obsidian' ? 'bg-teal' : 'bg-gold'
                  }`}
                />
                <span>{theme === 'obsidian' ? '暗夜' : '宣纸'}</span>
              </button>
              <button
                type="button"
                onClick={() => openStudioOn('llm')}
                className="flex items-center gap-2 rounded-full border border-line bg-card px-3.5 py-1.5 text-xs font-medium text-ink-2 shadow-card transition-all duration-150 hover:border-line-strong hover:bg-bg-soft hover:text-ink active:scale-[0.985]"
              >
                <span className="inline-block h-1.5 w-1.5 rounded-full bg-teal" />
                <span>{activeEngineLabel}</span>
                <kbd className="sw-kbd">⌘K</kbd>
              </button>
            </div>
          </div>

          {/* 4-Metric Clickable Telemetry KPI Strip */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <button
              type="button"
              onClick={() => void navigate({ to: '/ingest' })}
              className="group rounded-[12px] border border-line bg-card px-3.5 py-2.5 text-left shadow-card transition-all duration-150 hover:border-line-strong hover:bg-bg-soft active:scale-[0.985]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[11px] font-medium text-ink-3">
                  <svg className="h-3.5 w-3.5 text-teal" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                    <polyline points="14 2 14 8 20 8" />
                  </svg>
                  <span>工作区文献</span>
                </span>
                <span className="text-[11px] text-ink-3 opacity-60 transition-all duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-ink group-hover:opacity-100">
                  ↗
                </span>
              </div>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="text-[20px] font-semibold tracking-[-0.02em] text-ink tabular-nums">
                  {papers.length}
                </span>
                <span className="font-mono text-[10px] text-ink-3">DOCS</span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => void navigate({ to: '/reader' })}
              className="group rounded-[12px] border border-line bg-card px-3.5 py-2.5 text-left shadow-card transition-all duration-150 hover:border-line-strong hover:bg-bg-soft active:scale-[0.985]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[11px] font-medium text-ink-3">
                  <svg className="h-3.5 w-3.5 text-teal" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M2 4h7a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H2z" />
                    <path d="M22 4h-7a3 3 0 0 0-3 3v13a2 2 0 0 1 2-2h8z" />
                  </svg>
                  <span>语义切片</span>
                </span>
                <span className="text-[11px] text-ink-3 opacity-60 transition-all duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-ink group-hover:opacity-100">
                  ↗
                </span>
              </div>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="text-[20px] font-semibold tracking-[-0.02em] text-ink tabular-nums">
                  {allChunks.length}
                </span>
                <span className="font-mono text-[10px] text-ink-3">CHUNKS</span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => openStudioOn('immune')}
              className="group rounded-[12px] border border-line bg-card px-3.5 py-2.5 text-left shadow-card transition-all duration-150 hover:border-line-strong hover:bg-bg-soft active:scale-[0.985]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[11px] font-medium text-ink-3">
                  <svg className="h-3.5 w-3.5 text-gold" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                  </svg>
                  <span>因果免疫规则</span>
                </span>
                <span className="text-[11px] text-ink-3 opacity-60 transition-all duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-gold-ink group-hover:opacity-100">
                  ↗
                </span>
              </div>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="text-[20px] font-semibold tracking-[-0.02em] text-gold-ink tabular-nums">
                  {antibodies.length}
                </span>
                <span className="font-mono text-[10px] text-ink-3">RULES</span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => openStudioOn('audit')}
              className="group rounded-[12px] border border-line bg-card px-3.5 py-2.5 text-left shadow-card transition-all duration-150 hover:border-line-strong hover:bg-bg-soft active:scale-[0.985]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[11px] font-medium text-ink-3">
                  <svg className="h-3.5 w-3.5 text-info" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="4 17 10 11 4 5" />
                    <line x1="12" y1="19" x2="20" y2="19" />
                  </svg>
                  <span>Prompt 审计记录</span>
                </span>
                <span className="text-[11px] text-ink-3 opacity-60 transition-all duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-ink group-hover:opacity-100">
                  ↗
                </span>
              </div>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="text-[20px] font-semibold tracking-[-0.02em] text-ink tabular-nums">
                  {auditLogs.length}
                </span>
                <span className="font-mono text-[10px] text-ink-3">TRACES</span>
              </div>
            </button>
          </div>

          {/* Linear × Raycast × Claude × Resend 三格非对称 Bento 卡片 */}
          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-12">
            <button
              type="button"
              onMouseMove={handleSpotlightMove}
              onClick={() => void sendGoal(BENTO_TASKS.research)}
              className="sw-subtle-grid sw-spotlight-card group relative flex min-h-[268px] flex-col justify-between overflow-hidden rounded-[16px] border border-line bg-card p-5 text-left shadow-card transition-all duration-150 hover:border-line-strong hover:bg-bg-soft active:scale-[0.985] md:col-span-6"
            >
              <div>
                <div className="flex items-center justify-between">
                  <div className="flex items-baseline gap-2.5">
                    <span className="text-[16px] font-semibold tracking-[-0.015em] text-ink">端到端研究</span>
                    <span className="font-mono text-[10.5px] tracking-[0.08em] text-ink-3">RESEARCH</span>
                  </div>
                  <span className="rounded-full border border-teal/25 bg-teal-wash px-2 py-0.5 font-mono text-[10px] text-teal">
                    5 Tools
                  </span>
                </div>
                <p className="mt-2 mb-0 max-w-xs text-[12.5px] leading-relaxed text-ink-2">
                  一键串联跨版本去重、原文 BLEU 核验、实验对比矢量制图与 Swanson 后续研究方向
                </p>
              </div>
              <svg
                viewBox="0 0 180 140"
                className="ml-auto mt-2 h-36 w-44 text-teal/80 transition-transform duration-200 group-hover:scale-[1.04]"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
              >
                <path d="M98 20 L114 26 L96 76 L80 70 Z" />
                <path d="M104 16 L112 19" strokeWidth="2.8" strokeLinecap="round" />
                <path d="M74 74 C56 80 54 108 76 116" />
                <rect x="64" y="88" width="44" height="5" rx="2" />
                <path d="M52 122 H126 L132 130 H46 Z" />
                <circle cx="42" cy="52" r="14" strokeOpacity="0.4" />
                <circle cx="42" cy="52" r="5" strokeOpacity="0.4" />
                <path d="M138 38 v8 M134 42 h8 M142 96 v6 M139 99 h6" strokeOpacity="0.45" />
              </svg>
            </button>

            <div className="flex flex-col gap-3.5 md:col-span-6">
              <button
                type="button"
                onMouseMove={handleSpotlightMove}
                onClick={() => void sendGoal(BENTO_TASKS.guides)}
                className="sw-spotlight-card group relative flex min-h-[127px] items-center justify-between overflow-hidden rounded-[16px] border border-line bg-card p-5 text-left shadow-card transition-all duration-150 hover:border-line-strong hover:bg-bg-soft active:scale-[0.985]"
              >
                <div className="max-w-[260px]">
                  <div className="flex items-baseline gap-2.5">
                    <span className="text-[15.5px] font-semibold tracking-[-0.015em] text-ink">抗幻觉核验</span>
                    <span className="font-mono text-[10.5px] tracking-[0.08em] text-gold-ink">VERIFY</span>
                  </div>
                  <p className="mt-1.5 mb-0 text-[12.5px] leading-relaxed text-ink-2">
                    唤醒免疫记忆并拦截未在原文出现的虚假数字与越界陈述
                  </p>
                </div>
                <svg
                  viewBox="0 0 100 100"
                  className="h-20 w-20 shrink-0 text-gold/80 transition-transform duration-200 group-hover:rotate-12"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.4"
                >
                  <circle cx="50" cy="52" r="32" />
                  <circle cx="50" cy="52" r="24" strokeDasharray="3 3" strokeOpacity="0.5" />
                  <polygon points="50,28 57,52 50,76 43,52" fill="currentColor" fillOpacity="0.18" />
                  <circle cx="50" cy="14" r="4" />
                </svg>
              </button>

              <button
                type="button"
                onMouseMove={handleSpotlightMove}
                onClick={() => void sendGoal(BENTO_TASKS.handoff)}
                className="sw-spotlight-card group relative flex min-h-[127px] items-center justify-between overflow-hidden rounded-[16px] border border-line bg-card p-5 text-left shadow-card transition-all duration-150 hover:border-line-strong hover:bg-bg-soft active:scale-[0.985]"
              >
                <div className="max-w-[260px]">
                  <div className="flex items-baseline gap-2.5">
                    <span className="text-[15.5px] font-semibold tracking-[-0.015em] text-ink">多模态接力</span>
                    <span className="font-mono text-[10.5px] tracking-[0.08em] text-info">HANDOFF</span>
                  </div>
                  <p className="mt-1.5 mb-0 text-[12.5px] leading-relaxed text-ink-2">
                    扫描件 OCR 选页、参考文献双向索引与 arXiv 个性化推荐
                  </p>
                </div>
                <svg
                  viewBox="0 0 110 90"
                  className="h-20 w-24 shrink-0 text-info/75 transition-transform duration-200 group-hover:translate-x-0.5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.4"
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
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
            <span className="text-xs text-ink-3 tabular-nums">
              当前研究任务 · {turns.length} 轮 · {papers.length} 篇文献 · 免疫规则 {antibodies.length} 条
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => openStudioOn('audit')}
                className="rounded-full border border-line bg-card px-3 py-1 text-xs text-ink-2 transition-colors hover:border-line-strong hover:bg-bg-soft hover:text-ink"
              >
                Prompt 审计台
              </button>
              <button
                type="button"
                onClick={() => setTurns([])}
                className="rounded-full border border-line bg-card px-3 py-1 text-xs text-ink-2 transition-colors hover:border-line-strong hover:bg-bg-soft hover:text-ink"
              >
                + 新任务
              </button>
            </div>
          </div>

          {turns.map((turn) => {
            const isOpen = Boolean(openTraceIds[turn.id]);
            const isReasoningOpen = Boolean(openReasoningIds[turn.id]);
            const visibleSteps = [
              ...turn.result.steps.slice(0, turn.visibleStepCount),
              ...turn.liveToolSteps,
            ];
            const hasBlocked = turn.postAuditBlocked.length > 0;
            const isCopied = copiedTurnId === turn.id;
            return (
              <div key={turn.id} className="sw-enter flex flex-col gap-3">
                <div className="max-w-[82%] self-end rounded-2xl border border-line-field bg-bg-soft px-4 py-2.5 text-sm text-ink shadow-card">
                  {turn.goal}
                </div>

                <div className="flex flex-col gap-2.5">
                  <div className="rounded-xl border border-line bg-card px-3.5 py-2.5 shadow-card">
                    <button
                      type="button"
                      onClick={() => toggleTrace(turn.id)}
                      className="flex w-full items-center justify-between bg-transparent p-0 text-left text-xs text-ink-2"
                    >
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-ink tabular-nums">
                          {turn.streaming
                            ? `正在执行工具链 (${turn.visibleStepCount}/${turn.result.steps.length})…`
                            : `已调度 ${turn.result.plannedTools.length} 个工具`}
                        </span>
                        <span className="rounded-full border border-line bg-bg-soft px-2 py-0.5 font-mono text-[10px] text-ink-2">
                          {turn.modelUsed}
                        </span>
                        {turn.result.recalledAntibodies.length > 0 && (
                          <span className="rounded-full bg-gold-wash px-2 py-0.5 text-[11px] font-medium text-gold-ink tabular-nums">
                            免疫记忆 {turn.result.recalledAntibodies.length} 条
                          </span>
                        )}
                        <span
                          className={
                            !hasBlocked
                              ? 'rounded-full bg-teal-wash px-2 py-0.5 text-[11px] font-medium text-teal'
                              : 'rounded-full bg-danger-wash px-2 py-0.5 text-[11px] font-medium text-danger'
                          }
                        >
                          {!hasBlocked
                            ? '数值核验通过'
                            : `已拦截未证实数字 (${turn.postAuditBlocked.join(', ')})`}
                        </span>
                      </span>
                      <span className="text-ink-3">{isOpen ? '收起 ▲' : '展开 ▼'}</span>
                    </button>

                    {isOpen && (
                      <div className="mt-3 border-t border-line pt-3 text-xs text-ink-2">
                        <ol className="relative m-0 flex list-none flex-col gap-2.5 pl-4">
                          <span
                            aria-hidden="true"
                            className="absolute bottom-2 left-[5px] top-2 w-px bg-line"
                          />
                          {visibleSteps.map((step) => (
                            <li key={step.index} className="relative flex items-start gap-2 leading-relaxed">
                              <span
                                aria-hidden="true"
                                className={`absolute -left-4 top-[5px] h-2.5 w-2.5 rounded-full ring-2 ring-card ${getTimelineDotClass(
                                  step.phase,
                                  step.passed,
                                )}`}
                              />
                              <div className="min-w-0 flex-1">
                                <span className="mr-1.5 inline-flex items-center rounded border border-line bg-bg-soft px-1.5 py-0.2 font-mono text-[10px] text-ink-3">
                                  {step.phase}
                                </span>
                                <strong className="font-semibold text-ink">{step.title}：</strong>
                                <span>{step.detail}</span>
                              </div>
                            </li>
                          ))}
                        </ol>
                      </div>
                    )}
                  </div>

                  {turn.reasoningText.trim().length > 0 && (
                    <div className="rounded-xl border border-line bg-bg-soft/80 px-3.5 py-2 text-xs">
                      <button
                        type="button"
                        onClick={() => toggleReasoning(turn.id)}
                        className="flex w-full items-center justify-between bg-transparent p-0 text-left text-ink-2 hover:text-ink"
                      >
                        <span className="flex items-center gap-2 font-medium">
                          <span className="inline-block h-1.5 w-1.5 rounded-full bg-info" />
                          <span>深度思考过程 (DeepSeek Reasoning)</span>
                          <span className="font-mono text-[10px] text-ink-3 tabular-nums">
                            {turn.reasoningText.length} chars
                          </span>
                        </span>
                        <span className="text-[11px] text-ink-3">
                          {isReasoningOpen ? '收起 ▲' : '展开 ▼'}
                        </span>
                      </button>
                      {isReasoningOpen && (
                        <div className="mt-2 max-h-56 overflow-y-auto whitespace-pre-wrap border-t border-line pt-2 font-mono text-[11px] leading-relaxed text-ink-2">
                          {turn.reasoningText}
                        </div>
                      )}
                    </div>
                  )}

                  {renderStructuredAnswer(turn.renderedAnswer, turn.streaming)}

                  {!turn.streaming && (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {turn.result.evidenceSnippets.length > 0 && (
                          <>
                            <span className="text-ink-3">原文溯源：</span>
                            {turn.result.evidenceSnippets.slice(0, 3).map((ev, idx) => (
                              <span
                                key={idx}
                                className="rounded-md border border-line bg-bg-soft px-2 py-0.5 font-mono text-[10.5px] text-ink-2"
                              >
                                [{ev.paperId} · P.{ev.page} · {ev.section}]
                              </span>
                            ))}
                          </>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCopyAnswer(turn.id, turn.renderedAnswer)}
                        className={
                          isCopied
                            ? 'rounded-lg border border-teal/40 bg-teal-wash px-2.5 py-1 text-[11px] font-medium text-teal transition-colors'
                            : 'rounded-lg border border-line bg-card px-2.5 py-1 text-[11px] font-medium text-ink-2 transition-all duration-150 hover:border-line-strong hover:bg-bg-soft hover:text-ink active:scale-[0.985]'
                        }
                      >
                        {isCopied ? '已复制 ✓' : '复制回答'}
                      </button>
                    </div>
                  )}

                  {!turn.streaming && turn.result.svgArtifact && (
                    <div
                      className="overflow-hidden rounded-xl border border-line bg-white p-3"
                      dangerouslySetInnerHTML={{ __html: turn.result.svgArtifact }}
                    />
                  )}
                </div>
              </div>
            );
          })}
          <div ref={turnsBottomRef} />
        </div>
      )}

      {/* 底部停靠式 Linear × Raycast × Claude 精工输入框 */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendGoal(input);
        }}
        className="rounded-[16px] border border-line-field bg-card p-3.5 shadow-card transition-colors focus-within:border-line-strong"
      >
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2 text-[11px] text-ink-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="flex items-center gap-1.5 text-ink-2">
              <span className="inline-block h-1.5 w-1.5 rounded-full bg-teal" />
              {hasByokLlm
                ? `${llmConfig.model} (抗幻觉门禁已开启)`
                : hasCloudLlm
                  ? `${serverLlm.model} 云端就绪（免填 Key · ReAct）`
                  : '本地零幻觉科研内核'}
            </span>
            <span className="tabular-nums">文献库 {papers.length} 篇 · {allChunks.length} 切片</span>
            {attachedCsv && (
              <span className="rounded bg-teal-wash px-1.5 py-0.5 text-teal">
                CSV: {attachedCsv.name}
                <button
                  type="button"
                  onClick={() => setAttachedCsv(null)}
                  className="ml-1 text-ink-2 hover:text-ink"
                >
                  ×
                </button>
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="rounded-full border border-line bg-bg-soft px-2.5 py-0.5 text-[11px] text-ink-2 transition-colors hover:border-line-strong hover:text-ink"
          >
            + 上传 PDF / CSV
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
        </div>

        {quickUploadMsg && (
          <div className="mb-2 rounded-lg bg-teal-wash px-2.5 py-1.5 text-[11px] text-teal">
            {quickUploadMsg}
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
          placeholder="描述你的科研任务，例如：把 v1 和 v7 去重、核验 BLEU 指标并画图，或直接上传你的 PDF 提问…"
          className="w-full resize-none border-0 bg-transparent p-0 text-sm text-ink outline-none placeholder:text-ink-3"
        />
        <div className="mt-2 flex items-center justify-between">
          <span className="text-[11px] text-ink-3 tabular-nums">
            已挂载 {antibodies.length} 条免疫规则 · 抗幻觉核验就绪
          </span>
          <button
            type="submit"
            disabled={!input.trim()}
            aria-label="发送"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-cta text-sm font-bold text-cta-ink transition-all duration-150 hover:bg-cta-hover active:scale-[0.985] disabled:opacity-30"
          >
            ↑
          </button>
        </div>
      </form>

      <WorkspaceStudioDrawer
        open={auditDrawerOpen}
        initialTab={auditDrawerTab}
        onClose={() => setAuditDrawerOpen(false)}
      />
    </div>
  );
}
