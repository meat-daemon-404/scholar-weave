import {
  searchChunks,
  type HierarchicalChunk,
  type RagSearchHit,
} from '@scholarweave/research-engine';
import type { WorkspacePaper } from './workspace-store';

// A request to compare the abstract with a table is not an abstract-only request.
export function requestedScope(query: string) {
  const abstract =
    /(?:只|仅|限于|根据|依据|按照|基于|引用|参照|检索|参考|阅读|从|见|看)\s*(?:(?:该|本文|本篇|这篇)?(?:论文|文献|文章)?的?)\s*(?:摘要|abstract)|(?:摘要|abstract)\s*(?:中|里|部分|only)|(?:only|from|based on)\s+(?:the\s+)?abstract\b/i.test(
      query,
    );
  const pages = Array.from(
    new Set(
      Array.from(query.matchAll(/(?:第\s*(\d{1,4})\s*页|\b(?:page|p\.)\s*(\d{1,4})\b)/gi), (m) =>
        Number(m[1] ?? m[2]),
      ),
    ),
  );
  for (const range of query.matchAll(
    /第\s*(\d{1,4})\s*(?:页\s*)?([-到至~–、和与])\s*第?\s*(\d{1,4})\s*页/g,
  )) {
    const a = Number(range[1]),
      b = Number(range[3]);
    pages.push(a, b);
    if (!/[、和与]/.test(range[2]!))
      for (let i = Math.min(a, b) + 1; i < Math.max(a, b); i++) pages.push(i);
  }
  const unique = [...new Set(pages)].sort((a, b) => a - b);
  const pageLabel =
    unique.length > 6 ? unique.slice(0, 3).join('、') + ' 等 ' + unique.length : unique.join('、');
  const restrictAbstract =
    (abstract || (unique.length > 0 && /页\s*(?:abstract|摘要)/i.test(query))) &&
    !/(?:摘要|abstract)\s*(?:中|里|部分)?\s*[和与及、]|(?:正文|结果|表\s*\d+)\s*[和与及、]\s*摘要/i.test(
      query,
    );
  if (!restrictAbstract && !unique.length) return;
  return {
    pages: new Set(unique),
    abstract: restrictAbstract,
    label: [unique.length ? '第 ' + pageLabel + ' 页' : '', restrictAbstract ? '摘要' : '']
      .filter(Boolean)
      .join(' · '),
  };
}

function abstractLines(text: string) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) =>
    /^\s*(?:abstract\b|摘\s*要)(?:\s*$|\s*[:：.—–-]|\s+\S)/i.test(l),
  );
  if (start < 0) return '';
  const body = [lines[start]!.replace(/^\s*(?:abstract\b|摘\s*要)\s*[:：.—–-]?\s*/i, '')];
  for (const line of lines.slice(start + 1)) {
    if (
      /^\s*(?:[*∗†‡]|(?:\d{1,2}(?:\.\d+)*[.)]?\s+)?(?:introduction|background|methods?|results?|discussion|conclusions?|references|key\s*words?|index terms|acknowledg(?:e)?ments?)\b|(?:\d+[.、]?\s*)?(?:关键词|关键字|引言|前言|绪论|研究方法|参考文献)|(?:Table|Figure|表|图)\s*\d+|\d{1,2}\.?\s+[A-Z][a-z]+(?:\s+[A-Za-z]+){0,6}\s*$)/i.test(
        line,
      )
    )
      break;
    // PDF extraction can merge a rotated arXiv margin stamp with a line.
    // Keep the adjoining words, but do not rank version/date as research claims.
    body.push(
      line.replace(
        /^\s*arXiv:\d{4}\.\d{4,5}v\d+\s*\[[^\]]{1,32}\]\s+\d{1,2}\s+[a-z]{3}\s+\d{4}\s*/i,
        '',
      ),
    );
  }
  return body.join('\n').trim();
}

// Slice native page text before ranking. Overlapping library chunks could
// otherwise leak a neighbouring section through the agent's read-page tool.
export function scopedEvidence(
  scope: NonNullable<ReturnType<typeof requestedScope>>,
  query: string,
  papers: WorkspacePaper[],
) {
  const hits: RagSearchHit[][] = [];
  for (const p of papers) {
    if (!p.hasBinary) continue;
    const chunks: HierarchicalChunk[] = [];
    for (const page of p.pages ?? []) {
      if (scope.pages.size && !scope.pages.has(page.num)) continue;
      const body = scope.abstract ? abstractLines(page.text) : page.text.trim();
      if (!body) continue;
      for (let start = 0; start < body.length && chunks.length < 100;) {
        let end = Math.min(start + 1100, body.length);
        if (scope.abstract && end < body.length) {
          const boundary = Math.max(
            body.lastIndexOf('. ', end - 2),
            body.lastIndexOf('。', end - 1),
          );
          if (boundary > start + 450) end = boundary + 1;
        }
        const text = body.slice(start, end).trim();
        chunks.push({
          id: p.id + ':scoped:' + page.num + ':' + start,
          paperId: p.id,
          section: scope.label,
          chapter: scope.label,
          pageStart: page.num,
          pageEnd: page.num,
          chunkIndex: chunks.length,
          hasMath: false,
          text,
        });
        if (end >= body.length) break;
        start = scope.abstract ? end : end - 140;
      }
      if (scope.abstract) break;
    }
    if (!chunks.length) continue;
    // Keep a short abstract in reading order, so a small tail fragment cannot
    // outrank the definition at the beginning based on term frequency alone.
    const ranked =
      scope.abstract && chunks.length <= 5 ? [] : searchChunks(chunks, query, { topK: 5 });
    const remainder = chunks
      .filter((c) => !ranked.some((r) => r.chunk.id === c.id))
      .map((chunk) => ({ chunk, score: 0, matchedTerms: [] }));
    const sorted = [...ranked, ...remainder];
    const covered = new Set<number>();
    const distinct = sorted.filter((h) => {
      if (covered.has(h.chunk.pageStart)) return false;
      covered.add(h.chunk.pageStart);
      return true;
    });
    hits.push([...new Set([...distinct, ...sorted])].slice(0, 5));
  }
  const selected = Array.from({ length: 5 }, (_, i) =>
    hits.flatMap((group) => (group[i] ? [group[i]!] : [])),
  )
    .flat()
    .slice(0, 5);
  return {
    hits: selected,
    trace:
      '限定检索 · ' +
      scope.label +
      '。仅使用已选原件，命中 ' +
      new Set(selected.map((h) => h.chunk.paperId)).size +
      ' / ' +
      papers.length +
      ' 篇，未补入其他章节或外部来源。',
  };
}
