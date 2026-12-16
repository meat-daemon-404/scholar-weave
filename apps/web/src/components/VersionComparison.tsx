import { versionRanges, type Change } from '../lib/version-ranges';
import { Fragment, useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  GitCompareArrows,
  Search,
  TriangleAlert,
} from 'lucide-react';
import { useStudioUi, type WorkspacePaper } from '../lib/workspace-store';
import {
  parseArxivId,
  type comparePaperVersions,
  type TableChange,
} from '@scholarweave/research-engine';

type Difference = ReturnType<typeof comparePaperVersions>;
const kinds = { modified: '修订', added: '新增', removed: '删除', same: '一致' };
type Kind = keyof typeof kinds;

// Keep the search highlight across a revision boundary, e.g. when only
// the final digit of a value changes. The underlying source stays selectable.
function highlighted(text: string, query: string, changes: Change[] = [], compact = false) {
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
  if (!query) return { content: fragment(0, text.length), clipped: false };
  // Shorten only the gaps between hits. Keep every hit, all change offsets
  // and the full source text used by the two PDF anchors.
  let clipped = false;
  function context(from: number, to: number) {
    if (!compact || text.length < 180 || (from === 0 && to === text.length)) {
      return fragment(from, to);
    }
    const left = from === 0 ? from : from + 72;
    const right = to === text.length ? to : to - 52;
    if (right - left < 48) return fragment(from, to);
    // Prefer a nearby word boundary. Never split a surrogate pair in CJK/OCR text.
    const suffix = text.slice(left, left + 16).match(/^[\p{L}\p{N}]+(?=\s)/u);
    const prefix = text.slice(right - 16, right).match(/\s([\p{L}\p{N}]+)$/u);
    let end = left === from ? left : left + (suffix?.[0].length ?? 0);
    let start = right === to ? right : right - (prefix?.[1]?.length ?? 0);
    if (/[\uDC00-\uDFFF]/.test(text.charAt(end))) end++;
    if (/[\uDC00-\uDFFF]/.test(text.charAt(start))) start--;
    clipped = true;
    return (
      <>
        {fragment(from, end)}
        <span className="version-skip" aria-label="省略部分原文">
          …
        </span>
        {fragment(start, to)}
      </>
    );
  }
  const parts = [];
  const lower = text.toLowerCase();
  let from = 0;
  for (let i = lower.indexOf(query); i >= 0; i = lower.indexOf(query, from)) {
    const to = i + query.length;
    parts.push(
      <Fragment key={i}>
        {context(from, i)}
        <span className="version-hit">{fragment(i, to)}</span>
      </Fragment>,
    );
    from = to;
  }
  const tail = context(from, text.length);
  return {
    content: (
      <>
        {parts}
        {tail}
      </>
    ),
    clipped,
  };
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
  const [open, setOpen] = useState<string | null>(null);
  const expanded = open === query;
  const modified = h.kind === 'modified';
  const a = highlighted(
    modified ? (h.v1Text ?? '') : (h.v2Text ?? h.v1Text ?? ''),
    query,
    ranges.left,
    !expanded,
  );
  const b = modified ? highlighted(h.v2Text ?? '', query, ranges.right, !expanded) : null;
  const collapsible = expanded || a.clipped || b?.clipped;
  return (
    <article data-kind={h.kind} className="version-hunk">
      <div className="version-line">
        <h3>
          <span>
            <i aria-hidden />
            {kinds[h.kind]}
          </span>
          {highlighted(h.section === 'Front Matter' ? '文献开头' : h.section, query).content}
        </h3>
        <div className="version-sources">
          {collapsible && (
            <button
              type="button"
              className="version-expand"
              aria-expanded={expanded}
              onClick={() => setOpen(expanded ? null : query)}
            >
              <ChevronDown size={14} aria-hidden />
              {expanded ? '收起整段' : '展开整段'}
            </button>
          )}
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
            {a.content}
          </p>
          <p>
            <strong>B · 目标版本</strong>
            {b?.content}
          </p>
        </div>
      ) : (
        <p>{a.content}</p>
      )}
    </article>
  );
}

function VersionMeasures({
  changes,
  paperA,
  paperB,
}: {
  changes: TableChange[];
  paperA: WorkspacePaper;
  paperB: WorkspacePaper;
}) {
  const { openCitationInReader } = useStudioUi();
  const [limit, setLimit] = useState(1);
  function label(paper: WorkspacePaper, side: string) {
    const version = parseArxivId(paper.arxivId)?.version;
    return version ? side + ' · v' + version : side;
  }
  function column(cell: TableChange['a']) {
    return [cell.columnGroup, cell.column].filter(Boolean).join(' / ');
  }
  function value(cell: TableChange['a'], paper: WorkspacePaper, side: string) {
    return (
      <button
        type="button"
        data-reader-return="版本对比"
        aria-label={label(paper, side) + '，' + cell.value + '，查看第 ' + cell.page + ' 页原表'}
        onClick={() =>
          openCitationInReader({ paperId: paper.id, page: cell.page, snippet: cell.line })
        }
      >
        <strong>{cell.value}</strong>
        <small>
          {label(paper, side)} · 第 {cell.page} 页 <ArrowUpRight size={12} aria-hidden />
        </small>
      </button>
    );
  }
  return (
    <section className="version-results" aria-label="同表数值变化">
      {changes.slice(0, limit).map(({ a, b, mentions }, i) => (
        <article className="version-measure" key={i}>
          <header>
            <span>
              同表数值变化 · {a.table.replace(/^Table\s*/i, '表 ')} · {column(a)}
            </span>
            <h3>{a.row}</h3>
            <p className="version-impact">
              若引用了 {column(a)} 的 {a.value}
              ，请按版本核实；{label(paperB, 'B')} 同行记录为 {b.value}。
              {mentions.length ? '正文还保留另一处读数。' : '仅凭表格变化无法判断结论是否改变。'}
            </p>
          </header>
          <div className="version-values">
            {value(a, paperA, 'A')}
            <ArrowRight size={18} aria-hidden />
            {value(b, paperB, 'B')}
          </div>
          {mentions.map(({ paperId, value, page, line }) => (
            <button
              key={paperId}
              className="version-residue"
              data-reader-return="版本对比"
              type="button"
              title={line}
              onClick={() => openCitationInReader({ paperId, page, snippet: line })}
            >
              <TriangleAlert size={15} aria-hidden />
              <span>
                {paperId === paperA.id ? label(paperA, 'A') : label(paperB, 'B')} 正文也出现{' '}
                <strong>{value}</strong>，请核对语境
              </span>
              第 {page} 页 <ArrowUpRight size={13} aria-hidden />
            </button>
          ))}
        </article>
      ))}
      {limit < changes.length && (
        <button type="button" className="version-more" onClick={() => setLimit(limit + 10)}>
          继续查看其他 {changes.length - limit} 处数值变化
        </button>
      )}
    </section>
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
  const other = keepA ? paperB : paperA;
  const version = parseArxivId(keep.arxivId)?.version;
  const otherVersion = parseArxivId(other.arxivId)?.version;
  const recommendation =
    (keepA ? 'A · ' : 'B · ') + (version ? 'v' + version : keep.title.replace(/^示例节选 · /, ''));
  const reason =
    keep.hasBinary !== other.hasBinary
      ? '含 PDF 原件'
      : result.baseArxivId && version && otherVersion && version > otherVersion
        ? '同一 arXiv 编号，版本较新'
        : (keep.fingerprint?.textLength ?? keep.text.length) >
            (other.fingerprint?.textLength ?? other.text.length)
          ? '提取的文字更多'
          : '';
  // Added/removed follow the physical document while A/B labels reverse.
  const [selection, setSelection] = useState<{ kind: Kind | 'all'; base: string }>({
    kind: 'all',
    base: paperA.id,
  });
  const filter =
    selection.base === paperA.id
      ? selection.kind
      : selection.kind === 'added'
        ? 'removed'
        : selection.kind === 'removed'
          ? 'added'
          : selection.kind;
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
  const visible = hunks
    .map((h, index) => ({ h, index }))
    .filter(
      ({ h }) =>
        (filter === 'all' || h.kind === filter) &&
        (!query ||
          [h.section === 'Front Matter' ? '文献开头' : h.section, h.v1Text, h.v2Text].some((text) =>
            text?.toLowerCase().includes(query),
          )),
    );
  function choose(kind: Kind | 'all') {
    setSelection({ kind, base: paperA.id });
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
                {reason ? (
                  <>
                    建议保留 <strong>{recommendation}</strong>，{reason}
                  </>
                ) : (
                  '暂无明确保留依据，可先保留两份'
                )}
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
      {!!result.tableChanges?.length && (
        <VersionMeasures changes={result.tableChanges} paperA={paperA} paperB={paperB} />
      )}
      {hunks.length > 0 && (
        <>
          {!!result.tableChanges?.length && <h3 className="version-full">全文差异</h3>}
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
          {visible.slice(0, count).map(({ h, index }) => (
            <VersionRow key={index} h={h} query={query} paperA={paperA} paperB={paperB} />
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
