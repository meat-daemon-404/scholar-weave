import { useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronRight,
  Copy,
  Ellipsis,
  Files,
  FileText,
  Library,
  LoaderCircle,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { extractPaperMetadata, formatAcademicCitation } from '@scholarweave/research-engine';
import { useLibrary, useStudioUi, type WorkspacePaper } from '../lib/workspace-store';
import type { PaperImports } from '../lib/use-paper-imports';
import { useShelf } from './AppShell';

export function ImportNotice({ upload }: { upload: PaperImports }) {
  const { busyMsg, importing, dismiss } = upload;
  if (!busyMsg) return null;
  return (
    <div role="status" className="import-notice">
      {importing && <LoaderCircle className="animate-spin" size={15} />}
      <span>{busyMsg}</span>
      {!importing && (
        <button type="button" aria-label="关闭导入提示" onClick={dismiss}>
          <X size={15} />
        </button>
      )}
    </div>
  );
}

function PaperRow({ paper: p }: { paper: WorkspacePaper }) {
  const {
    papers,
    activePaperId,
    selectedPaperIds,
    togglePaperSelection,
    setActivePaperId,
    removePaper,
  } = useLibrary();
  const { setStudioTab, setActiveCitationTarget } = useStudioUi();
  const { drawer, close } = useShelf();
  const [more, setMore] = useState(false);
  const [feedback, setFeedback] = useState('');
  const checked = selectedPaperIds.includes(p.id);
  const title = p.title.replace(/^示例节选 · /, '');
  const demo = p.source === 'demo';
  const book = demo && !p.arxivId;
  const active = p.id === activePaperId;
  async function copy() {
    try {
      const meta = extractPaperMetadata(p.text, p.title, p.arxivId);
      await navigator.clipboard.writeText(
        formatAcademicCitation({ ...meta, year: p.year ?? meta.year }, 'bibtex'),
      );
      setFeedback('已复制');
    } catch {
      setFeedback('复制失败');
    }
  }
  return (
    <div className="paper-row" data-active={active} data-selected={checked}>
      <label className="check-paper">
        <input
          type="checkbox"
          aria-label={'纳入对话范围：' + p.title}
          checked={checked}
          onChange={() => togglePaperSelection(p.id)}
        />
        <span>{checked && <Check size={13} strokeWidth={3} />}</span>
      </label>
      <button
        className="paper-link"
        title={'精读 · ' + p.title}
        type="button"
        onClick={() => {
          setActiveCitationTarget(null);
          setActivePaperId(p.id);
          setStudioTab('reader');
          if (drawer) close();
        }}
      >
        <span className="paper-title">{title}</span>
        <span className="paper-info">
          {book ? <BookOpen size={14} /> : <FileText size={14} />}
          {demo ? (book ? '教材节选' : '示例节选') : p.hasBinary ? 'PDF 原件' : '摘要'}
          <i /> {p.pageCount} 页{p.ocrPagesRun > 0 && <span>OCR {p.ocrPagesRun} 页</span>}
        </span>
        {p.pages?.some((pg) => pg.ocrStatus === 'failed') && (
          <span className="text-xs text-danger">OCR 部分失败，可在去重面板重试</span>
        )}
      </button>
      <button
        className="icon-action paper-options"
        title="引用与移除"
        aria-label={title + ' 的更多操作'}
        aria-expanded={more}
        type="button"
        onClick={() => {
          setMore(!more);
          setFeedback('');
        }}
      >
        <Ellipsis size={17} />
      </button>
      {more && (
        <div className="paper-actions">
          <button type="button" onClick={() => void copy()}>
            <Copy size={13} />
            {feedback || '复制 BibTeX'}
          </button>
          {papers.length > 1 && (
            <button
              type="button"
              onClick={() => {
                if (demo || window.confirm('将《' + p.title + '》移至回收站？'))
                  void removePaper(p.id);
              }}
            >
              <Trash2 size={13} />
              移除
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function ShelfContents({ upload }: { upload: PaperImports }) {
  const { papers, selectedPaperIds, selectPapers, archivedPapers, restorePaper } = useLibrary();
  const { setStudioTab, setComparison } = useStudioUi();
  const { drawer, close } = useShelf();
  const {
    importing,
    handleFileUpload,
    handleQuickArxiv,
    handleKeepRecommended,
    lastDup,
    dismissDuplicate,
  } = upload;
  const input = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const visible = papers.filter((p) =>
    [p.title, p.arxivId, p.year].join(' ').toLowerCase().includes(query),
  );
  const all = visible.every((p) => selectedPaperIds.includes(p.id));
  const demo = papers[0]?.source === 'demo';
  return (
    <div className="library">
      <div className="shelf-head">
        <div className="shelf-title">
          <Library size={19} />
          <h2>文献源 ({papers.length})</h2>
          {drawer && (
            <button className="icon-action" type="button" onClick={close} aria-label="关闭">
              <X />
            </button>
          )}
        </div>
        <button
          type="button"
          disabled={importing}
          className="shelf-import"
          onClick={() => input.current?.click()}
        >
          <Plus size={18} /> 导入文献 <span>PDF / CSV</span>
        </button>
        <input
          ref={input}
          type="file"
          hidden
          accept=".pdf,.csv,application/pdf,text/csv"
          multiple
          onChange={(e) => {
            setSearch('');
            void handleFileUpload(e.target.files);
            e.target.value = '';
          }}
        />
        <div className="paper-search">
          <Search size={16} />
          <input
            aria-label="搜索文献"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索标题、年份或 arXiv ID"
          />
          {search && (
            <button type="button" aria-label="清空搜索" onClick={() => setSearch('')}>
              <X size={15} />
            </button>
          )}
        </div>
      </div>
      <div className="shelf-scroll">
        <ImportNotice upload={upload} />
        {lastDup && (
          <div className="dup-notice">
            <div className="flex justify-between gap-2">
              <strong>
                检测到同源版本（相似度 {(lastDup.match.diff.textSimilarity * 100).toFixed(0)}%）
              </strong>
              <button type="button" onClick={dismissDuplicate} aria-label="关闭重复提示">
                <X size={16} />
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="rounded-lg bg-card px-3 py-2 text-ink"
                onClick={() => {
                  setComparison([lastDup.match.existingId, lastDup.newPaperId]);
                  setStudioTab('dedup');
                  if (drawer) close();
                }}
              >
                查看差异
              </button>
              <button
                type="button"
                className="rounded-lg bg-cta px-3 py-2 text-cta-ink"
                onClick={() => void handleKeepRecommended()}
              >
                保留推荐版本
              </button>
            </div>
          </div>
        )}
        <div className="selection-row">
          <span>
            {query ? '匹配 ' + visible.length + ' 篇 · ' : ''}已选 {selectedPaperIds.length} 篇
          </span>
          {visible.length > 0 && (
            <button
              type="button"
              onClick={() =>
                selectPapers(
                  visible.map((p) => p.id),
                  !all,
                )
              }
            >
              {all ? '取消全选' : '全选'}
              {query ? '匹配项' : ''}
            </button>
          )}
        </div>
        {!selectedPaperIds.length && (
          <p className="mb-3 text-xs text-warn">本轮不检索或发送文献内容。</p>
        )}
        {visible.map((p) => (
          <PaperRow key={p.id} paper={p} />
        ))}
        {!visible.length && <p className="p-4 text-center text-sm text-ink-3">没有匹配的文献</p>}
        {archivedPapers.length > 0 && (
          <details className="shelf-archive">
            <summary>回收站 ({archivedPapers.length})</summary>
            {archivedPapers.map((p) => (
              <button type="button" key={p.id} onClick={() => void restorePaper(p.id)}>
                恢复 {p.title}
              </button>
            ))}
          </details>
        )}
        <div className="sample-papers">
          <div>
            <Files size={16} />
            <strong>Transformer 原始论文</strong>
          </div>
          {demo && <p>当前使用示例节选。导入原件后，将切换到你的文献库。</p>}
          <button
            disabled={importing}
            type="button"
            onClick={() => {
              setSearch('');
              void handleQuickArxiv('1706.03762v7', 'Attention Is All You Need (1706.03762v7)');
            }}
          >
            载入 15 页 Transformer 原件 <ArrowUpRight size={15} />
          </button>
          <button
            disabled={importing}
            type="button"
            onClick={() => {
              setSearch('');
              void handleQuickArxiv('1706.03762v1', 'Attention Is All You Need (1706.03762v1)');
            }}
          >
            载入 v1 验证去重 <ChevronRight size={15} />
          </button>
        </div>
      </div>
    </div>
  );
}

export function SourcesRail({ upload }: { upload: PaperImports }) {
  const { drawer, inline, close } = useShelf();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!drawer) return;
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, [drawer]);
  if (inline)
    return (
      <aside aria-label="文献源侧栏" className="shelf">
        <ShelfContents upload={upload} />
      </aside>
    );
  if (!drawer) return null;
  return (
    <dialog
      className="shelf-drawer"
      ref={dialog}
      aria-label="文献源列表"
      onCancel={close}
      onClick={(e) => {
        if (e.target === dialog.current) close();
      }}
    >
      <ShelfContents upload={upload} />
    </dialog>
  );
}
