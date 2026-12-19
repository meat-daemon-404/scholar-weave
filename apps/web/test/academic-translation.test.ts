import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  translateAcademicBlocks,
  translateAcademicText,
  translationTarget,
} from '../src/lib/academic-translation';

const config = { mode: 'auto' as const, apiKey: '', baseUrl: '', model: '' };
const serverLlm = { ready: true, model: 'cloud-test' };

function stream(mode: string, values: unknown[]) {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(controller) {
        const output = [
          'data: ' + JSON.stringify({ meta: { mode } }) + '\n\n',
          'data: ' + JSON.stringify({ delta: JSON.stringify(values) }) + '\n\n',
          'data: [DONE]\n\n',
        ].join('');
        const bytes = encoder.encode(output);
        // Split through the data line independently of UTF-8 character boundaries.
        for (let offset = 0; offset < bytes.length; offset += 7) {
          controller.enqueue(bytes.slice(offset, offset + 7));
        }
        controller.close();
      },
    }),
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('academic translation', () => {
  it('uses the shared cloud channel, infers language per paragraph and restores literals exactly', async () => {
    const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      expect(body.llmConfig).toBeUndefined();
      expect(body.enableReAct).toBe(false);
      const input = JSON.parse(body.goal);
      expect(input.map((item: { language: string }) => item.language)).toEqual([
        'Simplified Chinese',
        'English',
      ]);
      expect(input[0].text).not.toContain('x = y');
      expect(input[0].text).not.toContain('return x');
      return stream('llm-grounded', [
        '由 ⟦SW0⟧ 及 ⟦SW1⟧ 得到 ⟦SW2⟧。',
        'We improve the retrieval accuracy.',
      ]);
    });
    vi.stubGlobal('fetch', fetcher);
    const source = 'Given $x = y$ and \x60return x\x60, see [2].'.replace(
      /\\x60/g,
      String.fromCharCode(96),
    );
    await expect(
      translateAcademicBlocks([source, '我们提高了检索准确性。'], { llmConfig: config, serverLlm }),
    ).resolves.toEqual([
      '由 $x = y$ 及 ' +
        String.fromCharCode(96) +
        'return x' +
        String.fromCharCode(96) +
        ' 得到 [2]。',
      'We improve the retrieval accuracy.',
    ]);
    expect(fetcher).toHaveBeenCalledWith('/api/research/agent/stream', expect.any(Object));
    expect(translationTarget('Graph-based attention')).toBe('zh');
  });

  it('sends BYOK only when selected and rejects a deterministic stream', async () => {
    const byok = { ...config, mode: 'byok' as const, apiKey: 'test-only', model: 'model' };
    const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
      expect(JSON.parse(String(init.body)).llmConfig).toEqual(byok);
      return stream('deterministic', ['An unrelated fallback']);
    });
    vi.stubGlobal('fetch', fetcher);
    await expect(
      translateAcademicText('摘要', { llmConfig: byok, serverLlm: { ...serverLlm, ready: false } }),
    ).rejects.toThrow(/翻译模型不可用/);
  });

  it('keeps the offline path local and rejects lost formulas', async () => {
    const fetcher = vi.fn(async () => stream('llm-grounded', ['漏掉公式']));
    vi.stubGlobal('fetch', fetcher);
    await expect(
      translateAcademicText('Read $x = 42$.', {
        llmConfig: config,
        serverLlm: { ...serverLlm, ready: false },
      }),
    ).rejects.toThrow(/离线/);
    expect(fetcher).not.toHaveBeenCalled();
    await expect(
      translateAcademicText('Read $x = 42$.', { llmConfig: config, serverLlm }),
    ).rejects.toThrow(/未保留/);
  });
});

it('keeps verified fragments of two independent interrupted paragraphs, including the abstract boundary', async () => {
  const { createTranslationSession, splitTranslationText } =
    await import('../src/lib/academic-translation');
  const a = 'Study One\nDr. A\nAbstract\nMeasured 41.0 BLEU [2].';
  const b = 'Study Two\nDr. B\nAbstract\nMeasured 41.8 BLEU [2].';
  expect(splitTranslationText(a)).toEqual([
    'Study One\nDr. A\n',
    'Abstract\nMeasured 41.0 BLEU [2].',
  ]);
  const translate = createTranslationSession(config, serverLlm);
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(stream('llm-grounded', ['研究一']))
    .mockResolvedValueOnce(stream('llm-grounded', []))
    .mockResolvedValueOnce(stream('llm-grounded', ['研究二']))
    .mockResolvedValueOnce(stream('llm-grounded', []))
    .mockResolvedValueOnce(stream('llm-grounded', ['摘要 41.0 BLEU ⟦SW0⟧。']))
    .mockResolvedValueOnce(stream('llm-grounded', ['摘要 41.8 BLEU ⟦SW0⟧。']));
  vi.stubGlobal('fetch', fetcher);
  await expect(translate(a, {})).rejects.toThrow(/完整/);
  await expect(translate(b, {})).rejects.toThrow(/完整/);
  await expect(translate(a, {})).resolves.toBe('研究一\n\n摘要 41.0 BLEU [2]。');
  await expect(translate(b, {})).resolves.toBe('研究二\n\n摘要 41.8 BLEU [2]。');
  expect(fetcher).toHaveBeenCalledTimes(6);
});

it('keeps a structural keyword inside a literal intact, even beside Chinese characters', async () => {
  const { splitTranslationText } = await import('../src/lib/academic-translation');
  const literal = '$$x = y\nAbstract\nz = 3$$';
  const source = 'An identity: ' + literal + ' 解释。';
  const pieces = splitTranslationText(source);
  expect(pieces.join('')).toBe(source);
  expect(pieces.some((part) => part.includes(literal))).toBe(true);
});

it('does not retain a valid JSON prefix when the provider subsequently reports an error', async () => {
  vi.stubGlobal(
    'fetch',
    async () =>
      new Response(
        'data: {"meta":{"mode":"llm-grounded"}}\n\ndata: {"delta":"[\\"旧译文\\"]"}\n\ndata: {"error":"incomplete_stream"}\n\ndata: [DONE]\n\n',
      ),
  );
  await expect(
    translateAcademicText('A sentence.', { llmConfig: config, serverLlm }),
  ).rejects.toThrow(/中断|提前结束/);
});

it('ends an idle translation even if the stream keeps sending comments, without automatic replay', async () => {
  vi.useFakeTimers();
  const stop = new AbortController();
  let sink!: ReadableStreamDefaultController<Uint8Array>;
  const cancel = vi.fn();
  const fetcher = vi.fn(
    async () =>
      new Response(
        new ReadableStream({
          start(c) {
            sink = c;
          },
          cancel,
        }),
      ),
  );
  vi.stubGlobal('fetch', fetcher);
  try {
    const outcome = translateAcademicText('Translate the paper.', {
      llmConfig: config,
      serverLlm,
      signal: stop.signal,
    }).catch((e: Error) => e.message);
    const encoder = new TextEncoder();
    await vi.advanceTimersByTimeAsync(12000);
    sink.enqueue(
      encoder.encode('data: {"meta":{"mode":"llm-grounded"}}\n\ndata: {"delta":"["}\n\n'),
    );
    await vi.advanceTimersByTimeAsync(20000);
    sink.enqueue(encoder.encode(': keepalive\n\n'));
    await vi.advanceTimersByTimeAsync(6000);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(await outcome).toMatch(/超时/);
    expect(fetcher).toHaveBeenCalledTimes(1);
  } finally {
    stop.abort();
    vi.useRealTimers();
  }
});

it('maps translated objects by original index, preserving skipped formulas', async () => {
  vi.stubGlobal('fetch', async () =>
    stream('llm-grounded', [
      { index: 2, text: '结果' },
      { index: 0, text: '参见 ⟦SW0⟧', language: 'Simplified Chinese' },
    ]),
  );
  await expect(
    translateAcademicBlocks(['See [9]', '$a=b$', 'Results'], { llmConfig: config, serverLlm }),
  ).resolves.toEqual(['参见 [9]', '$a=b$', '结果']);
});
it.each([
  [0, 0],
  [0, 3],
  [0, -1],
])('rejects incomplete or duplicate translation indices %i, %i', async (i, j) => {
  vi.stubGlobal('fetch', async () =>
    stream('llm-grounded', [
      { index: i, text: '甲' },
      { index: j, text: '乙' },
    ]),
  );
  await expect(
    translateAcademicBlocks(['First', 'Second'], { llmConfig: config, serverLlm }),
  ).rejects.toThrow();
});
