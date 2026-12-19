import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  ArrowUpRight,
  ArrowRight,
  BookOpen,
  FileUp,
  X,
  ScanSearch,
  BookOpenText,
  ChartColumn,
  ChevronLeft,
  ChevronRight,
  FileSearch,
  FileSpreadsheet,
  FileText,
  GitCompare,
  Library,
  Network,
  RefreshCw,
  ScanLine,
  ShieldCheck,
  Sigma,
  TextSearch,
  type LucideIcon,
} from 'lucide-react';
import type { CsvAttachment, PaperImports } from '../lib/use-paper-imports';
import { DEMO_PAPER_V7, parseCsvDataset } from '@scholarweave/research-engine';
import { useLibrary, useStudioUi, type WorkspacePaper } from '../lib/workspace-store';
import { checkPaper, type PaperCheck } from '../lib/inspect-paper';
import { InspectionLaunch } from './ConsistencyPanel';
import { PaperCover } from './PaperCover';
import { EvidenceSky } from './EvidenceSky';
import { CaseComparison } from './CaseComparison';
import './research-cover.css';

// Match numbers and units in the offline teaching example for the local reader.
// The exact same string is sent to the reader for highlighting.
function trainingExamples(paper?: WorkspacePaper) {
  const pages = paper?.pages;
  if (!paper || !pages) return [];
  const metrics = [
    {
      label: 'WMT 2014 · 英译法',
      short: '英译法',
      headline: ['同一篇论文，', '该引用哪个数？'],
      quote: ['English-to-French · ', ''],
      re: /(and )(\d+(?:\.\d+)?) (BLEU)( on WMT 2014 English-to-French)\b/,
    },
    {
      label: 'WMT 2014 · 英译德',
      short: '英译德',
      headline: ['换成英译德，', '得分是多少？'],
      quote: ['… achieves ', ' on WMT 2014…'],
      re: /(Our big Transformer model achieves )(\d+(?:\.\d+)?) (BLEU)( on WMT 2014 English-to-German)\b/,
    },
    {
      label: '训练时长 · 8 张 P100',
      short: '训练时长',
      headline: ['训练这个模型，', '用了多久？'],
      quote: ['… after training for ', ' on 8 P100 GPUs…'],
      re: /(after training for )(\d+(?:\.\d+)?) (days)( on 8 P100 GPUs)\b/,
    },
  ];
  return metrics.flatMap(({ label, short, re, headline, quote }) => {
    for (const page of pages) {
      for (const line of page.lines) {
        const match = line.str.match(re);
        if (!match) continue;
        const [snippet, , score, unit] = match;
        return [
          {
            label,
            short,
            headline,
            quote,
            title: paper.title.replace(/^示例节选 · /, ''),
            target: { paperId: paper.id, page: page.num, snippet },
            score,
            unit,
          },
        ];
      }
    }
    return [];
  });
}

export function Welcome({
  attachment,
  chooseSources,
  upload,
  runScan,
  attach,
}: {
  attachment: CsvAttachment | null;
  chooseSources: () => void;
  upload: PaperImports;
  runScan: (check: PaperCheck) => void;
  attach: () => void;
}) {
  const csv = attachment?.name;
  // Avoid a second large-file parse on the home screen. Full datasets stay in the chart tool.
  const sample = useMemo(
    () =>
      attachment && attachment.content.length <= 512 * 1024
        ? parseCsvDataset(attachment.content)
        : null,
    [attachment],
  );
  const columns = sample?.headers.slice(0, 4) ?? [];
  const { papers, selectedPaperIds, activePaper, setActivePaperId } = useLibrary();
  const { studioTab, openCitationInReader, setStudioTab, setActiveCitationTarget } = useStudioUi();
  const [index, setIndex] = useState(0);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const anchors = useRef<HTMLDivElement>(null);
  const selected = papers.filter((p) => selectedPaperIds.includes(p.id));
  const source = selected.find((p) => p.source === 'demo' && p.id === DEMO_PAPER_V7.id);
  const examples = trainingExamples(source);
  const demo = source && checkPaper(source);
  const discrepancy = demo?.groups.find((g) => g.differs);
  const scores = new Map<string, string[]>();
  for (const record of discrepancy?.records ?? []) {
    const location = record.kind === 'body' ? '正文 ' + record.location : record.location;
    scores.set(record.value, [...(scores.get(record.value) ?? []), location]);
  }
  const current = index % Math.max(1, examples.length);
  const example = !csv && examples[current];
  // The cover reads from the published abstract. The offline teaching
  // example is a separate paraphrase and retains its own reader anchor.
  function viewOriginal() {
    if (!example || !example.score || upload.importing) return;
    const needle = example.short === '英译法' ? example.score : example.score + ' ' + example.unit;
    void upload.handleQuickArxiv(
      '1706.03762v7',
      'Attention Is All You Need (1706.03762v7)',
      (original) => {
        const line = original.pages
          ?.find((p) => p.num === 1)
          ?.lines.find((l) => l.str.includes(needle));
        return line
          ? { paperId: original.id, page: 1, snippet: needle, anchorLine: line.str }
          : undefined;
      },
    );
  }
  const showSources = !studioTab && example && example.short === '英译法' && discrepancy;
  const paper = selected.find((p) => p.id === activePaper.id) ?? selected[0];
  function selectExample(next: number) {
    const position = (next + examples.length) % examples.length;
    const item = examples[position];
    if (!item || current === position) return;
    setIndex(position);
    // Only follow the cover while reading this same sample in the split pane.
    if (studioTab === 'reader' && activePaper.id === item.target.paperId)
      openCitationInReader(item.target);
  }

  function navigateExample(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const positions: Record<string, number> = {
      ArrowLeft: current - 1,
      ArrowRight: current + 1,
      Home: 0,
      End: examples.length - 1,
    };
    const next = positions[event.key];
    if (next === undefined) return;
    event.preventDefault();
    selectExample(next);
    const group = anchors.current;
    if (group?.contains(event.currentTarget)) {
      const position = (next + examples.length) % examples.length;
      // In split view only the active metric is visible after React commits.
      requestAnimationFrame(() =>
        group.querySelectorAll('button')[position]?.focus({ preventScroll: true }),
      );
    }
  }

  function openDocument() {
    if (csv) return setStudioTab('viz');
    if (!paper) return chooseSources();
    setActivePaperId(paper.id);
    setActiveCitationTarget(null);
    setStudioTab('reader');
  }

  return (
    <>
      <header className="research-cover" data-example={!!example} data-compact={!!studioTab}>
        {!studioTab && !example && !paper?.hasBinary && !csv && <EvidenceSky />}
        {example ? (
          <figure
            className="cover-proof"
            data-index={current}
            onTouchStart={(event) => {
              const start = event.touches[0];
              touch.current =
                event.touches.length === 1 && start && !(event.target as Element).closest('button')
                  ? { x: start.clientX, y: start.clientY }
                  : null;
            }}
            onTouchCancel={() => {
              touch.current = null;
            }}
            onTouchEnd={(event) => {
              const start = touch.current;
              touch.current = null;
              const end = event.changedTouches[0];
              if (!start || !end || event.touches.length) return;
              const dx = end.clientX - start.x;
              if (Math.abs(dx) > Math.max(44, Math.abs(end.clientY - start.y) * 1.6))
                selectExample(current + (dx < 0 ? 1 : -1));
            }}
          >
            {demo && discrepancy && !studioTab && (
              <div className="case-study">
                <div className="case-intro">
                  <p className="case-source">
                    <ScanSearch size={16} aria-hidden />
                    {showSources ? '论文矛盾检测 · 示例' : '原文定位 · 示例节选'}{' '}
                    <cite lang="en">{example.title}</cite>
                  </p>
                  <h1>
                    {example.headline[0]}
                    <em>{example.headline[1]}</em>
                  </h1>
                  <p className="case-context">
                    {showSources ? (
                      <>
                        {discrepancy.dataset} · {discrepancy.scope} {discrepancy.metric} ·
                        摘要、表格与正文
                      </>
                    ) : (
                      <>{example.label} · Transformer (big)</>
                    )}
                  </p>
                </div>
                <div className="case-spread">
                  <EvidenceSky />
                  <div className="case-values" data-solo={!showSources}>
                    {showSources ? (
                      Array.from(scores, ([value, locations]) => (
                        <div key={value}>
                          <span>{locations.join(' · ')}</span>
                          <strong>{value}</strong>
                        </div>
                      ))
                    ) : (
                      <div>
                        <span>{example.short}</span>
                        <strong>
                          {example.score} <small>{example.unit}</small>
                        </strong>
                      </div>
                    )}
                  </div>
                </div>
                <div className="case-actions">
                  {upload.localPdf ? (
                    <div className="case-import" role="status">
                      <strong>{upload.localPdf.cancel ? '正在解析 PDF' : '正在入库'}</strong>
                      <span title={upload.localPdf.name}>{upload.localPdf.name}</span>
                    </div>
                  ) : showSources ? (
                    <button
                      id="home-cover-link"
                      className="cover-link"
                      type="button"
                      disabled={upload.importing}
                      aria-label="论文矛盾检测 · 核对三处原文"
                      onClick={() => runScan(demo)}
                    >
                      核对 v7 三处原文 <ArrowRight size={17} />
                    </button>
                  ) : (
                    <button
                      id="home-case-read"
                      className="cover-link case-read"
                      type="button"
                      onClick={() => openCitationInReader(example.target)}
                    >
                      {example.short === '英译德' ? '定位英译德原句' : '定位训练原句'}{' '}
                      <ArrowRight size={17} />
                    </button>
                  )}
                  <button
                    type="button"
                    id="home-case-upload"
                    className="case-upload"
                    onClick={upload.localPdf?.cancel ?? attach}
                    disabled={upload.importing && !upload.localPdf?.cancel}
                  >
                    {upload.localPdf?.cancel ? (
                      <>
                        <X size={16} />
                        取消导入
                      </>
                    ) : (
                      <>
                        <FileUp size={16} />
                        导入我的论文
                      </>
                    )}
                  </button>
                </div>
                {showSources && <CaseComparison group={showSources} />}
              </div>
            )}
            <figcaption className="proof-strip">
              {studioTab && <cite>{example.title}</cite>}
              {!studioTab && <span className="proof-label">切换指标</span>}
              <div className="proof-switch" role="group" aria-label="切换示例证据">
                <button
                  type="button"
                  onKeyDown={navigateExample}
                  onClick={() => selectExample(current - 1)}
                  aria-label="上一条证据"
                >
                  <ChevronLeft size={17} />
                </button>
                <div className="cover-points" ref={anchors} role="group" aria-label="选择证据指标">
                  {examples.map((item, i) => (
                    <button
                      key={item.short}
                      type="button"
                      aria-label={item.short + ' · ' + item.score + ' ' + item.unit}
                      aria-pressed={current === i}
                      tabIndex={current === i ? 0 : -1}
                      onClick={() => selectExample(i)}
                      onKeyDown={navigateExample}
                    >
                      {item.short}
                    </button>
                  ))}
                </div>
                <span className="visually-hidden" aria-live="polite" aria-atomic="true">
                  {example.label} · {example.score} {example.unit}，第 {current + 1} 条，共{' '}
                  {examples.length} 条
                </span>
                <button
                  type="button"
                  onKeyDown={navigateExample}
                  onClick={() => selectExample(current + 1)}
                  aria-label="下一条证据"
                >
                  <ChevronRight size={17} />
                </button>
              </div>
              <blockquote
                lang={showSources ? 'zh-CN' : 'en'}
                className={showSources ? 'proof-locations' : undefined}
              >
                <span className={showSources ? 'proof-origin' : undefined}>
                  {showSources ? '摘要' : example.quote[0]}
                </span>
                <button
                  type="button"
                  className="cover-quote-link"
                  aria-label={'查看 ' + example.score + ' ' + example.unit + ' 的示例原句'}
                  onClick={() => openCitationInReader(example.target)}
                >
                  <mark>
                    {example.score} {example.unit}
                  </mark>
                </button>
                {showSources ? (
                  showSources.records
                    .filter((record) => record.kind !== 'abstract')
                    .map((record) => (
                      <span key={record.location}>
                        {record.kind === 'body' ? '正文' : record.location} <b>{record.value}</b>
                      </span>
                    ))
                ) : (
                  <span>{example.quote[1]}</span>
                )}
              </blockquote>
              <div className="proof-actions">
                <button
                  type="button"
                  className="proof-read"
                  aria-label="查看示例原文"
                  title="读节选 · 查看示例原文"
                  onClick={() => openCitationInReader(example.target)}
                >
                  <BookOpen size={16} />
                  <span>读节选</span>
                </button>
                {!studioTab && (
                  <button
                    type="button"
                    className="cover-original"
                    onClick={viewOriginal}
                    disabled={upload.importing}
                    aria-label="打开 PDF，载入 v7 原件并定位摘要"
                    title="从 arXiv 载入 v7 原件，定位第 1 页"
                  >
                    {upload.importing && upload.original ? '载入中' : '打开 PDF'}{' '}
                    <ArrowUpRight size={14} />
                  </button>
                )}
              </div>
            </figcaption>
          </figure>
        ) : !csv && paper?.hasBinary ? (
          <PaperCover
            key={paper.id}
            paper={paper}
            selected={selected}
            busy={upload.importing || !!studioTab}
          />
        ) : (
          <div className="cover-work" data-dataset={!!csv}>
            <div className="cover-caption">
              {csv ? <FileSpreadsheet size={16} /> : <ScanLine size={16} />}
              {csv ? '实验数据' : paper ? '文献问答' : '文献库'}
              {sample && (
                <span>
                  {sample.rows.length} 行 × {sample.headers.length} 列
                </span>
              )}
            </div>
            <h1>{csv ? '从数据到图表' : paper ? '向所选文献提问' : '从一篇文献开始'}</h1>
            <p title={csv || paper?.title}>
              {csv ||
                (paper
                  ? paper.title.replace(/^示例节选 · /, '') +
                    (selected.length > 1 ? ' 等 ' + selected.length + ' 篇文献' : '')
                  : '勾选已有文献，或把 PDF 和 CSV 拖到这里。')}
            </p>
            <button className="cover-link" type="button" onClick={openDocument}>
              {csv ? '打开实验制图' : paper ? '打开精读' : '选择文献源'}
              <ArrowRight size={17} />
            </button>
            {sample && !studioTab && columns.length > 0 && (
              <div className="cover-data">
                <span>
                  <FileSpreadsheet size={15} aria-hidden /> CSV 预览{' '}
                  <small>{sample.numericColumns.length} 个数值列</small>
                </span>
                <table aria-label="表格内容预览">
                  <thead>
                    <tr>
                      {columns.map((name) => (
                        <th scope="col" key={name} title={name}>
                          {name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {sample.rows.slice(0, 4).map((row, i) => (
                      <tr key={i}>
                        {columns.map((name) => (
                          <td key={name} title={String(row[name])}>
                            {row[name]}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </header>
      {!csv && !studioTab && !example && <InspectionLaunch run={runScan} busy={upload.importing} />}
    </>
  );
}

interface Starter {
  icon: LucideIcon;
  label: string;
  text: string;
  action?: () => void;
}
export function ResearchStart({
  ask,
  csv,
  attach,
  chooseSources,
}: {
  ask: (prompt: string) => void;
  csv: boolean;
  attach: () => void;
  chooseSources: () => void;
}) {
  const { papers, selectedPaperIds, activePaper, setActivePaperId } = useLibrary();
  const { setStudioTab, setActiveCitationTarget } = useStudioUi();
  const [alternate, setAlternate] = useState(false);
  const scope = papers.filter((p) => selectedPaperIds.includes(p.id));
  const first = scope.find((p) => p.id === activePaper.id) ?? scope[0];
  const ids = new Set(scope.map((p) => p.arxivId));
  const transformer = scope.some((p) => /^1706\.03762(?:v\d+)?$/.test(p.arxivId ?? ''));
  const pair = ids.has('1706.03762v1') && ids.has('1706.03762v7');
  const section = first?.chunks.find(
    (chunk) => chunk.section && chunk.section !== 'Overview',
  )?.section;
  const topic = (section || first?.title)?.slice(0, 32);
  const tools: Starter[] = [
    {
      icon: BookOpenText,
      label: '精读原文',
      text: '按章节阅读，查看段落和参考文献',
      action: () => {
        if (!first) return chooseSources();
        setActivePaperId(first.id);
        setActiveCitationTarget(null);
        setStudioTab('reader');
      },
    },
    {
      icon: Network,
      label: '追踪引用',
      text: '查看文献之间的引用关系',
      action: () => setStudioTab('graph'),
    },
    {
      icon: ChartColumn,
      label: '实验制图',
      text: '用 CSV 生成可导出的科研图表',
      action: () => setStudioTab('viz'),
    },
  ];
  const prompts: Starter[] = first
    ? transformer
      ? [
          {
            icon: FileSearch,
            label: '提取数据',
            text: 'Transformer 在 WMT 2014 上的 BLEU 得分是多少？',
          },
          {
            icon: ShieldCheck,
            label: '核验结论',
            text: '论文提到用 512 块 TPU 训练吗？请核对原文。',
          },
          pair
            ? {
                icon: GitCompare,
                label: '对比版本',
                text: 'v1 和 v7 对 Attention 的描述有何差异？',
              }
            : { icon: Sigma, label: '理解公式', text: 'Attention 公式中的 Q、K 和 V 分别指什么？' },
        ]
      : [
          { icon: FileSearch, label: '定位原文', text: '找出与「' + topic + '」相关的关键段落。' },
          {
            icon: TextSearch,
            label: '提取方法',
            text: '文献的 Methods 或实验设计部分有哪些关键步骤？',
          },
          scope.length > 1
            ? {
                icon: GitCompare,
                label: '对比研究',
                text: '对比各篇文献的 Results 和结论，列出原文依据。',
              }
            : {
                icon: Sigma,
                label: '提取结果',
                text: '整理 Results 和 Conclusion 中的数据与主要发现。',
              },
        ]
    : [
        { icon: Library, label: '选择文献', text: '勾选本次提问使用的文献', action: chooseSources },
        { icon: FileText, label: '导入文件', text: '从设备添加 PDF 或 CSV', action: attach },
        tools[2]!,
      ];
  if (csv)
    prompts.splice(
      0,
      prompts.length,
      {
        icon: ChartColumn,
        label: '分析数据',
        text: '计算 CSV 中各数值列的平均值和标准差。',
      },
      tools[2]!,
      {
        icon: FileSpreadsheet,
        label: '更换数据',
        text: '从设备重新选择实验 CSV 文件',
        action: attach,
      },
    );
  return (
    <section className="starters cover-starters" aria-label="研究起点">
      <div className="starter-heading">
        <h2>{alternate ? '研究工具' : first || csv ? '从一个问题开始' : '开始研究'}</h2>
        <button type="button" onClick={() => setAlternate(!alternate)}>
          <RefreshCw size={14} />
          换一组
        </button>
      </div>
      <div className="starter-grid">
        {(alternate ? tools : prompts).map(({ label, text, icon: Icon, action }) => (
          <button type="button" key={label} onClick={action ?? (() => ask(text))}>
            <span className="starter-icon">
              <Icon size={18} />
            </span>
            <strong>{label}</strong>
            <ArrowUpRight size={16} />
            <p>{text}</p>
          </button>
        ))}
      </div>
    </section>
  );
}
