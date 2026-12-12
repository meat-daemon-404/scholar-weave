import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import {
  DEMO_ABLATION_CSV,
  DEMO_GRAPH_PAPERS,
  DEMO_PAPER_V1,
  DEMO_PAPER_V7,
  answerQuestionFromCorpus,
  buildCitationGraph,
  comparePaperVersions,
  extractOutlineTree,
  findShortestCitationPath,
  generateGroundedSurvey,
  hierarchicalChunk,
  planOcrPages,
  runResearchAgent,
  runVizCopilot,
  verifyClaimAgainstSources,
} from '../src/index';

describe('National Finals End-to-End Benchmarks (4 Official Scenarios)', () => {
  it('benchmarks version dedup, OCR planning, 541-page textbook chunking, hallucination blocking, and PageRank graph', () => {
    const t1 = performance.now();
    const dedup = comparePaperVersions(DEMO_PAPER_V1, DEMO_PAPER_V7);
    const dedupMs = Number((performance.now() - t1).toFixed(2));
    expect(dedup.isSameWork).toBe(true);
    expect(dedup.recommendedKeepId).toBe(DEMO_PAPER_V7.id);

    const syntheticScanned = Array.from({ length: 15 }, (_, idx) => ({
      num: idx + 1,
      text:
        idx === 0 || idx === 1 || idx === 3 || idx === 7
          ? ''
          : `Page ${idx + 1} native text with Transformer attention equations and BLEU scores.`,
    }));
    const t2 = performance.now();
    const ocrPlan = planOcrPages(syntheticScanned, { maxPages: 6 });
    const ocrMs = Number((performance.now() - t2).toFixed(2));
    expect(ocrPlan.map((p) => p.page)).toEqual([1, 2, 4, 8]);

    const textbook541 = Array.from({ length: 541 }, (_, i) => {
      const ch = Math.floor(i / 28) + 1;
      const sec = (i % 6) + 1;
      return [
        i % 28 === 0 ? `Chapter ${ch} Deep Learning Foundations` : '',
        `${ch}.${sec} Section Topic ${i + 1}`,
        `Page ${i + 1}/541 covers gradient descent, attention, residual layers, and diffusion loss L(theta) = E[||eps - eps_theta||^2].`,
        `Figure ${i + 1}: Architecture view of layer ${sec}.`,
      ]
        .filter(Boolean)
        .join('\n');
    }).join('\f');

    const t3 = performance.now();
    const chunks541 = hierarchicalChunk('udl-541-full', textbook541, { maxChunkChars: 650 });
    const outline541 = extractOutlineTree(textbook541);
    const textbookMs = Number((performance.now() - t3).toFixed(2));
    expect(chunks541.length).toBeGreaterThanOrEqual(541);
    expect(outline541.length).toBeGreaterThanOrEqual(541);

    const chunksV7 = hierarchicalChunk(DEMO_PAPER_V7.id, DEMO_PAPER_V7.text);
    const qa = answerQuestionFromCorpus(chunksV7, 'Transformer BLEU score on WMT 2014 English-to-German');
    const fabricated = [
      'Our model achieves 99.7 BLEU using 512 TPUs.',
      'Training took 842 hours on 64 H100 GPUs.',
      'The vocabulary size is 912345 tokens.',
      'Perplexity dropped to 0.0012 on ImageNet.',
      'Transformer uses 128 encoder layers and 77.9 BLEU.',
    ];
    const t4 = performance.now();
    const blockedCount = fabricated.filter(
      (c) => verifyClaimAgainstSources(c, qa.hits).unverifiedNumbers.length > 0,
    ).length;
    const grounded = verifyClaimAgainstSources('The big Transformer achieves 28.4 BLEU on WMT 2014.', qa.hits);
    const verifyMs = Number((performance.now() - t4).toFixed(2));
    expect(blockedCount).toBe(5);
    expect(grounded.verdict).toBe('grounded');

    const t5 = performance.now();
    const graph = buildCitationGraph(DEMO_GRAPH_PAPERS);
    const path = findShortestCitationPath(graph, graph.nodes[0]!.id, graph.nodes[graph.nodes.length - 1]!.id);
    const survey = generateGroundedSurvey(graph);
    const viz = runVizCopilot(DEMO_ABLATION_CSV, { theme: 'nature', chartKind: 'scatter', xCol: 'Params_M', yCol: 'BLEU' });
    const agent = runResearchAgent('把 v1 和 v7 去重对比，查 BLEU 分数，画散点图并分析后续方向');
    const fullLoopMs = Number((performance.now() - t5).toFixed(2));

    expect(graph.communities.length).toBeGreaterThanOrEqual(2);
    expect(survey.citationKeys.length).toBeGreaterThanOrEqual(5);
    expect(viz.rSquared).toBeDefined();
    expect(agent.systemPrompt).toContain('<immune_memory>');

    console.log(
      JSON.stringify(
        {
          dedupMs,
          dedupSimilarity: dedup.textSimilarity,
          ocrMs,
          ocrSelectedPages: ocrPlan.map((p) => p.page),
          textbook541Ms: textbookMs,
          textbook541Chunks: chunks541.length,
          textbook541OutlineNodes: outline541.length,
          verifyMs,
          fabricatedBlocked: `${blockedCount}/${fabricated.length}`,
          fullLoopMs,
          graphNodes: graph.nodes.length,
          graphEdges: graph.edges.length,
          communities: graph.communities.length,
          shortestPathHops: path ? path.length - 1 : null,
          rSquared: viz.rSquared,
        },
        null,
        2,
      ),
    );
  });
});
