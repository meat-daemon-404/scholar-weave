/**
 * Cloudflare Pages Function: GET /api/research/arxiv/pdf?id=1706.03762v7
 * Strict arXiv ID whitelist PDF binary proxy for browser PDF.js canvas rendering (zero SSRF).
 */

const ARXIV_ID_REGEX = /^\d{4}\.\d{4,5}(?:v\d+)?$/;
const ARXIV_PDF_TIMEOUT_MS = 20_000;

export async function onRequestGet(context: { request: Request }): Promise<Response> {
  const url = new URL(context.request.url);
  const id = (url.searchParams.get('id') ?? '').trim();

  if (!ARXIV_ID_REGEX.test(id)) {
    return Response.json(
      { ok: false, error: 'Invalid arXiv id. Expected format like 1706.03762v7' },
      { status: 400, headers: { 'Access-Control-Allow-Origin': '*' } },
    );
  }

  const pdfUrl = `https://arxiv.org/pdf/${id}.pdf`;

  try {
    const upstream = await fetch(pdfUrl, {
      signal: AbortSignal.timeout(ARXIV_PDF_TIMEOUT_MS),
      headers: {
        'User-Agent': 'ScholarWeave-Research-Agent/2.0 (Academic Research Prototype)',
        Accept: 'application/pdf',
      },
    });

    if (!upstream.ok || !upstream.body) {
      return Response.json(
        { ok: false, error: `arXiv PDF upstream HTTP ${upstream.status}` },
        { status: 502, headers: { 'Access-Control-Allow-Origin': '*' } },
      );
    }

    return new Response(upstream.body, {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Cache-Control': 'public, max-age=86400',
        'X-Arxiv-Id': id,
        'Access-Control-Allow-Origin': '*',
      },
    });
  } catch (err) {
    const isTimeout =
      err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return Response.json(
      {
        ok: false,
        error: isTimeout
          ? 'arXiv PDF upstream timed out'
          : err instanceof Error
            ? err.message
            : 'arXiv PDF proxy error',
      },
      {
        status: isTimeout ? 504 : 502,
        headers: { 'Access-Control-Allow-Origin': '*' },
      },
    );
  }
}
