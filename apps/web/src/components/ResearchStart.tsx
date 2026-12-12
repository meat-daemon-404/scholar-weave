import { useState } from 'react';
import {
  ArrowUpRight,
  BookOpenText,
  ChartColumn,
  FileSearch,
  FileText,
  GitCompare,
  Library,
  Network,
  RefreshCw,
  ShieldCheck,
  Sigma,
  TextSearch,
  type LucideIcon,
} from 'lucide-react';
import { DEMO_PAPER_V7 } from '@scholarweave/research-engine';
import { useLibrary, useStudioUi, type WorkspacePaper } from '../lib/workspace-store';
import { useShelf } from './AppShell';
import './research-cover.css';

// This figure quotes the selected teaching excerpt, never a user's paper.
// The claim, quote and reader target come from the same line; omit the
// figure if the example changes or the source is no longer in scope.
function trainingExample(paper?: WorkspacePaper) {
  if (!paper?.pages) return;
  for (const page of paper.pages) {
    for (const line of page.lines) {
      const match = line.str.match(
        /(Our big Transformer model achieves )(\d+(?:\.\d+)?) (BLEU)( on WMT 2014 English-to-German)\b/,
      );
      if (!match) continue;
      const [snippet, before, score, unit, after] = match;
      return {
        title: paper.title.replace(/^示例节选 · /, ''),
        target: { paperId: paper.id, page: page.num, snippet },
        before,
        score,
        unit,
        after,
      };
    }
  }
}

export function Welcome({ csv }: { csv: boolean }) {
  const { papers, selectedPaperIds } = useLibrary();
  const { openCitationInReader } = useStudioUi();
  const example =
    !csv &&
    trainingExample(
      papers.find(
        (p) => p.source === 'demo' && p.id === DEMO_PAPER_V7.id && selectedPaperIds.includes(p.id),
      ),
    );
  return (
    <header className="research-cover">
      <h1>
        每个结论，
        <span>
          都能回到<em>原文</em>
        </span>
      </h1>
      {example ? (
        <figure className="cover-proof">
          <div className="cover-measure">
            <strong>
              {example.score} <small>{example.unit}</small>
            </strong>
            <span>WMT 2014 · 英译德</span>
          </div>
          <blockquote lang="en">
            “{example.before}
            <mark>
              {example.score} {example.unit}
            </mark>
            {example.after}…”
          </blockquote>
          <figcaption>
            <span>示例节选 {example.target.page}</span>
            <cite lang="en">{example.title}</cite>
            <button type="button" onClick={() => openCitationInReader(example.target)}>
              查看示例原文 <ArrowUpRight size={17} />
            </button>
          </figcaption>
        </figure>
      ) : (
        <p>
          {csv
            ? '向表格提问，或在「制图」中绘制图表。'
            : selectedPaperIds.length
              ? '向已选文献提问，点击回答中的引用核对原文。'
              : '先勾选文献，或导入自己的 PDF 和实验数据。'}
        </p>
      )}
    </header>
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
}: {
  ask: (prompt: string) => void;
  csv: boolean;
  attach: () => void;
}) {
  const { papers, selectedPaperIds, activePaper } = useLibrary();
  const { setStudioTab } = useStudioUi();
  const shelf = useShelf();
  const [alternate, setAlternate] = useState(false);
  const scope = papers.filter((p) => selectedPaperIds.includes(p.id));
  const first = scope.find((p) => p.id === activePaper.id) ?? scope[0];
  const transformer = scope.some((p) => p.arxivId?.startsWith('1706.03762'));
  const pair = scope.filter((p) => p.arxivId?.startsWith('1706.03762')).length > 1;
  const topic = first?.chunks[0]?.section?.slice(0, 32) || first?.title.slice(0, 32);
  const tools: Starter[] = [
    {
      icon: BookOpenText,
      label: '精读原文',
      text: '按章节阅读，查看段落和参考文献',
      action: () => setStudioTab('reader'),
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
            text: '原文支持“训练使用了 512 块 TPU”这一说法吗？请核对 Training。',
          },
          pair
            ? {
                icon: GitCompare,
                label: '对比版本',
                text: '对比 v1 和 v7 中关于 Attention 的描述，有哪些差异？',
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
        { icon: Library, label: '选择文献', text: '勾选本次提问使用的文献', action: shelf.open },
        { icon: FileText, label: '导入文件', text: '从设备添加 PDF 或 CSV', action: attach },
        tools[2]!,
      ];
  if (csv)
    prompts.splice(0, 1, {
      icon: ChartColumn,
      label: '分析数据',
      text: '计算 CSV 中各数值列的平均值和标准差。',
    });
  return (
    <section className="starters cover-starters" aria-label="研究起点">
      <div className="starter-heading">
        <h2>{alternate ? '研究工具' : first || csv ? '试试这样问' : '开始研究'}</h2>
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
