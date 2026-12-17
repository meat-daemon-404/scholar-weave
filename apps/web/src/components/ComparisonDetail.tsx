import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ArrowUpRight,
  Columns2,
  ScanLine,
} from 'lucide-react';
import type { PdfPage } from '@scholarweave/research-engine';
import type { PaperCheck } from '../lib/inspect-paper';
import type { CitationTarget } from '../lib/workspace-store';
type Group = PaperCheck['groups'][number];

// Measure the space between the pinned row labels and the visible right edge.
// Page labels, precision and zoom can all change individual column widths.
function columns(sheet: HTMLDivElement) {
  const [axis, ...cells] = Array.from(sheet.querySelectorAll('thead th'), (c) =>
    c.getBoundingClientRect(),
  );
  if (!axis || !sheet.clientWidth || sheet.scrollWidth <= sheet.clientWidth) return null;
  const left = axis.right;
  const right = sheet.getBoundingClientRect().left + sheet.clientLeft + sheet.clientWidth;
  const before = cells.filter((c) => c.left < left - 1);
  const after = cells.filter((c) => c.right > right + 1);
  const first = before.length + 1,
    last = cells.length - after.length;
  return {
    prev: before.length ? before[before.length - 1]!.left - left : 0,
    next: after.length ? after[0]!.right - right : 0,
    range: first > last ? '' : '第 ' + first + (last > first ? '–' + last : '') + ' 列 / ',
  };
}

export function ComparisonDetail({
  group,
  selected,
}: {
  group: Group;
  selected?: Group['records'];
}) {
  const records = selected ?? group.records;
  // Never borrow missing conditions from an unselected source.
  const context = selected ? undefined : group;
  const sheet = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<ReturnType<typeof columns>>(null);
  useEffect(() => {
    const el = sheet.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const refresh = () => {
      const next = columns(el);
      setView((old) =>
        old?.range === next?.range && !!old?.prev === !!next?.prev && !!old?.next === !!next?.next
          ? old
          : next,
      );
    };
    const observer = new ResizeObserver(refresh);
    observer.observe(el);
    observer.observe(el.querySelector('table')!);
    el.addEventListener('scroll', refresh);
    return () => {
      observer.disconnect();
      el.removeEventListener('scroll', refresh);
    };
  }, []);
  function move(dir: 'prev' | 'next') {
    const el = sheet.current;
    if (el) el.scrollLeft += columns(el)?.[dir] ?? 0;
  }

  const conditions = Array.from(new Set(records.flatMap((r) => Object.keys(r.conditions ?? {}))));
  const rows = conditions.map((key) => ({
    key,
    values: records.map((r) => r.conditions?.[key] || '未注明'),
  }));
  rows.unshift(
    ...[
      {
        key: '对象',
        values: records.map((r) =>
          r.ambiguity
            ? '归属待确认'
            : r.variant || r.scope || context?.variant || context?.scope || '未注明',
        ),
      },
      { key: '数据集', values: records.map((r) => r.dataset || context?.dataset || '未注明') },
      { key: '指标', values: records.map((r) => r.metric + (r.unit ? ' · ' + r.unit : '')) },
    ].filter((field) => !conditions.includes(field.key)),
  );
  const disagree = rows.filter((row) => new Set(row.values).size > 1);
  const ordered = [...disagree, ...rows.filter((row) => !disagree.includes(row))];
  const changed = disagree.filter((r) => conditions.includes(r.key));
  const summary = selected
    ? '对照已选 ' + records.length + ' 处原文'
    : changed.length
      ? '核对' + changed.map((row) => row.key).join('、')
      : '查看实验条件与原句';
  return (
    <details
      className="comparison-detail"
      onToggle={(event) => {
        const detail = event.currentTarget;
        if (!detail.open) return;
        // A short screen can otherwise reveal only the column headings.
        detail.querySelector('.comparison-sheet')?.scrollTo?.(0, 0);
        detail.scrollIntoView?.({ block: 'nearest', behavior: 'instant' });
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !event.currentTarget.open) return;
        event.preventDefault();
        event.stopPropagation();
        const detail = event.currentTarget;
        detail.open = false;
        detail.querySelector('summary')?.focus();
      }}
    >
      <summary>
        <Columns2 size={16} />
        {summary}
        <ChevronDown size={15} />
      </summary>
      {!selected && group.attribution && group.reason && (
        <p className="comparison-account">{group.attribution}</p>
      )}
      {view && (
        <div className="comparison-pager">
          <button
            type="button"
            aria-label="上一列读数"
            aria-disabled={!view.prev}
            onClick={() => move('prev')}
          >
            <ChevronLeft size={18} />
          </button>
          <span aria-live="polite">
            {view.range}共 {records.length} 列
          </span>
          <button
            type="button"
            aria-label="下一列读数"
            aria-disabled={!view.next}
            onClick={() => move('next')}
          >
            <ChevronRight size={18} />
          </button>
        </div>
      )}
      <div
        className="comparison-sheet"
        data-precision={records.some((r) => (String(r.value) + (r.unit ?? '')).length >= 10)}
        ref={sheet}
        onKeyDown={(e) => {
          if (!view || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
          if (e.key === 'ArrowLeft') move('prev');
          else if (e.key === 'ArrowRight') move('next');
          else if (e.key === 'Home') e.currentTarget.scrollLeft = 0;
          else if (e.key === 'End') e.currentTarget.scrollLeft = e.currentTarget.scrollWidth;
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}
        tabIndex={0}
        role="region"
        aria-label="实验条件逐项对照"
      >
        <table>
          <thead>
            <tr>
              <th scope="col">比较依据</th>
              {records.map((r, n) => (
                <th key={n} scope="col">
                  {r.location} · <span>第 {r.page} 页</span>{' '}
                  <b>
                    {r.value}
                    {r.unit}
                  </b>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ordered.map((row) => (
              <tr key={row.key} data-flag={disagree.includes(row)}>
                <th scope="row">{row.key}</th>
                {row.values.map((value, n) => (
                  <td key={n}>{value}</td>
                ))}
              </tr>
            ))}
            <tr>
              <th scope="row">原句</th>
              {records.map((r, n) => (
                <td key={n}>
                  {r.tablePosition && <b>{r.tablePosition}</b>}
                  <q>{r.excerpt || r.anchorLine}</q>
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      <small>
        {selected && '所选原文仅并列展示，未单独判定。'}
        仅列出原文中识别到的条件。没有注明的条件仍需自行核对。
      </small>
    </details>
  );
}

// OCR text is presented only as a way into the scanned image. Keep its
// candidates outside automatic group counts, differences and citations.
export function ScanCandidates({
  pages,
  paperId,
  open,
}: {
  pages: PdfPage[];
  paperId: string;
  open: (t: CitationTarget) => void;
}) {
  const [limit, setLimit] = useState(4);
  const scan = useMemo(() => {
    const recognized = pages.filter((p) => p.ocrStatus === 'recognized');
    const rows = recognized
      .flatMap((p) =>
        p.lines.flatMap(({ str }) => {
          const numeric = str.match(/\b\d+(?:[.,]\d+)?%?/g);
          if (!numeric || !/\p{L}{2}/u.test(str)) return [];
          const metric =
            /\b(?:BLEU|accuracy|F[ -]?1|AUC|precision|recall|latency)\b|准确率|精确率|召回率|样本量|延迟/i.test(
              str,
            );
          if (!metric && !(numeric.length > 1 && /\d\.\d/.test(str))) return [];
          return [{ page: p.num, str, priority: metric ? 0 : 1 }];
        }),
      )
      .sort((a, b) => a.priority - b.priority);
    return { recognized, rows };
  }, [pages]);
  if (!scan.recognized.length) return null;
  return (
    <div className="scan-leads">
      <strong>
        <ScanLine size={17} />
        扫描件复核 · OCR 识别 {scan.recognized.length} 页
      </strong>
      <p>
        识别文本可能有误，未计入自动比对。
        {scan.rows.length
          ? '选择候选行查看原图，或手选两处数值对照。'
          : '可在手动对照中搜索识别到的数字。'}
      </p>
      {scan.rows.slice(0, limit).map(({ page, str }, i) => (
        <button
          type="button"
          className="scan-candidate"
          key={i}
          onClick={() => open({ paperId, page, anchorLine: str, snippet: str })}
        >
          第 {page} 页<span>{str}</span>
          <ArrowUpRight size={15} />
        </button>
      ))}
      {limit < scan.rows.length && (
        <button type="button" onClick={() => setLimit(limit + 6)}>
          更多候选行 · 还剩 {scan.rows.length - limit} 处
        </button>
      )}
    </div>
  );
}
