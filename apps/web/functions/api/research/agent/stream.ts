/**
 * Cloudflare Pages Function: POST /api/research/agent/stream
 * 支持 OpenAI / DeepSeek / Qwen 兼容接口的真实 SSE 流式转发（BYOK 或服务端环境变量 LLM_API_KEY）。
 * 严禁 SSRF：仅允许公开 HTTPS 端点。
 */

interface StreamBody {
  goal?: string;
  systemPrompt?: string;
  fallbackText?: string;
  llmConfig?: {
    baseUrl?: string;
    model?: string;
    apiKey?: string;
  };
}

const UPSTREAM_TIMEOUT_MS = 25_000;

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '86400',
};

function jsonResponse(payload: unknown, status = 200): Response {
  return Response.json(payload, {
    status,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store',
    },
  });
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

function streamDeterministicText(text: string, modelLabel: string): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      controller.enqueue(
        encoder.encode(
          `data: ${JSON.stringify({ meta: { mode: 'deterministic', model: modelLabel } })}\n\n`,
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

  const apiKey = (body.llmConfig?.apiKey || context.env.LLM_API_KEY || '').trim();
  const baseUrl = (
    body.llmConfig?.baseUrl ||
    context.env.LLM_BASE_URL ||
    'https://api.deepseek.com/v1'
  )
    .trim()
    .replace(/\/+$/, '');
  const model = (body.llmConfig?.model || context.env.LLM_MODEL || 'deepseek-chat').trim();

  if (!apiKey) {
    return streamDeterministicText(
      fallbackText || `已完成科研目标分析：${goal}`,
      'deterministic-grounded',
    );
  }

  const endpoint = `${baseUrl}/chat/completions`;
  if (!isAllowedUpstreamUrl(endpoint)) {
    return jsonResponse({ ok: false, error: 'Upstream baseUrl must be a public HTTPS URL' }, 400);
  }

  try {
    const upstream = await fetch(endpoint, {
      method: 'POST',
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        stream: true,
        temperature: 0.2,
        messages: [
          { role: 'system', content: systemPrompt || '你是一个严谨的学术科研助手。' },
          { role: 'user', content: goal },
        ],
      }),
    });

    if (!upstream.ok || !upstream.body) {
      const errTxt = await upstream.text().catch(() => '');
      const safeDetail = redactSecrets(errTxt, apiKey).slice(0, 180);
      return jsonResponse(
        { ok: false, error: `LLM upstream HTTP ${upstream.status}: ${safeDetail}` },
        502,
      );
    }

    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const reader = upstream.body.getReader();

    const sse = new ReadableStream({
      async start(controller) {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify({ meta: { mode: 'llm-grounded', model } })}\n\n`),
        );
        let buf = '';
        let closed = false;
        const finish = () => {
          if (closed) return;
          closed = true;
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        };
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
                finish();
                return;
              }
              try {
                const parsed = JSON.parse(data) as {
                  choices?: Array<{ delta?: { content?: string; reasoning_content?: string } }>;
                };
                const delta = parsed.choices?.[0]?.delta?.content ?? '';
                const reasoning = parsed.choices?.[0]?.delta?.reasoning_content ?? '';
                if (reasoning) {
                  controller.enqueue(encoder.encode(`data: ${JSON.stringify({ reasoning })}\n\n`));
                }
                if (delta) {
                  controller.enqueue(encoder.encode(`data: ${JSON.stringify({ delta })}\n\n`));
                }
              } catch {
                // Skip non-JSON SSE keepalives
              }
            }
          }
        } finally {
          finish();
          reader.releaseLock();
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
