import { useThemeMode } from './theme';

interface ThemeSegmentedControlProps {
  fullWidth?: boolean;
}

export function ThemeSegmentedControl({ fullWidth = false }: ThemeSegmentedControlProps) {
  const { theme, setTheme } = useThemeMode();

  return (
    <div
      role="group"
      aria-label="切换界面主题"
      className={`inline-flex items-center gap-0.5 rounded-full border border-line bg-surface-1 p-0.5 shadow-card ${
        fullWidth ? 'grid w-full grid-cols-2' : ''
      }`}
    >
      <button
        type="button"
        data-active={theme === 'obsidian'}
        aria-pressed={theme === 'obsidian'}
        onClick={() => setTheme('obsidian')}
        className={
          theme === 'obsidian'
            ? 'inline-flex items-center justify-center gap-1 rounded-full bg-cta px-2.5 py-1 text-[11px] font-semibold text-cta-ink transition-all duration-150 active:scale-[0.985]'
            : 'inline-flex items-center justify-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium text-ink-2 transition-colors duration-150 hover:text-ink'
        }
      >
        <svg
          aria-hidden="true"
          className="h-3 w-3 shrink-0"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
        </svg>
        <span>暗夜</span>
      </button>
      <button
        type="button"
        data-active={theme === 'paper'}
        aria-pressed={theme === 'paper'}
        onClick={() => setTheme('paper')}
        className={
          theme === 'paper'
            ? 'inline-flex items-center justify-center gap-1 rounded-full bg-cta px-2.5 py-1 text-[11px] font-semibold text-cta-ink transition-all duration-150 active:scale-[0.985]'
            : 'inline-flex items-center justify-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium text-ink-2 transition-colors duration-150 hover:text-ink'
        }
      >
        <svg
          aria-hidden="true"
          className="h-3 w-3 shrink-0"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
        </svg>
        <span>宣纸</span>
      </button>
    </div>
  );
}
