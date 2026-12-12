import { expect, it } from 'vitest';
import { buildCitationGraph, type GraphPaperNode } from '../src/citation-graph';

function paper(id: string, fields: Partial<GraphPaperNode> = {}): GraphPaperNode {
  return { id, title: id, year: 2025, keywords: [], cites: [], text: '', ...fields };
}

const doi = '10.5555/paper';
const base = '2410.01234';
const version = paper('specific', { arxivId: base + 'v2', doi });
const generic = paper('generic', { arxivId: base });
function edges(ref: string, papers: GraphPaperNode[]) {
  return buildCitationGraph([paper('source', { text: 'Body\fReferences\n[1] ' + ref }), ...papers])
    .edges;
}

it('keeps version precedence, ambiguity and DOI intersections independent of input order', () => {
  for (const group of [
    [version, generic],
    [generic, version],
  ]) {
    expect(edges('arXiv:' + base, group)).toEqual([]);
    expect(edges('arXiv:' + base + 'v2', group)).toMatchObject([
      { target: 'specific', evidence: { method: 'arxiv' } },
    ]);
    expect(edges('arXiv:' + base + 'v1', group)).toMatchObject([{ target: 'generic' }]);
    expect(edges('doi:' + doi + ' arXiv:' + base, group)).toMatchObject([
      { target: 'specific', evidence: { method: 'doi' } },
    ]);
  }
  expect(edges('arXiv:' + base + 'v1', [version])).toEqual([]);
  expect(
    edges('arXiv:' + base + 'v2', [version, { ...version, id: 'collision' }, generic]),
  ).toEqual([]);
  expect(edges('"generic" doi:' + doi + ' arXiv:' + base + 'v1', [version, generic])).toEqual([]);
});

it('retains the first evidence, including its exact page and method, and rejects ambiguous titles', () => {
  const first = '[1] "Specific"';
  expect(edges('"Specific"\f[2] doi:' + doi, [version])).toEqual([
    {
      source: 'source',
      target: 'specific',
      kind: 'cites',
      evidence: { page: 2, snippet: first, anchor: first, method: 'title' },
    },
  ]);
  expect(
    edges('"Specific"', [version, paper('second', { bibliographicTitle: 'Spécific' })]),
  ).toEqual([]);
  expect(edges('"source"', [paper('another', { title: 'source' })])).toEqual([]);
  expect(edges('"Specific" doi:10.5555/other', [version])).toEqual([]);
  expect(edges('"Specific" arXiv:2410.11111', [version])).toEqual([]);
});
