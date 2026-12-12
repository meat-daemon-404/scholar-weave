import { lazy, Suspense, useLayoutEffect, useRef } from 'react';
import { Maximize2, Minimize2, X } from 'lucide-react';
import { useStudioUi, useLibrary, type StudioTab } from '../lib/workspace-store';
import type { CsvAttachment } from '../lib/use-paper-imports';

// Strict React.lazy code-splitting for all 5 collapsed-by-default Studio panes
const LazyReaderRagPage = lazy(() =>
  import('./ReaderRagPage').then((m) => ({ default: m.ReaderRagPage })),
);
const LazyIngestDedupPage = lazy(() =>
  import('./IngestDedupPage').then((m) => ({ default: m.IngestDedupPage })),
);
const LazyDiscoveryGraphPage = lazy(() =>
  import('./DiscoveryGraphPage').then((m) => ({ default: m.DiscoveryGraphPage })),
);
const LazyCopilotVizPage = lazy(() =>
  import('./CopilotVizPage').then((m) => ({ default: m.CopilotVizPage })),
);
const LazyStudioAuditPanel = lazy(() =>
  import('../components/StudioAuditPanel').then((m) => ({ default: m.StudioAuditPanel })),
);

function StudioPaneSkeleton() {
  return (
    <div className="flex flex-col gap-3 p-2" role="status">
      <span className="visually-hidden">正在加载工作台…</span>
      <div className="h-6 w-40 motion-safe:animate-pulse rounded-lg bg-surface-1" />
      <div className="h-28 w-full motion-safe:animate-pulse rounded-2xl bg-surface-1" />
      <div className="h-44 w-full motion-safe:animate-pulse rounded-2xl bg-surface-1" />
    </div>
  );
}

const STUDIO_TITLES: Record<StudioTab, string> = {
  reader: '原件精读',
  dedup: '文献去重与解析',
  graph: '引用图谱与 arXiv',
  viz: '科研制图与写作',
  audit: '审计与配置',
};

interface StudioProps {
  attachedCsv: CsvAttachment | null;
  setAttachedCsv: (csv: CsvAttachment | null) => void;
  setInput: (value: string) => void;
}
export function StudioPane({ attachedCsv, setAttachedCsv, setInput }: StudioProps) {
  const { studioTab, setStudioTab, studioExpanded, setStudioExpanded } = useStudioUi();
  const { papers, activePaper } = useLibrary();
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  // Keep keyboard navigation in the new pane, then return to the invoking control.
  useLayoutEffect(() => {
    const current = document.activeElement;
    if (studioTab) {
      if (
        current instanceof HTMLElement &&
        current !== document.body &&
        !current.closest('.studio')
      ) {
        opener.current = current;
      } else if (!opener.current?.isConnected) {
        // Opening a paper can unmount the entire library at narrower widths.
        opener.current = document.querySelector('.workspace-bar button[aria-pressed="true"]');
      }
      heading.current?.focus({ preventScroll: true });
    } else {
      if (current === document.body) opener.current?.focus({ preventScroll: true });
      opener.current = null;
    }
  }, [studioTab]);

  if (!studioTab) return null;
  const title =
    studioTab === 'reader' && !activePaper.hasBinary
      ? activePaper.source === 'demo'
        ? '示例精读'
        : '摘要精读'
      : STUDIO_TITLES[studioTab];
  function close() {
    setStudioTab(null);
    setStudioExpanded(false);
  }
  return (
    <aside aria-label="科研工作台右侧面板" className="studio" data-expanded={studioExpanded}>
      <div className="studio-bar">
        <h2 ref={heading} tabIndex={-1}>
          {title}
        </h2>
        <button
          type="button"
          className="studio-size"
          onClick={() => setStudioExpanded(!studioExpanded)}
        >
          {studioExpanded ? (
            <>
              <Minimize2 size={15} />
              还原分栏
            </>
          ) : (
            <>
              <Maximize2 size={15} />
              全宽展开
            </>
          )}
        </button>
        <button
          type="button"
          className="icon-action"
          aria-label="关闭"
          aria-keyshortcuts="Escape"
          title="关闭 (Esc)"
          onClick={close}
        >
          <X />
        </button>
      </div>
      <div className="studio-scroll" key={studioTab} data-tool={studioTab}>
        <div className="studio-content @container">
          <Suspense fallback={<StudioPaneSkeleton />}>
            {studioTab === 'reader' && <LazyReaderRagPage />}
            {studioTab === 'dedup' && (
              <LazyIngestDedupPage
                onAsk={(paperId, page, text) => {
                  const original = papers.find((p) => p.id === paperId)?.hasBinary;
                  setInput(
                    '请解释' +
                      (original ? '第 ' + page + ' 页' : '节选') +
                      '的这行原文，并核对上下文和单位：' +
                      text,
                  );
                  setStudioExpanded(false);
                  setStudioTab(null);
                }}
              />
            )}
            {studioTab === 'graph' && <LazyDiscoveryGraphPage />}
            {studioTab === 'viz' && (
              <LazyCopilotVizPage attachedCsv={attachedCsv} onCsvChange={setAttachedCsv} />
            )}
            {studioTab === 'audit' && <LazyStudioAuditPanel />}
          </Suspense>
        </div>
      </div>
    </aside>
  );
}
