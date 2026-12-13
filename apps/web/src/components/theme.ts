import { useEffect, useState } from 'react';

export type ThemeMode = 'light' | 'dark';

const THEME_STORAGE_KEY = 'sw_theme_mode';
const THEME_EVENT = 'sw-theme-change';

export function getStoredTheme(): ThemeMode {
  if (typeof window === 'undefined') {
    return 'light';
  }
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'dark' || raw === 'obsidian') return 'dark';
    if (raw === 'light' || raw === 'paper') return 'light';
    return 'light';
  } catch {
    return 'light';
  }
}

function paintTheme(mode: ThemeMode) {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = mode;
  const tint = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (tint)
    tint.content = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
}

export function applyTheme(mode: ThemeMode): void {
  paintTheme(mode);
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, mode);
    } catch {
      // Keep the in-memory theme when storage is unavailable.
    }

    window.dispatchEvent(new CustomEvent<ThemeMode>(THEME_EVENT, { detail: mode }));
  }
}

export function useThemeMode(): {
  theme: ThemeMode;
  setTheme: (next: ThemeMode) => void;
  toggleTheme: () => void;
} {
  const [theme, setThemeState] = useState<ThemeMode>(() => getStoredTheme());

  useEffect(() => {
    paintTheme(theme);
  }, [theme]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    function onThemeEvent(ev: Event) {
      const detail = (ev as CustomEvent<ThemeMode>).detail;
      if (detail === 'light' || detail === 'dark') {
        setThemeState(detail);
      }
    }
    window.addEventListener(THEME_EVENT, onThemeEvent);
    return () => window.removeEventListener(THEME_EVENT, onThemeEvent);
  }, []);

  function setTheme(next: ThemeMode) {
    setThemeState(next);
    applyTheme(next);
  }

  function toggleTheme() {
    setTheme(theme === 'light' ? 'dark' : 'light');
  }

  return { theme, setTheme, toggleTheme };
}
