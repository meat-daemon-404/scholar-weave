import { versionRanges, type Change } from '../lib/version-ranges';
import { Fragment, useMemo, useState } from 'react';
import { ArrowUpRight, GitCompareArrows, Search } from 'lucide-react';
import { useStudioUi, type WorkspacePaper } from '../lib/workspace-store';
import type { comparePaperVersions } from '@scholarweave/research-engine';

type Difference = ReturnType<typeof comparePaperVersions>;
const kinds = { modified: '修订', added: '新增', removed: '删除', same: '一致' };
type Kind = keyof typeof kinds;

// Keep the search highlight across a revision boundary, e.g. when only
// the final digit of a value changes. The underlying source stays selectable.
function highlighted(text: string, query: string, changes: Change[] = []) {
  let first = 0;
  function fragment(from: number, to: number) {
    if (to <= from) return null;
    while (first < changes.length && changes[first]!.end <= from) first++;
    if (first === changes.length || changes[first]!.start >= to) return text.slice(from, to);
    const result = [];
    let at = from;
    for (let i = first; i < changes.length; i++) {
      const { start, end } = changes[i]!;
      if (start >= to) break;
      const left = Math.max(start, from);
      const right = Math.min(end, to);
      result.push(
        <Fragment key={i}>
          {text.slice(at, left)}
          <mark>{text.slice(left, right)}</mark>
        </Fragment>,
      );
      at = right;
    }
    return (
      <>
        {result}
        {text.slice(at, to)}
      </>
    );
  }
  if (!query) return fragment(0, text.length);
  const parts = [];
  const lower = text.toLowerCase();
  let from = 0;
  for (let i = lower.indexOf(query); i >= 0; i = lower.indexOf(query, from)) {
    const to = i + query.length;
    parts.push(
      <Fragment key={i}>
        {fragment(from, i)}
        <span className="version-hit">{fragment(i, to)}</span>
      </Fragment>,
    );
    from = to;
  }
  return (
    <>
      {parts}
      {fragment(from, text.length)}
    </>
  );
}

function SourceButton({
  side,
  paper,
  page,
  passage,
  changes,
  query,
}: {
  query: string;
  side: 'A' | 'B';
  paper: WorkspacePaper;
  page?: number;
  passage?: string;
  changes: Change[];
}) {
  const { openCitationInReader } = useStudioUi();
  if (!page || !passage) return null;
  const label =
    paper.source === 'demo' ? '节选 ' + page : paper.hasBinary ? '第 ' + page + ' 页' : '摘要';
  function locate() {
    if (!page || !passage) return;
    const lines = passage.split('\n');
    const offset = changes[0]?.start;
    const lineIndex = offset === undefined ? -1 : passage.slice(0, offset).split('\n').length - 1;
    const matchingLine =
      query && lines.find((line) => line.trim().length >= 4 && line.toLowerCase().includes(query));
    const changedLine = lines[lineIndex]?.trim();

    const snippet =
      matchingLine ||
      (changedLine && changedLine.length >= 4 && changedLine) ||
      lines.find((l) => l.trim().length >= 15) ||
      lines.find((l) => l.trim().length >= 4) ||
      '';
    openCitationInReader({ paperId: paper.id, page, snippet: snippet.trim() });
  }
  return (
    <button
      type="button"
      className="version-source"
      data-reader-return="版本对比"
      onClick={locate}
      aria-label={'查看版本 ' + side + ' 的' + label}
      title={paper.title}
    >
      {side} · {label} <ArrowUpRight size={13} aria-hidden />
    </button>
  );
}

function VersionRow({
  h,
  query,
  paperA,
  paperB,
}: {
  h: Difference['hunks'][number];
  query: string;
  paperA: WorkspacePaper;
  paperB: WorkspacePaper;
}) {
  const ranges = useMemo(
    () =>
      h.kind === 'modified'
        ? versionRanges(h.v1Text ?? '', h.v2Text ?? '')
        : { left: [], right: [] },
    [h],
  );
  return (
    <article data-kind={h.kind} className="version-hunk">
      <div className="version-line">
        <h3>
          <span>
            <i aria-hidden />
            {kinds[h.kind]}
          </span>
          {highlighted(h.section === 'Front Matter' ? '文献开头' : h.section, query)}
        </h3>
        <div className="version-sources">
          {h.v1Page && (
            <SourceButton
              side="A"
              query={query}
              paper={paperA}
              page={h.v1Page}
              passage={h.v1Text}
              changes={ranges.left}
            />
          )}
          {h.v2Page && (
            <SourceButton
              side="B"
              query={query}
              paper={paperB}
              page={h.v2Page}
              passage={h.v2Text}
              changes={ranges.right}
            />
          )}
        </div>
      </div>
      {h.kind === 'modified' ? (
        <div className="version-columns">
          <p>
            <strong>A · 基准版本</strong>
            {highlighted(h.v1Text ?? '', query, ranges.left)}
          </p>
          <p>
            <strong>B · 目标版本</strong>
            {highlighted(h.v2Text ?? '', query, ranges.right)}
          </p>
        </div>
      ) : (
        <p>{highlighted(h.v2Text ?? h.v1Text ?? '', query)}</p>
      )}
    </article>
  );
}

export function VersionComparison({
  result,
  paperA,
  paperB,
}: {
  result: Difference;
  paperA: WorkspacePaper;
  paperB: WorkspacePaper;
}) {
  const demo = paperA.source === 'demo' || paperB.source === 'demo';
  const keepA = result.recommendedKeepId === paperA.id;
  const keep = keepA ? paperA : paperB;
  const recommendation = (keepA ? 'A · ' : 'B · ') + keep.title.replace(/^示例节选 · /, '');
  const [filter, setFilter] = useState<Kind | 'all'>('all');
  const [count, setCount] = useState(30);
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const { summary, hunks, isSameWork } = result;
  const totals = {
    modified: summary.modifiedParagraphs,
    added: summary.addedParagraphs,
    removed: summary.removedParagraphs,
    same: summary.unchangedParagraphs,
  };
  const visible = hunks.filter(
    (h) =>
      (filter === 'all' || h.kind === filter) &&
      (!query ||
        [h.section === 'Front Matter' ? '文献开头' : h.section, h.v1Text, h.v2Text].some((text) =>
          text?.toLowerCase().includes(query),
        )),
  );
  function choose(kind: Kind | 'all') {
    setFilter(kind);
    setCount(30);
  }
  return (
    <div className="versions">
      <div className="version-summary">
        <div>
          <h2>
            <GitCompareArrows size={20} aria-hidden />
            {!isSameWork ? '不同文献' : result.baseArxivId ? 'arXiv 同源文献' : '疑似重复文献'}
          </h2>
          <p>
            {demo ? '含示例节选 · ' : ''}
            {result.baseArxivId ? 'arXiv ' + result.baseArxivId + ' · ' : ''}
            {isSameWork ? (
              <>
                建议保留 <strong>{recommendation}</strong>
              </>
            ) : (
              '未判为同一研究，保留两篇文献。'
            )}
          </p>
        </div>
        {isSameWork && (
          <div className="similarity">
            <strong>
              {(result.textSimilarity * 100).toFixed(1)}
              <small>%</small>
            </strong>
            {result.sampled ? '抽样相似度' : '文本相似度'}
          </div>
        )}
      </div>
      {hunks.length > 0 && (
        <>
          {!demo && (
            <p className="version-note">
              按提取文本对比，分页和换行可能影响结果。点 A、B 页码核对原文。
            </p>
          )}
          <div className="version-composition" aria-hidden>
            {(Object.keys(kinds) as Kind[]).map((kind) =>
              totals[kind] > 0 ? (
                <span key={kind} data-kind={kind} style={{ flex: totals[kind] }} />
              ) : null,
            )}
          </div>
          <div className="version-toolbar">
            <div className="version-filters" role="group" aria-label="筛选段落差异">
              <button type="button" aria-pressed={filter === 'all'} onClick={() => choose('all')}>
                全部 {hunks.length}
              </button>
              {(Object.keys(kinds) as Kind[]).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  data-kind={kind}
                  disabled={!totals[kind]}
                  aria-pressed={filter === kind}
                  onClick={() => choose(kind)}
                >
                  <i aria-hidden />
                  {kinds[kind]} {totals[kind]}
                </button>
              ))}
            </div>
            <label className="version-find">
              <Search size={15} aria-hidden />
              <input
                type="search"
                value={search}
                aria-label="搜索对比段落"
                placeholder="搜索章节、术语或数值"
                onChange={(event) => {
                  setSearch(event.currentTarget.value);
                  setCount(30);
                }}
              />
              <span role="status">{query && visible.length + ' 段'}</span>
            </label>
          </div>
          {!visible.length && (
            <p className="version-empty">当前筛选下没有匹配段落，请更换关键词或筛选类型。</p>
          )}
          {visible.slice(0, count).map((h, i) => (
            <VersionRow key={i} h={h} query={query} paperA={paperA} paperB={paperB} />
          ))}
          {count < visible.length && (
            <button className="version-more" type="button" onClick={() => setCount((n) => n + 30)}>
              继续查看余下 {visible.length - count} 段
            </button>
          )}
        </>
      )}
    </div>
  );
}
