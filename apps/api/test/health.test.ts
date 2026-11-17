import { SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';

describe('GET /api/health', () => {
  it('returns ok=true, version, commit, and kernel rulesetEngine without requiring auth', async () => {
    const res = await SELF.fetch('https://example.com/api/health');
    expect(res.status).toBe(200);

    const body = (await res.json()) as {
      ok: boolean;
      version: string;
      commit: string;
      rulesetEngine: string;
      env: string;
    };
    expect(body.ok).toBe(true);
    expect(body.version).toBeTruthy();
    expect(body.commit).toBeTruthy();
    expect(body.rulesetEngine).toBe('kernel-v1.0.0');
    expect(body.env).toBe('production');
  });
});
