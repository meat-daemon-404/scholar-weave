import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import {
  DEMO_PAPER_V1,
  DEMO_PAPER_V7,
  DEMO_SCANNED_PAGES,
  DEMO_TEXTBOOK_EXCERPT,
  comparePaperVersions,
  detectMath,
  hierarchicalChunk,
  orderLines,
  parseArxivId,
  planOcrPages,
  type DuplicateMatch,
  type PdfPage,
  type PdfTextLine,
} from '@scholarweave/research-engine';
import { fetchAndParseArxivPdf } from '../components/arxiv-pdf-loader';
import { useWorkspace } from '../lib/workspace-store';

function buildBibtexEntry(paper: {
  id: string;
  title: string;
  arxivId?: string;
  year?: number;
}): string {
  const year = paper.year ?? new Date().getFullYear();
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
    `  year = {${year}},`,
  ];
  if (paper.arxivId) {
    lines.push(`  eprint = {${paper.arxivId}},`);
    lines.push(`  archivePrefix = {arXiv},`);
    lines.push(`  url = {https://arxiv.org/abs/${paper.arxivId}},`);
  }
  lines.push('}');
  return lines.join('\n');
}

export function IngestDedupPage() {
  const navigate = useNavigate();
  const { papers, activePaperId, setActivePaperId, addPaper, removePaper } = useWorkspace();

  const [activeTab, setActiveTab] = useState<'library' | 'dedup' | 'ocr' | 'textbook'>('library');
  const [paperAId, setPaperAId] = useState<string>(DEMO_PAPER_V1.id);
  const [paperBId, setPaperBId] = useState<string>(DEMO_PAPER_V7.id);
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

  const dedup = useMemo(
    () =>
      comparePaperVersions(
        { id: paperA.id, title: paperA.title, arxivId: paperA.arxivId, text: paperA.text },
        { id: paperB.id, title: paperB.title, arxivId: paperB.arxivId, text: paperB.text },
      ),
    [paperA, paperB],
  );

  const ocrPlan = useMemo(() => planOcrPages(DEMO_SCANNED_PAGES), []);
  const textbookChunks = useMemo(
    () => hierarchicalChunk('udl-541', DEMO_TEXTBOOK_EXCERPT, { maxChunkChars: 260 }),
    [],
  );

  async function handlePdfUpload(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setIsParsing(true);
    setLastDuplicate(null);

    try {
      const pdfjs = await import('pdfjs-dist');
      const workerMod = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
      pdfjs.GlobalWorkerOptions.workerSrc = workerMod.default;

      for (const file of Array.from(fileList)) {
        setUploadStatus(`正在读取 ${file.name}…`);
        const rawBuf = await file.arrayBuffer();
        // Keep an untouched copy for IndexedDB storage since pdf.js transfers/detaches typed arrays
        const storageBuf = rawBuf.slice(0);
        const doc = await pdfjs.getDocument({ data: new Uint8Array(rawBuf) }).promise;

        const maxPages = Math.min(doc.numPages, 600);
        let mathLines = 0;
        const parsedPages: PdfPage[] = [];

        for (let p = 1; p <= maxPages; p++) {
          if (p % 25 === 0 || p === 1) {
            setUploadStatus(`正在解析 ${file.name} · 第 ${p} / ${doc.numPages} 页…`);
            await new Promise((r) => setTimeout(r, 0));
          }
          const page = await doc.getPage(p);
          const content = await page.getTextContent();
          const lines: PdfTextLine[] = content.items
            .filter(
              (
                item,
              ): item is {
                str: string;
                transform: number[];
                width: number;
                height: number;
                dir: string;
                fontName: string;
                hasEOL: boolean;
              } =>
                'str' in item &&
                'transform' in item &&
                typeof item.str === 'string' &&
                item.str.trim().length > 0,
            )
            .map((item) => ({
              str: item.str,
              x: item.transform[4] ?? 0,
              y: item.transform[5] ?? 0,
              w: item.width ?? 0,
              h: item.height ?? 0,
            }));
          const ordered = orderLines(lines);
          for (const l of ordered) {
            if (detectMath(l.str)) mathLines += 1;
          }
          parsedPages.push({
            num: p,
            text: ordered.map((l) => l.str).join('\n'),
            lines: ordered,
          });
        }

        const ocrTargets = planOcrPages(parsedPages, { maxPages: 3 }).filter((t) => {
          const pg = parsedPages.find((r) => r.num === t.page);
          return pg && pg.text.trim().length < 20;
        });

        let ocrPagesRun = 0;
        if (ocrTargets.length > 0 && typeof document !== 'undefined') {
          setUploadStatus(`检测到 ${ocrTargets.length} 个扫描/无文字层页面，启动本地 Tesseract OCR…`);
          const { createWorker } = await import('tesseract.js');
          const worker = await createWorker('eng');
          try {
            for (const target of ocrTargets) {
              const page = await doc.getPage(target.page);
              const viewport = page.getViewport({ scale: 1.5 });
              const canvas = document.createElement('canvas');
              canvas.width = viewport.width;
              canvas.height = viewport.height;
              const ctx = canvas.getContext('2d');
              if (ctx) {
                await page.render({ canvasContext: ctx, viewport, canvas }).promise;
                const ocrRes = await worker.recognize(canvas);
                const idx = parsedPages.findIndex((r) => r.num === target.page);
                const recognized = ocrRes.data.text.trim();
                if (idx !== -1 && recognized) {
                  parsedPages[idx] = {
                    num: target.page,
                    text: recognized,
                    lines: recognized
                      .split(/\r?\n/)
                      .map((s) => s.trim())
                      .filter(Boolean)
                      .map((str, i) => ({ str, x: 40, y: Math.max(20, 760 - i * 18), w: 480, h: 14 })),
                  };
                  ocrPagesRun += 1;
                }
              }
            }
          } finally {
            await worker.terminate();
          }
        }

        const fullJoined = parsedPages.map((p) => p.text).join('\f');
        const arxivParsed = parseArxivId(file.name) ?? parseArxivId(fullJoined.slice(0, 600));
        const cleanTitle = file.name.replace(/\.pdf$/i, '');
        const paperId = `upload-${cleanTitle.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5.-]+/gi, '-')}-${Date.now().toString(36).slice(-4)}`;

        const { paper, duplicate } = await addPaper(
          {
            id: paperId,
            title: cleanTitle,
            arxivId: arxivParsed
              ? arxivParsed.version !== undefined
                ? `${arxivParsed.base}v${arxivParsed.version}`
                : arxivParsed.base
              : undefined,
            year: new Date().getFullYear(),
            pageCount: doc.numPages,
            text: fullJoined,
            pages: parsedPages,
            mathLines,
            ocrPagesRun,
            hasBinary: true,
            source: 'upload',
          },
          storageBuf,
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
          pageCount: doc.numPages,
          mathLines,
          ocrPagesRun,
          chunksCount: paper.chunks.length,
          outlineCount: paper.outline.length,
          captionsCount: paper.captions.length,
          sampleText: parsedPages
            .slice(0, 3)
            .map((p) => `[第 ${p.num} 页]\n${p.text.slice(0, 480)}`)
            .join('\n\n'),
        });

        setUploadStatus(
          `已入库「${paper.title}」：共 ${doc.numPages} 页 · 分层切片 ${paper.chunks.length} 块 · 目录 ${paper.outline.length} 项 · 图表题注 ${paper.captions.length} 条 · 公式行 ${mathLines}${ocrPagesRun ? ` · 本地 OCR ${ocrPagesRun} 页` : ''}`,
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
    await removePaper(dropId);
    setActivePaperId(keepId);
    setLastDuplicate(null);
    setUploadStatus(`已完成去重合并：保留推荐版本，移除冗余旧稿。`);
  }

  return (
    <div className="sw-enter flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-line pb-4">
        <div>
          <div className="font-mono text-[10.5px] font-medium tracking-[0.08em] text-ink-3 uppercase">
            MULTIMODAL LIBRARY &amp; SEMANTIC DEDUP
          </div>
          <h1 className="mt-0.5 mb-0 text-[22px] font-semibold tracking-[-0.02em] text-ink">
            文献库与多模态解析
          </h1>
          <p className="mt-1 mb-0 text-xs text-ink-2 tabular-nums">
            工作区已持久化 {papers.length} 篇文献 · 上传的 PDF 自动同步至科研问答与精读器
          </p>
        </div>
        <div className="sw-segmented">
          {[
            { id: 'library', label: `文献库 (${papers.length})` },
            { id: 'dedup', label: '跨版本对比' },
            { id: 'ocr', label: '扫描件 OCR' },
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
              <span className="text-sm font-semibold text-ink">上传本地 PDF 论文 / 扫描件 / 教材</span>
              <span className="text-xs text-ink-3">支持多选 · 浏览器本地解析与 IndexedDB 原件存储</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isParsing}
                onClick={() =>
                  void handleLoadRealArxivPdf('1706.03762v7', 'Attention Is All You Need (1706.03762v7 · 真实原件)')
                }
                className="rounded-lg bg-cta px-3 py-1.5 text-xs font-semibold text-cta-ink transition-all duration-150 hover:bg-cta-hover active:scale-[0.985] disabled:opacity-50"
              >
                一键载入真实 15 页 Transformer v7 原件
              </button>
              <button
                type="button"
                disabled={isParsing}
                onClick={() =>
                  void handleLoadRealArxivPdf('1706.03762v1', 'Attention Is All You Need (1706.03762v1 · 旧版原件)')
                }
                className="rounded-lg border border-line-field bg-bg-soft px-3 py-1.5 text-xs font-medium text-ink transition-all duration-150 hover:border-line-strong hover:bg-surface-hover active:scale-[0.985] disabled:opacity-50"
              >
                载入 v1 旧版验证真实去重
              </button>
            </div>
            <label className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-line-field bg-bg-soft px-4 py-5 text-center transition hover:border-ink-3">
              <span className="text-xs font-medium text-ink">
                {isParsing ? '正在解析文档结构与公式…' : '点击选择或拖入 PDF 文件（可一次上传 v1 与 v7 验证自动语义去重）'}
              </span>
              <span className="text-[11px] text-ink-3">双栏版式还原 · LaTeX 公式特征识别 · 扫描页 Tesseract OCR · 目录与图表提取</span>
              <input
                type="file"
                accept="application/pdf"
                multiple
                disabled={isParsing}
                onChange={(e) => void handlePdfUpload(e.target.files)}
                className="sr-only"
              />
            </label>
            <p className="m-0 text-xs text-ink-2">{uploadStatus}</p>

            {lastDuplicate && (
              <div className="rounded-xl border border-warn/40 bg-warn/10 p-3.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-warn">
                    检测到语义重复 / 版本演进（相似度 {(lastDuplicate.match.diff.textSimilarity * 100).toFixed(1)}%）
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
                  新上传「{lastDuplicate.newPaperTitle}」与库内「{lastDuplicate.match.existingTitle}」属于同一研究工作（原因：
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
                  <span className="font-semibold text-ink">最新解析结果：{parsedPreview.title}</span>
                  <div className="flex items-center gap-2">
                    <span className="text-ink-3">
                      {parsedPreview.pageCount} 页 · {parsedPreview.chunksCount} 切片 · {parsedPreview.outlineCount} 目录 ·{' '}
                      {parsedPreview.captionsCount} 图表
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
            <div className="flex items-center justify-between">
              <h2 className="m-0 text-sm font-semibold text-ink">工作区文献库</h2>
              <span className="text-[11px] text-ink-3">所有入库文献均可被首页 Agent 检索与精读器溯源</span>
            </div>
            <div className="flex flex-col gap-2">
              {papers.map((p) => {
                const isActive = p.id === activePaperId;
                return (
                  <div
                    key={p.id}
                    className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 text-xs transition ${
                      isActive ? 'border-line-strong bg-bg-soft shadow-card' : 'border-line bg-bg-soft/60 hover:border-line-field'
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
                          <span className="rounded bg-card px-1.5 py-0.5 text-[10px] text-ink-2">arXiv 导入</span>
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
                          onClick={() => void removePaper(p.id)}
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
              判定：<strong className="text-ink">{dedup.isSameWork ? '同源/语义重复文献' : '不同文献'}</strong>
              {dedup.baseArxivId ? ` · arXiv ${dedup.baseArxivId}` : ''} · 文本相似度{' '}
              {(dedup.textSimilarity * 100).toFixed(1)}% · 建议保留{' '}
              <strong className="text-teal">
                {papers.find((p) => p.id === dedup.recommendedKeepId)?.title ?? dedup.recommendedKeepId}
              </strong>
            </span>
            <span>
              新增 {dedup.summary.addedParagraphs} · 修订 {dedup.summary.modifiedParagraphs} · 删除{' '}
              {dedup.summary.removedParagraphs} · 一致 {dedup.summary.unchangedParagraphs}
            </span>
          </div>

          <div className="flex flex-col gap-2">
            {dedup.hunks.slice(0, 30).map((h, i) => (
              <div key={i} className="rounded-xl border border-line bg-bg-soft p-3 text-xs leading-relaxed">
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
          <p className="m-0 text-xs text-ink-2">
            针对无文字层的扫描版 PDF（如 <code>1706.03762v1_img.pdf</code>），系统仅对首页及字符数少于 20
            字的页面调度本地 Tesseract OCR，避免对高清电子页做无效识别。切换到「文献库」上传真实扫描 PDF 即可自动运行。
          </p>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {ocrPlan.map((p) => (
              <div key={p.page} className="rounded-xl border border-line bg-bg-soft p-3 text-xs">
                <div className="font-bold text-ink">第 {p.page} 页</div>
                <div className="mt-1 text-ink-2">{p.reason}</div>
              </div>
            ))}
          </div>
        </section>
      )}

      {activeTab === 'textbook' && (
        <section className="zhicheng-card flex flex-col gap-2.5">
          <p className="m-0 text-xs text-ink-2">
            针对 500+ 页超长教材（如 <code>UnderstandingDeepLearning</code>），按 <code>Chapter / Section / Page</code>{' '}
            三层锚点自动切分并标注公式块，供跨章节精准溯源检索。
          </p>
          {textbookChunks.map((c) => (
            <div key={c.id} className="rounded-xl border border-line bg-bg-soft p-3 text-xs">
              <div className="flex flex-wrap items-center gap-2 font-semibold text-ink">
                <span>{c.chapter}</span>
                <span className="text-ink-3">·</span>
                <span>{c.section}</span>
                <span className="text-teal">P.{c.pageStart}</span>
                {c.hasMath && <span className="rounded bg-card px-1.5 py-0.5 text-[10px] text-ink-2">含公式</span>}
              </div>
              <p className="mt-1 mb-0 text-ink-2">{c.text}</p>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
