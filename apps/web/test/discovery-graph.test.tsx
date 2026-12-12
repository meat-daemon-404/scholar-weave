import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DiscoveryGraphPage } from '../src/routes/DiscoveryGraphPage';

const { workspace, loadPages, loadPdf } = vi.hoisted(() => ({
  workspace: {
    papers: [] as {
      id: string;
      title: string;
      source: string;
      hasBinary: boolean;
      text: string;
      pages?: unknown[];
    }[],
    addPaper: vi.fn(),
    openCitationInReader: vi.fn(),
    researchProfile: { major: '', courseTopics: [], direction: '' },
  },
  loadPages: vi.fn(),
  loadPdf: vi.fn(),
}));

vi.mock('../src/lib/workspace-store', () => ({ useWorkspace: () => workspace }));
vi.mock('../src/lib/pdf-idb', () => ({ loadPaperPages: loadPages }));
vi.mock('../src/components/arxiv-pdf-loader', () => ({ fetchAndParseArxivPdf: loadPdf }));

beforeEach(() => {
  workspace.papers = [];
  vi.resetAllMocks();
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it('builds a work-only graph from cold pages and opens the bibliography evidence', async () => {
  workspace.papers = [
    {
      id: 'source',
      title: 'Source Field Study',
      source: 'upload',
      hasBinary: true,
      text: 'Metadata only',
    },
    {
      id: 'target',
      title: 'Earlier Field Study',
      source: 'upload',
      hasBinary: true,
      text: 'Original',
      pages: [{}],
    },
    { id: 'demo', title: 'Demo outside graph', source: 'demo', hasBinary: false, text: '' },
  ];
  const snippet = '[1] A. Sample. Earlier Field Study. 2016.';
  loadPages.mockResolvedValue({ id: 'source', text: `Paper body\fReferences\n${snippet}` });
  render(<DiscoveryGraphPage />);

  const evidence = await screen.findByRole('button', {
    name: /Source Field Study → Earlier Field Study/,
  });
  expect(screen.getByText('工作区引用网络 · 2 篇 · 1 条引用')).toBeInTheDocument();
  expect(loadPages).toHaveBeenCalledWith('source');
  expect(screen.queryByRole('button', { name: 'Demo outside graph' })).toBeNull();
  fireEvent.click(evidence);
  expect(workspace.openCitationInReader).toHaveBeenCalledWith({
    paperId: 'source',
    page: 2,
    snippet,
  });
});

it('tries PDF first and saves an abstract only after explicit fallback', async () => {
  const search = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({
      ok: true,
      data: [
        {
          arxivId: '2412.00001v2',
          title: 'Photon Statistics',
          authors: ['Author'],
          year: 2024,
          abstract: 'Code: https://github.com/author/photon.',
          categories: [],
        },
      ],
    }),
  });
  vi.stubGlobal('fetch', search);
  loadPdf.mockRejectedValueOnce(new Error('upstream unavailable'));
  render(<DiscoveryGraphPage />);
  fireEvent.change(screen.getByRole('textbox', { name: '研究关键词' }), {
    target: { value: 'photon' },
  });
  fireEvent.click(screen.getByRole('button', { name: '联网检索 arXiv' }));
  const importButton = await screen.findByRole('button', { name: '导入完整 PDF' });
  expect(screen.getByRole('link', { name: /代码仓库/ })).toHaveAttribute(
    'href',
    'https://github.com/author/photon',
  );
  fireEvent.click(importButton);
  const fallback = await screen.findByRole('button', { name: '仅保存摘要' });
  expect(loadPdf).toHaveBeenCalledWith(
    '2412.00001v2',
    expect.objectContaining({ id: 'arxiv-2412.00001v2' }),
  );
  expect(workspace.addPaper).not.toHaveBeenCalled();
  fireEvent.click(fallback);
  await waitFor(() =>
    expect(workspace.addPaper).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'arxiv-2412.00001v2',
        source: 'arxiv',
        hasBinary: false,
        text: expect.stringContaining('Abstract'),
      }),
    ),
  );
});
