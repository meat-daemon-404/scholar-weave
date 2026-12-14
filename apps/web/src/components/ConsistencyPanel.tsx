import { useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  BookOpenText,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  FilePenLine,
  ScanSearch,
  Scale,
  ShieldQuestion,
  TextSearch,
} from 'lucide-react';
import {
  useLibrary,
  useStudioUi,
  type WorkspacePaper,
  type CitationTarget,
} from '../lib/workspace-store';
import {
  checkPaper,
  matchPoint,
  pointTarget,
  type PaperCheck,
  type EvidenceNote,
  type DirectReadout,
} from '../lib/inspect-paper';
import type { PaperImports } from '../lib/use-paper-imports';
import type { Observation } from '@scholarweave/research-engine';
import './consistency.css';

export function InspectionLaunch({
  run,
  busy,
  compact = false,
}: {
  run: (check: PaperCheck) => void;
  busy: boolean;
  compact?: boolean;
}) {
  const { activePaper, papers, selectedPaperIds } = useLibrary();
  const candidates = papers.filter(
    (p) => selectedPaperIds.includes(p.id) && (p.hasBinary || p.source === 'demo'),
  );
  const paper = candidates.find((p) => p.id === activePaper.id) ?? candidates[0];
  const check = useMemo(() => (paper ? checkPaper(paper) : undefined), [paper]);
  if (!paper || !check) return null;
  const target = check.groups.find((g) => g.differs);
  const record = target?.records[0];
  const other = target?.records.find((r) => Number(r.value) !== Number(record?.value));
  if (compact)
    return (
      <button
        type="button"
        disabled={busy}
        className="scan-short"
        aria-label="检测当前论文内部矛盾"
        title={'检测 ' + paper.title + ' 内部的数值分歧'}
        onClick={() => run(check)}
      >
        <ScanSearch size={17} />
        <span>查矛盾</span>
      </button>
    );
  return (
    <button
      type="button"
      disabled={busy}
      className="scan-launch"
      data-demo={check.demo}
      onClick={() => run(check)}
      title={check.title + ' · 本地检测，不调用模型'}
    >
      <span className="scan-emblem">
        <ScanSearch size={21} />
      </span>
      <span className="scan-title">论文矛盾检测</span>
      <span className="scan-label">
        {check.demo ? '示例 · ' : ''}
        {target
          ? [target.scope, target.metric].filter(Boolean).join(' ') + ' 在不同位置有分歧'
          : '比对当前论文的摘要、表格与正文'}
      </span>
      {record && other && (
        <span className="scan-pair">
          <b>
            {record.value}
            {record.unit}
          </b>
          <i>≠</i>
          <b>
            {other.value}
            {other.unit}
          </b>
        </span>
      )}
      <span className="scan-link">
        {target ? (check.demo ? '对照表格' : '对照证据') : '查看结果'} <ArrowRight size={16} />
      </span>
    </button>
  );
}

function quote(o: Observation) {
  const start = o.anchorLine.indexOf(o.value);
  if (start < 0) return o.anchorLine;
  const left = o.anchorLine.slice(0, start);
  const right = o.anchorLine.slice(start + o.value.length);
  // Keep the score visible even when a long PDF line wraps on a phone.
  return (
    <>
      {left.length > 46 ? '…' + left.slice(-44).replace(/^(?:[a-z]+[,;:]?\s+)?…?\s*/i, '') : left}
      <mark>{o.value}</mark>
      {right.length > 22 ? right.slice(0, 21) + '…' : right}
    </>
  );
}
function recordLabel(o: Observation) {
  return [o.location, '第 ' + o.page + ' 页'].join(' · ');
}
export function ConsistencyPanel({
  check,
  upload,
  onNote,
  onScan,
}: {
  check: PaperCheck;
  upload: PaperImports;
  onNote: (n: EvidenceNote) => void;
  onScan?: (result: PaperCheck) => void;
}) {
  const { papers, selectedPaperIds } = useLibrary();
  const { openCitationInReader, setStudioExpanded } = useStudioUi();
  const [scopeOpen, setScopeOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const [picked, pick] = useState<number | null>(null);
  const [copied, setCopied] = useState('');
  const [reviewed, setReviewed] = useState<Record<number, string>>({});
  const comparable = check.groups.filter((g) => g.records.length > 1);
  const conflicts = comparable.filter((g) => g.differs);
  const group = comparable[index];
  const sibling = comparable.length === 2 ? comparable[1 - index] : undefined;
  const subject = group
    ? [
        group.dataset,
        group.scope,
        group.metric,
        group.variant === 'big'
          ? '大模型 (big)'
          : group.variant === 'base'
            ? '基础模型 (base)'
            : group.variant,
      ]
        .filter(Boolean)
        .join(' · ')
    : '';
  const paper = papers.find(
    (p) =>
      p.hasBinary &&
      (check.demo
        ? p.arxivId === check.title
        : p.id === check.id && (!check.digest || check.digest === p.sha256)),
  );
  function navigate(next: number) {
    setIndex(next);
    pick(null);
    setCopied('');
  }
  function open(o: Observation, i: number) {
    pick(i);
    function target(p: WorkspacePaper) {
      const current = check.demo ? matchPoint(p, o) : o;
      return current ? pointTarget(p.id, current) : { paperId: p.id, page: o.page, snippet: '' };
    }
    if (paper) {
      setStudioExpanded(false);
      openCitationInReader(target(paper));
    } else if (check.demo && !upload.importing) {
      void upload.handleQuickArxiv(
        check.title,
        'Attention Is All You Need (' + check.title + ')',
        target,
      );
    }
  }
  const backed = paper && (!check.demo || group?.records.every((o) => !!matchPoint(paper, o)));
  const review = reviewed[index] ?? '';
  const partial = !check.demo && (check.truncated || check.total > check.scanned + check.skipped);
  const unreadable = !check.demo && !check.scanned;
  const inferred =
    !!group?.variant && group.records.some((o) => o.kind === 'abstract' && !o.variant);
  const fullCheck =
    check.demo && paper && selectedPaperIds.includes(paper.id) ? checkPaper(paper) : undefined;
  const note = group
    ? [
        subject +
          ' · ' +
          (review === '实验条件不同'
            ? '不同实验条件下的原始记录'
            : group.differs
              ? '不同位置记录值有分歧，需核对实验条件'
              : '所列记录值相同，语义需复核'),
        ...group.records.map((o) => recordLabel(o) + '　' + o.value + o.unit),
        ...(inferred ? ['摘要未注明型号，依据表格及正文推定。'] : []),
        ...(review ? ['个人复核意见 · ' + review] : []),
      ].join('\n')
    : '';
  const contrastIndex =
    group?.records.findIndex((row) => Number(row.value) !== Number(group.records[0]?.value)) ?? -1;
  const fetchIndex = Math.max(0, contrastIndex);
  const values = group?.records.map((r) => Number(r.value)) ?? [];
  const unit = group?.records[0]?.unit;
  const difference = group?.differs
    ? '相差 ' +
      Number((Math.max(...values) - Math.min(...values)).toPrecision(8)) +
      (unit === '%' ? ' 个百分点' : unit ? ' ' + unit : group.metric === 'BLEU' ? ' BLEU' : '')
    : '';
  const summary = unreadable
    ? '没有可检测的文本页'
    : !group
      ? '未找到可跨位置对照的数值'
      : review === '实验条件不同'
        ? '实验条件不同'
        : review === '需核对解析'
          ? '需核对解析'
          : group.differs
            ? difference
            : '所列位置的数值相同';
  const scope = check.demo
    ? backed
      ? '示例 · 已匹配原件'
      : '示例摘录 · 非原件'
    : '已检查 ' + check.scanned + ' / ' + check.total + ' 页' + (partial ? ' · 部分文本' : '');
  return (
    <section
      className="consistency"
      aria-label="论文内部矛盾检测"
      data-diff={!!group?.differs}
      data-explicit={check.explicit}
    >
      <div className="cons-head">
        <span>
          <Scale size={17} />
          论文内部矛盾检测
        </span>
        <button
          type="button"
          className="cons-scope"
          aria-expanded={scopeOpen}
          aria-label={'检测范围 · ' + scope}
          onClick={() => setScopeOpen(!scopeOpen)}
        >
          <span>检测范围 · </span>
          {scope}
          <ChevronDown size={14} aria-hidden />
        </button>
      </div>
      {scopeOpen && (
        <div className="cons-scope-text">
          <strong>
            检测范围
            {comparable.length
              ? ' · ' + comparable.length + ' 组对照，' + conflicts.length + ' 组分歧'
              : ''}
          </strong>
          <p>
            {check.demo
              ? '仅用手工摘录的第 1、8 页片段演示。匹配原件后可单独检查整篇论文。'
              : '仅在本地比对这一版本的可提取文本。已跳过 ' +
                check.skipped +
                ' 个空白或 OCR 页面。'}
            {partial && '材料过长，本次仅检查部分文本。'}
          </p>
          <p>
            支持带方向的
            BLEU、准确率、精确率、召回率、F1、AUC、样本量和延迟。表格需有明确的指标列与实验对象。分组依赖相邻文字，可能遗漏记录或混入不同实验。
          </p>
          {inferred && (
            <p>
              摘要未注明型号。同组正文只识别到一个型号，且同型号表格数值与摘要一致，因此暂归入同组。
            </p>
          )}
        </div>
      )}
      <div className="cons-body">
        {!check.demo && check.skipped > 0 && (
          <p className="cons-coverage">已跳过 {check.skipped} 个空白或 OCR 页面</p>
        )}
        <div className="cons-result">
          <h3 aria-live="polite">{summary}</h3>
          {group && fullCheck && onScan && (
            <button
              type="button"
              className="cons-full-check"
              aria-label={'用原件重新检测 · ' + fullCheck.total + ' 页'}
              disabled={upload.importing}
              onClick={() => onScan(fullCheck)}
            >
              <ScanSearch size={15} />
              用原件重新检测<span>· {fullCheck.total} 页</span>
              <ArrowRight size={14} />
            </button>
          )}
          {comparable.length > 1 && (
            <div className="cons-nav">
              {sibling && sibling.scope && sibling.scope !== group?.scope && (
                <button type="button" className="cons-switch" onClick={() => navigate(1 - index)}>
                  {sibling.scope}{' '}
                  {sibling.differs
                    ? '有分歧'
                    : sibling.records[0]?.value + sibling.records[0]!.unit}
                </button>
              )}
              <button
                type="button"
                aria-label="上一组指标"
                disabled={!index}
                onClick={() => navigate(index - 1)}
              >
                <ChevronLeft size={16} />
              </button>
              <span aria-live="polite">
                {index + 1} / {comparable.length}
              </span>
              <button
                type="button"
                aria-label="下一组指标"
                disabled={index + 1 >= comparable.length}
                onClick={() => navigate(index + 1)}
              >
                <ChevronRight size={16} />
              </button>
            </div>
          )}
        </div>
        {group ? (
          <>
            <p className="cons-caption">
              {subject} <span>{check.title}</span>
            </p>
            <div className="cons-grid" data-count={Math.min(3, group.records.length)}>
              {group.records.map((o, i) => (
                <button
                  type="button"
                  key={i}
                  disabled={upload.importing || (!paper && !check.demo)}
                  aria-label={
                    (check.demo && !paper ? '载入原件并定位' : '定位') +
                    recordLabel(o) +
                    ' · ' +
                    o.value +
                    o.unit
                  }
                  onClick={() => open(o, i)}
                  data-selected={picked === i}
                  data-fetch-target={i === fetchIndex ? true : undefined}
                  data-secondary={
                    review !== '实验条件不同' && Number(o.value) !== Number(group.records[0]!.value)
                  }
                  title={o.anchorLine}
                >
                  <span>
                    {recordLabel(o)}
                    {inferred && o.kind === 'abstract' && !o.variant && (
                      <small className="cons-inferred">型号推定</small>
                    )}
                    <ArrowUpRight size={15} />
                  </span>
                  <strong>
                    {o.value}
                    <small>{o.unit || o.metric}</small>
                  </strong>
                  <span className="cons-excerpt">{quote(o)}</span>
                </button>
              ))}
            </div>
            {review && (
              <p className="cons-explain" role="status">
                个人复核意见 · {review}，仅在本轮保留，复制或引用可带出。
              </p>
            )}
            {check.demo && !paper ? (
              <p className="cons-source">
                {upload.importing ? '正在载入原件…' : '点数字可定位原页，请核对实验条件。'}{' '}
              </p>
            ) : (
              <p className="cons-explain">
                {review === '实验条件不同'
                  ? '已按个人复核意见标注，保留各处原值。'
                  : group.differs
                    ? '引用前请核对数据集、统计口径和实验条件。'
                    : '仅比较以上数值，实验条件和结论仍需人工复核。'}
              </p>
            )}
            {!check.demo && !paper && (
              <p role="status">当前文库中缺少这份原件。重新导入后再检测。</p>
            )}
          </>
        ) : (
          <>
            <p className="cons-caption">{check.title}</p>
            <p className="cons-explain">
              {unreadable
                ? '本次未能检查数值。请导入可选中文字的 PDF，或打开原件手动核对。'
                : '缺少能配对的记录，无法判断是否一致。请打开原文核对，或查看检测范围。'}
            </p>
            {paper && (
              <button
                type="button"
                className="cons-open-source"
                onClick={() => {
                  setStudioExpanded(false);
                  openCitationInReader({ paperId: paper.id, page: 1, snippet: '' });
                }}
              >
                <BookOpenText size={15} />
                打开原件
                <ArrowRight size={14} />
              </button>
            )}
          </>
        )}
        <div className="cons-foot">
          {group && check.demo && !paper ? (
            <a
              className="cons-arxiv"
              target="_blank"
              rel="noreferrer"
              href={'https://arxiv.org/pdf/' + check.title + '#page=' + group.records[0]?.page}
            >
              arXiv 原文 <ArrowUpRight size={14} />
            </a>
          ) : (
            group && (
              <span className="cons-count">
                {group.records.length} 处记录
                {conflicts.length > 1 && ' · ' + conflicts.length + ' 组分歧'}
              </span>
            )
          )}
          {group?.differs && backed && (
            <label className="cons-review">
              <select
                aria-label="个人复核意见"
                title="此选择仅保留在本轮，可随对照一起复制或引用"
                value={review}
                onChange={(e) => {
                  setReviewed({ ...reviewed, [index]: e.target.value });
                  setCopied('');
                }}
              >
                <option value="">待复核</option>
                <option>保留分歧</option>
                <option>实验条件不同</option>
                <option>需核对解析</option>
              </select>
            </label>
          )}
          {group && (
            <button
              type="button"
              className="cons-copy"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(
                    (check.demo ? '示例摘录 · ' : '') + check.title + '\n' + note,
                  );
                  setCopied('已复制');
                } catch {
                  setCopied('复制失败');
                }
              }}
            >
              {copied || '复制对照'}
            </button>
          )}
          {group && check.demo && !paper && (
            <button
              type="button"
              className="cons-fetch"
              disabled={upload.importing}
              onClick={() => {
                const record = group.records[fetchIndex];
                if (record) open(record, fetchIndex);
              }}
            >
              {upload.importing ? '载入中…' : '载入原件核对'} <ArrowRight size={14} />
            </button>
          )}
          {group && paper && backed && selectedPaperIds.includes(paper.id) && (
            <button
              type="button"
              className="cons-write"
              onClick={() => onNote({ paperId: paper.id, text: note, digest: paper.sha256 })}
            >
              <FilePenLine size={14} />
              引用到草稿
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

export function QuickReadout({
  result,
  open,
  source,
}: {
  result: DirectReadout;
  open: (target: CitationTarget) => void;
  source?: string;
}) {
  const caution = !!result.missing.length;
  return (
    <div className="quick-readout" data-caution={caution}>
      <strong>
        {caution ? <ShieldQuestion size={16} /> : <TextSearch size={16} />}
        {caution ? '当前证据未支持 ' + result.missing.join('、') : '从原文提取'}
        {source && <small>{source}</small>}
      </strong>
      {result.items.length > 0 && (
        <div>
          {result.items.map((item) => (
            <button type="button" key={item.name} onClick={() => open(item.target)}>
              <span>{item.name}</span>
              <b>{item.value}</b>
              <small>E{item.sourceIndex}</small>
              <ArrowUpRight size={14} />
            </button>
          ))}
        </div>
      )}
      {caution && !result.items.length && (
        <p>
          <BookOpenText size={14} /> 可查看下方候选原文，或补充资料后再核对。
        </p>
      )}
    </div>
  );
}
