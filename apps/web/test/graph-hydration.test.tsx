import { act, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { buildCitationGraph } from '@scholarweave/research-engine';
import { DiscoveryGraphPage } from '../src/routes/DiscoveryGraphPage';

const { workspace, loadPages } = vi.hoisted(() => ({
  workspace: {
    papers: [
      {
        id: 'source',
        title: 'New Study',
        source: 'upload',
        hasBinary: true,
        text: 'preview',
        pages: [] as unknown[],
      },
      {
        id: 'target',
        title: 'Earlier Study',
        source: 'upload',
        hasBinary: true,
        text: 'body',
        pages: [{}],
      },
    ],
    researchProfile: { major: '', courseTopics: [], direction: '' },
  },
  loadPages: vi.fn(),
}));
vi.mock('../src/lib/workspace-store', () => ({ useWorkspace: () => workspace }));
vi.mock('../src/lib/pdf-idb', () => ({ loadPaperPages: loadPages }));
vi.mock('../src/components/arxiv-pdf-loader', () => ({ fetchAndParseArxivPdf: vi.fn() }));
vi.mock(import('@scholarweave/research-engine'), async (importOriginal) => {
  const api = await importOriginal();
  return { ...api, buildCitationGraph: vi.fn(api.buildCitationGraph) };
});

it('only builds the full graph once per revision and never uses stale cold evidence', async () => {
  const fullBuilds = () =>
    vi.mocked(buildCitationGraph).mock.calls.filter(([papers]) => papers.length > 0);
  const delayed = Promise.withResolvers<{ text: string }>();
  loadPages.mockReturnValueOnce(delayed.promise);
  const view = render(<DiscoveryGraphPage />);
  expect(screen.getByText(/正在读取已保存的全文/)).toBeInTheDocument();
  expect(fullBuilds()).toHaveLength(0);
  await act(async () => delayed.resolve({ text: 'Body\fReferences\n[1] "Earlier Study"' }));
  expect(screen.getByText('工作区引用网络 · 2 篇 · 1 条引用')).toBeInTheDocument();
  expect(fullBuilds()).toHaveLength(1);
  workspace.papers = workspace.papers.map((p) => ({ ...p, pages: [{}] }));
  await act(async () => view.rerender(<DiscoveryGraphPage />));
  expect(screen.getByText('工作区引用网络 · 2 篇 · 0 条引用')).toBeInTheDocument();
  expect(fullBuilds()).toHaveLength(2);
  expect(loadPages).toHaveBeenCalledTimes(1);
});
