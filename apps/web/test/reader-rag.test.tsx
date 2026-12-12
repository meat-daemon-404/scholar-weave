import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ResearchTurn } from '../src/components/ResearchTurn';
import type { ChatTurn } from '../src/lib/use-research-chat';
import { ReaderRagPage } from '../src/routes/ReaderRagPage';
import type { CitationTarget, WorkspacePaper } from '../src/lib/workspace-store';
import type { PaperColdPages } from '../src/lib/pdf-idb';

const store = vi.hoisted(() => ({
  paper: null as WorkspacePaper | null,
  papers: [] as WorkspacePaper[],
  citation: null as CitationTarget | null,
  clear: vi.fn(),
  select: vi.fn(),
  open: vi.fn(),
  load: vi.fn(),
  cloudReady: false,
}));

vi.mock('../src/lib/workspace-store', () => ({
  useLibrary: () => ({
    activePaper: store.paper,
    papers: store.papers,
    allChunks: [],
    addPaper: vi.fn(),
    setActivePaperId: store.select,
  }),
  useRuntime: () => ({
    llmConfig: { mode: 'auto', apiKey: '', model: '', baseUrl: '' },
    serverLlm: { ready: store.cloudReady, model: '' },
  }),
  useStudioUi: () => ({
    activeCitationTarget: store.citation,
    setActiveCitationTarget: store.clear,
    openCitationInReader: store.open,
  }),
}));

vi.mock('../src/lib/pdf-idb', () => ({
  loadPaperPages: store.load,
  loadPdfBinary: async () => null,
}));

function makePaper(id: string, text: string, hasBinary = false): WorkspacePaper {
  return {
    id,
    text,
    hasBinary,
    title: id,
    source: 'upload',
    pageCount: 2,
    outline: [],
    captions: [],
    chunks: [],
    mathLines: 0,
    ocrPagesRun: 0,
    addedAt: '',
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  store.paper = null;
  store.papers = [];
  store.citation = null;
  store.cloudReady = false;
});

describe('bilingual reader', () => {
  it('jumps to a real bibliography row and returns to the exact source paragraph', () => {
    store.paper = makePaper(
      'Paper',
      'Opening note [9].\n\nThis method builds on prior work [2].\fReferences\n[2] J. Author. A real prior study. 2026.',
    );
    store.papers = [store.paper];
    render(<ReaderRagPage />);
    expect(screen.getByRole('button', { name: '全文翻译' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: '跳至参考文献 9' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '跳至参考文献 2' }));
    expect(screen.getByRole('article', { name: '参考文献 2' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: '返回引用段落' }));
    expect(screen.getByRole('article', { name: '第 1 页，段落 2' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: /This method builds on prior work/ }));
    expect(screen.getByRole('article', { name: '第 1 页，段落 2' })).toHaveFocus();
  });

  it('translates through the last page and reports each completed paragraph', async () => {
    const english = Array.from(
      { length: 15 },
      (_, index) => 'Extended evidence paragraph ' + index + '.',
    ).join('\n\n');
    store.paper = makePaper('Whole paper', english + '\f我们评估原始研究的结论。');
    store.papers = [store.paper];
    store.cloudReady = true;
    const translate = vi.fn(async (_url: string, init: RequestInit) => {
      const input = JSON.parse(JSON.parse(String(init.body)).goal) as Array<{ language: string }>;
      const messages = [
        { meta: { mode: 'llm-grounded' } },
        {
          delta: JSON.stringify(
            input.map((item) =>
              item.language === 'English' ? 'We evaluate the conclusion.' : '原文段落精译。',
            ),
          ),
        },
      ];
      const body =
        messages.map((message) => 'data: ' + JSON.stringify(message) + '\n\n').join('') +
        'data: [DONE]\n\n';
      const bytes = new TextEncoder().encode(body);
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(bytes);
            controller.close();
          },
        }),
      );
    });
    vi.stubGlobal('fetch', translate);
    try {
      render(<ReaderRagPage />);
      fireEvent.click(screen.getByRole('button', { name: '全文翻译' }));
      expect(await screen.findByText('We evaluate the conclusion.')).toBeInTheDocument();
      expect(screen.getByRole('progressbar', { name: '段落翻译进度' })).toHaveAttribute(
        'value',
        '16',
      );
      expect(screen.getAllByText('原文段落精译。')).toHaveLength(15);
      expect(translate).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('waits for the requested document and highlights only a matching line from its delayed pages', async () => {
    const first = makePaper('One', 'First paper.');
    const second = makePaper('Two', '', true);
    store.papers = [first, second];
    store.paper = first;
    store.citation = {
      paperId: second.id,
      snippet: 'The target evidence is on this line.',
      page: 2,
    };
    let resolvePages: (pages: PaperColdPages) => void = () => {
      throw new Error('Missing cold page read');
    };
    store.load.mockImplementation(
      () =>
        new Promise<PaperColdPages>((resolve) => {
          resolvePages = resolve;
        }),
    );
    const { rerender, container } = render(<ReaderRagPage />);
    expect(store.clear).not.toHaveBeenCalled();

    store.paper = second;
    rerender(<ReaderRagPage />);
    expect(screen.getByText('正在加载文献原文…')).toBeInTheDocument();
    expect(store.clear).not.toHaveBeenCalled();
    await act(async () =>
      resolvePages({
        id: second.id,
        text: '\fOrdinary line.\nThe target evidence is on this line.',
        pages: [
          { num: 2, text: 'Ordinary line.\nThe target evidence is on this line.', lines: [] },
        ],
      }),
    );
    await waitFor(() =>
      expect(container.querySelector('[aria-current="location"]')).toHaveTextContent(
        'The target evidence is on this line.',
      ),
    );
    expect(store.clear).toHaveBeenCalledWith(null);

    store.citation = {
      paperId: second.id,
      snippet: 'Unrelated conjecture about atomic events.',
      page: 2,
    };
    rerender(<ReaderRagPage />);
    expect(await screen.findByText(/未找到可高亮/)).toBeInTheDocument();
    expect(container.querySelector('[aria-current="location"]')).toBeNull();
  });
});

describe('evidence reveal', () => {
  it('keeps drafts out of copy and passes the exact citation through to the focused source', async () => {
    const snippet = 'Trees produced 76 fruits';
    const originalLine = 'Field trial. ' + snippet + ' in group Alpine.';
    store.paper = {
      ...makePaper('Orchard', 'First section.\fResults\n' + originalLine),
      source: 'demo',
    };
    store.papers = [store.paper];
    const source = {
      paperId: store.paper.id,
      evidenceId: 1,
      label: 'Orchard',
      page: 2,
      section: 'Results',
      original: false,
      snippet,
    };
    const turn: ChatTurn = {
      id: 'field',
      goal: 'Alpine?',
      renderedAnswer: 'Alpine [E1]',
      reasoningText: '',
      steps: [],
      recalledAntibodies: [],
      evidenceSnippets: [source],
      streaming: true,
      mode: 'llm-grounded',
      modelUsed: 'test',
      blockedNumbers: [],
      blockedCitations: [],
    };
    const makeTurn = (fields: Partial<ChatTurn>) => (
      <ResearchTurn turn={{ ...turn, ...fields }} onOpenCitation={store.open} />
    );
    const copy = () => screen.queryByRole('button', { name: '复制回答' });
    const { rerender } = render(makeTurn({}));
    expect(screen.getByRole('status')).toHaveTextContent('待核对');
    expect(copy()).toBeNull();

    rerender(
      makeTurn({
        streaming: false,
        canCopy: false,
        status: '草稿已隔离',
        blockedNumbers: ['99'],
        excerpts: [{ source, text: originalLine }],
      }),
    );
    expect(screen.getByRole('status')).toHaveTextContent('草稿已隔离');
    expect(copy()).toBeNull();
    expect(screen.getByRole('button', { name: /打开证据 E1/ })).toHaveTextContent('非原件');

    rerender(
      makeTurn({ streaming: false, canCopy: true, status: '已比对数值和引用 · 语义待复核' }),
    );
    expect(screen.getByRole('status')).toHaveTextContent('语义待复核');
    expect(copy()).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: /打开证据 E1/ }));
    expect(store.open).toHaveBeenCalledWith(source);

    store.citation = store.open.mock.calls[0]![0];
    rerender(<ReaderRagPage />);
    const region = await screen.findByRole('region', { name: '引用上下文' });
    expect(region).toHaveTextContent('E1');
    expect(region).toHaveTextContent('示例节选 · 非原件');
    expect(region).toHaveTextContent('节选 2 · 第 2 行');
    const hit = region.querySelector('[aria-current="location"]');
    expect(hit).toHaveFocus();
    expect(hit).toHaveTextContent(originalLine);
    expect(hit?.querySelector('mark')).toHaveTextContent(snippet);
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(screen.queryByRole('region', { name: '引用上下文' })).toBeNull();
    expect(screen.getByText('First section.')).toBeInTheDocument();
  });

  it('identifies approximate OCR matches without inserting or marking the requested words', async () => {
    const actual = 'Recorded harvest measurements are still being checked.';
    store.paper = {
      ...makePaper('Scan', actual, true),
      pages: [{ num: 1, ocrStatus: 'recognized', text: actual, lines: [] }],
    };
    store.papers = [store.paper];
    store.citation = { paperId: 'Scan', page: 1, snippet: 'Estimated harvest measurements' };
    render(<ReaderRagPage />);
    const region = await screen.findByRole('region', { name: '引用上下文' });
    expect(region).toHaveTextContent('OCR 识别文本 · 请对照原件');
    expect(region).toHaveTextContent('近似匹配');
    expect(region).not.toHaveTextContent('Estimated');
    expect(region.querySelector('[aria-current="location"]')).toHaveTextContent(actual);
    expect(region.querySelector('mark')).toBeNull();
  });
});
