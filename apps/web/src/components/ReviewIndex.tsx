import { useRef, useState } from 'react';
import { ListFilter, Search, X } from 'lucide-react';
import type { PaperCheck } from '../lib/inspect-paper';

type Group = PaperCheck['groups'][number];
type Props = {
  groups: Group[];
  current: number;
  reviewed: Record<number, string>;
  reviewable: number[];
  title: (g: Group) => string;
  jump: (i: number) => void;
};

// Keep the full report's indices, even when only unmarked candidates are visible.
export function ReviewIndex({ groups, current, reviewed, reviewable, title, jump }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState('');
  const [scope, setScope] = useState<'all' | 'pending' | 'marked'>('all');
  const pending = reviewable.filter((i) => !reviewed[i]);
  const query = term.trim().toLowerCase();
  const entries = open
    ? groups.flatMap((group, index) => {
        const eligible = reviewable.includes(index);
        if (scope !== 'all' && (!eligible || Boolean(reviewed[index]) !== (scope === 'marked')))
          return [];
        const label = title(group);
        const pages = Array.from(new Set(group.records.map((o) => o.page))).map(
          (p) => '第 ' + p + ' 页',
        );
        const values = group.records.map((o) => String(o.value) + (o.unit ?? ''));
        const state = eligible ? reviewed[index] || '待复核' : '仅对照';
        if (
          query &&
          ![label, ...pages, ...values, state].some((text) => text.toLowerCase().includes(query))
        )
          return [];
        return [{ index, label, pages, values, state }];
      })
    : [];
  function reset() {
    setScope('all');
    setTerm('');
    list.current?.scrollTo(0, 0);
    field.current?.focus();
  }
  return (
    <>
      <button
        type="button"
        className="review-index-open"
        aria-label="查找对照组"
        title="查找对照组"
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true);
          dialog.current?.showModal();
          reset();
        }}
      >
        <ListFilter size={17} aria-hidden />
        <span>查找组</span>
      </button>
      <dialog
        className="review-index"
        ref={dialog}
        aria-label="查找对照组"
        onClose={() => {
          if (!dialog.current?.open) setOpen(false);
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) dialog.current?.close();
        }}
      >
        <section>
          <header>
            <strong>查找对照组</strong>
            <button type="button" aria-label="关闭对照目录" onClick={() => dialog.current?.close()}>
              <X size={18} aria-hidden />
            </button>
          </header>
          <label>
            <Search size={16} aria-hidden />
            <input
              type="search"
              aria-label="搜索对照组"
              placeholder="搜索对象、指标或原始读数"
              ref={field}
              value={term}
              onChange={(e) => {
                setTerm(e.target.value);
                list.current?.scrollTo(0, 0);
              }}
            />
          </label>
          <div className="review-index-tabs" role="group" aria-label="筛选复核状态">
            {(
              [
                ['all', '全部', groups.length],
                ['pending', '待复核', pending.length],
                ['marked', '已标记', reviewable.length - pending.length],
              ] as const
            ).map(([id, label, n]) => (
              <button
                key={id}
                type="button"
                aria-pressed={scope === id}
                disabled={!n}
                onClick={() => {
                  setScope(id);
                  list.current?.scrollTo(0, 0);
                }}
              >
                {label} {n}
              </button>
            ))}
          </div>
          <div role="status">显示 {entries.length} 组 · 标记仅代表个人意见</div>
          <div className="review-index-list" ref={list}>
            {entries.map(({ index, label, pages, values, state }) => (
              <button
                type="button"
                key={index}
                aria-current={index === current ? 'true' : undefined}
                onClick={() => {
                  dialog.current?.close();
                  jump(index);
                }}
              >
                <span>
                  <small>第 {index + 1} 组</small> <b>{label}</b>
                </span>
                <span className="review-index-values">
                  {values.map((v, i) => (
                    <b key={i}>{v}</b>
                  ))}
                </span>
                <span>
                  <small>{pages.join('、')}</small> <em>{state}</em>
                </span>
              </button>
            ))}
            {!entries.length && (
              <div className="review-index-empty">
                没有匹配的对照组
                <button type="button" onClick={reset}>
                  清除筛选，查看全部
                </button>
              </div>
            )}
          </div>
        </section>
      </dialog>
    </>
  );
}
