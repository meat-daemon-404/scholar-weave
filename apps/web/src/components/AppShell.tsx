import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import type { AuthUser } from '@zhicheng/shared';
import { useLogoutMutation } from '../lib/auth';
import { XiaoZhiMascot } from './XiaoZhiMascot';

interface NavItem {
  to: '/' | '/ingest' | '/reader' | '/discovery' | '/copilot' | '/plan';
  label: string;
  mobileTab?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { to: '/', label: '科研对话', mobileTab: true },
  { to: '/ingest', label: '文献解析与去重', mobileTab: true },
  { to: '/reader', label: '双语精读与问答', mobileTab: true },
  { to: '/discovery', label: 'arXiv 与图谱', mobileTab: true },
  { to: '/copilot', label: '写作与制图', mobileTab: true },
  { to: '/plan', label: '培养方案核对' },
];

interface AppShellProps {
  user: AuthUser;
  children: ReactNode;
}

export function AppShell({ user, children }: AppShellProps) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const navigate = useNavigate();
  const logout = useLogoutMutation();
  const [sidebarOpen, setSidebarOpen] = useState(true);

  const mobileTabs = NAV_ITEMS.filter((item) => item.mobileTab);

  async function handleLogout() {
    await logout.mutateAsync();
    await navigate({ to: '/login' });
  }

  return (
    <div className="flex min-h-[100dvh] bg-bg text-ink">
      <a href="#main-content" className="skip-link visually-hidden">
        跳到正文内容
      </a>

      {/* PC 极简左侧边栏（仿 DeepSeek chat-demo 风格：窄栏可收起，无右侧冗余栏） */}
      <aside
        aria-label="侧边导航"
        className={
          sidebarOpen
            ? 'hidden w-[240px] shrink-0 flex-col justify-between border-r border-line bg-bg-soft/70 p-4 lg:flex'
            : 'hidden w-[64px] shrink-0 flex-col items-center justify-between border-r border-line bg-bg-soft/70 py-4 lg:flex'
        }
      >
        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between gap-2">
            <Link to="/" className="flex items-center gap-2.5 text-ink no-underline">
              <XiaoZhiMascot size={30} />
              {sidebarOpen && (
                <span className="brand-wordmark text-lg font-bold tracking-tight">
                  智阅织程
                </span>
              )}
            </Link>
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              title={sidebarOpen ? '收起侧栏' : '展开侧栏'}
              className="rounded-lg p-1.5 text-xs text-ink-3 transition-colors hover:bg-card hover:text-ink"
            >
              {sidebarOpen ? '⟨' : '⟩'}
            </button>
          </div>

          {sidebarOpen && (
            <nav aria-label="主导航">
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {NAV_ITEMS.map((item) => {
                  const isActive = pathname === item.to;
                  return (
                    <li key={item.to}>
                      <Link
                        to={item.to}
                        aria-current={isActive ? 'page' : undefined}
                        className={
                          isActive
                            ? 'flex min-h-10 items-center rounded-xl bg-card px-3 text-sm font-semibold text-ink shadow-xs no-underline'
                            : 'flex min-h-10 items-center rounded-xl px-3 text-sm font-medium text-ink-2 no-underline transition-colors hover:bg-card/60 hover:text-ink'
                        }
                      >
                        <span>{item.label}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>
          )}
        </div>

        {sidebarOpen && (
          <div className="border-t border-line pt-3">
            {user.id === 'demo-scholar' ? (
              <Link
                to="/login"
                className="flex min-h-9 w-full items-center justify-center rounded-xl border border-line bg-card px-3 text-xs font-medium text-ink-2 no-underline transition-colors hover:text-ink"
              >
                登录 / 保存记录
              </Link>
            ) : (
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-medium text-ink-2">{user.username}</span>
                <button
                  type="button"
                  onClick={handleLogout}
                  disabled={logout.isPending}
                  className="rounded-lg border border-line bg-card px-2.5 py-1 text-xs text-ink-2 hover:text-ink"
                >
                  退出
                </button>
              </div>
            )}
          </div>
        )}
      </aside>

      {/* 右侧主画布区 */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* 手机/平板顶栏 (< 1024px) */}
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-line bg-bg/90 px-4 py-2.5 backdrop-blur-sm lg:hidden">
          <Link to="/" className="flex items-center gap-2 text-ink no-underline">
            <XiaoZhiMascot size={28} />
            <span className="brand-wordmark text-lg font-bold">智阅织程</span>
          </Link>
          <span className="text-xs text-ink-3">科研助手</span>
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full max-w-[960px] flex-1 px-4 pb-24 pt-5 sm:px-6 lg:pb-10 lg:pt-8"
        >
          {children}
        </main>
      </div>

      {/* 手机/平板底部 Tab 栏 (< 1024px) */}
      <nav
        aria-label="底部导航"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-card/95 px-1 pb-[env(safe-area-inset-bottom)] backdrop-blur-sm lg:hidden"
      >
        <ul className="m-0 grid list-none grid-cols-5 p-0">
          {mobileTabs.map((item) => {
            const isActive = pathname === item.to;
            return (
              <li key={item.to}>
                <Link
                  to={item.to}
                  aria-current={isActive ? 'page' : undefined}
                  className={
                    isActive
                      ? 'flex min-h-12 flex-col items-center justify-center gap-1 py-2 text-[11px] font-bold text-gold-ink no-underline'
                      : 'flex min-h-12 flex-col items-center justify-center gap-1 py-2 text-[11px] font-medium text-ink-2 no-underline'
                  }
                >
                  <span className="truncate px-1">{item.label.slice(0, 4)}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
