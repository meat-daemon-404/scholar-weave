import { useMemo, useRef, useState } from 'react';
import { ArrowUpRight, FilePenLine, Plus, Search, X } from 'lucide-react';
import type { PdfPage } from '@scholarweave/research-engine';
import type { CitationTarget } from '../lib/workspace-store';
import './manual-comparison.css';

type Line = { page: number; anchorLine: string; snippet: string; at: number };
function search(pages: PdfPage[], input: string) {
  const matches: Line[] = [];
  const query = input.trim().replace(/％/g, '%');
  if (!/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?%?$/.test(query)) return matches;
  for (const page of pages) {
    if (page.ocrStatus || !page.text.includes(query.replace(/%$/, ''))) continue;
    const seen = new Set<string>();
    for (const raw of page.text.split(/\r?\n/)) {
      const line = raw.trim();
      if (seen.has(line)) continue;
      seen.add(line);
      const hit = Array.from(
        line.matchAll(/[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:\s*[%％])?/g),
      ).find((m) => {
        const value = m[0].replace(/％/, '%').replace(/\s/g, '');
        return value === query || value === query + '%';
      });
      if (hit) matches.push({ page: page.num, anchorLine: line, snippet: hit[0], at: hit.index! });
    }
  }
  return matches;
}

function excerpt(row: Line) {
  const { anchorLine, at, snippet } = row;
  const end = at + snippet.length;
  return (
    <span>
      {at > 56 ? '…' : ''}
      {anchorLine.slice(Math.max(0, at - 56), at)}
      <mark>{snippet}</mark>
      {anchorLine.slice(end, end + 45)}
      {end + 45 < anchorLine.length ? '…' : ''}
    </span>
  );
}

const pageSize = 5;
export function ManualComparison({
  pages,
  paperId,
  open,
  onQuote,
}: {
  pages: PdfPage[];
  paperId: string;
  open: (target: CitationTarget) => void;
  onQuote?: (text: string) => void;
}) {
  const [chosen, choose] = useState<Line[]>([]);
  const [query, setQuery] = useState('');
  const [offset, jump] = useState(0);
  const second = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const matches = useMemo(() => search(pages, query), [pages, query]);
  const complete = chosen.length === 2;
  function update(text: string) {
    setQuery(text);
    jump(0);
  }
  return (
    <section className="manual-compare" aria-label="手动对照原文">
      <div className="manual-title">
        <strong>手动对照原文</strong>
        <span role="status">已选 {chosen.length} / 2</span>
      </div>
      <p>
        {complete
          ? '请核对两处的指标和条件。手动选取不计入自动检测。'
          : '输入原文中的数字，选取两处记录。仅查找文本页，跳过 OCR 页。'}
      </p>
      {chosen.map((row, i) => (
        <div className="manual-picked" key={row.page + ':' + row.anchorLine}>
          <button
            type="button"
            ref={i === 1 ? second : undefined}
            className="manual-source"
            onClick={() =>
              open({ paperId, page: row.page, anchorLine: row.anchorLine, snippet: row.snippet })
            }
            aria-label={'定位第 ' + row.page + ' 页 · ' + row.snippet}
            title={row.anchorLine}
          >
            <b>第 {row.page} 页</b>
            {excerpt(row)}
            <ArrowUpRight size={15} />
          </button>
          <button
            type="button"
            aria-label={'移除第 ' + (i + 1) + ' 处'}
            onClick={() => {
              choose(chosen.filter((c) => c !== row));
              update(row.snippet.replace(/\s/g, ''));
              requestAnimationFrame(() => input.current?.focus());
            }}
          >
            <X size={16} />
          </button>
        </div>
      ))}
      {complete ? (
        onQuote && (
          <button
            className="manual-use"
            type="button"
            onClick={() => {
              const lines = chosen.map((r) => {
                const left = Math.max(0, r.at - 480);
                const end = r.at + r.snippet.length + 480;
                const segment =
                  (left ? '…' : '') +
                  r.anchorLine.slice(left, end) +
                  (end < r.anchorLine.length ? '…' : '');
                const literal = segment.replace(/[\\\x60*_{}[\]()<>!|~]/g, (char) => '\\' + char);
                return '第 ' + r.page + ' 页 · ' + r.snippet + '　「' + literal + '」';
              });
              onQuote(['手动对照 · 未经自动核验，请复核指标和条件。', ...lines].join('\n'));
            }}
          >
            <FilePenLine size={15} />
            引用手选原文到草稿
          </button>
        )
      ) : (
        <>
          <label>
            <Search size={17} />
            <input
              aria-label="查找原文数值"
              type="search"
              ref={input}
              inputMode="decimal"
              maxLength={32}
              value={query}
              placeholder="输入数字，如 3.57"
              onChange={(e) => update(e.target.value)}
            />
          </label>
          {query.trim() && (
            <div className="manual-hits">
              <div role="status">
                {matches.length
                  ? '找到 ' +
                    matches.length +
                    ' 行' +
                    (matches.length > pageSize
                      ? '，显示 ' +
                        (offset + 1) +
                        '–' +
                        Math.min(matches.length, offset + pageSize) +
                        ' 行'
                      : '')
                  : '没有找到这个数值，请核对原文写法。'}
              </div>
              {matches.slice(offset, offset + pageSize).map((row) => {
                const selected = chosen.some(
                  (c) => c.page === row.page && c.anchorLine === row.anchorLine,
                );
                return (
                  <button
                    type="button"
                    key={row.page + ':' + row.anchorLine}
                    disabled={selected}
                    title={row.anchorLine}
                    onClick={() => {
                      choose([...chosen, row]);
                      if (!chosen.length) input.current?.select();
                      else requestAnimationFrame(() => second.current?.focus());
                    }}
                  >
                    <b>第 {row.page} 页</b>
                    {excerpt(row)}
                    {selected ? '已选' : <Plus size={15} />}
                  </button>
                );
              })}
              {matches.length > pageSize && (
                <div className="manual-nav">
                  <button type="button" disabled={!offset} onClick={() => jump(offset - pageSize)}>
                    上一页
                  </button>
                  <button
                    type="button"
                    disabled={offset + pageSize >= matches.length}
                    onClick={() => jump(offset + pageSize)}
                  >
                    下一页
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
