import type { OutlineNode, ReaderParagraph } from '@scholarweave/research-engine';

function heading(text: string) {
  return text
    .trim()
    .replace(/^#{1,4}\s*/, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}
function withoutNumber(title: string) {
  return title.replace(/^(?:chapter\s+)?\d+(?:\.\d+)*\.?\s+/, '');
}

export function headingMatches(title: string, line: string) {
  const label = heading(title);
  const row = heading(line);
  return row === label || withoutNumber(row) === label || withoutNumber(label) === row;
}

// Bookmarks without a matching heading still have a reliable page destination.
// Every text anchor is page-scoped. Repeated chapter names must stay distinct.
export function chapterLinks(paragraphs: ReaderParagraph[], outline: OutlineNode[]) {
  const byPage = new Map<number, OutlineNode[]>();
  for (const node of outline) {
    const list = byPage.get(node.page) ?? [];
    list.push(node);
    byPage.set(node.page, list);
  }
  const byParagraph = new Map<number, Map<number, string>>();
  const byId = new Map<string, number>();
  const firstByPage = new Map<number, number>();
  let current = '';
  const atParagraph = paragraphs.map((p) => {
    const options = byPage.get(p.page);
    if (!firstByPage.has(p.page)) {
      firstByPage.set(p.page, p.index);
      const first = options?.[0];
      if (first?.id.startsWith('bookmark-')) current = first.id;
    }
    let active = current;
    if (!options) return active;
    p.text.split('\n').forEach((line, no) => {
      if (line.length > 180 || !line.trim()) return;
      const id = (
        options.find((node) => heading(node.title) === heading(line)) ??
        options.find((node) => headingMatches(node.title, line))
      )?.id;
      if (!id || byId.has(id)) return;
      byId.set(id, p.index);
      const anchors = byParagraph.get(p.index) ?? new Map<number, string>();
      if (!anchors.size) active = id;
      anchors.set(no, id);
      byParagraph.set(p.index, anchors);
      current = id;
    });
    return active;
  });
  return { byParagraph, byId, atParagraph, firstByPage };
}

// Passage tracking belongs to one open paper. Only the two chapter controls
// subscribe to it. Moving a line must not reconcile an entire textbook.
export function createReadingPosition() {
  let index = 0;
  const listeners = new Set<() => void>();
  return {
    get: () => index,
    set(next: number) {
      if (next === index) return;
      index = next;
      for (const fn of listeners) fn();
    },
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
}
export type ReadingPosition = ReturnType<typeof createReadingPosition>;

// A translated paragraph is a reading aid. Highlight only the very same
// quantity and unit on both sides, including the localized time unit.
export function correspondingMeasure(snippet: string, translation: string) {
  const quantities = /(?<![\w.+−-])(\d+(?:\.\d+)?)\s*(BLEU\b|days?\b|天)/giu;
  const source = quantities.exec(snippet);
  if (!source) return undefined;
  const kind = (unit: string) => (unit.toLowerCase() === 'bleu' ? 'score' : 'duration');
  quantities.lastIndex = 0;
  for (const match of translation.matchAll(quantities)) {
    if (match[1] === source[1] && kind(match[2]!) === kind(source[2]!)) return match[0];
  }
  return undefined;
}
