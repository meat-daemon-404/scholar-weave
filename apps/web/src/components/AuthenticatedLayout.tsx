import { Outlet } from '@tanstack/react-router';
import { useAuthSession } from '../lib/auth';
import { AppShell } from './AppShell';

const DEMO_SCHOLAR_USER = {
  id: 'demo-scholar',
  username: '科研工作台 (演示)',
  createdAt: '2026-11-17T00:00:00Z',
};

export function AuthenticatedLayout() {
  const { data: user, isPending } = useAuthSession();

  if (isPending) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-bg px-4">
        <div className="zhicheng-card w-full max-w-md text-center">
          <div className="mx-auto mb-3 h-4 w-24 animate-pulse rounded-full bg-gold-wash" />
          <p className="m-0 text-sm text-ink-2">正在加载智阅织程（ScholarWeave）工作台…</p>
        </div>
      </div>
    );
  }

  return (
    <AppShell user={user ?? DEMO_SCHOLAR_USER}>
      <Outlet />
    </AppShell>
  );
}
