import { useEffect, useLayoutEffect, useState } from 'react';

export type ThemeMode = 'light' | 'dark' | 'system';

function getSystemTheme(): 'light' | 'dark' {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function readMode(): ThemeMode {
  const saved = window.localStorage.getItem('app-theme');
  return saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'system';
}

export function useThemeMode(): {
  mode: ThemeMode;
  resolvedTheme: 'light' | 'dark';
  toggleTheme: () => void;
} {
  const [mode, setMode] = useState<ThemeMode>(readMode);
  const [systemTheme, setSystemTheme] = useState<'light' | 'dark'>(getSystemTheme);
  const resolvedTheme = mode === 'system' ? systemTheme : mode;

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
  }, [resolvedTheme]);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = (event: MediaQueryListEvent) => setSystemTheme(event.matches ? 'dark' : 'light');
    media.addEventListener('change', handleChange);
    return () => media.removeEventListener('change', handleChange);
  }, []);

  function toggleTheme(): void {
    const activeTheme = mode === 'system' ? systemTheme : mode;
    const nextMode: ThemeMode = activeTheme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = nextMode;
    window.localStorage.setItem('app-theme', nextMode);
    setMode(nextMode);
  }

  return {
    mode,
    resolvedTheme,
    toggleTheme,
  };
}
