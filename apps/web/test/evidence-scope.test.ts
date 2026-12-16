import { expect, it } from 'vitest';
import { requestedScope, scopedEvidence } from '../src/lib/evidence-scope';
import type { WorkspacePaper } from '../src/lib/workspace-store';

const doc = {
  id: 'v1',
  hasBinary: true,
  pages: [
    { num: 1, text: 'Title\nAbstract\nThe proposed method uses attention.\n∗ Equal contribution.' },
    { num: 2, text: '1 Introduction\nEarlier approaches used recurrence.' },
    { num: 3, text: '2 Results\nEvaluation on the corpus.' },
    { num: 4, text: 'References' },
  ],
} as WorkspacePaper;
function search(query: string) {
  const scope = requestedScope(query)!;
  expect(scope).toBeDefined();
  return scopedEvidence(scope, query, [doc]).hits.map((h) => h.chunk);
}
it('bounds natural abstract questions without blocking cross-section checks', () => {
  for (const q of [
    '仅根据摘要',
    '请依据摘要说明',
    '只看第 1 页 Abstract',
    '根据该论文的摘要',
    'based on the abstract',
  ]) {
    expect(search(q).map((c) => c.text)).toEqual(['The proposed method uses attention.']);
  }
  expect(search('请只引用第 2 页 Abstract')).toHaveLength(0);
  expect(requestedScope('请对照摘要与 Results。')).toBeUndefined();
  expect(requestedScope('请根据摘要、表格和正文核对。')).toBeUndefined();
});
it('respects requested pages and does not search an absent page', () => {
  expect(search('只看第 3 页').map((c) => c.pageStart)).toEqual([3]);
  expect(
    search('仅检索第 1 到 3 页')
      .map((c) => c.pageStart)
      .sort(),
  ).toEqual([1, 2, 3]);
  expect(
    search('比较第1页和第3页')
      .map((c) => c.pageStart)
      .sort(),
  ).toEqual([1, 3]);
  expect(search('仅检索第 21 页')).toHaveLength(0);
});

it('keeps abstract sentences in order and excludes a vertical preprint stamp', () => {
  const lead = 'The new architecture uses attention. '.repeat(24);
  const text =
    'Abstract\n' +
    lead +
    '\narXiv:1234.5678v2 [cs.CL] 2 Aug 2023 ' +
    'The results cover another task. '.repeat(10) +
    '\nKeywords: longer';
  const { hits } = scopedEvidence(requestedScope('仅根据摘要')!, 'another task', [
    { ...doc, pages: [{ num: 1, text, lines: [] }] },
  ]);
  expect(hits[0]?.chunk.text.startsWith('The new architecture')).toBe(true);
  const extracted = hits.map((h) => h.chunk.text).join(' ');
  expect(extracted).not.toMatch(/arXiv|2023|Keywords/);
  expect(extracted.match(/another task/g)).toHaveLength(10);
});
