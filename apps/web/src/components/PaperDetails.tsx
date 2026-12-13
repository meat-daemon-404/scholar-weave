import { useMemo, useState } from 'react';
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

interface Props {
  tab: 'ocr' | 'extract' | 'textbook';
  busy: boolean;
  status: string;
  retry: (page: number) => Promise<void>;
  onAsk?: (paperId: string, page: number, text: string) => void;
}

export function PaperDetails({ tab, busy, status, retry, onAsk }: Props) {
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
  const unread = scans.filter((p) => p.ocrStatus !== 'recognized');
  const pendingOnly = filter === 'unread' && unread.length > 0;
  const candidates = useMemo(
    () =>
      tab !== 'extract'
        ? []
        : (paper.pages ?? []).flatMap((p) => [
            ...(p.tableRows ?? []).map((cells) => ({ cells, page: p.num, kind: 'table' as const })),
            ...p.lines
              .filter((line) => line.isMath)
              .map((line) => ({ cells: [line.str], page: p.num, kind: 'math' as const })),
          ]),
    [paper, tab],
  );
  const visible = candidates.filter((c) => filter === 'all' || c.kind === filter);
  const total =
    tab === 'ocr'
      ? (pendingOnly ? unread : scans).length
      : tab === 'textbook'
        ? paper.chunks.length
        : visible.length;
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
          {!!status && (
            <p role="status" className="ingest-status">
              {status}
            </p>
          )}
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
                <span>
                  已识别 {scans.length - unread.length} / {scans.length} 页
                </span>
                {!!unread.length && (
                  <button
                    type="button"
                    aria-pressed={pendingOnly}
                    onClick={() => {
                      setFilter(pendingOnly ? 'all' : 'unread');
                      setLimit(30);
                    }}
                  >
                    仅看未识别 ({unread.length})
                  </button>
                )}
              </div>
              <p>文字由本地英文 OCR 提取。作者名、数字和公式请对照原页。</p>
              <div className="scan-grid">
                {(pendingOnly ? unread : scans).slice(0, limit).map((p) => (
                  <article key={p.num} className="scan-page">
                    <header>
                      {source(p.num)}
                      <span data-ready={p.ocrStatus === 'recognized'}>
                        {p.ocrStatus === 'recognized'
                          ? '已识别'
                          : p.ocrStatus === 'empty'
                            ? '未检测到文字'
                            : p.ocrStatus === 'failed'
                              ? '识别失败'
                              : '未识别'}
                      </span>
                    </header>
                    <p className="line-clamp-3">
                      {p.text.trim().slice(0, 180) || '暂无文本，请查看原页。'}
                    </p>
                    <button type="button" disabled={busy} onClick={() => void retry(p.num)}>
                      <RefreshCw size={13} aria-hidden />
                      重新识别此页
                    </button>
                  </article>
                ))}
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
              ? '按 PDF 坐标与数学符号提取候选。扫描件保留 OCR 文本，不推断单元格。'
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
          {visible.slice(0, limit).map(({ cells, page, kind }, i) => (
            <article className="source-detail" key={page + '-' + i}>
              <header>
                {kind === 'math' ? (
                  <Sigma size={16} aria-hidden />
                ) : (
                  <Table2 size={16} aria-hidden />
                )}
                <strong>{kind === 'math' ? '公式候选' : '表格候选'}</strong>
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
