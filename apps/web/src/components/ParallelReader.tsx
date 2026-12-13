import type { ReadingPosition } from '../lib/reading-links';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import { GripVertical } from 'lucide-react';

const MIN = 32,
  MAX = 68;
const constrain = (n: number) => Math.max(MIN, Math.min(MAX, Math.round(n)));
interface ParallelReaderProps {
  id: string;
  textRef: RefObject<HTMLDivElement | null>;
  parallel: boolean;
  position: ReadingPosition;
  children: ReactNode[];
  revealThrough?: number;
}

// One scroll surface for both languages. Real paragraph rows stay aligned
// as columns resize or individual translations arrive out of order.
export function ParallelReader({
  id,
  textRef,
  parallel,
  position,
  children,
  revealThrough = 0,
}: ParallelReaderProps) {
  // Let the first screen paint before attaching the remainder of a long
  // textbook. Keep actual rows in the DOM for selection, find and navigation.
  const [rendered, setRendered] = useState(40);
  const end = children.length <= 150 ? children.length : Math.max(rendered, revealThrough + 1);
  useEffect(() => {
    if (end >= children.length) return;
    const frame = requestAnimationFrame(() => setRendered(end + 40));
    return () => cancelAnimationFrame(frame);
  }, [end, children.length]);
  if (revealThrough >= rendered) setRendered(revealThrough + 1);
  useLayoutEffect(() => {
    const pane = textRef.current;
    let active: Element | undefined;
    function update() {
      const next = pane?.children[position.get()];
      if (active === next) return;
      active?.removeAttribute('data-current');
      next?.setAttribute('data-current', 'true');
      active = next;
    }
    update();
    return position.subscribe(update);
  }, [position, textRef, children]);
  const [width, setWidth] = useState(50);
  const drag = useRef<{ pointer: number; start: number; ratio: number; total: number } | null>(
    null,
  );
  return (
    <div
      className="parallel-reader"
      data-parallel={parallel}
      style={{ '--original': width + '%' } as CSSProperties}
    >
      <div
        className="parallel-scroll"
        id={id}
        ref={textRef}
        aria-busy={end < children.length}
        onScroll={(e) => {
          const container = e.currentTarget;
          const rows = container.children;
          if (!rows.length) return;
          const threshold =
            container.getBoundingClientRect().top + Math.min(90, container.clientHeight * 0.25);
          // This reader also handles textbooks. Locate the row without walking
          // several thousand paragraphs on every scroll.
          let low = 0,
            high = rows.length - 1;
          while (low < high) {
            const mid = Math.floor((low + high) / 2);
            if (rows[mid]!.getBoundingClientRect().bottom <= threshold) low = mid + 1;
            else high = mid;
          }
          position.set(low);
        }}
      >
        {end < children.length ? children.slice(0, end) : children}
      </div>
      {parallel && (
        <div
          className="parallel-grip"
          role="separator"
          aria-orientation="vertical"
          aria-label="调整原文与译文宽度"
          aria-controls={id}
          tabIndex={0}
          aria-valuemin={MIN}
          aria-valuemax={MAX}
          aria-valuenow={width}
          aria-valuetext={'原文 ' + width + '%，译文 ' + (100 - width) + '%'}
          title="拖动或按左右方向键调整栏宽，双击等分"
          onDoubleClick={() => setWidth(50)}
          onKeyDown={(e) => {
            if (e.altKey || e.ctrlKey || e.metaKey) return;
            const step = e.shiftKey ? 5 : 2;
            if (e.key === 'ArrowLeft') setWidth((n) => constrain(n - step));
            else if (e.key === 'ArrowRight') setWidth((n) => constrain(n + step));
            else if (e.key === 'Home') setWidth(MIN);
            else if (e.key === 'End') setWidth(MAX);
            else if (e.key === 'Enter') setWidth(50);
            else return;
            e.preventDefault();
          }}
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0 || !textRef.current) return;
            e.currentTarget.focus({ preventScroll: true });
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = {
              pointer: e.pointerId,
              start: e.clientX,
              ratio: width,
              total: textRef.current.clientWidth || 1,
            };
            e.preventDefault();
          }}
          onPointerMove={(e) => {
            const origin = drag.current;
            if (!origin || origin.pointer !== e.pointerId) return;
            setWidth(constrain(origin.ratio + ((e.clientX - origin.start) / origin.total) * 100));
          }}
          onLostPointerCapture={() => {
            drag.current = null;
          }}
        >
          <GripVertical size={16} aria-hidden="true" />
        </div>
      )}
    </div>
  );
}
