import { catalogueAnswer } from '../../shared/arxiv-receipt';
import { IncompleteStream } from '../../shared/model-stream';
import {
  modelDeadline,
  agentFrames,
  issueFor,
  explainIssue,
  type ServiceIssue,
} from './model-service';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { requestedScope, scopedEvidence } from './evidence-scope';
import {
  namedPagePaper,
  isPaperComparison,
  objectiveAnchor,
  searchWithCoverage,
  sentenceAround,
  type EvidenceRetrieval,
} from './evidence-search';
import { focusTerms, focusLine, excerptWindow } from './excerpt-focus';
import { useLibrary, useRuntime } from './workspace-store';
import type { CsvAttachment } from './use-paper-imports';
import type { EvidenceRef } from '../components/AnswerView';
import {
  computeColumnStats,
  createEvidenceSelector,
  parseCsvDataset,
  distillResearchAntibody,
  extractPremiseClaims,
  recallImmuneMemory,
  extractSignificantNumbers,
  verificationSentences,
  verifyClaimAgainstSources,
  type ResearchAntibody,
  type RagSearchHit,
  type VerificationIssue,
} from '@scholarweave/research-engine';

import {
  focusedAnswer,
  asksForSections,
  completeTableHit,
  comparisonEvidence,
  checkForQuestion,
  directReadout,
  type PaperCheck,
  type DirectReadout,
} from './inspect-paper';

interface TraceStep {
  index: number;
  phase: string;
  title: string;
  detail: string;
  passed?: boolean;
  tool?: string;
  evidenceIds?: number[];
}

export const issueLabels = {
  number: '所引片段未匹配该数值',
  assignment: '数值出现过，需核对对象和单位',
  calculation: '差值需根据两处原文另行计算',
  locator: '图表、章节或数据集版本未匹配',
  page: '页码超出引用范围',
  citation: '引文编号与来源未匹配',
  comparison: '缺少逐篇对应的引文',
  coverage: '部分文献未命中，请补充来源或缩小范围',
  conditions: '需要分别核对实验条件',
  cause: '原文未直接支持原因解释',
} as const;
export type ReviewIssue = Omit<VerificationIssue, 'reason'> & { reason: keyof typeof issueLabels };
interface ReviewSource {
  source: EvidenceRef;
  hit: RagSearchHit;
  digest?: string;
}
function reviewKeywords(sentence: string, source: string) {
  // Only reuse terms literally present in the selected source. No isolated
  // sentence, unsupported number, or text from another paper is sent back.
  const keywords =
    sentence.match(
      /\b(?:F1|BLEU|AUC|EM|SQuAD|precision|recall|accuracy|latency|batch|training|DistilBERT|BERT|Transformer)\b|准确率|精确率|召回率|延迟|训练|参数|样本量|\b\d+(?:\.\d+)?%?/gi,
    ) ?? [];
  const allowed = new Set(source.toLowerCase().match(/[\w.]+%?|[\u3400-\u9fff]+/g));
  return [
    ...new Set(
      keywords.filter(
        (k) => allowed.has(k.toLowerCase()) || (/^[\u3400-\u9fff]/.test(k) && source.includes(k)),
      ),
    ),
  ]
    .slice(0, 6)
    .join('、');
}
interface ReviewPlan {
  targets?: string[][];
  question: string;
  items: ReviewIssue[];
  sources: ReviewSource[];
}

export interface ChatTurn {
  id: string;
  goal: string;
  renderedAnswer: string;
  reasoningText: string;
  steps: TraceStep[];
  recalledAntibodies: ResearchAntibody[];
  evidenceSnippets: EvidenceRef[];
  originalValues?: { id: number; values: string[] }[];
  lookupFailed?: boolean;
  goals?: EvidenceRetrieval['goals'];
  streaming: boolean;
  mode: 'llm-grounded' | 'deterministic';
  modelUsed: string;
  fallbackFrom?: string;
  serviceMessage?: string;
  restorable?: boolean;
  status?: string;
  isolated?: boolean;
  stopped?: boolean;
  canCopy?: boolean;
  excerpts?: { source: EvidenceRef; text: string }[];
  notice?: string;
  scopeLabel?: string;
  review?: ReviewPlan;
  comparison?: {
    total: number;
    count: number;
    passages: { source: EvidenceRef; title: string; text: string }[];
  };
  check?: PaperCheck;
  readout?: DirectReadout;
  blockedNumbers: string[];
  blockedCitations: string[];
}

function nowPerfMs(): number {
  return performance.now();
}

function createTurnId(count: number): string {
  return `turn-${Date.now()}-${count}`;
}

// A fragment number is a local locator, not an original PDF page.
function copySourceNote(source?: EvidenceRef): string {
  if (source?.original) return '';
  if (source?.origin === 'demo') return '（示例节选 · 非原件）';
  if (source?.origin === 'arxiv') return '（arXiv 摘要 · 非原件）';
  if (source?.origin === 'upload') return '（导入文本 · 非原件）';
  return '（非原件）';
}

export function useResearchChat() {
  const { papers, selectedPaperIds, selectedChunks, searchSelectedChunks } = useLibrary();
  const selectEvidence = useMemo(() => createEvidenceSelector(selectedChunks), [selectedChunks]);
  const {
    antibodies,
    addAntibody,
    llmConfig,
    serverLlm,
    delivery,
    setDelivery,
    researchProfile,
    appendAuditLog,
  } = useRuntime();

  const [input, setInput] = useState('');
  const [memoryEnabled, setMemoryEnabled] = useState(true);
  const [enableThinking, setEnableThinking] = useState(false);
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [attachedCsv, setAttachedCsv] = useState<CsvAttachment | null>(null);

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
    return () => {
      if (rafIdRef.current !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafIdRef.current);
      }
      abortControllerRef.current?.abort();
    };
  }, []);

  const handleStopGeneration = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    flushStreamBuffers();
    setTurns((prev) =>
      prev.map((t) =>
        t.streaming
          ? {
              ...t,
              streaming: false,
              stopped: true,
              reasoningText: '',
              canCopy: false,
              renderedAnswer: '已停止生成。',
              status: '已停止 · 未核验',
            }
          : t,
      ),
    );
  }, [flushStreamBuffers]);

  const hostedModel = llmConfig.mode === 'auto' ? serverLlm.model : undefined;
  // A response belongs to the channel that started it. Changing credentials,
  // model or mode must not mark the new channel available or put it on cooldown.
  useLayoutEffect(() => {
    if (abortControllerRef.current) handleStopGeneration();
  }, [
    handleStopGeneration,
    llmConfig.mode,
    llmConfig.apiKey,
    llmConfig.baseUrl,
    llmConfig.model,
    hostedModel,
  ]);

  async function streamLiveLlm(
    goal: string,
    systemPrompt: string,
    fallbackText: string,
    evidence: Array<{
      paperId: string;
      page: number;
      section: string;
      text: string;
      original: boolean;
    }>,
    signal: AbortSignal,
    restricted: boolean,
    lookupSelected: boolean,
    lookupPapers: string[] | undefined,
    callbacks: {
      onAttempt: () => void;
      onRoute: (model: string, from?: string) => void;
      onDelta: (delta: string) => void;
      onReplace: () => void;
      onReasoning: (chunk: string) => void;
      onToolEvent: (ev: {
        name: string;
        status: string;
        args?: unknown;
        observation?: string;
        ids?: number[];
      }) => void;
    },
  ): Promise<{
    issue?: ServiceIssue;
    usedLlm: boolean;
    modelUsed: string;
    fallbackFrom?: string;
    attributionBlocked?: boolean;
    fullText: string;
    reasoning: string;
    aborted: boolean;
  }> {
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

    const cooldown = delivery?.issue;
    if (cooldown?.until && cooldown.until > Date.now()) {
      return {
        issue: cooldown,
        usedLlm: false,
        modelUsed: 'deterministic-fallback',
        fullText: fallbackText,
        reasoning: '',
        aborted: false,
      };
    }
    let issue: ServiceIssue | undefined;
    let acc = '';
    let attributionBlocked = false;
    let reasoningAcc = '';
    let fallbackFrom: string | undefined;
    let mode: 'llm-grounded' | 'deterministic' = 'llm-grounded';
    let modelUsed = hasByok ? llmConfig.model || 'deepseek-flash' : serverLlm.model;

    // A stalled connection must not trap the local evidence behind a spinner.
    // Only real progress renews the idle timer; heartbeat comments do not.
    const network = modelDeadline(
      signal,
      enableThinking,
      hasCloud && serverLlm.model === 'Deepseek-v4-flash',
      evidence.length > 0,
    );
    try {
      callbacks.onAttempt();
      const resp = await fetch('/api/research/agent/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: network.signal,
        body: JSON.stringify({
          goal,
          systemPrompt,
          fallbackText,
          evidence,
          lookupSelected: lookupSelected && !restricted,
          lookupPapers: restricted ? undefined : lookupPapers,
          enableReAct: restricted ? false : (llmConfig.enableReAct ?? true),
          enableThinking,
          llmConfig: hasByok ? llmConfig : undefined,
        }),
      });

      if (!resp.ok || !resp.body) {
        const structured = resp.headers.get('content-type')?.includes('application/json');
        const detail: { error?: string; retryAfter?: number } = structured
          ? await resp.json().catch(() => ({}))
          : {};
        if (!structured) void resp.body?.cancel().catch(() => {});
        return {
          issue: issueFor(
            resp.status,
            detail?.error,
            resp.headers.get('retry-after') ?? detail?.retryAfter,
          ),
          usedLlm: false,
          modelUsed: 'deterministic-fallback',
          fullText: fallbackText,
          reasoning: '',
          aborted: false,
        };
      }

      // The gateway has connected. Give the body its own idle deadline,
      // without allowing heartbeats to keep the draft alive.
      network.connected();
      for await (const parsed of agentFrames(resp.body, network.signal)) {
        network.signal.throwIfAborted();
        if (parsed.error) {
          issue = issueFor(502, parsed.error, parsed.retryAfter);
          callbacks.onReplace();
          acc = '';
          reasoningAcc = '';
          break;
        }
        if (parsed.delta || parsed.reasoning || parsed.tool_event?.name || parsed.replace_draft) {
          network.progress(
            parsed.tool_event?.status === 'done' || parsed.tool_event?.status === 'error',
          );
        }
        if (parsed.replace_draft) {
          acc = '';
          reasoningAcc = '';
          attributionBlocked = false;
          callbacks.onReplace();
        }
        if (parsed.attributionBlocked) attributionBlocked = true;
        if (parsed.meta?.mode) mode = parsed.meta.mode;
        if (parsed.meta?.model) {
          modelUsed = parsed.meta.model;
          if (hasCloud)
            fallbackFrom =
              parsed.meta.fallbackFrom ??
              (!parsed.meta.providerReported && serverLlm.model !== modelUsed
                ? serverLlm.model
                : undefined);
        }
        if (parsed.meta?.model) callbacks.onRoute(modelUsed, fallbackFrom);
        if (parsed.tool_event?.name) {
          callbacks.onToolEvent({
            name: parsed.tool_event.name,
            status: parsed.tool_event.status ?? 'done',
            args: parsed.tool_event.args,
            observation: parsed.tool_event.observation,
            ids: parsed.tool_event.ids,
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
      }
      network.signal.throwIfAborted();
      if (!issue && acc.trim().length > 0) {
        return {
          usedLlm: mode === 'llm-grounded',
          modelUsed,
          fallbackFrom,
          attributionBlocked,
          fullText: acc,
          reasoning: reasoningAcc,
          aborted: false,
        };
      }
    } catch (err) {
      issue = network.signal.aborted
        ? issueFor(504)
        : err instanceof IncompleteStream
          ? issueFor(502, 'incomplete_stream')
          : issueFor(0);
      if (signal.aborted) {
        return {
          usedLlm: false,
          modelUsed,
          fullText: '',
          reasoning: '',
          aborted: true,
        };
      }
    } finally {
      network.dispose();
    }
    return {
      issue: issue ?? issueFor(502, 'incomplete_stream'),
      usedLlm: false,
      modelUsed: 'deterministic-fallback',
      fullText: fallbackText,
      reasoning: '',
      aborted: false,
    };
  }

  function inspect(check: PaperCheck) {
    if (abortControllerRef.current) return;
    setTurns((prev) => [
      ...prev.filter(
        (t) =>
          !(
            t.check?.explicit &&
            (t.check.id === check.id ||
              (!check.demo && t.check.demo && t.check.title === check.title))
          ),
      ),
      {
        id: createTurnId(prev.length),
        goal: '检查「' + check.title + '」内部的数值是否一致',
        check,
        renderedAnswer: '',
        reasoningText: '',
        steps: [],
        recalledAntibodies: [],
        evidenceSnippets: [],
        streaming: false,
        mode: 'deterministic',
        modelUsed: 'local',
        blockedNumbers: [],
        blockedCitations: [],
      },
    ]);
  }

  function recheck(turn: ChatTurn, issue: ReviewIssue, evidenceId: number) {
    const plan = turn.review;
    const pinned = plan?.sources.find((s) => s.source.evidenceId === evidenceId);
    if (!turn.isolated || !plan || !pinned || !plan.items.includes(issue)) return;
    const question = plan.question;
    const terms = plan.targets?.[plan.items.indexOf(issue)]?.[plan.sources.indexOf(pinned)];
    const prompt = [
      '只处理一个疑点。研究主题「' + question.slice(0, 200) + '」',
      issue.sentence ? '待核位置为原稿第 ' + issue.sentence + ' 句。' : '核对所选出处。',
      '仅摘录一条与疑点相关的原句，保留实验对象、数字与单位。找不到时只回答“本段依据不足 [E1]”。',
      terms ? '优先核对所选段落里的这些词或数值「' + terms + '」。' : '',
      '单独复核 · ' + issueLabels[issue.reason] + '。',
      '只根据本轮 [E1] 摘录能直接回答的原句并标注 [E1]。不要补全缺失的数值或跨篇推断。',
    ].join('\n');
    return sendGoal(prompt, 'starter', {
      question,
      pinned,
      label: '复核 E' + evidenceId + ' · ' + issueLabels[issue.reason],
    });
  }

  async function sendGoal(
    rawGoal: string,
    source: 'composer' | 'starter',
    followUp?: { question: string; pinned: ReviewSource; label: string },
  ) {
    const trimmed = rawGoal.trim();
    if (!trimmed || abortControllerRef.current) return;
    const t0 = nowPerfMs();

    const controller = new AbortController();
    abortControllerRef.current = controller;

    // Compute attachment statistics locally and restrict evidence to selected documents.
    const question = followUp?.question ?? trimmed;
    const scope = followUp ? undefined : requestedScope(question);
    // An offline request is stricter than an original-only request: no
    // inference service may receive the text, even if a model is configured.
    const offline =
      /(?:不(?:要|可|允许|得)?|禁止|请勿|无需)\s*(?:联网|上网|调用(?:云端|在线)?模型)|(?:仅|只|请)?离线(?:核对|检索|分析|回答|处理|模式|查找|查询)|\boffline only\b|\b(?:do not|don't) (?:go online|use (?:the )?internet)\b/i.test(
        question,
      );
    const originalsOnly =
      !!scope ||
      /(?:仅|只|限于)[^。！？\n]{0,18}(?:原文|原件|已选论文)|only (?:the )?(?:original|selected) papers/i.test(
        question,
      );
    const available = papers.filter((p) => selectedPaperIds.includes(p.id) && !p.archived);
    // Honor a fully specified arXiv revision. A bare "v1" can instead be
    // part of a model name; never infer a revision from that alone.
    const revisions = new Set(
      [...question.matchAll(/\b\d{4}\.\d{4,5}v\d+\b/gi)].map((m) => m[0].toLowerCase()),
    );
    const exactRevision =
      !followUp &&
      revisions.size > 0 &&
      !(
        revisions.size === 1 &&
        /跨版本|比较版本|不同版本|两版|其他版本|对比版本|compare versions|\bv\d+\b/i.test(question)
      );
    const named =
      scope?.pages.size && !exactRevision ? namedPagePaper(question, available) : undefined;
    const selected = named
      ? [named]
      : exactRevision
        ? available.filter((p) => p.arxivId && revisions.has(p.arxivId.toLowerCase()))
        : available;
    const selectedIds = originalsOnly
      ? selected.filter((p) => p.hasBinary).map((p) => p.id)
      : exactRevision || named
        ? selected.map((p) => p.id)
        : selectedPaperIds;
    const missingRevision =
      exactRevision &&
      [...revisions].some(
        (rev) =>
          !selected.some((p) => selectedIds.includes(p.id) && p.arxivId?.toLowerCase() === rev),
      );
    const pinned = followUp?.pinned;
    const restricted = !!pinned || originalsOnly;
    const comparison =
      !pinned &&
      !(
        asksForSections(question) &&
        (selectedIds.length === 1 || /示例|1706\.03762v7|Attention Is All You Need/i.test(question))
      ) &&
      isPaperComparison(question, selectedIds);
    const sourceScope = pinned
      ? '仅限上轮 E' +
        pinned.source.evidenceId +
        ' → 本轮 E1 · ' +
        pinned.source.label +
        (pinned.source.original
          ? ' · 第 ' + pinned.source.page + ' 页'
          : copySourceNote(pinned.source))
      : scope
        ? (named ? named.title.split(/[:：]/)[0] + ' · ' : '') + scope.label + ' · 仅限已选原件'
        : originalsOnly
          ? '仅限已选原件'
          : undefined;
    const scopeLabel = offline ? '离线检索 · ' + (sourceScope ?? '仅当前所选文献') : sourceScope;
    const csvQuery =
      !restricted &&
      attachedCsv &&
      /csv|均值|平均|方差|标准差|延迟|统计|制图|绘图|数据表|mean|average|latency/i.test(trimmed);
    let csvAnswer = '';
    if (csvQuery && attachedCsv) {
      try {
        const stats = computeColumnStats(parseCsvDataset(attachedCsv.content));
        csvAnswer = stats.length
          ? [
              '本地统计 · ' + attachedCsv.name,
              '',
              '| 字段 | 有效数 | 均值 | 最小 | 最大 | 总体标准差 |',
              '| --- | --- | --- | --- | --- | --- |',
              ...stats.map((s) =>
                [
                  '|',
                  s.column.replaceAll('|', '／'),
                  '|',
                  s.count,
                  '|',
                  s.mean,
                  '|',
                  s.min,
                  '|',
                  s.max,
                  '|',
                  s.std,
                  '|',
                ].join(' '),
              ),
              '',
              '在「写作与制图」中选择图形、指标方向和导出格式。',
            ].join('\n')
          : '表中没有可统计的数值列，请检查表头及数据格式。';
      } catch {
        csvAnswer = '无法读取这份 CSV，请检查分隔符、表头及数据格式。';
      }
    }
    const focus =
      !pinned && !missingRevision && !csvAnswer && !scope && !comparison && !offline
        ? comparisonEvidence(
            selected.filter((p) => selectedIds.includes(p.id)),
            question,
          )
        : undefined;
    const retrieval: EvidenceRetrieval =
      focus ??
      (missingRevision
        ? { hits: [], trace: '未找到全部指定版本，未用其他版本替代。' }
        : csvAnswer
          ? { hits: [], trace: '' }
          : pinned
            ? {
                // Replay the exact authorized text, even when a page contains many
                // other chunks. Never send a removed, deselected or replaced source.
                hits: selected.some(
                  (p) =>
                    p.id === pinned.source.paperId &&
                    p.sha256 === pinned.digest &&
                    p.hasBinary === pinned.source.original,
                )
                  ? [pinned.hit]
                  : [],
                trace: '限定单条原文复核，不读取其他片段、历史回答或外部资料。',
              }
            : scope
              ? scopedEvidence(scope, question, selected)
              : searchWithCoverage(question, selectedIds, (query, limit, id) =>
                  searchSelectedChunks(
                    query,
                    limit,
                    id ?? (exactRevision && selectedIds.length === 1 ? selectedIds[0] : undefined),
                  ).filter((hit) => selectedIds.includes(hit.chunk.paperId)),
                ));
    const { trace: coverage, goals } = retrieval;
    const sections =
      !scope &&
      !focus &&
      !pinned &&
      !comparison &&
      selected.length === 1 &&
      asksForSections(question) &&
      /表|\btable\b/i.test(question);
    const candidates = sections
      ? retrieval.hits.map((h) => completeTableHit(h, selected[0]!))
      : retrieval.hits;
    const work = goals?.rows ?? [];
    // An explicit request for external discovery is different from a local
    // measurement check. Never fall through to a general model answer for the latter.
    const noCandidates =
      (missingRevision ||
        (retrieval.targeted && !candidates.length) ||
        (work.length > 0 && work.every((w) => !w.refs.length))) &&
      (offline ||
        restricted ||
        !/联网|外部检索|搜索\s*arxiv|web search|search (?:online|arxiv)/i.test(question));
    const ragHits = candidates.slice(0, 5);
    const recalled =
      !offline && !restricted && memoryEnabled && ragHits.length
        ? recallImmuneMemory(
            trimmed,
            antibodies.filter(
              (a) =>
                a.source === 'seed' ||
                (a.scope && ragHits.some((h) => h.chunk.paperId === a.scope)),
            ),
          )
        : [];
    const evidenceChunks =
      restricted || focus
        ? ragHits.map((h) => h.chunk)
        : retrieval.targeted
          ? candidates.map((h) => h.chunk)
          : selectEvidence(ragHits, candidates, comparison);
    const evidence = evidenceChunks.map((c) => ({
      paperId: c.paperId,
      arxivId: papers.find((p) => p.id === c.paperId)?.arxivId,
      page: c.pageStart,
      section: c.section.slice(0, 120),
      text: c.text.slice(0, 1150),
      original: papers.some((p) => p.id === c.paperId && p.hasBinary),
    }));
    const shown = new Set(ragHits.map((_, i) => i + 1));
    const terms = focusTerms(question);
    const allSnippets: EvidenceRef[] = evidenceChunks.map((chunk, i) => {
      const paper = papers.find((p) => p.id === chunk.paperId);
      return {
        evidenceId: i + 1,
        paperId: chunk.paperId,
        page: chunk.pageStart,
        section: chunk.section,
        label: paper?.arxivId || paper?.title.slice(0, 28) || chunk.paperId,
        original: !!evidence[i]?.original,
        digest: paper?.sha256,
        origin: paper?.source,
        snippet:
          pinned?.source.snippet ??
          objectiveAnchor(question, chunk.text.slice(0, 1150)) ??
          focusLine(chunk.text, terms),
      };
    });

    const evidenceSnippets = allSnippets.slice(0, ragHits.length);
    const candidatesByGoal = evidenceSnippets.filter(
      (source) => !work.length || work.some((w) => w.refs.includes('E' + source.evidenceId)),
    );
    const passages = comparison
      ? candidatesByGoal.flatMap((source, i) =>
          candidatesByGoal.findIndex((s) => s.paperId === source.paperId) === i
            ? [
                {
                  source,
                  title: selected.find((p) => p.id === source.paperId)?.title || source.label,
                  text: sentenceAround(evidence[source.evidenceId - 1]!.text, source.snippet),
                },
              ]
            : [],
        )
      : [];
    const premiseClaim = !pinned && extractPremiseClaims(question);
    const premiseAudit =
      premiseClaim && ragHits.length > 0 ? verifyClaimAgainstSources(premiseClaim, ragHits) : null;

    const candidatePaper = selected.find(
      (p) =>
        p.id ===
        (ragHits[0]?.chunk.paperId ?? (selectedIds.length === 1 ? selectedIds[0] : undefined)),
    );
    // Never scan the full document for a page-limited question. Exclude
    // abstract-only scopes, where even the rest of the same page is private.
    const analysis =
      csvAnswer ||
      pinned ||
      focus?.directions ||
      missingRevision ||
      scope?.abstract ||
      comparison ||
      (scope && !ragHits.length)
        ? undefined
        : checkForQuestion(
            scope && candidatePaper
              ? {
                  ...candidatePaper,
                  pages: candidatePaper.pages?.filter((page) => scope.pages.has(page.num)),
                }
              : candidatePaper,
            question,
          );
    const totalConflicts = analysis?.groups.filter((g) => g.differs).length ?? 0;
    const relevant = focus?.group ? [focus.group] : analysis?.groups;
    const conflicts = relevant?.filter((g) => g.differs).length ?? 0;
    const uncertain = relevant?.some((g) => g.status === 'uncertain');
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
      title: restricted
        ? '限定检索 · ' + scopeLabel
        : `检索已勾选文献源（${selectedPaperIds.length} 篇 / ${selectedChunks.length} 切片）`,
      detail:
        ragHits.length > 0
          ? `命中 ${ragHits.length} 条原文证据（首条 ${evidence[0]?.original ? 'P.' : '片段 #'}${ragHits[0]?.chunk.pageStart ?? 1} · ${ragHits[0]?.chunk.section ?? ''}）`
          : '所选文献中没有直接匹配的片段。',
      passed: true,
    });

    if (coverage)
      initialSteps.push({
        index: initialSteps.length + 1,
        phase: 'observation',
        title: work.length
          ? '分项检索 · ' + work.map((w) => w.name).join(' / ')
          : '补充检索与文献覆盖',
        detail: coverage,
      });
    const gaps = work.filter((w) => !w.refs.length || w.missing);
    if (gaps.length)
      initialSteps.push({
        index: initialSteps.length + 1,
        phase: 'reflection',
        title: '待补证 · ' + gaps.map((w) => w.name).join(' / '),
        detail: noCandidates
          ? '本轮未命中可用于回答的目标片段，未请求模型。请指定页码或补充原文。'
          : comparison
            ? '缺失项不能由其他论文代替。请缩小范围后复查。'
            : '未命中不代表全文缺失。可指定页码再查。',
        passed: false,
      });
    if (analysis)
      initialSteps.push({
        index: initialSteps.length + 1,
        phase: 'observation',
        title: '论文内部矛盾检测',
        detail:
          analysis.title +
          ' · 比对 ' +
          analysis.scanned +
          ' 页文本，发现 ' +
          totalConflicts +
          ' 组待核对的数值分歧。',
      });
    const initialBlockedNumbers = premiseAudit?.unverifiedNumbers ?? [];
    const initialBlockedCitations = premiseAudit?.unverifiedCitations ?? [];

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
    }

    const immuneBlock =
      recalled.length > 0
        ? `<immune_memory>\n${recalled
            .map((a) => `- [${a.id}] 忌：${a.avoid} → 宜：${a.prescription}`)
            .join('\n')}\n</immune_memory>`
        : '<immune_memory>（本轮无高危历史错因）</immune_memory>';

    // Use stable request-local aliases only on the wire. Keep every local
    // citation, digest, archived selection and raw PDF string untouched.
    const aliases = new Map(
      selectedIds.map((id, i) => {
        let suffix = '';
        for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26))
          suffix = String.fromCharCode(65 + ((n - 1) % 26)) + suffix;
        return [id, id.startsWith('upload-') ? 'Paper-' + suffix : id];
      }),
    );
    const wireId = (id: string) => aliases.get(id) ?? id;
    const evidenceBlock =
      ragHits.length > 0
        ? ragHits
            .map(
              (h, i) =>
                `[E${i + 1} · ${wireId(h.chunk.paperId)} · ${evidence[i]?.original ? 'P.' : '示例或摘要片段 #'}${h.chunk.pageStart} · ${h.chunk.section}]\n${evidence[i]?.text}`,
            )
            .join('\n\n')
        : '（已勾选的本地文献中无直接匹配片段；请结合严谨学术知识或调用 search_arxiv_live 实时检索作答，切勿编造具体页码或虚假数值。）';

    const pending = [...initialBlockedNumbers, ...initialBlockedCitations];
    const check = [
      initialBlockedNumbers.length ? '数值、单位和归属' : '',
      initialBlockedCitations.length ? '引用来源和编号' : '',
    ]
      .filter(Boolean)
      .join('，以及');
    const premiseNotice = pending.length
      ? `本次证据未能核实该说法（${pending.join(', ')}）。请核对${check}。`
      : '';

    const directAttribution =
      retrieval.targeted === true &&
      evidence.length === 1 &&
      !comparison &&
      /归因|能否据此|原因|导致|caused by|attributed to/i.test(question) &&
      !/联网|外部|检索|搜索|工具|arxiv|web search|search online/i.test(question);
    const exactSystemPrompt = [
      /arxiv/i.test(question) && /检索|查询|search|查找/i.test(question)
        ? '按原题名检索 arXiv 时只用双引号包裹题名，不附加作者。以工具回执为准，不把相似题名当作命中，不引用无关编号。'
        : '',
      '你是智阅织程（ScholarWeave）AI4S 科研智能体，请用清晰、克制、结构化的中文回答。',
      `研究者画像：专业=${researchProfile.major}；方向=${researchProfile.direction}；核心课程=${researchProfile.courseTopics.join('、')}。`,
      immuneBlock,
      work.length
        ? '分项检索记录：' +
          coverage +
          ' 若有多个来源，逐篇核对每个目标，某篇没有候选时可用工具查该文，不能用另一篇的数字填空。逐项回答，每项一行，只写原句或读数和紧邻的证据号。未命中时只说明证据缺口，不重复汇总。不得跨文献替代。缺报线索和未达线索不能用作实测结果。只补查仍有缺口的目标，不重复搜索已有答案。'
        : '',
      conflicts
        ? '本地原文对照发现有分歧的数值。分别保留每一项来源和数值，任何一处都不能代替全文结论。'
        : '',
      focus?.directions
        ? '只判断这两个翻译方向是否属于同一个任务，引用所给节选。不要列举成绩、比较版本或断言某一任务内部没有分歧。'
        : '',
      focus?.demo
        ? '三条均为同一 v7 论文的人工转录节选，非 PDF 原件。按摘要、表 2、正文逐一列出英译法读数和证据号。表头 EN-FR 对应最后一列。摘要型号是推定，不能据此直接判错。'
        : '',
      focus?.group
        ? '同一份 PDF 的不同位置不是不同版本。每行只写位置、原始读数、单位与 [E编号]。位置写摘要、表号或正文，不附加章节编号。仅列读数，不判断谁写错。不得补入推定的型号或复述提问中的错误数字。'
        : '',
      '只回答问题要求的字段，不写额外背景、脚注或文献编号。纠正错误前提时直接写正确读数，不复述错误数字。参数按符号 = 数值 [E编号] 逐行输出。Cloud TPU 数量与 TPU chips 总数必须分别标明，不能互换。每句只写一项有直接原文支持的结论并紧接引用，勿输出模板或无关数字。不同翻译方向是不同任务。不要把工具结果或示例片段编号当成原页。',
      /β|epsilon|Adam|优化器/i.test(question)
        ? '参数出处直接在各行末尾用 [E编号] 标明。不附参考文献作者、出版年份、论文题名或额外段落。'
        : '',
      'Paper- 开头的文献代号只用于调用工具，不输出代号、文件名或 UUID。使用原文中的模型名和对应的 [E编号]。',
      work.some((w) => w.name === '编码器层数' || w.name === '注意力头数')
        ? '每个型号的每个字段各写一行，格式为「型号 编码器层数 = 数值 [E编号]」或「型号 注意力头数 = 数值 [E编号]」。配置中 L 表示层数，A 表示头数，H 是隐藏维度。区分编码器与解码器。仅引用本篇直接描述本模型的段落，缺项明示，不推算，不反问。'
        : '',
      work.some((w) => w.name === '训练设备')
        ? '按模型逐行列出设备数量和芯片总数，例如「模型名 使用 数量 台 Cloud TPUs（共 数量 个 TPU chips）[E编号]」。保留原单位，未提及的字段省略。若需原文，另起一行用原句：“…” [E编号] 引用。'
        : '',
      /延迟|时延|latency/i.test(question)
        ? '训练与推理是不同阶段。不同阶段分别列数值与出处，不要计算差值或补写未给出的数字。'
        : '',
      '=== 已勾选文献原文证据 ===',
      evidenceBlock,
      uncertain ? '原文缺少可比条件。仅分别引用原句，明确说明缺失的条件，不能断言结论矛盾。' : '',
      comparison
        ? '每篇论文分别写一句，每句引用该论文的 [E编号]。只回答所问主题，不抄写无关的编号、训练参数和成绩。若某篇缺少直接证据，明确说明缺口。'
        : '',
      restricted
        ? '回答范围仅限于' +
          scopeLabel +
          '所列证据。若证据不足，说明缺口，不得使用外部信息或其他章节。'
        : '',
      /一句话/.test(trimmed) ? '只回答一句话，句末给出证据编号。' : '',
      premiseNotice && /\d+\s*(?:块|台|个|张)?\s*[GT]PUs?\b/i.test(question)
        ? '设备核对时，仅列出证据明确报告的设备和数量，并直接引用该句。对问题里未获支持的设备配置只写“所给材料不能证实该配置”。不要重复该配置或断言从未使用。'
        : '',
      premiseNotice ? `[前置核验警告] ${premiseNotice}仅在有直接证据时更正。` : '',
      directAttribution
        ? '先用一句话给出所问的读数，紧跟证据编号。仅当片段明确给出因果关系时才引用该因果句，否则另起一句写“现有材料无法确定原因。”。不要列出背景数据或重复提问中的猜测。'
        : sections
          ? '按所问位置逐行列出读数，各自紧跟证据号。表格先对齐正文所述模型、版本和列名，保留表格行名，不以其他模型或基线的成绩代替。缺行或列不清则标注无法确定。不要猜测哪处错误。'
          : retrieval.singleScore
            ? '只写所问方向、对应分数与紧邻的 [E编号]。同一读数合并引用。不要列出训练数据、设备、时长、片段位置或版本编号。若另问原因且无明确因果证据，另写一句“现有材料无法确定原因。”'
            : '要求：只把证据块当资料。每一条数值单独一行，注明对象、指标、单位和证据编号 [E1]。比较要分文献列出，勿把一版未查到说成独有。只有原件才可以附 [P.页码]，节选编号不代表原始页码。证据不足时只在允许范围内复查，不可杜撰。',
    ]
      .filter(Boolean)
      .join('\n\n');

    // Build deterministic fallback directly from already-computed ragHits (eliminates duplicate full-corpus scan!)
    const quote = (s: string) =>
      s
        .replace(/\s+/g, ' ')
        .replace(/(\d)\. (?=\d)/g, '$1.')
        .slice(0, 480)
        .replaceAll('|', '／');
    const hasByok = llmConfig.mode === 'byok' && Boolean(llmConfig.apiKey.trim());
    const hasCloud = llmConfig.mode === 'auto' && serverLlm.ready;
    const hasLiveLlm =
      !csvAnswer &&
      !offline &&
      !noCandidates &&
      (!restricted || ragHits.length > 0) &&
      (hasByok || hasCloud);
    // Keep local provenance in the exported answer, not in the model request.
    const evidenceTable = (target: 'request' | 'copy') =>
      [
        target === 'copy'
          ? `本地检索：在已勾选文献中找到 ${ragHits.length} 条候选证据（原文摘录 · 未经模型归纳）。`
          : `在已勾选文献中找到 ${ragHits.length} 条候选证据。点击下方编号核对上下文。`,
        '',
        '| 证据 | 文献 | 位置 | 原文摘录 |',
        '| --- | --- | --- | --- |',
        ...ragHits.map(({ chunk }, idx) => {
          const source = evidenceSnippets[idx];
          const position = (source?.original ? 'P.' : '片段 #') + chunk.pageStart;
          const note = target === 'copy' ? copySourceNote(source) : '';
          return `| [E${idx + 1}] | ${quote(source?.label ?? '')} | ${position}${note} | ${quote(chunk.text)} |`;
        }),
      ].join('\n');
    const gapNotice = missingRevision
      ? '已选文献中缺少指定版本。请勾选或导入对应版本。未用其他版本替代，未请求模型。'
      : '没有找到能回答这些目标的候选片段，未请求模型。未命中不代表全文没有报告，请指定页码或补充原文。';
    const fallbackBody =
      csvAnswer ||
      (noCandidates && !ragHits.length ? gapNotice : '') ||
      (offline && !ragHits.length
        ? '离线检索未找到相关原文，未请求模型。请核对文献范围或指定页码。'
        : '') ||
      (ragHits.length > 0
        ? evidenceTable(hasLiveLlm ? 'request' : 'copy')
        : pinned
          ? '原证据已取消勾选、移除或发生变化。请重新选择来源后提问。本次没有请求模型。'
          : restricted
            ? '在所选原件的「' +
              (scope?.label ?? '相关原文') +
              '」内未找到可用文本。请核对页码、摘要标题或导入原件。本次没有扩大检索范围，也没有请求模型。'
            : '文献检索：已勾选的本地文献中未找到直接匹配该问题的原文证据，请在右上角切换云端模型或补充上传相关 PDF。');
    const withNotice = (body: string) =>
      [body, noCandidates && ragHits.length ? gapNotice : '', premiseNotice]
        .filter(Boolean)
        .join('\n\n');
    const fallbackText = withNotice(fallbackBody);

    const turnId = createTurnId(turns.length);
    if (csvAnswer)
      initialSteps.splice(0, initialSteps.length, {
        index: 1,
        phase: 'observation',
        title: '本地 CSV 统计',
        detail: '只处理当前附件。未发送原始表格或问题至模型。',
      });

    const readout =
      csvAnswer || analysis || comparison
        ? undefined
        : directReadout(question, ragHits, pending, initialBlockedNumbers);
    const mergedSteps: TraceStep[] = [...initialSteps];

    // 0ms optimistic render with local grounded evidence cards immediately clickable
    setTurns((prev) => [
      ...prev,
      {
        id: turnId,
        goal: followUp?.label ?? trimmed,
        restorable: !followUp,
        scopeLabel,
        goals: goals && {
          ...goals,
          rows: work.map((row) => ({
            ...row,
            missingTitles: row.missingIds
              ?.slice(0, 3)
              .map((id) => papers.find((p) => p.id === id)?.title ?? '未命名文献'),
          })),
        },
        comparison: comparison
          ? { total: selectedIds.length, count: passages.length, passages }
          : undefined,
        check: analysis,
        readout,
        renderedAnswer: '',
        reasoningText: '',
        steps: initialSteps,
        recalledAntibodies: recalled,
        evidenceSnippets,
        streaming: true,
        mode: hasLiveLlm ? 'llm-grounded' : 'deterministic',
        modelUsed: !hasLiveLlm
          ? 'deterministic-grounded'
          : hasByok
            ? llmConfig.model
            : hasCloud
              ? serverLlm.model
              : 'deterministic-grounded',
        blockedNumbers: initialBlockedNumbers,
        blockedCitations: initialBlockedCitations,
      },
    ]);
    // A starter runs independently of the user's unfinished question.
    if (source === 'composer') setInput((draft) => (draft === rawGoal ? '' : draft));

    let finalFullText = fallbackText;
    let attributionBlocked = false;
    let finalReasoning = '';
    let usedMode: 'llm-grounded' | 'deterministic' = 'deterministic';
    let fallbackFrom: string | undefined;
    let modelUsed = 'deterministic-grounded';

    let serviceMessage: string | undefined;
    let started: number | undefined, firstTextMs: number | undefined;
    if (hasLiveLlm) {
      const llmRes = await streamLiveLlm(
        trimmed,
        exactSystemPrompt,
        fallbackText,
        evidence.map((ev) => ({ ...ev, paperId: wireId(ev.paperId) })),
        controller.signal,
        restricted ||
          !!focus ||
          !!retrieval.singleScore ||
          // An attribution question with one complete, already supplied
          // passage has nothing else to search in the selected corpus.
          directAttribution ||
          (!!goals &&
            (!comparison ||
              (hasCloud &&
                serverLlm.model === 'Deepseek-v4-flash' &&
                !enableThinking &&
                work.length > 0 &&
                !gaps.length &&
                evidence.length === ragHits.length)) &&
            !/联网|搜索|检索|查找|工具|外部|arxiv|search|tool/i.test(question)),
        work.length > 0 &&
          !comparison &&
          evidence.length === ragHits.length &&
          /文献检索工具|检索(?:所选|已选|选中)文献|search_selected_papers/i.test(question) &&
          !/联网|外部|arxiv|读原页|读取|核对引用|校验|web search|online/i.test(question),
        comparison &&
          !work.length &&
          selectedIds.length >= 2 &&
          selectedIds.length <= 5 &&
          /文献检索工具|检索(?:所选|已选|选中)文献|search_selected_papers|compare_papers/i.test(
            question,
          )
          ? selectedIds.map(wireId)
          : undefined,
        {
          onRoute: (modelUsed, fallbackFrom) =>
            setTurns((prev) =>
              prev.map((t) => (t.id === turnId ? { ...t, modelUsed, fallbackFrom } : t)),
            ),
          onAttempt: () => {
            started = nowPerfMs();
          },
          onReplace: () => {
            delete deltaBufRef.current[turnId];
            delete reasoningBufRef.current[turnId];
            setTurns((prev) =>
              prev.map((t) =>
                t.id === turnId ? { ...t, renderedAnswer: '', reasoningText: '' } : t,
              ),
            );
          },
          onDelta: (delta) => {
            if (started !== undefined && firstTextMs === undefined && delta.trim())
              firstTextMs = Math.round(nowPerfMs() - started);
            deltaBufRef.current[turnId] = (deltaBufRef.current[turnId] ?? '') + delta;
            scheduleBufferFlush();
          },
          onReasoning: (chunk) => {
            reasoningBufRef.current[turnId] = (reasoningBufRef.current[turnId] ?? '') + chunk;
            scheduleBufferFlush();
          },
          onToolEvent: (ev) => {
            for (const id of ev.ids ?? []) if (allSnippets[id - 1]) shown.add(id);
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
            nextStep.tool = ev.name;
            nextStep.evidenceIds = Array.from(
              new Set((ev.ids ?? []).filter((id) => Number.isInteger(id) && !!allSnippets[id - 1])),
            );
            mergedSteps.push(nextStep);
            const available = allSnippets.filter((s) => shown.has(s.evidenceId));
            setTurns((prev) =>
              prev.map((t) =>
                t.id === turnId
                  ? { ...t, steps: [...t.steps, nextStep], evidenceSnippets: available }
                  : t,
              ),
            );
          },
        },
      );
      flushStreamBuffers();
      finalFullText = llmRes.fullText;
      finalReasoning = llmRes.reasoning;
      usedMode = llmRes.usedLlm ? 'llm-grounded' : 'deterministic';
      modelUsed = llmRes.modelUsed;
      fallbackFrom = llmRes.fallbackFrom;
      attributionBlocked = !!llmRes.attributionBlocked;
      if (!controller.signal.aborted && !llmRes.aborted) {
        if (llmRes.usedLlm) setDelivery({ state: 'complete', model: llmRes.modelUsed });
        else {
          const issue = llmRes.issue ?? issueFor(502);
          serviceMessage = explainIssue(issue);
          setDelivery({ state: 'failed', issue });
        }
      }
      if (!llmRes.usedLlm && !llmRes.aborted && !controller.signal.aborted) {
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

    const stopped = controller.signal.aborted;
    if (!stopped && hasLiveLlm && usedMode === 'deterministic')
      modelUsed = 'deterministic-fallback';
    if (usedMode === 'deterministic')
      finalFullText =
        hasLiveLlm && !stopped && ragHits.length ? withNotice(evidenceTable('copy')) : fallbackText;
    const delivered = allSnippets.filter((ev) => shown.has(ev.evidenceId));
    const reviewed = evidenceChunks.flatMap((chunk, i) =>
      shown.has(i + 1)
        ? [
            {
              sourceTitle: papers.find((p) => p.id === chunk.paperId)?.title,
              chunk: {
                ...chunk,
                arxivId: evidence[i]?.arxivId,
                text: evidence[i]?.text ?? '',
                pageStart: evidence[i]?.original ? chunk.pageStart : 0,
              },
              score: 0,
              matchedTerms: [],
            },
          ]
        : [],
    );
    const catalogue =
      usedMode === 'llm-grounded' &&
      !stopped &&
      !pinned &&
      !comparison &&
      !restricted &&
      !attributionBlocked
        ? catalogueAnswer(question, mergedSteps)
        : undefined;
    const lookupSteps = mergedSteps.filter(
      (s) => s.tool === 'search_arxiv_live' && s.phase === 'observation',
    );
    const lookupFailed =
      !stopped &&
      !comparison &&
      !pinned &&
      !restricted &&
      !/比较|实验|准确率|分数|原因|归因|结果|分析|为何|为什么/.test(question) &&
      /arxiv/i.test(question) &&
      /编号|题录|identifier/i.test(question) &&
      lookupSteps.length > 0 &&
      lookupSteps.every((s) => s.passed === false);
    // Drop only an echoed alternative after an explicit equipment
    // correction. The retained claim must still pass the full source audit.
    const answerForAudit = finalFullText.replace(
      /(\b\d+\s*(?:块|张|台)?\s*(?:NVIDIA\s+)?(?:[A-Z]\d+\s+)?GPUs?)[，,]\s*不是\s*(\d+)\s*(?:块|台|个)?\s*TPUs?(?=\s*\[E\d+\]\s*[。.]?(?:\n|$))/gi,
      (whole, positive: string, count: string) =>
        new RegExp('(?<![\\d.-])' + count + '\\s*(?:块|台|个)?\\s*TPUs?\\b', 'i').test(question)
          ? positive
          : whole,
    );
    const checkedAnswer = focusedAnswer(answerForAudit, question, focus?.group);
    const postAudit =
      usedMode === 'llm-grounded' && !stopped && !catalogue
        ? verifyClaimAgainstSources(checkedAnswer.text, reviewed, {
            evidenceIds: delivered.map((ev) => ev.evidenceId),
            question,
          })
        : null;
    const finalBlockedNumbers = postAudit?.unverifiedNumbers ?? [];
    const finalBlockedCitations = [...(postAudit?.unverifiedCitations ?? [])];
    const issues: ReviewIssue[] = [...(postAudit?.issues ?? [])];
    if (postAudit && attributionBlocked) {
      finalBlockedCitations.push('归因缺少直接证据');
      issues.push({ sentence: 0, reason: 'cause', evidenceIds: [] });
    }
    if (postAudit && checkedAnswer.wrongSubject) {
      finalBlockedCitations.push('回答对象与提问对象不符');
      issues.push({ sentence: 0, reason: 'assignment', evidenceIds: [] });
    }
    const citedIds = new Set(
      postAudit ? Array.from(finalFullText.matchAll(/\[E(\d+)\]/gi), (m) => Number(m[1])) : [],
    );
    const located = delivered.filter((ev) => citedIds.has(ev.evidenceId));
    if (postAudit && ragHits.length && (pinned || comparison)) {
      const citedPapers = new Set(located.map((ev) => ev.paperId));
      if (pinned && !citedIds.has(1)) {
        finalBlockedCitations.push('缺少本轮 [E1] 引用');
        issues.push({ sentence: 0, reason: 'citation', evidenceIds: [1] });
      }
      if (comparison && selectedIds.some((id) => !citedPapers.has(id))) {
        const missingSource = selectedIds.some((id) => !delivered.some((ev) => ev.paperId === id));
        finalBlockedCitations.push(
          missingSource ? '部分文献未命中，无法完成逐篇比较' : '缺少逐篇对应的引文',
        );
        issues.push({
          sentence: 0,
          reason: missingSource ? 'coverage' : 'comparison',
          evidenceIds: delivered
            .filter((ev) => !citedPapers.has(ev.paperId))
            .map((ev) => ev.evidenceId),
        });
      }
    }
    if (postAudit && (uncertain || conflicts)) {
      issues.push({ sentence: 0, reason: 'conditions', evidenceIds: [] });
    }
    const finalGroundedness = postAudit?.groundednessScore ?? 0;
    const isolated =
      lookupFailed ||
      (!!postAudit &&
        (!ragHits.length ||
          !!finalBlockedNumbers.length ||
          !!finalBlockedCitations.length ||
          !!conflicts ||
          !!uncertain));
    const reviewItems = Array.from(
      new Map(
        issues.map((i) => [JSON.stringify([i.sentence, i.reason, i.evidenceIds]), i]),
      ).values(),
    );
    const sentences = isolated ? verificationSentences(finalFullText) : [];
    // An isolated draft stays hidden. Only expose literal numbers from a
    // single cited source, never the generated sentence or its interpretation.
    const originalValues = new Map<number, Set<string>>();
    if (
      !conflicts &&
      !uncertain &&
      !checkedAnswer.wrongSubject &&
      !attributionBlocked &&
      sentences.length > 1 &&
      !issues.some((i) => !i.sentence)
    ) {
      sentences.slice(0, 32).forEach((sentence, i) => {
        if (issues.some((issue) => issue.sentence === i + 1)) return;
        const refs = Array.from(sentence.matchAll(/\[E(\d+)\]/gi));
        if (refs.length !== 1) return;
        const id = Number(refs[0]![1]);
        const hit = reviewed[delivered.findIndex((ev) => ev.evidenceId === id)];
        if (!hit) return;
        const values = extractSignificantNumbers(sentence.replace(/\[E\d+\]/gi, ''));
        if (!values.length) return;
        const audit = verifyClaimAgainstSources(sentence, [hit], { evidenceIds: [id] });
        if (
          audit.issues?.length ||
          audit.unverifiedNumbers.length ||
          audit.unverifiedCitations.length
        )
          return;
        const original = extractSignificantNumbers(hit.chunk.text).filter((v) =>
          values.includes(v),
        );
        if (original.length)
          originalValues.set(id, new Set([...(originalValues.get(id) ?? []), ...original]));
      });
    }
    const review: ReviewPlan | undefined =
      isolated && delivered.length && issues.length
        ? {
            question,
            items: reviewItems,
            targets: reviewItems.map((i) =>
              reviewed.map((hit) =>
                reviewKeywords(sentences[i.sentence - 1] ?? '', hit.chunk.text),
              ),
            ),
            sources: delivered.map((source, i) => ({
              source,
              digest: papers.find((p) => p.id === source.paperId)?.sha256,
              hit: {
                ...reviewed[i]!,
                chunk: { ...reviewed[i]!.chunk, pageStart: source.page },
              },
            })),
          }
        : undefined;
    const status = lookupFailed
      ? 'arXiv 检索未完成 · 题录待查'
      : catalogue
        ? '题录来自 arXiv · 未核对正文'
        : stopped
          ? '已停止 · 未核验'
          : csvAnswer
            ? '本地 CSV 计算'
            : noCandidates || !ragHits.length
              ? '缺少本地证据'
              : isolated
                ? uncertain
                  ? '实验条件待确认 · 草稿已隔离'
                  : conflicts
                    ? '原文数值有分歧 · 草稿已隔离'
                    : attributionBlocked
                      ? '原因缺少直接证据 · 草稿已隔离'
                      : '数值、归属或引用待核 · 草稿已隔离'
                : postAudit
                  ? '已比对数值和引用 · 语义待复核'
                  : '原文摘录 · 未经模型归纳';
    const safeText = lookupFailed
      ? '未取得可核对的 arXiv 题录。'
      : (catalogue ??
        (stopped
          ? '已停止生成。'
          : isolated
            ? ragHits.length
              ? attributionBlocked
                ? '原因解释缺少直接引文，已隐藏。请核对原始证据。\n\n' + fallbackBody
                : '草稿未通过检查，仅展示原始证据。可在审计与配置中复查原稿。\n\n' + fallbackBody
              : '未命中已勾选文献。通用回答保留在「审计与配置」的未核实草稿中，请补充来源后重试。'
            : answerForAudit));
    if (
      memoryEnabled &&
      !attributionBlocked &&
      !lookupFailed &&
      isolated &&
      !conflicts &&
      !uncertain &&
      !comparison &&
      !pinned &&
      ragHits[0]
    ) {
      const items = [...finalBlockedNumbers, ...finalBlockedCitations];
      const scope = ragHits[0].chunk.paperId;
      const distilled = distillResearchAntibody(
        trimmed,
        items,
        antibodies.filter((a) => a.scope === scope),
      ).antibody;
      addAntibody({
        ...distilled,
        scope,
        prescription: finalBlockedCitations.length
          ? '只引用确实已读到的证据编号、文献版本及页码，逐项回查。'
          : '按组别、单位和版本逐行抄录，先核对同一行的主体，再使用数值。',
      });
    }
    mergedSteps.push({
      index: mergedSteps.length + 1,
      phase: 'reflection',
      title: status,
      detail: isolated ? '原稿独立存放，正式回答与复制操作均不包含原稿。' : '请以原始资料为准。',
      passed: !isolated && !stopped && (!!csvAnswer || !!ragHits.length),
    });

    setTurns((prev) =>
      prev.map((t) =>
        t.id === turnId
          ? {
              ...t,
              streaming: false,
              isolated: !!isolated,
              review: lookupFailed ? undefined : review,
              lookupFailed,
              originalValues: Array.from(originalValues, ([id, values]) => ({
                id,
                values: [...values].slice(0, 4),
              })).slice(0, 3),
              stopped,
              steps: mergedSteps,
              evidenceSnippets: catalogue || lookupFailed ? [] : delivered,
              renderedAnswer: safeText,
              reasoningText:
                catalogue || stopped || usedMode === 'deterministic' ? '' : finalReasoning,
              excerpts:
                !lookupFailed &&
                !stopped &&
                !csvAnswer &&
                ragHits.length &&
                (isolated || usedMode === 'deterministic')
                  ? evidenceSnippets.map((source, i) => ({
                      source,
                      text: excerptWindow(ragHits[i]!.chunk.text, source.snippet),
                    }))
                  : undefined,
              notice: lookupFailed
                ? '未取得可核对的题录。请重试检索，或使用完整的 arXiv 编号。'
                : isolated
                  ? !ragHits.length
                    ? '所选文献中未找到依据，请补充文献后重试。'
                    : attributionBlocked
                      ? '原文没有直接支持这项原因解释。已隐藏该解释，请核对下面的证据。'
                      : pinned
                        ? '这条疑点仍未解决。原文已保留，请核对所选片段。详细未通过项见下方。'
                        : uncertain
                          ? '请核对两处记录的实验条件。原文信息不全，暂不能判断是否矛盾。'
                          : conflicts
                            ? '同一指标在原文中有不同记录。请逐项打开上方数字，确认数据集、型号和统计口径。'
                            : [
                                finalBlockedNumbers.length
                                  ? '有 ' + finalBlockedNumbers.length + ' 项数值或归属未获支持'
                                  : '',
                                finalBlockedCitations.length
                                  ? '有 ' + finalBlockedCitations.length + ' 处引用未匹配'
                                  : '',
                              ]
                                .filter(Boolean)
                                .join('，') +
                              '。' +
                              (finalBlockedNumbers.length
                                ? '请核对原句中的实验对象、数值与单位。'
                                : '') +
                              (finalBlockedCitations.length ? '请核对证据编号和原件页码。' : '')
                  : usedMode === 'deterministic' && fallbackText !== fallbackBody
                    ? fallbackText.slice(fallbackBody.length).trim()
                    : undefined,
              status,
              canCopy:
                !lookupFailed &&
                !stopped &&
                !isolated &&
                (!!catalogue || !!csvAnswer || !!ragHits.length),
              mode: usedMode,
              serviceMessage,
              modelUsed,
              fallbackFrom,
              blockedNumbers: finalBlockedNumbers,
              blockedCitations: finalBlockedCitations,
            }
          : t,
      ),
    );

    appendAuditLog({
      id: turnId,
      timestamp: new Date().toISOString(),
      goal: followUp?.label ?? trimmed,
      mode: usedMode,
      modelUsed,
      fallbackFrom,
      systemPrompt: offline
        ? '离线检索，未请求模型'
        : csvAnswer
          ? 'CSV 本地计算，无模型请求'
          : noCandidates
            ? gapNotice
            : exactSystemPrompt,
      memoryEnabled,
      evidenceStatus: status,
      isolatedDraft: isolated ? finalFullText : undefined,
      reasoningText:
        stopped || usedMode === 'deterministic' ? undefined : finalReasoning || undefined,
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
      delivery: !hasLiveLlm
        ? undefined
        : stopped
          ? 'cancelled'
          : started === undefined
            ? 'cooldown'
            : usedMode === 'llm-grounded'
              ? 'complete'
              : 'failed',
      firstTextMs,
      candidateCount: delivered.length,
      citedSources: postAudit ? citedIds.size : undefined,
      resolvedSources: postAudit ? located.length : undefined,
    });
  }

  const streaming = turns.some((t) => t.streaming);
  const online =
    llmConfig.mode === 'byok'
      ? Boolean(llmConfig.apiKey.trim())
      : llmConfig.mode === 'auto' && serverLlm.ready;
  // A standalone example is a preview, not a new conversation. Keep the
  // unsent question and attachments; never discard adjacent chat turns.
  const preview = turns.length === 1 && turns[0]?.check?.demo && turns[0].check.explicit;
  const dismissExample = preview
    ? () => {
        const example = turns[0];
        setTurns((current) => (current.length === 1 && current[0] === example ? [] : current));
      }
    : undefined;
  function reset() {
    handleStopGeneration();
    setTurns([]);
    setInput('');
    setAttachedCsv(null);
  }
  return {
    input,
    setInput,
    attachedCsv,
    setAttachedCsv,
    memoryEnabled,
    setMemoryEnabled,
    enableThinking,
    setEnableThinking,
    turns,
    streaming,
    sendGoal,
    recheck,
    inspect,
    dismissExample,
    stop: handleStopGeneration,
    reset,
    online,
    cooling: delivery?.issue?.until ? explainIssue(delivery.issue) : undefined,
  };
}
export type ResearchChat = ReturnType<typeof useResearchChat>;
