import { and, eq, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { deleteCookie, setCookie } from 'hono/cookie';
import {
  LoginRequestSchema,
  RegisterRequestSchema,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
} from '@zhicheng/shared';
import { createDb, nowIso, recordAuditLog, scopedActiveWhere } from '../../db';
import * as schema from '../../db/schema';
import type { AppVariables, Env } from '../../env';
import { getSessionSecret, requireAuth } from '../../lib/auth-middleware';
import {
  consumeDummyPasswordVerify,
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  verifyPassword,
} from '../../lib/crypto';
import { jsonError } from '../../lib/errors';
import { generateUlid } from '../../lib/ulid';
import { validateJson } from '../../lib/zod-validator';

function isSecureRequest(url: string, forwardedProto?: string): boolean {
  if (forwardedProto === 'https') return true;
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

export const authRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>()
  .post('/register', validateJson(RegisterRequestSchema), async (c) => {
    const { username, password } = c.req.valid('json');
    const usernameLower = username.toLowerCase();
    const db = createDb(c.env.DB);
    const timestamp = nowIso();

    const existing = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(and(eq(schema.users.usernameLower, usernameLower), isNull(schema.users.deletedAt)))
      .limit(1);

    if (existing.length > 0) {
      return jsonError(c, 409, 'USERNAME_TAKEN', '该用户名已被注册');
    }

    const userId = generateUlid();
    const passwordHash = await hashPassword(password);
    await db.insert(schema.users).values({
      id: userId,
      username,
      usernameLower,
      passwordHash,
      createdAt: timestamp,
      updatedAt: timestamp,
      deletedAt: null,
    });

    const rawToken = generateSessionToken();
    const tokenHash = await hashSessionToken(rawToken, getSessionSecret(c.env));
    const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();

    await db.insert(schema.sessions).values({
      id: generateUlid(),
      userId,
      tokenHash,
      expiresAt,
      createdAt: timestamp,
      updatedAt: timestamp,
      deletedAt: null,
    });

    await recordAuditLog(db, {
      userId,
      entity: 'user',
      entityId: userId,
      op: 'create',
      after: { id: userId, username },
      actor: 'user',
    });

    setCookie(c, SESSION_COOKIE_NAME, rawToken, {
      httpOnly: true,
      secure: isSecureRequest(c.req.url, c.req.header('x-forwarded-proto')),
      sameSite: 'Lax',
      path: '/',
      maxAge: SESSION_TTL_SECONDS,
    });

    return c.json(
      {
        user: {
          id: userId,
          username,
          createdAt: timestamp,
        },
      },
      201,
    );
  })
  .post('/login', validateJson(LoginRequestSchema), async (c) => {
    const { username, password } = c.req.valid('json');
    const usernameLower = username.toLowerCase();
    const db = createDb(c.env.DB);

    const rows = await db
      .select({
        id: schema.users.id,
        username: schema.users.username,
        passwordHash: schema.users.passwordHash,
        createdAt: schema.users.createdAt,
      })
      .from(schema.users)
      .where(and(eq(schema.users.usernameLower, usernameLower), isNull(schema.users.deletedAt)))
      .limit(1);

    const found = rows[0];
    if (!found) {
      await consumeDummyPasswordVerify(password);
      return jsonError(c, 401, 'INVALID_CREDENTIALS', '用户名或密码错误');
    }

    const passwordValid = await verifyPassword(password, found.passwordHash);
    if (!passwordValid) {
      return jsonError(c, 401, 'INVALID_CREDENTIALS', '用户名或密码错误');
    }

    const timestamp = nowIso();
    const rawToken = generateSessionToken();
    const tokenHash = await hashSessionToken(rawToken, getSessionSecret(c.env));
    const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();

    await db.insert(schema.sessions).values({
      id: generateUlid(),
      userId: found.id,
      tokenHash,
      expiresAt,
      createdAt: timestamp,
      updatedAt: timestamp,
      deletedAt: null,
    });

    setCookie(c, SESSION_COOKIE_NAME, rawToken, {
      httpOnly: true,
      secure: isSecureRequest(c.req.url, c.req.header('x-forwarded-proto')),
      sameSite: 'Lax',
      path: '/',
      maxAge: SESSION_TTL_SECONDS,
    });

    return c.json({
      user: {
        id: found.id,
        username: found.username,
        createdAt: found.createdAt,
      },
    });
  })
  .post('/logout', async (c) => {
    const user = c.get('user');
    const sessionId = c.get('sessionId');
    if (user && sessionId) {
      const db = createDb(c.env.DB);
      const timestamp = nowIso();
      await db
        .update(schema.sessions)
        .set({ deletedAt: timestamp, updatedAt: timestamp })
        .where(scopedActiveWhere(schema.sessions, user.id, eq(schema.sessions.id, sessionId)));
    }

    deleteCookie(c, SESSION_COOKIE_NAME, {
      httpOnly: true,
      secure: isSecureRequest(c.req.url, c.req.header('x-forwarded-proto')),
      sameSite: 'Lax',
      path: '/',
    });

    return c.json({ ok: true as const });
  })
  .get('/me', requireAuth, async (c) => {
    const user = c.get('user')!;
    return c.json({ user });
  });
