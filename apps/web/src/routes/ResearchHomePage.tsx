import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { UploadCloud } from 'lucide-react';
import { ResearchComposer } from '../components/ResearchComposer';
import { useShelf } from '../lib/shelf';
import { ResearchStart, Welcome } from '../components/ResearchStart';
import { useChatCitations } from '../lib/use-chat-citations';
import { CitationRecovery } from '../components/CitationRecovery';
import { ResearchTurn } from '../components/ResearchTurn';
import { SourcesRail } from '../components/SourcesRail';
import { usePaperImports } from '../lib/use-paper-imports';
import { useResearchChat } from '../lib/use-research-chat';
import { useStudioUi, type StudioTab } from '../lib/workspace-store';
import { RenderBoundary } from '../components/RenderBoundary';
import { WorkspaceDivider } from '../components/WorkspaceDivider';
import { InspectionLaunch } from '../components/ConsistencyPanel';
import type { EvidenceNote, PaperCheck } from '../lib/inspect-paper';
import { StudioPane } from './StudioPane';

interface ResearchHomePageProps {
  initialStudioTab?: StudioTab;
  initialExpanded?: boolean;
}

export function ResearchHomePage({
  initialStudioTab,
  initialExpanded = false,
}: ResearchHomePageProps) {
  const {
    studioTab,
    setStudioTab,
    studioExpanded,
    setStudioExpanded,
    openCitationInReader,
    setAuditSubTab,
    setSelectedAuditId,
  } = useStudioUi();
  const citations = useChatCitations(openCitationInReader);
  const [dragging, setDragging] = useState(false);
  const shelf = useShelf();
  const chat = useResearchChat();
  const upload = usePaperImports(chat.setAttachedCsv, () => {
    if (shelf.drawer) shelf.close();
  });
  const latestCheck = chat.turns.at(-1)?.check;
  const inReport = latestCheck?.demo && latestCheck.title === upload.original?.id;
  const file = useRef<HTMLInputElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const readingAnchor = useRef<number | null>(null);
  const caseImport = useRef(false);
  const scanDestination = useRef<'report' | 'welcome' | null>(null);
  const citationOrigin = useRef<HTMLButtonElement | null>(null);
  const [note, setNote] = useState<EvidenceNote>();
  const onNote = useCallback(
    (n: EvidenceNote) => {
      setNote(n);
      setStudioTab('viz');
    },
    [setStudioTab],
  );
  function dismissImported() {
    if (upload.busyMsg?.startsWith('已入库') || upload.busyMsg?.startsWith('已载入'))
      upload.dismiss();
  }
  function runScan(result: PaperCheck) {
    dismissImported();
    setStudioExpanded(false);
    setStudioTab(null);
    follow.current = true;
    scanDestination.current = 'report';
    chat.inspect(result);
  }
  function returnToExample() {
    if (inReport) {
      if (upload.original?.cancel) upload.original.cancel();
      else upload.dismiss();
    }
    scanDestination.current = 'welcome';
    chat.dismissExample?.();
  }
  const empty = chat.turns.length === 0;
  const attach = () => file.current?.click();
  // Import replaces the landing action. Keep keyboard users on the new
  // paper, unless they have already moved on while the PDF was parsing.
  useLayoutEffect(() => {
    if (!caseImport.current || upload.importing) return;
    caseImport.current = false;
    if (!empty || studioTab || !upload.importedId || document.activeElement !== document.body)
      return;
    scroll.current?.querySelector<HTMLButtonElement>('.scan-launch[data-demo="false"]')?.focus();
  }, [upload.importing, upload.importedId, empty, studioTab]);
  const ask = (prompt: string, source: 'composer' | 'starter' = 'composer') => {
    if (!chat.streaming && !upload.importing && prompt.trim()) {
      dismissImported();
      void chat.sendGoal(prompt, source);
    }
  };

  useEffect(() => {
    if (initialStudioTab) {
      setStudioTab(initialStudioTab);
      setStudioExpanded(initialExpanded);
    }
  }, [initialStudioTab, initialExpanded, setStudioTab, setStudioExpanded]);

  useLayoutEffect(() => {
    follow.current = true;
  }, [chat.turns.length]);
  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el || !follow.current) return;
    const latest = chat.turns.at(-1);
    readingAnchor.current = null;
    // A local response arrives as a whole list. Start with the question and E1
    // rather than jumping past them to the final card. Still follow live drafts.
    if (latest?.check || latest?.readout || latest?.comparison) {
      const last = el.querySelector('.research-turn:last-child');
      if (!last) return;
      const pane = el.getBoundingClientRect();
      let anchor = last.getBoundingClientRect().top - 14;
      // A long question can push the manual recovery action behind the composer.
      // Only move as far as the source label: evidence always stays first.
      const recovery = last.querySelector('.turn-recover');
      const readings = last.querySelector('.quick-readout');
      if (recovery && readings) {
        const fit = recovery.getBoundingClientRect().bottom + 8 - el.clientHeight;
        anchor = Math.max(anchor, Math.min(fit, readings.getBoundingClientRect().top - 8));
      }
      // Short landscape phones can fit the comparison but not both headers.
      // Keep the verdict and group selector in view, even for very tall records.
      if (
        latest.check?.explicit &&
        !latest.check.demo &&
        matchMedia('(orientation: landscape) and (max-height: 480px)').matches
      ) {
        // Never scroll past an OCR or incomplete coverage notice.
        const verdict = last.querySelector('.cons-result:first-child');
        const pair = last.querySelectorAll('.cons-grid[data-count="2"] strong');
        if (verdict && pair.length === 2) {
          const bottom = Math.max(...Array.from(pair, (n) => n.getBoundingClientRect().bottom));
          if (bottom + 8 > anchor + el.clientHeight)
            anchor = Math.max(anchor, verdict.getBoundingClientRect().top - 6);
        }
      }
      el.scrollTop += anchor - pane.top;
      // This scroll event is ours, not a reader leaving the active turn.
      if (latest.streaming && latest.readout) readingAnchor.current = el.scrollTop;
    } else if (latest?.excerpts?.length) {
      const turn = el.querySelector('.research-turn:last-child');
      if (!turn) return;
      const first = turn.querySelector('.extract');
      const top = turn.getBoundingClientRect().top;
      // On small screens or with long questions, leave the first citation reachable.
      const firstTop = first?.getBoundingClientRect().top ?? top;
      const minimum = Math.max(top - 18, firstTop - el.clientHeight + 80);
      let anchor = minimum;
      // On short screens show the source sentence behind a failed answer, not
      // just its file name. Never scroll the failure or quarantine notice away.
      const warning = turn.querySelector('.draft-review, .turn-recover');
      if (first && warning) {
        const header = turn.querySelector('.answer-head') ?? warning;
        const measures = first.querySelectorAll('.extract-measure');
        const proof = measures[1] ?? measures[0] ?? first.querySelector('.extract-text');
        if (proof) {
          const bottom = Math.min(proof.getBoundingClientRect().bottom, firstTop + 170);
          const fit = bottom + 8 - el.clientHeight;
          anchor = Math.min(Math.max(minimum, fit), header.getBoundingClientRect().top - 6);
        }
      }
      el.scrollTop += anchor - el.getBoundingClientRect().top;
    } else {
      el.scrollTop = latest ? el.scrollHeight : 0;
    }
  }, [chat.turns]);

  // Both actions replace their trigger in the DOM. Move focus only on
  // deliberate navigation, not on a streamed update or an imported result.
  useLayoutEffect(() => {
    const pane = scroll.current;
    const destination = scanDestination.current;
    if (!pane || !destination) return;
    scanDestination.current = null;
    const target =
      destination === 'report'
        ? pane.querySelector<HTMLElement>('.research-turn:last-child .consistency')
        : (pane.querySelector<HTMLElement>('.case-actions .cover-link') ??
          pane.querySelector('textarea'));
    target?.focus({ preventScroll: true });
  }, [chat.turns]);

  useLayoutEffect(() => {
    const origin = citationOrigin.current;
    if (!origin) return;
    if (studioTab !== 'reader') {
      delete origin.dataset.citationActive;
      citationOrigin.current = null;
      if (!studioTab) origin.focus({ preventScroll: true });
    }
    if (!studioTab || studioTab === 'reader') {
      const card = origin.closest<HTMLElement>(
        '.extract, .cons-grid, .manual-picked, .cons-unmatched, .quick-readout',
      );
      const pane = scroll.current;
      if (card && pane && pane.clientHeight) {
        // Keep the excerpt, its source and the selected number together if they fit.
        const region = pane.getBoundingClientRect();
        // A short screen may fit the two source buttons but not the checkboxes
        // below them. Return to the most context that fits above both quotes.
        if (!studioTab && card.matches('.cons-grid[data-count="2"]')) {
          const report = card.closest('.consistency[data-explicit="true"][data-demo="false"]');
          const sources = card.querySelectorAll('.cons-entry > button');
          if (report && sources.length === 2 && card.scrollHeight <= card.clientHeight) {
            const bottom = Math.max(
              ...Array.from(sources, (el) => el.getBoundingClientRect().bottom),
            );
            // Sticky controls occlude sources even inside the scroll viewport.
            const tools = report.querySelector('.cons-foot');
            const reserved =
              tools && getComputedStyle(tools).position === 'sticky'
                ? tools.getBoundingClientRect().height
                : 0;
            const limit = region.bottom - reserved - 4;
            const contexts = report.querySelectorAll(
              '.cons-head, .cons-coverage, .cons-result, .cons-verdict',
            );
            for (const context of [...contexts, sources.item(0)]) {
              const top = context.getBoundingClientRect().top;
              if (bottom - top > limit - region.top - 4) continue;
              if (top < region.top + 4) pane.scrollTop += top - region.top - 4;
              else if (bottom > limit) pane.scrollTop += bottom - limit;
              return;
            }
            if (reserved) {
              const target = origin.getBoundingClientRect();
              const start = region.top + 4;
              if (target.top < start || target.height > limit - start)
                pane.scrollTop += target.top - start;
              else if (target.bottom > limit) pane.scrollTop += target.bottom - limit;
              return;
            }
          }
        }
        const box = card.getBoundingClientRect();
        const gap = 58;
        if (box.height + gap + 10 <= region.height) {
          if (box.top < region.top + gap) pane.scrollTop += box.top - region.top - gap;
          else if (box.bottom > region.bottom - 10)
            pane.scrollTop += box.bottom - region.bottom + 10;
          return;
        }
        // A tall excerpt extends below the editor. Reserve the sticky picker,
        // then fit the source and the requested line, or just the line.
        if (!studioTab && card.matches('.extract')) {
          const picker = card.closest('.extracts')?.querySelector('.extract-count');
          const top = region.top + (picker?.getBoundingClientRect().height ?? 0) + 5;
          const bottom = region.bottom - 5;
          const focus = origin.getBoundingClientRect();
          const proof = origin.matches('.extract-meta')
            ? card.querySelector('.extract-measure')?.getBoundingClientRect()
            : undefined;
          const start =
            card.querySelector('.extract-meta')?.getBoundingClientRect().top ?? focus.top;
          const end = proof?.bottom ?? focus.bottom;
          const room = bottom - top;
          if (end - start > room) {
            // A distant value may be several paragraphs below its source.
            if (focus.top < top || focus.bottom > bottom)
              pane.scrollTop += focus.top - top - Math.max(0, (room - focus.height) / 2);
          } else {
            const from = end - box.top <= room ? box.top : start;
            if (from < top) pane.scrollTop += from - top;
            else if (end > bottom) pane.scrollTop += end - bottom;
          }
          return;
        }
      }
      origin.scrollIntoView?.({ block: 'nearest' });
    }
  }, [studioTab, studioExpanded]);

  const openAudit = useCallback(
    (id: string) => {
      setSelectedAuditId(id);
      setAuditSubTab('audit');
      setStudioTab('audit');
    },
    [setSelectedAuditId, setAuditSubTab, setStudioTab],
  );
  const chooseSources = useCallback(() => {
    if (!shelf.inline) return shelf.open();
    const checkbox = document.querySelector<HTMLInputElement>('.shelf .check-paper input');
    if (checkbox) checkbox.focus();
    else document.querySelector<HTMLInputElement>('.shelf input[type="search"]')?.focus();
  }, [shelf]);

  // The open report still belongs to the previous paper. Offer a separate,
  // explicit scan only for the newly imported original.
  const inspectImport =
    latestCheck &&
    latestCheck.id !== upload.importedId &&
    !chat.streaming &&
    !studioTab &&
    !shelf.drawer
      ? runScan
      : undefined;
  const composer = (
    <ResearchComposer
      inspectImport={inspectImport}
      scanAction={
        !empty && (
          <InspectionLaunch compact run={runScan} busy={upload.importing || chat.streaming} />
        )
      }
      chat={chat}
      upload={upload}
      attach={attach}
      ask={ask}
      chooseSources={chooseSources}
    />
  );
  return (
    <div className="workspace" data-split={studioTab !== null} data-expanded={studioExpanded}>
      <SourcesRail upload={upload} inspectImport={inspectImport} />
      <section
        id="conversation"
        tabIndex={-1}
        className="chat-pane"
        aria-label="科研对话区"
        data-empty={empty}
        data-excerpts={
          !!chat.turns.at(-1)?.excerpts?.length &&
          !chat.attachedCsv &&
          !upload.importing &&
          !chat.streaming
        }
        data-inspecting={
          !!latestCheck?.explicit &&
          !chat.attachedCsv &&
          (!upload.importing || !!inReport || !!upload.localPdf) &&
          !chat.streaming
        }
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault();
            setDragging(true);
          }
        }}
        onDragLeave={(e) => {
          if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)))
            setDragging(false);
        }}
        onDrop={(e) => {
          setDragging(false);
          if (!e.dataTransfer.files.length) return;
          e.preventDefault();
          void upload.handleFileUpload(e.dataTransfer.files);
        }}
      >
        {dragging && (
          <div role="status" className="drop-mask">
            <UploadCloud size={42} />
            松开以导入 PDF 或 CSV
          </div>
        )}
        <input
          hidden
          type="file"
          ref={file}
          multiple
          accept=".pdf,.csv,application/pdf,text/csv"
          onChange={(e) => {
            caseImport.current = !!document.activeElement?.matches('.case-upload');
            void upload.handleFileUpload(e.currentTarget.files);
            e.currentTarget.value = '';
          }}
        />
        <div
          className="chat-scroll"
          ref={scroll}
          onClickCapture={(event) => {
            if (!(event.target instanceof Element)) return;
            const button = event.target.closest<HTMLButtonElement>(
              '.cons-grid button, .manual-source, .repair-source, .scan-candidate, .cons-unmatched button, .cons-fetch, .cons-open-source, .quick-readout button, .cover-proof :is(.proof-read, .cover-quote-link, .case-read), .paper-fan button, button[aria-label^="打开证据 E"], .extract-measure, .answer-refs button',
            );
            if (!button) return;
            if (citationOrigin.current) delete citationOrigin.current.dataset.citationActive;
            // A reader hides the hero; an import replaces the fetch action.
            // Return focus to the matching persistent source in either case.
            const origin = button.matches('.case-read')
              ? (button.closest('.cover-proof')?.querySelector<HTMLButtonElement>('.proof-read') ??
                button)
              : button.matches('.cons-fetch')
                ? (button
                    .closest('.consistency')
                    ?.querySelector<HTMLButtonElement>('[data-fetch-target]') ?? button)
                : button;
            citationOrigin.current = origin;
            origin.dataset.citationActive = 'true';
          }}
          onScroll={(e) => {
            const el = e.currentTarget;
            if (readingAnchor.current === el.scrollTop) return;
            readingAnchor.current = null;
            follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 64;
          }}
        >
          <div className="chat-content">
            {empty ? (
              <>
                <Welcome
                  attachment={chat.attachedCsv}
                  chooseSources={chooseSources}
                  upload={upload}
                  attach={attach}
                  runScan={runScan}
                />
                {composer}
                <ResearchStart
                  ask={(prompt) => ask(prompt, 'starter')}
                  csv={!!chat.attachedCsv}
                  attach={attach}
                  chooseSources={chooseSources}
                />
              </>
            ) : (
              chat.turns.map((turn) => (
                <RenderBoundary key={turn.id} title="本轮回答">
                  <ResearchTurn
                    turn={turn}
                    upload={upload}
                    onNote={onNote}
                    onDismissExample={
                      chat.dismissExample &&
                      !studioTab &&
                      (!upload.importing || (inReport && upload.original?.cancel))
                        ? returnToExample
                        : undefined
                    }
                    onRecheck={chat.streaming || upload.importing ? undefined : chat.recheck}
                    onScan={chat.streaming ? undefined : runScan}
                    onOpenCitation={citations.open}
                    labels={citations.labels}
                    unavailable={citations.unavailable}
                    onReview={openAudit}
                    onSources={chooseSources}
                    onRestore={
                      chat.input || chat.streaming || chat.attachedCsv || !turn.restorable
                        ? undefined
                        : () => {
                            chat.setInput(turn.goal);
                            requestAnimationFrame(() =>
                              document
                                .querySelector<HTMLTextAreaElement>(
                                  '#conversation .chat-footer textarea',
                                )
                                ?.focus(),
                            );
                          }
                    }
                  />
                </RenderBoundary>
              ))
            )}
          </div>
        </div>
        {!empty && <div className="chat-footer">{composer}</div>}
      </section>
      {citations.pending && (
        <CitationRecovery
          pending={citations.pending}
          paper={citations.paper}
          restorePaper={citations.restorePaper}
          cancel={() => {
            const origin = citationOrigin.current;
            if (origin) delete origin.dataset.citationActive;
            citationOrigin.current = null;
            citations.clear();
            origin?.focus({ preventScroll: true });
          }}
          read={() => {
            if (citations.pending) openCitationInReader(citations.pending);
            citations.clear();
          }}
        />
      )}
      {studioTab && <WorkspaceDivider />}
      <StudioPane
        onScan={chat.streaming || upload.importing ? undefined : runScan}
        note={note}
        attachedCsv={chat.attachedCsv}
        setAttachedCsv={chat.setAttachedCsv}
        setInput={chat.setInput}
      />
    </div>
  );
}
