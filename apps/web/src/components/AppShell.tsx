import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import type { AuthUser } from '@zhicheng/shared';
import { useLogoutMutation } from '../lib/auth';
import { useWorkspace } from '../lib/workspace-store';
import { WorkspaceStudioDrawer } from './WorkspaceStudioDrawer';

interface NavItem {
  to: '/' | '/ingest' | '/reader' | '/discovery' | '/copilot' | '/plan';
  label: string;
  tag?: string;
  mobileTab?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { to: '/', label: '新任务', mobileTab: true },
  { to: '/copilot', label: '图像生成', tag: '矢量图', mobileTab: true },
  { to: '/ingest', label: '文献解析', mobileTab: true },
  { to: '/reader', label: '双语精读', mobileTab: true },
  { to: '/discovery', label: '引用图谱', mobileTab: true },
  { to: '/plan', label: '培养方案' },
];

interface AppShellProps {
  user: AuthUser;
  children: ReactNode;
}

export function AppShell({ user, children }: AppShellProps) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const navigate = useNavigate();
  const logout = useLogoutMutation();
  const { papers, antibodies, auditLogs, llmConfig } = useWorkspace();
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [studioOpen, setStudioOpen] = useState(false);

  const mobileTabs = NAV_ITEMS.filter((item) => item.mobileTab);

  async function handleLogout() {
    await logout.mutateAsync();
    await navigate({ to: '/login' });
  }

  return (
    <div className="flex min-h-[100dvh] bg-[#111111] text-ink">
      <a href="#main-content" className="skip-link visually-hidden">
        跳到正文内容
      </a>

      {/* 左侧 ClawsGO 风格极简深色侧栏 */}
      <aside
        aria-label="侧边导航"
        className={
          sidebarOpen
            ? 'hidden w-[236px] shrink-0 flex-col justify-between bg-[#111111] px-3 py-3.5 lg:flex'
            : 'hidden w-[58px] shrink-0 flex-col items-center justify-between bg-[#111111] py-3.5 lg:flex'
        }
      >
        <div className="flex flex-col gap-3">
          {/* 顶部账号/品牌切换栏 */}
          <div className="flex items-center justify-between px-1.5">
            {sidebarOpen && (
              <Link to="/" className="flex items-center gap-2 text-ink no-underline">
                <span className="flex h-6 w-6 items-center justify-center rounded-full border border-white/20 text-[11px] font-bold text-[#7dd3a8]">
                  SW
                </span>
                <span className="text-sm font-semibold text-ink">智阅织程</span>
                <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-ink-2">
                  Agent
                </span>
              </Link>
            )}
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              title={sidebarOpen ? '收起侧栏' : '展开侧栏'}
              className="rounded-lg p-1.5 text-xs text-ink-3 transition-colors hover:bg-white/10 hover:text-ink"
            >
              {sidebarOpen ? '⟨' : '⟩'}
            </button>
          </div>

          {sidebarOpen && (
            <>
              {/* 顶部两个圆角主动作胶囊 */}
              <div className="flex flex-col gap-1.5">
                {NAV_ITEMS.slice(0, 2).map((item) => {
                  const isActive = pathname === item.to;
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      className={
                        isActive
                          ? 'flex min-h-9 items-center justify-between rounded-full bg-white/12 px-3.5 text-xs font-semibold text-ink no-underline'
                          : 'flex min-h-9 items-center justify-between rounded-full bg-white/[0.06] px-3.5 text-xs font-medium text-ink-2 no-underline transition-colors hover:bg-white/10 hover:text-ink'
                      }
                    >
                      <span>{item.label}</span>
                      {item.tag && (
                        <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-ink-2">
                          {item.tag}
                        </span>
                      )}
                    </Link>
                  );
                })}
              </div>

              {/* 工具列表 */}
              <nav aria-label="主导航" className="mt-1">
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
                              ? 'flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-xs font-semibold text-ink no-underline'
                              : 'flex min-h-9 items-center rounded-lg px-3 text-xs font-medium text-ink-2 no-underline transition-colors hover:bg-white/[0.06] hover:text-ink'
                          }
                        >
                          <span>{item.label}</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </nav>

              {/* 项目区块 */}
              <div className="mt-3 border-t border-white/[0.07] pt-3 px-2">
                <div className="text-[11px] font-medium text-ink-3">科研工作区</div>
                <div className="mt-2 rounded-lg border border-white/[0.06] bg-white/[0.03] px-2.5 py-2">
                  <div className="text-xs font-medium text-ink">
                    {papers.length} 篇文献 · {antibodies.length} 条规则
                  </div>
                  <div className="mt-0.5 text-[11px] text-ink-3">
                    {llmConfig.apiKey.trim() && llmConfig.mode !== 'deterministic'
                      ? `LLM · ${llmConfig.model}`
                      : '离线零幻觉引擎 · 就绪'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setStudioOpen(true)}
                  className="mt-2 flex min-h-8 w-full items-center justify-between rounded-lg border border-white/[0.08] bg-white/[0.04] px-2.5 text-[11px] font-medium text-ink-2 transition-colors hover:bg-white/10 hover:text-ink"
                >
                  <span>模型与 Prompt 审计台</span>
                  <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px]">{auditLogs.length}</span>
                </button>
              </div>
            </>
          )}
        </div>

        {sidebarOpen && (
          <div className="border-t border-white/[0.07] pt-3 px-1.5">
            {user.id === 'demo-scholar' ? (
              <Link
                to="/login"
                className="flex min-h-9 w-full items-center justify-between rounded-lg px-2 text-xs text-ink-2 no-underline transition-colors hover:bg-white/[0.06] hover:text-ink"
              >
                <span>访客模式</span>
                <span className="text-ink-3">登录 ›</span>
              </Link>
            ) : (
              <div className="flex items-center justify-between gap-2 px-1">
                <span className="truncate text-xs font-medium text-ink">{user.username}</span>
                <button
                  type="button"
                  onClick={handleLogout}
                  disabled={logout.isPending}
                  className="rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-ink-2 hover:text-ink"
                >
                  退出
                </button>
              </div>
            )}
          </div>
        )}
      </aside>

      {/* 右侧内嵌圆角科研画布 */}
      <div className="flex min-w-0 flex-1 flex-col p-0 lg:p-2.5">
        {/* 手机顶栏 */}
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-white/10 bg-[#111111]/95 px-4 py-2.5 backdrop-blur-sm lg:hidden">
          <Link to="/" className="flex items-center gap-2 text-ink no-underline">
            <span className="flex h-6 w-6 items-center justify-center rounded-full border border-white/20 text-[11px] font-bold text-[#7dd3a8]">
              SW
            </span>
            <span className="text-sm font-bold">智阅织程</span>
          </Link>
          <button
            type="button"
            onClick={() => setStudioOpen(true)}
            className="rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-1 text-[11px] text-ink-2"
          >
            模型 · 审计
          </button>
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          className="flex flex-1 flex-col rounded-none bg-[#181818] px-4 pb-24 pt-5 sm:px-8 lg:rounded-2xl lg:border lg:border-white/[0.07] lg:pb-6 lg:pt-6"
        >
          <div className="mx-auto flex w-full max-w-[920px] flex-1 flex-col">{children}</div>
        </main>
      </div>

      {/* 手机底部 Tab */}
      <nav
        aria-label="底部导航"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-white/10 bg-[#141414]/95 px-1 pb-[env(safe-area-inset-bottom)] backdrop-blur-sm lg:hidden"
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
                      ? 'flex min-h-12 flex-col items-center justify-center py-2 text-[11px] font-semibold text-[#7dd3a8] no-underline'
                      : 'flex min-h-12 flex-col items-center justify-center py-2 text-[11px] font-medium text-ink-2 no-underline'
                  }
                >
                  <span className="truncate px-1">{item.label}</span>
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
