/**
 * 因果免疫记忆模块（融合自 agent-immune）：
 * 在科研 Agent 执行任务前检索历史避坑规则（<immune_memory>），
 * 并在校验拦截失败后自动蒸馏「触发词 → 忌 → 宜」新抗体，防止 Agent 重复踩坑。
 */

import { tokenizeForSearch } from './rag-verify';

export interface ResearchAntibody {
  id: string;
  triggers: string[];
  scope?: string;
  avoid: string;
  prescription: string;
  hits: number;
  rubricScore: number;
  source: 'seed' | 'distilled';
}

export const SEED_RESEARCH_ANTIBODIES: ResearchAntibody[] = [
  {
    id: 'imm-hallucination-num',
    triggers: ['99.7', 'bleu', 'tpu', '数字', '指标', '核验', '幻觉'],
    avoid: '直接输出或采信未在原文片段中出现过的实验数值',
    prescription: '先调用 check_citation_claim 对照检索片段核验全部数字，未命中一律标红拦截',
    hits: 6,
    rubricScore: 95,
    source: 'seed',
  },
  {
    id: 'imm-arxiv-version-dedup',
    triggers: ['v1', 'v7', '去重', 'arxiv', '版本', '对比'],
    avoid: '将同源不同版本号的 arXiv 论文重复切块入库，导致检索结果冗余打架',
    prescription: '先解析基础 arXiv 编号并做段落 3-gram 对比，默认保留最新修订版',
    hits: 5,
    rubricScore: 93,
    source: 'seed',
  },
  {
    id: 'imm-ocr-sparse-pages',
    triggers: ['ocr', '扫描', '图片', '页码'],
    avoid: '对已有完整文字层的 PDF 页面盲目执行全本 OCR，浪费本地算力',
    prescription: '仅对缺少可靠文字层的页面启动本地 Tesseract OCR',
    hits: 4,
    rubricScore: 91,
    source: 'seed',
  },
];

/** 执行前召回匹配的免疫抗体 */
export function recallImmuneMemory(
  goal: string,
  library: ResearchAntibody[] = SEED_RESEARCH_ANTIBODIES,
  topK = 2,
): ResearchAntibody[] {
  const goalLower = String(goal || '').toLowerCase();
  const goalTokens = new Set(tokenizeForSearch(goalLower));

  const scored = library
    .map((ab) => {
      let score = 0;
      for (const trig of ab.triggers) {
        const t = trig.toLowerCase();
        if (goalLower.includes(t) || goalTokens.has(t)) score += 1;
      }
      return { ab, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || b.ab.hits - a.ab.hits);

  return scored.slice(0, topK).map((s) => s.ab);
}

/** 当反思门禁拦截到错误/幻觉时，自动蒸馏一条新抗体（防重复踩坑） */
export function distillResearchAntibody(
  goal: string,
  unverifiedItems: string[],
  library: ResearchAntibody[],
): { antibody: ResearchAntibody; isNew: boolean } {
  const tokens = tokenizeForSearch(goal).slice(0, 4);
  const triggers = Array.from(new Set([...unverifiedItems.map((x) => x.toLowerCase()), ...tokens]));
  const existing = library.find((ab) =>
    unverifiedItems.some((u) => ab.triggers.includes(u.toLowerCase())),
  );
  if (existing) {
    return {
      antibody: { ...existing, hits: existing.hits + 1 },
      isNew: false,
    };
  }
  return {
    antibody: {
      id: `imm-distilled-${Date.now()}`,
      triggers,
      avoid: `在缺乏原文片段支撑时直接采信数值 [${unverifiedItems.join(', ')}]`,
      prescription: '强制先检索原文片段并执行 verify_claim 校验，未命中数字必须拒答或剔除',
      hits: 1,
      rubricScore: 88,
      source: 'distilled',
    },
    isNew: true,
  };
}
