import type { OutlineNode } from '@scholarweave/research-engine';

interface Bookmark {
  title: string;
  dest: string | unknown[] | null;
  items?: Bookmark[];
}

interface OutlineSource {
  getOutline(): Promise<Bookmark[] | null>;
  getDestination(name: string): Promise<unknown[] | null>;
  getPageIndex(ref: { num: number; gen: number }): Promise<number>;
}

// Only local page destinations are navigable. A broken bookmark must not
// prevent a textbook from opening, or execute any associated PDF action.
export async function pdfOutline(doc: OutlineSource, pageLimit: number): Promise<OutlineNode[]> {
  if (typeof doc.getOutline !== 'function') return [];
  const roots = await doc.getOutline().catch(() => null);
  if (!roots?.length) return [];

  const items: { item: Bookmark; level: OutlineNode['level'] }[] = [];
  const pending: typeof items = roots
    .slice(0, 3000)
    .reverse()
    .map((item) => ({ item, level: 1 }));
  while (pending.length && items.length < 3000) {
    const entry = pending.pop()!;
    items.push(entry);
    const children = entry.item.items;
    if (!Array.isArray(children)) continue;
    for (let i = Math.min(children.length, 3000 - items.length) - 1; i >= 0; i--) {
      const child = children[i];
      if (child) pending.push({ item: child, level: entry.level === 1 ? 2 : 3 });
    }
  }
  const pages = new Map<string, Promise<number>>();
  async function resolve(dest: Bookmark['dest']) {
    const target = typeof dest === 'string' ? await doc.getDestination(dest) : dest;
    const first: unknown = target?.[0];
    // PDF.js uses zero-based page indices for both explicit and named targets.
    if (typeof first === 'number' && Number.isInteger(first)) return first + 1;
    if (!first || typeof first !== 'object' || !('num' in first) || !('gen' in first)) return 0;
    const { num, gen } = first;
    if (typeof num !== 'number' || typeof gen !== 'number') return 0;
    const key = num + ':' + gen;
    let request = pages.get(key);
    if (!request) {
      request = doc.getPageIndex({ num, gen });
      pages.set(key, request);
    }
    return (await request) + 1;
  }
  const outline: OutlineNode[] = [];
  const seen = new Set<string>();
  // Limit the number of simultaneous messages to the PDF.js worker.
  for (let start = 0; start < items.length; start += 16) {
    const batch = items.slice(start, start + 16);
    const numbers = await Promise.all(batch.map(({ item }) => resolve(item.dest).catch(() => 0)));
    batch.forEach(({ item, level }, index) => {
      const title = typeof item.title === 'string' ? item.title.replace(/\s+/g, ' ').trim() : '';
      const page = numbers[index] ?? 0;
      if (!title || !Number.isInteger(page) || page < 1 || page > pageLimit) return;
      const key = page + ':' + title;
      if (seen.has(key)) return;
      seen.add(key);
      outline.push({ id: 'bookmark-' + outline.length, title, level, page });
    });
  }
  return outline;
}
