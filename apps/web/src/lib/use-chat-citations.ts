import { useCallback, useMemo, useState } from 'react';
import { useLibrary, type CitationTarget } from './workspace-store';
import { usePaperLabels } from './paper-labels';
import type { EvidenceRef } from '../components/AnswerView';

export type ChatCitation = CitationTarget & Partial<EvidenceRef>;

// A removed id would otherwise open the reader's default paper, even for a
// different revision with the same title. A display prefix is never an id.
export function useChatCitations(read: (target: CitationTarget) => void) {
  const { papers, archivedPapers, restorePaper } = useLibrary();
  const labels = usePaperLabels(papers);
  const [pending, setPending] = useState<ChatCitation>();
  const library = useMemo(
    () => new Map([...archivedPapers, ...papers].map((p) => [p.id, p])),
    [papers, archivedPapers],
  );
  const lookup = useCallback(
    (target: ChatCitation) => {
      const paper = library.get(target.paperId);
      return target.digest && paper?.sha256 !== target.digest ? undefined : paper;
    },
    [library],
  );
  const unavailable = useCallback(
    (source: EvidenceRef) => {
      const paper = lookup(source);
      if (!paper)
        return {
          label: source.origin === 'demo' ? '示例已移出文献库' : '原文不可用',
          archived: false,
        };
      if (paper.archived)
        return { label: source.original ? '原件在回收站' : '文献在回收站', archived: true };
    },
    [lookup],
  );
  const open = useCallback(
    (target: ChatCitation) => {
      const paper = lookup(target);
      if (paper && !paper.archived) read(target);
      else setPending(target);
    },
    [lookup, read],
  );
  return {
    open,
    labels,
    unavailable,
    pending,
    clear: () => setPending(undefined),
    paper: pending && lookup(pending),
    restorePaper,
  };
}
