import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ChevronDown, FileText, ListTree } from 'lucide-react';
import { extractPaperMetadata } from '@scholarweave/research-engine';
import { useStudioUi, type WorkspacePaper } from '../lib/workspace-store';
import { openLocalPdf } from '../lib/use-pdf-document';
import { PaperTarget } from './PaperTarget';
import './paper-cover.css';

// Use pages with figures and tables when the index has them. Keep the first
// page, skip duplicates and never substitute an illustration or another paper.
function pageChoices(pageCount: number, captions: WorkspacePaper['captions']) {
  const pages = new Set([1]);
  for (const kind of ['figure', 'table']) {
    const item = captions.find(
      (c) => c.kind === kind && !pages.has(c.page) && c.page > 1 && c.page <= pageCount,
    );
    if (item) pages.add(item.page);
  }
  for (const n of [Math.ceil(pageCount / 2), pageCount, 2]) {
    if (pages.size < 3 && n <= pageCount) pages.add(n);
  }
  return Array.from(pages);
}

function PageFan({ paper, open }: { paper: WorkspacePaper; open: (num: number) => void }) {
  const pages = useMemo(
    () => pageChoices(paper.pageCount, paper.captions),
    [paper.captions, paper.pageCount],
  );
  const stack = useRef<HTMLDivElement>(null);
  const [renderedPages, setRenderedPages] = useState<number[] | null>(null);
  const painted = renderedPages ?? [];
  useEffect(() => {
    const group = stack.current;
    if (!group) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function paint(el: HTMLDivElement) {
      const rendered: number[] = [];
      try {
        const doc = await openLocalPdf(paper.id, signal);
        if (signal.aborted || !doc) return;
        for (const num of pages) {
          const canvas = el.querySelector<HTMLCanvasElement>('canvas[data-page="' + num + '"]');
          if (!canvas || num > doc.numPages) continue;
          try {
            const page = await doc.getPage(num);
            if (signal.aborted) return;
            const natural = page.getViewport({ scale: 1 });
            const viewport = page.getViewport({
              scale: Math.min(360 / natural.width, 460 / natural.height),
            });
            canvas.width = Math.ceil(viewport.width);
            canvas.height = Math.ceil(viewport.height);
            await page.render({ canvas, viewport }).promise;
            if (signal.aborted) return;
            rendered.push(num);
          } catch {
            if (signal.aborted) return;
          }
        }
      } catch {
        // The text index and reader remain available without a cached file.
      } finally {
        if (!signal.aborted) setRenderedPages(rendered);
        controller.abort();
      }
    }
    // Drop superseded previews in a batch import before opening a PDF worker.
    const timer = setTimeout(() => void paint(group), 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [paper.id, pages]);

  return (
    <div
      ref={stack}
      role="group"
      aria-label="PDF 原页速览"
      className="paper-fan"
      data-count={painted.length}
    >
      {painted.length === 0 && (
        <div className="paper-preview-state" role="status">
          <FileText size={22} aria-hidden />
          {renderedPages === null ? '正在生成原页预览' : '原页预览不可用'}
        </div>
      )}
      {pages.map((num, i) => (
        <button
          type="button"
          key={num}
          hidden={!painted.includes(num)}
          data-slot={painted.indexOf(num)}
          onClick={() => open(num)}
          aria-label={'打开 PDF 第 ' + num + ' 页'}
          title={'精读第 ' + num + ' 页'}
        >
          <canvas data-page={num} aria-hidden="true" />
          <span>{i === 0 ? '首页' : '第 ' + num + ' 页'}</span>
        </button>
      ))}
    </div>
  );
}

export function PaperCover({
  paper,
  selected,
  busy,
}: {
  paper: WorkspacePaper;
  selected: WorkspacePaper[];
  busy: boolean;
}) {
  const originals = selected.filter((p) => p.hasBinary && p.pages?.length);
  const { openCitationInReader, setStudioExpanded } = useStudioUi();
  const header = paper.text.slice(0, 2500);
  const firstPage = paper.pages?.[0];
  const name = useMemo(() => {
    if (!header || firstPage?.ocrStatus) return paper.title;
    const title = extractPaperMetadata(header, paper.title, paper.arxivId).title;
    // On a file without an arXiv identifier, corroborate the candidate
    // with a prominent heading before displaying it instead of the filename.
    const lines = firstPage?.lines.slice(0, 24) ?? [];
    const heights = lines
      .map((l) => l.h ?? 0)
      .filter((v) => v > 0)
      .sort((a, b) => a - b);
    const typical = heights[Math.floor(heights.length / 2)] ?? 0;
    const heading = lines.find((l) => l.str.trim() === title);
    const prominent = typical > 0 && (heading?.h ?? 0) >= typical * 1.22;
    return (paper.arxivId || prominent) &&
      title &&
      title.length < 95 &&
      header.includes(title) &&
      !/[.!?,;。]$/.test(title)
      ? title
      : paper.title;
  }, [paper.title, firstPage, paper.arxivId, header]);
  const chapters = paper.outline.filter(
    (n) => n.page > 0 && n.page <= paper.pageCount && n.title.trim(),
  );
  function open(page: number) {
    setStudioExpanded(true);
    openCitationInReader({ paperId: paper.id, page, snippet: '' });
  }
  return (
    <div className="cover-work paper-cover">
      <div className="cover-caption">
        <FileText size={16} />
        PDF 原件 · {paper.pageCount} 页
        {originals.length > 1 && originals.includes(paper) ? (
          <PaperTarget paper={paper} papers={originals} busy={busy} />
        ) : (
          selected.length > 1 && <span>已选 {selected.length} 篇文献</span>
        )}
      </div>
      <h1 title={name} aria-label={name} data-long={name.length > 48}>
        {name.split(/(?=[_-])/).map((part, i) => (
          <Fragment key={i}>
            {i > 0 && <wbr />}
            {part}
          </Fragment>
        ))}
      </h1>
      <p>
        {[
          name !== paper.title && paper.title.length <= 24 ? paper.title : '',
          chapters.length ? chapters.length + ' 节目录' : '',
          paper.captions.length ? paper.captions.length + ' 条题注' : '',
          paper.ocrPagesRun ? 'OCR 识别 ' + paper.ocrPagesRun + ' 页' : '',
        ]
          .filter(Boolean)
          .join(' · ') || '可直接提问或在原页中阅读'}
      </p>
      <div className="paper-actions-row">
        <button type="button" className="cover-link" onClick={() => open(1)}>
          打开精读 <ArrowRight size={17} />
        </button>
        {chapters.length > 0 && (
          <label className="paper-chapter">
            <ListTree size={16} aria-hidden /> 直达章节 <ChevronDown size={14} aria-hidden />
            <select
              aria-label="直达章节"
              value=""
              onChange={(event) => {
                const dest = chapters[Number(event.target.value)];
                if (!event.target.value || !dest) return;
                const line = paper.pages
                  ?.find((p) => p.num === dest.page)
                  ?.lines.find((line) => line.str.includes(dest.title));
                openCitationInReader({
                  paperId: paper.id,
                  page: dest.page,
                  snippet: line ? dest.title : '',
                });
              }}
            >
              <option value="" disabled>
                选择章节
              </option>
              {chapters.map((c, i) => (
                <option key={c.id + '-' + i} value={i}>
                  {c.title} · 第 {c.page} 页
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <PageFan paper={paper} open={open} />
    </div>
  );
}
