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

export function ResearchHomePage() {
  const dedup = comparePaperVersions(DEMO_PAPER_V1, DEMO_PAPER_V7);
  const textbookChunks = hierarchicalChunk('udl-541', DEMO_TEXTBOOK_EXCERPT);
  const refs = buildBidirectionalIndex(DEMO_PAPER_V7.text);
  const graph = buildCitationGraph(DEMO_GRAPH_PAPERS);
  const viz = runVizCopilot(DEMO_ABLATION_CSV, { theme: 'nature', yCol: 'BLEU' });

  const modules = [
    {
      to: '/ingest' as const,
      tag: '文献解析与去重',
      title: 'PDF 双栏阅读重排、扫描件 OCR 与版本对比',
      desc: '直接上传论文 PDF 按双栏顺序提取正文，自动比对 v1/v7 修订差异并跳过重复入库，长教材按章节与页码切分。',
      stat: `v1/v7 相似度 ${(dedup.textSimilarity * 100).toFixed(1)}% · 新增 ${dedup.summary.addedParagraphs} 段`,
    },
    {
      to: '/reader' as const,
      tag: '双语精读与问答',
      title: '正文 [n] 双向跳转 & 有据可查的文献问答',
      desc: '中英对照阅读配高清公式渲染，点引文标号直达参考文献并可反查原句；问答逐条核对原文数字，不瞎编、不凑数。',
      stat: `${refs.references.length} 条参考文献 · ${refs.occurrences.length} 处正文引用`,
    },
    {
      to: '/discovery' as const,
      tag: '选题发现与图谱',
      title: 'arXiv 论文推荐 & 引用网络与后续方向梳理',
      desc: '结合你的专业课和在读文献筛选最新 arXiv 论文，画出引用脉络图，顺带标出还没人串联起来的交叉研究空白。',
      stat: `${graph.nodes.length} 篇核心文献 · ${graph.futureWorkBridges.length} 个切入点`,
    },
    {
      to: '/copilot' as const,
      tag: '写作与实验制图',
      title: '论文结构自查 & CSV 一键出 SVG / TikZ / Mermaid',
      desc: '把消融实验表格粘进来，自动算好均值和标准差，同步生成期刊矢量图、Overleaf 代码与中英双语图注。',
      stat: `${viz.stats.length} 项实验指标 · 三种格式同步导出`,
    },
    {
      to: '/plan' as const,
      tag: '培养方案核对',
      title: '学分进度核算与排课规则实时体检',
      desc: '选课调整后立刻核对先修课顺序、开课学期和学分缺口，把专业基础课与科研方向连成一条线。',
      stat: `教材索引 ${textbookChunks.length} 段 · 12 条核对规则`,
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <section className="zhicheng-card">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <span className="rounded-[var(--r-pill)] bg-gold-wash px-3 py-1 text-xs font-semibold text-gold-ink">
            智阅织程 ScholarWeave
          </span>
          <span className="rounded-[var(--r-pill)] bg-teal-wash px-3 py-1 text-xs font-semibold text-teal">
            算得准 · 找得到原文 · 不编数字
          </span>
        </div>
        <h1 className="m-0 text-2xl font-bold tracking-tight text-ink sm:text-3xl">
          从读懂第一篇论文，到画出你的实验配图
        </h1>
        <p className="mt-2 mb-0 max-w-2xl text-sm leading-relaxed text-ink-2">
          读论文怕双栏乱序、怕长书翻不到重点、更怕模型随口编出个漂亮数字。这里把论文解析、双语精读、出处核验、引用梳理和实验制图放在一张桌面上，每一步都有原文和确定性计算兜底。
        </p>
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
              <span>打开 →</span>
            </div>
          </Link>
        ))}
      </section>
    </div>
  );
}
