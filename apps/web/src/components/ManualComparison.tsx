import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, FilePenLine, Plus, Search, X } from 'lucide-react';
import type { PdfPage } from '@scholarweave/research-engine';
import type { CitationTarget } from '../lib/workspace-store';
import './manual-comparison.css';

import {
  findMeasurements,
  manualNote,
  pairKey,
  savedSelection,
  sourceContext,
  type SourceLine as Line,
} from '../lib/source-pair';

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
  digest,
  initial,
  suggestions,
}: {
  pages: PdfPage[];
  paperId: string;
  open: (target: CitationTarget) => void;
  onQuote?: (text: string, key?: string) => void;
  digest?: string;
  initial?: Line[];
  suggestions: Line[];
}) {
  const [chosen, setChosen] = useState<Line[]>(() => initial ?? savedSelection(pages, digest));
  const hasOcr = pages.some((p) => p.ocrStatus === 'recognized');
  const [includeOcr, setIncludeOcr] = useState(
    () => chosen.some((r) => r.ocr) || pages.every((p) => !!p.ocrStatus),
  );
  const [saveFailed, setSaveFailed] = useState(false);
  const [seen, setSeen] = useState<string[]>([]);
  const [confirmed, confirm] = useState(false);
  function choose(next: Line[]) {
    setChosen(next);
    confirm(false);
    if (!digest) return;
    try {
      const key = 'sw-picked:' + digest;
      if (next.length) sessionStorage.setItem(key, pairKey(digest, next));
      else sessionStorage.removeItem(key);
      setSaveFailed(false);
    } catch {
      setSaveFailed(true);
    }
  }
  const [query, setQuery] = useState('');
  const [offset, jump] = useState(0);
  const section = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const results = useMemo(
    () => findMeasurements(pages, query, includeOcr),
    [pages, query, includeOcr],
  );
  const suggesting = !query.trim() && chosen.length === 1;
  const matches = suggesting
    ? suggestions.filter((row, i) => {
        const same = (c: Line) => c.page === row.page && c.anchorLine === row.anchorLine;
        return !chosen.some(same) && suggestions.findIndex(same) === i;
      })
    : results;
  const complete = chosen.length === 2;
  // Enter through the next actionable control. Keep both excerpts and
  // the quote action in view together when the chat pane has room.
  useLayoutEffect(() => {
    const root = section.current;
    if (!root) return;
    const target = complete
      ? root.querySelectorAll<HTMLButtonElement>('.manual-source')[1]
      : (root.querySelector<HTMLButtonElement>('.manual-options button') ?? input.current);
    if (!target) return;
    target.focus({ preventScroll: true });
    const pane = root.closest('.chat-scroll');
    const fits = pane && root.offsetHeight + 12 <= pane.clientHeight;
    (fits ? root : target).scrollIntoView({ block: 'nearest' });
  }, [complete]);
  const ocrRows = chosen.filter((row) => row.ocr);
  const canConfirm = ocrRows.every((r) => seen.includes(pairKey(paperId, [r])));
  function update(text: string) {
    setQuery(text);
    jump(0);
  }
  return (
    <section ref={section} className="manual-compare" aria-label="手动对照原文">
      <div className="manual-title">
        <strong>手动对照原文</strong>
        <span role="status">已选 {chosen.length} / 2</span>
      </div>
      <p>
        {complete
          ? '请核对两处的指标和条件。手动选取不计入自动检测。'
          : chosen.length
            ? '再选一处原文，核对指标和实验条件。'
            : '输入原文中的数字，再选取两处记录。'}
      </p>
      {saveFailed && <p role="status">本次选择仅在当前界面保留。</p>}
      {hasOcr && !complete && (
        <label className="manual-ocr">
          <input
            type="checkbox"
            checked={includeOcr}
            onChange={(e) => {
              setIncludeOcr(e.target.checked);
              jump(0);
            }}
          />
          包含 OCR 候选，仅供原图核对
        </label>
      )}
      {chosen.map((row, i) => (
        <div key={pairKey(paperId, [row])}>
          <div className="manual-picked">
            <button
              type="button"
              className="manual-source"
              onClick={() => {
                if (row.ocr) setSeen([...seen, pairKey(paperId, [row])]);
                open({ paperId, page: row.page, anchorLine: row.anchorLine, snippet: row.snippet });
              }}
              aria-label={'定位第 ' + row.page + ' 页 · ' + row.snippet}
              title={row.anchorLine}
            >
              <b>
                {row.ocr && 'OCR · '}第 {row.page} 页
              </b>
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
          {sourceContext(pages, row).map((ctx) => (
            <p className="manual-context" key={ctx}>
              {ctx}
            </p>
          ))}
        </div>
      ))}
      {complete && !!ocrRows.length && (
        <label className="manual-ocr">
          <input
            type="checkbox"
            checked={confirmed}
            disabled={!canConfirm}
            onChange={(e) => confirm(e.target.checked)}
          />
          {canConfirm ? '我已逐处核对原图，按 OCR 候选摘录' : '请先点击每条 OCR 记录，打开对应原图'}
        </label>
      )}
      {complete ? (
        onQuote && (
          <button
            className="manual-use"
            type="button"
            disabled={!!ocrRows.length && !confirmed}
            onClick={() =>
              onQuote(manualNote(pages, chosen), digest ? pairKey(digest, chosen) : undefined)
            }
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
          {(query.trim() || (suggesting && matches.length > 0)) && (
            <div className={suggesting ? 'manual-hits manual-options' : 'manual-hits'}>
              <div role="status">
                {suggesting
                  ? '其他未配对记录 · 仅供手选'
                  : matches.length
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
                    }}
                  >
                    <b>
                      {row.ocr && 'OCR · '}第 {row.page} 页
                    </b>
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
