import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

it('keeps examples opt-in and lets keyboard users zoom, choose a paper and clear a traced path', () => {
  render(<DiscoveryGraphPage />);
  const button = (name: string) => screen.getByRole('button', { name });
  expect(screen.getByText('工作区引用网络 · 0 篇 · 0 条引用')).toBeInTheDocument();
  expect(screen.queryByLabelText('可滚动引用图谱')).toBeNull();

  fireEvent.click(button('查看示例图谱'));
  const plot = screen.getByRole('region', { name: '可滚动引用图谱' });
  expect(within(plot).getAllByRole('button')).toHaveLength(22);
  expect(screen.queryByRole('tooltip')).toBeNull();
  const zoom = screen.getByLabelText('缩放比例');
  fireEvent.keyDown(plot, { key: '+' });
  expect(zoom).toHaveTextContent('125%');
  fireEvent.keyDown(plot, { key: '0' });
  expect(zoom).toHaveTextContent('100%');
  fireEvent.keyDown(plot, { key: '-', ctrlKey: true });
  expect(zoom).toHaveTextContent('100%');

  const attention = button('Attention Is All You Need');
  fireEvent.keyDown(attention, { key: 'Enter' });
  expect(attention).toHaveAttribute('aria-pressed', 'true');
  const target = screen.getByLabelText('选择路径终点文献');
  fireEvent.change(target, { target: { value: 'deepseek-r1-2025' } });
  expect(screen.getByText('路径（1 跳）')).toBeInTheDocument();
  fireEvent.click(button('清除路径'));
  expect(target).toHaveValue('');
  expect(screen.queryByText('路径（1 跳）')).toBeNull();

  fireEvent.click(button('生成图谱简报'));
  expect(screen.getByText(/并非工作区文献的核对结果/)).toBeInTheDocument();
  fireEvent.click(button('返回工作区图谱'));
  expect(screen.queryByText(/并非工作区文献的核对结果/)).toBeNull();
  expect(screen.queryByLabelText('可滚动引用图谱')).toBeNull();
  expect(workspace.addPaper).not.toHaveBeenCalled();
});

it('reveals the entire path across communities and keeps the opt-in arXiv watch on its 11-minute interval', async () => {
  vi.useFakeTimers();
  const search = vi
    .fn()
    .mockResolvedValue({ ok: true, json: async () => ({ ok: true, data: [] }) });
  vi.stubGlobal('fetch', search);
  try {
    const view = render(<DiscoveryGraphPage />);
    fireEvent.change(screen.getByLabelText('研究关键词'), { target: { value: 'graph' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '联网检索 arXiv' })));
    await act(async () => fireEvent.click(screen.getByRole('checkbox', { name: /11 分钟/ })));
    const requests = search.mock.calls.length;
    expect(requests).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: '查看示例图谱' }));
    fireEvent.click(screen.getByRole('button', { name: /注意力与语言模型/ }));
    const input = screen.getByLabelText('定位图谱节点');
    fireEvent.change(input, { target: { value: '1706.03762' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByRole('button', { name: 'Attention Is All You Need' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.change(screen.getByLabelText('选择路径终点文献'), {
      target: { value: 'deepseek-r1-2025' },
    });
    expect(screen.getByRole('button', { name: /全部社区/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: /^DeepSeek-R1:/ })).toBeInTheDocument();
    await act(async () => vi.advanceTimersByTimeAsync(11 * 60_000 - 1));
    expect(search).toHaveBeenCalledTimes(requests);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(search).toHaveBeenCalledTimes(requests + 1);
    view.unmount();
    await vi.advanceTimersByTimeAsync(11 * 60_000);
    expect(search).toHaveBeenCalledTimes(requests + 1);
  } finally {
    vi.useRealTimers();
  }
});
