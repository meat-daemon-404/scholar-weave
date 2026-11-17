import { describe, expect, it } from 'vitest';
import { parseTerm } from '../src/index';

describe('parseTerm (§5.7 & §13.2)', () => {
  const ctx = { currentTerm: 3, durationTerms: 8 };

  it('parses Arabic and Chinese ordinal terms', () => {
    expect(parseTerm('数据结构能不能放到第3学期', ctx)).toEqual({
      kind: 'exact',
      term: 3,
      matchedText: '第3学期',
      relation: 'current',
      outOfRange: false,
    });
    expect(parseTerm('数据结构第三学期能修吗', ctx)).toEqual({
      kind: 'exact',
      term: 3,
      matchedText: '第三学期',
      relation: 'current',
      outOfRange: false,
    });
    expect(parseTerm('第2学期绩点多少', ctx)).toEqual({
      kind: 'exact',
      term: 2,
      matchedText: '第2学期',
      relation: 'past',
      outOfRange: false,
    });
    expect(parseTerm('第十学期可以吗', ctx)).toEqual({
      kind: 'exact',
      term: 10,
      matchedText: '第十学期',
      relation: 'future',
      outOfRange: true,
    });
  });

  it('parses relative terms (这/本/下/下下/上)', () => {
    expect(parseTerm('这学期有哪些课', ctx)).toMatchObject({
      kind: 'exact',
      term: 3,
      relation: 'current',
      outOfRange: false,
    });
    expect(parseTerm('我想下学期修操作系统', ctx)).toMatchObject({
      kind: 'exact',
      term: 4,
      relation: 'future',
      outOfRange: false,
    });
    expect(parseTerm('下下学期怎么排', ctx)).toMatchObject({
      kind: 'exact',
      term: 5,
      relation: 'future',
      outOfRange: false,
    });
    expect(parseTerm('上学期绩点多少', ctx)).toMatchObject({
      kind: 'exact',
      term: 2,
      relation: 'past',
      outOfRange: false,
    });
    expect(parseTerm('上学期', { currentTerm: 1, durationTerms: 8 })).toMatchObject({
      kind: 'exact',
      term: 0,
      relation: 'past',
      outOfRange: true,
    });
  });

  it('parses 大[一..五][上下] and 大N第一/第二学期', () => {
    expect(parseTerm('大二下能修数据结构吗', ctx)).toMatchObject({
      kind: 'exact',
      term: 4,
      relation: 'future',
      outOfRange: false,
    });
    expect(parseTerm('数据结构大二上可以修吗', ctx)).toMatchObject({
      kind: 'exact',
      term: 3,
      relation: 'current',
      outOfRange: false,
    });
    expect(parseTerm('大3第二学期', ctx)).toMatchObject({
      kind: 'exact',
      term: 6,
      relation: 'future',
      outOfRange: false,
    });
    expect(parseTerm('大五上学期', ctx)).toMatchObject({
      kind: 'exact',
      term: 9,
      relation: 'future',
      outOfRange: true,
    });
  });

  it('returns ambiguous_year for bare 大二 and none for unrelated 大创/大学', () => {
    expect(parseTerm('大二能修数据结构吗', ctx)).toEqual({
      kind: 'ambiguous_year',
      year: 2,
      matchedText: '大二',
      candidateTerms: [3, 4],
      outOfRange: false,
    });
    expect(parseTerm('大创能加分吗', ctx)).toEqual({ kind: 'none' });
    expect(parseTerm('大学英语什么时候开', ctx)).toEqual({ kind: 'none' });
    expect(parseTerm('   ', ctx)).toEqual({ kind: 'none' });
  });

  it('parses multi-digit Chinese numerals like 第十一学期 and 第二十学期', () => {
    expect(parseTerm('第十一学期', ctx)).toMatchObject({
      kind: 'exact',
      term: 11,
      outOfRange: true,
    });
    expect(parseTerm('第二十学期', ctx)).toMatchObject({
      kind: 'exact',
      term: 20,
      outOfRange: true,
    });
  });
});
