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

function isAllowedUpstreamUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      host.endsWith('.internal')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function streamDeterministicText(text: string, modelLabel: string): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      controller.enqueue(
        encoder.encode(`data: ${JSON.stringify({ meta: { mode: 'deterministic', model: modelLabel } })}\n\n`),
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
    return Response.json({ ok: false, error: 'Invalid JSON payload' }, { status: 400 });
  }

  const goal = String(body.goal ?? '').trim();
  const systemPrompt = String(body.systemPrompt ?? '').trim();
  const fallbackText = String(body.fallbackText ?? '').trim();

  if (!goal) {
    return Response.json({ ok: false, error: 'Missing goal' }, { status: 400 });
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
    return streamDeterministicText(fallbackText || `已完成科研目标分析：${goal}`, 'deterministic-grounded');
  }

  const endpoint = `${baseUrl}/chat/completions`;
  if (!isAllowedUpstreamUrl(endpoint)) {
    return Response.json({ ok: false, error: 'Upstream baseUrl must be a public HTTPS URL' }, { status: 400 });
  }

  try {
    const upstream = await fetch(endpoint, {
      method: 'POST',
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
      return Response.json(
        { ok: false, error: `LLM upstream HTTP ${upstream.status}: ${errTxt.slice(0, 180)}` },
        { status: 502 },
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
                controller.enqueue(encoder.encode('data: [DONE]\n\n'));
                controller.close();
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
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        }
      },
    });

    return new Response(sse, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
      },
    });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'LLM stream error' },
      { status: 502 },
    );
  }
}
