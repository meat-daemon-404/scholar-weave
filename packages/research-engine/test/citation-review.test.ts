import { describe, expect, it } from 'vitest';
import {
  buildCitationGraph,
  findShortestCitationPath,
  getGraphPaperMetadata,
  type GraphPaperNode,
} from '../src/citation-graph';

function uploaded(id: string, text: string, year = 2021): GraphPaperNode {
  return {
    id,
    arxivId: id,
    text,
    year,
    keywords: [],
    cites: [],
    ...getGraphPaperMetadata({ title: id, arxivId: id, text }),
  };
}

describe('paper identities and evidence on uploaded PDFs', () => {
  it('uses the paper rather than its numbered filename, isolated affiliation or a model mentioned in passing', () => {
    const paper = uploaded(
      '2108.12345v2',
      'SeedNet: A Language Model for\nOrchard Records\nAnn Milner\nSchool of Computer Science\nAbstract\nWe compare our results with OtherNet.',
    );
    expect(paper.title).toBe('SeedNet: A Language Model for Orchard Records');
    expect(paper.aliases).toEqual(['SeedNet']);
    expect(paper.authors).toEqual(['Ann Milner']);
    expect(buildCitationGraph([paper]).nodes[0]?.communityLabel).toBe('注意力与语言模型');
    const named = uploaded(
      '2109.12345',
      'Mapping fruit density\nAnn Foster\nAbstract\nWe propose a new sampling method, the Picker, for accurate crop estimates.',
    );
    expect(named.shortTitle).toBe('Picker');
    expect(named.authors).not.toContain('sampling method');
  });

  it('joins small caps, full names, split words and displaced two-column titles while retaining first-line anchors', () => {
    const split = uploaded(
      '2103.12345v3',
      'N EW M ETHODS FOR A PPLE\nAND P EAR G ROWTH\nKelly Hart\nAbstract\nWe track crop yields.',
    );
    const columns = uploaded(
      '2105.12345v1',
      'Jean Miller Amir Stein\n{ miller, stein,\nAbstract\nResults are shown here.\nHigh Resolution Mapping for Pollination Studies\nRae Marks\n} @lab.example',
    );
    expect(split.title).toBe('New Methods for Apple and Pear Growth');
    expect(columns.title).toBe('High Resolution Mapping for Pollination Studies');
    const anchor = '[5] Jean Miller and Amir Stein. High resolution mapping for polli-';
    const source = uploaded(
      '2301.00001',
      'Title: Orchard trend\nAbstract\nWe draw on earlier work.\fReferences\n[4] Kelly A. Hart. New methods for apple and pear growth. Studies, 2022.\n' +
        anchor +
        '\nnation studies. In Proceedings, 2021.\n[6] Different paper. CoRR, abs/2103.11111, 2021.',
    );
    const graph = buildCitationGraph([
      source,
      split,
      columns,
      uploaded('2103.11111v1', 'Another paper'),
    ]);
    expect(graph.edges).toMatchObject([
      { target: split.id, evidence: { page: 2, method: 'title', corroborated: true } },
      { target: columns.id, evidence: { page: 2, anchor, method: 'title', corroborated: true } },
      { target: '2103.11111v1', evidence: { page: 2, method: 'arxiv' } },
    ]);
    expect(graph.unmatched.get(source.id)).toEqual([]);
  });

  it('keeps conflicting surnames, years and ambiguous versions out of paths until explicitly confirmed', () => {
    const target = uploaded(
      '2101.01357v1',
      'Orchard health at scale\nAnne Stone\nAbstract\nA dataset.',
    );
    const other = uploaded('2102.12345', 'Crop root prediction\nJack Hart\nAbstract\nA dataset.');
    const source = uploaded(
      '2304.88888',
      'Title: Survey\nAbstract\nBody.\fReferences\n[1] Anne Smith and Kelly Lee. Orchard health at scale. 2021.\n[2] Jack Hart. Crop root prediction. 2013.\n[3] Unrelated title. 2020.',
    );
    const papers = [source, target, other];
    const initial = buildCitationGraph(papers);
    expect(initial.edges).toEqual([]);
    expect(initial.unmatched.get(source.id)).toHaveLength(1);
    expect(initial.pending.map((item) => item.target)).toEqual([target.id, other.id]);
    expect(findShortestCitationPath(initial, source.id, target.id)).toBeNull();
    const decision = [initial.pending[0]!];
    const approved = buildCitationGraph(papers, decision);
    expect(approved.edges).toMatchObject([
      { source: source.id, target: target.id, evidence: { method: 'manual', page: 2 } },
    ]);
    expect(findShortestCitationPath(approved, source.id, target.id)).toEqual([
      source.id,
      target.id,
    ]);
    expect(buildCitationGraph(papers, []).edges).toHaveLength(0);
    expect(
      buildCitationGraph(
        [{ ...source, text: source.text!.replace('Smith', 'Reed') }, target],
        decision,
      ).edges,
    ).toHaveLength(0);
    const sibling = { ...target, id: 'v2', arxivId: '2101.01357v2' };
    const citation = { ...source, text: 'References\n[1] CoRR abs/2101.01357, 2021.' };
    const ambiguous = buildCitationGraph([citation, target, sibling]);
    expect(ambiguous.edges).toEqual([]);
    expect(ambiguous.pending).toHaveLength(2);
    expect(
      buildCitationGraph([citation, target, sibling], [ambiguous.pending[1]!]).edges,
    ).toMatchObject([{ target: 'v2' }]);
  });

  it('never promotes a venue, an extended title or a conflicting arXiv version to an automatic edge', () => {
    const target = uploaded('2101.12345v1', 'Orchard Health\nAna Stone\nAbstract\nMethods.');
    const source = uploaded(
      '2204.11111',
      'References\n[1] Field Study. Orchard Health. 2021.\n[2] Ana Stone. Orchard Health extended edition. 2021.\n[3] Ana Stone. Orchard Health. CoRR abs/2101.12345v2, 2021.',
    );
    const graph = buildCitationGraph([source, target]);
    expect(graph.edges).toEqual([]);
    expect(graph.pending.map((r) => r.entry.snippet)).not.toContainEqual(
      expect.stringContaining('v2'),
    );
  });

  it('groups the same future work across revisions, preserving evidence and keeping unrelated papers separate', () => {
    const statement = 'Future work will track avocado harvest volumes under drought.';
    const versions = [
      uploaded('2101.22222v1', statement),
      uploaded('2101.22222v3', 'Introduction\f' + statement),
    ];
    const unrelated = uploaded('2101.33333', statement);
    const graph = buildCitationGraph([...versions, unrelated]);
    expect(graph.futureWorkBridges).toHaveLength(2);
    expect(graph.futureWorkBridges[0]?.sources).toEqual([
      { paperId: versions[0]!.id, page: 1, snippet: statement },
      { paperId: versions[1]!.id, page: 2, snippet: statement },
    ]);
    const later = uploaded(
      '2401.55555',
      'We measured yields. We demonstrated avocado harvest volumes under drought.',
      2024,
    );
    expect(buildCitationGraph([...versions, later]).followUpEvidence[0]?.sources).toHaveLength(2);
  });
});
