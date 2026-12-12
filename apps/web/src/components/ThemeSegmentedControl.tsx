import { Moon, Sun } from 'lucide-react';
import { useThemeMode } from './theme';

export function ThemeSegmentedControl() {
  const { theme, toggleTheme } = useThemeMode();
  const light = theme === 'light';
  const label = light ? '切换到深色' : '切换到浅色';
  return (
    <button
      type="button"
      className="icon-action"
      onClick={toggleTheme}
      aria-label={label}
      title={label}
    >
      {light ? <Moon aria-hidden="true" /> : <Sun aria-hidden="true" />}
    </button>
  );
}
