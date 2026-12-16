import { describe, expect, it } from 'vitest';
import { scanConsistency, type PdfPage } from '../src/index';

const page = (num: number, ...lines: string[]): PdfPage => ({
  num,
  text: lines.join('\n'),
  lines: [],
});
const linked = (...pages: PdfPage[]) => scanConsistency(pages).groups.filter((g) => g.attribution);

describe('compound metric columns and continued paragraphs', () => {
  const table = page(
    7,
    'Table 12: Other (test accuracy) and QASet 2.1 (EM/F1 on dev set).',
    'X: with a second step of distillation during fine-tuning.',
    'Model Other QASet',
    '(acc.) (EM/F1)',
    'SmallNet 88.9 67.8/73.1',
    'SmallNet (X) -68.2/75.3',
    '5.1 Results',
    'We try another step of distillation by',
    'fine-tuning SmallNet on QASet using a larger model as a',
    '2 We use a separate tool.',
    '7',
  );
  const body = page(
    8,
    'Table 13: Ablation study.',
    'Original setting -2.32',
    'teacher. The model thus uses two successive steps of distillation.',
    'In this setting it achieves 71.4 F1 and',
    '62.3 EM.',
  );
  it('uses the legend, not a fixed tag, and keeps F1 separate from EM and the ordinary row', () => {
    const groups = linked(table, body);
    expect(groups.map((g) => [g.metric, ...g.records.map((r) => r.value)])).toEqual([
      ['F1', '75.3', '71.4'],
      ['EM', '68.2', '62.3'],
    ]);
    const g = groups[0]!;
    expect(g).toMatchObject({
      status: 'uncertain',
      dataset: 'QASet 2.1',
      variant: 'SmallNet (X)',
      differs: false,
    });
    expect(g.reason).toContain('数据划分');
    expect(g.normalized).toBeUndefined();
    expect(g.records[0]).toMatchObject({
      page: 7,
      location: '表 12',
      anchorLine: 'SmallNet (X) -68.2/75.3',
      conditions: { 数据划分: '验证集' },
    });
    expect(g.records[0]!.tablePosition).toContain('EM/F1 第 2 项');
    expect(g.records[1]).toMatchObject({
      page: 8,
      anchorLine: 'In this setting it achieves 71.4 F1 and',
    });
  });
  it('honours reversed order, independent of the scores, and compares only explicit splits', () => {
    const reversed = {
      ...table,
      text: table.text.replaceAll('EM/F1', 'F1/EM').replace('-68.2/75.3', '— 71.4 / 61.3'),
    };
    const dev = { ...body, text: body.text.replace('In this setting', 'On the dev set') };
    expect(Object.fromEntries(linked(reversed, dev).map((g) => [g.metric, g.status]))).toEqual({
      F1: 'equal',
      EM: 'difference',
    });
    expect(
      linked(reversed, {
        ...body,
        text: body.text.replace('In this setting', 'On the test set'),
      })[0]?.status,
    ).toBe('conditions');
  });
  it.each([
    ['missing slot', table.text.replace('-68.2/75.3', '68.2/75.3')],
    ['unrelated legend', table.text.replace('X:', 'Q:')],
    ['conflicting order', table.text.replace('EM/F1 on dev', 'F1/EM on dev')],
    ['wrong model', table.text.replace('fine-tuning SmallNet', 'fine-tuning NotSmallNet')],
    ['wrong task', table.text.replace('on QASet using', 'on SomeQASet using')],
    ['incompatible version', table.text.replace('on QASet using', 'on QASet v2.2 using')],
    ['finished paragraph', table.text.replace('as a\n', 'as a teacher.\n')],
  ])('refuses an unsafe join for %s', (_, text) => {
    expect(linked({ ...table, text }, body)).toEqual([]);
  });
  it('does not cross skipped pages, section headings, or OCR text', () => {
    expect(linked(table, { ...body, num: 9 })).toEqual([]);
    expect(linked(table, { ...body, text: '6 Discussion\n' + body.text })).toEqual([]);
    expect(linked(table, { ...body, ocrStatus: 'recognized' })).toEqual([]);
    expect(linked({ ...table, ocrStatus: 'recognized' }, body)).toEqual([]);
  });
  it('never inherits the model from a table row or a superseded setup', () => {
    const rowsOnly = table.text.split('5.1 Results')[0]!;
    expect(linked(page(7, rowsOnly, 'We obtain 76.4 F1.'))).toEqual([]);
    const claim = 'SmallNet (X) on QASet reaches 74.8 F1.';
    expect(linked(page(7, rowsOnly, claim))[0]).toMatchObject({
      status: 'uncertain',
      metric: 'F1',
      dataset: 'QASet 2.1',
    });
    for (const replacement of [
      'On AnotherCorpus',
      'Without a second step of distillation',
      'SmallNet (Y) shows',
    ]) {
      expect(
        linked(table, { ...body, text: body.text.replace('In this setting', replacement) }),
      ).toEqual([]);
    }
  });
  it('does not assign a relative improvement or an ambiguous model to the table', () => {
    const relative = body.text.replace(
      'In this setting it achieves 71.4 F1 and\n62.3 EM.',
      'This is an improvement of\n1.4 F1.',
    );
    expect(linked(table, { ...body, text: relative })).toEqual([]);
    const duplicated = table.text.replace(
      'SmallNet (X) -68.2/75.3',
      'SmallNet (X) -68.2/75.3\nSmallNet (X) -70.8/76.2',
    );
    expect(linked({ ...table, text: duplicated }, body)).toEqual([]);
  });
});

describe('links explicitly scoped benchmark results', () => {
  it('anchors the author ensemble, not the reranker or the increase', () => {
    const a = page(
      1,
      'Abstract',
      'Our ensemble for WMT’19 French to English achieves',
      '33.2 BLEU, an improvement of 1.2 BLEU.',
    );
    const b = page(
      6,
      'System BLEU',
      'External reranker 32.0',
      'Our ensemble 4 models + rerank 33.2',
      'Table 8: WMT’19 French-English results –',
      'NIST BLEU scores on newstest2019.',
      'As shown in Table 8, our best system achieves 33.2 BLEU,',
      'a gain of 1.2 BLEU.',
    );
    const g = linked(a, b)[0]!;
    expect(g).toMatchObject({
      status: 'equal',
      metric: 'BLEU',
      scope: '法译英',
      dataset: 'WMT 2019',
    });
    expect(g.records.map((r) => [r.value, r.kind])).toEqual([
      ['33.2', 'abstract'],
      ['33.2', 'body'],
      ['33.2', 'table'],
    ]);
    expect(g.records[2]!.tablePosition).toContain('NIST BLEU');
    expect(linked(a, { ...b, text: b.text.replace('newstest2019', 'newstest2020') })).toEqual([]);
    expect(
      linked(
        { ...a, text: a.text.replace('French to English', 'English to French') },
        { ...b, text: b.text.replace('shown in Table 8', 'shown in Table 3') },
      ),
    ).toEqual([]);
  });
  it('selects only the overall score in the named task and group', () => {
    const input = page(
      9,
      'We report Atlas results, including a Triad test accuracy of 87.2.',
      'Models Quiz dev Quiz test Triad test (Upper/Lower)',
      'Single models',
      'Atlas (2M) 89.2/80.5 87.2/79.8 85.5 (87.2/80.2)',
      'Ensembles',
      'Atlas 91.1/80.9 88.2/79.9 87.2 (90.5/81.3)',
      'Table 3: Quiz and Triad performance.',
    );
    const g = linked(input)[0]!;
    expect(g).toMatchObject({
      dataset: 'Triad',
      variant: '集成 · Atlas',
      scope: '测试集',
      status: 'equal',
    });
    expect(g.records[1]?.tablePosition).toContain('Triad test (Upper/Lower) 整体');
    for (const text of [
      input.text.replace('85.5 (', '87.2 ('),
      input.text.replace('87.2 (90.5', '84.2 (90.5'),
      input.text.replace('Triad test accuracy', 'Quiz test accuracy'),
      input.text.replace('Atlas results', 'Else results'),
    ]) {
      expect(linked({ ...input, text })).toEqual([]);
    }
  });
  it('indexes a repeated task by subcolumn and uses the referenced baseline mean only', () => {
    const a = page(
      2,
      'On ZX our baseline model had an average F1 score of 76.3 with a standard',
      'deviation of 2.8 (see Table 11).',
    );
    const b = page(
      11,
      'Score Multi Score YY ZX ZX T',
      'Table Experiment Average F1 EM Average Acc Acc F1 BLEU',
      '1 ⋆ Baseline average 76.3 77 78 71 70 88 76.3 34',
      '1 Baseline standard deviation 5 4 3 1 2 3 2.8 1',
      '4 ⋆ Other 74 77 78 71 70 88 76.3 34',
      'Table 11: Experiment results.',
    );
    const g = linked(a, b)[0]!;
    expect(g).toMatchObject({
      dataset: 'ZX',
      metric: 'F1',
      scope: '平均值',
      status: 'equal',
      normalized: [76.3, 76.3],
    });
    expect(g.records[1]?.tablePosition).toContain('第 7 个得分列');
    expect(g.attribution).toContain('2.8');
    expect(
      linked({ ...a, text: a.text.replace('of 76.3', 'of\n76.3') }, b)[0]?.records[0]?.anchorLine,
    ).toBe('76.3 with a standard');
    expect(linked(a, { ...b, text: b.text.replace('88 76.3', '88 73.2') })[0]?.normalized).toEqual([
      76.3, 73.2,
    ]);
    for (const text of [
      b.text.replace('Table 11', 'Table 12'),
      b.text.replace('88 76.3 34', '88 76.3'),
      b.text.replace('ZX ZX', 'ZX'),
      b.text.replace('Acc F1 BLEU', 'F1 F1 BLEU'),
    ]) {
      expect(linked(a, { ...b, text })).toEqual([]);
    }
  });
});
