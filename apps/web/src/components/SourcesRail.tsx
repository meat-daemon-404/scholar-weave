import { BatchReceipt } from './BatchReceipt';
import { paperLabel, usePaperLabels } from '../lib/paper-labels';
import { checkPaper, type PaperCheck } from '../lib/inspect-paper';
import { useLayoutEffect, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Ellipsis,
  Files,
  FileText,
  Library,
  LoaderCircle,
  Upload,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  DEMO_PAPER_V7,
  getGraphPaperMetadata,
  extractPaperMetadata,
  formatAcademicCitation,
} from '@scholarweave/research-engine';
import { useLibrary, useStudioUi, type WorkspacePaper } from '../lib/workspace-store';
import type { PaperImports } from '../lib/use-paper-imports';
import { useShelf } from '../lib/shelf';

const searchMetadata = new WeakMap<WorkspacePaper, string[]>();
function searchKey(p: WorkspacePaper) {
  let key = searchMetadata.get(p);
  if (!key) {
    const info = p.source === 'demo' || !p.text ? undefined : getGraphPaperMetadata(p);
    key = [
      p.title,
      p.arxivId,
      p.year,
      info?.bibliographicTitle,
      ...(info?.aliases ?? []),
      ...(info?.authors ?? []),
    ]
      .map((x) => String(x ?? '').toLowerCase())
      .filter(Boolean);
    searchMetadata.set(p, key);
  }
  return key;
}
function ReceiptTitle({ message, compact }: { message: string; compact: boolean }) {
  const [expanded, setExpanded] = useState(false);
  if (!compact && message.length <= 24) return <span>{message}</span>;
  return (
    <button
      type="button"
      className="receipt-title"
      aria-expanded={expanded}
      title={expanded ? '收起文件名' : '展开完整文件名'}
      onClick={() => setExpanded(!expanded)}
    >
      <span>{message}</span>
      <ChevronDown size={14} aria-hidden />
    </button>
  );
}

type ImportProps = { upload: PaperImports; inspectImport?: (check: PaperCheck) => void };
export function ImportNotice({
  upload,
  chooseFiles,
  inspectImport,
}: ImportProps & { chooseFiles: () => void }) {
  const { busyMsg, importing, dismiss } = upload;
  const { inline, drawer } = useShelf();
  const { activePaper, selectedPaperIds, papers } = useLibrary();
  const labels = usePaperLabels(papers);
  const canInspect =
    inspectImport &&
    activePaper.id === upload.importedId &&
    activePaper.hasBinary &&
    activePaper.pages?.length &&
    selectedPaperIds.includes(activePaper.id);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const scan = useRef<HTMLButtonElement>(null);
  const notice = useRef<HTMLDivElement>(null);
  const wasComparing = useRef(false);
  useLayoutEffect(() => {
    if (wasComparing.current && upload.archiveReceipt && document.activeElement === document.body) {
      notice.current?.querySelector<HTMLButtonElement>('.receipt-title')?.focus();
    }
    wasComparing.current = !!upload.lastDup;
  }, [upload.lastDup, upload.archiveReceipt]);
  // A native disabled button loses focus before the file can be cancelled.
  // Follow only the initiating control, never a draft edited while waiting.
  useLayoutEffect(() => {
    const current = document.activeElement;
    if (
      upload.localPdf &&
      current instanceof HTMLButtonElement &&
      current.hasAttribute('data-pdf-trigger')
    ) {
      trigger.current = current;
      cancel.current?.focus();
    } else if (trigger.current && (current === document.body || current === trigger.current)) {
      const compare =
        upload.lastDup && document.querySelector<HTMLButtonElement>('[data-compare-import]');
      (compare ?? scan.current ?? trigger.current).focus();
    }
    if (!upload.localPdf) trigger.current = null;
  }, [upload.localPdf, upload.lastDup]);
  if (!busyMsg) return null;
  if (upload.batch)
    return (
      <BatchReceipt
        batch={upload.batch}
        busyMsg={busyMsg}
        dismiss={dismiss}
        chooseFiles={chooseFiles}
      />
    );
  // A cleanly parsed similar PDF is not a clean receipt. Lead to the
  // version comparison, never a single-paper scan or an automatic merge.
  if (!inline && !drawer && upload.similarReceipt && upload.lastDup) {
    const id = upload.lastDup.newPaperId;
    return (
      <div role="status" className="import-notice import-receipt similar-receipt">
        <ReceiptTitle key={id} message={paperLabel(labels, id, busyMsg)} compact />
        <button
          type="button"
          data-compare-import
          className="receipt-scan"
          aria-label="发现相似文献，查看对比"
          onClick={upload.openComparison}
        >
          相似对比
        </button>
        <button
          type="button"
          aria-label="关闭相似提示，保留两份"
          onClick={() => {
            upload.dismissDuplicate();
            dismiss();
          }}
        >
          <X size={15} />
        </button>
      </div>
    );
  }
  if (upload.importedId || upload.archiveReceipt) {
    const label = paperLabel(labels, activePaper.id, activePaper.title);
    return (
      <div
        role="status"
        className="import-notice import-receipt"
        ref={notice}
        data-archive={upload.archiveReceipt}
      >
        <Check size={16} aria-hidden />
        <ReceiptTitle key={busyMsg} message={busyMsg} compact={!!canInspect} />
        {canInspect ? (
          <button
            type="button"
            ref={scan}
            className="receipt-scan"
            aria-label={'检测新论文：' + label}
            title="在本机检测这篇论文，保留此前的报告"
            onClick={() => {
              const check = checkPaper(activePaper);
              if (check) inspectImport(check);
            }}
          >
            检测新论文
          </button>
        ) : null}
        <button type="button" aria-label="关闭导入提示" onClick={dismiss}>
          <X size={15} />
        </button>
      </div>
    );
  }
  const progress = importing && busyMsg.match(/(?:第|OCR) (\d+) \/ (\d+) (?:页|·)/);
  return (
    <div role="status" className="import-notice" data-local={!!upload.localPdf}>
      {importing && <LoaderCircle className="animate-spin" size={15} />}
      <span>
        {busyMsg}
        {progress && (
          <progress
            aria-label={busyMsg.startsWith('OCR') ? '文字识别进度' : 'PDF 解析进度'}
            value={Number(progress[1])}
            max={Number(progress[2])}
          />
        )}
      </span>
      {upload.localPdf?.cancel && (
        <button
          ref={cancel}
          type="button"
          aria-label="取消本地 PDF 导入"
          onClick={upload.localPdf.cancel}
        >
          取消
        </button>
      )}
      {upload.original?.cancel && (
        <button type="button" aria-label="取消载入文献" onClick={upload.original.cancel}>
          <X size={16} />
        </button>
      )}
      {!importing && (
        <button type="button" aria-label="关闭导入提示" onClick={dismiss}>
          <X size={15} />
        </button>
      )}
    </div>
  );
}

function PaperRow({
  paper: p,
  labels,
}: {
  paper: WorkspacePaper;
  labels: ReadonlyMap<string, string>;
}) {
  const {
    papers,
    activePaperId,
    selectedPaperIds,
    togglePaperSelection,
    setActivePaperId,
    removePaper,
  } = useLibrary();
  const { setStudioTab, setActiveCitationTarget, setStudioExpanded } = useStudioUi();
  const { drawer, close } = useShelf();
  const [more, setMore] = useState(false);
  const [feedback, setFeedback] = useState('');
  const checked = selectedPaperIds.includes(p.id);
  const plain = p.title.replace(/^示例节选 · /, '');
  const title = paperLabel(labels, p.id, plain);
  const version = p.arxivId?.match(/v\d+$/)?.[0];
  const demo = p.source === 'demo';
  const book = demo && !p.arxivId;
  const display = demo ? plain.replace(/\s+\((?:v\d+|541p 教材节选)\)$/, '') : plain;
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
          aria-label={'纳入对话范围：' + paperLabel(labels, p.id, p.title)}
          checked={checked}
          onChange={() => togglePaperSelection(p.id)}
        />
        <span>{checked && <Check size={13} strokeWidth={3} />}</span>
      </label>
      <button
        className="paper-link"
        title={'精读 · ' + title}
        type="button"
        onClick={() => {
          setActiveCitationTarget(null);
          setActivePaperId(p.id);
          setStudioExpanded(!!p.hasBinary);
          setStudioTab('reader');
          if (drawer) close();
        }}
      >
        <span className="paper-title">
          {labels.has(p.id) && (
            <small className="text-ink-2 font-mono">#{labels.get(p.id)} · </small>
          )}
          <span>{display}</span>
        </span>
        <span className="paper-info">
          {book ? <BookOpen size={14} /> : !demo && <FileText size={14} />}
          {version && <b>{version}</b>}
          {demo ? (book ? '教材节选' : '示例节选') : p.hasBinary ? 'PDF 原件' : '摘要'}
          <i /> {p.pageCount} {demo ? '段' : '页'}
          {p.ocrPagesRun > 0 && <span>OCR {p.ocrPagesRun} 页</span>}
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
                if (demo || window.confirm('将《' + title + '》移至回收站？'))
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

function ShelfContents({ upload, inspectImport }: ImportProps) {
  const { papers, selectedPaperIds, selectPapers, archivedPapers, restorePaper } = useLibrary();
  const labels = usePaperLabels(
    useMemo(() => [...papers, ...archivedPapers], [papers, archivedPapers]),
  );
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
  const fingerprint = /^#[0-9a-f]{4,64}$/.test(query) ? query.slice(1) : null;
  const visible = query
    ? papers
        .filter((p) =>
          fingerprint
            ? p.sha256?.startsWith(fingerprint)
            : searchKey(p).some((v) => v.includes(query)),
        )
        .sort((a, b) => Number(searchKey(b).includes(query)) - Number(searchKey(a).includes(query)))
    : papers;
  const all = visible.every((p) => selectedPaperIds.includes(p.id));
  const keepVersion =
    lastDup &&
    papers.find((p) => p.id === lastDup.match.diff.recommendedKeepId)?.arxivId?.match(/v\d+$/)?.[0];
  const demo = papers[0]?.source === 'demo';
  const showScope =
    demo &&
    !query &&
    papers.some(
      (p) => p.source === 'demo' && p.id === DEMO_PAPER_V7.id && selectedPaperIds.includes(p.id),
    );
  return (
    <div className="library">
      <div className="shelf-head">
        <div className="shelf-title">
          <Library size={19} aria-hidden="true" />
          <h2>文献源 ({papers.length})</h2>
          {drawer && (
            <button className="icon-action" type="button" onClick={close} aria-label="关闭">
              <X />
            </button>
          )}
        </div>
        <button
          type="button"
          data-pdf-trigger
          disabled={importing && !upload.localPdf}
          aria-disabled={importing}
          className="shelf-import"
          onClick={importing ? undefined : () => input.current?.click()}
        >
          <Upload size={17} /> 导入文献 <span>PDF / CSV</span>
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
            type="search"
            aria-label="搜索文献"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="题名、作者、编号或 #指纹"
          />
          {search && (
            <button type="button" aria-label="清空搜索" onClick={() => setSearch('')}>
              <X size={15} />
            </button>
          )}
        </div>
      </div>
      <div className="shelf-scroll">
        <ImportNotice
          upload={upload}
          inspectImport={inspectImport}
          chooseFiles={() => input.current?.click()}
        />
        {lastDup && (
          <div className="dup-notice">
            <div className="flex justify-between gap-2">
              <strong>
                {lastDup.match.diff.reason === 'arxiv_base_match'
                  ? 'arXiv 同源文献'
                  : '疑似重复文献'}
                （{lastDup.match.diff.sampled ? '抽样' : ''}相似度{' '}
                {(lastDup.match.diff.textSimilarity * 100).toFixed(0)}%）
              </strong>
              <button type="button" onClick={dismissDuplicate} aria-label="关闭重复提示">
                <X size={16} />
              </button>
            </div>
            <details className="duplicate-pair" key={lastDup.newPaperId}>
              <summary aria-label="查看两份文献标题及推荐归属">
                {(
                  [
                    [lastDup.match.existingId, lastDup.match.existingTitle, '库内'],
                    [lastDup.newPaperId, lastDup.newPaperTitle, '新上传'],
                  ] as const
                ).map(([id, title, role]) => (
                  <span key={id}>
                    <b>{role}</b>
                    <bdi>{paperLabel(labels, id, title)}</bdi>
                    {id === lastDup.match.diff.recommendedKeepId && <em>推荐</em>}
                  </span>
                ))}
                <ChevronDown size={14} aria-hidden />
              </summary>
            </details>
            <div className="duplicate-actions">
              <button type="button" data-compare-import onClick={upload.openComparison}>
                查看差异
              </button>
              <button
                type="button"
                title="确认后将另一份移至回收站"
                onClick={() => void handleKeepRecommended()}
              >
                保留推荐版本{keepVersion && ' ' + keepVersion}
              </button>
            </div>
          </div>
        )}
        <div className="selection-row">
          <span>
            {query ? '匹配 ' + visible.length + ' 篇 · ' : showScope ? '核对 1 篇 · ' : ''}
            {demo ? '问答范围' : '已选'} {selectedPaperIds.length} 篇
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
        {demo && !query && visible.length > 1 ? (
          <>
            <PaperRow labels={labels} paper={visible[0]!} />
            <details className="demo-editions">
              <summary>
                其他版本与教材 <span>{visible.length - 1} 篇</span>
              </summary>
              {visible.slice(1).map((p) => (
                <PaperRow labels={labels} key={p.id} paper={p} />
              ))}
            </details>
          </>
        ) : (
          visible.map((p) => <PaperRow labels={labels} key={p.id} paper={p} />)
        )}
        {!visible.length && <p className="p-4 text-center text-sm text-ink-3">没有匹配的文献</p>}
        {archivedPapers.length > 0 && (
          <details className="shelf-archive">
            <summary>回收站 ({archivedPapers.length})</summary>
            {archivedPapers.map((p) => (
              <button type="button" key={p.id} onClick={() => void restorePaper(p.id)}>
                恢复 {paperLabel(labels, p.id, p.title)}
              </button>
            ))}
          </details>
        )}
        <div className="sample-papers">
          <div>
            <Files size={17} />
            <strong>Transformer 原件</strong>
          </div>
          {demo && <p>当前为示例节选，导入原件后切换到个人文献库。</p>}
          <button
            disabled={importing}
            aria-label="载入 15 页 Transformer 原件"
            title="从 arXiv 加载 v7 完整 PDF"
            type="button"
            onClick={() => {
              setSearch('');
              void handleQuickArxiv('1706.03762v7', 'Attention Is All You Need (1706.03762v7)');
            }}
          >
            载入 v7 原件 · 15 页 <ArrowUpRight size={15} />
          </button>
          <button
            disabled={importing}
            aria-label="载入 v1 验证去重"
            title="从 arXiv 加载 v1 完整 PDF"
            type="button"
            onClick={() => {
              setSearch('');
              void handleQuickArxiv('1706.03762v1', 'Attention Is All You Need (1706.03762v1)');
            }}
          >
            载入 v1 对比版本 <ChevronRight size={15} />
          </button>
        </div>
      </div>
    </div>
  );
}

export function SourcesRail({ upload, inspectImport }: ImportProps) {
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
        <ShelfContents upload={upload} inspectImport={inspectImport} />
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
