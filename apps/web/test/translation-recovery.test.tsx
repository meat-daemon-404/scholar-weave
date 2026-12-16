import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ReaderRagPage } from '../src/routes/ReaderRagPage';
import { TRANSLATION_BATCH_SIZE } from '../src/lib/academic-translation';

const source = 'a'.repeat(TRANSLATION_BATCH_SIZE) + 'See [3].';
const paper = {
  id: 'one',
  text: source,
  title: 'Paper',
  pageCount: 1,
  chunks: [],
  captions: [],
  outline: [],
};
const serverLlm = { ready: false, model: '' };
let config = { mode: 'byok', apiKey: 'mock', baseUrl: '', model: 'test' };
vi.mock('../src/lib/workspace-store', () => ({
  useLibrary: () => ({ activePaper: paper, papers: [paper], allChunks: [] }),
  useRuntime: () => ({ llmConfig: config, serverLlm }),
  useStudioUi: () => ({}),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  paper.id = 'one';
  paper.text = source;
  config.apiKey = 'mock';
});

function stream(text: string) {
  return new Response(
    'data: {"meta":{"mode":"llm-grounded"}}\n\n' +
      'data: ' +
      JSON.stringify({ delta: JSON.stringify([text]) }) +
      '\n\n' +
      'data: [DONE]\n\n',
  );
}

function start() {
  fireEvent.click(screen.getByRole('button', { name: '全文翻译' }));
}

it('resumes a stopped paragraph without exposing partial text or replaying validated calls', async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(stream('第一部分'))
    .mockImplementationOnce(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason));
        }),
    )
    .mockResolvedValueOnce(stream('参阅 ⟦SW0⟧。'));
  vi.stubGlobal('fetch', fetcher);
  render(<ReaderRagPage />);
  start();
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  fireEvent.click(screen.getByRole('button', { name: '停止翻译' }));
  await screen.findByText(/已停止/);
  expect(screen.queryByText(/第一部分/)).toBeNull();
  start();
  await screen.findByText(/第一部分.*参阅 \[3\]/);
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(fetcher.mock.calls[2]![1]!.body).toEqual(fetcher.mock.calls[1]![1]!.body);
});

it.each(['same', 'paper', 'source', 'credential'])(
  'rejects bad placeholders, retry with %s',
  async (change) => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(stream('第一部分'))
      .mockResolvedValueOnce(stream('引用丢失'));
    vi.stubGlobal('fetch', fetcher);
    const view = render(<ReaderRagPage />);
    start();
    await screen.findByText(/未保留全部公式/);
    expect(screen.queryByText(/第一部分/)).toBeNull();
    if (change === 'paper') paper.id = 'two';
    if (change === 'source') paper.text = source + ' More.';
    if (change === 'credential') config = { ...config, apiKey: 'replacement' };
    if (change !== 'same') fetcher.mockResolvedValueOnce(stream('重新开始'));
    fetcher.mockResolvedValueOnce(stream('参阅 ⟦SW0⟧。'));
    view.rerender(<ReaderRagPage />);
    start();
    await screen.findByText(change === 'same' ? /第一部分.*参阅/ : /重新开始.*参阅/);
    expect(fetcher).toHaveBeenCalledTimes(change === 'same' ? 3 : 4);
  },
);

it('switching to offline interrupts the current part before any later part is sent', async () => {
  let release!: (response: Response) => void;
  const delayed = new Promise<Response>((resolve) => {
    release = resolve;
  });
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValue(stream('参阅 ⟦SW0⟧。'))
    .mockImplementationOnce(() => delayed);
  vi.stubGlobal('fetch', fetcher);
  const previous = config;
  try {
    const view = render(<ReaderRagPage />);
    start();
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    config = { ...config, mode: 'deterministic' };
    view.rerender(<ReaderRagPage />);
    const cancelled = fetcher.mock.calls[0]![1]!.signal!.aborted;
    release(stream('先前通道'));
    await vi.waitFor(() => expect(screen.queryByRole('button', { name: '停止翻译' })).toBeNull());
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(cancelled).toBe(true);
    expect(screen.queryByText(/先前通道/)).toBeNull();
    expect(await screen.findByText(/已停止/)).toBeVisible();
  } finally {
    config = previous;
  }
});
