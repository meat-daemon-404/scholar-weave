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
