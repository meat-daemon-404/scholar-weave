import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { app } from '../src/app';

describe('/api/research routes', () => {
  it('returns /api/research/health with features metadata', async () => {
    const res = await app.request('/api/research/health', {}, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      service: string;
      features: string[];
      timestamp: string;
    };
    expect(body.ok).toBe(true);
    expect(body.service).toBe('scholar-weave-api');
    expect(body.features).toContain('arxiv-pdf-proxy');
    expect(body.features).toContain('react-tool-calling');
    expect(body.timestamp).toBeTruthy();
  });

  it('returns id=10040 demos and academic audit', async () => {
    const res = await app.request('/api/research/demos', {}, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; data: { dedup: { isSameWork: boolean } } };
    expect(body.ok).toBe(true);
    expect(body.data.dedup.isSameWork).toBe(true);

    const auditRes = await app.request('/api/research/academic-audit', {}, env);
    expect(auditRes.status).toBe(200);
    const auditBody = (await auditRes.json()) as {
      ok: boolean;
      data: { validation: { passed: boolean } };
    };
    expect(auditBody.ok).toBe(true);
    expect(auditBody.data.validation.passed).toBe(true);
  });

  it('compares paper versions via /api/research/dedup and validates payload', async () => {
    const sameRes = await app.request(
      '/api/research/dedup',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          paperA: {
            id: 'paper-v1',
            title: 'Attention Is All You Need',
            arxivId: '1706.03762v1',
            text: '1 Introduction\nWe propose the Transformer based solely on attention mechanisms.',
          },
          paperB: {
            id: 'paper-v7',
            title: 'Attention Is All You Need',
            arxivId: '1706.03762v7',
            text: '1 Introduction\nWe propose the Transformer based solely on attention mechanisms.\n2 Experiments\nWMT 2014 achieved 28.4 BLEU.',
          },
        }),
      },
      env,
    );
    expect(sameRes.status).toBe(200);
    const sameBody = (await sameRes.json()) as {
      ok: boolean;
      data: {
        isSameWork: boolean;
        reason: string;
        baseArxivId?: string;
        recommendedKeepId: string;
      };
    };
    expect(sameBody.ok).toBe(true);
    expect(sameBody.data.isSameWork).toBe(true);
    expect(sameBody.data.reason).toBe('arxiv_base_match');
    expect(sameBody.data.baseArxivId).toBe('1706.03762');

    const distinctRes = await app.request(
      '/api/research/dedup',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          paperA: {
            id: 'paper-opt',
            title: 'Silicon Photonics Waveguide Coupling',
            arxivId: '2401.00001v1',
            text: 'Optical interference in silicon nitride ring resonators at 1550nm.',
          },
          paperB: {
            id: 'paper-bio',
            title: 'CRISPR Gene Editing Efficiency',
            arxivId: '2402.09999v1',
            text: 'Cas9 guide RNA cleavage kinetics in mammalian embryonic cells.',
          },
        }),
      },
      env,
    );
    expect(distinctRes.status).toBe(200);
    const distinctBody = (await distinctRes.json()) as {
      ok: boolean;
      data: { isSameWork: boolean; reason: string };
    };
    expect(distinctBody.ok).toBe(true);
    expect(distinctBody.data.isSameWork).toBe(false);
    expect(distinctBody.data.reason).toBe('distinct');

    const invalidRes = await app.request(
      '/api/research/dedup',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ paperA: { id: '' } }),
      },
      env,
    );
    expect(invalidRes.status).toBe(400);
  });

  it('answers RAG questions with grounded provenance, custom docs, and refuses unsupported claims', async () => {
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
    expect(ragBody.ok).toBe(true);
    expect(ragBody.data.refusedDueToInsufficientEvidence).toBe(false);
    expect(ragBody.data.audit.verdict).toBe('grounded');

    const customRes = await app.request(
      '/api/research/rag',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          question: 'quantum teleportation Mars colony temperature',
          documents: [
            {
              id: 'doc-1',
              text: '1 Setup\nWe measure laser cavity linewidth at 1550 nm with 0.3 dB insertion loss.',
            },
          ],
        }),
      },
      env,
    );
    expect(customRes.status).toBe(200);
    const customBody = (await customRes.json()) as {
      ok: boolean;
      data: { refusedDueToInsufficientEvidence: boolean };
    };
    expect(customBody.ok).toBe(true);
    expect(customBody.data.refusedDueToInsufficientEvidence).toBe(true);

    const invalidRes = await app.request(
      '/api/research/rag',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ question: '' }),
      },
      env,
    );
    expect(invalidRes.status).toBe(400);
  });

  it('generates CSV viz with optional writing audit via /api/research/viz', async () => {
    const vizRes = await app.request(
      '/api/research/viz',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          csv: 'Method,BLEU\nBase,27.3\nOurs,29.1',
          theme: 'ieee',
          title: 'Ablation Study',
          draft:
            'Abstract: Our model improves BLEU to 29.1 [1]. Method: Sparse attention. Results: Table 1.',
        }),
      },
      env,
    );
    expect(vizRes.status).toBe(200);
    const vizBody = (await vizRes.json()) as {
      ok: boolean;
      data: { tikz: string; mermaid: string; svg: string; writingAudit: unknown };
    };
    expect(vizBody.ok).toBe(true);
    expect(vizBody.data.tikz).toContain('\\begin{tikzpicture}');
    expect(vizBody.data.mermaid).toContain('xychart-beta');
    expect(vizBody.data.svg).toContain('<svg');
    expect(vizBody.data.writingAudit).not.toBeNull();

    const invalidRes = await app.request(
      '/api/research/viz',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ csv: '' }),
      },
      env,
    );
    expect(invalidRes.status).toBe(400);
  });

  it('executes /api/research/agent planning loop and rejects empty goal', async () => {
    const agentRes = await app.request(
      '/api/research/agent',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          goal: '核对 28.4 BLEU 指标并基于消融实验 CSV 绘图',
          csv: 'Method,BLEU\nBase,27.3\nOurs,28.4',
          claimToVerify: 'Transformer achieves 28.4 BLEU on WMT 2014.',
          major: '光电信息科学与工程',
        }),
      },
      env,
    );
    expect(agentRes.status).toBe(200);
    const agentBody = (await agentRes.json()) as {
      ok: boolean;
      data: {
        goal: string;
        plannedTools: string[];
        steps: Array<{ phase: string }>;
        finalAnswer: string;
        systemPrompt: string;
      };
    };
    expect(agentBody.ok).toBe(true);
    expect(agentBody.data.plannedTools.length).toBeGreaterThan(0);
    expect(agentBody.data.steps.length).toBeGreaterThan(0);
    expect(agentBody.data.finalAnswer.length).toBeGreaterThan(0);
    expect(agentBody.data.systemPrompt).toContain('<immune_memory>');

    const invalidRes = await app.request(
      '/api/research/agent',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ goal: '' }),
      },
      env,
    );
    expect(invalidRes.status).toBe(400);
  });

  it('returns 400 on /api/research/arxiv/search when q is missing or blank', async () => {
    const missingRes = await app.request('/api/research/arxiv/search', {}, env);
    expect(missingRes.status).toBe(400);
    const missingBody = (await missingRes.json()) as { ok: boolean; error: string };
    expect(missingBody.ok).toBe(false);
    expect(missingBody.error).toContain('Missing query parameter q');
    expect(missingRes.headers.get('x-duration-ms')).not.toBeNull();

    const blankRes = await app.request('/api/research/arxiv/search?q=%20%20%20', {}, env);
    expect(blankRes.status).toBe(400);
    const blankBody = (await blankRes.json()) as { ok: boolean; error: string };
    expect(blankBody.ok).toBe(false);
  });
});
