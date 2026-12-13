import { ChevronLeft, ChevronRight, Route, X } from 'lucide-react';
import type { CitationGraphNode } from '@scholarweave/research-engine';
import type { CitationHop } from '../lib/citation-path';
import './citation-walk.css';

interface WalkProps {
  nodes: CitationGraphNode[];
  start: CitationGraphNode;
  target: string;
  suggested: string;
  steps: CitationHop[];
  current: number;
  title: (paper: CitationGraphNode) => string;
  onStep: (index: number) => void;
  onTrace: (id: string) => void;
}

export function CitationWalk({
  nodes,
  start,
  target,
  suggested,
  steps,
  current,
  title,
  onStep,
  onTrace,
}: WalkProps) {
  const hop = steps[current];
  const left = hop ? nodes.find((node) => node.id === hop.from) : start;
  const right = nodes.find((node) => node.id === (hop?.to || target || suggested));
  if (!left || !right) return null;
  function paper(node: CitationGraphNode) {
    return (
      <span className="walk-paper" title={node.title}>
        <strong>{title(node)}</strong>
        {node.year > 0 && <small>{node.year}</small>}
      </span>
    );
  }
  const relation = !hop
    ? '至'
    : hop.forward
      ? hop.reverse
        ? '互引'
        : '引用'
      : hop.reverse
        ? '被引用'
        : '';
  return (
    <div
      className="sw-walk"
      role="group"
      aria-label="引用路径导览"
      data-stepping={!!hop}
      onKeyDown={(event) => {
        if (
          event.altKey ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.defaultPrevented
        )
          return;
        if (event.key === 'Escape' && target && !event.currentTarget.closest('dialog')) {
          event.preventDefault();
          onTrace('');
          return;
        }
        if (!steps.length || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
        event.preventDefault();
        onStep(
          Math.max(0, Math.min(steps.length - 1, current + (event.key === 'ArrowRight' ? 1 : -1))),
        );
      }}
    >
      {!target ? (
        <span className="walk-intro">
          <Route size={16} />
          示例路径
        </span>
      ) : (
        !!steps.length && (
          <div className="walk-move">
            <button
              type="button"
              aria-label="上一跳"
              aria-disabled={current <= 0}
              onClick={() => {
                if (current > 0) onStep(current - 1);
              }}
            >
              <ChevronLeft size={16} />
            </button>
            <span>{hop ? current + 1 + ' / ' + steps.length : steps.length + ' 跳'}</span>
            <button
              type="button"
              aria-label="下一跳"
              aria-disabled={current === steps.length - 1}
              onClick={() => {
                if (current < steps.length - 1) onStep(current + 1);
              }}
            >
              <ChevronRight size={16} />
            </button>
          </div>
        )
      )}
      <div className="walk-pair" role="status" aria-atomic="true">
        {target && !steps.length ? (
          '没有已知路径'
        ) : (
          <>
            {hop && <span className="visually-hidden">第 {current + 1} 跳，</span>}
            {paper(left)}
            <span className="walk-arrow" aria-hidden>
              {hop ? hop.arrow : '···'}
            </span>
            <span className="visually-hidden">{relation}</span>
            {paper(right)}
          </>
        )}
      </div>
      <div className="walk-actions">
        {(!target || steps.length > 0) && (
          <button
            type="button"
            className="walk-follow"
            onClick={() => {
              if (!target) onTrace(suggested);
              else onStep(hop ? -1 : 0);
            }}
          >
            {!target ? '追踪路径' : hop ? '查看全链' : '逐跳查看'}
            {!target && <ChevronRight size={15} />}
          </button>
        )}
        {target && (
          <button type="button" aria-label="退出路径导览" onClick={() => onTrace('')}>
            <X size={15} />
          </button>
        )}
      </div>
    </div>
  );
}
