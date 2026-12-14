import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import type { PageViewport, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { BookOpen, Crosshair, Maximize2, Minus, Plus, Scan, X } from 'lucide-react';
import { pdfFallback, type PdfSource } from '../lib/use-pdf-document';
import { pageBounds, type PaperBox, type originalLine } from '../lib/pdf-focus';
import './pdf-original.css';

// Scope horizontal keys to the magnified sheet, including when focus is on
// its zoom controls. At either edge do not fall through to the page shortcut.
function pan(event: KeyboardEvent, frame: HTMLDivElement | null) {
  if (
    !frame ||
    event.defaultPrevented ||
    event.nativeEvent.isComposing ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') ||
    frame.scrollWidth <= frame.clientWidth
  )
    return;
  event.preventDefault();
  frame.scrollLeft += event.key === 'ArrowRight' ? 40 : -40;
}

function centre(frame: HTMLDivElement | null) {
  if (!frame) return;
  const target = frame.querySelector<HTMLElement>('.pdf-line-mark');
  if (!target) return;
  const bounds = frame.getBoundingClientRect();
  const mark = target.getBoundingClientRect();
  frame.scrollLeft +=
    mark.left - bounds.left - frame.clientLeft + (mark.width - frame.clientWidth) / 2;
  frame.scrollTop +=
    mark.top - bounds.top - frame.clientTop + (mark.height - frame.clientHeight) / 2;
}

function PageSheet({
  canvas,
  box,
  width,
}: {
  canvas: RefObject<HTMLCanvasElement | null>;
  box: PaperBox | null;
  width: string;
}) {
  return (
    <div className="pdf-paper" style={{ width }}>
      <canvas ref={canvas} aria-hidden="true" />
      {box && (
        <span
          aria-hidden="true"
          className="pdf-line-mark"
          style={{
            left: box.left * 100 + '%',
            top: box.top * 100 + '%',
            width: box.width * 100 + '%',
            height: box.height * 100 + '%',
          }}
        />
      )}
    </div>
  );
}

interface Props {
  source: PdfSource;
  page: number;
  title: string;
  line: ReturnType<typeof originalLine>;
  scale: number;
  controls?: ReactNode;
  fullPage?: boolean;
}

export function PdfOriginal({ source, page, title, line, scale, controls, fullPage }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const preview = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const enlarged = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [render, setRender] = useState<PageViewport | string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [whole, setWhole] = useState(false);
  const doc = source && 'doc' in source ? source.doc : null;
  const problem =
    source && 'error' in source ? source.error : typeof render === 'string' ? render : null;
  const viewport = render && typeof render !== 'string' ? render : null;
  const box = line && viewport ? pageBounds(line, viewport) : null;

  useEffect(() => {
    const bitmap = canvas.current;
    if (!doc || !bitmap) return;
    let cancelled = false;
    let task: RenderTask | undefined;
    async function paint(pdf: PDFDocumentProxy, output: HTMLCanvasElement) {
      try {
        if (page < 1 || page > pdf.numPages) throw new Error('原件中没有这一页。');
        const sheet = await pdf.getPage(page);
        if (cancelled) return;
        // Bounded high-resolution raster. The two views share these pixels,
        // and changing the visual scale never re-opens the document.
        const size = sheet.getViewport({ scale: 1 });
        const factor = Math.min(
          3,
          2400 / size.width,
          3000 / size.height,
          Math.sqrt(5000000 / (size.width * size.height)),
        );
        const view = sheet.getViewport({ scale: factor });
        output.width = Math.ceil(view.width);
        output.height = Math.ceil(view.height);
        task = sheet.render({ canvas: output, viewport: view });
        await task.promise;
        if (!cancelled) setRender(view);
      } catch (err) {
        if (!cancelled) setRender(pdfFallback(err));
      }
    }
    void paint(doc, bitmap);
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, page]);

  // ResizeObserver also covers changes in split width and projector resolution.
  // Primitive dependencies keep unrelated renders from stealing a manual scroll.
  const left = box?.left,
    top = box?.top,
    width = box?.width,
    height = box?.height;
  useLayoutEffect(() => {
    if (!viewport || left === undefined) return;
    const focus = () => {
      centre(preview.current);
      if (!whole) centre(stage.current);
    };
    focus();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(focus);
    if (preview.current) observer.observe(preview.current);
    if (stage.current) observer.observe(stage.current);
    return () => observer.disconnect();
  }, [left, top, width, height, scale, viewport, zoom, whole]);

  function expand() {
    const copy = enlarged.current,
      original = canvas.current;
    if (!original || !copy || !viewport || !dialog.current) return;
    copy.width = original.width;
    copy.height = original.height;
    copy.getContext('2d')?.drawImage(original, 0, 0);
    setZoom(box ? Math.min(3, Math.max(1, Math.round((0.9 / box.width) * 4) / 4)) : 1);
    dialog.current.showModal();
    stage.current?.focus({ preventScroll: true });
    centre(stage.current);
  }

  const focusWidth = box ? Math.min(2.4, Math.max(1, 0.9 / box.width)) : 1;
  const inlineWidth = (fullPage ? 1 : focusWidth) * scale * 100 + '%';
  const fullWidth =
    whole && viewport
      ? 'min(100%, ' + viewport.width / viewport.height + ' * 100cqh)'
      : 'min(' + zoom * 100 + '%, ' + Math.round(1120 * zoom) + 'px)';

  return (
    <div
      className="reader-canvas"
      data-lens={!fullPage && !!line && (!render || !!box) && !problem}
    >
      <div className="pdf-info">
        {controls}
        <span role="status" className={viewport && !problem ? 'sr-only' : 'pdf-message'}>
          {problem ||
            (viewport && doc
              ? 'PDF 原件渲染就绪 · 第 ' + page + ' / ' + doc.numPages + ' 页'
              : '正在打开 PDF 第 ' + page + ' 页…')}
        </span>
        {box && (
          <button
            type="button"
            aria-label="回到高亮"
            title="回到高亮"
            onClick={() => centre(preview.current)}
          >
            <Crosshair size={14} />
            <span>回到高亮</span>
          </button>
        )}
        {viewport && (
          <button
            type="button"
            aria-label="放大原页"
            title="放大原页"
            onClick={expand}
            aria-haspopup="dialog"
          >
            <Maximize2 size={14} />
            <span>放大原页</span>
          </button>
        )}
      </div>
      {!problem && (
        <div
          ref={preview}
          onKeyDown={(event) => pan(event, preview.current)}
          role="region"
          className="pdf-window"
          tabIndex={0}
          aria-label={'PDF 原件第 ' + page + ' 页' + (box ? '，引文所在行已高亮' : '')}
          aria-busy={!viewport}
        >
          <PageSheet box={box} width={inlineWidth} canvas={canvas} />
        </div>
      )}
      <dialog
        ref={dialog}
        onKeyDown={(event) => pan(event, stage.current)}
        className="pdf-theatre"
        aria-label="原页对照"
        onClose={() => {
          if (enlarged.current) enlarged.current.width = enlarged.current.height = 0;
          setWhole(false);
          setZoom(1);
          stage.current?.scrollTo(0, 0);
        }}
      >
        <div className="pdf-controls">
          <BookOpen size={17} aria-hidden />
          <strong title={title}>{title}</strong>
          <span>第 {page} 页</span>
          <button
            type="button"
            aria-label="缩小原页"
            disabled={!whole && zoom <= 0.5}
            onClick={() => {
              setWhole(false);
              setZoom(whole ? 0.75 : zoom - 0.25);
            }}
          >
            <Minus size={16} />
          </button>
          <output>{whole ? '整页' : Math.round(zoom * 100) + '%'}</output>
          <button
            type="button"
            aria-label="放大一级"
            disabled={!whole && zoom >= 3}
            onClick={() => {
              setWhole(false);
              setZoom(whole ? 1.25 : zoom + 0.25);
            }}
          >
            <Plus size={16} />
          </button>
          <button
            type="button"
            aria-pressed={whole}
            aria-label="适合整页"
            title="适合整页"
            onClick={() => {
              setWhole(!whole);
              setZoom(1);
            }}
          >
            <Scan size={16} />
            <span>整页</span>
          </button>
          {box && (
            <button
              type="button"
              aria-label="定位原页高亮"
              title="定位原页高亮"
              onClick={() => {
                if (whole) {
                  setWhole(false);
                  setZoom(Math.round(focusWidth * 4) / 4);
                }
                centre(stage.current);
              }}
            >
              <Crosshair size={16} />
              <span>回到高亮</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => dialog.current?.close()}
            aria-label="关闭原页对照"
            title="关闭 (Esc)"
          >
            <X size={18} />
          </button>
        </div>
        <div
          className="pdf-stage"
          ref={stage}
          tabIndex={0}
          role="region"
          aria-label="放大的 PDF 原页"
        >
          <PageSheet box={box} width={fullWidth} canvas={enlarged} />
        </div>
        {box && line && <p>{line.str}</p>}
      </dialog>
    </div>
  );
}
