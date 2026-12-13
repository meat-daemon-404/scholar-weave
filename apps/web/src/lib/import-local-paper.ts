import { parseArxivId } from '@scholarweave/research-engine';
import { parsePdfInWorker } from './research-worker-client';
import type { LibraryContextValue } from './workspace-store';

/** All three file pickers use the same identity, page limits, and binary retention. */
export async function importLocalPaper(
  file: File,
  addPaper: LibraryContextValue['addPaper'],
  onProgress: (message: string) => void,
) {
  const parsed = await parsePdfInWorker(await file.arrayBuffer(), {
    label: file.name,
    maxPages: 600,
    enableOcr: true,
    onProgress,
  });
  const cleanTitle = file.name.replace(/\.pdf$/i, '');
  const header = parsed.fullText
    .split('\f', 1)[0]
    ?.split(/\b(?:references|bibliography)\b|参考文献/i, 1)[0]
    ?.slice(0, 3000);
  const arxiv =
    parseArxivId(header?.match(/^\s*arxiv:\s*\d{4}\.\d{4,5}(?:v\d+)?/im)?.[0]) ??
    parseArxivId(file.name);
  const arxivId = arxiv
    ? arxiv.base + (arxiv.version !== null ? 'v' + arxiv.version : '')
    : undefined;
  const result = await addPaper(
    {
      id:
        'upload-' +
        cleanTitle
          .toLowerCase()
          .replace(/[^a-z0-9\u4e00-\u9fa5.-]+/gi, '-')
          .slice(0, 100) +
        '-' +
        crypto.randomUUID(),
      title: cleanTitle,
      arxivId,
      pageCount: parsed.numPages,
      text: parsed.fullText,
      pages: parsed.pages,
      outline: parsed.bookmarks,
      mathLines: parsed.mathLines,
      ocrPagesRun: parsed.ocrPagesRun,
      hasBinary: true,
      source: 'upload',
    },
    parsed.storageBuf,
  );
  const failed = parsed.pages.filter(
    (p) => p.ocrStatus === 'failed' || p.ocrStatus === 'empty',
  ).length;
  const summary = [
    parsed.pages.length < parsed.numPages ? '仅索引前 ' + parsed.pages.length + ' 页' : '',
    failed ? failed + ' 页没有可用识别结果，可在「扫描件 OCR」中查看并重试' : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return { ...result, parsed, notice: summary ? ' · ' + summary : '' };
}
