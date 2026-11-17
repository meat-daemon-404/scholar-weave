import { Hono } from 'hono';
import { RULESET_ENGINE_VERSION } from '@zhicheng/kernel';
import { BUILD_INFO } from '../../build-info.generated';
import type { AppVariables, Env } from '../../env';
import { jsonError } from '../../lib/errors';

export const healthRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>().get(
  '/',
  async (c) => {
    try {
      await c.env.DB.prepare('SELECT 1 AS alive').first();
      return c.json({
        ok: true,
        version: BUILD_INFO.version,
        commit: BUILD_INFO.commit,
        rulesetEngine: RULESET_ENGINE_VERSION,
        env: c.env.APP_ENV || 'preview',
      });
    } catch {
      return jsonError(c, 500, 'DB_UNAVAILABLE', '数据库连接异常');
    }
  },
);
