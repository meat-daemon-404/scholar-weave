import { catalogueHit } from '../../shared/arxiv-receipt';
import { memo, useEffect, useState } from 'react';
import {
  ArrowUpRight,
  BookOpenText,
  FilePenLine,
  ListChecks,
  ListFilter,
  ChevronDown,
  CircleAlert,
  Clock3,
  Copy,
  ShieldAlert,
} from 'lucide-react';
import type { CitationTarget } from '../lib/workspace-store';
import { issueLabels, type ChatTurn, type ResearchChat } from '../lib/use-research-chat';
import { paperLabel } from '../lib/paper-labels';
import { AnswerView, type EvidenceRef } from './AnswerView';
import { AnswerTrace } from './AnswerTrace';
import { focusTerms, excerptRanges } from '../lib/excerpt-focus';
import { ConsistencyPanel, QuickReadout } from './ConsistencyPanel';
import type { PaperImports } from '../lib/use-paper-imports';
import type { EvidenceNote, PaperCheck } from '../lib/inspect-paper';
import '../styles/evidence.css';
import '../styles/claim-review.css';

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
  onRestore?: () => void;
  onDismissExample?: () => void;
  onScan?: (result: PaperCheck) => void;
  onReview?: (id: string) => void;
  onRecheck?: ResearchChat['recheck'];
  onSources?: () => void;
  onOpenCitation: (target: CitationTarget) => void;
  labels?: ReadonlyMap<string, string>;
  unavailable?: (source: EvidenceRef) => { label: string; archived: boolean } | undefined;
}

function ReviewActions({
  turn,
  onOpenCitation,
  onRecheck,
  onSources,
}: Pick<TurnCardProps, 'turn' | 'onOpenCitation' | 'onRecheck' | 'onSources'>) {
  const [index, setIndex] = useState(0);
  const [choice, setChoice] = useState<number>();
  const plan = turn.review;
  const issue = plan?.items[index];
  if (!plan || !issue) return null;
  const evidence =
    plan.sources.find((s) => s.source.evidenceId === (choice ?? issue.evidenceIds[0])) ??
    plan.sources[0];
  if (!evidence) return null;
  const { source } = evidence;
  return (
    <details
      className="claim-review"
      onToggle={(event) => {
        const panel = event.currentTarget;
        const target = panel.open ? panel : panel.closest('.draft-review');
        target?.scrollIntoView?.({ block: 'nearest' });
      }}
    >
      <summary>
        <ListChecks size={16} aria-hidden />
        逐项核对与追问<span> · {plan.items.length} 项</span>
        <ChevronDown size={15} aria-hidden />
      </summary>
      <div className="review-fields">
        <label>
          待核项
          <select
            value={index}
            onChange={(e) => {
              setIndex(Number(e.target.value));
              setChoice(undefined);
            }}
          >
            {plan.items.map((item, i) => (
              <option key={i} value={i}>
                {i + 1}. {item.sentence ? '草稿第 ' + item.sentence + ' 句 · ' : ''}
                {issueLabels[item.reason]}
              </option>
            ))}
          </select>
        </label>
        <label>
          对照原文
          <select value={source.evidenceId} onChange={(e) => setChoice(Number(e.target.value))}>
            {plan.sources.map(({ source: s }) => (
              <option key={s.evidenceId} value={s.evidenceId}>
                E{s.evidenceId} · {s.label} · {sourcePosition(s)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <button className="repair-source" type="button" onClick={() => onOpenCitation(source)}>
        <b className="evidence-index">E{source.evidenceId}</b>
        <span>{source.snippet || source.label}</span>
        <ArrowUpRight size={15} aria-hidden />
      </button>
      <div className="review-tools">
        <small>仅用所选片段重新提问，原草稿保持隔离。</small>
        {onSources && (
          <button type="button" onClick={onSources}>
            补充来源
          </button>
        )}
        <button
          type="button"
          disabled={!onRecheck}
          onClick={() => void onRecheck?.(turn, issue, source.evidenceId)}
        >
          仅据 E{source.evidenceId} 追问
        </button>
      </div>
    </details>
  );
}

function DeviceExcerpt({ text }: { text: string }) {
  const token = text.match(/\b(?:\d+\s+)?(?:(?:NVIDIA|Cloud|[A-Z]\d+)\s+){0,2}(?:GPU|TPU)s?\b/i);
  if (!token) return text;
  const at = token.index ?? 0;
  const start = at > 55 ? text.lastIndexOf(' ', at - 12) + 1 : 0;
  return (
    <>
      {start > 0 ? '…' : ''}
      {text.slice(start, at)}
      <strong>{token[0]}</strong>
      {text.slice(at + token[0].length)}
    </>
  );
}
function EvidenceProgress({
  onSources,
  turn,
  open,
}: {
  turn: ChatTurn;
  open: TurnCardProps['onOpenCitation'];
  onSources?: TurnCardProps['onSources'];
}) {
  const rows = turn.goals?.rows;
  if (!rows?.length) return null;
  const found = rows.filter((row) => row.refs.length).length;
  return (
    <section className="sw-findings" aria-label="逐项原文线索">
      <header>
        <strong>原文线索</strong>
        <span>
          {found} / {rows.length} 项有候选 · 仍需核对
        </span>
      </header>
      <p>
        {turn.goals?.summary}
        {onSources && rows.some((row) => !row.refs.length || row.missing > 0) && (
          <button type="button" onClick={onSources}>
            补充文献 <ArrowUpRight size={14} aria-hidden />
          </button>
        )}
      </p>
      {rows.map((row) => {
        const seen = new Set<string>();
        const matches = row.matches.flatMap((match) => {
          const source = turn.evidenceSnippets.find((s) => s.evidenceId === match.id);
          if (
            !source ||
            match.caveat ||
            (!turn.comparison && seen.size) ||
            seen.has(source.paperId)
          )
            return [];
          seen.add(source.paperId);
          const fields = match.equipment?.length ? match.equipment : [undefined];
          return fields.map((item) => ({
            match: item ? { ...match, snippet: item.snippet } : match,
            source,
            item,
          }));
        });
        return (
          <div key={row.name} data-gap={!matches.length || !!row.missing}>
            <strong>{row.name}</strong>
            {matches.length ? (
              <section>
                {matches.flatMap(({ match, source, item }) =>
                  (match.settings?.length ? match.settings : [undefined]).map((setting) => (
                    <button
                      key={
                        match.id +
                        '-' +
                        match.snippet +
                        (setting?.model ?? '') +
                        (setting?.value ?? '')
                      }
                      type="button"
                      title={setting?.snippet ?? match.snippet}
                      aria-label={
                        '查看' +
                        (item?.name ?? setting?.model ?? '') +
                        row.name +
                        '原句 · E' +
                        match.id +
                        (setting ? ' · ' + setting.value + ' · ' + source.label : '')
                      }
                      onClick={() =>
                        open({ ...source, snippet: setting?.snippet ?? match.snippet })
                      }
                      className={setting ? 'sw-setting' : undefined}
                    >
                      <span>
                        {turn.comparison && !item && !setting && (
                          <small>
                            {
                              turn.comparison.passages.find(
                                (p) => p.source.paperId === source.paperId,
                              )?.title
                            }
                          </small>
                        )}
                        {setting ? (
                          <>
                            <strong>{setting.value}</strong>
                            <span>
                              {setting.model?.toUpperCase() ||
                                turn.comparison?.passages.find(
                                  (p) => p.source.paperId === source.paperId,
                                )?.title ||
                                source.label}
                            </span>
                            <small>{sourcePosition(source)}</small>
                          </>
                        ) : item ? (
                          <>
                            <small>
                              {item.name} · {sourcePosition(source)}
                            </small>
                            <strong>{item.devices}</strong> · {item.chips}
                          </>
                        ) : row.name === '训练设备' ? (
                          <DeviceExcerpt text={match.snippet} />
                        ) : (
                          match.snippet
                        )}
                      </span>
                      <b>
                        {row.added?.includes(match.id) && <small>补查</small>}E{match.id} ↗
                      </b>
                    </button>
                  )),
                )}
                {!!row.missing && (
                  <small>
                    {row.missing} 篇待补证 · {row.missingTitles?.join('、')}
                  </small>
                )}
              </section>
            ) : (
              <span>{row.matches.length ? '仅有条件或缺报线索' : '已选片段未命中'} · 需补证</span>
            )}
          </div>
        );
      })}
    </section>
  );
}

function WaitHint({ ready, turn }: { ready: boolean; turn: ChatTurn }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const id = window.setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => window.clearInterval(id);
  }, []);
  if (seconds < 4) return null;
  const tools = turn.steps.filter((s) => s.tool && s.phase === 'observation');
  const active = turn.steps.at(-1)?.phase === 'tool_call';
  const phase = active
    ? '正在补查来源'
    : turn.renderedAnswer
      ? '正在接收答复'
      : tools.length
        ? '正在整理工具结果'
        : '等待模型回复';
  return (
    <p role="status" className="turn-wait">
      <span aria-hidden="true">{seconds} 秒 · </span>
      {phase}
      {tools.length > 0 ? ' · 工具返回 ' + tools.length + ' 次' : ''}。
      {ready ? '原文已就绪，可先核对出处。' : ''}可在输入栏停止。
    </p>
  );
}

export const ResearchTurn = memo(function ResearchTurn({
  turn,
  upload,
  onNote,
  onScan,
  onDismissExample,
  onRestore,
  onOpenCitation,
  unavailable,
  labels,
  onReview,
  onRecheck,
  onSources,
}: TurnCardProps) {
  function excerptLabel(source: EvidenceRef) {
    return labels && !unavailable?.(source)
      ? paperLabel(labels, source.paperId, source.label)
      : source.label;
  }
  const [copied, setCopied] = useState('');
  const [reasoningOpen, setReasoningOpen] = useState(false);
  const { state, Icon, label } = answerState(turn);
  const firstSource = turn.evidenceSnippets.find(
    (e) =>
      e.evidenceId === (turn.readout?.items[0]?.sourceIndex ?? turn.readout?.context?.sourceIndex),
  );
  const lookup = turn.steps.filter(
    (s) =>
      s.tool === 'search_arxiv_live' &&
      s.phase === 'observation' &&
      !s.detail.startsWith('本轮相同查询'),
  );
  const matches = lookup.filter((s) => s.passed).map((s) => catalogueHit(s.detail, turn.goal));
  const hit = matches.find((m) => m?.exact) ?? matches.find(Boolean);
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
      {(!turn.streaming || !!turn.fallbackFrom) &&
        !turn.stopped &&
        turn.mode === 'llm-grounded' && (
          <div aria-live="polite" className="model-route" data-backup={!!turn.fallbackFrom}>
            {turn.fallbackFrom
              ? '本轮使用备用模型 · ' + turn.modelUsed + '（默认 ' + turn.fallbackFrom + '）'
              : '本轮模型 · ' + turn.modelUsed}
          </div>
        )}
      {!turn.check?.explicit && turn.modelUsed === 'deterministic-fallback' && !turn.stopped && (
        <div className="excerpt-warn turn-recover" role="status">
          <span>
            <strong>{turn.serviceMessage ?? '模型没有返回完整回答。'}</strong>
            {turn.excerpts?.length
              ? '仅显示本地证据，可核对原文。'
              : '未生成回答，请核对文献范围。'}
          </span>
          {turn.restorable && (
            <button
              type="button"
              onClick={onRestore}
              disabled={!onRestore}
              title={
                onRestore ? '仅填入输入框，不会自动发送' : '输入栏为空、无附件且未生成时可填回'
              }
            >
              填回问题
            </button>
          )}
        </div>
      )}
      {!!lookup.length && (
        <div className="sw-catalogue">
          <strong>
            arXiv ·{' '}
            {hit
              ? hit.exact
                ? '题名命中'
                : '候选题录'
              : lookup.at(-1)?.passed
                ? '未返回可识别的题录'
                : '检索未完成'}
          </strong>
          {hit && (
            <a href={'https://arxiv.org/abs/' + hit.id} target="_blank" rel="noreferrer">
              {hit.title} · {hit.id} ↗
            </a>
          )}
          <span>
            {hit?.exact ? '仅核对题名，正文尚未核对。' : '请核对题名，或用完整 arXiv 编号重查。'}
          </span>
        </div>
      )}
      {turn.streaming && (
        <WaitHint
          turn={turn}
          ready={
            !!(turn.excerpts?.length || turn.readout || turn.check || turn.evidenceSnippets.length)
          }
        />
      )}
      {turn.isolated &&
        (turn.check || turn.comparison || turn.goals) &&
        (turn.review || onReview) && (
          <button
            type="button"
            className="review-jump"
            onClick={(e) => {
              const target = e.currentTarget
                .closest('article')
                ?.querySelector<HTMLDetailsElement>('.claim-review');
              if (target) {
                target.open = true;
                target.querySelector('summary')?.focus();
                target.scrollIntoView?.({ block: 'center' });
              } else onReview?.(turn.id);
            }}
          >
            <CircleAlert size={16} />
            模型稿已隔离 · 原文可查{' '}
            <span>{turn.review ? '核对 ' + turn.review.items.length + ' 项' : '查看审计'} ↓</span>
          </button>
        )}
      {turn.check && upload && onNote && (
        <ConsistencyPanel
          check={turn.check}
          upload={upload}
          onNote={onNote}
          onScan={onScan}
          onDismissExample={onDismissExample}
        />
      )}
      {!turn.check?.explicit && (
        <>
          {turn.scopeLabel && !turn.comparison && (
            <p className="excerpt-warn">检索范围 · {turn.scopeLabel}</p>
          )}
          {turn.goals && (
            <EvidenceProgress onSources={onSources} turn={turn} open={onOpenCitation} />
          )}
          {turn.comparison && (
            <section className="paper-coverage" aria-label="逐篇原文">
              <p>
                {turn.scopeLabel && turn.scopeLabel + ' · '}
                首批原文覆盖 {turn.comparison.count} / {turn.comparison.total} 篇
                {turn.comparison.count === turn.comparison.total && ' · 片段命中，需逐项核对'}
                {turn.comparison.count < turn.comparison.total && ' · 其余文献尚缺直接证据'}
              </p>
              {!turn.goals && turn.comparison.passages.length <= 2 && (
                <div>
                  {turn.comparison.passages.map(({ source, title, text }) => (
                    <button
                      className="repair-source"
                      key={source.paperId}
                      type="button"
                      title={title + ' · ' + source.label}
                      aria-label={
                        '对照 E' +
                        source.evidenceId +
                        ' · ' +
                        title +
                        ' · ' +
                        source.label +
                        ' · ' +
                        sourcePosition(source)
                      }
                      onClick={() => onOpenCitation(source)}
                    >
                      <strong>
                        <b className="evidence-index">E{source.evidenceId}</b>
                        <span>{title}</span>
                        <small>
                          {[source.label.match(/v\d+$/i)?.[0], sourcePosition(source)]
                            .filter(Boolean)
                            .join(' · ')}
                        </small>
                        <ArrowUpRight size={14} aria-hidden />
                      </strong>
                      <span>{text}</span>
                    </button>
                  ))}
                </div>
              )}
            </section>
          )}
          {turn.readout && !turn.stopped && (
            <QuickReadout
              result={turn.readout}
              open={(target) => {
                const index =
                  turn.readout?.items.find((item) => item.target === target)?.sourceIndex ??
                  turn.readout?.context?.sourceIndex;
                const source = turn.evidenceSnippets.find(
                  (s) => s.evidenceId === index && s.paperId === target.paperId,
                );
                onOpenCitation({ ...source, ...target });
              }}
              position={firstSource && sourcePosition(firstSource)}
              source={firstSource && excerptLabel(firstSource)}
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
                {turn.review?.items[0] && (
                  <p className="sw-reason">
                    {turn.review.items[0].sentence
                      ? '第 ' + turn.review.items[0].sentence + ' 句 · '
                      : ''}
                    {issueLabels[turn.review.items[0].reason]}
                    {turn.review.items[0].evidenceIds.length
                      ? ' · ' + turn.review.items[0].evidenceIds.map((i) => 'E' + i).join(' / ')
                      : ''}
                  </p>
                )}
              </div>
              {!!turn.originalValues?.length && (
                <section className="sw-original-values" aria-label="原文数字索引">
                  <span>原文中也出现的数字 · 点击核对含义</span>
                  {turn.originalValues.map(({ id, values }) => {
                    const source = turn.evidenceSnippets.find((s) => s.evidenceId === id);
                    return (
                      source && (
                        <button type="button" key={id} onClick={() => onOpenCitation(source)}>
                          E{id} · {values.join(' / ')} ↗
                        </button>
                      )
                    );
                  })}
                </section>
              )}
              {onReview && (
                <button type="button" className="turn-audit" onClick={() => onReview(turn.id)}>
                  查看本轮审计 <ArrowUpRight size={14} />
                </button>
              )}
              <ReviewActions
                turn={turn}
                onOpenCitation={onOpenCitation}
                onRecheck={onRecheck}
                onSources={onSources}
              />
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

          {!turn.streaming &&
            !turn.isolated &&
            !turn.stopped &&
            turn.reasoningText.trim().length > 0 && (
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

          {turn.lookupFailed && turn.restorable && (
            <button className="turn-audit" type="button" onClick={onRestore} disabled={!onRestore}>
              填回问题
            </button>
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
                          E{source.evidenceId} · {excerptLabel(source)} · {sourcePosition(source)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </p>
              {turn.excerpts.map(({ source, text }) => {
                const missing = unavailable?.(source);
                return (
                  <div
                    key={source.evidenceId}
                    className="extract"
                    data-original={!!source.original}
                  >
                    <button
                      type="button"
                      className="extract-meta"
                      aria-label={
                        '打开证据 E' +
                        source.evidenceId +
                        ' · ' +
                        excerptLabel(source) +
                        ' · ' +
                        sourcePosition(source) +
                        (missing ? ' · ' + missing.label : '')
                      }
                      onClick={() => onOpenCitation(source)}
                    >
                      <b className="evidence-index">E{source.evidenceId}</b>
                      <strong>{excerptLabel(source)}</strong>
                      <small>{sourcePosition(source)}</small>
                      <ArrowUpRight size={15} aria-hidden="true" />
                    </button>
                    {missing && (
                      <span className="extract-unavailable">
                        {missing.label} · {missing.archived ? '打开片段可恢复' : '仅可查看摘录'}
                      </span>
                    )}
                    <span className="extract-text">
                      <HighlightExcerpt
                        text={text}
                        goal={turn.goal}
                        source={source}
                        open={onOpenCitation}
                      />
                    </span>
                    {!missing && source.original && onNote && (
                      <button
                        type="button"
                        className="note-link"
                        onClick={() =>
                          onNote({
                            paperId: source.paperId,
                            digest: source.digest,
                            excerpt: { id: source.evidenceId, page: source.page },
                            text: '第 ' + source.page + ' 页 · ' + text.trim(),
                          })
                        }
                      >
                        <FilePenLine size={14} aria-hidden /> 带出处插入草稿
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <>
              {!turn.streaming &&
                !(hit?.exact && turn.renderedAnswer === hit.title + '\narXiv:' + hit.id) && (
                  <AnswerView
                    text={turn.renderedAnswer}
                    streaming={turn.streaming}
                    evidence={turn.evidenceSnippets}
                    openEvidence={onOpenCitation}
                  />
                )}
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
