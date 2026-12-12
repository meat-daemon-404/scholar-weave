import { memo, useState } from 'react';
import {
  ArrowUpRight,
  BookOpenText,
  CheckCheck,
  ChevronDown,
  CircleAlert,
  Clock3,
  Copy,
  ShieldAlert,
  Workflow,
} from 'lucide-react';
import type { CitationTarget } from '../lib/workspace-store';
import type { ChatTurn } from '../lib/use-research-chat';
import { AnswerView, type EvidenceRef } from './AnswerView';
import '../styles/evidence.css';

// A match in the source is not a verdict on the model's interpretation.
function answerState(turn: ChatTurn) {
  if (turn.streaming) return { state: 'pending', Icon: Clock3, label: '正在生成草稿 · 待核对' };
  const label = turn.status || '未核验';
  if (!turn.canCopy) {
    const quarantined =
      turn.mode === 'llm-grounded' &&
      (turn.blockedNumbers.length > 0 || turn.blockedCitations.length > 0);
    return quarantined
      ? { state: 'quarantined', Icon: ShieldAlert, label }
      : { state: 'unverified', Icon: CircleAlert, label };
  }
  return turn.mode === 'llm-grounded'
    ? { state: 'reviewed', Icon: CheckCheck, label }
    : { state: 'local', Icon: BookOpenText, label };
}

function sourcePosition(source: EvidenceRef) {
  return source.original ? 'PDF · 第 ' + source.page + ' 页' : '节选 ' + source.page + ' · 非原件';
}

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
  onOpenCitation: (target: CitationTarget) => void;
}
export const ResearchTurn = memo(function ResearchTurn({ turn, onOpenCitation }: TurnCardProps) {
  const [copied, setCopied] = useState('');
  const [traceOpen, setTraceOpen] = useState(false);
  const [reasoningOpen, setReasoningOpen] = useState(false);
  const { state, Icon, label } = answerState(turn);
  async function copy() {
    try {
      await navigator.clipboard.writeText(turn.renderedAnswer);
      setCopied('已复制');
    } catch {
      setCopied('复制失败，请重试');
    }
  }
  return (
    <article className="research-turn sw-turn-item sw-enter" id={'turn-' + turn.id}>
      <div className="question-bubble">{turn.goal}</div>
      <div className="answer-head">
        <img src="/icon.svg" alt="" width="26" height="26" />
        <strong>智阅织程</strong>
        <span className="answer-status" data-state={state} role="status">
          <Icon aria-hidden="true" size={14} />
          {label}
        </span>
      </div>
      <div className="answer-process">
        <button type="button" onClick={() => setTraceOpen(!traceOpen)} aria-expanded={traceOpen}>
          <Workflow size={15} />
          {turn.streaming ? '正在检索与核对…' : turn.steps.length + ' 步溯源轨迹'}
          <ChevronDown size={15} />
        </button>
        <span title={turn.modelUsed}>
          {turn.mode === 'deterministic'
            ? turn.modelUsed === 'deterministic-fallback'
              ? '已转为本地检索'
              : '本地模式'
            : turn.modelUsed}
        </span>
        {turn.recalledAntibodies.length > 0 && (
          <span>已调用 {turn.recalledAntibodies.length} 条记忆</span>
        )}
      </div>
      {traceOpen && (
        <ol className="relative m-0 flex list-none flex-col gap-2 pl-5 text-xs text-ink-2">
          <span aria-hidden="true" className="absolute bottom-2 left-[9px] top-2 w-px bg-line" />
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

      {turn.reasoningText.trim().length > 0 && (
        <div className="rounded-2xl bg-surface-1 px-3.5 py-2 text-xs">
          <button
            type="button"
            aria-expanded={reasoningOpen}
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

      {turn.excerpts?.length ? (
        <div className="extracts">
          {turn.notice && <p className="excerpt-warn">{turn.notice}</p>}
          <p className="extract-count">找到 {turn.excerpts.length} 条证据，点击查看上下文。</p>
          {turn.excerpts.map(({ source, text }) => (
            <button
              type="button"
              key={source.evidenceId}
              className="extract"
              aria-label={
                '打开证据 E' +
                source.evidenceId +
                ' · ' +
                source.label +
                ' · ' +
                sourcePosition(source)
              }
              onClick={() => onOpenCitation(source)}
            >
              <span className="extract-meta">
                <b className="evidence-index">E{source.evidenceId}</b>
                <strong>{source.label}</strong>
                <small>{sourcePosition(source)}</small>
                <ArrowUpRight size={15} aria-hidden="true" />
              </span>
              <span className="extract-text">{text}</span>
            </button>
          ))}
        </div>
      ) : (
        <>
          <AnswerView
            text={turn.renderedAnswer}
            streaming={turn.streaming}
            evidence={turn.evidenceSnippets}
            openEvidence={onOpenCitation}
          />
          {turn.evidenceSnippets.length > 0 && (
            <div className="answer-refs">
              <span>来源</span>
              {turn.evidenceSnippets.map((ev) => (
                <button
                  type="button"
                  key={ev.evidenceId}
                  title={ev.label + ' · ' + ev.section + ' — ' + ev.snippet}
                  onClick={() => onOpenCitation(ev)}
                >
                  <b>E{ev.evidenceId}</b>
                  {sourcePosition(ev)}
                  <ArrowUpRight size={13} aria-hidden="true" />
                </button>
              ))}
            </div>
          )}
        </>
      )}
      {!turn.streaming && turn.canCopy && (
        <button type="button" className="answer-copy" onClick={() => void copy()}>
          <Copy size={14} />
          {copied || '复制回答'}
        </button>
      )}
    </article>
  );
});
