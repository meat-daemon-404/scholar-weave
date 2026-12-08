/**
 * Cloudflare Pages Function: GET /api/research/arxiv/pdf?id=1706.03762v7
 * Strict arXiv ID whitelist PDF binary proxy with Cloudflare Edge Cache (`caches.default`),
 * in-isolate request coalescing, and `%PDF-` magic-byte verification (zero SSRF / zero HTML poisoning).
 */

import { coalesceInFlight, getDefaultEdgeCache, type EdgeFunctionContext } from '../_shared';

const ARXIV_ID_REGEX = /^\d{4}\.\d{4,5}(?:v\d+)?$/;
const ARXIV_PDF_TIMEOUT_MS = 20_000;
const PDF_CACHE_TTL_SEC = 86_400; // 24h edge + browser immutable cache

interface PdfFetchOutcome {
  ok: true;
  buffer: ArrayBuffer;
}

interface PdfFetchFailure {
  ok: false;
  status: number;
  error: string;
}

function hasPdfMagicHeader(bytes: Uint8Array): boolean {
  // "%PDF-" = 0x25 0x50 0x44 0x46 0x2D
  return (
    bytes.byteLength >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}

function buildPdfResponse(buffer: ArrayBuffer, id: string, cacheStatus: 'HIT' | 'MISS'): Response {
  return new Response(buffer, {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Cache-Control': `public, max-age=${PDF_CACHE_TTL_SEC}, immutable`,
      'X-Arxiv-Id': id,
      'X-SW-Cache': cacheStatus,
      'Access-Control-Allow-Origin': '*',
    },
  });
}

async function fetchArxivPdfOrigin(id: string): Promise<PdfFetchOutcome | PdfFetchFailure> {
  const pdfUrl = `https://arxiv.org/pdf/${id}.pdf`;
  try {
    const upstream = await fetch(pdfUrl, {
      signal: AbortSignal.timeout(ARXIV_PDF_TIMEOUT_MS),
      headers: {
        'User-Agent': 'ScholarWeave-Research-Agent/2.0 (Academic Research Prototype)',
        Accept: 'application/pdf',
      },
      cf: {
        cacheTtl: PDF_CACHE_TTL_SEC,
        cacheEverything: true,
      },
    } as RequestInit);

    if (!upstream.ok) {
      return { ok: false, status: 502, error: `arXiv PDF upstream HTTP ${upstream.status}` };
    }

    const contentType = (upstream.headers.get('content-type') ?? '').toLowerCase();
    if (
      contentType &&
      !contentType.includes('application/pdf') &&
      !contentType.includes('application/octet-stream')
    ) {
      return {
        ok: false,
        status: 502,
        error: `arXiv upstream returned non-PDF content-type (${contentType.slice(0, 60)})`,
      };
    }

    const buffer = await upstream.arrayBuffer();
    if (!hasPdfMagicHeader(new Uint8Array(buffer))) {
      return {
        ok: false,
        status: 502,
        error: 'arXiv upstream payload failed %PDF- magic header verification',
      };
    }

    return { ok: true, buffer };
  } catch (err) {
    const isTimeout =
      err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return {
      ok: false,
      status: isTimeout ? 504 : 502,
      error: isTimeout
        ? 'arXiv PDF upstream timed out'
        : err instanceof Error
          ? err.message
          : 'arXiv PDF proxy error',
    };
  }
}

export async function onRequestGet(context: EdgeFunctionContext): Promise<Response> {
  const url = new URL(context.request.url);
  const id = (url.searchParams.get('id') ?? '').trim();

  if (!ARXIV_ID_REGEX.test(id)) {
    return Response.json(
      { ok: false, error: 'Invalid arXiv id. Expected format like 1706.03762v7' },
      { status: 400, headers: { 'Access-Control-Allow-Origin': '*' } },
    );
  }

  const cache = getDefaultEdgeCache();
  const cacheKey = new Request(`https://cache.scholar-weave.internal/arxiv/pdf/${id}`, {
    method: 'GET',
  });

  if (cache) {
    const cached = await cache.match(cacheKey);
    if (cached) {
      const headers = new Headers(cached.headers);
      headers.set('X-SW-Cache', 'HIT');
      headers.set('X-Arxiv-Id', id);
      headers.set('Access-Control-Allow-Origin', '*');
      return new Response(cached.body, { status: cached.status, headers });
    }
  }

  const outcome = await coalesceInFlight(`arxiv-pdf:${id}`, () => fetchArxivPdfOrigin(id));
  if (!outcome.ok) {
    return Response.json(
      { ok: false, error: outcome.error },
      { status: outcome.status, headers: { 'Access-Control-Allow-Origin': '*' } },
    );
  }

  const response = buildPdfResponse(outcome.buffer, id, 'MISS');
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
