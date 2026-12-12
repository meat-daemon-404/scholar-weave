import { describe, expect, it } from 'vitest';
import {
  AGENT_TOOLS_OPENAI_SCHEMA,
  AGENT_TOOL_CATALOG,
  DEMO_ABLATION_CSV,
  DEMO_ARXIV_CANDIDATES,
  DEMO_BILINGUAL_PAIRS,
  DEMO_GRAPH_PAPERS,
  DEMO_PAPER_V1,
  DEMO_PAPER_V7,
  DEMO_SCANNED_PAGES,
  DEMO_TEXTBOOK_EXCERPT,
  answerQuestionFromCorpus,
  auditWritingDraft,
  buildBidirectionalIndex,
  buildChunkSearchIndex,
  buildCitationGraph,
  comparePaperVersions,
  computePaperFingerprint,
  detectMath,
  extractFiguresAndTables,
  extractOutlineTree,
  extractPaperMetadata,
  extractPremiseClaims,
  findDuplicateInLibrary,
  findShortestCitationPath,
  formatAcademicCitation,
  generateGroundedSurvey,
  generateLatexTable,
  hierarchicalChunk,
  locateLine,
  orderLines,
  parseCsvDataset,
  planAgentTools,
  planOcrPages,
  renderMermaidFlowchartSvg,
  runVizCopilot,
  runResearchAgent,
  scoreArxivRecommendations,
  searchChunks,
  searchChunksIndexed,
  tokenizeForSearch,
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
    const viz = runVizCopilot(DEMO_ABLATION_CSV, { theme: 'nature', yCol: 'BLEU', xCol: 'Params_M', chartKind: 'scatter' });
    expect(viz.svg).toContain('<svg');
    expect(viz.svg).toContain('R²');
    expect(viz.rSquared).toBeDefined();
    expect(viz.tikz).toContain('\\begin{tikzpicture}');
    expect(viz.latexTable).toContain('\\toprule');
    expect(viz.mermaid).toBe('');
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

  it('detects hallucinated citation bracket numbers while preserving backwards compatibility', () => {
    const chunks = hierarchicalChunk(DEMO_PAPER_V7.id, DEMO_PAPER_V7.text);
    const hits = searchChunks(chunks, 'Transformer attention recurrence convolutions', { topK: 4 });
    expect(hits.length).toBeGreaterThan(0);

    // Valid citations [1, 2] present in Abstract chunk
    const validClaim = verifyClaimAgainstSources(
      'We propose the Transformer architecture based solely on attention mechanisms, dispensing with recurrence and convolutions entirely [1, 2].',
      hits,
    );
    expect(validClaim.verdict).toBe('grounded');
    expect(validClaim.unverifiedNumbers).toEqual([]);
    expect(validClaim.unverifiedCitations).toEqual([]);
    expect(validClaim.supportedSentences).toBe(1);
    expect(validClaim.totalSentences).toBe(1);

    // Hallucinated out-of-bounds [99] and missing single-digit [7]
    const fakeCite = verifyClaimAgainstSources(
      'We propose the Transformer architecture based solely on attention mechanisms [1, 7, 99].',
      hits,
    );
    expect(fakeCite.unverifiedCitations).toEqual(['[7]', '[99]']);
    expect(fakeCite.unverifiedNumbers).toContain('99');
    expect(fakeCite.verdict).not.toBe('grounded');

    // Citation range expansion [1-3] and explicit maxKnownRef override
    const rangeCheck = verifyClaimAgainstSources(
      'Recurrent neural networks and attention mechanisms are established in sequence modeling [1-3, 13].',
      hits,
      { maxKnownRef: 10 },
    );
    expect(rangeCheck.unverifiedCitations).toContain('[13]');

    // Non-citation brackets ([证据 1 · P.1], [E1], [P.4 · Experiments], [2024]) are ignored
    const nonRefBrackets = verifyClaimAgainstSources(
      '[证据 1 · P.1] [E1] [P.4 · Experiments] Transformer dispenses with recurrence and convolutions entirely [2024].',
      hits,
    );
    expect(nonRefBrackets.unverifiedCitations).toEqual([]);
  });

  it('extracts deterministic paper metadata and valid BibTeX across English, fallback, and CJK inputs', () => {
    const uploadedHeaderText = [
      'arXiv:1706.03762v7 [cs.CL] 2 Aug 2023',
      'Attention Is All You Need',
      'Ashish Vaswani1*, Noam Shazeer1, Niki Parmar2, and Jakob Uszkoreit1',
      '1Google Brain, 2Google Research',
      'avaswani@google.com',
      'Abstract',
      'The dominant sequence transduction models are based on complex recurrent neural networks.',
    ].join('\n');

    const meta = extractPaperMetadata(uploadedHeaderText);
    expect(meta.title).toBe('Attention Is All You Need');
    expect(meta.authors).toEqual([
      'Ashish Vaswani',
      'Noam Shazeer',
      'Niki Parmar',
      'Jakob Uszkoreit',
    ]);
    expect(meta.arxivId).toBe('1706.03762');
    expect(meta.year).toBe(2023);
    expect(meta.bibtex).toContain('@article{vaswani2023attention,');
    expect(meta.bibtex).toContain(
      'author = {Ashish Vaswani and Noam Shazeer and Niki Parmar and Jakob Uszkoreit}',
    );
    expect(meta.bibtex).toContain('eprint = {1706.03762}');
    expect(meta.bibtex).toContain('archivePrefix = {arXiv}');

    // Body starting directly with Abstract uses fallbackTitle & derives year 2017 from 1706.03762v7
    const demoMeta = extractPaperMetadata(
      DEMO_PAPER_V7.text,
      `${DEMO_PAPER_V7.title}.pdf`,
      DEMO_PAPER_V7.arxivId,
    );
    expect(demoMeta.title).toBe('Attention Is All You Need');
    expect(demoMeta.arxivId).toBe('1706.03762');
    expect(demoMeta.year).toBe(2017);
    expect(demoMeta.bibtex).toContain('@article{attention2017,');
    expect(demoMeta.bibtex).toContain('year = {2017}');

    // CJK paper without arXiv ID produces @misc BibTeX with escaped braces
    const cjkPaper = [
      '标题：基于稀疏自注意力机制的衍射光学神经网络 {DONN}',
      '作者：陈立、王宇、孙哲',
      '清华大学精密仪器系 2025',
      '摘要',
      '本文提出一种面向高分辨率光学计算的稀疏注意力架构。',
    ].join('\n');
    const cjkMeta = extractPaperMetadata(cjkPaper);
    expect(cjkMeta.title).toBe('基于稀疏自注意力机制的衍射光学神经网络 {DONN}');
    expect(cjkMeta.authors).toEqual(['陈立', '王宇', '孙哲']);
    expect(cjkMeta.year).toBe(2025);
    expect(cjkMeta.arxivId).toBeUndefined();
    expect(cjkMeta.bibtex).toContain('@misc{donn2025,');
    expect(cjkMeta.bibtex).toContain('author = {陈立 and 王宇 and 孙哲}');
    expect(cjkMeta.bibtex).toContain('\\{DONN\\}');
  });

  it('exports valid OpenAI function-calling tool schemas derived 1:1 from AGENT_TOOL_CATALOG', () => {
    expect(AGENT_TOOLS_OPENAI_SCHEMA.length).toBe(AGENT_TOOL_CATALOG.length);
    const validPropTypes = new Set(['string', 'number', 'integer', 'boolean', 'array', 'object']);

    for (let i = 0; i < AGENT_TOOL_CATALOG.length; i++) {
      const catalogItem = AGENT_TOOL_CATALOG[i]!;
      const schemaItem = AGENT_TOOLS_OPENAI_SCHEMA[i]!;
      expect(schemaItem.type).toBe('function');
      expect(schemaItem.function.name).toBe(catalogItem.name);
      expect(schemaItem.function.description).toBe(catalogItem.description);

      const params = schemaItem.function.parameters;
      expect(params.type).toBe('object');
      expect(params.additionalProperties).toBe(false);
      const propKeys = Object.keys(params.properties);
      expect(propKeys.length).toBeGreaterThan(0);

      for (const reqKey of params.required) {
        expect(params.properties[reqKey]).toBeDefined();
      }
      for (const prop of Object.values(params.properties)) {
        expect(validPropTypes.has(prop.type)).toBe(true);
        expect(prop.description.length).toBeGreaterThan(0);
        if (prop.type === 'array') {
          expect(prop.items).toBeDefined();
        }
      }
    }
  });

  it('handles edge cases cleanly: empty inputs and CJK retrieval & agent reflection', () => {
    // Empty inputs
    expect(tokenizeForSearch('')).toEqual([]);
    expect(searchChunks([], 'Transformer')).toEqual([]);
    expect(hierarchicalChunk('empty-doc', '')).toEqual([]);
    expect(locateLine([], 'attention')).toBeNull();
    expect(planAgentTools('')).toEqual(['rag_qa', 'verify_claim']);

    const emptyVerify = verifyClaimAgainstSources('   ', []);
    expect(emptyVerify.verdict).toBe('unverified');
    expect(emptyVerify.groundednessScore).toBe(0);
    expect(emptyVerify.unverifiedNumbers).toEqual([]);
    expect(emptyVerify.unverifiedCitations).toEqual([]);

    const emptyQa = answerQuestionFromCorpus([], '');
    expect(emptyQa.refusedDueToInsufficientEvidence).toBe(true);
    expect(emptyQa.audit.unverifiedCitations).toEqual([]);

    const emptyMeta = extractPaperMetadata('');
    expect(emptyMeta.title).toBe('Untitled Paper');
    expect(emptyMeta.authors).toEqual([]);
    expect(emptyMeta.bibtex).toContain('@misc{untitled');
    expect(emptyMeta.bibtex).toContain('author = {Unknown Author}');

    // Pure CJK & mixed CJK-English queries + agent reflection on fake citation [99]
    const zhDoc = DEMO_BILINGUAL_PAIRS.zh.join('\n\n');
    const zhChunks = hierarchicalChunk('zh-transformer', zhDoc);
    const zhQa = answerQuestionFromCorpus(zhChunks, '注意力机制在英德翻译上取得多少 BLEU？');
    expect(zhQa.refusedDueToInsufficientEvidence).toBe(false);
    expect(zhQa.hits.length).toBeGreaterThan(0);
    expect(zhQa.answer).toContain('28.4');

    const agentWithFakeRef = runResearchAgent('请查询注意力机制的翻译指标', {
      customChunks: zhChunks,
      claimToVerify: '模型在英德翻译取得 28.4 BLEU [99]。',
    });
    const reflection = agentWithFakeRef.steps.find((s) => s.phase === 'reflection');
    expect(reflection?.passed).toBe(false);
    expect(reflection?.detail).toContain('[99]');
    expect(agentWithFakeRef.distilledAntibody).toBeDefined();
  });

  it('formats extracted paper metadata into BibTeX, APA 7th, and IEEE academic citations', () => {
    const headerText = [
      'arXiv:1706.03762v7 [cs.CL] 2 Aug 2023',
      'Attention Is All You Need',
      'Ashish Vaswani1*, Noam Shazeer1, Niki Parmar2, and Jakob Uszkoreit1',
      '1Google Brain, 2Google Research',
      'Abstract',
      'The dominant sequence transduction models are based on complex recurrent neural networks.',
    ].join('\n');
    const meta = extractPaperMetadata(headerText);

    const bibtex = formatAcademicCitation(meta, 'bibtex');
    expect(bibtex).toBe(meta.bibtex);
    expect(bibtex).toContain('@article{vaswani2023attention,');

    const apa = formatAcademicCitation(meta, 'apa');
    expect(apa).toBe(
      'Vaswani, A., Shazeer, N., Parmar, N., & Uszkoreit, J. (2023). Attention Is All You Need. arXiv:1706.03762. https://arxiv.org/abs/1706.03762',
    );

    const ieee = formatAcademicCitation(meta, 'ieee');
    expect(ieee).toBe(
      'A. Vaswani, N. Shazeer, N. Parmar, and J. Uszkoreit, "Attention Is All You Need," arXiv preprint arXiv:1706.03762, 2023.',
    );

    // > 6 authors triggers IEEE "et al." while APA lists up to 20 with "&"
    const sevenAuthorsMeta = {
      title: 'Scaling Laws for Neural Language Models.',
      authors: [
        'Jared Kaplan',
        'Sam McCandlish',
        'Tom Henighan',
        'Tom B. Brown',
        'Benjamin Chess',
        'Rewon Child',
        'Scott Gray',
      ],
      year: 2020,
      arxivId: '2001.08361v1',
    };
    expect(formatAcademicCitation(sevenAuthorsMeta, 'ieee')).toBe(
      'J. Kaplan, et al., "Scaling Laws for Neural Language Models," arXiv preprint arXiv:2001.08361, 2020.',
    );
    expect(formatAcademicCitation(sevenAuthorsMeta, 'apa')).toContain(
      'Kaplan, J., McCandlish, S., Henighan, T., Brown, T. B., Chess, B., Child, R., & Gray, S. (2020).',
    );
    expect(formatAcademicCitation(sevenAuthorsMeta, 'bibtex')).toContain(
      '@article{kaplan2020scaling,',
    );

    // CJK & empty-author edge cases
    const cjkMeta = {
      title: '基于稀疏自注意力的光学神经网络',
      authors: ['陈立', '王宇'],
      year: 2025,
    };
    expect(formatAcademicCitation(cjkMeta, 'apa')).toBe(
      '陈立, & 王宇. (2025). 基于稀疏自注意力的光学神经网络.',
    );
    expect(formatAcademicCitation(cjkMeta, 'ieee')).toBe(
      '陈立 and 王宇, "基于稀疏自注意力的光学神经网络," 2025.',
    );
    expect(formatAcademicCitation({ title: 'Untitled', authors: [], year: 2025 }, 'apa')).toBe(
      'Unknown Author. (2025). Untitled.',
    );
  });

  it('generates LaTeX booktabs table with optional bottom Mean ± SD summary row', () => {
    const dataset = parseCsvDataset(DEMO_ABLATION_CSV);

    // Default includeSummaryRow = true
    const defaultTable = generateLatexTable(dataset, 'Ablation Study');
    expect(defaultTable).toContain('\\toprule');
    expect(defaultTable).toContain('\\bottomrule');
    expect(defaultTable.match(/\\midrule/g)?.length).toBe(2);
    expect(defaultTable).toContain(
      '\\textbf{Mean $\\pm$ SD} & $26.92 \\pm 1.76$ & $102.40 \\pm 56.09$ & $74.80 \\pm 37.66$ \\\\',
    );

    // Opt-out via options object or 3rd argument
    const withoutSummary = generateLatexTable(dataset, 'Ablation Study', {
      includeSummaryRow: false,
    });
    expect(withoutSummary).toContain('\\toprule');
    expect(withoutSummary).toContain('\\bottomrule');
    expect(withoutSummary.match(/\\midrule/g)?.length).toBe(1);
    expect(withoutSummary).not.toContain('Mean $\\pm$ SD');

    const withoutSummaryOverload = generateLatexTable(dataset, {
      caption: 'Compact Table',
      includeSummaryRow: false,
    });
    expect(withoutSummaryOverload).toContain('\\caption{Compact Table}');
    expect(withoutSummaryOverload).not.toContain('Mean $\\pm$ SD');

    // runVizCopilot forwards includeSummaryRow (true by default)
    const vizDefault = runVizCopilot(DEMO_ABLATION_CSV);
    expect(vizDefault.latexTable).toContain('\\textbf{Mean $\\pm$ SD}');
    const vizNoSummary = runVizCopilot(DEMO_ABLATION_CSV, { includeSummaryRow: false });
    expect(vizNoSummary.latexTable).not.toContain('Mean $\\pm$ SD');
  });

  it('enforces numeric token boundaries (no substring false-negatives) and extracts dynamic premise claims', () => {
    const boundaryChunks = hierarchicalChunk(
      'boundary-doc',
      '5 Training\nOur big Transformer model achieves 28.4 BLEU with 128 attention channels in 1999 [1, 2].',
    );
    const hits = searchChunks(boundaryChunks, 'Transformer BLEU attention channels', { topK: 2 });
    expect(hits.length).toBeGreaterThan(0);

    // "28" must NOT match "28.4" or "128"
    const sub28 = verifyClaimAgainstSources(
      'Our big Transformer model achieves 28 BLEU.',
      hits,
    );
    expect(sub28.unverifiedNumbers).toContain('28');
    expect(sub28.verdict).not.toBe('grounded');

    // "99" must NOT match "1999"
    const sub99 = verifyClaimAgainstSources(
      'Our big Transformer model achieves 99 channels.',
      hits,
    );
    expect(sub99.unverifiedNumbers).toContain('99');
    expect(sub99.verdict).not.toBe('grounded');

    // Exact "28.4" and "128" and "[1]" DO match cleanly, including before sentence-final period
    const exactMatch = verifyClaimAgainstSources(
      'Our big Transformer model achieves 28.4 BLEU with 128 attention channels [1].',
      hits,
    );
    expect(exactMatch.unverifiedNumbers).toEqual([]);
    expect(exactMatch.unverifiedCitations).toEqual([]);
    expect(exactMatch.verdict).toBe('grounded');

    // Absent/out-of-range citation [7] lowers both groundednessScore (< 0.7) and verdict
    const badCite = verifyClaimAgainstSources(
      'Our big Transformer model achieves 28.4 BLEU [7].',
      hits,
    );
    expect(badCite.unverifiedCitations).toEqual(['[7]']);
    expect(badCite.groundednessScore).toBeLessThan(0.7);
    expect(badCite.verdict).not.toBe('grounded');

    // extractPremiseClaims flags numeric metrics & [n] citations dynamically without hardcoding
    expect(extractPremiseClaims('Training took 842 hours on 64 H100 GPUs')).toBe(
      'Training took 842 hours on 64 H100 GPUs',
    );
    expect(extractPremiseClaims('核验 99.7 BLEU 是否真实')).toBe('核验 99.7 BLEU 是否真实');
    expect(extractPremiseClaims('Does Transformer cite [99]?')).toBe(
      'Does Transformer cite [99]?',
    );
    expect(extractPremiseClaims('Compare Transformer vs Mamba complexity')).toBeUndefined();
    expect(extractPremiseClaims('Compare 1706.03762v1 and 1706.03762v7')).toBeUndefined();
    expect(extractPremiseClaims('Transformer BLEU score on WMT 2014')).toBeUndefined();
    expect(extractPremiseClaims('检索 2025 最新光学大模型 arXiv')).toBeUndefined();
    expect(extractPremiseClaims('   ')).toBeUndefined();
  });

  it('merges PDF.js same-row word fragments per column in orderLines using Y-bucket clustering', () => {
    const fragmentedTwoCol = [
      // Right column row 1 (y ~ 700, h = 12)
      { str: 'Attention', x: 395, y: 700.4, w: 55, h: 12 },
      { str: 'Multi-Head', x: 320, y: 700.0, w: 68, h: 12 },
      // Left column row 1 (y ~ 700, h = 12)
      { str: 'Dot-Product', x: 86, y: 699.8, w: 66, h: 12 },
      { str: 'Scaled', x: 40, y: 700.2, w: 40, h: 12 },
      // Left column row 2 (y ~ 676, h = 12)
      { str: 'softmax(QK^T).', x: 96, y: 676.1, w: 84, h: 12 },
      { str: 'Computes', x: 40, y: 676.0, w: 50, h: 12 },
      // Right column row 2 (y ~ 676, h = 12)
      { str: 'subspaces.', x: 382, y: 675.9, w: 60, h: 12 },
      { str: 'Parallel', x: 320, y: 676.2, w: 56, h: 12 },
    ];

    const ordered = orderLines(fragmentedTwoCol);
    expect(ordered.map((l) => l.str)).toEqual([
      'Scaled Dot-Product',
      'Computes softmax(QK^T).',
      'Multi-Head Attention',
      'Parallel subspaces.',
    ]);
  });

  it('prevents false positives on thousands separators (1,024), scientific notation (1e-12), and tensor shapes ([64, 128] / [0, 1])', () => {
    const sciChunks = hierarchicalChunk(
      'sci-doc',
      '3 Setup\nWe train with batch size 1,024, learning rate 1e-4, and convergence tolerance 10^{-12} over hidden dims [64, 128] [1, 2].',
    );
    const hits = searchChunks(sciChunks, 'batch size learning rate convergence tolerance', {
      topK: 2,
    });
    expect(hits.length).toBeGreaterThan(0);

    const claim =
      'We train with batch size 1024, learning rate 0.0001, and convergence tolerance 1e-12 over feature shape [64, 128] normalized to [0, 1] [1].';
    const res = verifyClaimAgainstSources(claim, hits);
    expect(res.unverifiedNumbers).toEqual([]);
    expect(res.unverifiedCitations).toEqual([]);
    expect(res.verdict).toBe('grounded');

    // Chinese dimension / interval prefixes are also excluded from citation brackets
    const zhShapeRes = verifyClaimAgainstSources(
      'We train with batch size 1,024，特征维度 [64, 128]，归一化区间 [1, 5] [2].',
      hits,
    );
    expect(zhShapeRes.unverifiedCitations).toEqual([]);
  });

  it('meets Plan-B scale SLAs: 400-para distinct dedup <5ms, 2k-chunk inverted search <1ms, 500p hint locateLine <1ms', () => {
    // 1. 400-paragraph unrelated papers dedup (< 5ms via 3-stage funnel, previously 13,847ms!)
    const wordsOpt = ['photon', 'diffraction', 'waveguide', 'resonator', 'metamaterial', 'laser'];
    const wordsBio = ['ribosome', 'transcription', 'polymerase', 'chromosome', 'mitochondria', 'rna'];
    const buildLongText = (vocab: string[]) =>
      Array.from(
        { length: 400 },
        (_, i) =>
          `${i + 1} Section\n` +
          Array.from({ length: 45 }, (__, j) => `${vocab[(i * 7 + j) % vocab.length]}_${(i + j) % 97}`).join(
            ' ',
          ),
      ).join('\n\n');

    const optText = buildLongText(wordsOpt);
    const bioText = buildLongText(wordsBio);
    const fpOpt = computePaperFingerprint('Photonic Waveguide Design', optText);
    const fpBio = computePaperFingerprint('Ribosome Transcription Kinetics', bioText);

    // Warm up JIT once then measure both arXiv-distinct and non-arXiv fingerprint funnel
    comparePaperVersions(
      { id: 'w1', title: 'Photonic Waveguide Design', text: optText, fingerprint: fpOpt },
      { id: 'w2', title: 'Ribosome Transcription Kinetics', text: bioText, fingerprint: fpBio },
    );
    const tDedup0 = performance.now();
    const distinctDiff = comparePaperVersions(
      { id: 'opt-doc', title: 'Photonic Waveguide Design', text: optText, fingerprint: fpOpt },
      { id: 'bio-doc', title: 'Ribosome Transcription Kinetics', text: bioText, fingerprint: fpBio },
    );
    const dedupElapsedMs = performance.now() - tDedup0;
    expect(distinctDiff.isSameWork).toBe(false);
    expect(distinctDiff.hunks).toEqual([]);
    expect(dedupElapsedMs).toBeLessThan(5);

    // 2. 2,000-chunk pre-built inverted index search (< 1ms)
    const chunks2k = Array.from({ length: 2000 }, (_, idx) => ({
      id: `c-${idx}`,
      paperId: `paper-${idx % 20}`,
      chapter: `Chapter ${(idx % 12) + 1}`,
      section: `${(idx % 12) + 1}.1 Architecture`,
      pageStart: (idx % 40) + 1,
      pageEnd: (idx % 40) + 1,
      chunkIndex: idx,
      text:
        idx === 1432
          ? 'Scaled dot-product attention achieves 28.4 BLEU with holographic diffractive optical layers.'
          : `Background discussion on neural optimization and matrix factorization block ${idx}.`,
      hasMath: false,
    }));
    const searchIdx = buildChunkSearchIndex(chunks2k);
    // Warm up once, then average 10 indexed queries
    searchChunksIndexed(searchIdx, 'holographic diffractive BLEU', 5);
    const tIdx0 = performance.now();
    let hitsIndexed = searchChunksIndexed(searchIdx, 'holographic diffractive BLEU', 5);
    for (let r = 0; r < 9; r++) {
      hitsIndexed = searchChunksIndexed(searchIdx, 'holographic diffractive BLEU', {
        topK: 5,
        paperIds: ['paper-12'],
      });
    }
    const avgIndexedSearchMs = (performance.now() - tIdx0) / 10;
    expect(hitsIndexed[0]?.chunk.id).toBe('c-1432');
    expect(avgIndexedSearchMs).toBeLessThan(1);

    // 3. 500-page locateLine with hintPage + multi-line snippet (< 1ms)
    const pages500 = Array.from({ length: 500 }, (_, idx) => ({
      num: idx + 1,
      text: `Page ${idx + 1} content`,
      lines: [
        { str: `Section ${idx + 1}.1 Experimental Setup`, x: 40, y: 740 },
        {
          str:
            idx === 411
              ? 'Our big Transformer model achieves 28.4 BLEU on WMT 2014.'
              : `Routine baseline prose on page ${idx + 1} with standard loss.`,
          x: 40,
          y: 710,
        },
      ],
    }));
    locateLine(pages500, 'Section 412.1 Experimental Setup\nOur big Transformer model achieves 28.4 BLEU', 412);
    const tLoc0 = performance.now();
    const located = locateLine(
      pages500,
      'Section 412.1 Experimental Setup\nOur big Transformer model achieves 28.4 BLEU',
      412,
    );
    const locateHintMs = performance.now() - tLoc0;
    expect(located?.page).toBe(412);
    expect(located?.matchType).toBe('exact');
    expect(locateHintMs).toBeLessThan(1);
  });
});
