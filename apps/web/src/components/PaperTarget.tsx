import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ArrowRight, ScanSearch, X } from 'lucide-react';
import { useLibrary, type WorkspacePaper } from '../lib/workspace-store';
import { checkPaper, type PaperCheck } from '../lib/inspect-paper';
import './paper-target.css';

// The question scope may contain several documents. A consistency scan always belongs to one.
export function PaperTarget({
  paper,
  papers,
  busy,
  run,
}: {
  paper: WorkspacePaper;
  papers: WorkspacePaper[];
  busy: boolean;
  run?: (check: PaperCheck) => void;
}) {
  const { setActivePaperId } = useLibrary();
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const label = run ? '选择论文检测内部矛盾' : '切换当前论文';
  const titleCounts = new Map<string, number>();
  if (open)
    for (const item of papers) titleCounts.set(item.title, (titleCounts.get(item.title) ?? 0) + 1);
  const index = papers.findIndex((p) => p.id === paper.id);
  function choose(item: WorkspacePaper) {
    if (busy) return;
    const check = run && checkPaper(item);
    if (run && !check) return;
    dialog.current?.close();
    if (item.id !== paper.id) setActivePaperId(item.id);
    if (run && check) run(check);
    else if (item.id !== paper.id) {
      // The paper cover is keyed by paper id and the old trigger has been unmounted.
      requestAnimationFrame(() =>
        document
          .querySelector<HTMLButtonElement>('.paper-cover .scan-target')
          ?.focus({ preventScroll: true }),
      );
    }
  }
  return (
    <>
      <button
        type="button"
        className={run ? 'scan-short scan-target' : 'scan-target'}
        aria-label={label}
        aria-haspopup="dialog"
        title={label + ' · ' + paper.title}
        disabled={busy}
        onClick={() => {
          setOpen(true);
          dialog.current?.showModal();
        }}
      >
        {run ? (
          <>
            <ScanSearch size={17} aria-hidden />
            <span>选篇检测</span>
          </>
        ) : (
          <>
            切换论文 {index + 1}/{papers.length}
          </>
        )}
        <ChevronDown size={13} aria-hidden />
      </button>
      {createPortal(
        <dialog
          ref={dialog}
          className="paper-target-dialog"
          onClose={() => setOpen(false)}
          aria-label={label}
        >
          <header>
            <h2>{run ? '检测哪篇论文？' : '切换当前论文'}</h2>
            <button type="button" aria-label="关闭论文选择" onClick={() => dialog.current?.close()}>
              <X size={18} />
            </button>
          </header>
          <p>{run ? '选择一篇，立即在本机检测。' : '切换预览和单篇检测对象。'}问答范围不变。</p>
          <ol>
            {open &&
              papers.map((item, i) => {
                const active = item.id === paper.id;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      disabled={busy}
                      aria-current={active ? 'true' : undefined}
                      onClick={() => choose(item)}
                    >
                      <small>
                        {i + 1} ·{' '}
                        {item.source === 'demo'
                          ? '示例节选'
                          : 'PDF 原件 · ' + item.pageCount + ' 页'}
                        {item.sha256 &&
                          (titleCounts.get(item.title) ?? 0) > 1 &&
                          ' · ' + item.sha256.slice(0, 8)}
                        {active && <b>当前</b>}
                      </small>
                      <strong>{item.title}</strong>
                      <ArrowRight size={16} aria-hidden />
                    </button>
                  </li>
                );
              })}
          </ol>
        </dialog>,
        document.body,
      )}
    </>
  );
}
