import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import { useEffect, type ReactNode } from 'react';
import { useRuntime, useStudioUi, type StudioTab } from '../lib/workspace-store';
import { ThemeSegmentedControl } from './ThemeSegmentedControl';

const STUDIO_NAV: Array<{ id: StudioTab; label: string }> = [
  { id: 'reader', label: '精读' },
  { id: 'dedup', label: '去重' },
  { id: 'graph', label: '图谱' },
  { id: 'viz', label: '制图' },
  { id: 'audit', label: '审计与配置' },
];

interface AppShellProps {
  children: ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const navigate = useNavigate();
  const { studioTab, setStudioTab, setStudioExpanded, openModelSettings } = useStudioUi();
  const { llmConfig, serverLlm, auditLogs } = useRuntime();

  const hasByok = llmConfig.mode === 'byok' && Boolean(llmConfig.apiKey.trim());
  const hasCloud = llmConfig.mode === 'auto' && serverLlm.ready;
  const modelPillLabel = hasByok
    ? llmConfig.model
    : hasCloud
      ? serverLlm.model
      : llmConfig.mode === 'byok'
        ? '待填 API Key'
        : '离线内核';

  // Global Cmd+K / Ctrl+K shortcut toggles Audit & Settings Studio tab; Escape closes Studio
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setStudioTab(studioTab === 'audit' ? null : 'audit');
      } else if (e.key === 'Escape' && studioTab !== null) {
        setStudioTab(null);
        setStudioExpanded(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [studioTab, setStudioTab, setStudioExpanded]);

  function handleStudioClick(tab: StudioTab) {
    if (pathname !== '/') {
      void navigate({ to: '/' });
    }
    if (studioTab === tab) {
      setStudioTab(null);
      setStudioExpanded(false);
    } else {
      setStudioTab(tab);
    }
  }

  return (
    <div className="flex min-h-[100dvh] flex-col bg-bg text-ink">
      <a href="#main-content" className="skip-link visually-hidden">
        跳到正文内容
      </a>

      {/* Gemini 52px 极简扁平顶栏（零冗余边框） */}
      <header className="sticky top-0 z-30 flex h-[52px] shrink-0 items-center justify-between gap-2 bg-bg px-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <Link
            to="/"
            onClick={() => {
              setStudioTab(null);
              setStudioExpanded(false);
            }}
            className="flex items-center gap-2 text-ink no-underline"
          >
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent-soft font-mono text-[11px] font-bold text-accent">
              SW
            </span>
            <span className="brand-wordmark truncate text-[15px] text-ink">智阅织程</span>
          </Link>
          <button
            type="button"
            onClick={() => {
              if (pathname !== '/') void navigate({ to: '/' });
              openModelSettings();
            }}
            title="点击打开模型配置与连通性测试"
            className="hidden items-center gap-1.5 rounded-full bg-surface-1 px-2.5 py-1 text-[11px] font-medium text-ink-2 transition-colors hover:bg-surface-hover hover:text-ink sm:inline-flex"
          >
            <span
              aria-hidden="true"
              className={`inline-block h-1.5 w-1.5 rounded-full ${
                hasByok || hasCloud ? 'bg-ok-ink' : 'bg-ink-3'
              }`}
            />
            <span className="max-w-[160px] truncate">{modelPillLabel}</span>
          </button>
        </div>

        {/* 中央 Studio 快捷胶囊 */}
        <nav
          aria-label="工作区面板"
          className="hidden items-center gap-1 rounded-full bg-surface-1 p-1 md:flex"
        >
          {STUDIO_NAV.map((item) => {
            const active = studioTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                onClick={() => handleStudioClick(item.id)}
                className={
                  active
                    ? 'inline-flex items-center gap-1.5 rounded-full bg-card px-3 py-1 text-xs font-semibold text-ink shadow-card transition-all duration-150'
                    : 'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium text-ink-2 transition-colors duration-150 hover:text-ink'
                }
              >
                <span>{item.label}</span>
                {item.id === 'audit' && auditLogs.length > 0 && (
                  <span className="rounded-full bg-accent-soft px-1.5 font-mono text-[10px] text-accent tabular-nums">
                    {auditLogs.length}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="flex shrink-0 items-center gap-2">
          <ThemeSegmentedControl />
        </div>
      </header>

      {/* 手机端 Studio 快捷条 */}
      <nav
        aria-label="移动端工作区切换"
        className="flex items-center gap-1 overflow-x-auto bg-bg px-3 pb-2 md:hidden"
      >
        {STUDIO_NAV.map((item) => {
          const active = studioTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={active}
              onClick={() => handleStudioClick(item.id)}
              className={
                active
                  ? 'shrink-0 rounded-full bg-accent-soft px-3 py-1 text-xs font-semibold text-accent'
                  : 'shrink-0 rounded-full bg-surface-1 px-3 py-1 text-xs font-medium text-ink-2'
              }
            >
              {item.label}
            </button>
          );
        })}
      </nav>

      <main id="main-content" tabIndex={-1} className="flex min-h-0 flex-1 flex-col bg-bg">
        {children}
      </main>
    </div>
  );
}
