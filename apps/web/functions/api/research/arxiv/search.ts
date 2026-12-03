/**
 * Cloudflare Pages Function: GET /api/research/arxiv/search?q=...&max=12
 * 服务端代理 arXiv Official Atom API，彻底消除浏览器 CORS 限制，返回结构化论文列表。
 */

interface ArxivPaperResult {
  arxivId: string;
  title: string;
  authors: string[];
  year: number;
  abstract: string;
  categories: string[];
  pdfUrl: string;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function parseArxivAtomXml(xml: string): ArxivPaperResult[] {
  const entries = xml.match(/<entry>[\s\S]*?<\/entry>/g) ?? [];
  const results: ArxivPaperResult[] = [];

  for (const entry of entries) {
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

const ARXIV_TIMEOUT_MS = 12_000;
const MAX_QUERY_LENGTH = 200;

function sanitizeQuery(input: string): string {
  let cleaned = '';
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    cleaned += code < 32 || code === 127 ? ' ' : input[i];
  }
  return cleaned.replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY_LENGTH).trim();
}

export async function onRequestGet(context: { request: Request }): Promise<Response> {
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

  const arxivUrl = `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(q)}&start=0&max_results=${max}&sortBy=relevance`;

  try {
    const upstream = await fetch(arxivUrl, {
      signal: AbortSignal.timeout(ARXIV_TIMEOUT_MS),
      headers: {
        'User-Agent': 'ScholarWeave-Research-Agent/2.0 (Academic Research Prototype)',
      },
    });
    if (!upstream.ok) {
      return Response.json(
        { ok: false, error: `arXiv upstream HTTP ${upstream.status}` },
        { status: 502, headers: { 'X-Duration-Ms': durationHeader() } },
      );
    }
    const xml = await upstream.text();
    const papers = parseArxivAtomXml(xml);
    return Response.json(
      { ok: true, query: q, count: papers.length, data: papers },
      {
        headers: {
          'Cache-Control': 'public, max-age=300',
          'X-Duration-Ms': durationHeader(),
        },
      },
    );
  } catch (err) {
    const isTimeout =
      err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return Response.json(
      {
        ok: false,
        error: isTimeout
          ? 'arXiv upstream timed out'
          : err instanceof Error
            ? err.message
            : 'arXiv proxy error',
      },
      {
        status: isTimeout ? 504 : 502,
        headers: { 'X-Duration-Ms': durationHeader() },
      },
    );
  }
}
