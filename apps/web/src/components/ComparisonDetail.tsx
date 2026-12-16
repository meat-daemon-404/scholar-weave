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
  const disagree = rows.filter((row) => new Set(row.values).size > 1);
  const ordered = [...disagree, ...rows.filter((row) => !disagree.includes(row))];
  const summary = disagree.length
    ? '核对' + disagree.map((row) => row.key).join('、')
    : '查看实验条件与原句';
  return (
    <details className="comparison-detail">
      <summary>
        <Columns2 size={16} />
        {summary}
        <ChevronDown size={15} />
      </summary>
      {group.attribution && group.reason && (
        <p className="comparison-account">{group.attribution}</p>
      )}
      <div className="comparison-values">
        {group.records.map((r, n) => (
          <div key={n}>
            <strong>
              {r.location} · 第 {r.page} 页{' · '}
              {r.value}
              {r.unit}
            </strong>
            {r.tablePosition && <p>{r.tablePosition}</p>}
            <p>{r.excerpt || r.anchorLine}</p>
            <dl>
              {ordered.map((row) => (
                <div key={row.key} data-flag={disagree.includes(row)}>
                  <dt>{row.key}</dt>
                  <dd>{row.values[n]}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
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
