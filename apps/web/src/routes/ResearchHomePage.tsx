import { useEffect, useLayoutEffect, useRef } from 'react';
import {
  ArrowUp,
  Brain,
  ChevronDown,
  Library,
  MessageSquarePlus,
  Paperclip,
  Square,
  X,
} from 'lucide-react';
import { useShelf } from '../components/AppShell';
import { ResearchStart, Welcome } from '../components/ResearchStart';
import { ResearchTurn } from '../components/ResearchTurn';
import { ImportNotice, SourcesRail } from '../components/SourcesRail';
import { usePaperImports } from '../lib/use-paper-imports';
import { useResearchChat } from '../lib/use-research-chat';
import { useLibrary, useStudioUi, type StudioTab } from '../lib/workspace-store';
import { StudioPane } from './StudioPane';

interface ResearchHomePageProps {
  initialStudioTab?: StudioTab;
  initialExpanded?: boolean;
}

export function ResearchHomePage({
  initialStudioTab,
  initialExpanded = false,
}: ResearchHomePageProps) {
  const { studioTab, setStudioTab, studioExpanded, setStudioExpanded, openCitationInReader } =
    useStudioUi();
  const { selectedPaperIds, papers } = useLibrary();
  const shelf = useShelf();
  const chat = useResearchChat();
  const upload = usePaperImports(chat.setAttachedCsv, () => {
    if (shelf.drawer) shelf.close();
  });
  const file = useRef<HTMLInputElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const citationOrigin = useRef<HTMLButtonElement | null>(null);
  const empty = chat.turns.length === 0;
  const scope = papers.filter((p) => selectedPaperIds.includes(p.id));
  const attach = () => file.current?.click();
  const ask = (prompt: string) => {
    if (!chat.streaming && !upload.importing) void chat.sendGoal(prompt);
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
    // A local response arrives as a whole list. Start with the question and E1
    // rather than jumping past them to the final card. Still follow live drafts.
    if (latest?.excerpts?.length) {
      const turn = el.querySelector('.research-turn:last-child');
      if (!turn) return;
      const first = turn.querySelector('.extract');
      const top = turn.getBoundingClientRect().top;
      // On small screens or with long questions, leave the first citation reachable.
      const firstTop = first?.getBoundingClientRect().top ?? top;
      const anchor = Math.max(top - 18, firstTop - el.clientHeight + 80);
      el.scrollTop += anchor - el.getBoundingClientRect().top;
    } else {
      el.scrollTop = latest ? el.scrollHeight : 0;
    }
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
      origin.scrollIntoView?.({ block: 'nearest' });
    }
  }, [studioTab, studioExpanded]);

  function chooseSources() {
    if (!shelf.inline) return shelf.open();
    const checkbox = document.querySelector<HTMLInputElement>(
      '.shelf .check-paper input, .shelf input[type="search"]',
    );
    if (checkbox) checkbox.focus();
    else document.querySelector<HTMLButtonElement>('.shelf-import')?.focus();
  }

  const composer = (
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
      {!shelf.inline && !shelf.drawer && <ImportNotice upload={upload} />}
      {!shelf.inline && upload.lastDup && (
        <button type="button" className="composer-scope" onClick={shelf.open}>
          发现相似文献，查看对比
        </button>
      )}
      <textarea
        rows={2}
        aria-label="输入科研目标或问题"
        value={chat.input}
        onChange={(e) => chat.setInput(e.target.value)}
        placeholder={
          chat.attachedCsv ? '询问表格数据，或核对文献中的结论…' : '提问或粘贴需要核实的结论…'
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
          <button
            className="composer-scope"
            type="button"
            onClick={chooseSources}
            title={scope.map((p) => p.title).join('\n') || '打开文献库'}
          >
            <Library size={16} /> {scope.length ? '已选 ' + scope.length + ' 篇文献' : '选择文献'}
            <ChevronDown size={14} />
          </button>
          <button
            type="button"
            disabled={upload.importing}
            onClick={attach}
            aria-label="上传 PDF 或 CSV"
            title="上传 PDF 或 CSV"
          >
            <Paperclip size={17} />
            <span>上传 PDF 或 CSV</span>
          </button>
        </div>
        <button
          type="button"
          aria-pressed={chat.enableThinking}
          onClick={() => chat.setEnableThinking((v) => !v)}
        >
          <Brain size={16} />
          深度思考
        </button>
        <button
          type="button"
          aria-pressed={chat.memoryEnabled}
          title="使用并学习历史错误，帮助核对结论"
          onClick={() => chat.setMemoryEnabled((v) => !v)}
        >
          记忆
        </button>
        {!empty && (
          <button type="button" aria-label="新对话" title="新对话" onClick={chat.reset}>
            <MessageSquarePlus size={17} />
          </button>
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
      {chat.online && (
        <p className="composer-note">联网问答会将问题、研究方向和已选文献的相关片段发送给模型。</p>
      )}
    </form>
  );

  return (
    <div className="workspace" data-split={studioTab !== null} data-expanded={studioExpanded}>
      <SourcesRail upload={upload} />
      <section
        className="chat-pane"
        aria-label="科研对话区"
        data-empty={empty}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) e.preventDefault();
        }}
        onDrop={(e) => {
          if (!e.dataTransfer.files.length) return;
          e.preventDefault();
          void upload.handleFileUpload(e.dataTransfer.files);
        }}
      >
        <input
          hidden
          type="file"
          ref={file}
          multiple
          accept=".pdf,.csv,application/pdf,text/csv"
          onChange={(e) => {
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
              '.cover-proof button, button[aria-label^="打开证据 E"], .answer-refs button',
            );
            if (!button) return;
            if (citationOrigin.current) delete citationOrigin.current.dataset.citationActive;
            citationOrigin.current = button;
            button.dataset.citationActive = 'true';
          }}
          onScroll={(e) => {
            const el = e.currentTarget;
            follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 64;
          }}
        >
          <div className="chat-content">
            {empty ? (
              <>
                <Welcome csv={!!chat.attachedCsv} />
                {composer}
                <ResearchStart ask={ask} csv={!!chat.attachedCsv} attach={attach} />
              </>
            ) : (
              chat.turns.map((turn) => (
                <ResearchTurn key={turn.id} turn={turn} onOpenCitation={openCitationInReader} />
              ))
            )}
          </div>
        </div>
        {!empty && <div className="chat-footer">{composer}</div>}
      </section>
      <StudioPane
        attachedCsv={chat.attachedCsv}
        setAttachedCsv={chat.setAttachedCsv}
        setInput={chat.setInput}
      />
    </div>
  );
}
