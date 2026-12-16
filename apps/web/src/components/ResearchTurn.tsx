import { memo, useState } from 'react';
import {
  ArrowUpRight,
  BookOpenText,
  ListChecks,
  ListFilter,
  ChevronDown,
  CircleAlert,
  Clock3,
  Copy,
  ShieldAlert,
} from 'lucide-react';
import type { CitationTarget } from '../lib/workspace-store';
import type { ChatTurn } from '../lib/use-research-chat';
import { AnswerView, type EvidenceRef } from './AnswerView';
import { AnswerTrace } from './AnswerTrace';
import { focusTerms, excerptRanges } from '../lib/excerpt-focus';
import { ConsistencyPanel, QuickReadout } from './ConsistencyPanel';
import type { PaperImports } from '../lib/use-paper-imports';
import type { EvidenceNote, PaperCheck } from '../lib/inspect-paper';
import '../styles/evidence.css';

// A match in the source is not a verdict on the model's interpretation.
function answerState(turn: ChatTurn) {
  if (turn.streaming) return { state: 'pending', Icon: Clock3, label: '正在生成草稿 · 待核对' };
  const label = turn.status || '未核验';
  if (!turn.canCopy) {
    const quarantined =
      turn.isolated ??
      (turn.mode === 'llm-grounded' &&
        !turn.stopped &&
        (turn.blockedNumbers.length > 0 || turn.blockedCitations.length > 0));
    return quarantined
      ? { state: 'quarantined', Icon: ShieldAlert, label }
      : { state: 'unverified', Icon: CircleAlert, label };
  }
  return turn.mode === 'llm-grounded'
    ? { state: 'checked', Icon: ListChecks, label }
    : { state: 'local', Icon: BookOpenText, label };
}

function sourcePosition(source: EvidenceRef) {
  if (!source.original && source.origin === 'arxiv') return '摘要 · 非原件';
  if (source.original) return 'PDF · 第 ' + source.page + ' 页';
  return (source.origin === 'demo' ? '示例节选 ' : '节选 ') + source.page + ' · 非原件';
}

function HighlightExcerpt({
  text,
  goal,
  source,
  open,
}: {
  text: string;
  goal: string;
  source: EvidenceRef;
  open: (target: CitationTarget) => void;
}) {
  const ranges = excerptRanges(text, focusTerms(goal));
  const hasMeasure = ranges.some((r) => r.measure);
  const parts = [];
  let cursor = 0;
  for (const r of ranges) {
    if (hasMeasure && !r.measure) continue;
    const snippet = text.slice(r.start, r.end);
    const at = text.lastIndexOf('\n', r.start) + 1;
    const end = text.indexOf('\n', r.end);
    const anchorLine = text
      .slice(at, end < 0 ? undefined : end)
      .replace(/^…|…$/g, '')
      .trim();
    parts.push(
      text.slice(cursor, r.start),
      r.measure ? (
        <button
          type="button"
          key={r.start}
          className="extract-measure"
          aria-label={`定位 E${source.evidenceId} 中的 ${snippet}`}
          title="定位到原文中的这个数值"
          onClick={() => open({ ...source, anchorLine, snippet })}
        >
          <mark data-measure="true">{snippet}</mark>
        </button>
      ) : (
        <mark key={r.start}>{snippet}</mark>
      ),
    );
    cursor = r.end;
  }
  return (
    <>
      {parts}
      {text.slice(cursor)}
    </>
  );
}

interface TurnCardProps {
  turn: ChatTurn;
  upload?: PaperImports;
  onNote?: (n: EvidenceNote) => void;
  onScan?: (result: PaperCheck) => void;
  onReview?: (id: string) => void;
  onSources?: () => void;
  onOpenCitation: (target: CitationTarget) => void;
}
export const ResearchTurn = memo(function ResearchTurn({
  turn,
  upload,
  onNote,
  onScan,
  onOpenCitation,
  onReview,
  onSources,
}: TurnCardProps) {
  const [copied, setCopied] = useState('');
  const [reasoningOpen, setReasoningOpen] = useState(false);
  const { state, Icon, label } = answerState(turn);
  const firstSource = turn.evidenceSnippets.find(
    (e) => e.evidenceId === turn.readout?.items[0]?.sourceIndex,
  );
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
      {!turn.check?.explicit && <div className="question-bubble">{turn.goal}</div>}
      {turn.check && upload && onNote && (
        <ConsistencyPanel check={turn.check} upload={upload} onNote={onNote} onScan={onScan} />
      )}
      {!turn.check?.explicit && (
        <>
          {turn.scopeLabel && (
            <p className="excerpt-warn">检索范围 · {turn.scopeLabel} · 仅限已选原件</p>
          )}
          {turn.readout && !turn.stopped && (
            <QuickReadout
              result={turn.readout}
              open={onOpenCitation}
              source={
                firstSource ? firstSource.label + ' · ' + sourcePosition(firstSource) : undefined
              }
            />
          )}
          {turn.isolated ? (
            <div className="draft-review">
              <div>
                <span className="answer-status" data-state={state} role="status">
                  <Icon aria-hidden="true" size={15} />
                  {label}
                </span>
                {turn.notice && <p>{turn.notice}</p>}
              </div>
              {onReview && (
                <button type="button" className="turn-audit" onClick={() => onReview(turn.id)}>
                  查看本轮审计 <ArrowUpRight size={14} />
                </button>
              )}
            </div>
          ) : (
            <div className="answer-head">
              <img src="/icon.svg" alt="" width="26" height="26" />
              <strong>智阅织程</strong>
              <span className="answer-status" data-state={state} role="status">
                <Icon aria-hidden="true" size={14} />
                {label}
              </span>
            </div>
          )}

          {!turn.isolated && !turn.stopped && turn.reasoningText.trim().length > 0 && (
            <div className="turn-reasoning rounded-2xl bg-surface-1 px-3.5 py-2 text-xs">
              <button
                type="button"
                aria-expanded={reasoningOpen}
                onClick={() => setReasoningOpen((v) => !v)}
                className="flex w-full items-center justify-between bg-transparent p-0 text-left text-ink-2 hover:text-ink"
              >
                <span className="font-medium">深度思考过程</span>
                <ChevronDown size={14} aria-hidden />
              </button>
              {reasoningOpen && (
                <div className="mt-2 max-h-52 overflow-y-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-ink-2">
                  {turn.reasoningText}
                </div>
              )}
            </div>
          )}

          {turn.modelUsed === 'deterministic-fallback' && !turn.stopped && (
            <p className="excerpt-warn">模型没有返回完整回答。本轮保留了本地检索结果。</p>
          )}
          {turn.excerpts?.length ? (
            <div className="extracts">
              {!turn.isolated && turn.notice && <p className="excerpt-warn">{turn.notice}</p>}
              <p className="extract-count">
                <strong>原文依据</strong>
                <span className="extract-hint">点击片段回到原文</span>
                {turn.excerpts.length > 1 && (
                  <label className="extract-jump">
                    <ListFilter size={15} aria-hidden />
                    <span>{turn.excerpts.length} 条候选片段</span>
                    <ChevronDown size={14} aria-hidden />
                    <select
                      aria-label="跳到候选片段"
                      value=""
                      onChange={(event) => {
                        const container = event.currentTarget.closest('.extracts');
                        const button =
                          container?.querySelectorAll<HTMLButtonElement>('.extract-meta')[
                            Number(event.target.value)
                          ];
                        if (!button || !event.target.value) return;
                        button.focus({ preventScroll: true });
                        button.closest('.extract')?.scrollIntoView?.({ block: 'start' });
                      }}
                    >
                      <option disabled value="">
                        选择候选片段
                      </option>
                      {turn.excerpts.map(({ source }, index) => (
                        <option key={source.evidenceId} value={index}>
                          E{source.evidenceId} · {source.label} · {sourcePosition(source)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </p>
              {turn.excerpts.map(({ source, text }) => (
                <div key={source.evidenceId} className="extract" data-original={!!source.original}>
                  <button
                    type="button"
                    className="extract-meta"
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
                    <b className="evidence-index">E{source.evidenceId}</b>
                    <strong>{source.label}</strong>
                    <small>{sourcePosition(source)}</small>
                    <ArrowUpRight size={15} aria-hidden="true" />
                  </button>
                  <span className="extract-text">
                    <HighlightExcerpt
                      text={text}
                      goal={turn.goal}
                      source={source}
                      open={onOpenCitation}
                    />
                  </span>
                  {source.original && onNote && (
                    <button
                      type="button"
                      className="note-link"
                      onClick={() =>
                        onNote({
                          paperId: source.paperId,
                          text: '第 ' + source.page + ' 页 · ' + text.trim(),
                        })
                      }
                    >
                      带出处插入草稿
                    </button>
                  )}
                </div>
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
                      {ev.label} · {sourcePosition(ev)}
                      <ArrowUpRight size={13} aria-hidden="true" />
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
          {!turn.streaming &&
            !turn.stopped &&
            !turn.evidenceSnippets.length &&
            !turn.canCopy &&
            onSources && (
              <button type="button" className="turn-sources" onClick={onSources}>
                选择文献源 <ArrowUpRight size={15} />
              </button>
            )}
          <AnswerTrace
            turn={turn}
            onOpenCitation={onOpenCitation}
            onReview={turn.isolated ? undefined : onReview}
          />
          {!turn.streaming && turn.canCopy && (
            <button type="button" className="answer-copy" onClick={() => void copy()}>
              <Copy size={14} />
              {copied || '复制回答'}
            </button>
          )}
        </>
      )}
    </article>
  );
});
