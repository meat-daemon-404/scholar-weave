import { describe, expect, it } from 'vitest';
import {
  DEMO_ABLATION_CSV,
  DEMO_ARXIV_CANDIDATES,
  DEMO_GRAPH_PAPERS,
  DEMO_PAPER_V1,
  DEMO_PAPER_V7,
  DEMO_SCANNED_PAGES,
  DEMO_TEXTBOOK_EXCERPT,
  answerQuestionFromCorpus,
  auditWritingDraft,
  buildBidirectionalIndex,
  buildCitationGraph,
  comparePaperVersions,
  detectMath,
  extractFiguresAndTables,
  extractOutlineTree,
  findDuplicateInLibrary,
  findShortestCitationPath,
  generateGroundedSurvey,
  hierarchicalChunk,
  locateLine,
  orderLines,
  planOcrPages,
  renderMermaidFlowchartSvg,
  runVizCopilot,
  runResearchAgent,
  scoreArxivRecommendations,
  verifyClaimAgainstSources,
} from '../src/index';

describe('research-engine: id=10040 core modules', () => {
  it('detects semantic duplicate between 1706.03762v1 and v7 and recommends keeping v7', () => {
    const diff = comparePaperVersions(DEMO_PAPER_V1, DEMO_PAPER_V7);
    expect(diff.isSameWork).toBe(true);
    expect(diff.reason).toBe('arxiv_base_match');
    expect(diff.baseArxivId).toBe('1706.03762');
    expect(diff.recommendedKeepId).toBe(DEMO_PAPER_V7.id);
    expect(diff.summary.addedParagraphs).toBeGreaterThanOrEqual(1);
    expect(diff.summary.modifiedParagraphs).toBeGreaterThanOrEqual(1);
  });

  it('orders double-column lines left-column top-to-bottom then right-column', () => {
    const lines = [
      { str: 'R1', x: 320, y: 700, w: 180 },
      { str: 'L1', x: 40, y: 700, w: 180 },
      { str: 'R2', x: 320, y: 660, w: 180 },
      { str: 'L2', x: 40, y: 660, w: 180 },
      { str: 'R3', x: 320, y: 620, w: 180 },
      { str: 'L3', x: 40, y: 620, w: 180 },
    ];
    const ordered = orderLines(lines);
    expect(ordered.map((l) => l.str)).toEqual(['L1', 'L2', 'L3', 'R1', 'R2', 'R3']);
  });

  it('detects math lines and plans OCR only for first/sparse pages', () => {
    expect(detectMath('∑_{i=1}^n α_i ≥ 0')).toBe(true);
    expect(detectMath('This is normal academic prose.')).toBe(false);
    const plan = planOcrPages(DEMO_SCANNED_PAGES);
    expect(plan.map((p) => p.page)).toEqual([1, 2, 4]);
  });

  it('chunks long textbook hierarchically with chapter/section/page anchors', () => {
    const chunks = hierarchicalChunk('udl-book', DEMO_TEXTBOOK_EXCERPT, { maxChunkChars: 300 });
    expect(chunks.length).toBeGreaterThanOrEqual(3);
    expect(chunks[0]?.chapter).toContain('Chapter 12');
    expect(chunks[0]?.pageStart).toBe(1);
    expect(chunks.some((c) => c.chapter.includes('Chapter 15') && c.pageStart === 3)).toBe(true);
  });

  it('performs anti-hallucination RAG Q&A with LCS line provenance and catches fabricated numbers', () => {
    const chunks = hierarchicalChunk(DEMO_PAPER_V7.id, DEMO_PAPER_V7.text);
    const qa = answerQuestionFromCorpus(chunks, 'Transformer achieves how many BLEU on WMT 2014 English-to-German?');
    expect(qa.refusedDueToInsufficientEvidence).toBe(false);
    expect(qa.hits.length).toBeGreaterThan(0);
    expect(qa.audit.verdict).toBe('grounded');

    const fabricated = verifyClaimAgainstSources(
      'Our model achieves 99.7 BLEU using 512 TPUs.',
      qa.hits,
    );
    expect(fabricated.unverifiedNumbers).toContain('99.7');
    expect(fabricated.verdict).not.toBe('grounded');

    const located = locateLine(
      [{ num: 4, text: '', lines: [{ str: 'Our big Transformer model achieves 28.4 BLEU on WMT 2014.', x: 0, y: 0 }] }],
      '28.4 BLEU on WMT 2014',
    );
    expect(located?.page).toBe(4);
    expect(located?.matchType).toBe('exact');
  });

  it('builds bidirectional [n] <-> References index', () => {
    const idx = buildBidirectionalIndex(DEMO_PAPER_V7.text);
    expect(idx.references.length).toBe(4);
    expect(idx.byRefNum[1]?.length).toBeGreaterThanOrEqual(1);
    expect(idx.byRefNum[13]?.length).toBeGreaterThanOrEqual(1);
    expect(idx.unresolvedNums).toEqual([]);
  });

  it('builds citation graph with Swanson Future Work bridges and scores arXiv recommendations', () => {
    const graph = buildCitationGraph(DEMO_GRAPH_PAPERS);
    expect(graph.nodes.length).toBe(22);
    expect(graph.edges.length).toBeGreaterThanOrEqual(20);
    expect(graph.futureWorkBridges.length).toBeGreaterThanOrEqual(1);
    expect(graph.communities.length).toBeGreaterThanOrEqual(2);
    expect(graph.nodes.every((n) => n.pageRank > 0)).toBe(true);

    const path = findShortestCitationPath(graph, graph.nodes[0]!.id, graph.nodes[1]!.id);
    expect(Array.isArray(path) || path === null).toBe(true);

    const survey = generateGroundedSurvey(graph);
    expect(survey.markdown).toContain('## 1. 研究脉络与核心枢纽');
    expect(survey.citationKeys.length).toBeGreaterThanOrEqual(3);

    const recs = scoreArxivRecommendations(DEMO_ARXIV_CANDIDATES, {
      query: 'optical transformer attention',
      major: '光电信息科学与工程',
      courseTopics: ['物理光学', '机器学习'],
    });
    expect(recs[0]?.arxivId).toBe('2502.11402');
  });

  it('generates SVG, TikZ, Mermaid and deterministic stats from CSV and audits writing draft', () => {
    const viz = runVizCopilot(DEMO_ABLATION_CSV, { theme: 'nature', yCol: 'BLEU', chartKind: 'scatter' });
    expect(viz.svg).toContain('<svg');
    expect(viz.svg).toContain('R²');
    expect(viz.rSquared).toBeDefined();
    expect(viz.tikz).toContain('\\begin{tikzpicture}');
    expect(viz.latexTable).toContain('\\toprule');
    expect(viz.mermaid).toContain('xychart-beta');
    expect(viz.captionZh).toContain('29.1');

    const radarViz = runVizCopilot(DEMO_ABLATION_CSV, { theme: 'ieee', chartKind: 'radar' });
    expect(radarViz.svg).toContain('<svg');

    const flowSvg = renderMermaidFlowchartSvg('flowchart LR\nA[PDF] --> B[RAG]');
    expect(flowSvg).toContain('<svg');
    expect(flowSvg).toContain('PDF');

    const audit = auditWritingDraft('## 1. Introduction\nWe study attention [1].\n## 2. Methodology\nDetails [2].');
    expect(audit.matchedSections.length).toBe(2);
    expect(audit.citationCount).toBe(2);
  });

  it('extracts outline tree, figure/table captions, and finds duplicates in library', () => {
    const sample = [
      'Abstract\nWe introduce Transformer.\n1 Introduction\nDetails here.\n1.1 Background\nFigure 1: The Transformer model architecture.\f',
      '2 Experiments\nTable 1: BLEU scores on WMT 2014 English-to-German.\nReferences\n[1] Bahdanau et al.',
    ].join('');
    const outline = extractOutlineTree(sample);
    expect(outline.some((n) => n.title.includes('1 Introduction') && n.level === 1 && n.page === 1)).toBe(true);
    expect(outline.some((n) => n.title.includes('1.1 Background') && n.level === 2 && n.page === 1)).toBe(true);
    expect(outline.some((n) => n.title.includes('2 Experiments') && n.page === 2)).toBe(true);

    const captions = extractFiguresAndTables(sample);
    expect(captions.length).toBe(2);
    expect(captions[0]?.kind).toBe('figure');
    expect(captions[1]?.kind).toBe('table');
    expect(captions[1]?.page).toBe(2);

    const dup = findDuplicateInLibrary(DEMO_PAPER_V1, [DEMO_PAPER_V7]);
    expect(dup).not.toBeNull();
    expect(dup?.existingId).toBe(DEMO_PAPER_V7.id);
    expect(dup?.diff.recommendedKeepId).toBe(DEMO_PAPER_V7.id);
  });

  it('runs multi-step Research Agent loop with tool planning and anti-hallucination reflection', () => {
    const res = runResearchAgent('请帮我把 v1 和 v7 去重，查 Transformer 的 BLEU 分数，并画出消融实验图和后续研究方向');
    expect(res.plannedTools).toContain('dedup_versions');
    expect(res.plannedTools).toContain('viz_copilot');
    expect(res.plannedTools).toContain('citation_graph');
    expect(res.recalledAntibodies.length).toBeGreaterThanOrEqual(1);
    expect(res.steps.some((s) => s.phase === 'immune')).toBe(true);
    expect(res.steps.some((s) => s.phase === 'reflection')).toBe(true);
    expect(res.svgArtifact).toContain('<svg');
    expect(res.systemPrompt).toContain('<immune_memory>');
    expect(res.systemPrompt).toContain('<retrieved_evidence>');
    expect(res.evidenceSnippets.length).toBeGreaterThanOrEqual(1);
  });
});
