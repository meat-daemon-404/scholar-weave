import type { CitationGraphResult } from '@scholarweave/research-engine';

// Shortest paths can be traversed in either direction. Never change a
// paper's citation direction just to make the route read left to right.
export function citationHops(path: string[] | null, edges: CitationGraphResult['edges']) {
  if (!path || path.length < 2) return [];
  const adjacency = new Map<string, Set<string>>();
  for (const { source, target } of edges) {
    let targets = adjacency.get(source);
    if (!targets) adjacency.set(source, (targets = new Set()));
    targets.add(target);
  }
  return path.slice(1).map((to, i) => {
    const from = path[i]!;
    const forward = !!adjacency.get(from)?.has(to);
    const reverse = !!adjacency.get(to)?.has(from);
    return {
      from,
      to,
      forward,
      reverse,
      arrow: forward ? (reverse ? '↔' : '→') : reverse ? '←' : '',
    };
  });
}

export type CitationHop = ReturnType<typeof citationHops>[number];
