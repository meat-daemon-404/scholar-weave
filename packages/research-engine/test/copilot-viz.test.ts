import { describe, expect, it } from 'vitest';
import {
  auditWritingDraft,
  describeVizChart,
  planVizChart,
  prepareVizData,
  buildGroundedWritingOutline,
  renderMermaidFlowchartSvg,
  runVizCopilot,
} from '../src/copilot-viz';

const latency = 'Method,Latency_ms\nFast,10\nSlow,90';
const scoredDraft = '## 1. Introduction\n## 2. Methodology\n## 3. Results\n## 4. Conclusion\n';

describe('chart and writing copilot', () => {
  it('uses the actual metric, interprets latency and loss, and leaves unknown directions neutral', () => {
    const chart = runVizCopilot(latency, { yCol: 'BLEU' });
    expect(chart.svg).toContain('Latency_ms Comparison');
    const explicit = describeVizChart(planVizChart(prepareVizData(latency)), 'auto', 'explicit');
    expect(explicit.captionZh).toContain('最小值 10，最大值 90');
    expect(explicit.captionZh).toContain('时延（ms，原列 Latency_ms）');
    expect(chart.captionZh).toContain('Fast 的观测值最低（10');
    expect(chart.captionEn).toContain('mean=50');
    expect(chart.rSquared).toBeUndefined();
    expect(runVizCopilot(latency.replace('Latency_ms', 'validationLoss')).captionEn).toContain(
      'Fast: lowest',
    );
    expect(runVizCopilot(latency.replace('Latency_ms', 'Outcome')).captionEn).not.toMatch(
      /better|highest|lowest/,
    );
    expect(runVizCopilot(latency, { direction: 'higher' }).captionEn).toContain('Slow: highest');
  });

  it('retains categorical colors and identifies the population statistic', () => {
    const chart = runVizCopilot('Model,Time\nOne,10\nTwo,20\nThree,30');
    expect(chart.captionZh).toContain('总体标准差=8.165');
    expect(chart.captionEn).toContain('population SD=8.165');
    for (const i of [0, 1, 2])
      expect(chart.tikz).toContain(
        'fill=swSeries' + i + '] coordinates { (' + (i + 1) + ',' + (i + 1) * 10 + ') }',
      );
  });
  it('requires an explicit distinct numeric X and enough varying data to report a fit', () => {
    const data = 'Name,Dose,Accuracy\nA,1,50\nB,2,70\nC,3,90';
    expect(runVizCopilot(data, { chartKind: 'scatter', yCol: 'Accuracy' }).chartAvailable).toBe(
      false,
    );
    expect(
      runVizCopilot(data, { chartKind: 'scatter', yCol: 'Accuracy', xCol: 'Accuracy' }).regression,
    ).toBeUndefined();
    const plot = runVizCopilot(data, { chartKind: 'scatter', yCol: 'Accuracy', xCol: 'Dose' });
    expect(plot.regression).toMatchObject({ xCol: 'Dose', yCol: 'Accuracy', rSquared: 1 });
    expect(plot.svg).toContain('R²');
    expect(plot.tikz).toContain('only marks');
    expect(plot.tikz).toContain('(1,50) (2,70) (3,90)');
    expect(plot.tikz).toContain('dashed,color');
    expect(plot.mermaid).toBe('');
    expect(
      runVizCopilot(data.replace('3,90', '3,70').replace('1,50', '1,70'), {
        chartKind: 'scatter',
        yCol: 'Accuracy',
        xCol: 'Dose',
      }).rSquared,
    ).toBeUndefined();
  });

  it('shares a marker for exact repeats but fits every observation and keeps close pairs distinct', () => {
    const options = { chartKind: 'scatter', xCol: 'Dose', yCol: 'Gain' } as const;
    const csv = 'ID,Dose,Gain\nA,1,1\nB,1,1\nC,2,4\nD,3,3';
    const plot = runVizCopilot(csv, options);
    expect(plot.regression?.slope).toBeCloseTo(13 / 11, 10);
    expect(plot.svg).toContain('n = 2');
    expect(plot.svg.match(/<circle /g)).toHaveLength(3);
    expect(plot.tikz).toContain('(1,1) (1,1) (2,4) (3,3)');
    const close = runVizCopilot(csv.replace('B,1,1', 'B,1.000001,1'), options);
    expect(close.svg.match(/<circle /g)).toHaveLength(4);
    expect(close.svg).toContain('X = 1.000001');
    expect(close.svg).not.toContain('n = 2');
  });

  it('keeps column headings and quoted cells intact, and exports the selected geometry', () => {
    const data = 'Name,Gain_%,Loss,Score\n"A, 1 & 2",-2,6,4\nB,2,2,6';
    const line = runVizCopilot(data, { chartKind: 'line', includeSummaryRow: false });
    expect(line.dataset.rows[0]?.Name).toBe('A, 1 & 2');
    expect(line.latexTable).toContain('Gain\\_\\%');
    expect(line.latexTable).toContain('A, 1 \\& 2');
    expect(line.latexTable).not.toContain('Mean');
    expect(line.svg).toContain('<path');
    expect(line.tikz).not.toContain('ybar');
    expect(line.mermaid).toContain('line [-2, 2]');
    expect(line.mermaid).toContain('-2 --> 2');
    expect(runVizCopilot(data).tikz).toContain('ybar');
    const radar = runVizCopilot(data, { chartKind: 'radar' });
    expect(radar.svg).toContain('<polygon');
    expect(radar.tikz).toContain('-- cycle');
    expect(radar.mermaid).toBe('');
    expect(radar.captionEn).toContain('min–max normalized');
    expect(runVizCopilot(latency, { chartKind: 'radar' }).chartAvailable).toBe(false);
    expect(renderMermaidFlowchartSvg('flowchart TD\nA[One] --> B[Two]')).toContain('x1="200"');
    expect(renderMermaidFlowchartSvg('flowchart TD\nA -.-> B')).not.toContain('<marker');
  });

  it('routes a direct jump and a self edge outside intermediate nodes', () => {
    for (const dir of ['LR', 'TD']) {
      const svg = renderMermaidFlowchartSvg('flowchart ' + dir + '\nA-->B\nB-->C\nA-->C\nA-->A');
      expect(svg.match(/<path [^>]*marker-end=/g)).toHaveLength(2);
    }
  });

  it('caps a nearly complete bibliography with an unresolved entry', () => {
    const titles = Array.from({ length: 50 }, (_, i) => 'Orchard ' + i);
    const refs = titles.map((_, i) => '[' + (i + 1) + ']');
    const draft =
      scoredDraft +
      refs.join(' ') +
      ' [999]\n## References\n' +
      titles.map((t, i) => refs[i] + ' ' + t).join('\n');
    expect(auditWritingDraft(draft, titles).score).toBeLessThan(100);
  });

  it('resolves bibliography entries against the real library without crediting repeated placeholders', () => {
    const fake = auditWritingDraft(
      scoredDraft + '[999] [999] [999] [999] [999]\n## References\n[999] Placeholder',
    );
    expect(fake.score).toBe(75);
    expect(fake.unresolvedCitations).toEqual([999]);
    expect(fake.validCitationCount).toBe(0);
    const linked = auditWritingDraft(
      scoredDraft + 'Evidence [1].\n\n## References\n[1] Orchard Irrigation (2024)',
      ['Orchard Irrigation'],
    );
    expect(linked.score).toBe(100);
    expect(linked.validCitationCount).toBe(1);
    expect(
      auditWritingDraft(
        scoredDraft + 'Evidence [1].\n## References\n[1] Orchard Irrigation\n[1] Duplicate',
        ['Orchard Irrigation'],
      ).score,
    ).toBe(75);
  });

  it('keeps a PDF citation bound to its exact bytes even when another title matches', () => {
    const a = { title: 'Same Title', sha256: 'a'.repeat(64) };
    const b = { title: 'Same Title', sha256: 'a'.repeat(63) + 'b' };
    const draft = 'Evidence [1].\n## References\n[1] Same Title (本地文献库';
    const tagged = draft + ' · PDF SHA-256: ' + a.sha256 + ')';
    expect(auditWritingDraft(tagged, [a, b]).validCitationCount).toBe(1);
    expect(auditWritingDraft(tagged, [b]).unresolvedCitations).toEqual([1]);
    expect(auditWritingDraft(tagged, [{ ...a, title: 'Other' }]).unresolvedCitations).toEqual([1]);
    expect(auditWritingDraft(draft + ')', [a, b]).unresolvedCitations).toEqual([1]);
    expect(auditWritingDraft(draft + ')', [a]).validCitationCount).toBe(1);
    expect(auditWritingDraft(draft + ' · PDF SHA-256: aaaa)', [a]).unresolvedCitations).toEqual([
      1,
    ]);
  });

  it('does not relink an intact quotation to a different same-title PDF in the library', () => {
    const a = { title: 'Dataset', sha256: 'a'.repeat(64) };
    const b = { title: 'Dataset', sha256: 'b'.repeat(64) };
    const draft =
      '> 83% [2]\n## References\n[2] Dataset (本地文献库 · PDF SHA-256: ' + a.sha256 + ')';
    const audit = (...digests: string[]) =>
      auditWritingDraft(draft, [a, b], new Map([[2, new Set(digests)]]));
    expect(audit(a.sha256).validCitationCount).toBe(1);
    expect(audit(b.sha256).unresolvedCitations).toEqual([2]);
    expect(audit(b.sha256, a.sha256).unresolvedCitations).toEqual([2]);
  });

  it('builds an outline from matching source passages and real workspace references', () => {
    const papers = [
      {
        id: 'orchard',
        title: 'Orchard Irrigation',
        text: 'Drip irrigation increased soil moisture in orchard plots.',
      },
      {
        id: 'marine',
        title: 'Marine Survey',
        text: 'Ocean salinity was measured aboard a research vessel.',
      },
    ].map((paper) => ({
      ...paper,
      chunks: [
        {
          id: paper.id,
          paperId: paper.id,
          chapter: 'Results',
          section: '',
          pageStart: 8,
          pageEnd: 8,
          chunkIndex: 0,
          text: paper.text,
          hasMath: false,
        },
      ],
    }));
    expect(buildGroundedWritingOutline('Results', papers, (p) => p.title)).toBeNull();
    const outline = buildGroundedWritingOutline(
      'orchard irrigation',
      papers,
      (paper) => paper.title,
    );
    expect(outline).toContain(
      '第 8 页 · “Drip irrigation increased soil moisture in orchard plots.”',
    );
    expect(outline).toContain('[1] Orchard Irrigation');
    expect(outline).not.toContain('Marine Survey');
    expect(
      auditWritingDraft(
        outline ?? '',
        papers.map((paper) => paper.title),
      ).validCitationCount,
    ).toBe(1);
    expect(
      buildGroundedWritingOutline('quantum tomography', papers, (paper) => paper.title),
    ).toBeNull();
  });
});
