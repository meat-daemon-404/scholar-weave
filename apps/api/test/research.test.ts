import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { app } from '../src/app';

describe('/api/research routes', () => {
  it('returns id=10040 demos and academic audit', async () => {
    const res = await app.request('/api/research/demos', {}, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; data: { dedup: { isSameWork: boolean } } };
    expect(body.ok).toBe(true);
    expect(body.data.dedup.isSameWork).toBe(true);

    const auditRes = await app.request('/api/research/academic-audit', {}, env);
    expect(auditRes.status).toBe(200);
    const auditBody = (await auditRes.json()) as { ok: boolean; data: { validation: { passed: boolean } } };
    expect(auditBody.ok).toBe(true);
    expect(auditBody.data.validation.passed).toBe(true);
  });

  it('answers RAG questions with grounded provenance and generates CSV viz', async () => {
    const ragRes = await app.request(
      '/api/research/rag',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ question: '28.4 BLEU WMT 2014' }),
      },
      env,
    );
    expect(ragRes.status).toBe(200);
    const ragBody = (await ragRes.json()) as {
      ok: boolean;
      data: { refusedDueToInsufficientEvidence: boolean; audit: { verdict: string } };
    };
    expect(ragBody.data.refusedDueToInsufficientEvidence).toBe(false);
    expect(ragBody.data.audit.verdict).toBe('grounded');

    const vizRes = await app.request(
      '/api/research/viz',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ csv: 'Method,BLEU\nBase,27.3\nOurs,29.1', theme: 'ieee' }),
      },
      env,
    );
    expect(vizRes.status).toBe(200);
    const vizBody = (await vizRes.json()) as { ok: boolean; data: { tikz: string; mermaid: string } };
    expect(vizBody.data.tikz).toContain('\\begin{tikzpicture}');
    expect(vizBody.data.mermaid).toContain('xychart-beta');
  });
});
