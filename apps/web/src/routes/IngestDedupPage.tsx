import { useState } from 'react';
import {
  DEMO_PAPER_V1,
  DEMO_PAPER_V7,
  DEMO_SCANNED_PAGES,
  DEMO_TEXTBOOK_EXCERPT,
  comparePaperVersions,
  detectMath,
  hierarchicalChunk,
  orderLines,
  planOcrPages,
  type PdfTextLine,
} from '@scholarweave/research-engine';

export function IngestDedupPage() {
  const [activeTab, setActiveTab] = useState<'dedup' | 'ocr' | 'textbook' | 'upload'>('dedup');
  const [uploadStatus, setUploadStatus] = useState<string>('尚未上传本地 PDF，可点击上方按钮选择任意论文 PDF 进行浏览器端双栏解析与公式检测。');
  const [parsedPreview, setParsedPreview] = useState<{
    pageCount: number;
    mathLines: number;
    sampleText: string;
  } | null>(null);

  const dedup = comparePaperVersions(DEMO_PAPER_V1, DEMO_PAPER_V7);
  const ocrPlan = planOcrPages(DEMO_SCANNED_PAGES);
  const textbookChunks = hierarchicalChunk('udl-541', DEMO_TEXTBOOK_EXCERPT, { maxChunkChars: 260 });

  async function handlePdfUpload(file: File | undefined) {
    if (!file) return;
    setUploadStatus(`正在使用 pdfjs-dist 解析 ${file.name}（双栏阅读顺序重排 + 数学公式识别）…`);
    try {
      const pdfjs = await import('pdfjs-dist');
      const workerMod = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
      pdfjs.GlobalWorkerOptions.workerSrc = workerMod.default;
      const buf = await file.arrayBuffer();
      const doc = await pdfjs.getDocument({ data: buf }).promise;
      const maxPages = Math.min(doc.numPages, 5);
      let mathLines = 0;
      const pageTexts: string[] = [];

      for (let p = 1; p <= maxPages; p++) {
        const page = await doc.getPage(p);
        const content = await page.getTextContent();
        const lines: PdfTextLine[] = content.items
          .filter(
            (item): item is { str: string; transform: number[]; width: number; height: number; dir: string; fontName: string; hasEOL: boolean } =>
              'str' in item && 'transform' in item && typeof item.str === 'string' && item.str.trim().length > 0,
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
        pageTexts.push(`[第 ${p} 页]\n${ordered.map((l) => l.str).join(' ')}`);
      }

      setParsedPreview({
        pageCount: doc.numPages,
        mathLines,
        sampleText: pageTexts.join('\n\n').slice(0, 1800),
      });
      setUploadStatus(
        `解析完成：共 ${doc.numPages} 页（已抽取前 ${maxPages} 页双栏文本，检测到 ${mathLines} 条数学公式特征行）。`,
      );
    } catch (err) {
      setUploadStatus(`解析失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <section className="zhicheng-card">
        <span className="rounded-[var(--r-pill)] bg-gold-wash px-3 py-1 text-xs font-semibold text-gold-ink">
          Module 1 · PDF 解析、扫描件 OCR 与语义去重
        </span>
        <h1 className="mt-2 text-2xl font-bold text-ink">
          跨版本去重 (1706.03762v1 vs v7)、扫描件 OCR 与长教材分层分块
        </h1>
        <div className="mt-4 flex flex-wrap gap-2">
          {[
            { id: 'dedup', label: '1. 跨版本语义去重 (v1 vs v7)' },
            { id: 'ocr', label: '2. 扫描件 OCR 选页 (v1_img.pdf)' },
            { id: 'textbook', label: '3. 541页教材分层分块 (UDL)' },
            { id: 'upload', label: '4. 上传真实 PDF 实测' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as typeof activeTab)}
              className={
                activeTab === tab.id
                  ? 'rounded-[var(--r-pill)] bg-gold-ink px-4 py-2 text-xs font-semibold text-white'
                  : 'rounded-[var(--r-pill)] border border-line bg-bg-soft px-4 py-2 text-xs font-medium text-ink-2 hover:bg-gold-wash'
              }
            >
              {tab.label}
            </button>
          ))}
        </div>
      </section>

      {activeTab === 'dedup' && (
        <section className="zhicheng-card flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
            <div>
              <h2 className="m-0 text-lg font-bold text-ink">
                语义去重判定：{dedup.isSameWork ? '同一论文不同版本（已自动归并）' : '不同论文'}
              </h2>
              <p className="mt-1 text-xs text-ink-2">
                arXiv 基础号：{dedup.baseArxivId} · 标题相似度 {(dedup.titleSimilarity * 100).toFixed(1)}% · 全文 3-gram 相似度{' '}
                {(dedup.textSimilarity * 100).toFixed(1)}% · 推荐保留：<strong className="text-teal">{dedup.recommendedKeepId}</strong>
              </p>
            </div>
            <div className="flex gap-2 text-xs font-semibold">
              <span className="rounded-[var(--r-pill)] bg-ok-wash px-3 py-1 text-ok-ink">
                新增 {dedup.summary.addedParagraphs} 段
              </span>
              <span className="rounded-[var(--r-pill)] bg-warn-wash px-3 py-1 text-warn">
                修订 {dedup.summary.modifiedParagraphs} 段
              </span>
              <span className="rounded-[var(--r-pill)] bg-bg-soft px-3 py-1 text-ink-2">
                未变 {dedup.summary.unchangedParagraphs} 段
              </span>
            </div>
          </div>

          <div className="flex flex-col gap-3">
            {dedup.hunks.map((h, i) => (
              <div
                key={i}
                className="rounded-[var(--r-md)] border border-line bg-bg-soft p-3 text-xs leading-relaxed"
              >
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="font-semibold text-ink">{h.section}</span>
                  <span
                    className={
                      h.kind === 'added'
                        ? 'rounded bg-ok-wash px-2 py-0.5 font-semibold text-ok-ink'
                        : h.kind === 'modified'
                          ? 'rounded bg-warn-wash px-2 py-0.5 font-semibold text-warn'
                          : 'rounded bg-card px-2 py-0.5 text-ink-3'
                    }
                  >
                    {h.kind === 'added' ? 'v7 新增' : h.kind === 'modified' ? 'v7 修订' : '内容一致'}
                  </span>
                </div>
                {h.kind === 'modified' ? (
                  <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                    <div className="rounded bg-danger-wash/50 p-2 text-ink-2">
                      <strong className="block text-danger">v1 原文</strong>
                      {h.v1Text}
                    </div>
                    <div className="rounded bg-ok-wash/50 p-2 text-ink">
                      <strong className="block text-ok-ink">v7 修订</strong>
                      {h.v2Text}
                    </div>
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
          <h2 className="m-0 text-lg font-bold text-ink">
            扫描版 PDF OCR 选页规划（{DEMO_SCANNED_PAGES.length} 页样本，精准跳过已有文字层页面）
          </h2>
          <p className="m-0 text-sm text-ink-2">
            针对 <code>1706.03762v1_img.pdf</code> 类扫描件，内核仅对「首页」及「文字层 &lt; 20 字符」的贫瘠页启动本地 Tesseract WASM OCR（<code>chi_sim+eng</code>），避免重复算力浪费。
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {ocrPlan.map((p) => (
              <div key={p.page} className="rounded-[var(--r-md)] border border-line bg-bg-soft p-3">
                <div className="text-sm font-bold text-ink">第 {p.page} 页 · 已排入 OCR 队列</div>
                <div className="mt-1 text-xs text-ink-2">{p.reason}</div>
              </div>
            ))}
          </div>
        </section>
      )}

      {activeTab === 'textbook' && (
        <section className="zhicheng-card flex flex-col gap-3">
          <h2 className="m-0 text-lg font-bold text-ink">
            超长教材分层分块（Understanding Deep Learning 541 页模型架构示例）
          </h2>
          <p className="m-0 text-sm text-ink-2">
            通过 <code>\f</code> 换页符与 <code>Chapter / Section</code> 状态机，把数百页教材按「章 → 节 → 页码 → 段落」切片并标注公式块，使 RAG 检索可 O(1) 先按章节过滤再精排。
          </p>
          <div className="flex flex-col gap-2.5">
            {textbookChunks.map((c) => (
              <div key={c.id} className="rounded-[var(--r-md)] border border-line bg-bg-soft p-3 text-xs">
                <div className="flex flex-wrap items-center gap-2 font-semibold text-ink">
                  <span className="rounded bg-gold-wash px-2 py-0.5 text-gold-ink">{c.chapter}</span>
                  <span>{c.section}</span>
                  <span className="text-teal">P.{c.pageStart}</span>
                  {c.hasMath && <span className="rounded bg-teal-wash px-2 py-0.5 text-teal">含公式特征</span>}
                </div>
                <p className="mt-1.5 mb-0 text-ink-2">{c.text}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {activeTab === 'upload' && (
        <section className="zhicheng-card flex flex-col gap-4">
          <h2 className="m-0 text-lg font-bold text-ink">浏览器端真实 PDF 双栏解析器（pdfjs-dist）</h2>
          <input
            type="file"
            accept="application/pdf"
            onChange={(e) => void handlePdfUpload(e.target.files?.[0])}
            className="block w-full rounded-[var(--r-md)] border border-line-field bg-bg-soft p-3 text-sm"
          />
          <p className="m-0 text-sm text-ink-2">{uploadStatus}</p>
          {parsedPreview && (
            <div className="rounded-[var(--r-md)] border border-line bg-bg-soft p-4 text-xs leading-relaxed text-ink">
              <div className="mb-2 font-semibold text-teal">
                总页数：{parsedPreview.pageCount} · 检测到公式特征行：{parsedPreview.mathLines}
              </div>
              <pre className="m-0 whitespace-pre-wrap font-sans">{parsedPreview.sampleText}</pre>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
