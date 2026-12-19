import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  Brain,
  ChevronDown,
  CornerDownLeft,
  Library,
  MessageSquarePlus,
  Paperclip,
  Square,
  X,
  Layers,
  LockKeyhole,
} from 'lucide-react';
import { useShelf } from '../lib/shelf';
import { ImportNotice } from './SourcesRail';
import { useLibrary } from '../lib/workspace-store';
import type { ResearchChat } from '../lib/use-research-chat';
import type { PaperCheck } from '../lib/inspect-paper';
import type { PaperImports } from '../lib/use-paper-imports';

interface ComposerProps {
  scanAction?: ReactNode;
  inspectImport?: (check: PaperCheck) => void;
  chat: ResearchChat;
  upload: PaperImports;
  attach: () => void;
  ask: (prompt: string) => void;
  chooseSources: () => void;
}

function SourcePicker({ chooseSources }: { chooseSources: () => void }) {
  const { papers, selectedPaperIds, togglePaperSelection, selectPapers } = useLibrary();
  const scope = papers.filter((p) => selectedPaperIds.includes(p.id));
  const shelf = useShelf();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  // The footer scrolls when the draft is long. Use the top layer so the picker
  // remains fully accessible even if there is only space above the input.
  useLayoutEffect(() => {
    const el = panel.current;
    const anchor = trigger.current;
    if (!open || !el || !anchor) return;
    function align() {
      if (!el || !anchor) return;
      const rect = anchor.getBoundingClientRect();
      const above = rect.top > window.innerHeight - rect.bottom;
      el.style.left =
        Math.max(12, Math.min(rect.left, window.innerWidth - el.offsetWidth - 12)) + 'px';
      el.style.top = above ? 'auto' : rect.bottom + 8 + 'px';
      el.style.bottom = above ? window.innerHeight - rect.top + 8 + 'px' : 'auto';
      el.style.maxHeight =
        Math.min(340, Math.max(rect.top, window.innerHeight - rect.bottom) - 20) + 'px';
    }
    el.showPopover();
    align();
    const observer = new ResizeObserver(align);
    observer.observe(anchor);
    window.addEventListener('resize', align);
    document.addEventListener('scroll', align, true);
    return () => {
      observer.disconnect();
      document.removeEventListener('scroll', align, true);
      window.removeEventListener('resize', align);
      if (el.isConnected) el.hidePopover();
    };
  }, [open]);
  useLayoutEffect(() => {
    if (!open) return;
    const dismiss = (e: Event) => {
      if (
        e.target instanceof Node &&
        !panel.current?.contains(e.target) &&
        !trigger.current?.contains(e.target)
      )
        setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  const label = scope.length ? '已选 ' + scope.length + ' 篇文献' : '选择文献';
  return (
    <div className="source-picker">
      <button
        type="button"
        className="composer-scope"
        ref={trigger}
        title={scope.map((p) => p.title).join('\n') || '打开文献库'}
        aria-expanded={open}
        aria-label={label}
        onClick={() => {
          if (!shelf.inline || typeof HTMLElement.prototype.showPopover !== 'function') {
            chooseSources();
            return;
          }
          setOpen(!open);
        }}
      >
        <Library size={16} />
        <span className="scope-long">
          {scope.length ? '问答 · ' + scope.length + ' 篇' : label}
        </span>
        <span className="scope-short">{scope.length} 篇</span>
        <ChevronDown size={14} />
      </button>
      {open && (
        <div
          className="scope-menu"
          ref={panel}
          popover="manual"
          role="group"
          aria-label="选择问答文献"
        >
          <div>
            <strong>提问范围</strong>
            <button
              type="button"
              onClick={() =>
                selectPapers(
                  papers.map((p) => p.id),
                  scope.length !== papers.length,
                )
              }
            >
              {scope.length === papers.length ? '清空选择' : '选择全部'}
            </button>
          </div>
          {papers.map((p) => (
            <label key={p.id}>
              <input
                type="checkbox"
                checked={selectedPaperIds.includes(p.id)}
                onChange={() => togglePaperSelection(p.id)}
              />
              {p.title}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

export function ResearchComposer({
  chat,
  upload,
  attach,
  ask,
  chooseSources,
  scanAction,
  inspectImport,
}: ComposerProps) {
  const shelf = useShelf();
  const empty = !chat.turns.length;
  const { activePaper } = useLibrary();
  const check = chat.turns.at(-1)?.check;
  // The attachment chip or matched example already shows the successful import.
  // Keep the announcement audible without displacing the review controls.
  const announcedInContext =
    !upload.importing &&
    ((chat.attachedCsv && upload.busyMsg === '已添加表格 ' + chat.attachedCsv.name) ||
      (check?.demo &&
        activePaper.hasBinary &&
        activePaper.arxivId === check.title &&
        upload.busyMsg === '已载入 ' + activePaper.pageCount + ' 页真实原件'));
  return (
    <form
      className="composer"
      onSubmit={(event) => {
        event.preventDefault();
        ask(chat.input);
      }}
    >
      {chat.attachedCsv && (
        <button
          type="button"
          className="composer-scope max-w-full"
          aria-label="移除 CSV 附件"
          onClick={() => {
            chat.setAttachedCsv(null);
            upload.dismiss();
          }}
        >
          <span className="truncate">{chat.attachedCsv.name}</span>
          <X size={14} />
        </button>
      )}
      {!shelf.inline && (upload.busyMsg || upload.lastDup) && (
        <div className="composer-imports">
          {!shelf.drawer &&
            !(check?.demo && check.title === upload.original?.id && check.groups.length) &&
            (announcedInContext ? (
              <span className="sr-only" role="status">
                {upload.busyMsg}
              </span>
            ) : (
              <ImportNotice upload={upload} chooseFiles={attach} inspectImport={inspectImport} />
            ))}
          {upload.lastDup && !upload.similarReceipt && (
            <button
              type="button"
              data-compare-import
              className="composer-scope composer-compare"
              aria-label="发现相似文献，查看对比"
              onClick={upload.openComparison}
            >
              {upload.batch ? '相似对比' : '发现相似文献，查看对比'}
            </button>
          )}
        </div>
      )}
      <textarea
        rows={empty ? 2 : 1}
        aria-label="输入科研目标或问题"
        value={chat.input}
        onChange={(e) => chat.setInput(e.target.value)}
        autoComplete="off"
        placeholder={
          chat.attachedCsv
            ? '询问表格数据，或核对文献中的结论…'
            : empty
              ? '向文献提问，或粘贴待核实的结论…'
              : '继续追问，或核对新的结论…'
        }
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
            e.preventDefault();
            ask(chat.input);
          }
        }}
      />
      <div className="composer-tools">
        <div className="composer-sources">
          <SourcePicker chooseSources={chooseSources} />
          <button
            type="button"
            data-pdf-trigger
            disabled={upload.importing && !upload.localPdf}
            aria-disabled={upload.importing}
            onClick={upload.importing ? undefined : attach}
            aria-label="上传 PDF 或 CSV"
            title="上传 PDF 或 CSV"
          >
            <Paperclip size={18} />
          </button>
        </div>
        <button
          type="button"
          aria-label="深度思考"
          title={chat.online ? '请求模型进行深度思考' : '深度思考偏好在使用联网模型时生效'}
          aria-pressed={chat.enableThinking}
          onClick={() => chat.setEnableThinking((v) => !v)}
        >
          <Brain size={16} />
          <span>深度思考</span>
        </button>
        <button
          type="button"
          aria-label="记忆"
          aria-pressed={chat.memoryEnabled}
          title="使用并学习历史错误，帮助核对结论"
          onClick={() => chat.setMemoryEnabled((v) => !v)}
        >
          <Layers size={16} />
          <span>记忆</span>
        </button>
        {scanAction}
        {!empty && (
          <button type="button" aria-label="新对话" title="新对话" onClick={chat.reset}>
            <MessageSquarePlus size={17} />
          </button>
        )}
        <span className="composer-spacer" />
        {empty && !chat.streaming && (
          <span className="enter-hint">
            <CornerDownLeft size={14} /> 发送
          </span>
        )}
        {chat.streaming ? (
          <button
            className="send-button"
            key="stop"
            type="button"
            aria-label="停止生成"
            title="停止生成"
            onClick={chat.stop}
          >
            <Square size={15} fill="currentColor" />
          </button>
        ) : (
          <button
            className="send-button"
            key="send"
            type="submit"
            aria-label="发送"
            disabled={!chat.input.trim() || upload.importing}
          >
            <ArrowUp size={20} />
          </button>
        )}
      </div>
      <p className="composer-note">
        <LockKeyhole size={13} />
        {chat.cooling
          ? chat.cooling + ' 等待期间仅检索本地证据。'
          : chat.online
            ? '联网会发送问题、研究方向及所选文献片段。'
            : '当前在本地检索，提问不会发送给模型。'}
      </p>
    </form>
  );
}
