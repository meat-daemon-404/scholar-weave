import { useLayoutEffect, useRef, useState } from 'react';
import { Maximize2, Minus, Plus, Scan, X } from 'lucide-react';

interface FigureProps {
  title: string;
  source: string;
  svg: string;
  captions?: { captionZh: string; captionEn: string };
  disabled: boolean;
}

// Use the exported vector as an isolated image. A second copy of the SVG
// in the page would duplicate marker IDs from method diagrams.
export function FigureStage({ title, source, svg, captions, disabled }: FigureProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const [show, setShow] = useState(false);

  return (
    <>
      <button
        type="button"
        disabled={disabled}
        ref={opener}
        className="viz-present"
        aria-haspopup="dialog"
        onClick={() => {
          setShow(true);
          dialog.current?.showModal();
        }}
      >
        <Maximize2 size={15} aria-hidden />
        专注展示
      </button>
      <dialog
        ref={dialog}
        className="figure-stage"
        aria-label="专注展示"
        onClose={() => {
          setShow(false);
          opener.current?.focus({ preventScroll: true });
        }}
      >
        {show && (
          <Presentation
            title={title}
            source={source}
            svg={svg}
            captions={captions}
            close={() => dialog.current?.close()}
          />
        )}
      </dialog>
    </>
  );
}

const zooms = [100, 125, 150, 200, 250, 300, 400];

function Presentation({
  title,
  source,
  svg,
  captions,
  close,
}: Omit<FigureProps, 'disabled'> & { close: () => void }) {
  const viewport = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const [level, setLevel] = useState(0);
  const zoom = zooms[level] ?? 100;
  const [, w, h] = /viewBox="0 0 (\d+) (\d+)"/.exec(svg) ?? [];
  const ratio = Number(w) / Number(h) || 1;

  useLayoutEffect(() => {
    const node = image.current;
    if (!node) return;
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
    node.src = url;
    viewport.current?.focus({ preventScroll: true });
    return () => URL.revokeObjectURL(url);
  }, [svg]);

  // Keep the point at the centre of the viewport fixed when zooming.
  const centre = useRef({ x: 0.5, y: 0.5 });
  function choose(next: number) {
    if (next < 0 || next >= zooms.length) return;
    const el = viewport.current;
    if (el)
      centre.current = {
        x: (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth,
        y: (el.scrollTop + el.clientHeight / 2) / el.scrollHeight,
      };
    setLevel(next);
  }
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el) return;
    el.scrollLeft = centre.current.x * el.scrollWidth - el.clientWidth / 2;
    el.scrollTop = centre.current.y * el.scrollHeight - el.clientHeight / 2;
  }, [level]);

  return (
    <div
      className="figure-view"
      onKeyDown={(e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        switch (e.key) {
          case '+':
          case '=':
            choose(level + 1);
            break;
          case '-':
            choose(level - 1);
            break;
          case '0':
            choose(0);
            break;
          default:
            return;
        }
        e.preventDefault();
      }}
    >
      <header>
        <div className="figure-credit">
          <strong>{title}</strong>
          <span title={source}>{source}</span>
        </div>
        <div className="figure-zoom" role="group" aria-label="展示缩放">
          <button
            type="button"
            title="缩小 (-)"
            aria-label="缩小展示"
            disabled={!level}
            onClick={() => choose(level - 1)}
          >
            <Minus size={17} />
          </button>
          <output aria-label="当前展示比例">{zoom}%</output>
          <button
            type="button"
            title="放大 (+)"
            aria-label="放大展示"
            disabled={level === zooms.length - 1}
            onClick={() => choose(level + 1)}
          >
            <Plus size={17} />
          </button>
          <button
            type="button"
            title="适合窗口 (0)"
            aria-label="适合窗口"
            onClick={() => choose(0)}
          >
            <Scan size={17} />
          </button>
        </div>
        <button type="button" title="退出展示 (Esc)" aria-label="退出展示" onClick={close}>
          <X size={19} />
        </button>
      </header>
      <div
        className="figure-viewport"
        ref={viewport}
        role="region"
        aria-label="展示画布"
        tabIndex={0}
      >
        <img
          ref={image}
          draggable={false}
          alt={title + ' · ' + source}
          style={{ width: `min(${zoom}cqw, ${zoom * ratio}cqh)`, aspectRatio: String(ratio) }}
        />
      </div>
      {captions && (
        <footer>
          <p lang="zh-CN">{captions.captionZh}</p>
          <p lang="en">{captions.captionEn}</p>
        </footer>
      )}
    </div>
  );
}
