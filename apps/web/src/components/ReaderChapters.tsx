import { useSyncExternalStore, useLayoutEffect, useRef } from 'react';
import { ListTree } from 'lucide-react';
import type { WorkspacePaper } from '../lib/workspace-store';
import type { ReadingPosition, chapterLinks } from '../lib/reading-links';

interface Props {
  activePaper: WorkspacePaper;
  compact?: boolean;
  position: ReadingPosition;
  chapters: ReturnType<typeof chapterLinks>;
  viewMode: 'document' | 'bilingual';
  chosenChapter: string;
  currentPage: number;
  jumpPage: (page: number) => void;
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
  jumpPage,
  jumpHeading,
  readingLabel,
}: Props) {
  const list = useRef<HTMLDivElement>(null);
  const selected = activePaper.outline.find((item) => item.id === chosenChapter);
  const selectedIndex = selected
    ? (chapters.byId.get(selected.id) ?? chapters.firstByPage.get(selected.page))
    : undefined;
  const activeChapter = useSyncExternalStore(position.subscribe, () => {
    if (viewMode === 'document')
      return selected?.page === currentPage
        ? selected.id
        : activePaper.outline.findLast((item) => item.page <= currentPage)?.id;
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
          }}
        >
          <option value="" disabled>
            选择标题…
          </option>
          {activePaper.outline.map((item) => (
            <option key={item.id} value={item.id}>
              {item.title} · {readingLabel(item.page)}
            </option>
          ))}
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
            <span>{node.title}</span>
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
              onClick={() => jumpPage(caption.page)}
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
