import { Link } from '@tanstack/react-router';
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { ChevronDown, Menu, PanelLeftClose, PanelLeftOpen, Settings2 } from 'lucide-react';
import { useLibrary, useRuntime, useStudioUi, type StudioTab } from '../lib/workspace-store';
import { ThemeSegmentedControl } from './ThemeSegmentedControl';

const tools = [
  { id: null, label: '问答', title: '向文献提问' },
  { id: 'reader', label: '精读', title: '阅读、翻译与核对原文' },
  { id: 'dedup', label: '去重', title: '解析文献与比对版本' },
  { id: 'graph', label: '图谱', title: '追踪引用与检索 arXiv' },
  { id: 'viz', label: '制图', title: '科研制图与写作' },
] as const;

const Shelf = createContext({
  inline: true,
  drawer: false,
  open: () => {},
  close: () => {},
});
export function useShelf() {
  return useContext(Shelf);
}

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
  const { llmConfig, serverLlm } = useRuntime();
  const { papers } = useLibrary();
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
  const model = byok
    ? llmConfig.model
    : cloud
      ? serverLlm.model
      : llmConfig.mode === 'byok'
        ? '待填 API Key'
        : '本地模式';

  useEffect(() => {
    if (!fits || !overlay) return;
    const frame = requestAnimationFrame(() => setOverlay(false));
    return () => cancelAnimationFrame(frame);
  }, [fits, overlay]);

  function showTool(tab: StudioTab | null) {
    const next = tab === studioTab ? null : tab;
    if (!next) setStudioExpanded(false);
    setStudioTab(next);
  }

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || drawer || document.querySelector('dialog[open]'))
        return;
      if (!e.altKey && !e.shiftKey && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (e.repeat) return;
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
        <a href="#main-content" className="skip-link visually-hidden">
          跳到正文内容
        </a>
        <header className="workspace-bar">
          <div className="brand-block">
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
            <Link
              to="/"
              className="brand-wordmark"
              aria-label="智阅织程 ScholarWeave 首页"
              onClick={() => showTool(null)}
            >
              <img alt="" width="29" height="29" src="/icon.svg" />
              智阅织程 <em>ScholarWeave</em>
            </Link>
          </div>
          <nav aria-label="工作区面板" className="workspace-nav">
            {tools.map(({ id, label, title }) => (
              <button
                type="button"
                key={label}
                title={title}
                aria-pressed={studioTab === id}
                onClick={() => showTool(id)}
              >
                {label}
              </button>
            ))}
          </nav>
          <div className="bar-utilities">
            <button
              type="button"
              className="model-select"
              onClick={openModelSettings}
              aria-label={`模型设置与连接测试：${model}`}
              title={model + ' · 模型设置与连接测试'}
            >
              <i aria-hidden="true" data-online={byok || cloud} />
              <span>{model}</span>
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
