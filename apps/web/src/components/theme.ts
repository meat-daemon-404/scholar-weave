import { useEffect, useState } from 'react';

export type ThemeMode = 'obsidian' | 'paper';

const THEME_STORAGE_KEY = 'sw_theme_mode';
const THEME_EVENT = 'sw-theme-change';

export function getStoredTheme(): ThemeMode {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
    return 'obsidian';
  }
  try {
    return localStorage.getItem(THEME_STORAGE_KEY) === 'paper' ? 'paper' : 'obsidian';
  } catch {
    return 'obsidian';
  }
}

export function applyTheme(mode: ThemeMode): void {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = mode;
  }
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, mode);
    } catch {
      // Ignore storage quota errors
    }
  }
  if (typeof window !== 'undefined') {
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
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.theme = theme;
    }
  }, [theme]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    function onThemeEvent(ev: Event) {
      const detail = (ev as CustomEvent<ThemeMode>).detail;
      if (detail === 'obsidian' || detail === 'paper') {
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
    setTheme(theme === 'obsidian' ? 'paper' : 'obsidian');
  }

  return { theme, setTheme, toggleTheme };
}
