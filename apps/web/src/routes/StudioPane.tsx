import type { EvidenceNote, PaperCheck } from '../lib/inspect-paper';
import {
  Activity,
  lazy,
  Suspense,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { RenderBoundary } from '../components/RenderBoundary';
import { ArrowLeft, Maximize2, Minimize2, X } from 'lucide-react';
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

function ToolBody({ name, children }: { name: StudioTab; children: ReactNode }) {
  const { setStudioTab, setStudioExpanded } = useStudioUi();
  return (
    <div className="studio-scroll" data-tool={name}>
      <div className="studio-content @container">
        <RenderBoundary
          title={STUDIO_TITLES[name]}
          onBack={() => {
            setStudioExpanded(false);
            setStudioTab(null);
          }}
        >
          <Suspense fallback={<StudioPaneSkeleton />}>{children}</Suspense>
        </RenderBoundary>
      </div>
    </div>
  );
}

// Preserve an in-progress figure, manuscript or selected graph path when
// following evidence. Unopened tools stay lazy. Hidden effects (including
// arXiv subscriptions) are suspended until the pane is visible again.
function VisitedTool({
  active,
  name,
  children,
}: {
  active: boolean;
  name: 'graph' | 'viz' | 'dedup';
  children: ReactNode;
}) {
  const [opened, setOpened] = useState(active);
  if (!opened) {
    if (!active) return null;
    setOpened(true);
  }
  return (
    <Activity mode={active ? 'visible' : 'hidden'}>
      <ToolBody name={name}>{children}</ToolBody>
    </Activity>
  );
}

interface ReaderOrigin {
  tool: 'graph' | 'dedup' | 'viz';
  label: string;
  button: HTMLButtonElement;
  expanded: boolean;
  scrollTop: number;
}

interface StudioProps {
  onScan?: (result: PaperCheck) => void;
  note?: EvidenceNote;
  attachedCsv: CsvAttachment | null;
  setAttachedCsv: (csv: CsvAttachment | null) => void;
  setInput: Dispatch<SetStateAction<string>>;
}
export function StudioPane({ onScan, note, attachedCsv, setAttachedCsv, setInput }: StudioProps) {
  const { studioTab, setStudioTab, studioExpanded, setStudioExpanded, selectedAuditId } =
    useStudioUi();
  const { papers, activePaper } = useLibrary();
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [origin, setOrigin] = useState<ReaderOrigin | null>(null);
  const returning = useRef<ReaderOrigin | null>(null);
  // A top-level tab change starts a new visit. Only explicit evidence links
  // inside the preserved tools have a path to retrace.
  if (origin && studioTab !== 'reader') setOrigin(null);

  function back() {
    if (!origin) return close();
    returning.current = origin;
    setStudioExpanded(origin.expanded);
    setStudioTab(origin.tool);
  }

  // Keep keyboard navigation in the new pane, then return to the invoking control.
  useLayoutEffect(() => {
    const current = document.activeElement;
    const previous = returning.current;
    returning.current = null;
    if (previous && previous.tool === studioTab && previous.button.isConnected) {
      const scroll = previous.button.closest<HTMLElement>('.studio-scroll');
      if (scroll) scroll.scrollTop = previous.scrollTop;
      previous.button.focus({ preventScroll: true });
      previous.button.scrollIntoView?.({ block: 'nearest' });
      if (document.activeElement === previous.button) return;
    }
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
      // A hidden panel can still own focus during this layout effect. Waiting
      // for the browser to blur it would leave keyboard users at the body.
      if (opener.current && (current === document.body || current?.closest('.studio'))) {
        const target = opener.current;
        if (target.isConnected) target.focus({ preventScroll: true });
        if (document.activeElement !== target) {
          document
            .querySelector<HTMLButtonElement>('.workspace-bar button[aria-pressed="true"]')
            ?.focus({ preventScroll: true });
        }
      }
      opener.current = null;
    }
  }, [studioTab]);

  // An excerpt can also be inserted while writing stays open in split view.
  useLayoutEffect(() => {
    const current = document.activeElement;
    if (
      studioTab === 'viz' &&
      note?.excerpt &&
      current instanceof HTMLButtonElement &&
      current.matches('.extract .note-link')
    ) {
      opener.current = current;
    }
  }, [note, studioTab]);

  // A second audit jump in split view does not switch tabs. Return to
  // that turn instead of the button that originally opened the pane.
  useLayoutEffect(() => {
    const current = document.activeElement;
    if (
      studioTab === 'audit' &&
      selectedAuditId &&
      current instanceof HTMLElement &&
      current.matches('.turn-audit, .review-jump')
    ) {
      opener.current = current;
      heading.current?.focus({ preventScroll: true });
    }
  }, [studioTab, selectedAuditId]);

  const title = !studioTab
    ? ''
    : studioTab === 'reader' && !activePaper.hasBinary
      ? activePaper.source === 'demo'
        ? '示例精读'
        : '摘要精读'
      : STUDIO_TITLES[studioTab];
  function close() {
    setStudioTab(null);
    setStudioExpanded(false);
  }
  return (
    <aside
      aria-label="科研工作台右侧面板"
      className="studio"
      hidden={!studioTab}
      data-expanded={studioExpanded}
      onClick={(event) => {
        if (
          (studioTab !== 'dedup' && studioTab !== 'graph' && studioTab !== 'viz') ||
          !(event.target instanceof Element)
        )
          return;
        const button = event.target.closest<HTMLButtonElement>('button[data-reader-return]');
        if (!button?.dataset.readerReturn) return;
        setOrigin({
          tool: studioTab,
          label: button.dataset.readerReturn,
          button,
          expanded: studioExpanded,
          scrollTop: button.closest('.studio-scroll')?.scrollTop ?? 0,
        });
      }}
      onKeyDown={(event) => {
        if (
          !origin ||
          event.key !== 'Escape' ||
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          !(event.target instanceof HTMLElement) ||
          event.target.isContentEditable ||
          event.target.closest('dialog,input,textarea,select,[role="combobox"]')
        )
          return;
        event.preventDefault();
        back();
      }}
    >
      <div className="studio-bar">
        {studioTab === 'reader' && (
          <button
            className="studio-back"
            type="button"
            onClick={back}
            aria-keyshortcuts="Escape"
            title="返回 (Esc)"
          >
            <ArrowLeft size={15} aria-hidden />
            返回{origin?.label ?? '问答'}
          </button>
        )}
        <h2 id="studio-title" ref={heading} tabIndex={-1}>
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
          aria-keyshortcuts={origin ? undefined : 'Escape'}
          title={origin ? '关闭工作台' : '关闭 (Esc)'}
          onClick={close}
        >
          <X />
        </button>
      </div>
      <VisitedTool name="graph" active={studioTab === 'graph'}>
        <LazyDiscoveryGraphPage />
      </VisitedTool>
      <VisitedTool name="viz" active={studioTab === 'viz'}>
        <LazyCopilotVizPage note={note} attachedCsv={attachedCsv} onCsvChange={setAttachedCsv} />
      </VisitedTool>
      <VisitedTool name="dedup" active={studioTab === 'dedup'}>
        <LazyIngestDedupPage
          onAsk={(paperId, page, text) => {
            const paper = papers.find((p) => p.id === paperId);
            const source = paper?.hasBinary
              ? '第 ' + page + ' 页'
              : paper?.source === 'demo'
                ? '节选 ' + page
                : '摘要';
            setInput(
              (draft) =>
                (draft.trim() ? draft + '\n\n' : '') +
                '请解释' +
                source +
                '的这行原文，并核对上下文和单位：' +
                text,
            );
            setStudioExpanded(false);
            setStudioTab(null);
          }}
        />
      </VisitedTool>
      {(studioTab === 'reader' || studioTab === 'audit') && (
        <ToolBody name={studioTab} key={studioTab}>
          {studioTab === 'reader' && <LazyReaderRagPage onScan={onScan} />}
          {studioTab === 'audit' && <LazyStudioAuditPanel />}
        </ToolBody>
      )}
    </aside>
  );
}
