import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import {
  DEMO_PAPER_V1,
  DEMO_PAPER_V7,
  comparePaperVersions,
  type DuplicateMatch,
} from '@scholarweave/research-engine';
import { fetchAndParseArxivPdf } from '../components/arxiv-pdf-loader';
import { importLocalPaper } from '../lib/import-local-paper';
import { loadPdfBinary, loadPaperPages } from '../lib/pdf-idb';
import { parsePdfBuffer } from '../lib/pdf-parser';
import { useWorkspace } from '../lib/workspace-store';

function buildBibtexEntry(paper: {
  id: string;
  title: string;
  arxivId?: string;
  year?: number;
}): string {
  const year =
    paper.year ?? paper.arxivId?.match(/^(\d\d)/)?.[1]?.replace(/^(\d\d)$/, '20$1') ?? '';
  const slug =
    paper.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .join('') ||
    paper.id.replace(/[^a-z0-9]/gi, '').slice(0, 12) ||
    'paper';
  const citeKey = `${slug}${year}`;
  const cleanTitle = paper.title.replace(/[{}]/g, '');
  const lines = [
    `@article{${citeKey},`,
    `  title = {${cleanTitle}},`,
    ...(year ? [`  year = {${year}},`] : []),
  ];
  if (paper.arxivId) {
    lines.push(`  eprint = {${paper.arxivId}},`);
    lines.push(`  archivePrefix = {arXiv},`);
    lines.push(`  url = {https://arxiv.org/abs/${paper.arxivId}},`);
  }
  lines.push('}');
  return lines.join('\n');
}

export function IngestDedupPage({
  onAsk,
}: { onAsk?: (paperId: string, page: number, text: string) => void } = {}) {
  const navigate = useNavigate();
  const {
    papers,
    activePaper,
    comparison,
    setComparison,
    openCitationInReader,
    selectedPaperIds,
    activePaperId,
    setActivePaperId,
    addPaper,
    removePaper,
  } = useWorkspace();

  const [activeTab, setActiveTab] = useState<'library' | 'dedup' | 'ocr' | 'textbook' | 'extract'>(
    comparison ? 'dedup' : 'library',
  );
  const [paperAId, setPaperAId] = useState<string>(comparison?.[0] ?? DEMO_PAPER_V1.id);
  const [paperBId, setPaperBId] = useState<string>(comparison?.[1] ?? DEMO_PAPER_V7.id);
  useEffect(() => {
    if (!comparison) return;
    queueMicrotask(() => {
      setPaperAId(comparison[0]);
      setPaperBId(comparison[1]);
      setActiveTab('dedup');
      setComparison(undefined);
    });
  }, [comparison, setComparison]);
  const [uploadStatus, setUploadStatus] = useState(
    '拖入或选择本地 PDF：自动执行双栏排序、公式识别、扫描页本地 OCR、目录提取与跨版本去重，解析后直接同步至问答与精读器。',
  );
  const [isParsing, setIsParsing] = useState(false);
  const [copiedBibtexId, setCopiedBibtexId] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  function handleCopyBibtex(paper: { id: string; title: string; arxivId?: string; year?: number }) {
    const bib = buildBibtexEntry(paper);
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(bib).catch(() => {});
    }
    setCopiedBibtexId(paper.id);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      setCopiedBibtexId((prev) => (prev === paper.id ? null : prev));
    }, 1800);
  }
  const [lastDuplicate, setLastDuplicate] = useState<{
    newPaperId: string;
    newPaperTitle: string;
    match: DuplicateMatch;
  } | null>(null);
  const [parsedPreview, setParsedPreview] = useState<{
    paperId: string;
    title: string;
    pageCount: number;
    mathLines: number;
    ocrPagesRun: number;
    chunksCount: number;
    outlineCount: number;
    captionsCount: number;
    sampleText: string;
  } | null>(null);

  const paperA = useMemo(
    () => papers.find((p) => p.id === paperAId) ?? papers[1] ?? papers[0]!,
    [papers, paperAId],
  );
  const paperB = useMemo(
    () => papers.find((p) => p.id === paperBId) ?? papers[0]!,
    [papers, paperBId],
  );

  const [texts, setTexts] = useState<Record<string, string>>({});
  useEffect(() => {
    if (activeTab !== 'dedup') return;
    let stale = false;
    void Promise.all(
      [paperA, paperB]
        .filter((p) => !p.pages)
        .map(async (p) => {
          const doc = await loadPaperPages(p.id);
          if (!stale && doc) setTexts((prev) => ({ ...prev, [p.id]: doc.text }));
        }),
    );
    return () => {
      stale = true;
    };
  }, [activeTab, paperA, paperB]);

  const dedup = useMemo(() => {
    if (
      activeTab !== 'dedup' ||
      paperA.id === paperB.id ||
      (!paperA.pages && !texts[paperA.id]) ||
      (!paperB.pages && !texts[paperB.id])
    )
      return null;
    return comparePaperVersions(
      { ...paperA, text: paperA.pages ? paperA.text : texts[paperA.id]! },
      { ...paperB, text: paperB.pages ? paperB.text : texts[paperB.id]! },
    );
  }, [activeTab, paperA, paperB, texts]);
  const [chunkLimit, setChunkLimit] = useState(30);
  const ocrPlan = (activePaper.pages ?? []).filter((p) => p.ocrStatus || p.text.trim().length < 20);
  async function retryPage(page: number) {
    if (isParsing || !activePaper.pages) return;
    setIsParsing(true);
    try {
      const raw = await loadPdfBinary(activePaper.id);
      if (!raw) throw new Error('请先导入 PDF 原件');
      const result = await parsePdfBuffer(raw, {
        retry: { page, previous: activePaper.pages },
        onProgress: setUploadStatus,
      });
      if (result.pages[page - 1]?.ocrStatus !== 'recognized')
        throw new Error('未识别到文字，保留原内容。请确认该页有字且语言包可用。');
      await addPaper(
        {
          ...activePaper,
          pages: result.pages,
          text: result.fullText,
          ocrPagesRun: result.ocrPagesRun,
        },
        result.storageBuf,
      );
      setUploadStatus(`已更新第 ${page} 页和检索索引`);
    } catch (e) {
      setUploadStatus(e instanceof Error ? e.message : '识别失败，请稍后重试');
    } finally {
      setIsParsing(false);
    }
  }

  async function handlePdfUpload(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setIsParsing(true);
    setLastDuplicate(null);

    try {
      for (const file of Array.from(fileList)) {
        setUploadStatus(`正在读取 ${file.name}…`);
        const { paper, duplicate, parsed, notice } = await importLocalPaper(
          file,
          addPaper,
          setUploadStatus,
        );

        if (duplicate) {
          setLastDuplicate({
            newPaperId: paper.id,
            newPaperTitle: paper.title,
            match: duplicate,
          });
          setPaperAId(duplicate.existingId);
          setPaperBId(paper.id);
        }

        setParsedPreview({
          paperId: paper.id,
          title: paper.title,
          pageCount: parsed.numPages,
          mathLines: parsed.mathLines,
          ocrPagesRun: parsed.ocrPagesRun,
          chunksCount: paper.chunks.length,
          outlineCount: paper.outline.length,
          captionsCount: paper.captions.length,
          sampleText: parsed.pages
            .slice(0, 3)
            .map((p) => `[第 ${p.num} 页]\n${p.text.slice(0, 480)}`)
            .join('\n\n'),
        });

        setUploadStatus(
          `已入库「${paper.title}」：共 ${parsed.numPages} 页 · 分层切片 ${paper.chunks.length} 块 · 目录 ${paper.outline.length} 项 · 公式行 ${parsed.mathLines}${parsed.ocrPagesRun ? ` · 本地 OCR ${parsed.ocrPagesRun} 页` : ''}${notice}`,
        );
      }
    } catch (err) {
      setUploadStatus(`解析失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsParsing(false);
    }
  }

  async function handleLoadRealArxivPdf(arxivId: string, title: string) {
    setIsParsing(true);
    setLastDuplicate(null);
    try {
      const loaded = await fetchAndParseArxivPdf(arxivId, {
        title,
        onProgress: (msg) => setUploadStatus(msg),
      });
      const { paper, duplicate } = await addPaper(loaded.paperInput, loaded.storageBuf);

      if (duplicate) {
        setLastDuplicate({
          newPaperId: paper.id,
          newPaperTitle: paper.title,
          match: duplicate,
        });
        setPaperAId(duplicate.existingId);
        setPaperBId(paper.id);
      }

      setParsedPreview({
        paperId: paper.id,
        title: paper.title,
        pageCount: loaded.numPages,
        mathLines: loaded.mathLines,
        ocrPagesRun: 0,
        chunksCount: paper.chunks.length,
        outlineCount: paper.outline.length,
        captionsCount: paper.captions.length,
        sampleText: (paper.pages ?? [])
          .slice(0, 3)
          .map((p) => `[第 ${p.num} 页]\n${p.text.slice(0, 480)}`)
          .join('\n\n'),
      });

      setUploadStatus(
        `已实时载入真实 arXiv 原件「${paper.title}」：共 ${loaded.numPages} 页 · 分层切片 ${paper.chunks.length} 块 · 目录 ${paper.outline.length} 项 · 公式行 ${loaded.mathLines}，可直接打开 PDF.js 原件画布精读！`,
      );
    } catch (err) {
      setUploadStatus(`arXiv 原件载入失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsParsing(false);
    }
  }

  async function handleKeepRecommended() {
    if (!lastDuplicate) return;
    const keepId = lastDuplicate.match.diff.recommendedKeepId;
    const dropId =
      keepId === lastDuplicate.newPaperId
        ? lastDuplicate.match.existingId
        : lastDuplicate.newPaperId;
    const keep = papers.find((p) => p.id === keepId);
    const drop = papers.find((p) => p.id === dropId);
    if (!keep || !drop || keepId === dropId) {
      setLastDuplicate(null);
      return;
    }
    if (
      !window.confirm(
        `保留《${keep.title}》(${keep.pageCount} 页)\n移至回收站《${drop.title}》(${drop.pageCount} 页)\n取消可保留两份。`,
      )
    )
      return;
    await removePaper(dropId);
    setActivePaperId(keepId);
    setLastDuplicate(null);
    setUploadStatus(`已完成去重合并：保留推荐版本，移除冗余旧稿。`);
  }

  return (
    <div className="sw-enter flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
        <h1 className="m-0 text-[22px] font-semibold tracking-[-0.02em] text-ink">
          文献库与多模态解析
        </h1>
        <div className="sw-segmented">
          {[
            { id: 'library', label: `文献库 (${papers.length})` },
            { id: 'dedup', label: '跨版本对比' },
            { id: 'ocr', label: '扫描件 OCR' },
            { id: 'extract', label: '表格与公式' },
            { id: 'textbook', label: '长教材切分' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              data-active={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id as typeof activeTab)}
              className="sw-segmented-btn"
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {activeTab === 'library' && (
        <div className="flex flex-col gap-4">
          <section className="zhicheng-card flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold text-ink">上传本地 PDF</span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isParsing}
                  onClick={() =>
                    void handleLoadRealArxivPdf(
                      '1706.03762v7',
                      'Attention Is All You Need (1706.03762v7 · 真实原件)',
                    )
                  }
                  className="rounded-lg bg-cta px-3 py-1.5 text-xs font-semibold text-cta-ink transition-all duration-150 hover:bg-cta-hover active:scale-[0.985] disabled:opacity-50"
                >
                  一键载入真实 15 页 Transformer v7 原件
                </button>
                <button
                  type="button"
                  disabled={isParsing}
                  onClick={() =>
                    void handleLoadRealArxivPdf(
                      '1706.03762v1',
                      'Attention Is All You Need (1706.03762v1 · 旧版原件)',
                    )
                  }
                  className="rounded-lg border border-line-field bg-bg-soft px-3 py-1.5 text-xs font-medium text-ink transition-all duration-150 hover:border-line-strong hover:bg-surface-hover active:scale-[0.985] disabled:opacity-50"
                >
                  载入 v1 旧版验证真实去重
                </button>
              </div>
            </div>
            <label className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-line-field bg-bg-soft px-4 py-5 text-center transition hover:border-ink-3">
              <span className="text-xs font-medium text-ink">
                {isParsing ? '正在解析文档…' : '点击选择或拖入 PDF 文件（支持多选）'}
              </span>
              <input
                type="file"
                accept="application/pdf"
                multiple
                disabled={isParsing}
                onChange={(e) => void handlePdfUpload(e.target.files)}
                className="sr-only"
              />
            </label>
            {uploadStatus && <p className="m-0 text-xs text-ink-2">{uploadStatus}</p>}

            {lastDuplicate && (
              <div className="rounded-xl border border-warn/40 bg-warn/10 p-3.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-warn">
                    检测到语义重复 / 版本演进（相似度{' '}
                    {(lastDuplicate.match.diff.textSimilarity * 100).toFixed(1)}%）
                  </strong>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setActiveTab('dedup')}
                      className="rounded-lg border border-line bg-card px-2.5 py-1 text-[11px] text-ink hover:border-ink-3"
                    >
                      查看详细差异
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleKeepRecommended()}
                      className="rounded-lg bg-cta px-2.5 py-1 text-[11px] font-semibold text-cta-ink transition-all duration-150 hover:bg-cta-hover active:scale-[0.985]"
                    >
                      保留推荐版本并移除旧稿
                    </button>
                  </div>
                </div>
                <p className="mt-1.5 mb-0 text-ink-2">
                  新上传「{lastDuplicate.newPaperTitle}」与库内「{lastDuplicate.match.existingTitle}
                  」属于同一研究工作（原因：
                  {lastDuplicate.match.diff.reason === 'arxiv_base_match'
                    ? 'arXiv 同源版本演进'
                    : lastDuplicate.match.diff.reason === 'title_similarity'
                      ? '标题高相似度'
                      : '正文语义指纹重叠'}
                  ；新增 {lastDuplicate.match.diff.summary.addedParagraphs} 段，修订{' '}
                  {lastDuplicate.match.diff.summary.modifiedParagraphs} 段）。
                </p>
              </div>
            )}

            {parsedPreview && (
              <div className="rounded-xl border border-line bg-bg-soft p-3 text-xs">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-ink">
                    最新解析结果：{parsedPreview.title}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="text-ink-3">
                      {parsedPreview.pageCount} 页 · {parsedPreview.chunksCount} 切片 ·{' '}
                      {parsedPreview.outlineCount} 目录 · {parsedPreview.captionsCount} 图表
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setActivePaperId(parsedPreview.paperId);
                        void navigate({ to: '/reader' });
                      }}
                      className="rounded-lg bg-cta px-2.5 py-1 text-[11px] font-semibold text-cta-ink transition-all duration-150 hover:bg-cta-hover active:scale-[0.985]"
                    >
                      在精读器打开原件
                    </button>
                  </div>
                </div>
                <pre className="m-0 max-h-56 overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-card p-2.5 font-sans text-[11px] text-ink-2">
                  {parsedPreview.sampleText}
                </pre>
              </div>
            )}
          </section>

          <section className="zhicheng-card flex flex-col gap-3">
            <h2 className="m-0 text-sm font-semibold text-ink">工作区文献库</h2>
            <div className="flex flex-col gap-2">
              {papers.map((p) => {
                const isActive = p.id === activePaperId;
                return (
                  <div
                    key={p.id}
                    className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 text-xs transition ${
                      isActive
                        ? 'border-line-strong bg-bg-soft shadow-card'
                        : 'border-line bg-bg-soft/60 hover:border-line-field'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-ink">{p.title}</span>
                        {p.arxivId && (
                          <span className="rounded bg-card px-1.5 py-0.5 font-mono text-[10px] text-ink-2">
                            {p.arxivId}
                          </span>
                        )}
                        {p.hasBinary && (
                          <span className="rounded bg-ok-wash/50 px-1.5 py-0.5 text-[10px] text-ok-ink">
                            PDF 原件可渲染
                          </span>
                        )}
                        {p.ocrPagesRun > 0 && (
                          <span className="rounded bg-card px-1.5 py-0.5 text-[10px] text-teal">
                            OCR {p.ocrPagesRun} 页
                          </span>
                        )}
                        {p.source === 'arxiv' && (
                          <span className="rounded bg-card px-1.5 py-0.5 text-[10px] text-ink-2">
                            arXiv 导入
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-ink-3 tabular-nums">
                        <span>{p.pageCount} 页</span>
                        <span>·</span>
                        <span>{p.chunks.length} 语义切片</span>
                        <span>·</span>
                        <span>{p.outline.length} 目录节点</span>
                        <span>·</span>
                        <span>{p.captions.length} 图表题注</span>
                        <span>·</span>
                        <span>{p.mathLines} 公式段</span>
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setActivePaperId(p.id);
                          void navigate({ to: '/reader' });
                        }}
                        className="rounded-lg bg-cta px-2.5 py-1 text-[11px] font-semibold text-cta-ink transition-all duration-150 hover:bg-cta-hover active:scale-[0.985]"
                      >
                        打开精读
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCopyBibtex(p)}
                        className={
                          copiedBibtexId === p.id
                            ? 'rounded-lg border border-teal/40 bg-teal/15 px-2.5 py-1 text-[11px] font-medium text-teal transition-colors duration-150'
                            : 'rounded-lg border border-line bg-card px-2.5 py-1 text-[11px] text-ink-2 transition-colors duration-150 hover:border-line-strong hover:text-ink'
                        }
                      >
                        {copiedBibtexId === p.id ? '已复制 ✓' : '复制 BibTeX'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPaperBId(p.id);
                          setActiveTab('dedup');
                        }}
                        className="rounded-lg border border-line bg-card px-2.5 py-1 text-[11px] text-ink-2 hover:text-ink"
                      >
                        版本对比
                      </button>
                      {papers.length > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            if (
                              p.source === 'demo' ||
                              window.confirm(`将《${p.title}》移至回收站？`)
                            )
                              void removePaper(p.id);
                          }}
                          className="rounded-lg border border-line bg-card px-2 py-1 text-[11px] text-ink-3 hover:border-danger/40 hover:text-danger"
                        >
                          移除
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {activeTab === 'dedup' && (
        <section className="zhicheng-card flex flex-col gap-3">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs text-ink-2">
              <span>基准版本（旧稿 / 文献 A）</span>
              <select
                value={paperA.id}
                onChange={(e) => setPaperAId(e.target.value)}
                className="rounded-xl border border-line-field bg-bg-soft px-3 py-2 text-xs text-ink"
              >
                {papers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title} {p.arxivId ? `(${p.arxivId})` : ''}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-ink-2">
              <span>目标版本（新稿 / 文献 B）</span>
              <select
                value={paperB.id}
                onChange={(e) => setPaperBId(e.target.value)}
                className="rounded-xl border border-line-field bg-bg-soft px-3 py-2 text-xs text-ink"
              >
                {papers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title} {p.arxivId ? `(${p.arxivId})` : ''}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-bg-soft px-3 py-2.5 text-xs text-ink-2">
            <span>
              {!dedup ? (
                paperA.id === paperB.id ? (
                  '请先导入或选择两个不同版本。'
                ) : (
                  '正在读取原件…'
                )
              ) : (
                <>
                  判定：
                  <strong className="text-ink">
                    {dedup.isSameWork ? '同源/语义重复文献' : '不同文献'}
                  </strong>
                  {dedup.baseArxivId ? ` · arXiv ${dedup.baseArxivId}` : ''} · 文本相似度{' '}
                  {(dedup.textSimilarity * 100).toFixed(1)}% · 建议保留{' '}
                  <strong className="text-teal">
                    {papers.find((p) => p.id === dedup.recommendedKeepId)?.title ??
                      dedup.recommendedKeepId}
                  </strong>
                </>
              )}
            </span>
            <span>
              {dedup && (
                <>
                  新增 {dedup.summary.addedParagraphs} · 修订 {dedup.summary.modifiedParagraphs} ·
                  删除 {dedup.summary.removedParagraphs} · 一致 {dedup.summary.unchangedParagraphs}
                </>
              )}
            </span>
          </div>

          <div className="flex flex-col gap-2">
            {dedup?.hunks.slice(0, 30).map((h, i) => (
              <div
                key={i}
                className="rounded-xl border border-line bg-bg-soft p-3 text-xs leading-relaxed"
              >
                <div className="mb-1 flex items-center justify-between font-semibold">
                  <span className="text-ink">{h.section}</span>
                  <span
                    className={
                      h.kind === 'added'
                        ? 'text-ok-ink'
                        : h.kind === 'modified'
                          ? 'text-warn'
                          : h.kind === 'removed'
                            ? 'text-danger'
                            : 'text-ink-3'
                    }
                  >
                    {h.kind === 'added'
                      ? '新增'
                      : h.kind === 'modified'
                        ? '修订'
                        : h.kind === 'removed'
                          ? '删除'
                          : '一致'}
                  </span>
                </div>
                {h.kind === 'modified' ? (
                  <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                    <div className="rounded-lg bg-danger-wash/40 p-2 text-ink-2">A：{h.v1Text}</div>
                    <div className="rounded-lg bg-ok-wash/40 p-2 text-ink">B：{h.v2Text}</div>
                  </div>
                ) : (
                  <p className="m-0 text-ink-2">{h.v2Text ?? h.v1Text}</p>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {activeTab === 'ocr' && (
        <section className="zhicheng-card flex flex-col gap-3">
          <p>
            {activePaper.title} · 已识别 {activePaper.ocrPagesRun} 页
          </p>
          <p role="status">{uploadStatus}</p>
          {ocrPlan.length === 0 && <p>没有待识别的稀疏页。请先在文献库选择扫描件。</p>}
          <div className="grid gap-2 sm:grid-cols-3">
            {ocrPlan.map((p) => (
              <div key={p.num} className="rounded-xl border border-line p-3 text-xs">
                第 {p.num} 页 ·{' '}
                {p.ocrStatus === 'recognized'
                  ? '已识别'
                  : p.ocrStatus === 'empty'
                    ? '未检测到文字'
                    : p.ocrStatus === 'failed'
                      ? '识别失败'
                      : '未识别'}
                <p className="line-clamp-3">{p.text.slice(0, 180)}</p>
                {activePaper.hasBinary && (
                  <button
                    className="text-accent"
                    type="button"
                    disabled={isParsing}
                    onClick={() => void retryPage(p.num)}
                  >
                    重新识别此页
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {activeTab === 'extract' && (
        <section className="zhicheng-card flex min-w-0 flex-col gap-3">
          <strong>{activePaper.title} · 表格行与公式候选</strong>
          <p className="text-xs text-ink-2">
            按原始 PDF 坐标与数学符号提取。边界、单位及跨行公式请核对原页。扫描件保留 OCR
            文本，未推断单元格。
          </p>
          {!selectedPaperIds.includes(activePaper.id) && <p>勾选此文献后可以把原句带入提问框。</p>}
          {(activePaper.pages ?? [])
            .flatMap((p) => [
              ...(p.tableRows ?? []).map((cells) => ({ cells, page: p.num, kind: '表格候选' })),
              ...p.lines
                .filter((l) => l.isMath)
                .map((l) => ({ cells: [l.str], page: p.num, kind: '公式候选' })),
            ])
            .slice(0, chunkLimit)
            .map(({ cells, page, kind }, i) => (
              <article key={i} className="min-w-0 rounded-xl border border-line p-3 text-xs">
                <div className="mb-2 flex flex-wrap items-center gap-3">
                  {kind}
                  <button
                    className="text-accent"
                    type="button"
                    onClick={() =>
                      openCitationInReader({
                        paperId: activePaper.id,
                        page,
                        snippet: cells.join(' '),
                      })
                    }
                  >
                    {activePaper.hasBinary ? '原页' : '片段'} {page} ↗
                  </button>
                  <button
                    type="button"
                    disabled={!selectedPaperIds.includes(activePaper.id)}
                    className="text-accent disabled:opacity-40"
                    onClick={() => onAsk?.(activePaper.id, page, cells.join(' '))}
                  >
                    带入提问
                  </button>
                </div>
                <div className="flex overflow-auto font-mono">
                  {cells.map((c, j) => (
                    <span key={j} className="shrink-0 border border-line px-2 py-1">
                      {c}
                    </span>
                  ))}
                </div>
              </article>
            ))}
          {!activePaper.pages?.some(
            (p) => p.tableRows?.length || p.lines.some((l) => l.isMath),
          ) && <p>当前文档没有可展示的候选。请在精读中查看原页。</p>}
          {(activePaper.pages ?? []).reduce(
            (n, p) => n + (p.tableRows?.length ?? 0) + p.lines.filter((l) => l.isMath).length,
            0,
          ) > chunkLimit && <button onClick={() => setChunkLimit((n) => n + 40)}>继续显示</button>}
        </section>
      )}
      {activeTab === 'textbook' && (
        <section className="zhicheng-card flex flex-col gap-2.5">
          <p>
            {activePaper.title} · 共 {activePaper.chunks.length} 个切片
          </p>
          {activePaper.chunks.slice(0, chunkLimit).map((c) => (
            <div key={c.id} className="rounded-xl border border-line bg-bg-soft p-3 text-xs">
              <div className="flex flex-wrap items-center gap-2 font-semibold text-ink">
                <span>{c.chapter}</span>
                <span className="text-ink-3">·</span>
                <span>{c.section}</span>
                <span className="text-teal">P.{c.pageStart}</span>
                {c.hasMath && (
                  <span className="rounded bg-card px-1.5 py-0.5 text-[10px] text-ink-2">
                    含公式
                  </span>
                )}
              </div>
              <p className="mt-1 mb-0 text-ink-2">{c.text}</p>
            </div>
          ))}
          {chunkLimit < activePaper.chunks.length && (
            <button type="button" onClick={() => setChunkLimit((limit) => limit + 30)}>
              显示更多切片
            </button>
          )}
        </section>
      )}
    </div>
  );
}
