import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  Files,
  ScanText,
  RefreshCw,
  Table2,
  Sigma,
  MessageSquarePlus,
} from 'lucide-react';
import { useLibrary, useStudioUi } from '../lib/workspace-store';
import { focusLine } from '../lib/excerpt-focus';
import { scanTableLines } from '../lib/pdf-parser';

export interface ScanFeedback {
  paperId: string;
  page: number;
  state: 'busy' | 'done' | 'error';
  message: string;
}

interface Props {
  tab: 'ocr' | 'extract' | 'textbook';
  busy: boolean;
  feedback: ScanFeedback | null;
  retry: (page: number) => Promise<void>;
  onAsk?: (paperId: string, page: number, text: string) => void;
}

const scanState = {
  pending: '后台检查中',
  failed: '识别失败',
  empty: '未识别出文字',
  blank: '正文区空白 · 已跳过',
  'low-quality': '质量较低 · 待核对',
  recognized: '已提取文字',
};

export function PaperDetails({ tab, busy, feedback, retry, onAsk }: Props) {
  const { papers, activePaper: paper, setActivePaperId, selectedPaperIds } = useLibrary();
  const { openCitationInReader } = useStudioUi();
  const [limit, setLimit] = useState(30);
  const [filter, setFilter] = useState<'all' | 'math' | 'table' | 'unread'>('all');
  const selected = selectedPaperIds.includes(paper.id);
  const scans = useMemo(
    () =>
      tab === 'ocr' && paper.hasBinary
        ? (paper.pages ?? []).filter((p) => p.ocrStatus || p.text.trim().length < 20)
        : [],
    [tab, paper],
  );
  const pending = scans.filter((p) => p.ocrStatus === 'pending').length;
  const needsReview = (p: (typeof scans)[number]) =>
    !p.ocrStatus || ['failed', 'low-quality', 'empty'].includes(p.ocrStatus);
  const unread = scans.filter(needsReview);
  const recognized = scans.filter((p) => p.ocrStatus === 'recognized').length;
  const skipped = scans.filter((p) => p.ocrStatus === 'blank').length;
  const lowQuality = scans.filter((p) => p.ocrStatus === 'low-quality').length;
  const [retrying, setRetrying] = useState<number>();
  const footer = useRef<HTMLDivElement>(null);
  const feedbackId = useId();
  const pendingOnly = filter === 'unread';
  // Keep the last result in place until the next retry or filter change.
  // Losing this card during an index update also loses keyboard focus.
  const displayed = pendingOnly ? scans.filter((p) => p.num === retrying || needsReview(p)) : scans;
  useLayoutEffect(() => {
    const node = footer.current;
    if (!node || !node.contains(document.activeElement)) return;
    node.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [feedback]);
  const candidates = useMemo(
    () =>
      tab !== 'extract'
        ? []
        : (paper.pages ?? []).flatMap((p) => [
            ...(p.tableRows ?? []).map((cells) => ({
              cells,
              page: p.num,
              kind: 'table' as const,
              scan: false,
            })),
            ...scanTableLines(p).map((str) => ({
              cells: [str],
              page: p.num,
              kind: 'table' as const,
              scan: true,
            })),
            ...p.lines
              .filter((line) => line.isMath)
              .map((line) => ({
                cells: [line.str],
                page: p.num,
                kind: 'math' as const,
                scan: !!p.ocrStatus,
              })),
          ]),
    [paper, tab],
  );
  const visible = candidates.filter((c) => filter === 'all' || c.kind === filter);
  const total =
    tab === 'ocr' ? displayed.length : tab === 'textbook' ? paper.chunks.length : visible.length;
  function source(page: number, snippet = '') {
    const label = paper.hasBinary
      ? '第 ' + page + ' 页'
      : paper.source === 'demo'
        ? '节选 ' + page
        : '摘要';
    return (
      <button
        className="page-link"
        type="button"
        data-reader-return="解析结果"
        onClick={() => openCitationInReader({ paperId: paper.id, page, snippet })}
        aria-label={'查看' + label + (paper.hasBinary ? '的 PDF 原件' : ' 的原文')}
      >
        {label}
        <ArrowUpRight aria-hidden size={14} />
      </button>
    );
  }
  return (
    <section className="paper-details">
      <div className="details-source">
        <label>
          <Files size={18} aria-hidden />
          <select
            aria-label="选择解析文献"
            value={paper.id}
            disabled={busy}
            onChange={(e) => setActivePaperId(e.target.value)}
          >
            {papers.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          data-reader-return="解析结果"
          onClick={() => openCitationInReader({ paperId: paper.id, page: 1, snippet: '' })}
        >
          <BookOpen size={16} aria-hidden />
          打开精读
        </button>
      </div>
      {tab === 'ocr' && (
        <>
          {!paper.hasBinary || !scans.length ? (
            <div className="details-empty">
              <ScanText size={26} aria-hidden />
              <h3>{paper.hasBinary ? '未发现需要识别的页面' : '请先选择 PDF 原件'}</h3>
              <p>
                {paper.hasBinary
                  ? '当前原件包含可读取的文本层。'
                  : '从文献库导入扫描件后，可在这里逐页查看 OCR 结果和重试。'}
              </p>
            </div>
          ) : (
            <>
              <div className="details-meta">
                <strong>扫描识别</strong>
                <span role="status">
                  {pending ? '后台检查 ' + pending + ' 页 · ' : ''}提取文字 {recognized} 页
                  {skipped > 0 && ' · 跳过空白页 ' + skipped + ' 页'}
                  {lowQuality > 0 && ' · 低质量草稿 ' + lowQuality + ' 页'}
                </span>
                {(!!unread.length || pendingOnly) && (
                  <button
                    type="button"
                    aria-pressed={pendingOnly}
                    disabled={busy}
                    onClick={() => {
                      setRetrying(undefined);
                      setFilter(pendingOnly ? 'all' : 'unread');
                      setLimit(30);
                    }}
                  >
                    仅看待核对 ({unread.length})
                  </button>
                )}
              </div>
              <p>
                共检查 {scans.length} 页。英文 OCR
                只提取文字，数字和公式仍需核对。低质量草稿不参与检索。
              </p>
              <div className="scan-grid">
                {displayed.slice(0, limit).map((p) => {
                  const notice = feedback?.page === p.num ? feedback : null;
                  const working = notice?.state === 'busy';
                  return (
                    <article
                      key={p.num}
                      className="scan-page"
                      data-quality={p.ocrStatus}
                      data-retry={notice?.state}
                    >
                      <header>
                        {source(p.num)}
                        <span data-ready={p.ocrStatus === 'recognized'}>
                          {p.ocrStatus ? scanState[p.ocrStatus] : '未识别'}
                        </span>
                      </header>
                      {p.ocrDraft ? (
                        <details className="ocr-draft">
                          <summary>查看识别草稿</summary>
                          <p>{p.ocrDraft}</p>
                        </details>
                      ) : (
                        <p className="line-clamp-3">
                          {p.text.trim().slice(0, 180) ||
                            (p.ocrStatus === 'blank'
                              ? '仅检查了正文区域，可打开原页核对边缘内容。'
                              : p.ocrStatus === 'pending'
                                ? '可先阅读其他页面。'
                                : '暂无文本，请查看原页。')}
                        </p>
                      )}
                      <div className="scan-retry" ref={notice ? footer : undefined}>
                        {notice && (
                          <div id={feedbackId} role="status" className="scan-notice">
                            <b>
                              第 {p.num} 页 ·{' '}
                              {working
                                ? '识别中'
                                : notice.state === 'error'
                                  ? '未更新'
                                  : pendingOnly
                                    ? '已移出待核对'
                                    : '已提取'}
                            </b>
                            {notice.message}
                          </div>
                        )}
                        <button
                          type="button"
                          disabled={!!pending || (busy && !working)}
                          aria-disabled={working || undefined}
                          aria-describedby={notice ? feedbackId : undefined}
                          aria-label={'重新识别此页 · 第 ' + p.num + ' 页'}
                          onClick={() => {
                            if (busy || pending) return;
                            setRetrying(p.num);
                            void retry(p.num);
                          }}
                        >
                          <RefreshCw size={14} aria-hidden />
                          {working ? '正在识别…' : '重新识别此页'}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            </>
          )}
        </>
      )}
      {tab === 'extract' && (
        <>
          <div className="details-meta" role="group" aria-label="筛选表格与公式">
            {(['all', 'table', 'math'] as const).map((kind) => {
              const count =
                kind === 'all'
                  ? candidates.length
                  : candidates.filter((c) => c.kind === kind).length;
              return (
                <button
                  type="button"
                  key={kind}
                  aria-pressed={filter === kind}
                  disabled={!count}
                  onClick={() => {
                    setFilter(kind);
                    setLimit(30);
                  }}
                >
                  {kind === 'all' ? '全部' : kind === 'table' ? '表格行' : '公式'} {count}
                </button>
              );
            })}
          </div>
          <p>
            {paper.hasBinary
              ? '按 PDF 坐标与数学符号提取候选。OCR 表格仅展示题注附近的原始识别行，不推断单元格。'
              : '当前内容来自' + (paper.source === 'demo' ? '示例节选' : '摘要') + '。'}
            边界、单位及跨行公式请核对原文。
          </p>
          {!selected && <p>勾选此文献后可以把原句带入提问框。</p>}
          {!total && (
            <div className="details-empty">
              <Table2 size={26} aria-hidden />
              <h3>没有匹配的表格或公式</h3>
              <p>可以切换文献，或打开精读检查原文。</p>
            </div>
          )}
          {visible.slice(0, limit).map(({ cells, page, kind, scan }, i) => (
            <article className="source-detail" key={page + '-' + i}>
              <header>
                {kind === 'math' ? (
                  <Sigma size={16} aria-hidden />
                ) : (
                  <Table2 size={16} aria-hidden />
                )}
                <strong>
                  {scan && 'OCR · '}
                  {kind === 'math' ? '公式候选' : '表格候选'}
                </strong>
                {scan && <small>请核对原件</small>}
                {source(page, cells.join(' '))}
                <button
                  type="button"
                  disabled={!selected || !onAsk}
                  onClick={() => onAsk?.(paper.id, page, cells.join(' '))}
                >
                  <MessageSquarePlus size={15} aria-hidden />
                  带入提问
                </button>
              </header>
              <div className="candidate-text">
                {cells.map((cell, j) => (
                  <span key={j}>{cell}</span>
                ))}
              </div>
            </article>
          ))}
        </>
      )}
      {tab === 'textbook' && (
        <>
          <div className="details-meta">
            <strong>章节切片</strong>
            <span>{paper.chunks.length} 段</span>
          </div>
          {paper.chunks.slice(0, limit).map((c) => (
            <article className="source-detail" key={c.id}>
              <header>
                {c.chapter && c.chapter !== 'Chapter 0 · Overview' && c.chapter !== c.section && (
                  <span>{c.chapter}</span>
                )}
                <strong>{c.section === 'Overview' ? '文献正文' : c.section}</strong>
                {c.hasMath && <small>含公式</small>}
                {source(c.pageStart, focusLine(c.text, new Set()))}
              </header>
              <p>
                {c.text.startsWith(c.section + '\n') ? c.text.slice(c.section.length + 1) : c.text}
              </p>
            </article>
          ))}
        </>
      )}
      {total > limit && (
        <button className="version-more" type="button" onClick={() => setLimit((n) => n + 30)}>
          继续查看 · 还剩 {total - limit} 项
        </button>
      )}
    </section>
  );
}
