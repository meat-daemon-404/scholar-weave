import { Link } from '@tanstack/react-router';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  BookOpen,
  ChartNoAxesCombined,
  ChevronDown,
  Files,
  Menu,
  MessagesSquare,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Settings2,
} from 'lucide-react';
import { useLibrary, useRuntime, useStudioUi, type StudioTab } from '../lib/workspace-store';
import { Shelf } from '../lib/shelf';
import { ThemeSegmentedControl } from './ThemeSegmentedControl';

const tools = [
  { id: null, icon: MessagesSquare, label: '问答', title: '向文献提问' },
  { id: 'reader', icon: BookOpen, label: '精读', title: '阅读、翻译与核对原文' },
  { id: 'dedup', icon: Files, label: '文献与版本', title: '解析文献与比对版本' },
  { id: 'graph', icon: Network, label: '图谱', title: '追踪引用与检索 arXiv' },
  { id: 'viz', icon: ChartNoAxesCombined, label: '写作与制图', title: '科研制图与写作' },
] as const;

function useFitsShelf(split: boolean) {
  const query = split ? '(min-width: 1640px)' : '(min-width: 1000px)';
  const media = useMemo(() => globalThis.matchMedia?.(query), [query]);
  const subscribe = useMemo(
    () => (notify: () => void) => {
      media?.addEventListener('change', notify);
      return () => media?.removeEventListener('change', notify);
    },
    [media],
  );
  return useSyncExternalStore(
    subscribe,
    () => media?.matches ?? false,
    () => false,
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { studioTab, studioExpanded, setStudioTab, setStudioExpanded, openModelSettings } =
    useStudioUi();
  const { llmConfig, serverLlm, delivery } = useRuntime();
  const { papers, activePaper } = useLibrary();
  const [collapsed, setCollapsed] = useState(false);
  const [overlay, setOverlay] = useState(false);
  const fits = useFitsShelf(studioTab !== null) && !studioExpanded;
  const inline = fits && !collapsed;
  const drawer = overlay && !fits;
  const drawerOpener = useRef<HTMLElement | null>(null);
  const open = () => {
    if (fits) return setCollapsed(false);
    const current = document.activeElement;
    drawerOpener.current = current instanceof HTMLElement ? current : null;
    setOverlay(true);
  };
  const close = () => (fits ? setCollapsed(true) : setOverlay(false));

  // Removing a native dialog before close() loses the browser's automatic focus return.
  useLayoutEffect(() => {
    if (drawer) return;
    if (document.activeElement === document.body)
      drawerOpener.current?.focus({ preventScroll: true });
    drawerOpener.current = null;
  }, [drawer]);

  const byok = llmConfig.mode === 'byok' && Boolean(llmConfig.apiKey.trim());
  const cloud = llmConfig.mode === 'auto' && serverLlm.ready;
  const configured = byok
    ? llmConfig.model
    : cloud
      ? serverLlm.model
      : llmConfig.mode === 'byok'
        ? '待填 API Key'
        : '本地模式';
  const service = cloud || byok ? delivery : null;
  const model =
    service?.state === 'failed'
      ? service.issue?.until
        ? '服务受限'
        : '生成失败'
      : service?.state === 'available'
        ? '可重试'
        : service?.model || configured;
  const stateLabel =
    service?.state === 'complete'
      ? '上次生成已完成 · ' + model
      : (service?.issue?.label ?? (cloud || byok ? '已配置，尚未验证本次生成' : '仅本地检索'));

  useEffect(() => {
    if (!fits || !overlay) return;
    const frame = requestAnimationFrame(() => setOverlay(false));
    return () => cancelAnimationFrame(frame);
  }, [fits, overlay]);

  // The cover is unmounted while a tool is open. Remember its stable action
  // rather than the detached DOM instance when Ctrl+K starts a visit.
  const coverShortcut = useRef('');
  useLayoutEffect(() => {
    if (studioTab === 'audit' || !coverShortcut.current) return;
    const id = coverShortcut.current;
    coverShortcut.current = '';
    const current = document.activeElement;
    if (!studioTab && (current === document.body || current?.matches('[aria-keyshortcuts]'))) {
      document.getElementById(id)?.focus();
    }
  }, [studioTab]);

  function showTool(tab: StudioTab | null) {
    const next = tab === studioTab ? null : tab;
    if (!next) setStudioExpanded(false);
    else if (next === 'reader' && activePaper.hasBinary) setStudioExpanded(true);
    setStudioTab(next);
  }

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || drawer || document.querySelector('dialog[open]'))
        return;
      if (!e.altKey && !e.shiftKey && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (e.repeat) return;
        if (!studioTab && e.target instanceof HTMLElement && e.target.closest('.case-actions'))
          coverShortcut.current = e.target.id;
        if (studioTab === 'audit') setStudioExpanded(false);
        setStudioTab(studioTab === 'audit' ? null : 'audit');
      } else if (e.key === 'Escape' && studioTab !== null) {
        if (
          e.target instanceof HTMLElement &&
          (e.target.isContentEditable ||
            e.target.closest('input, textarea, select, [role="combobox"]'))
        )
          return;
        setStudioTab(null);
        setStudioExpanded(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawer, studioTab, setStudioTab, setStudioExpanded]);

  return (
    <Shelf.Provider value={{ inline, drawer, open, close }}>
      <div className="sw-shell" data-expanded={studioExpanded}>
        <a
          href={studioTab ? '#studio-title' : '#conversation'}
          className="skip-link visually-hidden"
        >
          跳到正文内容
        </a>
        <header className="workspace-bar">
          <div className="brand-block">
            <Link
              to="/"
              className="brand-wordmark"
              aria-label="智阅织程 ScholarWeave 首页"
              onClick={() => showTool(null)}
            >
              <img alt="" width="35" height="35" src="/icon.svg" />
              <span>
                智阅织程<em>ScholarWeave</em>
              </span>
            </Link>
            <button
              className="icon-action shelf-toggle"
              type="button"
              aria-label={inline || drawer ? '收起文献源' : `打开文献源（${papers.length} 篇）`}
              aria-haspopup={fits ? undefined : 'dialog'}
              aria-expanded={inline || drawer}
              title={inline || drawer ? '收起文献源' : '打开文献源'}
              onClick={inline || drawer ? close : open}
            >
              {fits ? inline ? <PanelLeftClose /> : <PanelLeftOpen /> : <Menu />}
            </button>
          </div>
          <nav aria-label="工作区面板" className="workspace-nav">
            {tools.map(({ id, label, title, icon: Icon }) => (
              <button
                type="button"
                key={label}
                aria-label={label}
                title={title}
                aria-pressed={studioTab === id}
                onClick={() => showTool(id)}
              >
                <Icon size={17} aria-hidden="true" />
                {id === 'dedup' ? (
                  <>
                    文献<span className="tool-tail">与版本</span>
                  </>
                ) : id === 'viz' ? (
                  <>
                    写作<span className="tool-tail">与制图</span>
                  </>
                ) : (
                  label
                )}
              </button>
            ))}
          </nav>
          <div className="bar-utilities">
            <button
              type="button"
              className="model-select"
              onClick={openModelSettings}
              aria-label={`模型设置与连接测试：${model}`}
              title={configured + ' · ' + stateLabel + ' · 模型设置与连接测试'}
            >
              <i
                aria-hidden="true"
                data-online={service?.state === 'complete'}
                data-failed={service?.state === 'failed'}
              />
              <span className="model-name" data-long={model.length > 11}>
                {model}
              </span>
              {model.length > 11 && (
                <span className="model-short" aria-hidden>
                  {byok ? '自定义模型' : '云端模型'}
                </span>
              )}
              <ChevronDown size={14} />
            </button>
            <ThemeSegmentedControl />
            <button
              type="button"
              className="icon-action"
              aria-keyshortcuts="Control+k Meta+k"
              title="审计与配置 (Ctrl / ⌘ + K)"
              aria-label="审计与配置"
              aria-pressed={studioTab === 'audit'}
              onClick={() => showTool('audit')}
            >
              <Settings2 />
            </button>
          </div>
        </header>
        <main id="main-content" tabIndex={-1}>
          {children}
        </main>
      </div>
    </Shelf.Provider>
  );
}
