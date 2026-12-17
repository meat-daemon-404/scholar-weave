import { createContext, Fragment, memo, useContext, useMemo, type ReactNode } from 'react';
import type { CitationTarget } from '../lib/workspace-store';

export interface EvidenceRef {
  label: string;
  evidenceId: number;
  original: boolean;
  /** Local revision identity, separate from model input. */
  digest?: string;
  origin?: 'demo' | 'arxiv' | 'upload';
  paperId: string;
  page: number;
  section: string;
  snippet: string;
}

interface EvidenceLinks {
  evidence: EvidenceRef[];
  openEvidence: (target: CitationTarget) => void;
}
const EvidenceContext = createContext<EvidenceLinks | null>(null);

function InlineEvidence({ id, children }: { id: number; children: ReactNode }) {
  const ctx = useContext(EvidenceContext);
  const source = ctx?.evidence.find((entry) => entry.evidenceId === id);
  if (!source || !ctx) return <span>{children}</span>;
  return (
    <button
      type="button"
      className="rounded-md bg-accent-soft px-1.5 py-0.5 text-xs font-bold text-accent hover:underline"
      title={source.label + ' · ' + source.snippet}
      aria-label={'打开证据 E' + id + ' · ' + source.label}
      onClick={() => ctx.openEvidence(source)}
    >
      {children}
    </button>
  );
}

function renderAnswerWithCitations(text: string): ReactNode[] {
  const parts = text.split(/(\[[^\]\n]{1,64}\]|\*\*[^*\n]+\*\*|`[^`\n]+`)/g);
  return parts.map((part, idx) => {
    const evidence = part.match(/^\[E(\d+)\]$/i);
    if (evidence)
      return (
        <InlineEvidence id={Number(evidence[1])} key={idx}>
          {part}
        </InlineEvidence>
      );
    if (part.startsWith('**')) return <strong key={idx}>{part.slice(2, -2)}</strong>;
    if (part.startsWith('`')) return <code key={idx}>{part.slice(1, -1)}</code>;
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
  const tableAt = lines.findIndex(
    (s, i) => i > 0 && s.includes('|') && /^\s*\|?\s*:?-{2,}:?\s*\|[ |:-]*$/.test(s),
  );
  if (tableAt > 0) {
    const cells = (s: string) =>
      s
        .trim()
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((c) => c.trim());
    const headers = cells(lines[tableAt - 1] ?? '');
    let end = tableAt + 1;
    while (lines[end]?.includes('|')) end++;
    return (
      <>
        {tableAt > 1 && renderParagraphBlock(lines.slice(0, tableAt - 1).join('\n'), false)}
        <div className="max-w-full overflow-auto rounded-lg border border-line">
          <table className="w-full text-left text-sm tabular-nums">
            <thead className="bg-surface-1">
              <tr>
                {headers.map((v, i) => (
                  <th key={i} scope="col" className="p-2 whitespace-nowrap">
                    {renderAnswerWithCitations(v)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {lines.slice(tableAt + 1, end).map((row, i) => (
                <tr key={i} className="border-t border-line">
                  {cells(row).map((v, j) => (
                    <td className="p-2" key={j}>
                      {renderAnswerWithCitations(v)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {end < lines.length && renderParagraphBlock(lines.slice(end).join('\n'), showCursor)}
      </>
    );
  }
  return (
    <div className="flex flex-col gap-1.5">
      {lines.map((line, idx) => {
        const isLast = idx === lines.length - 1;
        if (!line.trim()) return null;
        if (/^#{1,6}\s/.test(line))
          return (
            <h3 key={idx} className="font-semibold">
              {renderAnswerWithCitations(line.replace(/^#+\s+/, ''))}
            </h3>
          );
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

export function AnswerView({
  text,
  streaming,
  evidence,
  openEvidence,
}: EvidenceLinks & { text: string; streaming: boolean }) {
  const value = useMemo(() => ({ evidence, openEvidence }), [evidence, openEvidence]);
  return (
    <EvidenceContext.Provider value={value}>
      <IncrementalAnswerView text={text} streaming={streaming} />
    </EvidenceContext.Provider>
  );
}
