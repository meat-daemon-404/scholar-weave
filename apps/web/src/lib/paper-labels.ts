import { useMemo } from 'react';
import type { WorkspacePaper } from './workspace-store';

// Use the same visible prefix in the picker, report, reader and writing tools.
// These are only visual cues; all evidence and citations retain their original id and full digest.
export function usePaperLabels(papers: readonly WorkspacePaper[]) {
  return useMemo(() => {
    const groups = new Map<string, WorkspacePaper[]>();
    for (const paper of papers) {
      if (!paper.hasBinary || !paper.sha256 || paper.source === 'demo') continue;
      const prefix = paper.title
        .normalize('NFKC')
        .trim()
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .slice(0, 16);
      for (const key of [prefix, paper.arxivId && 'arxiv:' + paper.arxivId]) {
        if (!key) continue;
        const group = groups.get(key) ?? [];
        group.push(paper);
        groups.set(key, group);
      }
    }
    const labels = new Map<string, string>();
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      const digests = new Set(group.map((item) => item.sha256!));
      let length = 8;
      while (
        length < 64 &&
        new Set(Array.from(digests, (d) => d.slice(0, length))).size < digests.size
      )
        length += 4;
      for (const item of group)
        labels.set(
          item.id,
          item.sha256!.slice(0, Math.max(length, labels.get(item.id)?.length ?? 0)),
        );
    }
    return labels;
  }, [papers]);
}

export function paperLabel(labels: ReadonlyMap<string, string>, id: string, title: string) {
  const hash = labels.get(id);
  return hash ? '#' + hash + ' · ' + title : title;
}
