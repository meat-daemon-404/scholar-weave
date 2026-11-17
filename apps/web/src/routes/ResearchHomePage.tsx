import { Link } from '@tanstack/react-router';
import {
  DEMO_ABLATION_CSV,
  DEMO_GRAPH_PAPERS,
  DEMO_PAPER_V1,
  DEMO_PAPER_V7,
  DEMO_TEXTBOOK_EXCERPT,
  buildBidirectionalIndex,
  buildCitationGraph,
  comparePaperVersions,
  hierarchicalChunk,
  runVizCopilot,
} from '@scholarweave/research-engine';
import { WarpWeftProgress } from '../components/WarpWeftProgress';

export function ResearchHomePage() {
  const dedup = comparePaperVersions(DEMO_PAPER_V1, DEMO_PAPER_V7);
  const textbookChunks = hierarchicalChunk('udl-541', DEMO_TEXTBOOK_EXCERPT);
  const refs = buildBidirectionalIndex(DEMO_PAPER_V7.text);
  const graph = buildCitationGraph(DEMO_GRAPH_PAPERS);
  const viz = runVizCopilot(DEMO_ABLATION_CSV, { theme: 'nature', yCol: 'BLEU' });

  const modules = [
    {
      to: '/ingest' as const,
      tag: 'M1 · 解析与去重',
      title: 'PDF 双栏解析、扫描件 OCR 与跨版本语义去重',
      desc: '支持真实 PDF 上传（pdf.js 双栏重排 + Tesseract.js 本地 OCR），内置 1706.03762v1 vs v7 语义去重与 541 页教材分层分块。',
      stat: `v1/v7 相似度 ${(dedup.textSimilarity * 100).toFixed(1)}% · ${dedup.summary.addedParagraphs} 处新增`,
    },
    {
      to: '/reader' as const,
      tag: 'M2 & M3 · 阅读与溯源',
      title: '版式感知双向跳转 & 抗幻觉 RAG 行级溯源',
      desc: '正文 [n] 与 References 双向精准跳转、中英双语对照、KaTeX 公式渲染，以及数字/引用防幻觉核验。',
      stat: `${refs.references.length} 条参考文献 · ${refs.occurrences.length} 处正文引用锚点`,
    },
    {
      to: '/discovery' as const,
      tag: 'M4 & M5 · 推荐与图谱',
      title: 'arXiv 动态推荐 & 局域引用图谱 / Future Work',
      desc: '结合专业课程与文献库兴趣对 arXiv 论文可解释打分，并用 Swanson 桥接算法自动发现未直连的交叉研究空白。',
      stat: `${graph.nodes.length} 篇图谱节点 · ${graph.futureWorkBridges.length} 个交叉方向`,
    },
    {
      to: '/copilot' as const,
      tag: 'M6 · 写作与制图',
      title: '学术写作蓝图自查 & CSV → SVG / TikZ / Mermaid',
      desc: '粘贴实验 CSV 数据，确定性计算均值/标准差并一键生成 Nature/IEEE 风格 SVG、LaTeX TikZ 与 Mermaid 图表及双语图注。',
      stat: `${viz.stats.length} 项统计指标 · 三端代码同步导出`,
    },
    {
      to: '/plan' as const,
      tag: '双轨基座 · @zhicheng/kernel',
      title: '确定性学业核对与 12 条培养方案规则校验',
      desc: '保留「模型负责听懂，内核负责算对」的确定性计算内核，将课程先修/学分结构与科研方向推荐打通。',
      stat: `当前教材索引 ${textbookChunks.length} 分块 · 12 条规则就绪`,
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <section className="zhicheng-card">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <span className="rounded-[var(--r-pill)] bg-gold-wash px-3 py-1 text-xs font-semibold text-gold-ink">
            智阅织程 ScholarWeave · 双核融合体
          </span>
          <span className="rounded-[var(--r-pill)] bg-teal-wash px-3 py-1 text-xs font-semibold text-teal">
            模型负责听懂 · 内核负责算对
          </span>
        </div>
        <h1 className="m-0 text-2xl font-bold tracking-tight text-ink sm:text-3xl">
          全流程 AI4S 科研助手与确定性学业核对工作台
        </h1>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-ink-2">
          融合「智阅矩阵 ScholarMatrix」的 PDF 双栏解析、本地 OCR、LCS 行级溯源、引用网络与出版级制图引擎，
          以及「织程 zhicheng-next」的 TypeScript 严格类型单仓、Hono + D1 边缘架构与确定性校验内核，
          覆盖从文献摄取、抗幻觉问答、双向精读到实验可视化的完整科研闭环。
        </p>
        <div className="mt-4">
          <WarpWeftProgress completedTerms={5} currentTerm={6} totalTerms={6} />
        </div>
      </section>

      <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {modules.map((m) => (
          <Link
            key={m.to}
            to={m.to}
            className="zhicheng-card flex flex-col justify-between gap-3 text-inherit no-underline transition-transform hover:-translate-y-0.5"
          >
            <div>
              <span className="inline-block rounded-[var(--r-pill)] bg-bg-soft px-2.5 py-0.5 text-xs font-semibold text-gold-ink">
                {m.tag}
              </span>
              <h2 className="mt-2 text-lg font-bold text-ink">{m.title}</h2>
              <p className="mt-1.5 text-sm leading-relaxed text-ink-2">{m.desc}</p>
            </div>
            <div className="flex items-center justify-between border-t border-line pt-3 text-xs font-medium text-teal">
              <span>{m.stat}</span>
              <span>进入模块 →</span>
            </div>
          </Link>
        ))}
      </section>
    </div>
  );
}
