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
// Golden hashes of the complete serialized result on 96e171e, before the renderer split.
const baseline = {
  bar: '4ed9588e1bdfd2fd82f03c3c819bf6d971149c744c4c92432d9177069bcd6fb2',
  line: 'a5e7fb6e874ffa26f10e78144517f57fae597e6946475d9bc542f5e06fa1b038',
  scatter: 'dca0813df4ae52f80fc488f7b0e07d36df9ad1502085b985ae9f8b0e464e9ed8',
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
