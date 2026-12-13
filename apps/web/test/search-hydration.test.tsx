import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  buildChunkSearchIndex,
  searchChunksIndexed,
  type HierarchicalChunk,
} from '@scholarweave/research-engine';
import { useLibrary, WorkspaceProvider, type WorkspacePaper } from '../src/lib/workspace-store';
import * as db from '../src/lib/pdf-idb';
import { ResearchHomePage } from '../src/routes/ResearchHomePage';

function paper(id: string): WorkspacePaper {
  return {
    id,
    title: id,
    source: 'upload',
    pageCount: 2,
    text: 'preview',
    hasBinary: true,
    addedAt: id,
    ocrPagesRun: 0,
    mathLines: 0,
    outline: [],
    captions: [],
    chunks: Array.from({ length: 8 }, (_, i) => ({
      id: id + i,
      paperId: id,
      pageStart: (i % 2) + 1,
      pageEnd: (i % 2) + 1,
      chapter: '',
      section: '',
      chunkIndex: i,
      hasMath: false,
      text: (i < 2 ? 'alpha' : 'other') + ' paper ' + id + ' extra' + i,
    })),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it('keeps the index through cold hydration but invalidates on replacement, archive and restore', async () => {
  const a = paper('a'),
    b = paper('b');
  vi.spyOn(db, 'loadPaperMetaList').mockResolvedValue([a, b]);
  let resolve!: (p: db.PaperColdPages) => void;
  const page = new Promise<db.PaperColdPages>((done) => {
    resolve = done;
  });
  vi.spyOn(db, 'loadPaperPages').mockReturnValue(page);
  vi.spyOn(db, 'setArchived').mockResolvedValue(undefined);
  vi.spyOn(db, 'savePaperColdHot').mockResolvedValue(undefined);
  const { result } = renderHook(useLibrary, { wrapper: WorkspaceProvider });
  await waitFor(() => expect(result.current.activePaper.id).toBe('b'));
  const hot = result.current;
  await act(async () =>
    resolve({ id: 'b', text: 'full', pages: [{ num: 1, text: 'full', lines: [] }] }),
  );
  expect(result.current.activePaper.text).toBe('full');
  expect(result.current.chunkIndex).toBe(hot.chunkIndex);
  expect(result.current.selectedChunks).toBe(hot.selectedChunks);
  const check = () => {
    const { papers, searchSelectedChunks, selectedPaperIds } = result.current;
    const oracle = buildChunkSearchIndex(papers.flatMap((p) => p.chunks));
    for (const q of ['alpha', 'other alpha', 'replacement', '论文', '']) {
      expect(searchSelectedChunks(q, 16)).toEqual(
        searchChunksIndexed(oracle, q, { paperIds: selectedPaperIds, topK: 16 }),
      );
    }
  };
  check();
  await act(async () => {
    await result.current.addPaper({ ...b, text: 'replacement '.repeat(80) });
  });
  expect(result.current.chunkIndex).not.toBe(hot.chunkIndex);
  expect(result.current.searchSelectedChunks('replacement')).not.toHaveLength(0);
  check();
  await act(async () => result.current.removePaper('a'));
  check();
  await act(async () => result.current.restorePaper('a'));
  act(() => result.current.selectPapers(['a'], true));
  check();
  expect(result.current.allChunks[0]?.paperId).toBe('a');
});

it('submits the same ordered evidence through the composer, including after selection changes', async () => {
  const a = paper('a'),
    b = paper('b');
  vi.spyOn(db, 'loadPaperMetaList').mockResolvedValue([a, b]);
  vi.spyOn(db, 'loadPaperPages').mockResolvedValue(null);
  const requests: unknown[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.endsWith('/health')) return Response.json({ defaultLlmConfigured: true });
    requests.push(JSON.parse(String(init?.body)).evidence);
    return new Response(null, { status: 503 });
  });
  render(
    <WorkspaceProvider>
      <ResearchHomePage />
    </WorkspaceProvider>,
  );
  const toggle = await screen.findByRole('checkbox', { name: '纳入对话范围：a' });
  const ask = async (scope: string[]) => {
    const all = [...b.chunks, ...a.chunks];
    const hits = searchChunksIndexed(buildChunkSearchIndex(all), 'alpha', {
      topK: 16,
      paperIds: scope,
    });
    const first = hits.slice(0, 5).map((h) => h.chunk);
    const neighbors = all.filter(
      (c) =>
        scope.includes(c.paperId) &&
        first.some((f) => f.paperId === c.paperId && f.pageStart === c.pageStart),
    );
    const previous = [
      ...new Set<HierarchicalChunk>([...first, ...neighbors, ...hits.map((h) => h.chunk)]),
    ].slice(0, 32);
    const input = screen.getByLabelText('输入科研目标或问题');
    fireEvent.change(input, { target: { value: 'alpha' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests.pop()).toEqual(
      previous.map((c) => ({
        paperId: c.paperId,
        page: c.pageStart,
        section: c.section,
        text: c.text,
        original: true,
      })),
    );
  };
  await ask(['b', 'a']);
  fireEvent.click(toggle);
  await ask(['b']);
});

async function copyAnswer(question: string) {
  const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const input = screen.getByLabelText('输入科研目标或问题');
  fireEvent.change(input, { target: { value: question } });
  fireEvent.keyDown(input, { key: 'Enter' });
  fireEvent.click(await screen.findByRole('button', { name: '复制回答' }));
  await screen.findByRole('button', { name: '已复制' });
  expect(writeText).toHaveBeenCalledTimes(1);
  return writeText.mock.calls[0]![0];
}

it('keeps the local sample provenance, excerpt numbers and premise warning on the clipboard', async () => {
  vi.spyOn(db, 'loadPaperMetaList').mockResolvedValue([]);
  vi.stubGlobal('fetch', async () => Response.json({ defaultLlmConfigured: false }));
  render(
    <WorkspaceProvider>
      <ResearchHomePage />
    </WorkspaceProvider>,
  );
  const text = await copyAnswer('Transformer 在 WMT 2014 英译法取得了 28.4 BLEU 吗？');
  expect(text).toMatch(/本地检索.*原文摘录 · 未经模型归纳/);
  expect(text).not.toContain('点击下方编号');
  const rows = text.split('\n').filter((line) => line.startsWith('| [E'));
  expect(rows).toHaveLength(screen.getAllByRole('button', { name: /^打开证据 E/ }).length);
  for (const [i, row] of rows.entries()) {
    expect(row).toContain('[E' + (i + 1) + ']');
    expect(row.split('|')[3]).toMatch(/片段 #\d+.*示例节选 · 非原件/);
  }
  expect(text).toContain('28.4 BLEU on WMT 2014 English-to-German');
  expect(text).toContain(screen.getByText(/本次证据未能核实/).textContent);
});

it('labels only non-original rows of a local fallback without changing the request table', async () => {
  const pdf = paper('pdf');
  pdf.arxivId = '1706.03762v7';
  const abstract = paper('abstract');
  abstract.source = 'arxiv';
  abstract.hasBinary = false;
  const imported = paper('text');
  imported.hasBinary = false;
  const sources = [pdf, abstract, imported];
  for (const source of sources) source.chunks = source.chunks.slice(1, 2);
  vi.spyOn(db, 'loadPaperMetaList').mockResolvedValue(sources);
  vi.spyOn(db, 'loadPaperPages').mockResolvedValue(null);
  let request = '';
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.endsWith('/health'))
      return Response.json({ defaultLlmConfigured: true, defaultModel: 'controlled' });
    request = JSON.parse(String(init?.body)).fallbackText;
    return new Response(null, { status: 503 });
  });
  render(
    <WorkspaceProvider>
      <ResearchHomePage />
    </WorkspaceProvider>,
  );
  await screen.findByRole('checkbox', { name: '纳入对话范围：pdf' });
  const copy = await copyAnswer('alpha');
  expect(request).toContain('点击下方编号核对上下文。');
  expect(request).not.toContain('非原件');
  expect(copy).toContain('| 1706.03762v7 | P.2 | alpha paper pdf extra1 |');
  expect(copy).toContain(
    '| abstract | 片段 #2（arXiv 摘要 · 非原件） | alpha paper abstract extra1 |',
  );
  expect(copy).toContain('| text | 片段 #2（导入文本 · 非原件） | alpha paper text extra1 |');
  expect(copy).not.toContain('示例节选');
});
