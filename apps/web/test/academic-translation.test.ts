import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  translateAcademicBlocks,
  translateAcademicText,
  translationTarget,
} from '../src/lib/academic-translation';

const config = { mode: 'auto' as const, apiKey: '', baseUrl: '', model: '' };
const serverLlm = { ready: true, model: 'cloud-test' };

function stream(mode: string, values: string[]) {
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
