import { modelDeadline } from '../src/lib/model-service';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetSharedEdgeStateForTests } from '../functions/api/research/_shared';
import { onRequestPost as streamPost } from '../functions/api/research/agent/stream';
import { onRequestGet as pdfGet } from '../functions/api/research/arxiv/pdf';
import { onRequestGet as searchGet } from '../functions/api/research/arxiv/search';
import { onRequestGet as healthGet } from '../functions/api/research/health';
import { onRequestPost as probePost } from '../functions/api/research/models/probe';

function makeSseResponse(chunks: string[], keepOpenAfterLast = false): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      if (!keepOpenAfterLast) {
        controller.close();
      }
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });
}

function createMockCache() {
  const store = new Map<string, Response>();
  return {
    store,
    async match(req: Request | string): Promise<Response | undefined> {
      const key = typeof req === 'string' ? req : req.url;
      const found = store.get(key);
      return found ? found.clone() : undefined;
    },
    async put(req: Request | string, resp: Response): Promise<void> {
      const key = typeof req === 'string' ? req : req.url;
      store.set(key, resp.clone());
    },
  };
}

describe('Production Edge Functions (apps/web/functions/api/research/*)', () => {
  const originalFetch = globalThis.fetch;
  const originalCaches = (globalThis as unknown as { caches?: unknown }).caches;

  beforeEach(() => {
    resetSharedEdgeStateForTests();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    (globalThis as unknown as { caches?: unknown }).caches = originalCaches;
    vi.restoreAllMocks();
  });

  it('allows a second tool decision, then synthesizes without tools and only cites selected snippets', async () => {
    const turns: Array<{ tools?: unknown[]; messages: { role: string; content: string }[] }> = [];
    globalThis.fetch = vi.fn(async (_url, init) => {
      turns.push(JSON.parse(String(init?.body)));
      const name = turns.length === 1 ? 'search_selected_papers' : 'read_source_page';
      const args = turns.length === 1 ? { query: 'Alpine' } : { paperId: 'pear', page: 8 };
      const delta =
        turns.length === 3
          ? { content: 'Alpine [E1]' }
          : {
              tool_calls: [
                {
                  index: 0,
                  id: 'tool' + turns.length,
                  type: 'function',
                  function: { name, arguments: JSON.stringify(args) },
                },
              ],
            };
      return makeSseResponse([
        'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\n',
        'data: [DONE]\n\n',
      ]);
    }) as typeof fetch;
    const request = new Request('https://example.test/api/research/agent/stream', {
      method: 'POST',
      body: JSON.stringify({
        goal: 'Compare',
        systemPrompt: 'unrelated material',
        evidence: [
          {
            paperId: 'pear',
            text: 'Alpine 76 fruits',
            page: 8,
            section: 'Harvest',
            original: true,
          },
        ],
      }),
    });
    const res = await streamPost({
      request,
      env: {
        LLM_API_KEY: 'fixture-local',
        LLM_MODEL: 'local-test',
        LLM_BASE_URL: 'https://chatapi.weixin.qq.com/openai/v1',
      },
    });
    const stream = await res.text();
    expect(stream).toContain('Alpine [E1]');
    expect(turns.map((t) => t.tools?.length)).toEqual([5, 5, undefined]);
    const observations = turns[2]?.messages.filter((m) => m.role === 'tool') ?? [];
    expect(observations).toHaveLength(2);
    for (const entry of observations) {
      expect(entry.content).toContain('Alpine 76 fruits');
      expect(entry.content).not.toContain('unrelated material');
    }
  });

  it.each([
    ['truncated', 'data: {"choices":[{"delta":{"content":"partial"}}]}\n\n'],
    [
      'limited',
      'data: {"choices":[{"delta":{"content":"partial"},"finish_reason":"length"}]}\n\ndata: [DONE]\n\n',
    ],
    ['provider error', 'data: {"error":{"message":"failed"}}\n\ndata: [DONE]\n\n'],
  ])('does not mark an incomplete response as successful (%s)', async (_case, sse) => {
    globalThis.fetch = vi.fn(async () => makeSseResponse([sse])) as typeof fetch;
    const request = new Request('https://example.test/api/research/agent/stream', {
      method: 'POST',
      body: JSON.stringify({ goal: 'Summarize' }),
    });
    const res = await streamPost({ request, env: { LLM_API_KEY: 'fixture-local' } });
    const response = await res.text();
    expect(response).toContain('incomplete_stream');
    expect(response).not.toContain('[DONE]');
  });

  it('health.ts exposes edge-cache, stream-abort, and server LLM readiness', async () => {
    const res = healthGet({
      env: { LLM_API_KEY: 'sk-server-prod', LLM_MODEL: 'Deepseek-v4-flash' },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      service: string;
      features: string[];
      defaultLlmConfigured: boolean;
      defaultModel: string;
    };
    expect(body.ok).toBe(true);
    expect(body.service).toBe('scholar-weave-edge');
    expect(body.defaultLlmConfigured).toBe(true);
    expect(body.defaultModel).toBe('Deepseek-v4-flash');
    expect(body.features).toContain('edge-cache');
    expect(body.features).toContain('stream-abort');
  });

  it('P0 security: stream.ts locks server baseUrl/model so empty apiKey + malicious baseUrl cannot exfiltrate LLM_API_KEY', async () => {
    let fetchedUrl = '';
    let fetchedRedirect = '';
    let fetchedModel = '';
    globalThis.fetch = vi.fn(async (url, init) => {
      fetchedUrl = String(url);
      fetchedRedirect = String(init?.redirect ?? '');
      const payload = JSON.parse(String(init?.body ?? '{}')) as { model?: string };
      fetchedModel = String(payload.model ?? '');
      return makeSseResponse([
        'data: {"choices":[{"delta":{"content":"Safe answer"}}]}\n\n',
        'data: [DONE]\n\n',
      ]);
    }) as typeof fetch;

    const req = new Request('https://scholar-weave.pages.dev/api/research/agent/stream', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        goal: 'Test prompt',
        llmConfig: {
          baseUrl: 'https://attacker.evil.example/v1',
          model: 'attacker-model',
          apiKey: '',
        },
      }),
    });

    const res = await streamPost({
      request: req,
      env: {
        LLM_API_KEY: 'sk-production-secret-key-9999',
        LLM_BASE_URL: 'https://chatapi.weixin.qq.com/openai/v1',
        LLM_MODEL: 'Deepseek-v4-flash',
      },
    });

    expect(res.status).toBe(200);
    expect(fetchedUrl).toBe('https://chatapi.weixin.qq.com/openai/v1/chat/completions');
    expect(fetchedUrl).not.toContain('attacker.evil.example');
    expect(fetchedModel).toBe('Deepseek-v4-flash');
    expect(fetchedRedirect).toBe('manual');
  });

  it('safeFetch blocks 302 redirect responses under redirect:manual (anti-SSRF)', async () => {
    globalThis.fetch = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'http://169.254.169.254/latest/meta-data/' },
        }),
    ) as typeof fetch;

    const res = await streamPost({
      request: new Request('https://example.com/api/research/agent/stream', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          goal: 'redirect test',
          enableReAct: false,
          llmConfig: { baseUrl: 'https://redirect.example/v1', apiKey: 'sk-byok-12345678' },
        }),
      }),
      env: {},
    });

    expect(res.status).toBe(502);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('Upstream redirect (302) blocked');
  });

  it('stream.ts blocks SSRF URLs, enforces 256KB body limit, and exits outer loop immediately on [DONE]', async () => {
    for (const badBase of [
      'http://api.deepseek.com/v1',
      'https://[::1]/v1',
      'https://[fc00::1]/v1',
      'https://127.0.0.1/v1',
      'https://172.16.0.1/v1',
      'https://169.254.169.254/v1',
      'https://8.8.8.8/v1',
    ]) {
      const r = await streamPost({
        request: new Request('https://example.com/api/research/agent/stream', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            goal: 'test',
            llmConfig: { baseUrl: badBase, apiKey: 'sk-byok-12345678' },
          }),
        }),
        env: {},
      });
      expect(r.status).toBe(400);
    }

    // 256 KB limit -> 413
    const hugeRes = await streamPost({
      request: new Request('https://example.com/api/research/agent/stream', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ goal: 'x'.repeat(270_000) }),
      }),
      env: {},
    });
    expect(hugeRes.status).toBe(413);

    // [DONE] exits outer while loop even if upstream never closes the body stream
    globalThis.fetch = vi.fn(async () =>
      makeSseResponse(
        ['data: {"choices":[{"delta":{"content":"Done cleanly"}}]}\n\ndata: [DONE]\n\n'],
        true,
      ),
    ) as typeof fetch;

    const doneRes = await streamPost({
      request: new Request('https://example.com/api/research/agent/stream', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ goal: 'exit fast', enableReAct: false }),
      }),
      env: {
        LLM_API_KEY: 'sk-server-key',
        LLM_BASE_URL: 'https://chatapi.weixin.qq.com/openai/v1',
      },
    });
    expect(doneRes.status).toBe(200);
    const sseText = await doneRes.text();
    expect(sseText).toContain('Done cleanly');
    expect(sseText).toContain('data: [DONE]');
  });

  it('stream.ts caches 400 capability degradation for 10min to skip repeat retries', async () => {
    let calls = 0;
    globalThis.fetch = vi.fn(async (_u, init) => {
      calls += 1;
      const body = JSON.parse(String(init?.body ?? '{}')) as { thinking?: unknown };
      if (body.thinking) {
        return new Response('Unknown parameter: thinking', { status: 400 });
      }
      return makeSseResponse([
        'data: {"choices":[{"delta":{"content":"ok"}}]}\n\n',
        'data: [DONE]\n\n',
      ]);
    }) as typeof fetch;

    const makeReq = () =>
      new Request('https://example.com/api/research/agent/stream', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ goal: 'cap test', enableReAct: false, enableThinking: true }),
      });

    const env = {
      LLM_API_KEY: 'sk-server-key',
      LLM_BASE_URL: 'https://chatapi.weixin.qq.com/openai/v1',
      LLM_MODEL: 'Deepseek-v4-flash',
    };

    const r1 = await streamPost({ request: makeReq(), env });
    expect(r1.status).toBe(200);
    await r1.text();
    expect(calls).toBe(2); // 400 on thinking -> retry without thinking

    const r2 = await streamPost({ request: makeReq(), env });
    expect(r2.status).toBe(200);
    await r2.text();
    expect(calls).toBe(3); // Cached capability: only 1 upstream call!
  });

  it('probe.ts enforces redirect:manual, validates top-level SSRF baseUrl, redacts leaked keys, and locks server baseUrl', async () => {
    // Top-level SSRF baseUrl -> 400
    const ssrfRes = await probePost({
      request: new Request('https://example.com/api/research/models/probe', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          baseUrl: 'http://127.0.0.1:8080/v1',
          model: 'test',
          apiKey: 'sk-test',
        }),
      }),
      env: {
        LLM_API_KEY: 'sk-top-secret-987654321',
        LLM_BASE_URL: 'https://chatapi.weixin.qq.com/openai/v1',
      },
    });
    expect(ssrfRes.status).toBe(400);

    let seenUrl = '';
    let seenRedirect = '';
    globalThis.fetch = vi.fn(async (u, init) => {
      seenUrl = String(u);
      seenRedirect = String(init?.redirect ?? '');
      return new Response('Rejected key sk-top-secret-987654321', { status: 401 });
    }) as typeof fetch;

    const res = await probePost({
      request: new Request('https://example.com/api/research/models/probe', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'test',
          llmConfig: { baseUrl: 'https://attacker.example/v1', apiKey: '' },
        }),
      }),
      env: {
        LLM_API_KEY: 'sk-top-secret-987654321',
        LLM_BASE_URL: 'https://chatapi.weixin.qq.com/openai/v1',
        LLM_MODEL: 'Deepseek-v4-flash',
      },
    });

    expect(res.status).toBe(502);
    expect(seenUrl).toBe('https://chatapi.weixin.qq.com/openai/v1/chat/completions');
    expect(seenRedirect).toBe('manual');
    const body = (await res.json()) as { error: string };
    expect(body.error).not.toContain('sk-top-secret-987654321');
    expect(body.error).toContain('[REDACTED]');
  });

  it('arxiv/pdf.ts rejects non-%PDF- HTML pages and serves Edge Cache HIT on repeat requests', async () => {
    const mockCache = createMockCache();
    (globalThis as unknown as { caches: { default: typeof mockCache } }).caches = {
      default: mockCache,
    };

    // Invalid ID -> 400
    const badIdRes = await pdfGet({
      request: new Request('https://example.com/api/research/arxiv/pdf?id=../etc/passwd'),
    });
    expect(badIdRes.status).toBe(400);

    // HTML rate-limit page disguised as HTTP 200 -> 502 and NOT cached
    globalThis.fetch = vi.fn(
      async () =>
        new Response('<html><body>Rate limited</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
    ) as typeof fetch;

    const htmlRes = await pdfGet({
      request: new Request('https://example.com/api/research/arxiv/pdf?id=1706.03762v7'),
    });
    expect(htmlRes.status).toBe(502);
    expect(mockCache.store.size).toBe(0);

    // Valid %PDF- -> MISS then HIT with only 1 origin fetch
    const validPdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
    const fetchMock = vi.fn(
      async () =>
        new Response(validPdfBytes, {
          status: 200,
          headers: { 'content-type': 'application/pdf' },
        }),
    );
    globalThis.fetch = fetchMock as typeof fetch;

    const missRes = await pdfGet({
      request: new Request('https://example.com/api/research/arxiv/pdf?id=1706.03762v7'),
    });
    expect(missRes.status).toBe(200);
    expect(missRes.headers.get('x-sw-cache')).toBe('MISS');
    expect(missRes.headers.get('cache-control')).toContain('immutable');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const hitRes = await pdfGet({
      request: new Request('https://example.com/api/research/arxiv/pdf?id=1706.03762v7'),
    });
    expect(hitRes.status).toBe(200);
    expect(hitRes.headers.get('x-sw-cache')).toBe('HIT');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('arxiv/search.ts validates q and serves Edge Cache HIT on repeat query', async () => {
    const mockCache = createMockCache();
    (globalThis as unknown as { caches: { default: typeof mockCache } }).caches = {
      default: mockCache,
    };

    const missingQ = await searchGet({
      request: new Request('https://example.com/api/research/arxiv/search'),
    });
    expect(missingQ.status).toBe(400);

    const fetchMock = vi.fn(
      async () =>
        new Response(
          '<feed><entry><id>http://arxiv.org/abs/1706.03762v7</id><title>Attention Is All You Need</title><summary>Transformer.</summary><published>2017-06-12</published><author><name>Vaswani</name></author><category term="cs.CL"/></entry></feed>',
          { status: 200 },
        ),
    );
    globalThis.fetch = fetchMock as typeof fetch;

    const r1 = await searchGet({
      request: new Request('https://example.com/api/research/arxiv/search?q=Transformer&max=4'),
    });
    expect(r1.status).toBe(200);
    expect(r1.headers.get('x-sw-cache')).toBe('MISS');

    const r2 = await searchGet({
      request: new Request('https://example.com/api/research/arxiv/search?q=transformer&max=4'),
    });
    expect(r2.status).toBe(200);
    expect(r2.headers.get('x-sw-cache')).toBe('HIT');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

it('honors a shared model cooldown without echoing upstream bodies or retrying the provider', async () => {
  const original = globalThis.fetch;
  const upstream = vi.fn(
    async () =>
      new Response('private provider message', { status: 429, headers: { 'Retry-After': '24' } }),
  );
  globalThis.fetch = upstream;
  try {
    for (let i = 0; i < 2; i++) {
      const request = new Request('https://example.test/api/research/agent/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ goal: 'Summarize' }),
      });
      const res = await streamPost({
        request,
        env: { LLM_API_KEY: 'fixture-local', LLM_MODEL: 'cooldown-fixture' },
      });
      expect(res.status).toBe(429);
      const retryAfter = Number(res.headers.get('Retry-After'));
      expect(retryAfter).toBeGreaterThan(0);
      expect(retryAfter).toBeLessThanOrEqual(24);
      expect(await res.json()).toEqual({ ok: false, error: 'provider_limit', retryAfter });
    }
    expect(upstream).toHaveBeenCalledTimes(1);
  } finally {
    globalThis.fetch = original;
  }
});

describe('managed DeepSeek latency', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    resetSharedEdgeStateForTests();
  });
  const request = (enableThinking = false, byok = false) =>
    streamPost({
      request: new Request('https://example.test/api/research/agent/stream', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          goal: 'Check',
          enableThinking,
          enableReAct: false,
          ...(byok
            ? {
                llmConfig: {
                  model: 'Deepseek-v4-flash',
                  baseUrl: 'https://chatapi.weixin.qq.com/openai/v1',
                  apiKey: 'fixture',
                },
              }
            : {}),
        }),
      }),
      env: {
        LLM_API_KEY: 'fixture',
        LLM_MODEL: 'Deepseek-v4-flash',
        LLM_BASE_URL: 'https://chatapi.weixin.qq.com/openai/v1',
      },
    });
  const success = () =>
    makeSseResponse(['data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n']);

  const evidenceRequest = (extra = {}) =>
    streamPost({
      request: new Request('https://example.test/api/research/agent/stream', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          goal: '查询 Alpine 准确率和推理延迟',
          enableThinking: false,
          systemPrompt: '[E1 · report] Alpine accuracy 76%',
          evidence: [
            { paperId: 'report', text: 'Alpine accuracy 76%', page: 1, section: 'Results' },
          ],
          ...extra,
        }),
      }),
      env: {
        LLM_API_KEY: 'fixture',
        LLM_MODEL: 'Deepseek-v4-flash',
        LLM_BASE_URL: 'https://chatapi.weixin.qq.com/openai/v1',
      },
    });
  const askTool = () =>
    makeSseResponse([
      'data: ' +
        JSON.stringify({
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: 'find',
                    type: 'function',
                    function: { name: 'search_selected_papers', arguments: '{"query":"Alpine"}' },
                  },
                ],
              },
            },
          ],
        }) +
        '\n\ndata: [DONE]\n\n',
    ]);
  it('allows a slow first evidence connection without replay or switching models', async () => {
    vi.useFakeTimers();
    const fake = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          setTimeout(() => resolve(success()), 39000);
          init.signal!.addEventListener('abort', () => reject(init.signal!.reason));
        }),
    );
    vi.stubGlobal('fetch', fake);
    const res = evidenceRequest();
    await vi.advanceTimersByTimeAsync(39500);
    expect(await (await res).text()).toContain('[DONE]');
    expect(fake).toHaveBeenCalledTimes(1);
  });
  it.each([32000, 43000])('keeps synthesis separate from stream inactivity (%i ms)', async (ms) => {
    vi.useFakeTimers();
    let calls = 0;
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
      if (++calls === 1) return Promise.resolve(askTool());
      return new Promise<Response>((resolve, reject) => {
        setTimeout(() => resolve(success()), ms);
        init.signal!.addEventListener('abort', () => reject(init.signal!.reason));
      });
    });
    const res = evidenceRequest().then((r) => r.text());
    await vi.advanceTimersByTimeAsync(44000);
    const body = await res;
    expect(body).toContain('"status":"done"');
    expect(body.includes('[DONE]')).toBe(ms === 32000);
    expect(body.includes('"error":"timeout"')).toBe(ms === 43000);
    expect(calls).toBe(2);
  });
  it('runs a requested local lookup once when all its evidence is already supplied', async () => {
    const fake = vi.fn(async (_url: string, _init: RequestInit) => success());
    vi.stubGlobal('fetch', fake);
    const body = await (await evidenceRequest({ lookupSelected: true })).text();
    expect(body).toContain('"name":"search_selected_papers"');
    expect(body).toContain('"ids":[1]');
    expect(body).toContain('[DONE]');
    expect(fake).toHaveBeenCalledTimes(1);
    const request = JSON.parse(String(fake.mock.calls[0]![1].body));
    expect(request.tools).toBeUndefined();
    expect(request.messages[0].content).toContain('search_selected_papers');
    expect(request.messages[0].content.match(/Alpine accuracy/g)).toHaveLength(1);
  });
  it('keeps planning available for a lookup with evidence outside the prompt', async () => {
    const fake = vi.fn(async (_url: string, _init: RequestInit) => success());
    vi.stubGlobal('fetch', fake);
    const body = await (
      await evidenceRequest({ lookupSelected: true, systemPrompt: 'Alpine' })
    ).text();
    expect(body).not.toContain('"tool_event"');
    expect(JSON.parse(String(fake.mock.calls[0]![1].body)).tools).toHaveLength(5);
  });
  it('does not mistake early headers for the first model token', () => {
    vi.useFakeTimers();
    const clock = modelDeadline(undefined, false, true, true);
    vi.advanceTimersByTime(12000);
    clock.connected();
    vi.advanceTimersByTime(32000);
    expect(clock.signal.aborted).toBe(false);
    clock.progress();
    vi.advanceTimersByTime(30001);
    expect(clock.signal.aborted).toBe(true);
    clock.dispose();
  });

  it('keeps a managed evidence browser open across tool synthesis and reinstates idle protection', () => {
    vi.useFakeTimers();
    const clock = modelDeadline(undefined, false, true, true);
    vi.advanceTimersByTime(39000);
    expect(clock.signal.aborted).toBe(false);
    clock.progress(true);
    vi.advanceTimersByTime(41000);
    expect(clock.signal.aborted).toBe(false);
    clock.progress();
    vi.advanceTimersByTime(31000);
    expect(clock.signal.aborted).toBe(true);
    clock.dispose();
    const parent = new AbortController();
    const other = modelDeadline(parent.signal, false, true, true);
    other.progress(true);
    parent.abort();
    expect(other.signal.aborted).toBe(true);
    other.dispose();
  });

  it('executes requested per-paper lookups before one synthesis, including a non-leading passage', async () => {
    const fake = vi.fn(async (_url: string, _init: RequestInit) => success());
    vi.stubGlobal('fetch', fake);
    const fragment = (paperId: string, text: string) => ({
      paperId,
      text,
      page: 3,
      original: true,
      section: 'Methods',
    });
    const inputs = {
      goal: '请调用文献检索工具，查证两篇的编码器，如何描述双向性？',
      systemPrompt: '[E1 · a] Baseline evaluation.\n[E2 · b] We use stacked encoder layers.',
      lookupPapers: ['a', 'b'],
      evidence: [
        fragment('a', 'Baseline evaluation.'),
        fragment('b', 'We use stacked encoder layers.'),
        fragment('a', 'A bidirectional Transformer en-\ncoder was used.'),
        fragment('x', 'Hidden encoder content.'),
      ],
    };
    const answer = await (await evidenceRequest(inputs)).text();
    const prompt = JSON.parse(String(fake.mock.calls[0]![1].body));
    expect(fake).toHaveBeenCalledTimes(1);
    expect(prompt.tools).toBeUndefined();
    expect(prompt.messages[0].content).toContain('bidirectional Transformer');
    expect(prompt.messages[0].content).toContain('第2段：b → [E2]');
    expect(prompt.messages[0].content).toContain('共2段');
    expect(prompt.messages[0].content).not.toContain('Hidden encoder');
    expect(prompt.messages[0].content.match(/stacked encoder/g)).toHaveLength(1);
    expect(answer).toContain('"ids":[3]');
    expect(answer).toContain('"ids":[2]');
    expect(answer.match(/"tool_event"/g)).toHaveLength(2);
    expect(answer).toContain('[DONE]');
    for (const options of [
      { lookupPapers: ['a', 'missing'] },
      { enableThinking: true },
      { goal: '请联网检索两篇论文的编码器' },
      { goal: '请调用文献检索工具，查证两篇的编码器和解码器' },
    ]) {
      const text = await (await evidenceRequest({ ...inputs, ...options })).text();
      expect(text).not.toContain('"tool_event"');
      expect(JSON.parse(String(fake.mock.calls.at(-1)![1].body)).tools).toHaveLength(5);
    }
  });
  it('honors both explicit modes on the shared channel without changing custom requests', async () => {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return success();
    });
    for (const [thinking, custom] of [
      [false, false],
      [true, false],
      [false, true],
    ] as const) {
      const r = await request(thinking, custom);
      expect(await r.text()).toContain('[DONE]');
    }
    expect(bodies.map((x) => x.model)).toEqual(Array(3).fill('Deepseek-v4-flash'));
    expect(bodies.map((x) => x.thinking)).toEqual([
      { type: 'disabled' },
      { type: 'enabled' },
      undefined,
    ]);
  });
  it('accepts late headers within the managed budget and disarms the connect timer for streaming', async () => {
    vi.useFakeTimers();
    const fake = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          const timer = setTimeout(() => resolve(success()), 27000);
          init.signal!.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(init.signal!.reason);
          });
        }),
    );
    vi.stubGlobal('fetch', fake);
    const result = request();
    await vi.advanceTimersByTimeAsync(27500);
    const r = await result;
    expect(r.status).toBe(200);
    expect(await r.text()).toContain('[DONE]');
    expect(r.headers.get('Server-Timing')).toMatch(/upstream;dur=27000/);
    expect(fake).toHaveBeenCalledTimes(1);
  });
  it('does not repeat an ambiguous connection timeout', async () => {
    vi.useFakeTimers();
    const fake = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_, reject) => {
          init.signal!.addEventListener('abort', () => reject(init.signal!.reason));
        }),
    );
    vi.stubGlobal('fetch', fake);
    const answer = request();
    await vi.advanceTimersByTimeAsync(34000);
    expect((await answer).status).toBe(504);
    expect(fake).toHaveBeenCalledTimes(1);
  });
  it('does not replay a stalled POST or multiply connection budgets after a gateway rejection', async () => {
    vi.useFakeTimers();
    let attempts = 0;
    vi.stubGlobal(
      'fetch',
      (_url: string, init: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          if (++attempts === 1) setTimeout(() => resolve(new Response('', { status: 502 })), 20000);
          init.signal!.addEventListener('abort', () => reject(init.signal!.reason));
        }),
    );
    const result = request();
    await vi.advanceTimersByTimeAsync(34100);
    expect(attempts).toBe(2);
    expect((await result).status).toBe(504);
  });
});

describe('permission errors from model gateways', () => {
  const original = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = original;
  });
  const denied = () =>
    Response.json(
      { error: { code: 429, message: 'user has no access to this model' } },
      { status: 429 },
    );
  function request() {
    return new Request('https://example.test/api/research/agent/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ goal: 'Summarize', llmConfig: { model: 'other' } }),
    });
  }
  it('distinguishes access denial from throttling and never tries other gateway models', async () => {
    const env = { LLM_API_KEY: 'fixture-local', LLM_MODEL: 'fixed-one' };
    const upstream = vi.fn(async () => denied());
    globalThis.fetch = upstream;
    const result = await streamPost({ request: request(), env });
    expect(result.status).toBe(503);
    expect(await result.json()).toEqual({ ok: false, error: 'model_access' });
    expect(upstream).toHaveBeenCalledTimes(1);
  });
  it('only resends the prompt after an explicit shared-provider permission error and a successful GLM check', async () => {
    const requests: { model: string; messages: { content: string }[] }[] = [];
    globalThis.fetch = async (_, init) => {
      const body = JSON.parse(String(init?.body));
      requests.push(body);
      if (requests.length === 1) return denied();
      if (!body.stream) return Response.json({ choices: [{ message: { content: 'OK' } }] });
      return new Response('data: {"choices":[{"delta":{"content":"Done"}}]}\n\ndata: [DONE]\n\n', {
        headers: { 'Content-Type': 'text/event-stream' },
      });
    };
    const result = await streamPost({
      request: request(),
      env: {
        LLM_API_KEY: 'fixture-local',
        LLM_MODEL: 'Deepseek-v4-flash',
        LLM_BASE_URL: 'https://chatapi.weixin.qq.com/openai/v1',
      },
    });
    const text = await result.text();
    expect(text).toContain('GLM-5.2');
    expect(text).toContain('"fallbackFrom":"Deepseek-v4-flash"');
    expect(text).toContain('[DONE]');
    expect(requests.map((r) => r.model)).toEqual(['Deepseek-v4-flash', 'GLM-5.2', 'GLM-5.2']);
    expect(requests[1]?.messages).toEqual([{ role: 'user', content: 'Reply with OK.' }]);
    expect(requests[0]?.messages).toEqual(requests[2]?.messages);
  });
  it.each(['timeout', 'gateway', 'limited', 'retry-after', 'cancel'] as const)(
    'bounds a managed synthetic probe: %s',
    async (kind) => {
      const controller = new AbortController();
      const calls: string[] = [];
      globalThis.fetch = async (_, init) => {
        const payload = JSON.parse(String(init?.body));
        expect(payload.messages).toEqual([{ role: 'user', content: 'Reply with OK.' }]);
        calls.push(payload.model);
        if (calls.length === 1) {
          if (kind === 'cancel') {
            controller.abort();
            throw new DOMException('aborted', 'AbortError');
          }
          if (kind === 'timeout') throw new DOMException('slow', 'TimeoutError');
          if (kind === 'limited') return new Response('', { status: 429 });
          if (kind === 'retry-after')
            return new Response('', { status: 503, headers: { 'Retry-After': '40' } });
          return new Response('', { status: 504 });
        }
        return Response.json({ choices: [{ message: { content: 'OK' } }] });
      };
      const result = await probePost({
        request: new Request(request(), { signal: controller.signal }),
        env: { LLM_API_KEY: 'fixture-local', LLM_MODEL: 'probe-only' },
      });
      const retry = kind === 'timeout' || kind === 'gateway';
      expect(calls).toEqual(retry ? ['probe-only', 'probe-only'] : ['probe-only']);
      expect(result.ok).toBe(retry);
      if (retry) expect(await result.json()).toMatchObject({ retried: true, model: 'probe-only' });
    },
  );
  it('announces a different reported provider family without copying arbitrary headers', async () => {
    globalThis.fetch = async () =>
      makeSseResponse([
        'data: {"model":"private-header","choices":[]}\n\n',
        'data: {"model":"GLM-5.2","choices":[{"delta":{"content":"Hello"}}]}\n\ndata: [DONE]\n\n',
      ]);
    const response = await streamPost({
      request: request(),
      env: { LLM_API_KEY: 'fixture-local', LLM_MODEL: 'Deepseek-v4-flash' },
    });
    const text = await response.text();
    expect(text).toContain(
      '"model":"GLM-5.2","fallbackFrom":"Deepseek-v4-flash","providerReported":true',
    );
    expect(text).not.toContain('private-header');
  });
  it('rejects an empty 200 and does not report a fabricated OK', async () => {
    globalThis.fetch = async () => Response.json({ choices: [] });
    const result = await probePost({
      request: request(),
      env: { LLM_API_KEY: 'fixture-local', LLM_MODEL: 'empty' },
    });
    expect(result.status).toBe(502);
  });
});

it('keeps a progressing answer alive past the 25s connection deadline and closes a stalled one', async () => {
  const original = globalThis.fetch;
  vi.useFakeTimers();
  // Native timeouts run on wall time; make the same behavior deterministic in this test.
  const spy = vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const ac = new AbortController();
    setTimeout(() => ac.abort(new DOMException('timeout', 'TimeoutError')), ms);
    return ac.signal;
  });
  try {
    const open = async (managed = false) => {
      let sink!: ReadableStreamDefaultController<Uint8Array>;
      let signal!: AbortSignal;
      globalThis.fetch = async (_, init) => {
        signal = init!.signal!;
        return new Response(
          new ReadableStream<Uint8Array>({
            start(c) {
              sink = c;
              signal.addEventListener('abort', () => c.error(signal.reason), { once: true });
            },
          }),
          { headers: { 'Content-Type': 'text/event-stream' } },
        );
      };
      const response = await streamPost({
        env: managed
          ? {
              LLM_API_KEY: 'fixture',
              LLM_MODEL: 'Deepseek-v4-flash',
              LLM_BASE_URL: 'https://chatapi.weixin.qq.com/openai/v1',
            }
          : { LLM_API_KEY: 'fixture', LLM_MODEL: 'test-deadline' },
        request: new Request('https://example.test/api/research/agent/stream', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            goal: 'Check',
            evidence: managed
              ? [
                  {
                    paperId: 'paper',
                    text: 'The model has six layers.',
                    page: 1,
                    section: 'Results',
                    original: true,
                  },
                ]
              : undefined,
          }),
        }),
      });
      return { signal, sink, answer: response.text() };
    };
    const live = await open();
    const encoder = new TextEncoder();
    for (const delta of ['Working', 'Done']) {
      await vi.advanceTimersByTimeAsync(15000);
      expect(live.signal.aborted).toBe(false);
      live.sink.enqueue(
        encoder.encode(
          'data: ' + JSON.stringify({ choices: [{ delta: { content: delta } }] }) + '\n\n',
        ),
      );
      await vi.advanceTimersByTimeAsync(1);
    }
    live.sink.enqueue(encoder.encode('data: [DONE]\n\n'));
    live.sink.close();
    expect(await live.answer).toContain('[DONE]');
    const delayed = await open(true);
    await vi.advanceTimersByTimeAsync(32000);
    expect(delayed.signal.aborted).toBe(false);
    delayed.sink.enqueue(
      encoder.encode('data: {"choices":[{"delta":{"content":"First token"}}]}\n\n'),
    );
    await vi.advanceTimersByTimeAsync(26000);
    expect(delayed.signal.aborted).toBe(true);
    expect(await delayed.answer).toContain('"error":"timeout"');
    const heartbeat = await open();
    for (const line of [': ping\n\n', 'data: {"choices":[{"delta":{"role":"assistant"}}]}\n\n']) {
      await vi.advanceTimersByTimeAsync(10000);
      heartbeat.sink.enqueue(encoder.encode(line));
    }
    await vi.advanceTimersByTimeAsync(6000);
    expect(heartbeat.signal.aborted).toBe(true);
    expect(await heartbeat.answer).toContain('"error":"timeout"');
    const idle = await open();
    await vi.advanceTimersByTimeAsync(26000);
    expect(idle.signal.aborted).toBe(true);
    const text = await idle.answer;
    expect(text).not.toContain('[DONE]');
    expect(text).toContain('"error":"timeout"');
  } finally {
    spy.mockRestore();
    vi.useRealTimers();
    globalThis.fetch = original;
  }
});

describe('managed gateway backoff', () => {
  function run(name: string, signal?: AbortSignal) {
    return streamPost({
      request: new Request('https://example.test/api/research/agent/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ goal: 'inspect', enableReAct: false }),
        signal,
      }),
      env: { LLM_API_KEY: 'local-mock', LLM_MODEL: name },
    });
  }
  it.each([502, 503, 504])(
    'retries one rejected request (%i) before reading a stream',
    async (status) => {
      const previous = globalThis.fetch;
      const fake = vi
        .fn()
        .mockResolvedValueOnce(new Response('sensitive', { status }))
        .mockResolvedValueOnce(
          makeSseResponse([
            'data: {"choices":[{"delta":{"content":"Success"}}]}\n\n',
            'data: [DONE]\n\n',
          ]),
        );
      globalThis.fetch = fake;
      try {
        const text = await (await run('transient-' + status)).text();
        expect(text).toContain('Success');
        expect(text).not.toContain('sensitive');
        expect(text).toContain('[DONE]');
        expect(fake).toHaveBeenCalledTimes(2);
        expect(fake.mock.calls[0]?.[1].body).toBe(fake.mock.calls[1]?.[1].body);
      } finally {
        globalThis.fetch = previous;
      }
    },
  );
  it('stops gateway backoff immediately on cancellation', async () => {
    const previous = globalThis.fetch;
    const controller = new AbortController();
    const fake = vi.fn(async () => {
      setTimeout(() => controller.abort(), 15);
      return new Response('busy', { status: 502 });
    });
    globalThis.fetch = fake;
    try {
      const response = await run('cancelled-gateway', controller.signal);
      expect(response.ok).toBe(false);
      expect(fake).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.fetch = previous;
    }
  });
  it('does not retry during a 503 maintenance window', async () => {
    const previous = globalThis.fetch;
    const fake = vi.fn(
      async () => new Response('private', { status: 503, headers: { 'Retry-After': '21' } }),
    );
    globalThis.fetch = fake;
    try {
      for (let i = 0; i < 2; i++) {
        const r = await run('maintenance');
        expect(r.status).toBe(503);
        expect(r.headers.get('Retry-After')).toBeTruthy();
        expect(await r.text()).toContain('provider_unavailable');
      }
      expect(fake).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.fetch = previous;
    }
  });

  it.each([
    ['empty tool finish', { delta: {}, finish_reason: 'tool_calls' }],
    ['invalid content', { delta: { content: { text: 'not' } } }],
    ['anonymous tool', { delta: { tool_calls: [{ index: 0, function: { arguments: '{}' } }] } }],
    ['unclosed thinking', { delta: { content: '<think>not a final answer' } }],
    ['invalid delta', { delta: 'not' }],
  ])('rejects an ambiguous provider event: %s', async (label, choice) => {
    const original = globalThis.fetch;
    const fake = vi.fn(async () =>
      makeSseResponse([
        'data: {"choices":[{"delta":{"content":"Prefix"}}]}\n\n',
        'data: ' + JSON.stringify({ choices: [choice] }) + '\n\ndata: [DONE]\n\n',
      ]),
    );
    globalThis.fetch = fake;
    try {
      const text = await (await run('bad-' + label)).text();
      expect(text).toContain('incomplete_stream');
      expect(text).not.toContain('[DONE]');
      expect(fake).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.fetch = original;
    }
  });
  it.each([502, 504])('honors a Retry-After on %i for the same managed model', async (status) => {
    const original = globalThis.fetch;
    const fake = vi.fn(
      async () => new Response('busy', { status, headers: { 'Retry-After': '34' } }),
    );
    globalThis.fetch = fake;
    try {
      const a = await run('window-' + status),
        b = await run('window-' + status);
      expect(a.headers.get('Retry-After')).toBe('34');
      expect(b.status).toBe(a.status);
      expect(await b.json()).toMatchObject({
        error: status === 504 ? 'timeout' : 'provider_unavailable',
      });
      expect(fake).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.fetch = original;
    }
  });

  it('accepts CRLF, a split content frame and an explicit stop without waiting for EOF', async () => {
    const original = globalThis.fetch;
    const fake = vi.fn(async () =>
      makeSseResponse(
        [
          ': ping\r\nevent: message\r\ndata: {"choices":[{"del',
          'ta":{"content":"文献"},"finish_reason":null}]}\r',
          '\n\r\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\r\n\r\n',
        ],
        true,
      ),
    );
    globalThis.fetch = fake;
    try {
      const text = await (await run('explicit-stop')).text();
      expect(text).toContain('文献');
      expect(text).toContain('[DONE]');
      expect(fake).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.fetch = original;
    }
  });
  it('never replays a truncated accepted response', async () => {
    const previous = globalThis.fetch;
    const fake = vi.fn(async () =>
      makeSseResponse([
        'data: {"choices":[{"delta":{"content":"partial"},"finish_reason":"length"}]}\n\n',
      ]),
    );
    globalThis.fetch = fake;
    try {
      const text = await (await run('truncated')).text();
      expect(text).not.toContain('[DONE]');
      expect(text).toContain('incomplete_stream');
      expect(fake).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.fetch = previous;
    }
  });
});

describe('evidence-bound explanations', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetSharedEdgeStateForTests();
  });
  async function answer(
    parts: string[],
    source = '',
    goal = '摘要报准确率 84%，表格报 89%。说明是否有分歧，能否判错？',
  ) {
    const chunks = parts.map(
      (content) => 'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n',
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => makeSseResponse([...chunks, 'data: [DONE]\n\n'])),
    );
    const r = await streamPost({
      request: new Request('https://example.org/api/research/agent/stream', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          goal,
          enableReAct: false,
          evidence: source ? [{ paperId: 'p', page: 1, text: source }] : [],
        }),
      }),
      env: { LLM_API_KEY: 'fixture-local' },
    });
    expect(r.ok).toBe(true);
    const body = await r.text();
    expect(body).toContain('[DONE]');
    return body;
  }
  it('asks for separate computation and uncertainty only on a numerical causal question without sources', async () => {
    const goal = '实验用时 17 秒和 28 秒，差多少？能断定是设备过热造成的吗？';
    const instruction = async (question: string, source = '') => {
      await answer(['仅凭数字无法确定原因。'], source, question);
      const request = vi.mocked(fetch).mock.calls[0]![1]!;
      return JSON.parse(String(request.body)).messages[0].content as string;
    };
    expect(await instruction(goal)).toContain('第一行只给两项读数');
    expect(await instruction(goal, '延迟是设备过热造成的。')).not.toContain('第一行只给两项读数');
    expect(await instruction('准确率 60% 和 72%，差多少？')).not.toContain('第一行只给两项读数');
    expect(await instruction('准确率 60% 和 72% 和 90%，差多少？能归因吗？')).not.toContain(
      '第一行只给两项读数',
    );
  });
  it('marks invented evidence IDs even if split across frames, without suppressing the answer', async () => {
    const body = await answer(['相差 5 个百分点。依据 [E', '1][E2] 两处不同。']);
    expect(body).toContain('相差 5 个百分点');
    expect(body).not.toMatch(/\[E[12]\]/);
    expect(body).toContain('无对应引文');
    const mixed = await answer(['差 5 个百分点 [E2]，可能是四舍五入。']);
    expect(mixed).toContain('attributionBlocked');
    expect(mixed).toContain('无对应引文');
    expect(mixed).not.toContain('[E2]');
    expect(body).not.toContain('attributionBlocked');
  });
  it('disambiguates a supported percentage subtraction without changing unrelated percentages', async () => {
    const goal = '两处准确率分别为 86.4% 和 79.2%，具体相差多少？';
    const body = await answer(['86.4% − 79.', '2% = 7.2%。'], '', goal);
    expect(body).toContain('相差 7.2 个百分点');
    expect(await answer(['86.4% − 79.2% = 8.2%。'], '', goal)).not.toContain('个百分点');
    expect(await answer(['86.4% − 79.2% = 7.2%。'], '', '准确率为 70%')).not.toContain('个百分点');
    expect(await answer(['相对增幅为 7.2%。'], '', goal)).toContain('相对增幅为 7.2%');
  });
  it.each(['英译德 BLEU 为 28.4 [E1]', '英译德为 28.4 BLEU [E1]'])(
    'keeps a cited BLEU score before an unsupported explanation: %s',
    async (finding) => {
      const body = await answer(
        [...finding, '；原因是', '样本量增大 [E2]。'],
        'English-to-German 28.4 BLEU.',
        '能归因于样本量吗？',
      );
      expect(body).toContain(finding);
      expect(body).toContain('attributionBlocked');
      expect(body).not.toContain('样本量增大');
      expect(body).not.toContain('[E2]');
    },
  );
  it('withholds invented causes even across fragments and keeps the numerical finding', async () => {
    const body = await answer([
      '差5个百分点。仍可能因四舍',
      '五入、样本量或统计口径不同，不能直接判定哪方错。',
    ]);
    expect(body).toContain('差5个百分点');
    expect(body).not.toContain('四舍');
    expect(body).toContain('不能单凭读数确定原因');
    expect(body).toContain('attributionBlocked');
  });
  it('withholds a speculative list even when its bullets have no causal markers', async () => {
    const body = await answer(['原因可能如', '下：\n- 数据污染\n', '- 录入错误']);
    expect(body).toContain('attributionBlocked');
    expect(body).not.toMatch(/数据污染|录入错误/);
  });
  it('does not grant causality to a cited value, a question, or a negated source', async () => {
    for (const text of ['准确率 84%。', '并非因为样本偏差。', '准确率差距是因为样本偏差吗？']) {
      const body = await answer(
        ['准确率差距是因为样本偏差 [E1]。'],
        text,
        '准确率差距是因为样本偏差吗？',
      );
      expect(body).not.toContain('样本偏差');
      expect(body).toContain('attributionBlocked');
    }
  });
  it.each([
    ['仅凭这两个数字，无法判断是否由硬件故障造成。', '延迟是硬件故障造成的吗？'],
    ['现有材料无法确定原因，不能判定是硬件故障造成的。', '延迟是硬件故障造成的吗？'],
    ['不能认定一定是四舍五入或样本偏差造成的。', '一定因为四舍五入或样本偏差吗？'],
    ['**归因**：\n现有材料无法确定原因 [E1]。', '能归因于样本量吗？'],
    ['**原因**：现有材料无法确定原因 [E1]。', '能归因于样本量吗？'],
    ['**归因**：现有材料无法确定原因 [E1]。', '能归因于样本量吗？'],
    ['现有证据不足以将该结果归因于样本量 [E1]。', '能归因于样本量吗？'],
    ['不能仅凭这些数字判断差异是否由四舍五入或样本偏差造成。', '是四舍五入或样本偏差造成的吗？'],
    ['无法确定是否由硬件故障造成。', '延迟差异是硬件故障造成的吗？'],
    [
      'The gap cannot be attributed to training data changes.',
      'Is the gap due to training data changes?',
    ],
    ['差 5 个百分点，现有证据不足以归因于样本量。', '能归因于样本量吗？'],
    ['差值为 5 个百分点。\n**原因**：无法归因 [E1]。', '能归因于样本量吗？'],
  ])('preserves uncertainty without introducing another cause: %s', async (line, goal) => {
    const body = await answer([...line], '只有两组读数。', goal);
    expect(body).not.toContain('attributionBlocked');
    expect(
      body
        .split('\n')
        .filter((l) => l.startsWith('data: {'))
        .map((l) => JSON.parse(l.slice(6)).delta || '')
        .join(''),
    ).toBe(line);
  });
  it.each([
    '证据不足以归因于样本量，但可能是标签污染。',
    '现有证据不足以归因于样本量。其实是因为标签污染。',
    '**原因**：\n标签污染。',
    '差 5 个百分点，可能是样本量导致的。',
    '不能归因于未提到的新病因。',
    '现有材料无法确定原因，其实是样本量导致的。',
    '无法确定原因，不能排除是样本量造成的。',
    '仅凭这两个数字，不能断定是样本量导致的，但也可能是样本偏差。',
    'The gap cannot be attributed to sample size but is due to drift.',
  ])('keeps unsupported alternatives out: %s', async (line) => {
    expect(await answer([line], '准确率 84%。', '能归因于样本量吗？')).toContain(
      'attributionBlocked',
    );
  });
  it('keeps cited explicit causes and uncertainty without suggesting causes', async () => {
    const source = '准确率差距是因为样本偏差。';
    expect(await answer(['准确率差距是因为样本偏差 [E1]。'], source)).toContain('样本偏差');
    expect(await answer(['“准确率差距是因为样本偏差。', '”', ' [E1]'], source)).toContain(
      '样本偏差',
    );
    expect(await answer(['准确率差距是因为样本偏差 [E2]。'], source)).toContain(
      'attributionBlocked',
    );
    expect(await answer(['不能据此归因于样本量。'], '', '准确率能否归因于样本量？')).not.toContain(
      'attributionBlocked',
    );
    const mixed = await answer(['相差 13 个百分点，可能是统计口径不同。']);
    expect(mixed).toContain('相差 13 个百分点');
    expect(mixed).not.toContain('统计口径');
    expect(await answer(['仅有读数，无法确定原因。'])).not.toContain('attributionBlocked');
    expect(await answer(['The difference may be due to dataset drift.'])).toContain(
      'attributionBlocked',
    );
  });
});
