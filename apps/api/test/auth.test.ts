import { SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';

function extractSessionCookie(setCookieHeader: string | null): string {
  if (!setCookieHeader) {
    throw new Error('Expected Set-Cookie header');
  }
  const firstPair = setCookieHeader.split(';')[0];
  if (!firstPair) {
    throw new Error('Malformed Set-Cookie header');
  }
  return firstPair;
}

describe('Auth & session boundary (/api/auth/* & protected /api/*)', () => {
  it('rejects unauthenticated access to protected endpoints with 401', async () => {
    const meRes = await SELF.fetch('https://example.com/api/auth/me');
    expect(meRes.status).toBe(401);
    const meBody = (await meRes.json()) as { error: { code: string } };
    expect(meBody.error.code).toBe('UNAUTHORIZED');

    const profileRes = await SELF.fetch('https://example.com/api/profile');
    expect(profileRes.status).toBe(401);
  });

  it('validates register input via Zod (password >= 8) and rejects duplicates with 409', async () => {
    const shortRes = await SELF.fetch('https://example.com/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'opto_short', password: '1234567' }),
    });
    expect(shortRes.status).toBe(400);
    const shortJson = (await shortRes.json()) as { error: { code: string } };
    expect(shortJson.error.code).toBe('VALIDATION_ERROR');

    const firstRes = await SELF.fetch('https://example.com/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'Alice2025', password: 'Password123' }),
    });
    expect(firstRes.status).toBe(201);

    const dupRes = await SELF.fetch('https://example.com/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice2025', password: 'Password123' }),
    });
    expect(dupRes.status).toBe(409);
    const dupJson = (await dupRes.json()) as { error: { code: string } };
    expect(dupJson.error.code).toBe('USERNAME_TAKEN');
  });

  it('supports register -> HttpOnly Secure SameSite=Lax cookie -> me -> logout -> login', async () => {
    const regRes = await SELF.fetch('https://example.com/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: '光电子2025', password: 'StrongPassword9' }),
    });
    expect(regRes.status).toBe(201);
    const setCookie = regRes.headers.get('Set-Cookie');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('Secure');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain('Max-Age=2592000');

    const cookie = extractSessionCookie(setCookie);
    const regData = (await regRes.json()) as { user: { id: string; username: string } };
    expect(regData.user.username).toBe('光电子2025');

    const meRes = await SELF.fetch('https://example.com/api/auth/me', {
      headers: { Cookie: cookie },
    });
    expect(meRes.status).toBe(200);
    const meData = (await meRes.json()) as { user: { id: string; username: string } };
    expect(meData.user.id).toBe(regData.user.id);

    const profileRes = await SELF.fetch('https://example.com/api/profile', {
      headers: { Cookie: cookie },
    });
    expect(profileRes.status).toBe(200);

    const logoutRes = await SELF.fetch('https://example.com/api/auth/logout', {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(logoutRes.status).toBe(200);

    // Reusing invalidated session cookie must fail with 401
    const afterLogoutMe = await SELF.fetch('https://example.com/api/auth/me', {
      headers: { Cookie: cookie },
    });
    expect(afterLogoutMe.status).toBe(401);

    // Wrong password returns 401
    const badLogin = await SELF.fetch('https://example.com/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: '光电子2025', password: 'WrongPassword!' }),
    });
    expect(badLogin.status).toBe(401);

    // Valid login issues a working session
    const goodLogin = await SELF.fetch('https://example.com/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: '光电子2025', password: 'StrongPassword9' }),
    });
    expect(goodLogin.status).toBe(200);
    const loginCookie = extractSessionCookie(goodLogin.headers.get('Set-Cookie'));
    const meAfterLogin = await SELF.fetch('https://example.com/api/auth/me', {
      headers: { Cookie: loginCookie },
    });
    expect(meAfterLogin.status).toBe(200);
  });

  it('isolates sessions between user A and user B', async () => {
    const resA = await SELF.fetch('https://example.com/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'user_a_iso', password: 'PasswordA1' }),
    });
    const resB = await SELF.fetch('https://example.com/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'user_b_iso', password: 'PasswordB1' }),
    });

    const cookieA = extractSessionCookie(resA.headers.get('Set-Cookie'));
    const cookieB = extractSessionCookie(resB.headers.get('Set-Cookie'));

    const meA = (await (
      await SELF.fetch('https://example.com/api/auth/me', { headers: { Cookie: cookieA } })
    ).json()) as { user: { username: string } };
    const meB = (await (
      await SELF.fetch('https://example.com/api/auth/me', { headers: { Cookie: cookieB } })
    ).json()) as { user: { username: string } };

    expect(meA.user.username).toBe('user_a_iso');
    expect(meB.user.username).toBe('user_b_iso');
  });
});
