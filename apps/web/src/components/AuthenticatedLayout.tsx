import { Outlet } from '@tanstack/react-router';
import { AppShell } from './AppShell';

/**
 * Local-first 零阻塞入口：首屏立即渲染工作台，不在静态 Cloudflare Pages 上阻塞于 /api/auth/me。
 */
export function AuthenticatedLayout() {
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}
