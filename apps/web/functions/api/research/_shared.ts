/**
 * Shared security, edge-cache, rate-limit, XML parsing, and capability circuit-breaker
 * utilities for ScholarWeave Cloudflare Pages Functions.
 * Underscore-prefixed so Cloudflare Pages never exposes this file as a public route.
 */

export interface ArxivPaperResult {
  arxivId: string;
  title: string;
  authors: string[];
  year: number;
  abstract: string;
  categories: string[];
  pdfUrl: string;
}

export interface EdgeFunctionContext {
  request: Request;
  env?: Record<string, string | undefined>;
  waitUntil?: (promise: Promise<unknown>) => void;
}

export interface UpstreamCapabilities {
  supportsThinking: boolean;
  supportsTools: boolean;
}

export const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '86400',
};

export const DEFAULT_MAX_BODY_BYTES = 262_144; // 256 KB

const CAPABILITY_TTL_MS = 10 * 60 * 1000;
const capabilityCache = new Map<string, UpstreamCapabilities & { expiresAt: number }>();
const rateLimitBuckets = new Map<string, number[]>();
const inFlightRequests = new Map<string, Promise<unknown>>();

export function jsonResponse(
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

export function optionsResponse(): Response {
  return new Response(null, {
    status: 204,
    headers: CORS_HEADERS,
  });
}

export function redactSecrets(text: string, apiKey: string): string {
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

/**
 * Strict SSRF URL gate: only public HTTPS DNS hostnames are allowed.
 * Blocks IPv4/IPv6 loopback, private, link-local, CGNAT, metadata, bare IP literals,
 * embedded credentials, single-label hosts, and internal TLDs.
 */
export function isAllowedUpstreamUrl(raw: string): boolean {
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

/**
 * Safe upstream fetch enforcing `redirect: 'manual'` and explicitly blocking any 3xx
 * response so 302/307 redirects cannot bypass `isAllowedUpstreamUrl` SSRF checks
 * (compatible with Cloudflare Pages runtime without extra compat flags).
 */
export async function safeFetch(
  url: string,
  init: RequestInit & { cf?: Record<string, unknown> } = {},
): Promise<Response> {
  const resp = await fetch(url, {
    ...init,
    redirect: 'manual',
  } as RequestInit);
  if (resp.status >= 300 && resp.status < 400) {
    await resp.body?.cancel().catch(() => undefined);
    throw new Error(`Upstream redirect (${resp.status}) blocked`);
  }
  return resp;
}

/**
 * Enforces a hard request body byte limit (default 256 KB) before JSON parsing
 * to prevent Worker 128 MB OOM crashes.
 */
export async function enforceBodyLimit<T>(
  request: Request,
  maxBytes = DEFAULT_MAX_BODY_BYTES,
): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return {
        ok: false,
        response: jsonResponse(
          { ok: false, error: `Request payload exceeds ${Math.floor(maxBytes / 1024)} KB limit` },
          413,
        ),
      };
    }
  }

  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    return {
      ok: false,
      response: jsonResponse({ ok: false, error: 'Failed to read request body' }, 400),
    };
  }

  if (new TextEncoder().encode(rawText).byteLength > maxBytes) {
    return {
      ok: false,
      response: jsonResponse(
        { ok: false, error: `Request payload exceeds ${Math.floor(maxBytes / 1024)} KB limit` },
        413,
      ),
    };
  }

  try {
    return { ok: true, data: JSON.parse(rawText) as T };
  } catch {
    return {
      ok: false,
      response: jsonResponse({ ok: false, error: 'Invalid JSON payload' }, 400),
    };
  }
}

/**
 * Per-IP sliding-window rate limiter trusting ONLY `CF-Connecting-IP` (never spoofable
 * `X-Forwarded-For`). When `CF-Connecting-IP` is absent (local dev/tests), returns allowed
 * cleanly to avoid shared `'unknown'` bucket collisions.
 */
export function checkEdgeRateLimit(
  request: Request,
  bucket: string,
  maxReq: number,
  windowMs: number,
): { allowed: boolean; retryAfterSec: number } {
  const ip = request.headers.get('CF-Connecting-IP')?.trim();
  if (!ip) {
    return { allowed: true, retryAfterSec: 0 };
  }

  const now = Date.now();
  const cutoff = now - windowMs;

  if (rateLimitBuckets.size > 1000) {
    for (const [k, list] of rateLimitBuckets.entries()) {
      const fresh = list.filter((ts) => ts > cutoff);
      if (fresh.length === 0) rateLimitBuckets.delete(k);
      else rateLimitBuckets.set(k, fresh);
    }
  }

  const key = `${bucket}:${ip}`;
  const existing = (rateLimitBuckets.get(key) ?? []).filter((ts) => ts > cutoff);
  if (existing.length >= maxReq) {
    const oldest = existing[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    rateLimitBuckets.set(key, existing);
    return { allowed: false, retryAfterSec };
  }

  existing.push(now);
  rateLimitBuckets.set(key, existing);
  return { allowed: true, retryAfterSec: 0 };
}

export function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseArxivAtomXml(xml: string, limit?: number): ArxivPaperResult[] {
  const entries = xml.match(/<entry>[\s\S]*?<\/entry>/g) ?? [];
  const sliced = typeof limit === 'number' ? entries.slice(0, limit) : entries;
  const results: ArxivPaperResult[] = [];

  for (const entry of sliced) {
    const idRaw = entry.match(/<id>([\s\S]*?)<\/id>/)?.[1] ?? '';
    const arxivId = idRaw.replace(/^https?:\/\/arxiv\.org\/abs\//i, '').trim();
    const title = decodeXmlEntities(entry.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? '');
    const abstract = decodeXmlEntities(entry.match(/<summary>([\s\S]*?)<\/summary>/)?.[1] ?? '');
    const published = entry.match(/<published>(\d{4})/)?.[1] ?? '';
    const year = published ? Number(published) : new Date().getFullYear();

    const authorMatches = Array.from(entry.matchAll(/<author>\s*<name>([\s\S]*?)<\/name>/g));
    const authors = authorMatches.map((m) => decodeXmlEntities(m[1] ?? '')).filter(Boolean);

    const catMatches = Array.from(entry.matchAll(/<category[^>]*term="([^"]+)"/g));
    const categories = Array.from(new Set(catMatches.map((m) => m[1] ?? '').filter(Boolean)));

    if (arxivId && title) {
      results.push({
        arxivId,
        title,
        authors: authors.slice(0, 6),
        year,
        abstract,
        categories: categories.slice(0, 4),
        pdfUrl: `https://arxiv.org/pdf/${arxivId}.pdf`,
      });
    }
  }

  return results;
}

export function getUpstreamCapabilities(baseUrl: string, model: string): UpstreamCapabilities {
  const key = `${baseUrl}|${model}`;
  const entry = capabilityCache.get(key);
  if (!entry || entry.expiresAt <= Date.now()) {
    capabilityCache.delete(key);
    return { supportsThinking: true, supportsTools: true };
  }
  return {
    supportsThinking: entry.supportsThinking,
    supportsTools: entry.supportsTools,
  };
}

export function markUpstreamCapability(
  baseUrl: string,
  model: string,
  patch: Partial<UpstreamCapabilities>,
): void {
  const key = `${baseUrl}|${model}`;
  const current = getUpstreamCapabilities(baseUrl, model);
  capabilityCache.set(key, {
    supportsThinking: patch.supportsThinking ?? current.supportsThinking,
    supportsTools: patch.supportsTools ?? current.supportsTools,
    expiresAt: Date.now() + CAPABILITY_TTL_MS,
  });
}

export function getDefaultEdgeCache(): Cache | null {
  try {
    const g = globalThis as unknown as { caches?: { default?: Cache } };
    return g.caches?.default ?? null;
  } catch {
    return null;
  }
}

/**
 * Coalesces concurrent in-isolate requests for the same canonical key to prevent
 * thundering-herd misses against upstream origins.
 */
export function coalesceInFlight<T>(key: string, work: () => Promise<T>): Promise<T> {
  const existing = inFlightRequests.get(key) as Promise<T> | undefined;
  if (existing) return existing;

  const promise = work().finally(() => {
    inFlightRequests.delete(key);
  });
  inFlightRequests.set(key, promise);
  return promise;
}

export function resetSharedEdgeStateForTests(): void {
  capabilityCache.clear();
  rateLimitBuckets.clear();
  inFlightRequests.clear();
}

/** Explicit IDs use id_list. Give a likely full title a phrase match
 * before attempting a topic search, without interpolating query syntax. */
export function arxivQueries(raw: string, limit: number) {
  const query = raw.trim().replace(/\s+/g, ' ');
  const root = 'https://export.arxiv.org/api/query?';
  const tail = '&start=0&max_results=' + limit + '&sortBy=relevance';
  const id = query.match(
    /^(?:arxiv\s*:\s*|https:\/\/arxiv\.org\/abs\/)?(\d{4}\.\d{4,5}(?:v\d+)?)$/i,
  )?.[1];
  if (id) return [root + 'id_list=' + encodeURIComponent(id) + tail];
  const words = query.replace(/["“”]/g, '').trim();
  const broad = root + 'search_query=all:' + encodeURIComponent(words) + tail;
  const quoted = /^["“].+["”]$/.test(query);
  const title =
    quoted || (words.split(' ').length >= 4 && /^[A-Z]/.test(words) && !/[:()]/.test(words));
  return title
    ? [root + 'search_query=ti:' + encodeURIComponent('"' + words + '"') + tail, broad]
    : [broad];
}
