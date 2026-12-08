/**
 * Cloudflare Pages Function: POST /api/research/models/probe
 * Live connectivity test (latency in ms) and server-side `/models` discovery
 * for OpenAI-compatible endpoints (zero browser CORS, strict SSRF protection).
 */

interface ProbeBody {
  action?: 'test' | 'list';
  llmConfig?: {
    baseUrl?: string;
    model?: string;
    apiKey?: string;
  };
}

const PROBE_TIMEOUT_MS = 15_000;
const LIST_TIMEOUT_MS = 12_000;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 15;
const ipProbeTimestamps = new Map<string, number[]>();

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '86400',
};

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

function checkProbeRateLimit(ip: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - RATE_LIMIT_WINDOW_MS;

  if (ipProbeTimestamps.size > 1000) {
    for (const [key, list] of ipProbeTimestamps.entries()) {
      const fresh = list.filter((ts) => ts > cutoff);
      if (fresh.length === 0) ipProbeTimestamps.delete(key);
      else ipProbeTimestamps.set(key, fresh);
    }
  }

  const existing = (ipProbeTimestamps.get(ip) ?? []).filter((ts) => ts > cutoff);
  if (existing.length >= RATE_LIMIT_MAX_REQUESTS) {
    const oldest = existing[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + RATE_LIMIT_WINDOW_MS - now) / 1000));
    ipProbeTimestamps.set(ip, existing);
    return { allowed: false, retryAfterSec };
  }

  existing.push(now);
  ipProbeTimestamps.set(ip, existing);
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

export async function onRequestPost(context: {
  request: Request;
  env: Record<string, string | undefined>;
}): Promise<Response> {
  let body: ProbeBody;
  try {
    body = (await context.request.json()) as ProbeBody;
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON payload' }, 400);
  }

  const action = body.action === 'list' ? 'list' : 'test';
  const byokKey = (body.llmConfig?.apiKey || '').trim();
  const serverKey = (context.env.LLM_API_KEY || '').trim();
  const usingServerKey = !byokKey && Boolean(serverKey);
  const apiKey = byokKey || serverKey;

  if (!apiKey) {
    return jsonResponse(
      { ok: false, error: '未配置 API Key，且服务端未启用内置通道' },
      400,
    );
  }

  const serverModel = (context.env.LLM_MODEL || 'Deepseek-v4-flash').trim();
  const serverBaseUrl = (context.env.LLM_BASE_URL || 'https://api.deepseek.com/v1')
    .trim()
    .replace(/\/+$/, '');

  const baseUrl = usingServerKey
    ? serverBaseUrl
    : (body.llmConfig?.baseUrl || 'https://api.deepseek.com/v1').trim().replace(/\/+$/, '');
  const model = usingServerKey
    ? serverModel
    : (body.llmConfig?.model || 'deepseek-flash').trim();

  if (usingServerKey) {
    if (action === 'list') {
      return jsonResponse({
        ok: true,
        builtIn: true,
        latencyMs: 0,
        models: [serverModel],
      });
    }

    const clientIp =
      context.request.headers.get('CF-Connecting-IP') ||
      context.request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
      'unknown';
    const rate = checkProbeRateLimit(clientIp);
    if (!rate.allowed) {
      return jsonResponse(
        {
          ok: false,
          error: `测试过于频繁，请 ${rate.retryAfterSec} 秒后再试`,
        },
        429,
        { 'Retry-After': String(rate.retryAfterSec) },
      );
    }
  }

  if (!isAllowedUpstreamUrl(`${baseUrl}/models`)) {
    return jsonResponse(
      { ok: false, error: 'API Base URL 必须是公开可访问的 HTTPS 域名' },
      400,
    );
  }

  const startedAt = Date.now();

  if (action === 'list') {
    try {
      const resp = await fetch(`${baseUrl}/models`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(LIST_TIMEOUT_MS),
      });
      const latencyMs = Date.now() - startedAt;

      if (!resp.ok) {
        const errTxt = await resp.text().catch(() => '');
        return jsonResponse(
          {
            ok: false,
            latencyMs,
            error: `拉取失败 (HTTP ${resp.status}): ${redactSecrets(errTxt, apiKey).slice(0, 140)}`,
          },
          502,
        );
      }

      const data = (await resp.json()) as { data?: Array<{ id?: string }> };
      const models = Array.from(
        new Set(
          (Array.isArray(data.data) ? data.data : [])
            .map((item) => (typeof item?.id === 'string' ? item.id.trim() : ''))
            .filter((id) => id.length > 0 && id.length <= 120),
        ),
      )
        .sort((a, b) => a.localeCompare(b))
        .slice(0, 80);

      return jsonResponse({
        ok: true,
        builtIn: false,
        latencyMs,
        models,
      });
    } catch (err) {
      const latencyMs = Date.now() - startedAt;
      const isTimeout =
        err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      return jsonResponse(
        {
          ok: false,
          latencyMs,
          error: isTimeout
            ? '拉取模型列表超时（12s），请检查 Base URL 网络连通性'
            : redactSecrets(err instanceof Error ? err.message : '网络请求失败', apiKey).slice(0, 140),
        },
        isTimeout ? 504 : 502,
      );
    }
  }

  // action === 'test': lightweight chat completion ping
  if (!model) {
    return jsonResponse({ ok: false, error: '请先填写模型名称（Model ID）' }, 400);
  }

  try {
    const resp = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        stream: false,
        temperature: 0,
        max_tokens: 8,
        messages: [{ role: 'user', content: 'Reply with OK.' }],
      }),
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    const latencyMs = Date.now() - startedAt;

    if (!resp.ok) {
      const errTxt = await resp.text().catch(() => '');
      return jsonResponse(
        {
          ok: false,
          builtIn: usingServerKey,
          model,
          latencyMs,
          error: `上游返回 HTTP ${resp.status}: ${redactSecrets(errTxt, apiKey).slice(0, 140)}`,
        },
        502,
      );
    }

    const parsed = (await resp.json().catch(() => ({}))) as {
      model?: string;
      choices?: Array<{ message?: { content?: string } }>;
    };
    const resolvedModel = typeof parsed.model === 'string' && parsed.model.trim() ? parsed.model.trim() : model;
    const replyPreview = String(parsed.choices?.[0]?.message?.content ?? 'OK').trim().slice(0, 32);

    return jsonResponse({
      ok: true,
      builtIn: usingServerKey,
      model: resolvedModel,
      latencyMs,
      replyPreview,
    });
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const isTimeout =
      err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return jsonResponse(
      {
        ok: false,
        builtIn: usingServerKey,
        model,
        latencyMs,
        error: isTimeout
          ? '连通性测试超时（15s），请确认端点支持 OpenAI 兼容协议'
          : redactSecrets(err instanceof Error ? err.message : '网络请求失败', apiKey).slice(0, 140),
      },
      isTimeout ? 504 : 502,
    );
  }
}
