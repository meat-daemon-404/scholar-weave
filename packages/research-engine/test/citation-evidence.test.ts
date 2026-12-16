import { describe, expect, it } from 'vitest';
import {
  buildCitationGraph,
  findShortestCitationPath,
  layoutCitationNodes,
  scoreArxivRecommendations,
  type GraphPaperNode,
} from '../src/citation-graph';

function paper(id: string, title: string, text = '', year = 2020): GraphPaperNode {
  return { id, title, year, text, keywords: [], cites: ['invented-edge'] };
}

describe('workspace citation evidence', () => {
  it('preserves a wrapped byline, title and last venue line without either adjacent reference', () => {
    const lines = [
      'June Ellis, Ada Park, Robert',
      'Jones, Ann Mills, Delia',
      'Stone, and Peter Garden. 2020. Field surveys for',
      'orchard growth. In Proceedings of the Inter-',
      'national Conference, pages 110–113.',
    ];
    const graph = buildCitationGraph([
      paper(
        'src',
        'Survey',
        [
          'Body\fReferences',
          'Tom South. 2019. Previous study.',
          ...lines,
          'Peter Green. 2021. Following study.',
        ].join('\n'),
      ),
      { ...paper('dst', 'Field surveys for orchard growth'), authors: ['June Ellis'] },
      { ...paper('next', 'Following study'), authors: ['Peter Green'] },
    ]);
    expect(graph.edges.map((e) => e.target)).toEqual(['dst', 'next']);
    expect(graph.edges[0]!.evidence).toMatchObject({
      page: 2,
      anchor: lines[0],
      referenceLines: lines,
      corroborated: true,
    });
    expect(graph.edges[0]!.evidence?.snippet).toContain('Robert Jones');
    expect(graph.unmatched.get('src')?.map((e) => e.snippet)).toEqual([
      'Tom South. 2019. Previous study.',
    ]);
  });
  it('keeps the first literal line and never paints lines on another page or in the next entry', () => {
    const graph = buildCitationGraph([
      paper(
        'src',
        'Survey',
        'References\n[1] A. Park.\nLocal study.\fRecords, 2020.\n[2] Other study. 2021.',
      ),
      paper('dst', 'Local study'),
    ]);
    expect(graph.edges[0]?.evidence).toMatchObject({
      anchor: '[1] A. Park.',
      page: 1,
      referenceLines: ['[1] A. Park.', 'Local study.'],
      snippet: '[1] A. Park. Local study. Records, 2020.',
    });
  });
  it('does not treat a Future Work heading followed by completed results as a proposal', () => {
    const graph = buildCitationGraph([
      paper(
        'p',
        'Experiments',
        '8 Conclusion and Future Work We present experiments on tree growth in alpine climates. Future work will compare root development under irrigation.',
      ),
    ]);
    expect(graph.futureWorkBridges).toHaveLength(1);
    expect(JSON.stringify(graph.futureWorkBridges)).not.toContain('We present');
  });
  it('does not turn venues or conflicting identifiers into edges', () => {
    expect(
      buildCitationGraph([
        paper(
          'source',
          'Field study',
          'References\n[1] J. Doe. Different article. Orchard Proceedings. 2019.\n[2] doi:10.5555/sample arXiv:2211.99999',
        ),
        paper('venue', 'Orchard Proceedings'),
        { ...paper('conflict', 'Other work'), doi: '10.5555/sample', arxivId: '2111.00001' },
      ]).edges,
    ).toEqual([]);
  });

  it('links a 20-paper chain from bibliography entries, preserving page and direction', () => {
    const title = (index: number) => `Orchard Study ${String(index).padStart(2, '0')}`;
    const papers = Array.from({ length: 20 }, (_, index) =>
      paper(
        String(index),
        title(index),
        index
          ? `${title(index)}\fReferences\n[1] A. Orchard. ${title(index - 1)}. Research in apples. 2000.`
          : '',
      ),
    );
    const graph = buildCitationGraph(papers);
    expect(graph.edges).toHaveLength(19);
    for (const [offset, edge] of graph.edges.entries()) {
      expect(edge).toMatchObject({
        source: String(offset + 1),
        target: String(offset),
        evidence: { page: 2, method: 'title' },
      });
      expect(edge.evidence?.snippet).toContain(title(offset));
    }
    expect(findShortestCitationPath(graph, '19', '0')).toHaveLength(20);
    const { positions } = layoutCitationNodes(graph.nodes);
    expect(new Set([...positions.values()].map(({ x, y }) => `${x},${y}`)).size).toBe(20);
    const larger = layoutCitationNodes(
      buildCitationGraph([
        ...papers,
        ...papers.map((item) => ({ ...item, id: `${item.id}-isolated`, text: '' })),
      ]).nodes,
    );
    expect(larger.width).toBeGreaterThan(700);
    expect(new Set([...larger.positions.values()].map(({ x, y }) => `${x},${y}`)).size).toBe(40);
  });

  it('matches normalized titles and identifiers while rejecting body mentions, conflicts, and ambiguous versions', () => {
    const graph = buildCitationGraph([
      paper(
        'source',
        'Field Notes',
        `Orchard Study 06 is mentioned here.\nDOI 10.9999/example\fReferences\n[1] A. Orchard. «Métodos: húmedos y secos». 2019.\n[2] An independent citation. https://doi.org/10.5555/Example\n[3] C. Ren. See arXiv:2111.00123v2.\n[4] A. Orchard. Orchard Study 06 extended edition.\n[5] C. Ren. See arXiv:2111.00123.\n[6] M. Cruz. Métodos húmedos y secos. doi:10.6666/foreign.\nAppendix A\n[7] A. Orchard. Orchard Study 06. 2019.`,
      ),
      { ...paper('methods', 'Metodos Humedos y Secos'), doi: '10.6789/own' },
      paper(
        'doi',
        'Different title',
        'Different title\nDOI: 10.5555/example\nAbstract\nPaper text.',
      ),
      { ...paper('v1', 'Shared title'), arxivId: '2111.00123v1' },
      { ...paper('v2', 'Shared title'), arxivId: '2111.00123v2' },
      paper('fruit', 'Orchard Study 06'),
      paper('invented-edge', 'No Reference'),
    ]);
    expect(graph.edges.map((edge) => [edge.target, edge.evidence?.method])).toEqual([
      ['methods', 'title'],
      ['doi', 'doi'],
      ['v2', 'arxiv'],
    ]);
  });

  it('filters a direction using positive later evidence and preserves unrelated candidates', () => {
    const graph = buildCitationGraph([
      paper(
        'origin',
        'Aquatic analysis',
        `Discussion\fFuture work will measure salinity effects on freshwater juvenile growth. Future work will examine barley rust resistance under drought.`,
        2021,
      ),
      paper(
        'distant',
        'Independent study',
        'We demonstrated salinity effects on freshwater juvenile growth under controlled conditions.',
        2023,
      ),
      paper(
        'uncertain',
        'Drought study',
        'We could not demonstrate barley rust resistance under drought.',
        2024,
      ),
      paper('old', 'Old experiment', 'We demonstrated barley rust resistance under drought.', 2019),
    ]);
    expect(graph.futureWorkBridges).toHaveLength(1);
    expect(graph.futureWorkBridges[0]?.evidence).toMatchObject({
      paperId: 'origin',
      page: 2,
      snippet: expect.stringContaining('barley rust resistance'),
    });
    expect(graph.followUpEvidence).toHaveLength(1);
    expect(graph.followUpEvidence[0]?.finding).toMatchObject({
      paperId: 'distant',
      snippet: expect.stringContaining('salinity'),
    });
  });

  it('applies feedback to recommendations and surfaces an actual repository link', () => {
    const candidates = [
      {
        arxivId: '2412.00001',
        title: 'Optical tomography',
        authors: [],
        published: '2024',
        summary: 'Source code at https://github.com/example/tomography.',
      },
      {
        arxivId: '2412.00002',
        title: 'Photon statistics',
        authors: [],
        published: '2024',
        summary: 'No code link.',
      },
    ];
    const baseline = scoreArxivRecommendations(candidates, { query: 'optical' });
    expect(baseline[0]?.repositoryUrl).toBe('https://github.com/example/tomography');
    const ranked = scoreArxivRecommendations(candidates, {
      query: 'optical',
      feedback: [
        { arxivId: '2412.00001', topics: [], vote: -1 },
        { arxivId: '2412.00002', topics: [], vote: 1 },
      ],
    });
    expect(ranked[0]?.arxivId).toBe('2412.00002');
    expect(ranked[0]?.repositoryUrl).toBeUndefined();
  });
});

it('separates releasing resources from proposed research', () => {
  const g = buildCitationGraph([
    paper(
      'p',
      'Coral',
      'To facilitate future work on reef segmentation, we release our data set and evaluation code. Future work will compare reef segmentation under different lighting conditions.',
    ),
  ]);
  expect(g.futureWorkBridges).toHaveLength(1);
  expect(JSON.stringify(g.futureWorkBridges)).not.toContain('we release');
  expect(g.contextNotes?.[0]).toMatchObject({ kind: '资源发布', page: 1 });
});
