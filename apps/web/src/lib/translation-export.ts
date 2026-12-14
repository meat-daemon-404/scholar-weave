import type { ReaderParagraph } from '@scholarweave/research-engine';
import type { WorkspacePaper } from './workspace-store';

type Paper = Pick<
  WorkspacePaper,
  'title' | 'source' | 'hasBinary' | 'arxivId' | 'pageCount' | 'sha256'
>;

function htmlText(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function markdownText(text: string) {
  // No raw HTML, escaped link syntax, no indentation or list prefixes.
  return htmlText(text)
    .replace(/([\\\x60*_[\](){}#!|~$])/g, '\\$1')
    .replace(/^[ \t]+/gm, '')
    .replace(/^([+=-]|\d+\.)(?=\s|$)/gm, (part) => part.replace(/.$/, '\\$&'))
    .replace(/\r?\n/g, '  \n');
}

const printCss = `@page { size: A4; margin: 17mm; }
body { max-width: 62rem; margin: 3rem auto; padding: 0 4%; color: #101e37;
  font: 16px/1.7 system-ui, sans-serif; overflow-wrap: anywhere; }
header { border-bottom: 2px solid #244fde; }
h1 { font: 600 1.65em/1.4 Georgia, serif; }
h2, h3 { font-size: .86em; color: #344560; margin: 0 0 .5rem; break-after: avoid; }
header p { color: #344560; font-size: .88em; }
article { border-bottom: 1px solid #c5d0e1; padding: 1rem 0; break-inside: avoid; }
section { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1.4rem; }
section p { white-space: pre-wrap; margin: 0; }
section div:first-child p { font-family: Georgia, serif; }
@media screen and (max-width: 42rem) { section { grid-template-columns: 1fr; } }
@media print { body { margin: 0; padding: 0; font-size: 10pt; } }`;

export function translationExport(
  format: 'md' | 'html',
  paper: Paper,
  paragraphs: ReaderParagraph[],
  translations: Record<number, string>,
  samples: (string | undefined)[],
) {
  const example = paper.source === 'demo';
  const origin = example
    ? '示例节选 · 非原件'
    : paper.hasBinary
      ? 'PDF 提取文本'
      : '导入文本 · 非原件';
  const rows = paragraphs.filter(({ index }) => translations[index] || samples[index]);
  const title = paper.title.replace(/[\r\n]+/g, ' ');
  const pages = new Set(paragraphs.map(({ page }) => page));
  const metadata = [
    [origin, paper.arxivId && 'arXiv ' + paper.arxivId, paper.sha256 && 'SHA-256 ' + paper.sha256]
      .filter(Boolean)
      .join(' · '),
    '已收录 ' +
      rows.length +
      ' / ' +
      paragraphs.length +
      ' 段，未译 ' +
      (paragraphs.length - rows.length) +
      ' 段。仅列出有完整译文的段落，段号沿用精读页。',
    paper.hasBinary &&
      '原件共 ' +
        paper.pageCount +
        ' 页，' +
        pages.size +
        ' 页有提取文本。图表、公式及 OCR 文字请以原件为准。',
    '译文仅供阅读，引用前请复核原文。',
  ].filter((item): item is string => !!item);
  const markdown = format === 'md';
  const body = rows.map(({ index, page, text }) => {
    const label = (example ? '节选 ' + page : '第 ' + page + ' 页') + ' · 段落 ' + (index + 1);
    const credit = translations[index] ? '模型译文' : '内置示例译文';
    const translation = translations[index] || samples[index]!;
    if (markdown)
      return (
        '## ' +
        label +
        '\n\n**原文**\n\n' +
        markdownText(text) +
        '\n\n**' +
        credit +
        '**\n\n' +
        markdownText(translation)
      );
    return (
      '<article><h2>' +
      label +
      '</h2><section><div><h3>原文</h3><p>' +
      htmlText(text) +
      '</p></div><div><h3>' +
      credit +
      '</h3><p>' +
      htmlText(translation) +
      '</p></div></section></article>'
    );
  });
  if (markdown)
    return (
      '# ' +
      markdownText(title) +
      '\n\n' +
      [...metadata.map(markdownText), ...body].join('\n\n') +
      '\n'
    );
  return (
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1"><title>' +
    htmlText(title) +
    '</title><style>' +
    printCss +
    '</style></head><body><header><h1>' +
    htmlText(title) +
    '</h1>' +
    metadata.map((m) => '<p>' + htmlText(m) + '</p>').join('') +
    '</header><main>' +
    body.join('') +
    '</main></body></html>'
  );
}
