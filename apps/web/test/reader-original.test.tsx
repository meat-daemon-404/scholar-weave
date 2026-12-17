import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ReaderRagPage } from '../src/routes/ReaderRagPage';

const rows = [
  'Table 2: Comparative scores',
  'Transformer (big) 28.4 41.8',
  '6 Results',
  '6.1 Machine Translation',
  'The score is 41.0 BLEU.',
  '6.2 Model Variations',
];
const paper = {
  id: 'source',
  title: 'Original',
  source: 'upload',
  hasBinary: true,
  pageCount: 8,
  pages: [{ num: 8, text: rows.join('\n'), lines: rows.map((str) => ({ str, x: 0, y: 0 })) }],
  outline: ['Results', 'Machine Translation', 'Model Variations'].map((title, i) => ({
    id: 'bookmark-' + i,
    title,
    level: 1,
    page: 8,
  })),
  captions: [{ label: 'Table 2', page: 8, caption: 'Comparative scores' }],
  chunks: [],
};
const target = {
  paperId: paper.id,
  page: 8,
  snippet: '41.0',
  anchorLine: rows[4],
};
const clear = vi.fn();
vi.mock('../src/lib/workspace-store', () => ({
  useLibrary: () => ({ activePaper: paper, papers: [paper], allChunks: [] }),
  useRuntime: () => ({ llmConfig: { mode: 'deterministic' }, serverLlm: { ready: false } }),
  useStudioUi: () => ({ activeCitationTarget: target, setActiveCitationTarget: clear }),
}));
const doc = {
  numPages: 8,
  getPage: async () => ({
    getViewport: () => ({
      width: 500,
      height: 700,
      convertToViewportPoint: (x: number, y: number) => [x, 700 - y],
    }),
    render: () => ({ cancel: vi.fn(), promise: Promise.resolve() }),
  }),
};
vi.mock('../src/lib/use-pdf-document', () => ({ usePdfDocument: () => ({ doc }) }));

it('tracks the printed heading above the selected line and returns from a table to that exact anchor', async () => {
  const { container } = render(<ReaderRagPage />);
  await screen.findByRole('region', { name: '引用上下文' });
  const chapter = screen.getByRole('button', { name: /6.1 Machine Translation/ });
  const marked = () => container.querySelector('.reader-line[aria-current] mark');
  expect(chapter).toHaveAttribute('aria-current', 'true');
  expect(marked()).toHaveTextContent('41.0');
  fireEvent.click(screen.getByRole('button', { name: /Table 2/ }));
  expect(chapter).not.toHaveAttribute('aria-current');
  expect(marked()).toHaveTextContent('Table 2: Comparative scores');
  fireEvent.click(screen.getByRole('button', { name: '返回上一位置' }));
  expect(chapter).toHaveAttribute('aria-current', 'true');
  expect(marked()).toHaveTextContent('41.0');
  fireEvent.click(screen.getByRole('button', { name: '在原页定位第 2 行' }));
  expect(marked()).toHaveTextContent('41.8');
});
