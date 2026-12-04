import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import { useEffect, useState, type ReactNode } from 'react';
import type { AuthUser } from '@zhicheng/shared';
import { useLogoutMutation } from '../lib/auth';
import { useWorkspace } from '../lib/workspace-store';
import { useThemeMode } from './theme';
import { WorkspaceStudioDrawer } from './WorkspaceStudioDrawer';

interface NavItem {
  to: '/' | '/ingest' | '/reader' | '/discovery' | '/copilot' | '/plan';
  label: string;
  tag?: string;
  mobileTab?: boolean;
  icon: ReactNode;
}

const ICON_PROPS = {
  className: 'h-4 w-4 shrink-0',
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.7,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
};

const NAV_ITEMS: NavItem[] = [
  {
    to: '/',
    label: '科研对话',
    mobileTab: true,
    icon: (
      <svg {...ICON_PROPS}>
        <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" />
      </svg>
    ),
  },
  {
    to: '/copilot',
    label: '科研制图',
    tag: 'SVG',
    mobileTab: true,
    icon: (
      <svg {...ICON_PROPS}>
        <path d="M3 3v18h18" />
        <rect x="7" y="11" width="3" height="7" rx="0.5" />
        <rect x="12.5" y="7" width="3" height="11" rx="0.5" />
        <rect x="18" y="4" width="3" height="14" rx="0.5" />
      </svg>
    ),
  },
  {
    to: '/ingest',
    label: '文献解析',
    mobileTab: true,
    icon: (
      <svg {...ICON_PROPS}>
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <polyline points="14 2 14 8 20 8" />
        <line x1="8" y1="13" x2="16" y2="13" />
        <line x1="8" y1="17" x2="13" y2="17" />
      </svg>
    ),
  },
  {
    to: '/reader',
    label: '双语精读',
    mobileTab: true,
    icon: (
      <svg {...ICON_PROPS}>
        <path d="M2 4h7a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H2z" />
        <path d="M22 4h-7a3 3 0 0 0-3 3v13a2 2 0 0 1 2-2h8z" />
      </svg>
    ),
  },
  {
    to: '/discovery',
    label: '引用图谱',
    mobileTab: true,
    icon: (
      <svg {...ICON_PROPS}>
        <circle cx="6" cy="12" r="2.5" />
        <circle cx="18" cy="6" r="2.5" />
        <circle cx="18" cy="18" r="2.5" />
        <line x1="8.3" y1="10.9" x2="15.7" y2="7.1" />
        <line x1="8.3" y1="13.1" x2="15.7" y2="16.9" />
      </svg>
    ),
  },
  {
    to: '/plan',
    label: '学术画像',
    icon: (
      <svg {...ICON_PROPS}>
        <path d="M22 10v6M2 10l10-5 10 5-10 5z" />
        <path d="M6 12v5c3 3 9 3 12 0v-5" />
      </svg>
    ),
  },
];

interface AppShellProps {
  user: AuthUser;
  children: ReactNode;
}

export function AppShell({ user, children }: AppShellProps) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const navigate = useNavigate();
  const logout = useLogoutMutation();
  const { papers, antibodies, auditLogs, llmConfig, serverLlm } = useWorkspace();
  const { theme, toggleTheme } = useThemeMode();
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [studioOpen, setStudioOpen] = useState(false);

  const mobileTabs = NAV_ITEMS.filter((item) => item.mobileTab);
  const hasByokLlm = Boolean(llmConfig.apiKey.trim()) && llmConfig.mode !== 'deterministic';
  const hasCloudLlm = !hasByokLlm && serverLlm.ready && llmConfig.mode !== 'deterministic';
  const hasLiveLlm = hasByokLlm || hasCloudLlm;

  // Global Cmd+K / Ctrl+K shortcut for Studio & Prompt Audit Drawer
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setStudioOpen((v) => !v);
      } else if (e.key === 'Escape') {
        setStudioOpen(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  async function handleLogout() {
    await logout.mutateAsync();
    await navigate({ to: '/login' });
  }

  return (
    <div className="flex min-h-[100dvh] bg-bg text-ink">
      <a href="#main-content" className="skip-link visually-hidden">
        跳到正文内容
      </a>

      {/* 左侧 Linear × Raycast × Claude 双主题侧栏 */}
      <aside
        aria-label="侧边导航"
        className={
          sidebarOpen
            ? 'hidden w-[244px] shrink-0 flex-col justify-between bg-bg px-3 py-3.5 lg:flex'
            : 'hidden w-[60px] shrink-0 flex-col items-center justify-between bg-bg py-3.5 lg:flex'
        }
      >
        <div className="flex flex-col gap-3">
          {/* 顶部品牌标识与折叠按钮 */}
          <div className="flex items-center justify-between px-1.5">
            {sidebarOpen && (
              <Link to="/" className="flex items-center gap-2.5 text-ink no-underline">
                <span className="flex h-6 w-6 items-center justify-center rounded-md border border-line-field bg-card font-mono text-[10px] font-bold text-teal shadow-card">
                  SW
                </span>
                <span className="brand-wordmark text-[14px] text-ink">智阅织程</span>
                <span className="rounded border border-line bg-card px-1.5 py-0.5 font-mono text-[9.5px] tracking-wide text-ink-3">
                  AI4S
                </span>
              </Link>
            )}
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              title={sidebarOpen ? '收起侧栏' : '展开侧栏'}
              className="rounded-md p-1.5 text-xs text-ink-3 transition-colors hover:bg-bg-soft hover:text-ink"
            >
              {sidebarOpen ? '⟨' : '⟩'}
            </button>
          </div>

          {sidebarOpen ? (
            <>
              {/* 顶部主动作按钮（Raycast 风格） */}
              <div className="flex flex-col gap-1">
                {NAV_ITEMS.slice(0, 2).map((item) => {
                  const isActive = pathname === item.to;
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      className={
                        isActive
                          ? 'flex min-h-9 items-center justify-between rounded-lg border border-line-strong bg-bg-soft px-3 text-[12.5px] font-semibold text-ink no-underline shadow-card'
                          : 'flex min-h-9 items-center justify-between rounded-lg border border-transparent bg-surface-1 px-3 text-[12.5px] font-medium text-ink-2 no-underline transition-colors hover:border-line hover:bg-card hover:text-ink'
                      }
                    >
                      <span className="flex items-center gap-2.5">
                        <span className={isActive ? 'text-teal' : 'text-ink-3'}>{item.icon}</span>
                        <span>{item.label}</span>
                      </span>
                      {item.tag && (
                        <span className="rounded border border-line bg-bg px-1.5 py-0.5 font-mono text-[9.5px] text-ink-3">
                          {item.tag}
                        </span>
                      )}
                    </Link>
                  );
                })}
              </div>

              {/* 科研工作流模块列表 */}
              <nav aria-label="主导航" className="mt-1">
                <div className="mb-1.5 px-2.5 text-[10.5px] font-medium tracking-[0.06em] text-ink-3 uppercase">
                  科研工作台
                </div>
                <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
                  {NAV_ITEMS.slice(2).map((item) => {
                    const isActive = pathname === item.to;
                    return (
                      <li key={item.to}>
                        <Link
                          to={item.to}
                          aria-current={isActive ? 'page' : undefined}
                          className={
                            isActive
                              ? 'flex min-h-8 items-center gap-2.5 rounded-lg border border-line bg-bg-soft px-2.5 text-[12.5px] font-semibold text-ink no-underline shadow-card'
                              : 'flex min-h-8 items-center gap-2.5 rounded-lg px-2.5 text-[12.5px] font-medium text-ink-2 no-underline transition-colors hover:bg-card hover:text-ink'
                          }
                        >
                          <span className={isActive ? 'text-teal' : 'text-ink-3'}>{item.icon}</span>
                          <span>{item.label}</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </nav>

              {/* 工作区状态卡片 + ⌘K 命令面板入口 */}
              <div className="mt-2 border-t border-line pt-3">
                <div className="mb-1.5 px-2 text-[10.5px] font-medium tracking-[0.06em] text-ink-3 uppercase">
                  运行时状态
                </div>
                <div className="rounded-xl border border-line bg-surface-1 p-2.5 shadow-card">
                  <div className="flex items-center justify-between text-xs font-medium text-ink tabular-nums">
                    <span>{papers.length} 篇文献</span>
                    <span className="text-gold-ink">{antibodies.length} 条免疫</span>
                  </div>
                  <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-ink-3">
                    <span
                      className={`inline-block h-1.5 w-1.5 rounded-full ${hasLiveLlm ? 'bg-teal' : 'bg-teal/80'}`}
                    />
                    <span className="truncate">
                      {hasByokLlm
                        ? `LLM · ${llmConfig.model}`
                        : hasCloudLlm
                          ? `${serverLlm.model} 云端就绪（免填 Key）`
                          : '离线零幻觉内核就绪'}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setStudioOpen(true)}
                  className="mt-2 flex min-h-9 w-full items-center justify-between rounded-lg border border-line bg-card px-2.5 text-[11.5px] font-medium text-ink-2 transition-all duration-150 hover:border-line-strong hover:bg-bg-soft hover:text-ink active:scale-[0.985]"
                >
                  <span className="flex items-center gap-2">
                    <span>模型与审计台</span>
                    {auditLogs.length > 0 && (
                      <span className="rounded-full bg-teal-wash px-1.5 py-0.2 font-mono text-[10px] text-teal tabular-nums">
                        {auditLogs.length}
                      </span>
                    )}
                  </span>
                  <kbd className="sw-kbd">⌘K</kbd>
                </button>
              </div>
            </>
          ) : (
            <div className="flex flex-col items-center gap-1.5">
              {NAV_ITEMS.map((item) => {
                const isActive = pathname === item.to;
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    title={item.label}
                    className={
                      isActive
                        ? 'flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-bg-soft text-teal'
                        : 'flex h-9 w-9 items-center justify-center rounded-lg text-ink-3 hover:bg-card hover:text-ink'
                    }
                  >
                    {item.icon}
                  </Link>
                );
              })}
            </div>
          )}
        </div>

        {sidebarOpen ? (
          <div className="flex flex-col gap-2 border-t border-line pt-3">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'obsidian' ? '切换为晨光宣纸主题' : '切换为暗夜黑曜石主题'}
              className="flex min-h-9 w-full items-center justify-between rounded-lg border border-line bg-card px-2.5 text-[11.5px] font-medium text-ink-2 transition-all duration-150 hover:border-line-strong hover:bg-bg-soft hover:text-ink active:scale-[0.985]"
            >
              <span className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className={`inline-block h-2 w-2 rounded-full ${
                    theme === 'obsidian' ? 'bg-teal' : 'bg-gold'
                  }`}
                />
                <span>{theme === 'obsidian' ? '暗夜黑曜石' : '晨光宣纸'}</span>
              </span>
              <span className="font-mono text-[10px] text-ink-3">
                {theme === 'obsidian' ? 'DARK' : 'PAPER'}
              </span>
            </button>

            {user.id === 'demo-scholar' ? (
              <Link
                to="/login"
                className="flex min-h-9 w-full items-center justify-between rounded-lg px-2.5 text-xs text-ink-2 no-underline transition-colors hover:bg-card hover:text-ink"
              >
                <span>访客模式</span>
                <span className="text-ink-3">登录 ›</span>
              </Link>
            ) : (
              <div className="flex items-center justify-between gap-2 px-1.5">
                <span className="truncate text-xs font-medium text-ink">{user.username}</span>
                <button
                  type="button"
                  onClick={handleLogout}
                  disabled={logout.isPending}
                  className="rounded-md border border-line bg-card px-2 py-1 text-[11px] text-ink-2 hover:border-line-strong hover:text-ink"
                >
                  退出
                </button>
              </div>
            )}
          </div>
        ) : (
          <button
            type="button"
            onClick={toggleTheme}
            title={theme === 'obsidian' ? '当前：暗夜黑曜石（点击切换晨光宣纸）' : '当前：晨光宣纸（点击切换暗夜黑曜石）'}
            aria-label={theme === 'obsidian' ? '切换为晨光宣纸主题' : '切换为暗夜黑曜石主题'}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-card text-xs text-ink-2 transition-colors hover:border-line-strong hover:text-ink"
          >
            {theme === 'obsidian' ? '☾' : '☀'}
          </button>
        )}
      </aside>

      {/* 右侧内嵌双主题画布（Surface-1 + Resend Top Ambient Glow + Specular Hairline） */}
      <div className="flex min-w-0 flex-1 flex-col p-0 lg:p-2">
        {/* 手机顶栏 */}
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-line bg-bg/95 px-4 py-2.5 backdrop-blur-md lg:hidden">
          <Link to="/" className="flex items-center gap-2 text-ink no-underline">
            <span className="flex h-6 w-6 items-center justify-center rounded-md border border-line-field bg-card font-mono text-[10px] font-bold text-teal">
              SW
            </span>
            <span className="brand-wordmark text-sm">智阅织程</span>
          </Link>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'obsidian' ? '切换为晨光宣纸主题' : '切换为暗夜黑曜石主题'}
              className="rounded-full border border-line-field bg-card px-2.5 py-1 text-[11px] font-medium text-ink-2 transition-colors hover:text-ink"
            >
              {theme === 'obsidian' ? '暗夜黑曜石' : '晨光宣纸'}
            </button>
            <button
              type="button"
              onClick={() => setStudioOpen(true)}
              className="rounded-full border border-line-field bg-card px-2.5 py-1 text-[11px] text-ink-2"
            >
              模型 · 审计
            </button>
          </div>
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          className="sw-ambient-canvas flex flex-1 flex-col rounded-none bg-surface-1 px-4 pb-24 pt-5 sm:px-8 lg:rounded-[18px] lg:border lg:border-line lg:pb-6 lg:pt-6 lg:shadow-card"
        >
          <div className="mx-auto flex w-full max-w-[1140px] flex-1 flex-col">{children}</div>
        </main>
      </div>

      {/* 手机底部 5-Tab 导航 */}
      <nav
        aria-label="底部导航"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-bg/95 px-1 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden"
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
                      ? 'flex min-h-12 flex-col items-center justify-center gap-0.5 py-1.5 text-[10.5px] font-semibold text-teal no-underline'
                      : 'flex min-h-12 flex-col items-center justify-center gap-0.5 py-1.5 text-[10.5px] font-medium text-ink-3 no-underline'
                  }
                >
                  {item.icon}
                  <span className="truncate px-0.5">{item.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <WorkspaceStudioDrawer open={studioOpen} onClose={() => setStudioOpen(false)} />
    </div>
  );
}
