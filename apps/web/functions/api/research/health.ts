/**
 * Cloudflare Pages Function: GET /api/research/health
 * Edge health-check endpoint for ScholarWeave research services.
 */

export function onRequestGet(): Response {
  return Response.json(
    {
      ok: true,
      service: 'scholar-weave-edge',
      features: ['agent-stream', 'arxiv-proxy'],
      timestamp: new Date().toISOString(),
    },
    {
      headers: {
        'Cache-Control': 'no-store',
      },
    },
  );
}
