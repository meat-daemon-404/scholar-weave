import { useState } from 'react';
import { ArrowUpRight, ChevronDown, ListChecks, Workflow } from 'lucide-react';
import type { ChatTurn } from '../lib/use-research-chat';
import type { CitationTarget } from '../lib/workspace-store';

const names = new Map([
  ['search_selected_papers', '检索所选文献'],
  ['read_source_page', '读取原文页'],
  ['compare_papers', '对比文献'],
  ['search_arxiv_live', '检索 arXiv'],
  ['check_citation_claim', '核对数字和引用'],
]);

type Step = ChatTurn['steps'][number];
function toolLabel(step: Step) {
  return step.tool ? (names.get(step.tool) ?? step.tool) : step.title;
}

function currentActivity(turn: ChatTurn) {
  const latest = turn.steps.at(-1);
  if (latest?.phase === 'tool_call') return '正在' + toolLabel(latest);
  if (turn.renderedAnswer) return '正在撰写草稿';
  if (latest?.phase === 'observation' && latest.tool)
    return toolLabel(latest) + (latest.passed ? '已返回' : '未完成');
  if (turn.reasoningText) return '正在整理证据';
  return '正在等待模型响应';
}

interface Props {
  turn: ChatTurn;
  onReview?: (id: string) => void;
  onOpenCitation: (source: CitationTarget) => void;
}

export function AnswerTrace({ turn, onReview, onOpenCitation }: Props) {
  const [open, setOpen] = useState(false);
  const tasks = turn.steps.find(
    (s) => s.phase === 'observation' && s.title.startsWith('分项检索 · '),
  );
  const gaps = turn.steps.find((s) => s.phase === 'reflection' && s.title.startsWith('待补证 · '));
  const missing = turn.goals?.rows.filter((row) => row.missing || !row.refs.length);
  const gapLabel =
    missing?.length === 1
      ? missing[0]!.name + '待补证'
      : missing?.length
        ? missing.length + ' 项待补证'
        : gaps?.title;
  const tools = turn.steps.filter((s) => s.phase === 'tool_call');
  const auditLink = onReview && !turn.streaming && (
    <button type="button" className="turn-audit" onClick={() => onReview(turn.id)}>
      <ListChecks size={15} aria-hidden />
      查看本轮审计
    </button>
  );
  return (
    <>
      <div className="answer-process">
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}>
          <Workflow size={15} aria-hidden />
          {turn.steps.length} 步溯源轨迹
          <ChevronDown size={14} aria-hidden />
        </button>
        <span title={turn.modelUsed}>
          {turn.mode === 'deterministic'
            ? turn.modelUsed === 'deterministic-fallback'
              ? '已转为本地检索'
              : '本地模式'
            : turn.modelUsed}
        </span>
        {tools.length > 0 && <span>调用 {tools.length} 次工具</span>}
        {turn.recalledAntibodies.length > 0 && (
          <span>已调用 {turn.recalledAntibodies.length} 条记忆</span>
        )}
        {(turn.isolated || turn.stopped) && auditLink}
      </div>
      {tasks && (
        <details className="goal-coverage" data-gap={!!gaps}>
          <summary>
            {turn.goals ? '分项检索 · ' + turn.goals.rows.length + ' 项' : tasks.title}{' '}
            <strong>{gapLabel ?? '首批均有候选'}</strong>
          </summary>
          {turn.goals ? (
            <>
              <ul className="goal-readings">
                {turn.goals.rows.map((row) => (
                  <li key={row.name}>
                    <span>{row.name}：</span>
                    {!row.refs.length && <span className="goal-empty">未命中</span>}
                    {row.matches.map((match) => {
                      const source = turn.evidenceSnippets.find((s) => s.evidenceId === match.id);
                      if (!source) return null;
                      const ref = (match.caveat ? match.caveat + ' ' : '') + 'E' + match.id;
                      return (
                        <button
                          type="button"
                          key={match.id}
                          data-gap={!!match.caveat}
                          aria-label={row.name + ' · ' + ref + ' · ' + source.label}
                          title={source.label + ' · ' + match.snippet}
                          onClick={() => onOpenCitation({ ...source, snippet: match.snippet })}
                        >
                          {ref}
                          <ArrowUpRight size={12} aria-hidden />
                        </button>
                      );
                    })}
                    {!!row.missing && <small>{row.missing} 篇待补证</small>}
                  </li>
                ))}
              </ul>
              <p>{turn.goals.summary}</p>
            </>
          ) : (
            <p>{tasks.detail}</p>
          )}
          {gaps && <p>{gaps.detail}</p>}
        </details>
      )}
      {turn.streaming && (
        <div className="trace-live" aria-live="polite" aria-atomic="true">
          <span aria-hidden="true" />
          <strong>{currentActivity(turn)}</strong>
          <small>候选片段 {turn.evidenceSnippets.length} 条</small>
        </div>
      )}
      {open && (
        <div className="trace-body">
          <ol aria-label="本轮溯源轨迹">
            {turn.steps.map((s) => (
              <li key={s.index} data-step={s.phase} data-warning={s.passed === false}>
                <strong>
                  {toolLabel(s)}
                  {s.tool &&
                    (s.phase === 'tool_call' ? ' · 调用' : s.passed ? ' · 返回' : ' · 失败')}
                </strong>
                {s.tool ? (
                  <>
                    <span className="trace-tool">{s.tool}</span>
                    {!turn.isolated && !turn.stopped && (
                      <details>
                        <summary>{s.phase === 'tool_call' ? '调用参数' : '返回内容'}</summary>
                        <pre>{s.detail}</pre>
                      </details>
                    )}
                  </>
                ) : (
                  <p>{s.detail}</p>
                )}
                {!!s.evidenceIds?.length && (
                  <div className="trace-refs">
                    {s.evidenceIds.map((id) => {
                      const source = turn.evidenceSnippets.find(
                        (candidate) => candidate.evidenceId === id,
                      );
                      return (
                        source && (
                          <button
                            type="button"
                            key={id}
                            aria-label={'打开证据 E' + id + ' · 工具返回'}
                            onClick={() => onOpenCitation(source)}
                          >
                            E{id} <ArrowUpRight size={12} aria-hidden />
                          </button>
                        )
                      );
                    })}
                  </div>
                )}
              </li>
            ))}
          </ol>
          {!turn.isolated && !turn.stopped && auditLink}
        </div>
      )}
    </>
  );
}
