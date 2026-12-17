import { useMemo, useState } from 'react';
import { ChevronDown, ArrowUpRight, Columns2, ScanLine } from 'lucide-react';
import type { PdfPage } from '@scholarweave/research-engine';
import type { PaperCheck } from '../lib/inspect-paper';
import type { CitationTarget } from '../lib/workspace-store';
type Group = PaperCheck['groups'][number];

export function ComparisonDetail({ group }: { group: Group }) {
  const conditions = Array.from(
    new Set(group.records.flatMap((r) => Object.keys(r.conditions ?? {}))),
  );
  const rows = conditions.map((key) => ({
    key,
    values: group.records.map((r) => r.conditions?.[key] || '未注明'),
  }));
  rows.unshift(
    ...[
      {
        key: '对象',
        values: group.records.map((r) =>
          r.ambiguity
            ? '归属待确认'
            : r.variant || r.scope || group.variant || group.scope || '未注明',
        ),
      },
      { key: '数据集', values: group.records.map((r) => r.dataset || group.dataset || '未注明') },
      { key: '指标', values: group.records.map((r) => r.metric + (r.unit ? ' · ' + r.unit : '')) },
    ].filter((field) => !conditions.includes(field.key)),
  );
  const disagree = rows.filter((row) => new Set(row.values).size > 1);
  const ordered = [...disagree, ...rows.filter((row) => !disagree.includes(row))];
  const changed = disagree.filter((r) => conditions.includes(r.key));
  const summary = changed.length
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
      {group.attribution && group.reason && (
        <p className="comparison-account">{group.attribution}</p>
      )}
      <div className="comparison-sheet" tabIndex={0} role="region" aria-label="实验条件逐项对照">
        <table>
          <thead>
            <tr>
              <th scope="col">比较依据</th>
              {group.records.map((r, n) => (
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
              {group.records.map((r, n) => (
                <td key={n}>
                  {r.tablePosition && <b>{r.tablePosition}</b>}
                  <q>{r.excerpt || r.anchorLine}</q>
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      <small>仅列出原文中识别到的条件。没有注明的条件仍需自行核对。</small>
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
