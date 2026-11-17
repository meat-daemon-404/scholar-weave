import { Hono } from 'hono';
import type { AppVariables, Env } from './env';
import { requireAuth, resolveSession } from './lib/auth-middleware';
import { AppError, jsonError } from './lib/errors';
import { authRoutes } from './modules/auth/routes';
import { healthRoutes } from './modules/health/routes';
import { profileRoutes } from './modules/profile/routes';
import { researchRoutes } from './modules/research/routes';

export function createApp() {
  const app = new Hono<{ Bindings: Env; Variables: AppVariables }>().basePath('/api');

  app.onError((err, c) => {
    if (err instanceof AppError) {
      return jsonError(c, err.status, err.code, err.message);
    }
    console.error('Unhandled API error:', err instanceof Error ? err.message : String(err));
    return jsonError(c, 500, 'INTERNAL_ERROR', '服务暂时不可用，请稍后重试');
  });

  app.use('*', async (c, next) => {
    if (c.req.path === '/api/health') {
      return next();
    }
    return resolveSession(c, next);
  });

  // Protect all non-public /api/* routes per F1 acceptance criteria
  app.use('*', async (c, next) => {
    const path = c.req.path;
    if (
      path === '/api/health' ||
      path === '/api/auth/register' ||
      path === '/api/auth/login' ||
      path === '/api/auth/logout' ||
      path.startsWith('/api/research')
    ) {
      return next();
    }
    return requireAuth(c, next);
  });

  const routes = app
    .route('/health', healthRoutes)
    .route('/auth', authRoutes)
    .route('/profile', profileRoutes)
    .route('/research', researchRoutes);

  app.all('*', (c) => jsonError(c, 404, 'NOT_FOUND', '接口不存在'));

  return { app, routes };
}

const { app, routes: _routes } = createApp();
export type AppType = typeof _routes;
export { app };
