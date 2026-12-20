import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ReviewIndex } from './ReviewIndex';
import { CaseComparison } from './CaseComparison';
import {
  ArrowRight,
  RotateCw,
  X,
  ArrowUpRight,
  BookOpenText,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  FilePenLine,
  Check,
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
  reviewKey,
  matchPoint,
  pointTarget,
  type PaperCheck,
  type EvidenceNote,
  type DirectReadout,
} from '../lib/inspect-paper';
import type { PaperImports } from '../lib/use-paper-imports';
import type { Observation } from '@scholarweave/research-engine';
import { findMeasurements, pairKey, savedSelection, type SourceLine } from '../lib/source-pair';
import { ComparisonDetail, ScanCandidates } from './ComparisonDetail';
import { ManualComparison } from './ManualComparison';
import { PaperTarget } from './PaperTarget';
import { paperLabel, usePaperLabels } from '../lib/paper-labels';
import './consistency.css';

// Plain text prevents HTML or links from untrusted PDF text becoming executable.
function exportChecks(check: PaperCheck, reviewed: Record<number, string>, sourceStatus: string) {
  const groups = check.groups.filter((g) => g.records.length > 1);
  const lines = [
    '智阅织程 · 论文内部复核记录',
    check.title,
    check.demo
      ? '示例摘录 · 不是原件全文检测'
      : '原件可提取文本 · 已检查 ' + check.scanned + ' / ' + check.total + ' 页',
    check.digest ? 'SHA-256: ' + check.digest : '',
    ...(sourceStatus ? [sourceStatus] : []),
    '仅记录候选，不认定论文有误。空白、OCR 与未解析内容不参与自动比较。个人意见不是模型核验。',
    check.truncated ? '部分内容未检查。' : '',
    check.skippedPages?.length ? '跳过页：' + check.skippedPages.join('、') : '',
  ];
  for (const group of check.groups) {
    const pos = groups.indexOf(group);
    const label =
      pos < 0
        ? '未配对'
        : group.status === 'conditions'
          ? '实验条件不同'
          : group.status === 'uncertain'
            ? '待核'
            : group.differs
              ? '数值有差异'
              : group.status === 'equal'
                ? '数值相同'
                : '待核';
    lines.push(
      '',
      [label, group.metric, group.reason, group.attribution, group.conversion]
        .filter(Boolean)
        .join(' · '),
    );
    if (pos >= 0) lines.push('个人复核：' + (reviewed[pos] || '未标记'));
    for (const row of group.records) {
      lines.push(
        [
          check.demo ? '节选定位' : '原件',
          '第 ' + row.page + ' 页',
          row.location,
          row.tablePosition,
          row.scope,
          row.variant,
          row.dataset,
          row.value + row.unit,
        ]
          .filter(Boolean)
          .join(' · '),
      );
      if (row.conditions)
        lines.push(
          Object.entries(row.conditions)
            .map(([k, v]) => k + '=' + v)
            .join('；'),
        );
      lines.push('原文：' + (row.excerpt || row.anchorLine));
    }
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(
    new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/plain;charset=utf-8' }),
  );
  link.download = 'ScholarWeave-review.txt';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function subjectsDiffer(unmatched: Observation[]) {
  const [first, second] = unmatched;
  return (
    unmatched.length === 2 &&
    first &&
    second &&
    first.metric === second.metric &&
    (['scope', 'dataset', 'variant'] as const).some(
      (field) => first[field] && second[field] && first[field] !== second[field],
    )
  );
}

// No numeric conflict is not a clean bill of health. Count only paired
// records; singletons and OCR text cannot establish agreement.
function inspectionSummary(check: PaperCheck) {
  if (!check.scanned) return '无可检测的原生文本';
  if (check.truncated || check.scanned < check.total) return '仅检查了部分文本';
  if (check.unmatchedTables) return '有表格待核对';
  const pairs = check.groups.filter((g) => g.records.length > 1);
  if (!pairs.length) {
    const unmatched = check.groups.flatMap((g) => g.records);
    if (subjectsDiffer(unmatched)) return '实验对象未对齐';
    return check.measurements ? check.measurements + ' 处读数未配对' : '未找到可比读数';
  }
  if (pairs.every((g) => g.status === 'equal')) return pairs.length + ' 组可比数值相同';
  if (pairs.every((g) => g.status === 'conditions')) return '实验条件不同';
  return '有记录待确认';
}

function ScanReading({ row }: { row: Observation }) {
  return (
    <span className="scan-reading">
      <b>{row.value + row.unit}</b>
      <small>第 {row.page} 页</small>
    </span>
  );
}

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
    (p) =>
      selectedPaperIds.includes(p.id) &&
      ((p.hasBinary && !!p.pages?.length) || p.source === 'demo'),
  );
  const paper = candidates.find((p) => p.id === activePaper.id) ?? candidates[0];
  if (!paper) return null;
  if (compact && candidates.length > 1 && candidates.every((p) => p.hasBinary)) {
    return <PaperTarget paper={paper} papers={candidates} busy={busy} run={run} />;
  }
  // checkPaper caches the analysis by pages. Do not scan any other item just to open the picker.
  const check = checkPaper(paper);
  if (!check) return null;
  const target = check.groups.find((g) => g.differs);
  const record = target?.records[0];
  const other = target?.records.find((_, i) => target.normalized?.[i] !== target.normalized?.[0]);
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
      data-wide={
        !!record && !!other && (record.value + record.unit + other.value + other.unit).length > 10
      }
      data-demo={check.demo}
      onClick={() => run(check)}
      title={check.title + ' · 本地检测，不调用模型'}
    >
      <span className="scan-emblem">
        <ScanSearch size={21} />
      </span>
      <span className="scan-heading">
        <span className="scan-title">论文矛盾检测</span>
        <span className="scan-label">
          {check.demo ? '示例 · ' : ''}
          {target ? (
            <>
              {target.scope && <span className="scan-scope">{target.scope} · </span>}
              {target.metric}
              <span className="scan-detail"> 在不同位置有分歧</span>
            </>
          ) : (
            inspectionSummary(check)
          )}
        </span>
      </span>
      {!target && !check.demo && (
        <span className="scan-coverage">
          已查 {check.scanned} / {check.total} 页
        </span>
      )}
      {record && other && (
        <span className="scan-pair">
          <ScanReading row={record} />
          <i>≠</i>
          <ScanReading row={other} />
        </span>
      )}
      <span className="scan-link">
        {target ? (check.demo ? '对照表格' : '对照证据') : '查看结果'} <ArrowRight size={16} />
      </span>
    </button>
  );
}

function quote(o: Observation, focusValue: boolean) {
  const text = o.excerpt ?? o.anchorLine;
  const start = text.indexOf(o.value);
  if (start < 0) return text;
  const full = text.length <= 108 || o.conditions?.陈述 || o.metric === '参数更新';
  const left = text.slice(0, start);
  const right = text.slice(start + o.value.length);
  const prefix =
    !full && left.length > 46
      ? '…' + left.slice(-44).replace(/^(?:[a-z]+[,;:]?\s+)?…?\s*/i, '')
      : left;
  // On phones the card clamps to two lines. Elide only the lead-in, never the measured token.
  const keep = /[\u3400-\u9fff]/.test(prefix.slice(-24)) ? 10 : 24;
  const split = focusValue && prefix.length > keep ? prefix.length - keep : 0;
  return (
    <>
      {split > 0 && <span className="cons-lead">{prefix.slice(0, split)}</span>}
      {prefix.slice(split)}
      <mark>{o.value}</mark>
      {!full && right.length > 22 ? right.slice(0, 21) + '…' : right}
    </>
  );
}
function objectLabel(scope: string) {
  return scope.replace(
    /^(model|method) ([a-z])\b/i,
    (_match, name: string, id: string) =>
      name.charAt(0).toUpperCase() + name.slice(1) + ' ' + id.toUpperCase(),
  );
}
function recordLabel(o: Observation) {
  return [o.location, '第 ' + o.page + ' 页', o.tablePosition].filter(Boolean).join(' · ');
}
function groupTitle(group: PaperCheck['groups'][number]) {
  return [
    group.dataset,
    objectLabel(group.scope),
    group.metric,
    group.scope.toLowerCase().split(' ').includes(group.variant.toLowerCase())
      ? ''
      : group.variant === 'big'
        ? '大模型 (big)'
        : group.variant === 'base'
          ? '基础模型 (base)'
          : group.variant,
  ]
    .filter(Boolean)
    .join(' · ');
}

function acceptsOpinion(group: PaperCheck['groups'][number]) {
  return group.differs || group.status === 'conditions' || group.status === 'uncertain';
}

const opinions = ['保留分歧', '实验条件不同', '需核对解析'];
export function ConsistencyPanel({
  check,
  upload,
  onNote,
  onScan,
  onDismissExample,
}: {
  check: PaperCheck;
  upload: PaperImports;
  onNote: (n: EvidenceNote) => void;
  onScan?: (result: PaperCheck) => void;
  onDismissExample?: () => void;
}) {
  const { papers, selectedPaperIds, archivedPapers, restorePaper } = useLibrary();
  const labels = usePaperLabels(
    useMemo(() => [...papers, ...archivedPapers], [papers, archivedPapers]),
  );
  const [restoring, setRestoring] = useState(false);
  const [restoreError, setRestoreError] = useState(false);
  const restoreFocus = useRef(false);
  const { openCitationInReader, setStudioExpanded } = useStudioUi();
  const [manual, setManual] = useState(false);
  const [initial, setInitial] = useState<SourceLine[]>();
  const [scopeOpen, setScopeOpen] = useState(false);
  const scopeButton = useRef<HTMLButtonElement>(null);
  const tools = useRef<HTMLDivElement>(null);
  const jump = useRef<HTMLButtonElement>(null);
  const [titleOpen, setTitleOpen] = useState(false);
  const summaryId = useId();
  const scopeId = useId();
  const focus = check.questionFocus;
  const unique =
    focus?.subjects.length === 1 && focus.matches.length === 1 ? focus.matches[0] : undefined;
  const [index, setIndex] = useState(unique ?? 0);
  const [selection, setSelection] = useState<Record<number, number[]>>({});
  const [chosenOnly, setChosenOnly] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const listOffset = useRef(0);
  const [picked, pick] = useState<number | null>(null);
  const [copied, setCopied] = useState<{ status: string; message: string }>();
  const comparable = check.groups.filter((g) => g.records.length > 1);
  const groupPicker = useRef<HTMLSelectElement>(null);
  const [saveErrors, setSaveErrors] = useState<Record<number, boolean>>({});
  const localError = saveErrors[index];
  const [reviewed, setReviewed] = useState<Record<number, string>>(() => {
    const prior: Record<number, string> = {};
    if (check.digest)
      try {
        comparable.forEach((g, i) => {
          const opinion = localStorage.getItem(reviewKey(check, g));
          if (opinion && opinions.includes(opinion)) prior[i] = opinion;
        });
      } catch {
        /* No persistent storage in this browser. */
      }
    return prior;
  });
  const unmatched = check.groups.flatMap((g) => (g.records.length === 1 ? g.records : []));
  const differentSubjects = subjectsDiffer(unmatched);
  const conflicts = comparable.filter((g) => g.differs);
  const group = comparable[index];
  const sibling = comparable.length === 2 ? comparable[1 - index] : undefined;
  const subject = group ? groupTitle(group) : '';
  // A report is tied to its exact original, even if a more recent PDF
  // shares both the title and page count.
  const ownsReport = (p: WorkspacePaper) =>
    p.id === check.id && (!check.digest || check.digest === p.sha256);
  const paper = papers.find(
    (p) => p.hasBinary && (check.demo ? p.arxivId === check.title : ownsReport(p)),
  );
  const unavailable = !check.demo && !paper;
  const archived = unavailable && archivedPapers.find((p) => p.hasBinary && ownsReport(p));
  const sourceStatus = unavailable
    ? archived
      ? '历史检测记录 · 原件在回收站，当前无法定位。'
      : '历史检测记录 · 当前文库中缺少匹配原件，无法定位。'
    : '';
  const sourceTitle = check.demo
    ? check.title
    : unavailable && check.digest
      ? '#' + (labels.get(check.id) ?? check.digest.slice(0, 8)) + ' · ' + check.title
      : paperLabel(labels, check.id, check.title);

  async function recover() {
    if (!archived || restoring || upload.importing) return;
    restoreFocus.current = true;
    setRestoring(true);
    setRestoreError(false);
    try {
      await restorePaper(archived.id);
    } catch {
      restoreFocus.current = false;
      setRestoreError(true);
    } finally {
      setRestoring(false);
    }
  }
  useLayoutEffect(() => {
    if (!paper || !restoreFocus.current) return;
    restoreFocus.current = false;
    if (document.activeElement !== document.body) return;
    const record = list.current?.querySelector<HTMLButtonElement>('.cons-entry > button:enabled');
    (record ?? scopeButton.current)?.focus();
  }, [paper]);
  const original =
    check.demo && !paper && upload.original?.id === check.title ? upload.original : undefined;
  const retry = original?.phase === 'failed' || original?.phase === 'cancelled';
  function navigate(next: number) {
    setChosenOnly(false);
    listOffset.current = 0;
    if (list.current) list.current.scrollTop = 0;
    setIndex(next);
    pick(null);
    setCopied(undefined);
  }
  function stepGroup(direction: -1 | 1) {
    const next = index + direction;
    // The arrow becomes disabled at the boundary. Keep keyboard focus in the group navigator.
    if (next === 0 || next === comparable.length - 1) {
      groupPicker.current?.focus({ preventScroll: true });
    }
    navigate(next);
  }
  function open(o: Observation, i: number) {
    if (upload.importing) return;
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
  const remainingOcr =
    paper?.pages?.filter(
      (p) => p.ocrStatus && p.ocrStatus !== 'pending' && p.ocrStatus !== 'recognized',
    ) ?? [];
  const pendingPages = paper?.pages?.filter((p) => p.ocrStatus === 'pending').length ?? 0;
  const recognized = paper?.pages?.filter((p) => p.ocrStatus === 'recognized').length ?? 0;
  const saved =
    check.explicit && !check.demo && !manual && paper?.pages
      ? savedSelection(paper.pages, paper.sha256)
      : undefined;
  const alreadyPicked = (o: Observation) =>
    saved?.some((r) => r.page === o.page && r.anchorLine === o.anchorLine.trim());
  function manualRow(o: Observation) {
    return findMeasurements(paper?.pages?.filter((p) => p.num === o.page) ?? [], o.value).find(
      (r) => r.anchorLine === o.anchorLine.trim(),
    );
  }
  function startManual(o: Observation) {
    const row = manualRow(o);
    const next =
      row && !alreadyPicked(o) && (saved?.length ?? 0) < 2 ? [...(saved ?? []), row] : saved;
    if (paper?.sha256 && next?.length) {
      try {
        sessionStorage.setItem('sw-picked:' + paper.sha256, pairKey(paper.sha256, next));
      } catch {
        /* The selected records remain available in the current view. */
      }
    }
    setInitial(next);
    setManual(true);
  }
  const review = reviewed[index] ?? '';
  // Only groups with a personal-opinion control count. A mark records intent,
  // not a verified claim, and the original group order stays unchanged.
  const reviewable =
    check.explicit && !check.demo && backed
      ? comparable.flatMap((g, i) => (acceptsOpinion(g) ? [i] : []))
      : [];
  const pending = reviewable.filter((i) => !reviewed[i]);
  const marked = reviewable.length - pending.length;
  const nextReview = pending.find((i) => i > index) ?? pending.find((i) => i < index);
  const queue = reviewable.length > 1 && (marked > 0 || !reviewable.includes(index));
  function openPending(next: number) {
    navigate(next);
    requestAnimationFrame(() => {
      const picker = groupPicker.current;
      picker?.focus({ preventScroll: true });
      const report = picker?.closest('.consistency');
      const pane = report?.closest('.chat-scroll');
      // Keep the directory available for the next lookup when the entire
      // pair fits. Taller groups still land directly at the selected metric.
      if (
        report &&
        pane &&
        matchMedia('(orientation: landscape) and (max-height: 480px)').matches
      ) {
        const pair = report.querySelectorAll('.cons-grid[data-count="2"] strong');
        const top = report.getBoundingClientRect().top;
        if (
          pair.length === 2 &&
          Array.from(pair).every(
            (n) => n.getBoundingClientRect().bottom - top + 8 <= pane.clientHeight,
          )
        ) {
          report.scrollIntoView({ block: 'start' });
          return;
        }
      }
      picker?.closest('.cons-result')?.scrollIntoView({ block: 'start' });
    });
  }
  const partial = !check.demo && (check.truncated || check.total > check.scanned + check.skipped);
  const unreadable = !check.demo && !check.scanned;
  const inferred =
    !!group?.variant && group.records.some((o) => o.kind === 'abstract' && !o.variant);
  const fullCheck =
    check.demo && paper && selectedPaperIds.includes(paper.id) ? checkPaper(paper) : undefined;
  const limitation =
    group?.status === 'conditions'
      ? '实验条件不同'
      : group?.status === 'uncertain'
        ? '实验条件待确认'
        : '';
  const protocol = !!group?.records[0]?.conditions?.陈述;
  const method = protocol || group?.metric === '参数更新';
  const unresolvedColumn = group?.records.some((r) => r.ambiguity && r.conditions?.['指标列']);
  const unaligned =
    !!group?.records.some((r) => r.ambiguity) || !!group?.reason?.includes('未能对齐实验对象');
  const multiple = !!group && group.records.length > 3;
  const choice = group
    ? (selection[index] ?? (multiple || unaligned ? [] : group.records.map((_, i) => i)))
    : [];
  const included = group?.records.filter((_, i) => choice.includes(i)) ?? [];
  const subset = !!group && included.length !== group.records.length;
  const chosenKey = group
    ? reviewKey(check, group) + (subset ? '/' + choice.join(',') : '')
    : undefined;
  const ready = included.length > 0;
  const canFilter = multiple && !check.demo && backed;
  const filtered = canFilter && chosenOnly && ready;
  // Keep source indices for citation keys and reader navigation in both views.
  const rows =
    group?.records.map((o, i) => ({ o, i })).filter(({ i }) => !filtered || choice.includes(i)) ??
    [];
  function toggleFilter() {
    const grid = list.current;
    if (!grid || !ready) return;
    if (!filtered) listOffset.current = grid.scrollTop;
    setChosenOnly(!filtered);
    requestAnimationFrame(() => {
      grid.scrollTop = filtered ? listOffset.current : 0;
      if (!filtered) grid.scrollIntoView({ block: 'nearest' });
    });
  }
  function selectRecord(i: number) {
    const next = choice.includes(i)
      ? choice.filter((n) => n !== i)
      : [...choice, i].sort((a, b) => a - b);
    setCopied(undefined);
    setSelection({ ...selection, [index]: next });
    if (!filtered) return;
    // Unchecking a filtered row removes the focused checkbox. Stay on
    // the next original index; the last removal reopens the full list.
    if (!next.length) setChosenOnly(false);
    const focus = next.find((n) => n > i) ?? next.at(-1) ?? i;
    const grid = list.current;
    requestAnimationFrame(() => {
      const box = grid?.querySelector<HTMLInputElement>(`[data-record="${focus}"] input`);
      if (
        !box ||
        (document.activeElement !== document.body && !grid?.contains(document.activeElement))
      )
        return;
      box.focus({ preventScroll: true });
      box.closest('.cons-entry')?.scrollIntoView({ block: 'nearest' });
    });
  }

  const differences = Array.from(
    new Set(group?.records.flatMap((o) => Object.keys(o.conditions ?? {})) ?? []),
  ).filter((key) => new Set(group?.records.map((o) => o.conditions?.[key])).size > 1);
  const note = group
    ? [
        ...(sourceStatus
          ? [sourceStatus, ...(check.digest ? ['SHA-256: ' + check.digest] : [])]
          : []),
        ...(check.demo ? ['示例定位 · 仅摘录所列位置，尚未按原件检查全文。'] : []),
        ...(!check.demo && (partial || check.skipped)
          ? [
              '仅检查 ' +
                check.scanned +
                ' / ' +
                check.total +
                ' 页可提取文本' +
                (partial ? '，部分内容未检查。' : '。'),
            ]
          : []),
        subject +
          ' · ' +
          (subset
            ? '所选原文摘录 · 未单独比较'
            : method
              ? '训练方法描述待核'
              : review === '实验条件不同'
                ? '不同实验条件下的原始记录'
                : limitation ||
                  (group.differs
                    ? '不同位置记录值有分歧，需核对实验条件'
                    : '所列记录值相同，语义需复核')),
        ...(!subset && group.reason ? [group.reason + (method ? '。' : '，不直接计算差值。')] : []),
        ...(!subset && group.attribution ? [group.attribution] : []),
        ...(!subset && group.conversion ? ['换算依据 · ' + group.conversion] : []),
        ...included.map((o) =>
          [
            recordLabel(o) + '　' + (protocol ? group.metric : o.value + o.unit),
            ...Array.from(new Set([...Object.keys(o.conditions ?? {}), ...differences])).map(
              (k) => k + ' ' + (o.conditions?.[k] ?? '未注明'),
            ),
            ...(!method
              ? [
                  o.variant || o.scope || group.variant || group.scope,
                  o.dataset || group.dataset,
                  o.tablePosition,
                ].filter(Boolean)
              : []),
            '原文：' + (o.excerpt || o.anchorLine),
            ...(o.wrappedLines ? ['跨行读数，需核对原页'] : []),
          ].join(' · '),
        ),
        ...(inferred ? ['摘要未注明型号，依据表格及正文推定。'] : []),
        ...(review ? [(subset ? '整组' : '') + '个人复核意见 · ' + review] : []),
      ].join('\n')
    : '';
  const values = group?.normalized ?? [];
  // Match the detector's grouping; a reader's selection is not a vote on correctness.
  const numericDiff =
    !!group?.differs &&
    !method &&
    !limitation &&
    !unaligned &&
    review !== '实验条件不同' &&
    review !== '需核对解析';
  const pair =
    numericDiff &&
    !multiple &&
    !group.conversion &&
    values.length === group.records.length &&
    new Set(values).size === 2;
  const fetchIndex = Math.max(
    0,
    values.findIndex((v) => v !== values[0]),
  );
  const unit = group?.comparisonUnit;
  const difference = group?.differs
    ? '相差 ' +
      Number((Math.max(...values) - Math.min(...values)).toPrecision(8)) +
      (unit === '%' ? ' 个百分点' : unit ? ' ' + unit : group.metric === 'BLEU' ? ' BLEU' : '')
    : '';
  const summary = unreadable
    ? recognized
      ? '扫描件需人工复核'
      : '没有可检测的文本页'
    : !group
      ? differentSubjects
        ? '实验对象未对齐'
        : '自动检测未找到可配对的数值'
      : review === '实验条件不同'
        ? '实验条件不同'
        : review === '需核对解析'
          ? '需核对解析'
          : method
            ? '训练方法描述待核'
            : unresolvedColumn
              ? '指标列归属待确认'
              : unaligned
                ? '实验对象未对齐'
                : limitation ||
                  (group.differs
                    ? difference
                    : group.attribution && group.records.some((o) => o.kind === 'table')
                      ? (group.records.some((o) => o.kind === 'abstract') ? '摘要' : '正文') +
                        '和表格出现相同数值'
                      : '所列位置的数值相同');
  const focusedLabel = focus?.subjects.length === 1 ? objectLabel(focus.subjects[0]!) : '';
  const firstRecord = group?.records[0];
  const sameReading =
    unique === index &&
    group?.status === 'equal' &&
    !multiple &&
    !method &&
    !unreadable &&
    !limitation &&
    firstRecord &&
    !review &&
    !group.attribution &&
    !unaligned &&
    !group.conversion &&
    group.records.every((r) => r.unit === firstRecord.unit && r.value === firstRecord.value);
  const sourcePages = Array.from(new Set(group?.records.map((r) => r.page))).sort((a, b) => a - b);
  const slots = Math.min(42, check.total);
  const scope = check.demo
    ? backed
      ? '已定位 ' + group?.records.length + ' 处 · 全文待查'
      : '示例摘录 · 非原件'
    : unreadable && (recognized || pendingPages)
      ? 'OCR 候选 ' + recognized + ' / ' + check.total + ' 页'
      : '已检查 ' + check.scanned + ' / ' + check.total + ' 页' + (partial ? ' · 部分文本' : '');
  return (
    <section
      className="consistency"
      aria-label="论文内部矛盾检测"
      tabIndex={-1}
      aria-describedby={summaryId}
      onKeyDown={(event) => {
        if (
          !scopeOpen ||
          event.key !== 'Escape' ||
          !(
            event.target instanceof Element && event.target.closest('.cons-scope, .cons-scope-text')
          )
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        setScopeOpen(false);
        scopeButton.current?.focus();
      }}
      data-diff={!!group?.differs && review !== '实验条件不同' && review !== '需核对解析'}
      data-comparison={group?.status}
      data-explicit={check.explicit}
      data-method={method}
      data-conditional={!!differences.length}
      data-protocol={protocol}
      data-demo={check.demo}
      data-review-state={
        unreadable
          ? 'unreadable'
          : !group
            ? differentSubjects
              ? 'unaligned'
              : 'unmatched'
            : review === '实验条件不同' || group.status === 'conditions'
              ? 'conditions'
              : review === '需核对解析' || group.status === 'uncertain'
                ? 'uncertain'
                : group.differs
                  ? 'difference'
                  : 'aligned'
      }
    >
      <div className="cons-head">
        {onDismissExample && !paper && (
          <button
            type="button"
            className="cons-return"
            onClick={onDismissExample}
            aria-label="返回示例首页"
          >
            <ChevronLeft size={17} aria-hidden /> 返回示例
          </button>
        )}
        {unavailable ? (
          <div className="cons-archive">
            <span role="status">{archived ? '原件在回收站' : '未找到匹配原件'}</span>
            {archived && (
              <button
                type="button"
                aria-label={'恢复原件：' + sourceTitle}
                title="恢复到文献库，不自动勾选"
                aria-disabled={restoring || upload.importing}
                onClick={() => void recover()}
              >
                {restoring ? '恢复中…' : '恢复原件'}
              </button>
            )}
          </div>
        ) : (
          <span>
            <Scale size={17} />
            论文内部矛盾检测
          </span>
        )}
        {check.explicit && !check.demo && backed && comparable.length >= 4 && (
          <ReviewIndex
            groups={comparable}
            current={index}
            reviewed={reviewed}
            reviewable={reviewable}
            title={groupTitle}
            jump={openPending}
          />
        )}
        <button
          type="button"
          ref={scopeButton}
          aria-controls={scopeOpen ? scopeId : undefined}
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
      {restoreError && archived && (
        <p className="cons-restore-error" role="alert">
          未能恢复原件，请重试。历史记录未改动。
        </p>
      )}
      {scopeOpen && (
        <div className="cons-scope-text" id={scopeId}>
          <strong>
            检测范围
            {comparable.length
              ? ' · ' + comparable.length + ' 组对照，' + conflicts.length + ' 组分歧'
              : ''}
          </strong>
          {sourceStatus && <p>{sourceStatus}</p>}
          <p>
            {check.demo
              ? '仅用手工摘录的第 1、8 页片段演示。匹配原件后可单独检查整篇论文。'
              : '仅在本地比对这一版本的可提取文本。已跳过 ' +
                check.skipped +
                ' 个空白或 OCR 页面。'}
            {!check.demo && ' 识别到 ' + (check.measurements ?? 0) + ' 处指标记录。'}
            {!!check.unmatchedTables &&
              '其中 ' + check.unmatchedTables + ' 页有候选表格，但未能确认指标列和数据行。'}
            {!!check.skippedPages?.length &&
              ' 跳过页码 ' +
                check.skippedPages.slice(0, 10).join('、') +
                (check.skippedPages.length > 10 ? ' 等。' : '。')}
            {partial && '材料过长，本次仅检查部分文本。'}
          </p>
          <p>
            支持带方向的
            BLEU、准确率、精确率、召回率、F1、AUC、RMSE、样本量、参数量、训练耗时、吞吐量和延迟。表格需有明确的指标列与实验对象。分组依赖相邻文字，可能遗漏记录或混入不同实验。可辅助定位同一验证集的
            EM 表格记录。对带误差的准确率、FPS 和 WER
            仅列匹配线索；参数更新、数据增强、样本交集的明确相反表述需人工确认。
          </p>
          <button
            type="button"
            className="cons-report"
            onClick={() => exportChecks(check, reviewed, sourceStatus)}
          >
            导出全部复核记录 · TXT
          </button>
          {inferred && (
            <p>
              摘要未注明型号。同组正文只识别到一个型号，且同型号表格数值与摘要一致，因此暂归入同组。
            </p>
          )}
        </div>
      )}
      <div className="cons-body">
        {!check.demo && (recognized > 0 || pendingPages > 0) && (
          <div className="sw-scan-progress" aria-label="页面处理状态">
            <span>
              原生比对 <b>{check.scanned}</b> 页
            </span>
            <span>
              OCR 候选 <b>{recognized}</b> 页
            </span>
            {pendingPages > 0 && (
              <span>
                识别中 <b>{pendingPages}</b> 页
              </span>
            )}
            {check.total > check.scanned + recognized + pendingPages && (
              <span>
                其余待查 <b>{check.total - check.scanned - recognized - pendingPages}</b> 页
              </span>
            )}
          </div>
        )}
        {!check.demo && paper && remainingOcr.length > 0 && (
          <details className="sw-linked-work">
            <summary>查看 {remainingOcr.length} 页未识别原因与原件</summary>
            {remainingOcr.map((p) => (
              <button
                key={p.num}
                type="button"
                onClick={() => {
                  setStudioExpanded(false);
                  openCitationInReader({ paperId: paper.id, page: p.num, snippet: '' });
                }}
              >
                第 {p.num} 页 ·{' '}
                {p.ocrStatus === 'blank'
                  ? '正文区空白'
                  : p.ocrStatus === 'empty'
                    ? '未识别到文字'
                    : p.ocrStatus === 'low-quality'
                      ? '识别质量较低'
                      : '识别失败，可在文献中重试'}{' '}
                <b>核对原件 ↗</b>
              </button>
            ))}
          </details>
        )}
        {!check.demo && pendingPages > 0 && (
          <p role="status" className="cons-coverage">
            后台识别中 · 还有 {pendingPages} 页等待结果。可先核对原件，OCR 不参与自动求差。
          </p>
        )}
        {!check.demo && check.skipped > 0 && !unreadable && (
          <p className="cons-coverage">
            未自动比对 {check.skipped} 页
            {recognized > 0 && ' · 其中 ' + recognized + ' 页可核对 OCR 候选'}
          </p>
        )}
        {focus && group && (
          <div className="cons-question" data-current={unique === index} aria-live="polite">
            {unique === index ? (
              <>
                <span>提问对象</span>
                <b>{subject}</b>
                {pair && group.records.length === 2 && !review && (
                  <strong>{group.records.map((r) => r.value + r.unit).join(' / ')}</strong>
                )}
                {sameReading && (
                  <strong>
                    原文 {firstRecord.value}
                    {firstRecord.unit}
                  </strong>
                )}
              </>
            ) : unique !== undefined ? (
              <>
                <b>当前 · {subject}</b>
                <button
                  type="button"
                  onClick={() => {
                    navigate(unique);
                    groupPicker.current?.focus({ preventScroll: true });
                  }}
                >
                  回到 {focusedLabel}
                </button>
              </>
            ) : (
              <>
                <span>
                  {!focusedLabel
                    ? '涉及多个对象，请逐组核对'
                    : !focus.matches.length
                      ? '未匹配到 ' + focusedLabel + ' 的对照组'
                      : focusedLabel + ' 有多组记录，请逐组核对'}
                </span>
                <b>当前 · {subject}</b>
              </>
            )}
          </div>
        )}
        <div className="cons-result">
          <h3 id={summaryId} aria-live="polite">
            {sameReading
              ? group.records.length + ' 处读数相同'
              : canFilter && summary === difference
                ? filtered && subset
                  ? '所选原文摘录'
                  : '整组' + summary
                : summary}
          </h3>
          {pair && !review && (
            <span className="cons-caution">
              {values.length === 3 ? '两处相同也不能定论' : '差值不代表对错'}
            </span>
          )}
          {group && fullCheck && onScan && (
            <button
              type="button"
              className="cons-full-check"
              aria-label={'检查全部 ' + fullCheck.total + ' 页 · 用原件重新检测'}
              disabled={upload.importing}
              onClick={() => onScan(fullCheck)}
            >
              <ScanSearch size={15} />
              检查全部 {fullCheck.total} 页
              <ArrowRight size={14} />
            </button>
          )}
          {comparable.length > 1 && (
            <div className="cons-nav">
              {sibling &&
                ((sibling.scope && sibling.scope !== group?.scope) ||
                  (sibling.dataset && sibling.dataset !== group?.dataset) ||
                  sibling.metric !== group?.metric) && (
                  <button type="button" className="cons-switch" onClick={() => navigate(1 - index)}>
                    {sibling.scope !== group?.scope
                      ? objectLabel(sibling.scope)
                      : sibling.dataset !== group?.dataset
                        ? sibling.dataset
                        : ''}{' '}
                    {sibling.metric !== group?.metric
                      ? sibling.metric
                      : sibling.differs
                        ? '有分歧'
                        : sibling.status === 'conditions'
                          ? '条件不同'
                          : sibling.status === 'uncertain'
                            ? '待确认'
                            : sibling.records[0]?.value + sibling.records[0]!.unit}
                    <ChevronRight size={13} aria-hidden />
                  </button>
                )}
              <button
                type="button"
                aria-label="上一组指标"
                disabled={!index}
                onClick={() => stepGroup(-1)}
              >
                <ChevronLeft size={16} />
              </button>
              <label className="cons-jump">
                <span aria-live="polite">
                  {index + 1} / {comparable.length}
                </span>
                <ChevronDown size={12} aria-hidden />
                <select
                  ref={groupPicker}
                  aria-label="跳至指定对照组"
                  value={index}
                  onChange={(e) => navigate(Number(e.target.value))}
                >
                  {comparable.map((g, j) => (
                    <option value={j} key={j}>
                      {j + 1} · {unique === j && '提问对象 · '}
                      {reviewable.length > 0 &&
                        (acceptsOpinion(g) ? reviewed[j] || '待复核' : '仅对照') + ' · '}
                      {[g.dataset, objectLabel(g.scope), g.metric].filter(Boolean).join(' · ')} · 第{' '}
                      {Array.from(new Set(g.records.map((o) => o.page))).join('、')} 页
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                aria-label="下一组指标"
                disabled={index + 1 >= comparable.length}
                onClick={() => stepGroup(1)}
              >
                <ChevronRight size={16} />
              </button>
            </div>
          )}
        </div>
        {group ? (
          <>
            <div className="cons-meta">
              <p className="cons-caption">
                {!check.demo && backed && (
                  <button
                    type="button"
                    className="cons-hint"
                    ref={jump}
                    aria-label="跳到复核工具"
                    onClick={() => {
                      tools.current?.focus({ preventScroll: true });
                      tools.current?.scrollIntoView({ block: 'nearest' });
                    }}
                  >
                    复核工具 <ChevronDown size={14} aria-hidden />
                  </button>
                )}
                {!focus && subject}{' '}
                {!check.demo && check.title.length > 32 ? (
                  <button
                    type="button"
                    className="cons-document"
                    aria-expanded={titleOpen}
                    aria-label={'文献标题：' + sourceTitle}
                    onClick={() => setTitleOpen(!titleOpen)}
                  >
                    <bdi>{sourceTitle}</bdi>
                    <ChevronDown size={14} aria-hidden />
                  </button>
                ) : (
                  <span>{sourceTitle}</span>
                )}
              </p>
              {!check.demo && sourcePages.length > 1 && slots >= 4 && (
                <div
                  className="cons-map"
                  role="img"
                  aria-label={'本组原文位于第 ' + sourcePages.join('、') + ' 页'}
                >
                  <span aria-hidden="true">
                    {Array.from({ length: slots }, (_, n) => {
                      const hits = sourcePages.filter(
                        (page) => Math.round(((page - 1) * (slots - 1)) / (check.total - 1)) === n,
                      );
                      return (
                        <i
                          key={n}
                          data-hit={hits.length > 0}
                          data-active={
                            picked !== null && hits.includes(group.records[picked]?.page ?? -1)
                          }
                        />
                      );
                    })}
                  </span>
                  <small>
                    第{' '}
                    {sourcePages.length > 4
                      ? sourcePages[0] + '–' + sourcePages.at(-1)
                      : sourcePages.join('、')}{' '}
                    页
                  </small>
                </div>
              )}
            </div>
            {group.attribution && !(group.reason && check.explicit) && (
              <p className="cons-basis">{group.attribution}</p>
            )}
            {!method &&
              !check.demo &&
              (differences.length > 1 || (differences.length > 0 && group.records.length > 2)) && (
                <div className="sw-align" aria-label="逐项对齐实验条件">
                  {differences.map((k) => (
                    <div key={k}>
                      <b>{k}</b>
                      {group.records.map((item, i) => (
                        <span key={i}>
                          <small>
                            {item.location} · 第 {item.page} 页
                          </small>
                          {item.conditions?.[k] ?? '未注明'}
                        </span>
                      ))}
                    </div>
                  ))}
                </div>
              )}
            {(group.reason || group.conversion) && (
              <p className="cons-basis cons-verdict">
                {group.reason
                  ? group.reason + (method ? '。' : '，不直接计算差值。')
                  : '统一单位后比较 · ' + group.conversion}
              </p>
            )}
            {(multiple || unaligned) && (
              <div className="cons-selection" data-filterable={!!canFilter}>
                <span role="status">
                  {canFilter
                    ? `已选 ${included.length} / ${group.records.length} 处`
                    : `共 ${group.records.length} 处 · 已选 ${included.length} 处`}
                  {unresolvedColumn
                    ? ' · 确认表头分组后再勾选'
                    : unaligned
                      ? ' · 核实对象后再勾选'
                      : !canFilter
                        ? ' · 勾选要引用的原文'
                        : filtered && subset
                          ? ' · 未单独比较'
                          : ''}
                </span>
                {canFilter && (
                  <button type="button" disabled={!ready} onClick={toggleFilter}>
                    {filtered ? '查看全部' : '只看已选'}
                  </button>
                )}
              </div>
            )}
            <div
              className="cons-grid"
              ref={list}
              data-many={multiple}
              data-pair={pair}
              data-count={Math.min(3, group.records.length)}
            >
              {rows.map(({ o, i }) => (
                <div
                  className="cons-entry"
                  data-record={i}
                  key={i}
                  data-chosen={choice.includes(i)}
                >
                  {pair && i > 0 && (
                    <span className="cons-relation" aria-hidden="true">
                      {values[i - 1] === values[i] ? '=' : '≠'}
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={(!original && upload.importing) || (!paper && !check.demo)}
                    aria-disabled={original && upload.importing ? true : undefined}
                    aria-label={
                      (check.demo && !paper ? '载入原件并定位' : '定位') +
                      recordLabel(o) +
                      (pair && i > 0
                        ? values[i - 1] === values[i]
                          ? ' · 与上一处读数相同'
                          : ' · 与上一处读数不同'
                        : '') +
                      ' · 点击打开原文 · ' +
                      o.value +
                      o.unit
                    }
                    onClick={() => open(o, i)}
                    data-selected={picked === i}
                    aria-current={picked === i ? 'location' : undefined}
                    data-precision={!protocol && !method && o.value.length > 5}
                    data-fetch-target={i === fetchIndex ? true : undefined}
                    data-secondary={pair && values[i] !== values[0]}
                    title={o.anchorLine}
                  >
                    <span>
                      {recordLabel(o)}
                      {inferred && o.kind === 'abstract' && !o.variant && (
                        <small className="cons-inferred">型号推定</small>
                      )}
                      {!unavailable && (
                        <>
                          <small aria-hidden="true" className="cons-source-action">
                            {picked === i ? '当前原文' : '打开原文'}
                          </small>
                          <ArrowUpRight size={15} />
                        </>
                      )}
                    </span>
                    <strong>
                      {protocol ? o.conditions?.陈述 : o.value}
                      <small
                        data-compact-unit={!protocol && !method && !!o.unit && o.unit.length <= 4}
                      >
                        {protocol
                          ? null
                          : method
                            ? /冻结|froze|freeze/i.test(o.value)
                              ? '冻结'
                              : '更新'
                            : o.unit || o.metric}
                      </small>
                    </strong>
                    <span className="cons-excerpt">{quote(o, numericDiff)}</span>
                    {!protocol &&
                      differences.map((k) => (
                        <span className="cons-split" key={k}>
                          {k} · {o.conditions?.[k] ?? '未注明'}
                        </span>
                      ))}
                    {o.wrappedLines && <span className="cons-split">跨行读数 · 核对两行原文</span>}
                  </button>
                  {backed && !check.demo && (
                    <label className="cons-pick">
                      <input
                        type="checkbox"
                        checked={choice.includes(i)}
                        aria-label={'引用第 ' + (i + 1) + ' 处 · ' + recordLabel(o) + ' ' + o.value}
                        onChange={() => selectRecord(i)}
                      />
                      <span className="cons-checkmark" aria-hidden="true">
                        <Check size={12} strokeWidth={3} />
                      </span>
                      {multiple
                        ? choice.includes(i)
                          ? '已选'
                          : '选入'
                        : choice.includes(i)
                          ? '已选入引用'
                          : '选入引用'}
                    </label>
                  )}
                </div>
              ))}
            </div>
            {!check.demo &&
              check.explicit &&
              (!multiple || (canFilter && included.length >= 2)) && (
                <ComparisonDetail
                  key={multiple ? index + ':' + choice.join(',') : index}
                  group={group}
                  selected={multiple ? included : undefined}
                />
              )}
            {review && !queue && (
              <p className="cons-explain" role="status">
                个人复核意见 · {review}。
                {check.digest && !localError
                  ? '已保存在本机，重新检测同一份原件时可见。'
                  : '仅在本轮保留，复制或引用可带出。'}
              </p>
            )}
            {unavailable ? (
              <p className="cons-explain">
                {archived
                  ? '以上为历史读数。恢复后可定位原句，不会自动加入问答范围。'
                  : '以上为历史读数。请重新导入同一份 PDF 并检测。'}
              </p>
            ) : group.attribution ? null : check.demo && !paper ? (
              <div className="cons-source">
                <span
                  role="status"
                  data-phase={original?.phase}
                  title={original ? (upload.busyMsg ?? undefined) : undefined}
                >
                  {original ? (
                    original.phase === 'failed' ? (
                      <>
                        未载入{original.status ? ' · ' + original.status : ''}
                        <span>，仍为示例摘录。</span>
                      </>
                    ) : original.phase === 'cancelled' ? (
                      '已取消载入'
                    ) : original.phase === 'save' ? (
                      '原件入库中…'
                    ) : original.phase === 'parse' ? (
                      '正在解析原件…'
                    ) : (
                      '正在下载原件…'
                    )
                  ) : upload.importing ? (
                    '正在导入文献…'
                  ) : (
                    <>
                      点读数载入原件<span>，核对原句与实验条件。</span>
                    </>
                  )}
                </span>
                {check.explicit && group.differs && <CaseComparison group={group} fromReport />}
              </div>
            ) : (
              <p className="cons-explain">
                {review === '实验条件不同'
                  ? '已按个人复核意见标注，保留各处原值。'
                  : method
                    ? '点击任一陈述可回到原文，请核对实验对象、阶段和适用范围。'
                    : limitation
                      ? '点击数值回看原句，确认两处实验设置后再引用。'
                      : numericDiff && backed && !review
                        ? '点读数核对原句和实验条件。仍难判断，可在「待复核」中选「保留分歧」。'
                        : group.differs
                          ? '引用前请核对数据集、统计口径和实验条件。'
                          : '仅比较以上数值，实验条件和结论仍需人工复核。'}
              </p>
            )}
          </>
        ) : (
          <>
            <p className="cons-caption">{sourceTitle}</p>
            <p className="cons-explain">
              {unreadable
                ? recognized
                  ? '原生文本 0 页 · OCR 候选 ' +
                    recognized +
                    ' 页。请对照原始图像确认数字、单位和表头。'
                  : '本次未能检查数值。请导入可选中文字的 PDF，或打开原件手动核对。'
                : (check.measurements
                    ? '识别到 ' +
                      check.measurements +
                      ' 处指标，未能在不同位置匹配同一指标和实验对象。'
                    : '未识别到可配对的数值或明确相反的方法陈述。') +
                  (check.unmatchedTables ? '有候选表格未能对齐，请核对表头和数据行。' : '') +
                  '无法判断是否一致，请打开原文核对。'}
            </p>
            {paper && unmatched.length > 0 && (
              <div className="cons-unmatched" aria-label="未配对的原始记录">
                {unmatched.slice(0, 4).map((o, i) => (
                  <div className="unmatched-row" key={i}>
                    <button type="button" title={o.anchorLine} onClick={() => open(o, i)}>
                      <span>第 {o.page} 页</span>
                      <span>
                        {[o.dataset, objectLabel(o.scope || o.variant), o.metric]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                      <strong>
                        {o.value}
                        {o.unit}
                      </strong>
                      <ArrowUpRight size={14} />
                    </button>
                    {check.explicit && !manual && paper.pages && saved?.length !== 2 && (
                      <button
                        className="manual-start"
                        type="button"
                        disabled={alreadyPicked(o)}
                        onClick={() => startManual(o)}
                      >
                        <TextSearch size={15} />
                        {alreadyPicked(o) ? '已选' : saved?.length ? '选为第二处' : '选入对照'}
                      </button>
                    )}
                  </div>
                ))}
                {unmatched.length > 4 && <small>仅列出前 4 处，其他记录请打开原件查看。</small>}
              </div>
            )}
          </>
        )}
        {check.explicit && !check.demo && paper?.pages && !!recognized && (
          <ScanCandidates
            pages={paper.pages}
            paperId={paper.id}
            open={(t) => {
              setStudioExpanded(false);
              openCitationInReader(t);
            }}
          />
        )}
        {queue && (
          <div className="cons-queue" role="group" aria-label="个人复核进度">
            <div role="status">
              <strong>
                个人标记 {marked} / {reviewable.length}
              </strong>
              {review && <span>{check.digest && !localError ? '本组已存本机' : '仅本轮保留'}</span>}
            </div>
            {nextReview !== undefined ? (
              <button
                type="button"
                className="cons-next-review"
                onClick={() => openPending(nextReview)}
              >
                继续复核 · 第 {nextReview + 1} 组 <ArrowRight size={15} aria-hidden />
              </button>
            ) : (
              <span>{pending.length ? '仅本组待复核' : '仅代表个人意见'}</span>
            )}
          </div>
        )}
        {localError && !review && (
          <p role="status" className="cons-explain">
            未能清除本机记录，重新打开时可能仍有旧标记。
          </p>
        )}
        <div
          className="cons-foot"
          ref={tools}
          tabIndex={-1}
          role="group"
          aria-label="复核工具"
          onKeyDown={(event) => {
            if (
              event.target !== event.currentTarget ||
              event.key !== 'Escape' ||
              !jump.current?.offsetHeight
            )
              return;
            event.preventDefault();
            event.stopPropagation();
            jump.current.focus();
          }}
        >
          {!group && paper && (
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

          {paper?.pages && !check.demo && check.explicit && (!!check.scanned || !!recognized) && (
            <button
              type="button"
              className="manual-toggle"
              aria-expanded={manual}
              onClick={() => {
                setInitial(undefined);
                setManual(!manual);
              }}
            >
              <TextSearch size={15} />
              {manual
                ? '收起手动对照'
                : saved?.length
                  ? '继续手动对照 · ' + saved.length + '/2'
                  : '手动对照原文'}
            </button>
          )}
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
                {subset
                  ? '已选 ' + choice.length + ' / ' + group.records.length
                  : group.records.length + ' 处记录'}
                {conflicts.length > 1 && ' · ' + conflicts.length + ' 组分歧'}
              </span>
            )
          )}
          {group && acceptsOpinion(group) && backed && (
            <label className="cons-review">
              <select
                aria-label="个人复核意见"
                title="复核意见可随对照复制或引用，选择待复核可清除意见"
                value={review}
                onChange={(e) => {
                  const field = e.currentTarget;
                  const value = field.value;
                  requestAnimationFrame(() => {
                    if (document.activeElement === field)
                      tools.current?.scrollIntoView({ block: 'nearest' });
                  });
                  setReviewed({ ...reviewed, [index]: value });
                  if (check.digest)
                    try {
                      const key = reviewKey(check, group);
                      if (value) localStorage.setItem(key, value);
                      else localStorage.removeItem(key);
                      setSaveErrors((errors) => ({ ...errors, [index]: false }));
                    } catch {
                      setSaveErrors((errors) => ({ ...errors, [index]: true }));
                    }
                  setCopied(undefined);
                }}
              >
                <option value="">待复核</option>
                {opinions.map((o) => (
                  <option key={o}>{o}</option>
                ))}
              </select>
            </label>
          )}
          {group && (
            <button
              type="button"
              className="cons-copy"
              disabled={!ready}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(
                    (check.demo ? '示例摘录 · ' : '') + sourceTitle + '\n' + note,
                  );
                  setCopied({ status: sourceStatus, message: '已复制' });
                } catch {
                  setCopied({ status: sourceStatus, message: '复制失败' });
                }
              }}
            >
              {copied?.status === sourceStatus ? copied.message : '复制对照'}
            </button>
          )}
          {group && check.demo && !paper && (
            <button
              type="button"
              className="cons-fetch"
              data-cancel={!!original?.cancel}
              aria-disabled={upload.importing && !original?.cancel}
              onClick={() => {
                if (original?.cancel) return original.cancel();
                const i = retry && picked !== null ? picked : fetchIndex;
                const record = group.records[i];
                if (record) open(record, i);
              }}
            >
              {original?.cancel ? (
                <>
                  取消载入原件 <X size={14} />
                </>
              ) : upload.importing ? (
                '载入中…'
              ) : retry ? (
                <>
                  重新载入原件 <RotateCw size={14} />
                </>
              ) : (
                <>
                  载入原件核对 <ArrowRight size={14} />
                </>
              )}
            </button>
          )}
          {group && paper && backed && selectedPaperIds.includes(paper.id) && (
            <button
              type="button"
              className="cons-write"
              disabled={!ready}
              onClick={() =>
                onNote({
                  paperId: paper.id,
                  text: note,
                  digest: paper.sha256,
                  reviewKey: chosenKey,
                })
              }
            >
              <FilePenLine size={14} />
              {subset
                ? ready
                  ? '引用所选 ' + included.length + ' 处'
                  : '请选择证据'
                : '引用到草稿'}
            </button>
          )}
        </div>
        {manual && paper?.pages && !check.demo && (
          <ManualComparison
            key={paper.id}
            digest={paper.sha256}
            initial={initial}
            suggestions={group ? [] : unmatched.slice(0, 4).flatMap((o) => manualRow(o) ?? [])}
            pages={paper.pages}
            paperId={paper.id}
            open={(target) => {
              setStudioExpanded(false);
              openCitationInReader(target);
            }}
            onQuote={
              selectedPaperIds.includes(paper.id)
                ? (text, reviewKey) =>
                    onNote({ text, reviewKey, paperId: paper.id, digest: paper.sha256 })
                : undefined
            }
          />
        )}
      </div>
    </section>
  );
}

export function QuickReadout({
  result,
  open,
  source,
  position,
}: {
  result: DirectReadout;
  open: (target: CitationTarget) => void;
  source?: string;
  position?: string;
}) {
  const caution = !!result.missing.length;
  const context = result.context;
  const overlap = !!context || result.items.some((item) => result.missing.includes(item.value));
  const label = overlap
    ? result.missing.length === 1
      ? '出现相同数值，归属仍待核'
      : '说法待核 · ' + result.missing.join('、')
    : '当前证据未支持 ' + result.missing.join('、');
  return (
    <div className="quick-readout" data-caution={caution}>
      <strong>
        {caution ? <ShieldQuestion size={16} /> : <TextSearch size={16} />}
        {caution ? label : '从原文提取'}
        {source && context && (
          <small className="number-origin" title={source}>
            {source}
          </small>
        )}
        {source && !context && (
          <small>
            {source} · {position}
          </small>
        )}
      </strong>
      {context && (
        <button
          className="number-context"
          type="button"
          onClick={() => open(context.target)}
          title={source}
          aria-label={[
            '核对数值 ' + context.target.snippet + ' 的上下文',
            'E' + context.sourceIndex,
            source,
            position,
            context.before + context.target.snippet + context.after,
          ]
            .filter(Boolean)
            .join(' · ')}
        >
          <small>
            E{context.sourceIndex} · {position}
          </small>
          <span>
            {context.before}
            <mark>{context.target.snippet}</mark>
            {context.after}
          </span>
          <ArrowUpRight size={15} aria-hidden />
        </button>
      )}
      {result.items.length > 0 && (
        <div>
          {result.items.map((item) => (
            <button
              type="button"
              key={item.name}
              onClick={() => open(item.target)}
              data-same-value={caution && result.missing.includes(item.value)}
            >
              <span>{item.name}</span>
              <b>{item.value}</b>
              <small>E{item.sourceIndex}</small>
              <ArrowUpRight size={14} />
            </button>
          ))}
        </div>
      )}
      {caution && !result.items.length && !context && (
        <p>
          <BookOpenText size={14} /> 可查看下方候选原文，或补充资料后再核对。
        </p>
      )}
    </div>
  );
}
