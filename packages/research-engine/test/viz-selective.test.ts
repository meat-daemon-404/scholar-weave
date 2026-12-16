import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import {
  runVizCopilot,
  planVizChart,
  prepareVizData,
  renderVizSvg,
  renderVizCode,
  describeVizChart,
} from '../src/copilot-viz';

const csv = 'Model,A,B,C\n"A&B",2,3,4\nβ_2,2,4,4\n"c,d",-1,5,4';
// Golden hashes of the complete serialized result with population SD captions and per-category bar colors.
const baseline = {
  bar: '593ac097b5fa61d796bd03f6d1b7de82a8980222bd19d750034befddaa169048',
  line: '029ceab55dd71a9335aece95e21e94872c6d3e63c2db60fed37e983900f18a2a',
  scatter: 'e70ae9d29e0ddcb6effeebd99768dfcdf9a69ff356b2ae95d94c0a12769148c5',
  radar: 'be79a97537e27a490c98e17f27561e76b1315231b86cf72f0bccc46d2062a378',
};
it.each(Object.keys(baseline) as (keyof typeof baseline)[])(
  'retains byte-identical %s exports and captions',
  (chartKind) => {
    const opts = {
      chartKind,
      theme: 'ieee',
      xCol: 'B',
      yCol: 'A',
      direction: 'lower',
      includeSummaryRow: false,
    } as const;
    const batch = runVizCopilot(csv, opts);
    expect(createHash('sha256').update(JSON.stringify(batch)).digest('hex')).toBe(
      baseline[chartKind],
    );
    const data = prepareVizData(csv);
    const plan = planVizChart(data, opts);
    expect(plan.dataset).toBe(data.dataset);
    expect(plan.stats).toBe(data.stats);
    expect(renderVizSvg(plan, opts.theme)).toBe(batch.svg);
    expect(renderVizCode(plan, 'table', opts)).toBe(batch.latexTable);
    expect(renderVizCode(plan, 'tikz', opts)).toBe(batch.tikz);
    expect(renderVizCode(plan, 'mermaid', opts)).toBe(batch.mermaid);
    expect(describeVizChart(plan, opts.direction)).toEqual({
      captionZh: batch.captionZh,
      captionEn: batch.captionEn,
    });
  },
);
