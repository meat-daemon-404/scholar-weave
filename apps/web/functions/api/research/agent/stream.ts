/**
 * Cloudflare Pages Function: POST /api/research/agent/stream
 * 统一流式 ReAct 工具调用 + 3 格式 Reasoning 解析 + 边界精确数值核验
 * （支持 BYOK 或服务端环境变量 LLM_API_KEY）。严禁 SSRF：仅允许公开 HTTPS 端点。
 */

interface StreamBody {
  goal?: string;
  systemPrompt?: string;
  fallbackText?: string;
  enableReAct?: boolean;
  enableTools?: boolean;
  enableThinking?: boolean;
  temperature?: number;
  toolObservations?: string[];
  evidenceContext?: string;
  maxKnownRef?: number;
  llmConfig?: {
    baseUrl?: string;
    model?: string;
    apiKey?: string;
  };
}

interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: ToolCallItem[];
  tool_call_id?: string;
  name?: string;
}

interface ToolCallItem {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

interface StreamedToolCallDelta {
  index?: number;
  id?: string;
  type?: string;
  function?: {
    name?: string;
    arguments?: string;
  };
}

interface PumpResult {
  content: string;
  toolCalls: ToolCallItem[];
}

const STREAM_TIMEOUT_MS = 35_000;
const ARXIV_TOOL_TIMEOUT_MS = 10_000;
const MAX_TOKENS_STREAM = 2048;

// Sliding-window rate limit for shared server LLM_API_KEY only (25 req / 10 min per IP)
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 25;
const ipRequestTimestamps = new Map<string, number[]>();

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '86400',
};

const REACT_TOOLS_SCHEMA = [
  {
    type: 'function',
    function: {
      name: 'search_arxiv_live',
      description:
        'Search live arXiv academic papers by keyword/topic and return titles, arXiv IDs, years, and concise abstracts.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Academic search query in English or concise technical keywords',
          },
          max_results: {
            type: 'number',
            description: 'Number of papers to return (1-6, default 4)',
          },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'check_citation_claim',
      description:
        'Verify numeric values and bracketed citation references in a draft claim against the provided workspace evidence.',
      parameters: {
        type: 'object',
        properties: {
          claim: {
            type: 'string',
            description: 'The scientific claim or metric statement to check against evidence',
          },
          max_known_ref: {
            type: 'number',
            description: 'Optional highest known reference number in the paper',
          },
        },
        required: ['claim'],
      },
    },
  },
];

function jsonResponse(
  payload: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  return Response.json(payload, {
    status,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

function checkServerRateLimit(ip: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - RATE_LIMIT_WINDOW_MS;

  if (ipRequestTimestamps.size > 1000) {
    for (const [key, list] of ipRequestTimestamps.entries()) {
      const fresh = list.filter((ts) => ts > cutoff);
      if (fresh.length === 0) {
        ipRequestTimestamps.delete(key);
      } else {
        ipRequestTimestamps.set(key, fresh);
      }
    }
  }

  const existing = (ipRequestTimestamps.get(ip) ?? []).filter((ts) => ts > cutoff);
  if (existing.length >= RATE_LIMIT_MAX_REQUESTS) {
    const oldest = existing[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + RATE_LIMIT_WINDOW_MS - now) / 1000));
    ipRequestTimestamps.set(ip, existing);
    return { allowed: false, retryAfterSec };
  }

  existing.push(now);
  ipRequestTimestamps.set(ip, existing);
  return { allowed: true, retryAfterSec: 0 };
}

function redactSecrets(text: string, apiKey: string): string {
  let out = String(text || '');
  if (apiKey) {
    out = out.split(apiKey).join('[REDACTED]');
  }
  return out
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{6,}/gi, 'Bearer [REDACTED]')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[REDACTED]')
    .replace(
      /(?:api[_-]?key|authorization|token|secret)\s*[:=]\s*["']?[A-Za-z0-9._~+/=-]{6,}["']?/gi,
      '[REDACTED]',
    );
}

function isAllowedUpstreamUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:') return false;
    if (u.username || u.password) return false;

    const rawHost = u.hostname.toLowerCase().replace(/\.$/, '');
    const host = rawHost.startsWith('[') && rawHost.endsWith(']') ? rawHost.slice(1, -1) : rawHost;
    if (!host) return false;

    // Block loopback, link-local, unique-local, IPv4-mapped and any IPv6 literal
    if (
      rawHost.startsWith('[') ||
      host.includes(':') ||
      host === '::1' ||
      host === '::' ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe80:') ||
      /^fe[89ab][0-9a-f]?:/i.test(host) ||
      host.startsWith('::ffff:')
    ) {
      return false;
    }

    // Block local/internal hostnames and single-label hosts
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.endsWith('.home.arpa') ||
      !host.includes('.')
    ) {
      return false;
    }

    // Block private, loopback, link-local, CGNAT, and unspecified IPv4 ranges
    if (
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('0.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      /^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./.test(host)
    ) {
      return false;
    }

    // Block bare IPv4 / numeric / hex / octal IP literals (public HTTPS LLM endpoints use DNS names)
    if (/^(?:0x[0-9a-f]+|0[0-7]+|\d+)(?:\.(?:0x[0-9a-f]+|0[0-7]+|\d+)){0,3}$/i.test(host)) {
      return false;
    }

    return true;
  } catch {
    return false;
  }
}

export function onRequestOptions(): Response {
  return new Response(null, {
    status: 204,
    headers: CORS_HEADERS,
  });
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasNumericToken(corpusText: string, num: string): boolean {
  const boundaryRe = new RegExp(`(?<![0-9.])${escapeRegExp(num)}(?![0-9.])`);
  return boundaryRe.test(corpusText);
}

async function runArxivSearchTool(query: string, maxResults: number): Promise<string> {
  const cleanQ = query.replace(/\s+/g, ' ').trim().slice(0, 160);
  if (!cleanQ) return 'No search query provided.';
  const limit = Number.isFinite(maxResults) ? Math.min(Math.max(Math.floor(maxResults), 1), 6) : 4;
  const arxivUrl = `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(cleanQ)}&start=0&max_results=${limit}&sortBy=relevance`;

  try {
    const resp = await fetch(arxivUrl, {
      signal: AbortSignal.timeout(ARXIV_TOOL_TIMEOUT_MS),
      headers: { 'User-Agent': 'ScholarWeave-Research-Agent/2.0 (Academic Research Prototype)' },
    });
    if (!resp.ok) return `arXiv search returned HTTP ${resp.status}.`;
    const xml = await resp.text();
    const entries = xml.match(/<entry>[\s\S]*?<\/entry>/g) ?? [];
    if (entries.length === 0) return `No arXiv papers found for "${cleanQ}".`;

    const lines = entries.slice(0, limit).map((entry, idx) => {
      const id = (entry.match(/<id>([\s\S]*?)<\/id>/)?.[1] ?? '')
        .replace(/^https?:\/\/arxiv\.org\/abs\//i, '')
        .trim();
      const title = decodeXmlEntities(entry.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? '');
      const year = entry.match(/<published>(\d{4})/)?.[1] ?? '';
      const summary = decodeXmlEntities(
        entry.match(/<summary>([\s\S]*?)<\/summary>/)?.[1] ?? '',
      ).slice(0, 180);
      return `${idx + 1}. [arXiv:${id}] (${year}) ${title} — ${summary}`;
    });
    return lines.join('\n');
  } catch (err) {
    return `arXiv live search failed: ${err instanceof Error ? err.message : 'network error'}`;
  }
}

function runCheckCitationClaimTool(
  claim: string,
  corpusText: string,
  maxKnownRef?: number,
): string {
  const nums = Array.from(new Set(claim.match(/\b\d+(?:\.\d+)?%?\b/g) ?? [])).filter(
    (n) => !/^(?:19|20)\d{2}$/.test(n),
  );
  const matchedNumbers: string[] = [];
  const unverifiedNumbers: string[] = [];
  for (const num of nums) {
    if (hasNumericToken(corpusText, num)) {
      matchedNumbers.push(num);
    } else {
      unverifiedNumbers.push(num);
    }
  }

  const citeNums = Array.from(
    new Set(Array.from(claim.matchAll(/\[(\d{1,3})\]/g)).map((m) => m[1] ?? '')),
  ).filter(Boolean);
  const unverifiedCitations = citeNums
    .filter((numStr) => {
      const refNum = Number(numStr);
      if (typeof maxKnownRef === 'number' && Number.isFinite(maxKnownRef) && refNum > maxKnownRef) {
        return true;
      }
      return !corpusText.includes(`[${numStr}]`);
    })
    .map((numStr) => `[${numStr}]`);

  const verified = unverifiedNumbers.length === 0 && unverifiedCitations.length === 0;
  return JSON.stringify({
    verified,
    matchedNumbers,
    unverifiedNumbers,
    unverifiedCitations,
    note: verified
      ? 'All checked numeric claims and citations appear in the workspace evidence.'
      : 'Some numbers or citations were not found in the local workspace evidence; state clearly if drawing from general knowledge.',
  });
}

async function executeReActTool(
  name: string,
  rawArgs: string,
  corpusText: string,
  defaultMaxKnownRef?: number,
): Promise<{ parsedArgs: Record<string, unknown>; observation: string }> {
  let parsedArgs: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(rawArgs || '{}');
    if (parsed && typeof parsed === 'object') {
      parsedArgs = parsed as Record<string, unknown>;
    }
  } catch {
    parsedArgs = {};
  }

  if (name === 'search_arxiv_live') {
    const q = String(parsedArgs.query ?? '');
    const max = Number(parsedArgs.max_results ?? 4);
    const observation = await runArxivSearchTool(q, max);
    return { parsedArgs, observation };
  }

  if (name === 'check_citation_claim') {
    const claim = String(parsedArgs.claim ?? '');
    const argMaxRef =
      typeof parsedArgs.max_known_ref === 'number' && Number.isFinite(parsedArgs.max_known_ref)
        ? parsedArgs.max_known_ref
        : defaultMaxKnownRef;
    const observation = runCheckCitationClaimTool(claim, corpusText, argMaxRef);
    return { parsedArgs, observation };
  }

  return { parsedArgs, observation: `Unknown tool: ${name}` };
}

function streamDeterministicText(text: string, modelLabel: string): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      controller.enqueue(
        encoder.encode(
          `data: ${JSON.stringify({ meta: { mode: 'deterministic', model: modelLabel, reactUsed: false } })}\n\n`,
        ),
      );
      const chunks = text.match(/.{1,12}/gs) ?? [text];
      for (const piece of chunks) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ delta: piece })}\n\n`));
        await new Promise((r) => setTimeout(r, 12));
      }
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Access-Control-Allow-Origin': '*',
    },
  });
}

const THINK_OPEN = '<think>';
const THINK_CLOSE = '</think>';

function trailingPartialTagLength(text: string, tag: string): number {
  const lower = text.toLowerCase();
  const maxLen = Math.min(lower.length, tag.length - 1);
  for (let len = maxLen; len >= 1; len -= 1) {
    if (lower.endsWith(tag.slice(0, len))) {
      return len;
    }
  }
  return 0;
}

/**
 * Stateful streaming parser that splits inline `<think>...</think>` blocks
 * across arbitrary chunk boundaries so reasoning never leaks raw XML tags into `delta`.
 */
function createThinkTagParser(
  onReasoning: (text: string) => void,
  onDelta: (text: string) => void,
) {
  let inThink = false;
  let pending = '';

  const push = (chunk: string) => {
    if (!chunk) return;
    pending += chunk;
    while (pending.length > 0) {
      if (!inThink) {
        const idx = pending.toLowerCase().indexOf(THINK_OPEN);
        if (idx !== -1) {
          if (idx > 0) onDelta(pending.slice(0, idx));
          pending = pending.slice(idx + THINK_OPEN.length);
          inThink = true;
          continue;
        }
        const hold = trailingPartialTagLength(pending, THINK_OPEN);
        const safe = pending.slice(0, pending.length - hold);
        if (safe) onDelta(safe);
        pending = pending.slice(pending.length - hold);
        break;
      } else {
        const idx = pending.toLowerCase().indexOf(THINK_CLOSE);
        if (idx !== -1) {
          if (idx > 0) onReasoning(pending.slice(0, idx));
          pending = pending.slice(idx + THINK_CLOSE.length);
          inThink = false;
          continue;
        }
        const hold = trailingPartialTagLength(pending, THINK_CLOSE);
        const safe = pending.slice(0, pending.length - hold);
        if (safe) onReasoning(safe);
        pending = pending.slice(pending.length - hold);
        break;
      }
    }
  };

  const flush = () => {
    if (!pending) return;
    if (inThink) {
      onReasoning(pending);
    } else {
      onDelta(pending);
    }
    pending = '';
  };

  return { push, flush };
}

async function fetchStreamWithFallback(
  endpoint: string,
  apiKey: string,
  basePayload: Record<string, unknown>,
  opts: { enableThinking: boolean; includeTools: boolean },
  timeoutMs: number,
): Promise<Response> {
  const send = (bodyObj: Record<string, unknown>) =>
    fetch(endpoint, {
      method: 'POST',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(bodyObj),
    });

  const buildPayload = (withThinking: boolean, withTools: boolean): Record<string, unknown> => ({
    ...basePayload,
    ...(withThinking ? { thinking: { type: 'enabled' } } : {}),
    ...(withTools ? { tools: REACT_TOOLS_SCHEMA, tool_choice: 'auto' } : {}),
  });

  let resp = await send(buildPayload(opts.enableThinking, opts.includeTools));
  if (resp.ok || (resp.status !== 400 && resp.status !== 422)) {
    return resp;
  }

  // Fallback 1: retry without `thinking` if upstream rejected it
  if (opts.enableThinking) {
    await resp.text().catch(() => '');
    resp = await send(buildPayload(false, opts.includeTools));
    if (resp.ok || (resp.status !== 400 && resp.status !== 422)) {
      return resp;
    }
  }

  // Fallback 2: retry without `tools` if upstream rejected OpenAI tool schema
  if (opts.includeTools) {
    await resp.text().catch(() => '');
    resp = await send(buildPayload(false, false));
  }

  return resp;
}

async function pumpUpstreamSse(
  upstreamBody: ReadableStream<Uint8Array>,
  controller: ReadableStreamDefaultController<Uint8Array>,
  encoder: TextEncoder,
  enableThinking: boolean,
): Promise<PumpResult> {
  const decoder = new TextDecoder();
  const reader = upstreamBody.getReader();
  const toolCallMap = new Map<number, ToolCallItem>();
  let fullContent = '';

  const emitReasoning = (text: string) => {
    if (!enableThinking || !text) return;
    controller.enqueue(encoder.encode(`data: ${JSON.stringify({ reasoning: text })}\n\n`));
  };
  const emitDelta = (text: string) => {
    if (!text) return;
    fullContent += text;
    controller.enqueue(encoder.encode(`data: ${JSON.stringify({ delta: text })}\n\n`));
  };

  const thinkParser = createThinkTagParser(emitReasoning, emitDelta);
  let buf = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') {
          thinkParser.flush();
          break;
        }
        try {
          const parsed = JSON.parse(data) as {
            choices?: Array<{
              delta?: {
                content?: string;
                reasoning_content?: string;
                reasoning?: string;
                tool_calls?: StreamedToolCallDelta[];
              };
            }>;
          };
          const d = parsed.choices?.[0]?.delta;
          if (!d) continue;

          const explicitReasoning = d.reasoning_content || d.reasoning || '';
          if (explicitReasoning) {
            emitReasoning(explicitReasoning);
          }

          if (d.content) {
            thinkParser.push(d.content);
          }

          if (Array.isArray(d.tool_calls)) {
            for (const tc of d.tool_calls) {
              const idx = typeof tc.index === 'number' ? tc.index : 0;
              const existing = toolCallMap.get(idx) ?? {
                id: `call_${idx}`,
                type: 'function' as const,
                function: { name: '', arguments: '' },
              };
              if (tc.id) existing.id = tc.id;
              if (tc.function?.name) existing.function.name += tc.function.name;
              if (tc.function?.arguments) existing.function.arguments += tc.function.arguments;
              toolCallMap.set(idx, existing);
            }
          }
        } catch {
          // Skip non-JSON SSE keepalives
        }
      }
    }
    thinkParser.flush();
  } finally {
    reader.releaseLock();
  }

  const toolCalls = Array.from(toolCallMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, item]) => item)
    .filter((item) => item.function.name.trim().length > 0)
    .slice(0, 3);

  return { content: fullContent, toolCalls };
}

export async function onRequestPost(context: {
  request: Request;
  env: Record<string, string | undefined>;
}): Promise<Response> {
  let body: StreamBody;
  try {
    body = (await context.request.json()) as StreamBody;
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON payload' }, 400);
  }

  const goal = String(body.goal ?? '').trim();
  const systemPrompt = String(body.systemPrompt ?? '').trim();
  const fallbackText = String(body.fallbackText ?? '').trim();

  if (!goal) {
    return jsonResponse({ ok: false, error: 'Missing goal' }, 400);
  }

  const byokKey = (body.llmConfig?.apiKey || '').trim();
  const serverKey = (context.env.LLM_API_KEY || '').trim();
  const apiKey = byokKey || serverKey;
  const usingServerKey = !byokKey && Boolean(serverKey);

  const baseUrl = (
    body.llmConfig?.baseUrl ||
    context.env.LLM_BASE_URL ||
    'https://api.deepseek.com/v1'
  )
    .trim()
    .replace(/\/+$/, '');
  const model = (body.llmConfig?.model || context.env.LLM_MODEL || 'deepseek-flash').trim();
  const rawTemp = typeof body.temperature === 'number' && Number.isFinite(body.temperature)
    ? body.temperature
    : 0.25;
  const temperature = Math.min(Math.max(rawTemp, 0), 1);

  if (!apiKey) {
    return streamDeterministicText(
      fallbackText || `已完成科研目标分析：${goal}`,
      'deterministic-grounded',
    );
  }

  if (usingServerKey) {
    const clientIp =
      context.request.headers.get('CF-Connecting-IP') ||
      context.request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
      'unknown';
    const rate = checkServerRateLimit(clientIp);
    if (!rate.allowed) {
      return jsonResponse(
        {
          ok: false,
          error:
            'Rate limit exceeded (25 requests / 10 min on shared channel). Configure BYOK API key for unlimited access.',
        },
        429,
        { 'Retry-After': String(rate.retryAfterSec) },
      );
    }
  }

  const endpoint = `${baseUrl}/chat/completions`;
  if (!isAllowedUpstreamUrl(endpoint)) {
    return jsonResponse({ ok: false, error: 'Upstream baseUrl must be a public HTTPS URL' }, 400);
  }

  const extraObservations = Array.isArray(body.toolObservations)
    ? body.toolObservations
        .map((s) => String(s || '').trim())
        .filter(Boolean)
        .slice(0, 6)
    : [];
  const effectiveSystemPrompt = [
    systemPrompt || '你是一个严谨的学术科研助手。',
    extraObservations.length > 0
      ? `\n[Client Workspace Tool Observations]\n${extraObservations.join('\n')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  const baseMessages: ChatMessage[] = [
    { role: 'system', content: effectiveSystemPrompt },
    { role: 'user', content: goal },
  ];

  const enableReAct = body.enableReAct !== false && body.enableTools !== false;
  const enableThinking = body.enableThinking !== false;
  const defaultMaxKnownRef =
    typeof body.maxKnownRef === 'number' && Number.isFinite(body.maxKnownRef)
      ? body.maxKnownRef
      : undefined;
  const corpusForVerification = [effectiveSystemPrompt, String(body.evidenceContext ?? '')].join(
    '\n',
  );

  try {
    // Unified Turn-1 True Streaming (stream: true, max_tokens: 2048; zero 600-token truncation)
    const turn1Resp = await fetchStreamWithFallback(
      endpoint,
      apiKey,
      {
        model,
        stream: true,
        temperature,
        max_tokens: MAX_TOKENS_STREAM,
        messages: baseMessages,
      },
      { enableThinking, includeTools: enableReAct },
      STREAM_TIMEOUT_MS,
    );

    if (!turn1Resp.ok || !turn1Resp.body) {
      const errTxt = await turn1Resp.text().catch(() => '');
      const safeDetail = redactSecrets(errTxt, apiKey).slice(0, 180);
      return jsonResponse(
        { ok: false, error: `LLM upstream HTTP ${turn1Resp.status}: ${safeDetail}` },
        502,
      );
    }

    const encoder = new TextEncoder();
    const turn1Body = turn1Resp.body;
    const sse = new ReadableStream<Uint8Array>({
      async start(controller) {
        let closed = false;
        const finish = () => {
          if (closed) return;
          closed = true;
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        };

        try {
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({ meta: { mode: 'llm-grounded', model, reactUsed: false, thinkingEnabled: enableThinking } })}\n\n`,
            ),
          );

          const turn1 = await pumpUpstreamSse(turn1Body, controller, encoder, enableThinking);

          // If Turn 1 accumulated streamed tool_calls, execute them and stream Turn 2 synthesis
          if (turn1.toolCalls.length > 0) {
            controller.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({ meta: { mode: 'llm-grounded', model, reactUsed: true, thinkingEnabled: enableThinking } })}\n\n`,
              ),
            );

            const toolMessages: ChatMessage[] = [
              ...baseMessages,
              {
                role: 'assistant',
                content: turn1.content || null,
                tool_calls: turn1.toolCalls,
              },
            ];

            for (const call of turn1.toolCalls) {
              const toolName = call.function.name || 'unknown';
              let parsedPreview: Record<string, unknown> = {};
              try {
                parsedPreview = JSON.parse(call.function.arguments || '{}') as Record<
                  string,
                  unknown
                >;
              } catch {
                parsedPreview = {};
              }

              controller.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({
                    tool_event: { name: toolName, args: parsedPreview, status: 'running' },
                  })}\n\n`,
                ),
              );

              const { observation } = await executeReActTool(
                toolName,
                call.function.arguments || '{}',
                corpusForVerification,
                defaultMaxKnownRef,
              );

              controller.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({
                    tool_event: {
                      name: toolName,
                      args: parsedPreview,
                      status: 'done',
                      observation: observation.slice(0, 420),
                    },
                  })}\n\n`,
                ),
              );

              toolMessages.push({
                role: 'tool',
                tool_call_id: call.id,
                name: toolName,
                content: observation,
              });
            }

            const turn2Resp = await fetchStreamWithFallback(
              endpoint,
              apiKey,
              {
                model,
                stream: true,
                temperature,
                max_tokens: MAX_TOKENS_STREAM,
                messages: toolMessages,
              },
              { enableThinking, includeTools: false },
              STREAM_TIMEOUT_MS,
            );

            if (!turn2Resp.ok || !turn2Resp.body) {
              const errTxt = await turn2Resp.text().catch(() => '');
              const safeErr = redactSecrets(errTxt, apiKey).slice(0, 160);
              controller.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({
                    delta: `\n\n[Synthesis upstream HTTP ${turn2Resp.status}: ${safeErr}]`,
                  })}\n\n`,
                ),
              );
            } else {
              await pumpUpstreamSse(turn2Resp.body, controller, encoder, enableThinking);
            }
          }
        } catch (streamErr) {
          const safeErr = redactSecrets(
            streamErr instanceof Error ? streamErr.message : 'LLM stream error',
            apiKey,
          ).slice(0, 160);
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify({ delta: `\n\n[${safeErr}]` })}\n\n`),
          );
        } finally {
          finish();
        }
      },
    });

    return new Response(sse, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'Access-Control-Allow-Origin': '*',
      },
    });
  } catch (err) {
    const isTimeout =
      err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    const rawMsg = err instanceof Error ? err.message : 'LLM stream error';
    return jsonResponse(
      {
        ok: false,
        error: isTimeout
          ? 'LLM upstream request timed out'
          : redactSecrets(rawMsg, apiKey).slice(0, 180),
      },
      isTimeout ? 504 : 502,
    );
  }
}
