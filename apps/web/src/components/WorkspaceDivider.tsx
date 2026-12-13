import { useLayoutEffect, useRef } from 'react';
import { GripVertical } from 'lucide-react';

const MIN_CHAT = 334;
const MIN_TOOL = 644;

// Keep the reading width for this visit. Resize just the two panes while
// dragging, without causing every chart, document and message to re-render.
export function WorkspaceDivider() {
  const control = useRef<HTMLDivElement>(null);
  const preferred = useRef<number | null>(null);
  const renderWidth = useRef<() => void>(() => {});
  const drag = useRef<{ id: number; offset: number } | null>(null);

  useLayoutEffect(() => {
    const el = control.current;
    const workspace = el?.parentElement;
    if (!el || !workspace || typeof ResizeObserver === 'undefined') return;
    let shelf = workspace.querySelector('.shelf');
    const update = () => {
      const available = workspace.clientWidth - (shelf?.clientWidth ?? 0) - el.offsetWidth;
      const max = Math.max(MIN_CHAT, Math.min(660, available - MIN_TOOL));
      const initial = Math.min(454, Math.round(available * 0.29));
      const width = Math.max(MIN_CHAT, Math.min(max, preferred.current ?? initial));
      workspace.style.setProperty('--conversation-width', width + 'px');
      el.setAttribute('aria-valuemax', String(max));
      el.setAttribute('aria-valuenow', String(width));
      el.setAttribute('aria-valuetext', '问答区宽度 ' + width + ' 像素');
    };
    renderWidth.current = update;
    update();
    const observer = new ResizeObserver(update);
    observer.observe(workspace);
    if (shelf) observer.observe(shelf);
    // The optional shelf can also appear or disappear without a viewport resize.
    const children = new MutationObserver(() => {
      const next = workspace.querySelector('.shelf');
      if (next === shelf) return;
      if (shelf) observer.unobserve(shelf);
      shelf = next;
      if (shelf) observer.observe(shelf);
      update();
    });
    children.observe(workspace, { childList: true });
    return () => {
      children.disconnect();
      observer.disconnect();
      workspace.style.removeProperty('--conversation-width');
    };
  }, []);

  function choose(px: number | null) {
    preferred.current = px;
    renderWidth.current();
  }

  return (
    <div
      className="workspace-divider"
      ref={control}
      role="separator"
      aria-orientation="vertical"
      aria-label="调整问答与工作台宽度"
      aria-controls="conversation"
      aria-valuemin={MIN_CHAT}
      aria-valuenow={MIN_CHAT}
      tabIndex={0}
      title="拖动或用左右方向键调整分栏，双击或按 Enter 复位"
      onDoubleClick={() => choose(null)}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) return;
        const box = event.currentTarget;
        drag.current = {
          id: event.pointerId,
          offset: event.clientX - box.getBoundingClientRect().left,
        };
        box.setPointerCapture(event.pointerId);
        box.dataset.dragging = 'true';
      }}
      onPointerMove={(event) => {
        const active = drag.current;
        if (!active || active.id !== event.pointerId) return;
        const left = event.currentTarget.previousElementSibling?.getBoundingClientRect().left ?? 0;
        choose(Math.round(event.clientX - left - active.offset));
      }}
      onLostPointerCapture={(e) => {
        if (e.pointerId !== drag.current?.id) return;
        drag.current = null;
        delete e.currentTarget.dataset.dragging;
      }}
      onKeyDown={(event) => {
        const width = Number(event.currentTarget.getAttribute('aria-valuenow'));
        const step = event.shiftKey ? 48 : 16;
        const targets: Record<string, number | null> = {
          ArrowRight: width + step,
          ArrowLeft: width - step,
          Home: MIN_CHAT,
          End: Number(event.currentTarget.getAttribute('aria-valuemax')),
          Enter: null,
        };
        const next = targets[event.key];
        if (next === undefined) return;
        event.preventDefault();
        choose(next);
      }}
    >
      <GripVertical size={15} aria-hidden />
    </div>
  );
}
