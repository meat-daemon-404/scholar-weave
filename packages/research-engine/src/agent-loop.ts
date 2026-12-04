/**
 * 科研助手 Agent 规划、工具调用与抗幻觉自省闭环（纯函数，零 IO）
 * 实现完整的 Immune Recall -> Plan -> Tool Call -> Observation -> Reflection -> Answer 闭环，
 * 并为真实 LLM 流式综合生成可审计的 Grounded System Prompt（<immune_memory> + 原文证据约束）。
 */

import { buildCitationGraph, scoreArxivRecommendations } from './citation-graph';
import { auditWritingDraft, runVizCopilot } from './copilot-viz';
import {
  DEMO_ABLATION_CSV,
  DEMO_ARXIV_CANDIDATES,
  DEMO_GRAPH_PAPERS,
  DEMO_PAPER_V1,
  DEMO_PAPER_V7,
  DEMO_SCANNED_PAGES,
  DEMO_TEXTBOOK_EXCERPT,
} from './demo-corpus';
import {
  SEED_RESEARCH_ANTIBODIES,
  distillResearchAntibody,
  recallImmuneMemory,
  type ResearchAntibody,
} from './immune-memory';
import {
  comparePaperVersions,
  hierarchicalChunk,
  planOcrPages,
  type HierarchicalChunk,
  type PaperInput,
} from './pdf-dedup';
import {
  answerQuestionFromCorpus,
  extractPremiseClaims,
  verifyClaimAgainstSources,
  type RagSearchHit,
} from './rag-verify';
import { buildBidirectionalIndex } from './ref-jump';

export type AgentToolName =
  | 'dedup_versions'
  | 'ocr_plan'
  | 'rag_qa'
  | 'verify_claim'
  | 'ref_jump'
  | 'citation_graph'
  | 'arxiv_recommend'
  | 'viz_copilot'
  | 'writing_audit';

export interface AgentStep {
  index: number;
  phase: 'immune' | 'plan' | 'tool_call' | 'observation' | 'reflection' | 'answer';
  tool?: AgentToolName;
  title: string;
  detail: string;
  passed?: boolean;
}

export interface EvidenceSnippet {
  paperId: string;
  page: number;
  section: string;
  text: string;
  score: number;
}

export interface AgentRunResult {
  goal: string;
  plannedTools: AgentToolName[];
  recalledAntibodies: ResearchAntibody[];
  distilledAntibody?: ResearchAntibody;
  steps: AgentStep[];
  finalAnswer: string;
  svgArtifact?: string;
  groundednessScore: number;
  unverifiedNumbers: string[];
  evidenceSnippets: EvidenceSnippet[];
  ragHits: RagSearchHit[];
  systemPrompt: string;
}

export interface OpenAiToolParameterProperty {
  type: 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object';
  description: string;
  enum?: readonly string[];
  items?: { type: 'string' | 'number' | 'integer' | 'boolean' | 'object' };
}

export interface OpenAiFunctionToolSchema {
  type: 'function';
  function: {
    name: AgentToolName;
    description: string;
    parameters: {
      type: 'object';
      properties: Record<string, OpenAiToolParameterProperty>;
      required: string[];
      additionalProperties: false;
    };
  };
}

export const AGENT_TOOL_CATALOG: Array<{ name: AgentToolName; description: string }> = [
  { name: 'dedup_versions', description: '比对两篇同源论文（如 1706.03762 v1 与 v7）的段落差异并推荐保留版本' },
  { name: 'ocr_plan', description: '规划扫描版 PDF 需要本地 Tesseract OCR 重建的页码' },
  { name: 'rag_qa', description: '在已索引论文与教材分块中检索并给出带页码出处的回答' },
  { name: 'verify_claim', description: '逐句核对数值与事实是否真实存在于原文证据中，拦截幻觉' },
  { name: 'ref_jump', description: '提取正文 [n] 与 References 参考文献的双向跳转索引' },
  { name: 'citation_graph', description: '构建局域引用网络并用 Swanson 桥接发现 Future Work' },
  { name: 'arxiv_recommend', description: '结合研究主题与专业课程对 arXiv 候选论文打分推荐' },
  { name: 'viz_copilot', description: '根据实验 CSV 计算均值/标准差并生成 SVG、TikZ 与 Mermaid 配图' },
  { name: 'writing_audit', description: '检查论文草稿结构完整度与引用计数并附 AI 声明' },
];

const AGENT_TOOL_PARAMETERS: Record<
  AgentToolName,
  OpenAiFunctionToolSchema['function']['parameters']
> = {
  dedup_versions: {
    type: 'object',
    properties: {
      paperAId: { type: 'string', description: '基准论文或较早版本 ID / arXiv 编号（如 1706.03762v1）' },
      paperBId: { type: 'string', description: '待比对论文或更新版本 ID / arXiv 编号（如 1706.03762v7）' },
    },
    required: ['paperAId', 'paperBId'],
    additionalProperties: false,
  },
  ocr_plan: {
    type: 'object',
    properties: {
      maxPages: { type: 'integer', description: '单次本地 OCR 允许重建的最大页数预算（默认 60）' },
      textFloor: { type: 'integer', description: '判定页面文字层贫瘠需 OCR 的最小字符数阈值（默认 20）' },
    },
    required: [],
    additionalProperties: false,
  },
  rag_qa: {
    type: 'object',
    properties: {
      query: { type: 'string', description: '科研问题或检索关键词（支持中英文混合查询）' },
      paperId: { type: 'string', description: '可选：限定检索范围的单篇论文 ID' },
      topK: { type: 'integer', description: '返回的高相关原文分块上限（默认 4）' },
    },
    required: ['query'],
    additionalProperties: false,
  },
  verify_claim: {
    type: 'object',
    properties: {
      claim: { type: 'string', description: '待核验的科研陈述或回答文本（检测幻觉数字与越界引用号）' },
      maxKnownRef: { type: 'integer', description: '可选：当前文献已知的最大参考文献编号，用于拦截越界引用 [n]' },
    },
    required: ['claim'],
    additionalProperties: false,
  },
  ref_jump: {
    type: 'object',
    properties: {
      paperId: { type: 'string', description: '可选：目标论文 ID（默认当前工作区首篇文献）' },
      refNum: { type: 'integer', description: '可选：定位指定正文引用编号 [n]' },
    },
    required: [],
    additionalProperties: false,
  },
  citation_graph: {
    type: 'object',
    properties: {
      focusPaperId: { type: 'string', description: '可选：中心论文节点 ID，用于计算最短引用路径' },
      includeSurvey: { type: 'boolean', description: '是否同步生成带 PageRank 排序与 Swanson 桥接的综述大纲' },
    },
    required: [],
    additionalProperties: false,
  },
  arxiv_recommend: {
    type: 'object',
    properties: {
      query: { type: 'string', description: '研究方向或检索主题' },
      major: { type: 'string', description: '专业名称（如 光电信息科学与工程）' },
      courseTopics: {
        type: 'array',
        description: '关联课程与先修知识主题列表',
        items: { type: 'string' },
      },
    },
    required: ['query'],
    additionalProperties: false,
  },
  viz_copilot: {
    type: 'object',
    properties: {
      csv: { type: 'string', description: '实验消融数据 CSV 文本（首行为字段列名）' },
      chartKind: {
        type: 'string',
        description: '图表类型',
        enum: ['bar', 'scatter', 'radar'],
      },
      theme: {
        type: 'string',
        description: '出版期刊或界面配色主题',
        enum: ['nature', 'ieee', 'obsidian'],
      },
      yCol: { type: 'string', description: '可选：指定纵轴评价指标列名（如 BLEU）' },
    },
    required: ['csv'],
    additionalProperties: false,
  },
  writing_audit: {
    type: 'object',
    properties: {
      draft: { type: 'string', description: '待检查结构完整度与引用规范的论文草稿 Markdown 文本' },
    },
    required: ['draft'],
    additionalProperties: false,
  },
};

/** OpenAI Function-Calling 兼容工具 Schema，供真实 LLM 工具调用审计与答辩展示 */
export const AGENT_TOOLS_OPENAI_SCHEMA: OpenAiFunctionToolSchema[] = AGENT_TOOL_CATALOG.map(
  (tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: AGENT_TOOL_PARAMETERS[tool.name],
    },
  }),
);

/** 清洗免疫记忆字段中的尖括号，保障 <immune_memory> 定界符隔离 */
function sanitizeDelimiterText(text: string): string {
  return String(text || '').replace(/[<>]/g, '');
}

/** 构造可供真实 LLM 调用与国赛答辩审计的 System Prompt */
export function buildGroundedSystemPrompt(
  goal: string,
  recalledAntibodies: ResearchAntibody[],
  evidenceSnippets: EvidenceSnippet[],
  toolObservations: string[],
): string {
  const immuneBlock =
    recalledAntibodies.length > 0
      ? [
          '<immune_memory>',
          ...recalledAntibodies.map(
            (ab) =>
              `- [${sanitizeDelimiterText(ab.id)} | score=${ab.rubricScore}] AVOID: ${sanitizeDelimiterText(ab.avoid)} | PRESCRIPTION: ${sanitizeDelimiterText(ab.prescription)}`,
          ),
          '</immune_memory>',
        ].join('\n')
      : '<immune_memory>\n(none triggered for this query)\n</immune_memory>';

  const evidenceBlock =
    evidenceSnippets.length > 0
      ? evidenceSnippets
          .slice(0, 6)
          .map(
            (e, i) =>
              `[E${i + 1} | ${e.paperId} | P.${e.page} · ${e.section}] ${e.text.slice(0, 360)}`,
          )
          .join('\n')
      : '(no direct text chunks matched; if numerical claims are requested, explicitly refuse rather than fabricating)';

  const obsBlock =
    toolObservations.length > 0
      ? toolObservations.map((o, i) => `${i + 1}. ${o}`).join('\n')
      : '(no deterministic tool outputs)';

  return [
    '你是智阅织程（ScholarWeave）科研智能体。请严格遵守以下学术诚信与溯源约束：',
    '1. 严禁编造任何未出现在下方证据或工具观测中的数值、实验指标、样本量或页码。',
    '2. 每条核心事实必须附带行内来源标注，格式如 [P.4 · Experiments] 或 [E1]。',
    '3. 若用户提问中包含未经证实的数字或证据不足的假设，必须明确指出并拦截，不得迎合。',
    '4. 回答保持精炼、结构清晰、学术中文表达。',
    '',
    immuneBlock,
    '',
    '<tool_observations>',
    obsBlock,
    '</tool_observations>',
    '',
    '<retrieved_evidence>',
    evidenceBlock,
    '</retrieved_evidence>',
    '',
    `当前科研目标：${goal.slice(0, 300)}`,
  ].join('\n');
}

/** 根据自然语言目标自动规划需要调度的工具链 */
export function planAgentTools(goal: string): AgentToolName[] {
  const g = String(goal || '').toLowerCase();
  const tools: AgentToolName[] = [];

  if (/去重|版本|v1|v7|diff|对比/.test(g)) tools.push('dedup_versions');
  if (/ocr|扫描|图片/.test(g)) tools.push('ocr_plan');
  if (/引用|图谱|future|后续|脉络|swanson|综述/.test(g)) tools.push('citation_graph');
  if (/arxiv|推荐|找论文|检索/.test(g)) tools.push('arxiv_recommend');
  if (/跳转|参考文献|references|\[n\]/.test(g)) tools.push('ref_jump');
  if (/图|csv|svg|tikz|mermaid|柱状|消融|bleu|画|散点|雷达/.test(g)) tools.push('viz_copilot');
  if (/写作|草稿|结构|自查/.test(g)) tools.push('writing_audit');
  if (/问|查|依据|幻觉|多少|bleu|transformer|扩散|教材|原理|公式|结论|总结/.test(g) || tools.length === 0) {
    if (!tools.includes('rag_qa')) tools.push('rag_qa');
    tools.push('verify_claim');
  }

  return Array.from(new Set(tools));
}

/** 执行完整的 Immune Recall -> Plan -> Tool Call -> Observation -> Reflection -> Answer 闭环 */
export function runResearchAgent(
  goal: string,
  opts: {
    csv?: string;
    claimToVerify?: string;
    major?: string;
    antibodies?: ResearchAntibody[];
    customChunks?: HierarchicalChunk[];
    papers?: PaperInput[];
  } = {},
): AgentRunResult {
  const library = opts.antibodies ?? SEED_RESEARCH_ANTIBODIES;
  const recalledAntibodies = recallImmuneMemory(goal, library);
  const plannedTools = planAgentTools(goal);
  const steps: AgentStep[] = [];
  let idx = 1;
  let distilledAntibody: ResearchAntibody | undefined;

  if (recalledAntibodies.length > 0) {
    steps.push({
      index: idx++,
      phase: 'immune',
      title: '唤醒因果免疫记忆 (<immune_memory>)',
      detail: recalledAntibodies
        .map((ab) => `[${ab.id} · 评分 ${ab.rubricScore}] 忌：${ab.avoid} → 宜：${ab.prescription}`)
        .join('\n'),
      passed: true,
    });
  }

  steps.push({
    index: idx++,
    phase: 'plan',
    title: '任务拆解与工具路由',
    detail: `识别科研目标，规划按序调用 ${plannedTools.length} 个工具：${plannedTools.join(' → ')}`,
  });

  const chunks =
    opts.customChunks && opts.customChunks.length > 0
      ? opts.customChunks
      : [
          ...hierarchicalChunk(DEMO_PAPER_V7.id, DEMO_PAPER_V7.text),
          ...hierarchicalChunk('udl-541', DEMO_TEXTBOOK_EXCERPT),
        ];

  const summaryParts: string[] = [];
  let svgArtifact: string | undefined;
  let lastRagHits = answerQuestionFromCorpus(chunks, goal).hits;
  let groundednessScore = 1;
  let unverifiedNumbers: string[] = [];

  for (const tool of plannedTools) {
    if (tool === 'dedup_versions') {
      const pA = opts.papers?.[1] ?? DEMO_PAPER_V1;
      const pB = opts.papers?.[0] ?? DEMO_PAPER_V7;
      steps.push({
        index: idx++,
        phase: 'tool_call',
        tool,
        title: '调用 dedup_versions',
        detail: `输入：${pA.title} 与 ${pB.title}`,
      });
      const res = comparePaperVersions(pA, pB);
      const line = `版本去重：判定${res.isSameWork ? '为同一论文' : '为不同论文'}${res.baseArxivId ? `（arXiv ${res.baseArxivId}）` : ''}，文本相似度 ${(res.textSimilarity * 100).toFixed(1)}%，段落新增 ${res.summary.addedParagraphs} 处、修订 ${res.summary.modifiedParagraphs} 处，建议保留 ${res.recommendedKeepId}。`;
      summaryParts.push(line);
      steps.push({ index: idx++, phase: 'observation', tool, title: '去重结果', detail: line, passed: true });
    } else if (tool === 'ocr_plan') {
      steps.push({
        index: idx++,
        phase: 'tool_call',
        tool,
        title: '调用 ocr_plan',
        detail: `扫描检测 ${DEMO_SCANNED_PAGES.length} 页样本`,
      });
      const plan = planOcrPages(DEMO_SCANNED_PAGES);
      const line = `OCR 选页：仅对第 ${plan.map((p) => p.page).join('、')} 页执行本地识别，跳过已有文字层的页面。`;
      summaryParts.push(line);
      steps.push({ index: idx++, phase: 'observation', tool, title: '选页结果', detail: line, passed: true });
    } else if (tool === 'rag_qa') {
      steps.push({
        index: idx++,
        phase: 'tool_call',
        tool,
        title: '调用 rag_qa',
        detail: `在 ${chunks.length} 个文献切片中检索：“${goal.slice(0, 60)}”`,
      });
      const qa = answerQuestionFromCorpus(chunks, goal);
      lastRagHits = qa.hits;
      groundednessScore = qa.audit.groundednessScore;
      const line = qa.refusedDueToInsufficientEvidence
        ? '文献检索：当前工作区文献库未命中足够原文依据，已触发安全拒答机制。'
        : `文献检索：命中 ${qa.hits.length} 条原文片段（最高相关段落：[P.${qa.hits[0]?.chunk.pageStart ?? 1} · ${qa.hits[0]?.chunk.section ?? ''}] ${qa.hits[0]?.chunk.text.slice(0, 120) ?? ''}）。`;
      summaryParts.push(line);
      steps.push({
        index: idx++,
        phase: 'observation',
        tool,
        title: '检索证据',
        detail: qa.answer.slice(0, 260),
        passed: !qa.refusedDueToInsufficientEvidence,
      });
    } else if (tool === 'verify_claim') {
      const firstHitPreview = lastRagHits[0]?.chunk.text
        ? lastRagHits[0].chunk.text.replace(/\s+/g, ' ').slice(0, 160).replace(/\s+\S*$/, '')
        : '';
      const candidateClaim =
        opts.claimToVerify ??
        extractPremiseClaims(goal) ??
        (firstHitPreview ? `基于检索片段：${firstHitPreview}` : goal);
      steps.push({
        index: idx++,
        phase: 'tool_call',
        tool,
        title: '调用 verify_claim（抗幻觉门禁）',
        detail: `核验陈述：“${candidateClaim.slice(0, 90)}”`,
      });
      const audit = verifyClaimAgainstSources(candidateClaim, lastRagHits);
      groundednessScore = audit.groundednessScore;
      unverifiedNumbers = audit.unverifiedNumbers;
      const unverifiedCitations = audit.unverifiedCitations;
      const hasHallucination =
        audit.unverifiedNumbers.length > 0 || unverifiedCitations.length > 0;
      if (hasHallucination) {
        const flagged = [...audit.unverifiedNumbers, ...unverifiedCitations];
        distilledAntibody = distillResearchAntibody(goal, flagged, library).antibody;
      }
      const reflectedDetail = hasHallucination
        ? `自省拦截：发现未在原文出现的${[
            audit.unverifiedNumbers.length > 0
              ? `数字 [${audit.unverifiedNumbers.join(', ')}]`
              : '',
            unverifiedCitations.length > 0
              ? `引用编号 [${unverifiedCitations.join(', ')}]`
              : '',
          ]
            .filter(Boolean)
            .join('与')}，已从最终结论中剔除，并自动蒸馏新免疫规则（${distilledAntibody?.id ?? 'ab-new'}）。`
        : `自省通过：陈述数值与事实全部可在原文片段中核实（置信度 ${(audit.groundednessScore * 100).toFixed(0)}%）。`;
      summaryParts.push(reflectedDetail);
      steps.push({
        index: idx++,
        phase: 'reflection',
        tool,
        title: '抗幻觉自省校验',
        detail: reflectedDetail,
        passed: !hasHallucination,
      });
    } else if (tool === 'ref_jump') {
      steps.push({
        index: idx++,
        phase: 'tool_call',
        tool,
        title: '调用 ref_jump',
        detail: '构建正文 [n] 与文末 References 双向索引',
      });
      const targetText = opts.papers?.[0]?.text ?? DEMO_PAPER_V7.text;
      const refs = buildBidirectionalIndex(targetText);
      const line = `引用索引：已绑定 ${refs.references.length} 条参考文献与 ${refs.occurrences.length} 处正文引用。`;
      summaryParts.push(line);
      steps.push({ index: idx++, phase: 'observation', tool, title: '引用索引完成', detail: line, passed: true });
    } else if (tool === 'citation_graph') {
      steps.push({
        index: idx++,
        phase: 'tool_call',
        tool,
        title: '调用 citation_graph',
        detail: '分析局域引用网络与 Swanson 知识桥接',
      });
      const graph = buildCitationGraph(DEMO_GRAPH_PAPERS);
      const bridge = graph.futureWorkBridges[0];
      const line = bridge
        ? `引用图谱：梳理 ${graph.nodes.length} 篇核心文献，识别后续方向——${bridge.proposal}`
        : `引用图谱：已梳理 ${graph.nodes.length} 篇核心文献。`;
      summaryParts.push(line);
      steps.push({ index: idx++, phase: 'observation', tool, title: '图谱与方向建议', detail: line, passed: true });
    } else if (tool === 'arxiv_recommend') {
      steps.push({
        index: idx++,
        phase: 'tool_call',
        tool,
        title: '调用 arxiv_recommend',
        detail: `结合专业背景（${opts.major ?? '光电信息科学与工程'}）排序候选论文`,
      });
      const recs = scoreArxivRecommendations(DEMO_ARXIV_CANDIDATES, {
        query: goal,
        major: opts.major ?? '光电信息科学与工程',
        courseTopics: ['物理光学', '深度学习与科学计算'],
      });
      const top = recs[0];
      const line = top
        ? `arXiv 推荐：首选《${top.title}》（匹配度 ${(top.relevanceScore * 100).toFixed(0)}%，${top.reason}）。`
        : 'arXiv 推荐：暂无候选论文。';
      summaryParts.push(line);
      steps.push({ index: idx++, phase: 'observation', tool, title: '推荐结果', detail: line, passed: true });
    } else if (tool === 'viz_copilot') {
      steps.push({
        index: idx++,
        phase: 'tool_call',
        tool,
        title: '调用 viz_copilot',
        detail: '解析实验 CSV 并生成出版级 SVG 与双语图注',
      });
      const viz = runVizCopilot(opts.csv ?? DEMO_ABLATION_CSV, { theme: 'nature' });
      svgArtifact = viz.svg;
      summaryParts.push(`实验制图：${viz.captionZh}`);
      steps.push({
        index: idx++,
        phase: 'observation',
        tool,
        title: '图表生成完成',
        detail: viz.captionZh,
        passed: true,
      });
    } else if (tool === 'writing_audit') {
      steps.push({
        index: idx++,
        phase: 'tool_call',
        tool,
        title: '调用 writing_audit',
        detail: '检查论文结构与引用规范',
      });
      const audit = auditWritingDraft(goal);
      const line = `写作自查：结构得分 ${audit.score}/100，检测到 ${audit.citationCount} 处引用。`;
      summaryParts.push(line);
      steps.push({ index: idx++, phase: 'observation', tool, title: '写作检查结果', detail: line, passed: true });
    }
  }

  const evidenceSnippets: EvidenceSnippet[] = lastRagHits.slice(0, 6).map((h) => ({
    paperId: h.chunk.paperId,
    page: h.chunk.pageStart,
    section: h.chunk.section,
    text: h.chunk.text,
    score: h.score,
  }));

  const systemPrompt = buildGroundedSystemPrompt(
    goal,
    recalledAntibodies,
    evidenceSnippets,
    summaryParts,
  );

  const finalAnswer = summaryParts.join('\n');
  steps.push({
    index: idx,
    phase: 'answer',
    title: '输出最终结论',
    detail: finalAnswer,
    passed: true,
  });

  return {
    goal,
    plannedTools,
    recalledAntibodies,
    distilledAntibody,
    steps,
    finalAnswer,
    svgArtifact,
    groundednessScore,
    unverifiedNumbers,
    evidenceSnippets,
    ragHits: lastRagHits,
    systemPrompt,
  };
}
