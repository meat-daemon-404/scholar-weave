import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { PdfPage } from '@scholarweave/research-engine';
import { IngestDedupPage } from '../src/routes/IngestDedupPage';
import { scanTableLines } from '../src/lib/pdf-parser';
import { useLibrary, WorkspaceProvider } from '../src/lib/workspace-store';
import * as parser from '../src/lib/pdf-parser';
import * as db from '../src/lib/pdf-idb';

const empty: PdfPage = { num: 1, text: '', lines: [] };
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  db.clearMemoryIdbFallback();
});

it('keeps the same set of evidence and its expanded context when directions change', async () => {
  render(
    <WorkspaceProvider>
      <IngestDedupPage />
    </WorkspaceProvider>,
  );
  const button = (name: string | RegExp) => screen.getByRole('button', { name });
  fireEvent.click(button('跨版本对比'));
  const search = screen.getByRole('searchbox', { name: '搜索对比段落' });
  fireEvent.click(button('修订 3'));
  fireEvent.change(search, { target: { value: 'significantly' } });
  fireEvent.click(screen.getAllByRole('button', { name: '展开整段' })[0]!);
  const count = screen.getAllByRole('article').length;
  fireEvent.click(button('交换对比版本'));
  expect(search).toHaveValue('significantly');
  expect(button('修订 3')).toHaveAttribute('aria-pressed', 'true');
  expect(button('收起整段')).toBeInTheDocument();
  expect(screen.getAllByRole('article')).toHaveLength(count);
  fireEvent.change(search, { target: { value: '' } });
  fireEvent.click(button('删除 1'));
  fireEvent.click(button('交换对比版本'));
  expect(button('新增 1')).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('article')).toHaveTextContent('Model Variations');
});

it('keeps diagram noise in a draft and lists tentative table lines without manufacturing cells', () => {
  const raw = 'Figure 2\n| | Q t\n* | ? 3\n* | ? 3\n* | ? 3';
  expect(parser.readOcrPage(empty, raw, 94)).toMatchObject({
    ocrStatus: 'low-quality',
    text: '',
    ocrDraft: raw,
  });
  expect(parser.readOcrPage(empty, 'A sentence with uncertain recognition', 41).text).toBe('');
  const table =
    'Table 4: Yield\nControl 14.6 19.5\nFull model 18.5 22.6\nWe excluded 14.6 and 19.5 from the final evaluation.';
  const good = parser.readOcrPage(empty, table, 91);
  expect(scanTableLines(good)).toEqual(['Control 14.6 19.5', 'Full model 18.5 22.6']);
  expect(good.tableRows).toBeUndefined();
  expect(good.tableCells).toBeUndefined();
  expect(scanTableLines(parser.readOcrPage(empty, table, 51))).toEqual([]);
  expect(parser.readOcrPage(empty, '', 0).ocrStatus).toBe('empty');
});

it('defers sparse pages of a text-heavy book without splitting a scan-only import', () => {
  const pages: PdfPage[] = Array.from({ length: 120 }, (_, i) => ({ ...empty, num: i + 1 }));
  expect(parser.deferSparsePages(pages)).toBe(false);
  for (const p of pages.slice(2)) p.text = 'We study the effect of an intervention.';
  expect(parser.deferSparsePages(pages)).toBe(true);
  expect(pages.filter((p) => p.ocrStatus === 'pending').map((p) => p.num)).toEqual([1, 2]);
});

it('adds delayed OCR passages without changing original citation identifiers, selection or active paper', async () => {
  const body = 'The printed value of the measurement was determined at room temperature.';
  const native = { num: 2, text: body, lines: [] };
  const pending: PdfPage = { ...empty, ocrStatus: 'pending' };
  const recognized = parser.readOcrPage(pending, 'Unusual descriptive words', 92);
  let finish!: () => void;
  const ready = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const parse = vi.spyOn(parser, 'parsePdfBuffer').mockImplementation(async () => {
    await ready;
    return {
      pages: [recognized, native],
      fullText: recognized.text + '\f' + body,
      numPages: 2,
      storageBuf: new ArrayBuffer(0),
      mathLines: 0,
      ocrPagesRun: 1,
      bookmarks: [],
    };
  });
  const { result } = renderHook(useLibrary, { wrapper: WorkspaceProvider });
  const first = {
    id: 'book',
    title: 'Handbook',
    source: 'upload' as const,
    hasBinary: true,
    mathLines: 0,
    ocrPagesRun: 0,
    pageCount: 2,
    pages: [pending, native],
    text: '\f' + body,
  };
  await act(async () => {
    await result.current.addPaper(first, new ArrayBuffer(30));
  });
  await waitFor(() => expect(parse).toHaveBeenCalledOnce());
  const original = result.current.activePaper.chunks[0];
  await act(async () => {
    await result.current.addPaper({ ...first, id: 'article', pages: [native], text: body });
    result.current.selectPapers(['book'], false);
  });
  await act(async () => {
    finish();
    await ready;
  });
  await waitFor(() =>
    expect(result.current.papers.find((p) => p.id === 'book')?.ocrPagesRun).toBe(1),
  );
  expect(result.current.activePaperId).toBe('article');
  expect(result.current.selectedPaperIds).toEqual(['article']);
  expect(result.current.allChunks).toContainEqual(original);
  expect(
    result.current.allChunks.some((c) => c.pageStart === 1 && c.text === recognized.text),
  ).toBe(true);
  expect(result.current.selectedChunks.every((c) => c.paperId === 'article')).toBe(true);
});

it('does not revive an archived book when a background write finishes', async () => {
  const stored = { id: 'archived', text: 'original', pages: [empty], addedAt: 'one' };
  await db.savePaperColdHot(stored);
  await db.setArchived(stored.id, true);
  await db.savePaperColdHot({ ...stored, text: 'stale' }, undefined, { addedAt: 'one' });
  expect((await db.loadPaperPages(stored.id))?.text).toBe('original');
  expect((await db.loadPaperMetaList())[0]).toMatchObject({ archived: true });
});
