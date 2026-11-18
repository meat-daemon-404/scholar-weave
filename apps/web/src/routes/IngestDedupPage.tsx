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
  const [uploadStatus, setUploadStatus] = useState('选择本地 PDF（支持双栏文献、扫描件自动 OCR 及 500+ 页长教材分层切片）');
  const [parsedPreview, setParsedPreview] = useState<{
    pageCount: number;
    mathLines: number;
    ocrPagesRun: number;
    chunksCount: number;
    sampleText: string;
  } | null>(null);

  const dedup = comparePaperVersions(DEMO_PAPER_V1, DEMO_PAPER_V7);
  const ocrPlan = planOcrPages(DEMO_SCANNED_PAGES);
  const textbookChunks = hierarchicalChunk('udl-541', DEMO_TEXTBOOK_EXCERPT, { maxChunkChars: 260 });

  async function handlePdfUpload(file: File | undefined) {
    if (!file) return;
    setUploadStatus(`正在读取 ${file.name}…`);
    try {
      const pdfjs = await import('pdfjs-dist');
      const workerMod = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
      pdfjs.GlobalWorkerOptions.workerSrc = workerMod.default;
      const buf = await file.arrayBuffer();
      const doc = await pdfjs.getDocument({ data: buf }).promise;

      const maxPages = Math.min(doc.numPages, 600);
      let mathLines = 0;
      const rawPages: Array<{ num: number; text: string }> = [];

      for (let p = 1; p <= maxPages; p++) {
        if (p % 25 === 0) {
          setUploadStatus(`正在解析第 ${p} / ${doc.numPages} 页…`);
          await new Promise((r) => setTimeout(r, 0));
        }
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
        rawPages.push({ num: p, text: ordered.map((l) => l.str).join('\n') });
      }

      // 扫描页自动规划并用 Tesseract.js 对前 3 页贫瘠页执行真实本地 OCR
      const ocrTargets = planOcrPages(rawPages, { maxPages: 3 }).filter((t) => {
        const pg = rawPages.find((r) => r.num === t.page);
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
              const idx = rawPages.findIndex((r) => r.num === target.page);
              if (idx !== -1 && ocrRes.data.text.trim()) {
                rawPages[idx] = { num: target.page, text: ocrRes.data.text.trim() };
                ocrPagesRun += 1;
              }
            }
          }
        } finally {
          await worker.terminate();
        }
      }

      const fullJoined = rawPages.map((p) => p.text).join('\f');
      const chunks = hierarchicalChunk(file.name, fullJoined);

      setParsedPreview({
        pageCount: doc.numPages,
        mathLines,
        ocrPagesRun,
        chunksCount: chunks.length,
        sampleText: rawPages
          .slice(0, 4)
          .map((p) => `[第 ${p.num} 页]\n${p.text.slice(0, 500)}`)
          .join('\n\n'),
      });
      setUploadStatus(
        `解析完成：共 ${doc.numPages} 页 · 分层切片 ${chunks.length} 块 · 公式特征行 ${mathLines}${ocrPagesRun ? ` · 已完成 ${ocrPagesRun} 页本地 OCR` : ''}`,
      );
    } catch (err) {
      setUploadStatus(`解析失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="m-0 text-xl font-bold text-ink">文献解析与去重</h1>
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'dedup', label: '版本对比' },
            { id: 'ocr', label: '扫描件 OCR' },
            { id: 'textbook', label: '教材切分' },
            { id: 'upload', label: '上传 PDF' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as typeof activeTab)}
              className={
                activeTab === tab.id
                  ? 'rounded-full bg-white px-3.5 py-1.5 text-xs font-semibold text-black'
                  : 'rounded-full border border-line bg-card px-3.5 py-1.5 text-xs text-ink-2 hover:text-ink'
              }
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {activeTab === 'dedup' && (
        <section className="zhicheng-card flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-2">
            <span>
              <strong>{dedup.baseArxivId}</strong> · 相似度 {(dedup.textSimilarity * 100).toFixed(1)}% · 建议保留{' '}
              <strong className="text-teal">{dedup.recommendedKeepId}</strong>
            </span>
            <span>
              新增 {dedup.summary.addedParagraphs} · 修订 {dedup.summary.modifiedParagraphs} · 一致 {dedup.summary.unchangedParagraphs}
            </span>
          </div>
          <div className="flex flex-col gap-2">
            {dedup.hunks.map((h, i) => (
              <div key={i} className="rounded-xl border border-line bg-bg-soft p-3 text-xs leading-relaxed">
                <div className="mb-1 flex items-center justify-between font-semibold">
                  <span className="text-ink">{h.section}</span>
                  <span className={h.kind === 'added' ? 'text-ok-ink' : h.kind === 'modified' ? 'text-warn' : 'text-ink-3'}>
                    {h.kind === 'added' ? '新增' : h.kind === 'modified' ? '修订' : '一致'}
                  </span>
                </div>
                {h.kind === 'modified' ? (
                  <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                    <div className="rounded-lg bg-danger-wash/40 p-2 text-ink-2">v1：{h.v1Text}</div>
                    <div className="rounded-lg bg-ok-wash/40 p-2 text-ink">v7：{h.v2Text}</div>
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
          <p className="m-0 text-xs text-ink-2">仅对首页和文字层不足 20 字的页面执行本地识别，跳过已有文字层的页面；切换到「上传 PDF」可直接上传真实扫描件验证。</p>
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
          {textbookChunks.map((c) => (
            <div key={c.id} className="rounded-xl border border-line bg-bg-soft p-3 text-xs">
              <div className="flex flex-wrap items-center gap-2 font-semibold text-ink">
                <span>{c.chapter}</span>
                <span className="text-ink-3">·</span>
                <span>{c.section}</span>
                <span className="text-teal">P.{c.pageStart}</span>
              </div>
              <p className="mt-1 mb-0 text-ink-2">{c.text}</p>
            </div>
          ))}
        </section>
      )}

      {activeTab === 'upload' && (
        <section className="zhicheng-card flex flex-col gap-3">
          <input
            type="file"
            accept="application/pdf"
            onChange={(e) => void handlePdfUpload(e.target.files?.[0])}
            className="block w-full rounded-xl border border-line-field bg-bg-soft p-3 text-xs"
          />
          <p className="m-0 text-xs text-ink-2">{uploadStatus}</p>
          {parsedPreview && (
            <pre className="m-0 max-h-80 overflow-auto whitespace-pre-wrap rounded-xl border border-line bg-bg-soft p-3 font-sans text-xs text-ink">
              {parsedPreview.sampleText}
            </pre>
          )}
        </section>
      )}
    </div>
  );
}
