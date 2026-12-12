import { memo, useState } from 'react';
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
import { useLibrary, useStudioUi } from '../lib/workspace-store';
import { useShelf } from './AppShell';

// An open volume drawn from two continuous families of Bézier curves.
const Folio = memo(function Folio() {
  return (
    <svg className="folio" aria-hidden="true" viewBox="0 0 396 176" fill="none">
      <defs>
        <linearGradient id="pages" x1="0" x2="1" y1="0" y2=".25">
          <stop stopColor="#62d5d4" />
          <stop offset=".42" stopColor="#3079ff" />
          <stop offset=".7" stopColor="#4155e5" />
          <stop offset="1" stopColor="#8f9fff" />
        </linearGradient>
        <linearGradient id="leaves" x2=".75" y2="1">
          <stop stopColor="#60cffa" stopOpacity=".05" />
          <stop offset="1" stopColor="#5274ff" stopOpacity=".26" />
        </linearGradient>
        <pattern id="matrix" width="12" height="12" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r=".9" fill="#719aff" opacity=".45" />
        </pattern>
      </defs>
      <ellipse cx="227" cy="98" rx="155" ry="61" fill="url(#matrix)" />
      <g stroke="#739cff" strokeWidth="1">
        <path d="M7 100 Q92 121 168 56 T330 33" strokeDasharray="2 5" />
        <path d="M27 75 Q140 170 253 95 T393 34" opacity=".45" />
        <path d="M76 127 Q98 3 223 43 T377 104" strokeDasharray="3 4" opacity=".72" />
      </g>
      <path
        d="M98 50 Q160 40 219 123 Q263 37 313 25 L337 112 Q270 105 219 152 Q161 105 72 119Z"
        fill="url(#leaves)"
      />
      <g stroke="url(#pages)" strokeWidth="1.25">
        {Array.from({ length: 19 }, (_, i) => (
          <path
            key={i}
            d={`M${74 + i * 2} ${120 - i * 4.45}
        C${122 + i * 2} ${96 - i * 2.6} ${174 - i * 0.17} ${123 - i * 3.8} 219 ${153 - i * 1.2}
        C${254 - i * 0.7} ${107 - i * 3.8} ${312 - i * 1.7} ${98 - i * 4.1} ${353 - i * 3} ${104 - i * 4.9}`}
            opacity={0.46 + i * 0.028}
          />
        ))}
      </g>
      <path d="M19 105 Q97 49 187 115 C250 168 341 119 379 77" stroke="#37bcd4" strokeWidth="1.4" />
      {[
        [65, 84, 5],
        [134, 80, 3],
        [338, 66, 5],
        [274, 134, 3],
        [180, 33, 3],
        [376, 79, 2.5],
      ].map(([x, y, r], i) => (
        <circle
          key={i}
          cx={x}
          cy={y}
          r={r}
          fill={i % 2 ? '#2bc5bf' : '#527bff'}
          stroke="var(--bg)"
          strokeWidth="2"
        />
      ))}
      <path d="M237 8 Q238 24 253 25 Q238 26 237 42 Q236 26 221 25 Q236 24 237 8" fill="#4274fa" />
      <path
        d="M355 111 Q356 121 365 122 Q356 123 355 133 Q354 123 345 122 Q354 121 355 111"
        fill="#34bdbb"
      />
    </svg>
  );
});

export function Welcome() {
  const { selectedPaperIds } = useLibrary();
  return (
    <div className="welcome">
      <div>
        <h1>
          今天想研究什么<span>？</span>
        </h1>
        <p>
          {selectedPaperIds.length
            ? '向文献提问，点击回答中的引用回到原文。'
            : '先勾选文献，或导入自己的 PDF 和实验数据。'}
        </p>
      </div>
      <Folio />
    </div>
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
    <section className="starters" aria-label="研究起点">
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
            <span>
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
