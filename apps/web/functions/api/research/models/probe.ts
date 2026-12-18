import { requestModel } from '../_model-access';
/**
 * Cloudflare Pages Function: POST /api/research/models/probe
 * Live connectivity test (latency in ms) and server-side `/models` discovery
 * for OpenAI-compatible endpoints (zero browser CORS, strict SSRF & redirect protection).
 */

import {
  checkEdgeRateLimit,
  enforceBodyLimit,
  isAllowedUpstreamUrl,
  jsonResponse,
  optionsResponse,
  redactSecrets,
  safeFetch,
  type EdgeFunctionContext,
} from '../_shared';

interface ProbeBody {
  action?: 'test' | 'list';
  baseUrl?: string;
  model?: string;
  apiKey?: string;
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

export function onRequestOptions(): Response {
  return optionsResponse();
}

export async function onRequestPost(context: EdgeFunctionContext): Promise<Response> {
  const parsedBody = await enforceBodyLimit<ProbeBody>(context.request);
  if (!parsedBody.ok) {
    return parsedBody.response;
  }
  const body = parsedBody.data;
  const env = context.env ?? {};

  const action = body.action === 'list' ? 'list' : 'test';
  const requestedBaseUrl = (body.llmConfig?.baseUrl ?? body.baseUrl ?? '')
    .trim()
    .replace(/\/+$/, '');
  const requestedModel = (body.llmConfig?.model ?? body.model ?? '').trim();
  const byokKey = (body.llmConfig?.apiKey ?? body.apiKey ?? '').trim();

  if (requestedBaseUrl && !isAllowedUpstreamUrl(`${requestedBaseUrl}/models`)) {
    return jsonResponse({ ok: false, error: 'API Base URL 必须是公开可访问的 HTTPS 域名' }, 400);
  }

  const serverKey = (env.LLM_API_KEY || '').trim();
  const usingServerKey = !byokKey && Boolean(serverKey);
  const apiKey = byokKey || serverKey;

  if (!apiKey) {
    return jsonResponse({ ok: false, error: '未配置 API Key，且服务端未启用内置通道' }, 400);
  }

  const serverModel = (env.LLM_MODEL || 'Deepseek-v4-flash').trim();
  const serverBaseUrl = (env.LLM_BASE_URL || 'https://api.deepseek.com/v1')
    .trim()
    .replace(/\/+$/, '');

  const baseUrl = usingServerKey
    ? serverBaseUrl
    : requestedBaseUrl || 'https://api.deepseek.com/v1';
  const model = usingServerKey ? serverModel : requestedModel || 'deepseek-flash';

  if (usingServerKey) {
    if (action === 'list') {
      return jsonResponse({
        ok: true,
        builtIn: true,
        latencyMs: 0,
        models: [serverModel],
      });
    }

    const rate = checkEdgeRateLimit(
      context.request,
      'models-probe',
      RATE_LIMIT_MAX_REQUESTS,
      RATE_LIMIT_WINDOW_MS,
    );
    if (!rate.allowed) {
      return jsonResponse(
        { ok: false, error: `测试过于频繁，请 ${rate.retryAfterSec} 秒后再试` },
        429,
        { 'Retry-After': String(rate.retryAfterSec) },
      );
    }
  }

  if (!isAllowedUpstreamUrl(`${baseUrl}/models`)) {
    return jsonResponse({ ok: false, error: 'API Base URL 必须是公开可访问的 HTTPS 域名' }, 400);
  }

  const startedAt = Date.now();

  if (action === 'list') {
    try {
      const resp = await safeFetch(`${baseUrl}/models`, {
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
            : redactSecrets(err instanceof Error ? err.message : '网络请求失败', apiKey).slice(
                0,
                140,
              ),
        },
        isTimeout ? 504 : 502,
      );
    }
  }

  if (!model) {
    return jsonResponse({ ok: false, error: '请先填写模型名称（Model ID）' }, 400);
  }

  // Only replay the fixed ping. The overall budget includes the retry.
  const deadline = AbortSignal.any([context.request.signal, AbortSignal.timeout(PROBE_TIMEOUT_MS)]);
  let retried = false;
  try {
    const result = await requestModel(
      baseUrl,
      apiKey,
      model,
      usingServerKey,
      async (selected) => {
        const ping = (signal: AbortSignal) =>
          safeFetch(baseUrl + '/chat/completions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
            body: JSON.stringify({
              model: selected,
              stream: false,
              temperature: 0,
              max_tokens: 128,
              ...(usingServerKey && baseUrl === 'https://chatapi.weixin.qq.com/openai/v1'
                ? { thinking: { type: 'disabled' } }
                : {}),
              messages: [{ role: 'user', content: 'Reply with OK.' }],
            }),
            signal,
          });
        if (!usingServerKey || selected !== model) return ping(deadline);
        try {
          const response = await ping(AbortSignal.any([deadline, AbortSignal.timeout(7000)]));
          if (![502, 503, 504].includes(response.status) || response.headers.has('Retry-After'))
            return response;
          void response.body?.cancel().catch(() => undefined);
        } catch (err) {
          if (!(err && typeof err === 'object' && 'name' in err && err.name === 'TimeoutError'))
            throw err;
        }
        deadline.throwIfAborted();
        retried = true;
        return ping(deadline);
      },
      deadline,
      true,
    );
    const resp = result.response;
    if (!resp && result.denial === 'empty_probe')
      return jsonResponse({ ok: false, error: '备用模型未返回有效内容，无法确认连通性。' }, 502);
    if (!resp)
      return jsonResponse(
        {
          ok: false,
          model,
          latencyMs: Date.now() - startedAt,
          code: 'model_access',
          detail: result.denial,
          error: '当前账号未获该模型的使用权限，请检查模型授权或切换已授权的通道。',
        },
        503,
      );
    if (resp.status === 429) {
      const retryAfter = resp.headers.get('Retry-After') || '60';
      void resp.body?.cancel().catch(() => undefined);
      return jsonResponse(
        {
          ok: false,
          model,
          latencyMs: Date.now() - startedAt,
          code: 'provider_limit',
          error: '模型服务正在限流，请稍后重试。',
        },
        429,
        { 'Retry-After': retryAfter },
      );
    }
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
    const resolvedModel =
      typeof parsed?.model === 'string' && parsed.model.trim() ? parsed.model.trim() : result.model;
    const content = parsed?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim())
      return jsonResponse(
        { ok: false, latencyMs, error: '模型未返回有效内容，无法确认连通性。' },
        502,
      );
    const replyPreview = content.trim().slice(0, 32);

    return jsonResponse({
      ok: true,
      builtIn: usingServerKey,
      model: resolvedModel,
      retried,
      fallbackFrom: usingServerKey && result.model !== model ? model : undefined,
      latencyMs,
      replyPreview,
    });
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const isTimeout =
      !!err &&
      typeof err === 'object' &&
      'name' in err &&
      (err.name === 'TimeoutError' || err.name === 'AbortError');
    return jsonResponse(
      {
        ok: false,
        builtIn: usingServerKey,
        model,
        latencyMs,
        error: isTimeout
          ? '连通性测试超时（15 秒），请稍后重试。未确认模型可用。'
          : redactSecrets(err instanceof Error ? err.message : '网络请求失败', apiKey).slice(
              0,
              140,
            ),
      },
      isTimeout ? 504 : 502,
    );
  }
}
