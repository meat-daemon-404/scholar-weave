import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  buildChunkSearchIndex,
  hierarchicalChunk,
  searchChunksIndexed,
} from '@scholarweave/research-engine';
import { ResearchTurn } from '../src/components/ResearchTurn';
import { useResearchChat } from '../src/lib/use-research-chat';
import { requestedScope } from '../src/lib/evidence-scope';
import { searchWithCoverage } from '../src/lib/evidence-search';
import type { WorkspacePaper } from '../src/lib/workspace-store';

const state = vi.hoisted(() => ({
  papers: [] as WorkspacePaper[],
  selected: [] as string[],
  audit: vi.fn(),
  delivery: vi.fn(),
  mode: 'auto',
}));
vi.mock('../src/lib/workspace-store', () => ({
  useLibrary: () => {
    const selectedChunks = state.papers
      .filter((p) => state.selected.includes(p.id))
      .flatMap((p) => p.chunks);
    const index = buildChunkSearchIndex(selectedChunks);
    return {
      papers: state.papers,
      selectedPaperIds: state.selected,
      selectedChunks,
      searchSelectedChunks: (goal: string, topK: number, paperId?: string) =>
        searchChunksIndexed(index, goal, { topK, paperId }),
    };
  },
  useRuntime: () => ({
    delivery: null,
    setDelivery: state.delivery,
    antibodies: [],
    addAntibody: vi.fn(),
    serverLlm: { ready: true, model: 'test' },
    llmConfig: { mode: state.mode },
    researchProfile: { major: '', direction: '', courseTopics: [] },
    appendAuditLog: state.audit,
  }),
}));

function paper(id: string, pages: string[], original = true): WorkspacePaper {
  const text = pages.join('\f');
  return {
    id,
    title: id,
    text,
    source: original ? 'upload' : 'demo',
    pages: pages.map((text, i) => ({ text, num: i + 1, lines: [] })),
    chunks: hierarchicalChunk(id, text),
    pageCount: pages.length,
    hasBinary: original,
    sha256: id,
    outline: [],
    captions: [],
    mathLines: 0,
    ocrPagesRun: 0,
    addedAt: '',
  };
}

const comparison = '仅比较两篇论文的原文。Transformer 与 BERT 的训练目标有何不同？';
const first = 'The decoder predicts next-token probabilities.';
const second = 'The training loss combines masked LM likelihood and next sentence prediction.';
const withheld = 'Unexpected error 9561 [E1]。差值为 487.2 [E2]。';
const stream = (delta: string) =>
  new Response('data: ' + JSON.stringify({ delta }) + '\n\ndata: [DONE]\n\n');
const requests: {
  evidence: { paperId: string; text: string; page: number }[];
  enableReAct: boolean;
  systemPrompt: string;
}[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  state.mode = 'auto';
  state.papers = [
    paper('first', ['Transformer model architecture.', first]),
    paper('second', ['BERT ablation without the masked language model.', second]),
    paper('demo', ['Excluded example training objective.'], false),
  ];
  state.selected = state.papers.map((p) => p.id);
  requests.length = 0;
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)));
    return stream(requests.length === 1 ? withheld : second + ' [E1]');
  });
});
afterEach(() => vi.unstubAllGlobals());

it('ranks a relevant passage from each paper; a title-only hit does not establish coverage', () => {
  const { result } = renderHook(() => useResearchChat());
  expect(requests).toHaveLength(0);
  const index = buildChunkSearchIndex(state.papers.flatMap((p) => p.chunks));
  const found = searchWithCoverage(comparison, ['first', 'second', 'absent'], (q, topK, paperId) =>
    searchChunksIndexed(index, q, { topK, paperId }),
  );
  expect(found.hits.slice(0, 2).map((h) => h.chunk.text)).toEqual([first, second]);
  expect(found.trace).toContain('2 / 3');
  expect(found.hits.every((h) => h.chunk.paperId !== 'demo')).toBe(true);
  expect(result.current.turns).toHaveLength(0);
});

it('keeps generated assertions hidden, then rechecks just the chosen original in a new turn', async () => {
  const { result } = renderHook(() => useResearchChat());
  await act(() => result.current.sendGoal(comparison, 'composer'));
  const turn = result.current.turns[0]!;
  expect(turn.isolated).toBe(true);
  expect(turn.comparison).toMatchObject({ count: 2, total: 2 });
  expect(turn.comparison?.passages.map((p) => p.text)).toEqual([first, second]);
  expect(requests[0]!.enableReAct).toBe(false);
  expect(requests[0]!.evidence.slice(0, 2).map((e) => e.text)).toEqual([first, second]);
  expect(JSON.stringify(requests)).not.toContain('Excluded example');
  const open = vi.fn();
  const { container } = render(
    <ResearchTurn turn={turn} onOpenCitation={open} onRecheck={result.current.recheck} />,
  );
  fireEvent.click(screen.getByText(/逐项核对与追问/));
  expect(container).not.toHaveTextContent(/9561|487\.2|Unexpected error/);
  expect(screen.queryByRole('button', { name: '复制回答' })).toBeNull();
  expect(screen.getByLabelText('待核项')).toHaveDisplayValue(/第 1 句/);
  fireEvent.change(screen.getByLabelText('待核项'), { target: { value: '1' } });
  expect(screen.getByLabelText('待核项')).toHaveDisplayValue(/第 2 句.*差值/);
  expect(screen.getByLabelText('对照原文')).toHaveValue('2');
  fireEvent.click(screen.getByRole('button', { name: /training loss combines/ }));
  expect(open).toHaveBeenCalledWith(expect.objectContaining({ paperId: 'second', page: 2 }));
  expect(requests).toHaveLength(1);
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '仅据 E2 追问' }));
  });
  expect(requests).toHaveLength(2);
  expect(requests[1]!.enableReAct).toBe(false);
  expect(requests[1]!.evidence.map((e) => e.text)).toEqual([second]);
  expect(JSON.stringify(requests[1])).not.toMatch(/9561|487\.2|next-token|Excluded example/);
  expect(result.current.turns[0]!.canCopy).toBe(false);
  expect(result.current.turns[1]!.canCopy).toBe(true);
  expect(result.current.turns[1]!.evidenceSnippets[0]).toMatchObject({
    evidenceId: 1,
    paperId: 'second',
  });
});

it('will not replay a deselected source, search outside an absent page, or use the model', async () => {
  const { result, rerender } = renderHook(() => useResearchChat());
  await act(() => result.current.sendGoal(comparison, 'composer'));
  const turn = result.current.turns[0]!;
  state.selected = ['second'];
  rerender();
  await act(async () => {
    await result.current.recheck(turn, turn.review!.items[0]!, 1);
  });
  expect(result.current.turns[1]!.renderedAnswer).toContain('取消勾选');
  await act(() => result.current.sendGoal('只看第 99 页，这篇论文训练花了多久？', 'composer'));
  expect(result.current.turns[2]!.renderedAnswer).toContain('没有请求模型');
  expect(result.current.turns[2]!.evidenceSnippets).toHaveLength(0);
  expect(requests).toHaveLength(1);
  expect([...requestedScope('只比较 pp. 2–4')!.pages]).toEqual([2, 3, 4]);
});

it('does not release a follow-up that omits its only citation', async () => {
  const { result } = renderHook(() => useResearchChat());
  await act(() => result.current.sendGoal(comparison, 'composer'));
  const turn = result.current.turns[0]!;
  vi.stubGlobal('fetch', async () => stream('Uncited answer.'));
  await act(async () => {
    await result.current.recheck(turn, turn.review!.items[0]!, 2);
  });
  expect(result.current.turns[1]!.canCopy).toBe(false);
  expect(result.current.turns[1]!.isolated).toBe(true);
  expect(result.current.turns[1]!.renderedAnswer).not.toContain('Uncited answer');
});

it.each(['The encoder uses attention.', 'We did not report precision. Recall was not measured.'])(
  'stops before the model when every requested goal lacks a candidate: %s',
  async (text) => {
    state.papers = [paper('r', [text])];
    state.selected = ['r'];
    const { result } = renderHook(() => useResearchChat());
    await act(() => result.current.sendGoal('核对文中精确率和召回率', 'composer'));
    expect(requests).toHaveLength(0);
    const turn = result.current.turns[0]!;
    expect(turn.mode).toBe('deterministic');
    expect(turn.renderedAnswer).toContain('未请求模型');
    expect(turn.steps.find((s) => s.title.startsWith('待补证'))?.title).toContain(
      '精确率 / 召回率',
    );
    if (text.includes('Recall')) expect(turn.evidenceSnippets[0]?.paperId).toBe('r');
  },
);
it('checks separate-paper wording in the citation gate as well as the retrieval plan', async () => {
  state.papers = [paper('a', ['The accuracy was 81%.']), paper('b', ['The accuracy was 72%.'])];
  state.selected = ['a', 'b'];
  vi.stubGlobal('fetch', async () => stream('The accuracy was 81% [E1].'));
  const { result } = renderHook(() => useResearchChat());
  await act(() => result.current.sendGoal('两篇论文的准确率分别是多少？', 'composer'));
  const turn = result.current.turns[0]!;
  expect(turn.blockedCitations).toContain('缺少逐篇对应的引文');
  expect(turn.isolated).toBe(true);
  expect(turn.comparison).toMatchObject({ count: 2, total: 2 });
});

it('quarantines a translated value copied from another metric when recall is missing', async () => {
  state.papers = [paper('a', ['Accuracy was 87%. Recall was not measured.'])];
  state.selected = ['a'];
  vi.stubGlobal('fetch', async () => stream('召回率为 87% [E1]。'));
  const { result } = renderHook(() => useResearchChat());
  await act(() => result.current.sendGoal('核对准确率和召回率', 'composer'));
  const turn = result.current.turns[0]!;
  expect(turn.isolated).toBe(true);
  expect(turn.blockedNumbers).toContain('87%');
  expect(turn.renderedAnswer).not.toContain('召回率为 87%');
  expect(turn.canCopy).toBe(false);
});

it.each([
  '不要联网，核对准确率和召回率',
  '请离线核对准确率与召回率',
  'Check accuracy and recall, offline only.',
])('does not upload a local-only request, even with matching text: %s', async (goal) => {
  state.papers = [paper('a', ['Accuracy was 87%. Recall was 76%.'])];
  state.selected = ['a'];
  const { result } = renderHook(() => useResearchChat());
  await act(() => result.current.sendGoal(goal, 'composer'));
  expect(requests).toHaveLength(0);
  const turn = result.current.turns[0]!;
  expect(turn.mode).toBe('deterministic');
  expect(turn.scopeLabel).toContain('离线');
  expect(turn.evidenceSnippets[0]?.paperId).toBe('a');
});

const streamQuestion = 'Transformer model architecture';
const partial =
  'data: {"delta":"Transformer model architecture [E1].","reasoning":"discarded trace"}\n\n';
const done = 'data: [DONE]\n\n';
it.each([
  ['explicit SSE error', 'event: error\n' + done],
  ['malformed frame', 'data: {"delta":\n\n' + done],
  ['bad payload type', 'data: {"delta":42}\n\n' + done],
  ['wrong protocol', 'data: {"choices":[]}\n\n' + done],
  ['broken field', 'dta: {"delta":"not"}\n\n' + done],
  ['broken tool ids', 'data: {"tool_event":{"name":"search","ids":"2"}}\n\n' + done],
  ['explicit failure', 'data: {"error":"incomplete_stream","replace_draft":true}\n\n' + done],
  ['disconnect', ''],
])('discards the draft and reasoning on %s but keeps the local evidence', async (_label, tail) => {
  const fetcher = vi.fn(async () => new Response(partial + tail));
  vi.stubGlobal('fetch', fetcher);
  const { result } = renderHook(() => useResearchChat());
  await act(() => result.current.sendGoal(streamQuestion, 'composer'));
  const turn = result.current.turns[0]!;
  expect(turn.serviceMessage).toContain('模型输出中断');
  expect(turn.mode).toBe('deterministic');
  expect(turn.reasoningText).toBe('');
  expect(turn.excerpts?.length).toBeGreaterThan(0);
  expect(state.audit.mock.calls[0]?.[0]).toMatchObject({
    delivery: 'failed',
    reasoningText: undefined,
    isolatedDraft: undefined,
  });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('keeps only the new draft after a tool round, releases a stream still open after DONE', async () => {
  const cancel = vi.fn();
  const body =
    partial +
    ': keepalive\r\n\r\ndata: {"replace_draft":true}\r\n\r\ndata: {"reasoning":"final trace","delta":"Transformer model architecture [E1]."}\r\n\r\n' +
    done;
  vi.stubGlobal(
    'fetch',
    async () =>
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode(body));
          },
          cancel,
        }),
      ),
  );
  const { result } = renderHook(() => useResearchChat());
  await act(() => result.current.sendGoal(streamQuestion, 'composer'));
  expect(result.current.turns[0]?.reasoningText).toBe('final trace');
  expect(state.audit.mock.calls[0]?.[0]).toMatchObject({
    delivery: 'complete',
    reasoningText: 'final trace',
  });
  expect(cancel).toHaveBeenCalledTimes(1);
});

it.each(['stop', 'switch'])(
  'ignores a late response after %s, even when fetch ignores AbortSignal',
  async (action) => {
    let finish!: (res: Response) => void;
    let signal!: AbortSignal;
    const old = new Promise<Response>((r) => {
      finish = r;
    });
    const fetcher = vi.fn((_url: string, init: RequestInit) => {
      signal = init.signal!;
      return old;
    });
    vi.stubGlobal('fetch', fetcher);
    const { result, rerender } = renderHook(() => useResearchChat());
    let pending!: Promise<void>;
    act(() => {
      pending = result.current.sendGoal(streamQuestion, 'composer');
    });
    if (action === 'switch') {
      state.mode = 'deterministic';
      rerender();
    } else act(() => result.current.stop());
    const cancelled = signal.aborted;
    await act(async () => {
      finish(new Response(partial + done));
      await pending;
    });
    expect(cancelled).toBe(true);
    expect(result.current.turns[0]).toMatchObject({
      stopped: true,
      canCopy: false,
      reasoningText: '',
    });
    expect(state.delivery).not.toHaveBeenCalled();
    expect(state.audit.mock.calls[0]?.[0]).toMatchObject({
      delivery: 'cancelled',
      reasoningText: undefined,
      isolatedDraft: undefined,
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  },
);

it('respects an HTTP-date retry deadline on a gateway failure', async () => {
  const until = new Date(Date.now() + 95000).toUTCString();
  vi.stubGlobal(
    'fetch',
    async () => new Response('private', { status: 503, headers: { 'Retry-After': until } }),
  );
  const { result } = renderHook(() => useResearchChat());
  await act(() => result.current.sendGoal(streamQuestion, 'composer'));
  const deadline = state.delivery.mock.calls[0]?.[0].issue.until;
  expect(deadline).toBeGreaterThanOrEqual(Date.parse(until));
  expect(deadline).toBeLessThanOrEqual(Date.parse(until) + 1000);
});

it('fails closed if invalid UTF-8 would silently change the answer even with a final marker', async () => {
  const encode = (s: string) => new TextEncoder().encode(s);
  const damaged = Uint8Array.from([
    ...encode('data: {"delta":"Transformer '),
    0xff,
    ...encode('model [E1]."}\n\n' + done),
  ]);
  vi.stubGlobal('fetch', async () => new Response(damaged));
  const { result } = renderHook(() => useResearchChat());
  await act(() => result.current.sendGoal(streamQuestion, 'composer'));
  expect(result.current.turns[0]?.serviceMessage).toContain('模型输出中断');
  expect(state.audit.mock.calls[0]?.[0].delivery).toBe('failed');
});

it('keeps separate local deliverables for a multi-goal question with a gap', async () => {
  state.papers = [
    paper('a', [
      'Our model achieves 28.4 BLEU on WMT 2014 English-to-German after training on 8 P100 GPUs.',
    ]),
    paper('b', ['The encoder uses attention.']),
  ];
  state.selected = ['a', 'b'];
  vi.stubGlobal('fetch', async () => stream('英译德 28.4 BLEU [E1]。'));
  const { result } = renderHook(() => useResearchChat());
  await act(() =>
    result.current.sendGoal('分别查证英译德 BLEU、训练所用 GPU 数量、总耗电量。', 'composer'),
  );
  const turn = result.current.turns[0]!;
  expect(turn.comparison).toBeUndefined();
  expect(turn.goals?.rows.map((r) => [r.name, r.refs])).toEqual([
    ['英译德', ['E1']],
    ['训练设备', ['E1']],
    ['耗电量', []],
  ]);
  expect(turn.blockedCitations).not.toContain('缺少逐篇对应的引文');
});
