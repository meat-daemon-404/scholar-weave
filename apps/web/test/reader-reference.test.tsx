import { render, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ReaderRagPage } from '../src/routes/ReaderRagPage';

const referenceLines = [
  'Ann Lee, Pat',
  'Jones, Ada Archer and Tom Pike.',
  '2024. A long',
  'research title. Journal of',
  'Fieldwork, 121–123.',
];
const rows = ['Previous reference.', ...referenceLines, 'Next reference.'];
const paper = {
  id: 'source',
  source: 'upload',
  title: 'Source',
  pageCount: 1,
  hasBinary: true,
  pages: [
    {
      num: 1,
      text: rows.join('\n'),
      lines: rows.map((str, i) => ({ str, x: 100, y: 600 - i * 12, h: 10, w: 180 })),
    },
  ],
  outline: [],
  captions: [],
  chunks: [],
};
const target = { paperId: paper.id, page: 1, snippet: referenceLines[0], referenceLines };
const clear = vi.fn();
vi.mock('../src/lib/workspace-store', () => ({
  useLibrary: () => ({ activePaper: paper, papers: [paper], allChunks: [] }),
  useRuntime: () => ({ llmConfig: { mode: 'deterministic' }, serverLlm: { ready: false } }),
  useStudioUi: () => ({ activeCitationTarget: target, setActiveCitationTarget: clear }),
}));
const doc = {
  numPages: 1,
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
it('marks only the bibliography entry in the original and transcript with one focused anchor', async () => {
  const { container } = render(<ReaderRagPage />);
  await waitFor(() =>
    expect(container.querySelectorAll('.pdf-window .pdf-line-mark')).toHaveLength(5),
  );
  expect(container.querySelectorAll('.pdf-stage .pdf-line-mark')).toHaveLength(5);
  expect(
    Array.from(container.querySelectorAll('.reader-lines mark'), (m) => m.textContent),
  ).toEqual(referenceLines);
  const active = container.querySelectorAll('[aria-current="location"]');
  expect(active).toHaveLength(1);
  expect(active[0]).toHaveFocus();
  expect(active[0]).toHaveTextContent(referenceLines[0]!);
  expect(container.querySelector('.reader-position')).toHaveTextContent('第 2–6 行');
});
