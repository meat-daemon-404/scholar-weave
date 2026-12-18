import { arxivQueries } from '../_shared';
/**
 * Cloudflare Pages Function: GET /api/research/arxiv/search?q=...&max=12
 * 服务端代理 arXiv Official Atom API，接入 Cloudflare Edge Cache (`caches.default`)、
 * `stale-while-revalidate` 后台刷新与同 Isolate 并发合并，消除浏览器 CORS 限制与源站雪崩。
 */

import {
  coalesceInFlight,
  getDefaultEdgeCache,
  parseArxivAtomXml,
  type ArxivPaperResult,
  type EdgeFunctionContext,
} from '../_shared';

const ARXIV_TIMEOUT_MS = 12_000;
const MAX_QUERY_LENGTH = 200;
const SEARCH_FRESH_SEC = 600; // 10 min fresh
const SEARCH_SWR_SEC = 3_600; // 60 min stale-while-revalidate

function sanitizeQuery(input: string): string {
  let cleaned = '';
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    cleaned += code < 32 || code === 127 ? ' ' : input[i];
  }
  return cleaned.replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY_LENGTH).trim();
}

type SearchOutcome =
  { ok: true; papers: ArxivPaperResult[] } | { ok: false; status: number; error: string };

async function fetchArxivSearchOrigin(q: string, max: number): Promise<SearchOutcome> {
  const queries = arxivQueries(q, max);
  const signal = AbortSignal.timeout(ARXIV_TIMEOUT_MS);
  try {
    for (const arxivUrl of queries) {
      const upstream = await fetch(arxivUrl, {
        signal,
        headers: {
          'User-Agent': 'ScholarWeave-Research-Agent/2.0 (Academic Research Prototype)',
        },
        cf: {
          cacheTtl: SEARCH_FRESH_SEC,
          cacheEverything: true,
        },
      } as RequestInit);

      if (!upstream.ok) {
        return { ok: false, status: 502, error: `arXiv upstream HTTP ${upstream.status}` };
      }

      const xml = await upstream.text();
      const papers = parseArxivAtomXml(xml, max);
      if (papers.length || arxivUrl === queries.at(-1)) return { ok: true, papers };
    }
    return { ok: true, papers: [] };
  } catch (err) {
    const isTimeout =
      err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return {
      ok: false,
      status: isTimeout ? 504 : 502,
      error: isTimeout
        ? 'arXiv upstream timed out'
        : err instanceof Error
          ? err.message
          : 'arXiv proxy error',
    };
  }
}

function buildSearchCacheResponse(
  q: string,
  papers: ArxivPaperResult[],
  durationMs: string,
): Response {
  return Response.json(
    { ok: true, query: q, count: papers.length, data: papers },
    {
      headers: {
        'Cache-Control': `public, max-age=${SEARCH_FRESH_SEC}, stale-while-revalidate=${SEARCH_SWR_SEC}`,
        'X-SW-Cache': 'MISS',
        'X-SW-Cached-At': String(Date.now()),
        'X-Duration-Ms': durationMs,
        'Access-Control-Allow-Origin': '*',
      },
    },
  );
}

export async function onRequestGet(context: EdgeFunctionContext): Promise<Response> {
  const startedAt = Date.now();
  const durationHeader = () => String(Date.now() - startedAt);
  const url = new URL(context.request.url);
  const q = sanitizeQuery(url.searchParams.get('q') ?? '');
  const maxRaw = Number(url.searchParams.get('max') ?? '10');
  const max = Number.isFinite(maxRaw) ? Math.min(Math.max(Math.floor(maxRaw), 1), 20) : 10;

  if (!q) {
    return Response.json(
      { ok: false, error: 'Missing query parameter q' },
      { status: 400, headers: { 'X-Duration-Ms': durationHeader() } },
    );
  }

  const normalizedKey = `${q.toLowerCase()}|${max}`;
  const cache = getDefaultEdgeCache();
  const cacheKey = new Request(
    `https://cache.scholar-weave.internal/arxiv/v2/search?q=${encodeURIComponent(q.toLowerCase())}&max=${max}`,
    { method: 'GET' },
  );

  if (cache) {
    const cached = await cache.match(cacheKey);
    if (cached) {
      const cachedAt = Number(cached.headers.get('X-SW-Cached-At') ?? '0');
      const isStale = cachedAt > 0 && Date.now() - cachedAt > SEARCH_FRESH_SEC * 1000;
      if (isStale && context.waitUntil) {
        context.waitUntil(
          coalesceInFlight(`arxiv-search:${normalizedKey}`, async () => {
            const refreshed = await fetchArxivSearchOrigin(q, max);
            if (refreshed.ok) {
              await cache.put(cacheKey, buildSearchCacheResponse(q, refreshed.papers, '0'));
            }
          }).catch(() => undefined),
        );
      }

      const headers = new Headers(cached.headers);
      headers.set('X-SW-Cache', 'HIT');
      headers.set('X-Duration-Ms', durationHeader());
      headers.set('Access-Control-Allow-Origin', '*');
      return new Response(cached.body, { status: cached.status, headers });
    }
  }

  const outcome = await coalesceInFlight(`arxiv-search:${normalizedKey}`, () =>
    fetchArxivSearchOrigin(q, max),
  );
  if (!outcome.ok) {
    return Response.json(
      { ok: false, error: outcome.error },
      {
        status: outcome.status,
        headers: {
          'X-Duration-Ms': durationHeader(),
          'Access-Control-Allow-Origin': '*',
        },
      },
    );
  }

  const response = buildSearchCacheResponse(q, outcome.papers, durationHeader());
  if (cache) {
    const putPromise = cache.put(cacheKey, response.clone()).catch(() => undefined);
    if (context.waitUntil) {
      context.waitUntil(putPromise);
    } else {
      await putPromise;
    }
  }

  return response;
}
