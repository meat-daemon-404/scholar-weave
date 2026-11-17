import { Hono } from 'hono';
import type { AppVariables, Env } from '../../env';
import { requireAuth } from '../../lib/auth-middleware';

export const profileRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>()
  .use('*', requireAuth)
  .get('/', async (c) => {
    // M0 stub: full profile schema & onboarding arrive in M2.
    // Protected by requireAuth so F1 auth enforcement on /api/* is verifiable in M0.
    return c.json({ profile: null });
  });
