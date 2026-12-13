import { useId, useRef, useState } from 'react';
import { CornerDownLeft } from 'lucide-react';

interface Props {
  page: number;
  count: number;
  onJump: (page: number) => void;
}

// A draft never changes the source page. Enter or the adjacent button commits it;
// moving elsewhere discards it, including on a touch keyboard without an Esc key.
export function ReaderPageJump({ page, count, onJump }: Props) {
  const field = useRef<HTMLInputElement>(null);
  const description = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const editing = draft !== null;

  function discard() {
    field.current?.setCustomValidity('');
    setDraft(null);
  }

  return (
    <form
      className="reader-page-jump"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) discard();
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
        event.preventDefault();
        discard();
        onJump(page);
      }}
      onSubmit={(event) => {
        event.preventDefault();
        const input = field.current;
        if (!input) return;
        const raw = input.value.trim();
        const next = Number(raw);
        if (!/^\d+$/.test(raw) || next < 1 || next > count) {
          input.setCustomValidity('请输入 1 至 ' + count + ' 之间的整数页码。');
          input.reportValidity();
          return;
        }
        discard();
        onJump(next);
      }}
    >
      <input
        ref={field}
        aria-label="跳至页码"
        aria-describedby={description}
        title="输入页码，按回车跳转"
        type="text"
        inputMode="numeric"
        enterKeyHint="go"
        autoComplete="off"
        value={draft ?? page}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => {
          event.currentTarget.setCustomValidity('');
          setDraft(event.currentTarget.value);
        }}
      />
      <span className="sr-only" id={description}>
        共 {count} 页，按回车跳转，按 Esc 取消
      </span>
      {editing ? (
        <button
          type="submit"
          aria-label="跳转"
          title="跳转"
          onMouseDown={(event) => event.preventDefault()}
        >
          <CornerDownLeft size={16} aria-hidden />
        </button>
      ) : (
        <span aria-hidden>/ {count}</span>
      )}
    </form>
  );
}
