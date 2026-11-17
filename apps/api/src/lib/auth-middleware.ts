import { and, eq, gt, isNull } from 'drizzle-orm';
import type { MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import { SESSION_COOKIE_NAME } from '@zhicheng/shared';
import { createDb, nowIso } from '../db';
import * as schema from '../db/schema';
import type { AppVariables, Env } from '../env';
import { hashSessionToken } from './crypto';
import { jsonError } from './errors';

export function getSessionSecret(env: Env): string {
  const secret = env.SESSION_SECRET?.trim();
  if (!secret) {
    throw new Error('SESSION_SECRET is missing in Worker environment.');
  }
  return secret;
}

export const resolveSession: MiddlewareHandler<{ Bindings: Env; Variables: AppVariables }> = async (
  c,
  next,
) => {
  const token = getCookie(c, SESSION_COOKIE_NAME);
  if (token) {
    const db = createDb(c.env.DB);
    const tokenHash = await hashSessionToken(token, getSessionSecret(c.env));
    const currentTime = nowIso();

    const rows = await db
      .select({
        sessionId: schema.sessions.id,
        userId: schema.users.id,
        username: schema.users.username,
        createdAt: schema.users.createdAt,
      })
      .from(schema.sessions)
      .innerJoin(schema.users, eq(schema.sessions.userId, schema.users.id))
      .where(
        and(
          eq(schema.sessions.tokenHash, tokenHash),
          isNull(schema.sessions.deletedAt),
          isNull(schema.users.deletedAt),
          gt(schema.sessions.expiresAt, currentTime),
        ),
      )
      .limit(1);

    const hit = rows[0];
    if (hit) {
      c.set('sessionId', hit.sessionId);
      c.set('user', {
        id: hit.userId,
        username: hit.username,
        createdAt: hit.createdAt,
      });
    }
  }
  await next();
};

export const requireAuth: MiddlewareHandler<{ Bindings: Env; Variables: AppVariables }> = async (
  c,
  next,
) => {
  const user = c.get('user');
  if (!user) {
    return jsonError(c, 401, 'UNAUTHORIZED', '请先登录');
  }
  await next();
};
