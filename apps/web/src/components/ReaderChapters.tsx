import { useSyncExternalStore, useLayoutEffect, useRef } from 'react';
import { ListTree } from 'lucide-react';
import type { WorkspacePaper } from '../lib/workspace-store';
import { headingMatches, type ReadingPosition, type chapterLinks } from '../lib/reading-links';
import type { PdfPage } from '@scholarweave/research-engine';

interface Props {
  activePaper: WorkspacePaper;
  compact?: boolean;
  position: ReadingPosition;
  chapters: ReturnType<typeof chapterLinks>;
  viewMode: 'document' | 'bilingual';
  chosenChapter: string;
  currentPage: number;
  page?: PdfPage;
  lineIndex?: number;
  jumpCaption: (caption: WorkspacePaper['captions'][number]) => void;
  jumpHeading: (node: WorkspacePaper['outline'][number]) => void;
  readingLabel: (page: number) => string;
}
export function ReaderChapters({
  compact,
  activePaper,
  position,
  chapters,
  viewMode,
  chosenChapter,
  currentPage,
  page,
  lineIndex,
  jumpCaption,
  jumpHeading,
  readingLabel,
}: Props) {
  const list = useRef<HTMLDivElement>(null);
  // PDF bookmarks often omit section numbers. Match the printed heading,
  // then select the last one *above the actual line*, never the page's last.
  const rows = new Map<string, number>();
  if (page) {
    for (const item of activePaper.outline) {
      if (item.page !== currentPage) continue;
      const index = page.lines.findIndex((line) => headingMatches(item.title, line.str));
      if (index >= 0) rows.set(item.id, index);
    }
  }
  function title(item: WorkspacePaper['outline'][number]) {
    const index = rows.get(item.id);
    return index === undefined ? item.title : page?.lines[index]?.str.trim() || item.title;
  }
  const selected = activePaper.outline.find((item) => item.id === chosenChapter);
  const selectedIndex = selected
    ? (chapters.byId.get(selected.id) ?? chapters.firstByPage.get(selected.page))
    : undefined;
  const activeChapter = useSyncExternalStore(position.subscribe, () => {
    if (viewMode === 'document') {
      if (selected?.page === currentPage) return selected.id;
      const match = [...rows]
        .filter(([, row]) => row <= (lineIndex ?? 0))
        .sort((a, b) => b[1] - a[1])[0];
      if (match) return match[0];
      if (lineIndex !== undefined && rows.size) return undefined;
      return activePaper.outline.findLast((item) => item.page < currentPage)?.id;
    }
    const index = position.get();
    return selected && index === selectedIndex ? selected.id : chapters.atParagraph[index];
  });
  useLayoutEffect(() => {
    const root = list.current;
    const current = root?.querySelector<HTMLElement>('[aria-current]');
    if (!root || !current || !root.clientHeight) return;
    const bounds = root.getBoundingClientRect();
    const item = current.getBoundingClientRect();
    if (item.top < bounds.top || item.bottom > bounds.bottom)
      root.scrollTop += item.top - bounds.top - (root.clientHeight - item.height) / 2;
  }, [activeChapter]);
  const native = activePaper.outline[0]?.id.startsWith('bookmark-');
  if (compact)
    return (
      <label className="chapter-jump">
        <ListTree size={16} aria-hidden />
        {native ? 'PDF 书签' : '章节'}
        <select
          aria-label="定位章节"
          value={activeChapter ?? ''}
          onChange={(e) => {
            const node = activePaper.outline.find((item) => item.id === e.currentTarget.value);
            if (node) jumpHeading(node);
            else if (e.currentTarget.value.startsWith('caption:')) {
              const caption = activePaper.captions[Number(e.currentTarget.value.slice(8))];
              if (caption) jumpCaption(caption);
            }
          }}
        >
          <option value="" disabled>
            选择标题…
          </option>
          {activePaper.outline.map((item) => (
            <option key={item.id} value={item.id}>
              {title(item)} · {readingLabel(item.page)}
            </option>
          ))}
          {activePaper.captions.length > 0 && (
            <optgroup label="图表索引">
              {activePaper.captions.map((item, index) => (
                <option key={index} value={'caption:' + index}>
                  {item.label} · {readingLabel(item.page)} · {item.caption.slice(0, 45)}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </label>
    );
  return (
    <aside className="reader-index zhicheng-card flex min-w-0 flex-col gap-2 @min-[900px]/reader:col-span-3 @min-[1200px]/reader:col-span-2">
      <h2 className="m-0 text-sm font-bold text-ink">
        <ListTree size={16} aria-hidden />
        {native ? 'PDF 书签' : '章节目录'}
      </h2>
      {activePaper.outline.length === 0 && (
        <p className="m-0 text-xs text-ink-3">未识别到编号章节。</p>
      )}
      <div
        ref={list}
        className="flex max-h-24 @min-[900px]/reader:max-h-48 flex-col gap-1 overflow-y-auto"
      >
        {activePaper.outline.map((node) => (
          <button
            key={node.id}
            type="button"
            onClick={() => jumpHeading(node)}
            data-current={activeChapter === node.id}
            aria-current={activeChapter === node.id ? 'true' : undefined}
            className="flex justify-between gap-2 rounded-lg px-2 py-1 text-left text-xs text-ink hover:bg-bg-soft"
            style={{ paddingLeft: Math.max(0, node.level - 1) * 10 + 8 }}
          >
            <span>{title(node)}</span>
            <span className="shrink-0 text-ink-3">{readingLabel(node.page)}</span>
          </button>
        ))}
      </div>
      {activePaper.captions.length > 0 && (
        <div className="flex max-h-20 @min-[900px]/reader:max-h-40 flex-col gap-1 overflow-y-auto border-t border-line pt-2">
          <h3 className="m-0 text-xs font-bold text-ink">图表索引</h3>
          {activePaper.captions.map((caption, index) => (
            <button
              key={index}
              type="button"
              onClick={() => jumpCaption(caption)}
              className="rounded-lg px-2 py-1 text-left text-xs text-ink-2 hover:bg-bg-soft"
            >
              {caption.label} · {readingLabel(caption.page)} · {caption.caption.slice(0, 55)}
            </button>
          ))}
        </div>
      )}
    </aside>
  );
}
