import type * as Engine from '@scholarweave/research-engine';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import {
  prepareVizData,
  renderVizCode,
  renderVizSvg,
  runVizCopilot,
} from '@scholarweave/research-engine';
import { CopilotVizPage } from '../src/routes/CopilotVizPage';

const channel = { mode: 'deterministic' };
vi.mock('../src/lib/workspace-store', () => ({
  useWorkspace: () => ({
    papers: [],
    selectedPaperIds: [],
    llmConfig: { mode: channel.mode },
    serverLlm: { ready: true, model: 'controlled' },
  }),
}));
vi.mock('@scholarweave/research-engine', async (importOriginal) => {
  const engine = await importOriginal<typeof Engine>();
  return {
    ...engine,
    prepareVizData: vi.fn(engine.prepareVizData),
    renderVizCode: vi.fn(engine.renderVizCode),
    renderVizSvg: vi.fn(engine.renderVizSvg),
  };
});

it('reuses CSV analysis and renders only active outputs across chart controls', () => {
  const csv = { name: 'study.csv', content: 'Model,A,B\na,1,2\nb,3,4' };
  const { container, rerender } = render(<CopilotVizPage attachedCsv={csv} />);
  const code = () => container.querySelector('pre')?.textContent;
  const calls = () => vi.mocked(renderVizCode).mock.calls.map(([, format]) => format);
  expect(calls()).toEqual(['tikz']);
  fireEvent.change(screen.getByLabelText('指标方向'), { target: { value: 'lower' } });
  expect(screen.getByText(/观测值最低/)).toBeInTheDocument();
  expect(calls()).toEqual(['tikz']);
  expect(renderVizSvg).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'LaTeX 三线表' }));
  expect(code()).toBe(runVizCopilot(csv.content).latexTable);
  fireEvent.click(screen.getByLabelText(/汇总行/));
  expect(code()).toBe(runVizCopilot(csv.content, { includeSummaryRow: false }).latexTable);
  expect(renderVizSvg).toHaveBeenCalledTimes(1);
  fireEvent.change(screen.getByLabelText('期刊主题'), { target: { value: 'ieee' } });
  expect(renderVizSvg).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: 'Mermaid' }));
  expect(code()).toBe(runVizCopilot(csv.content).mermaid);
  expect(calls()).toEqual(['tikz', 'table', 'table', 'mermaid']);
  expect(prepareVizData).toHaveBeenCalledTimes(1);
  const changed = { ...csv, content: csv.content + '\nc,5,6' };
  rerender(<CopilotVizPage attachedCsv={changed} />);
  expect(prepareVizData).toHaveBeenCalledTimes(2);
  expect(code()).toBe(runVizCopilot(changed.content).mermaid);
});

it('cancels manuscript translation on switching away from the model', async () => {
  const fetcher = vi.fn<typeof fetch>().mockImplementation(
    async () =>
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode(': ping\n\n'));
          },
        }),
      ),
  );
  vi.stubGlobal('fetch', fetcher);
  channel.mode = 'auto';
  try {
    const view = render(<CopilotVizPage />);
    fireEvent.click(screen.getByRole('button', { name: '写作自查' }));
    fireEvent.change(screen.getByLabelText('学术草稿'), { target: { value: 'Read this paper.' } });
    fireEvent.click(screen.getByRole('button', { name: '学术英译中' }));
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    channel.mode = 'deterministic';
    view.rerender(<CopilotVizPage />);
    expect(fetcher.mock.calls[0]![1]!.signal!.aborted).toBe(true);
    await vi.waitFor(() => expect(screen.queryByRole('button', { name: '取消翻译' })).toBeNull());
  } finally {
    channel.mode = 'deterministic';
    vi.unstubAllGlobals();
  }
});
