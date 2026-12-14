import { expect, it } from 'vitest';
import { translationExport } from '../src/lib/translation-export';

it('exports complete bilingual pairs with source, page, coverage and escaped markup', () => {
  const paper = {
    title: 'Paper </title><script>alert(1)</script>',
    source: 'upload' as const,
    hasBinary: true,
    pageCount: 8,
    arxivId: '1706.03762v7',
  };
  const paragraphs = [
    { index: 0, text: 'Untranslated material', page: 1, bibliography: false },
    { index: 1, text: '41.0 BLEU <img src=x>', page: 8, bibliography: false },
  ];
  const translations = { 1: '41.0 BLEU </p><iframe>![x](https://example.invalid)' };
  const html = translationExport('html', paper, paragraphs, translations, []);
  const result = new DOMParser().parseFromString(html, 'text/html');
  expect(result.querySelector('script, iframe, img')).toBeNull();
  expect(result.querySelector('h1')?.textContent).toBe(paper.title);
  expect(result.querySelector('article')?.textContent).toContain('第 8 页 · 段落 2');
  expect(result.querySelector('article')?.textContent).toContain(translations[1]);
  expect(result.body.textContent).toContain('未译 1 段');
  expect(result.body.textContent).not.toContain('Untranslated material');
  const md = translationExport('md', paper, paragraphs, translations, []);
  expect(md).toContain('第 8 页 · 段落 2');
  expect(md).toContain('1706.03762v7');
  expect(md).toContain('41.0 BLEU');
  expect(md).not.toMatch(/<img|<script|!\[x\]\(/);
});
