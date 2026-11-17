import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { AuthUser } from '@zhicheng/shared';
import { useLogoutMutation } from '../lib/auth';
import { XiaoZhiMascot } from './XiaoZhiMascot';

interface NavItem {
  to: '/' | '/ingest' | '/reader' | '/discovery' | '/copilot' | '/plan';
  label: string;
  mobileTab?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { to: '/', label: '总览', mobileTab: true },
  { to: '/ingest', label: '文献解析', mobileTab: true },
  { to: '/reader', label: '精读问答', mobileTab: true },
  { to: '/discovery', label: '发现图谱', mobileTab: true },
  { to: '/copilot', label: '写作制图', mobileTab: true },
  { to: '/plan', label: '学业核对' },
];

interface AppShellProps {
  user: AuthUser;
  children: ReactNode;
}

export function AppShell({ user, children }: AppShellProps) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const navigate = useNavigate();
  const logout = useLogoutMutation();

  const mobileTabs = NAV_ITEMS.filter((item) => item.mobileTab);

  async function handleLogout() {
    await logout.mutateAsync();
    await navigate({ to: '/login' });
  }

  return (
    <div className="min-h-[100dvh] bg-bg text-ink">
      <a href="#main-content" className="skip-link visually-hidden">
        跳到正文内容
      </a>

      {/* 手机/平板顶栏 (< 1024px) */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-line bg-bg-soft/95 px-4 py-3 backdrop-blur-sm lg:hidden">
        <Link to="/" className="flex items-center gap-2.5 text-ink no-underline">
          <XiaoZhiMascot size={32} />
          <span className="brand-wordmark text-xl font-bold">智阅织程</span>
        </Link>
        <div className="flex items-center gap-2">
          <span className="max-w-28 truncate text-sm font-medium text-ink-2">
            {user.username}
          </span>
          <button
            type="button"
            onClick={handleLogout}
            disabled={logout.isPending}
            className="min-h-11 rounded-[var(--r-pill)] border border-line bg-card px-3.5 text-sm font-medium text-ink-2 transition-colors hover:bg-gold-wash"
          >
            退出
          </button>
        </div>
      </header>

      {/* 三栏（PC >= 1024px）与单列（Mobile < 1024px）共用框架 */}
      <div className="mx-auto grid max-w-[1440px] grid-cols-1 gap-6 px-4 pb-24 pt-5 sm:px-6 lg:grid-cols-[224px_minmax(0,1fr)_280px] lg:gap-6 lg:px-8 lg:pb-10 lg:pt-7">
        {/* PC 左侧导航 */}
        <aside className="hidden lg:block" aria-label="侧边导航">
          <div className="sticky top-7 flex flex-col gap-5 rounded-[var(--r-lg)] border border-line bg-card p-6 shadow-card">
            <Link to="/" className="flex items-center gap-3 text-ink no-underline">
              <XiaoZhiMascot size={40} />
              <div>
                <div className="brand-wordmark text-2xl font-bold leading-tight">智阅织程</div>
                <div className="text-xs text-ink-3">科研阅读与写作助手</div>
              </div>
            </Link>

            <nav aria-label="主导航">
              <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                {NAV_ITEMS.map((item) => {
                  const isActive = pathname === item.to;
                  return (
                    <li key={item.to}>
                      <Link
                        to={item.to}
                        aria-current={isActive ? 'page' : undefined}
                        className={
                          isActive
                            ? 'flex min-h-11 items-center gap-2.5 rounded-[var(--r-sm)] bg-gold-wash px-3.5 text-sm font-semibold text-gold-ink no-underline'
                            : 'flex min-h-11 items-center gap-2.5 rounded-[var(--r-sm)] px-3.5 text-sm font-medium text-ink-2 no-underline transition-colors hover:bg-bg-soft hover:text-ink'
                        }
                      >
                        <span
                          aria-hidden="true"
                          className={
                            isActive
                              ? 'inline-block h-2 w-2 rounded-full bg-gold'
                              : 'inline-block h-1.5 w-1.5 rounded-full bg-gold-soft'
                          }
                        />
                        <span>{item.label}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>

            <div className="border-t border-line pt-4">
              <div className="mb-3 truncate text-sm font-medium text-ink">
                {user.username}
              </div>
              {user.id === 'demo-scholar' ? (
                <Link
                  to="/login"
                  className="flex min-h-11 w-full items-center justify-center rounded-[var(--r-sm)] border border-line bg-bg-soft px-3 text-sm font-medium text-ink-2 no-underline transition-colors hover:bg-gold-wash hover:text-gold-ink"
                >
                  登录 / 保存进度
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={handleLogout}
                  disabled={logout.isPending}
                  className="min-h-11 w-full rounded-[var(--r-sm)] border border-line bg-bg-soft px-3 text-sm font-medium text-ink-2 transition-colors hover:bg-gold-wash hover:text-gold-ink"
                >
                  {logout.isPending ? '退出中…' : '退出登录'}
                </button>
              )}
            </div>
          </div>
        </aside>

        {/* 主内容区 */}
        <main id="main-content" tabIndex={-1} className="min-w-0">
          {children}
        </main>

        {/* PC 右侧小织速览栏 */}
        <aside className="hidden lg:block" aria-label="小织速览栏">
          <div className="sticky top-7 flex flex-col gap-4 rounded-[var(--r-lg)] border border-line bg-card p-6 shadow-card">
            <div className="flex items-center gap-3">
              <XiaoZhiMascot size={52} />
              <div>
                <h2 className="m-0 text-base font-bold text-ink">小织速览</h2>
                <p className="m-0 text-xs text-ink-3">记得住你的目标与学程</p>
              </div>
            </div>
            <p className="m-0 rounded-[var(--r-md)] bg-bg-soft p-4 text-sm leading-relaxed text-ink-2">
              把论文拖进来，就能分栏整理、去重对比、按页追问，也能把实验数据直接画成期刊配图。
            </p>
            <Link
              to="/reader"
              className="flex min-h-12 items-center justify-center rounded-[var(--r-pill)] bg-gold-fill-deep px-4 text-sm font-semibold text-white no-underline transition-opacity hover:opacity-95"
            >
              开始精读论文
            </Link>
          </div>
        </aside>
      </div>

      {/* 手机/平板底部 5 项 Tab 栏 (< 1024px) */}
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
                      ? 'flex min-h-12 flex-col items-center justify-center gap-1 py-2 text-xs font-bold text-gold-ink no-underline'
                      : 'flex min-h-12 flex-col items-center justify-center gap-1 py-2 text-xs font-medium text-ink-2 no-underline'
                  }
                >
                  <span
                    aria-hidden="true"
                    className={
                      isActive
                        ? 'h-1.5 w-5 rounded-full bg-gold'
                        : 'h-1.5 w-1.5 rounded-full bg-gold-soft'
                    }
                  />
                  <span>{item.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
