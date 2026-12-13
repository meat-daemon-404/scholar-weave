import { expect, it } from 'vitest';
import { citationHops } from '../src/lib/citation-path';

const link = (source: string, target: string) => ({ source, target, kind: 'cites' as const });
it('the walk keeps the recorded citation direction, even on a reverse traversal', () => {
  const steps = citationHops(
    ['A', 'B', 'C', 'D'],
    [link('A', 'B'), link('C', 'B'), link('C', 'D'), link('D', 'C'), link('A', 'E')],
  );
  expect(steps.map((x) => x.arrow)).toEqual(['→', '←', '↔']);
  expect(steps[1]).toMatchObject({ from: 'B', to: 'C', forward: false, reverse: true });
});
it('empty and unavailable edges never produce a fabricated arrow', () => {
  expect(citationHops(null, [])).toEqual([]);
  expect(citationHops(['A'], [])).toEqual([]);
  expect(citationHops(['A', 'B'], [])[0]?.arrow).toBe('');
});
