import { useEffect, useId, useRef, useState } from 'react';
import { CaseSensitive, RotateCcw } from 'lucide-react';

import { defaults, key, settings, type ReadingStyle } from '../lib/reading-style';

export function ReaderType({
  value,
  onChange,
}: {
  value: ReadingStyle;
  onChange: (next: ReadingStyle) => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const id = useId();
  useEffect(() => {
    const box = menu.current;
    if (!box || !open) return;
    const close = (e: Event) => {
      if (e.target instanceof Node && !box.contains(e.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('focusin', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('focusin', close);
    };
  }, [open]);

  function apply(next: ReadingStyle) {
    onChange(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* Keep the in-memory choice. */
    }
  }
  return (
    <div
      ref={menu}
      className="reading-style"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return;
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        e.currentTarget.querySelector('button')?.focus({ preventScroll: true });
      }}
    >
      <button
        type="button"
        className="type-toggle"
        aria-label="阅读排版"
        title="阅读排版"
        aria-controls={id}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <CaseSensitive size={20} aria-hidden />
      </button>
      <div className="type-panel" id={id} hidden={!open}>
        <div>
          <strong>阅读排版</strong>
          <button type="button" onClick={() => apply(defaults)}>
            <RotateCcw size={13} />
            恢复默认
          </button>
        </div>
        {settings.map(({ id, title, options }) => (
          <div key={id} role="group" aria-label={title}>
            <span>{title}</span>
            {options.map((label, i) => (
              <button
                type="button"
                key={label}
                aria-pressed={value[id] === i}
                onClick={() => apply({ ...value, [id]: i })}
              >
                {id === 'tone' && <i data-tint={i} />}
                {label}
              </button>
            ))}
          </div>
        ))}
        <p>应用于提取文本和双语对照，保留 PDF 原版面。</p>
      </div>
    </div>
  );
}
