/**
 * Cloudflare Pages Function: GET /api/research/health
 * Edge health-check endpoint for ScholarWeave research services.
 */

export function onRequestGet(context?: { env?: Record<string, string | undefined> }): Response {
  const defaultLlmConfigured = Boolean(context?.env?.LLM_API_KEY?.trim());
  const defaultModel = defaultLlmConfigured
    ? (context?.env?.LLM_MODEL || 'Deepseek-v4-flash').trim()
    : 'deterministic-grounded';

  return Response.json(
    {
      ok: true,
      service: 'scholar-weave-edge',
      features: [
        'agent-stream',
        'arxiv-proxy',
        'arxiv-pdf-proxy',
        'react-tool-calling',
        'model-probe',
        'edge-cache',
        'stream-abort',
      ],
      defaultLlmConfigured,
      defaultModel,
      timestamp: new Date().toISOString(),
    },
    {
      headers: {
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
      },
    },
  );
}
