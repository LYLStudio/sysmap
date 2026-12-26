import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useThemeMode } from '../src/hooks/useThemeMode';

describe('useThemeMode', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('data-theme');
    window.localStorage.removeItem('app-theme');
    vi.unstubAllGlobals();
  });

  it('applies the resolved theme to the document root and updates it when toggled', () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as MediaQueryList));
    window.localStorage.setItem('app-theme', 'dark');

    const { result } = renderHook(() => useThemeMode());

    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
    act(() => {
      result.current.toggleTheme();
      expect(document.documentElement).toHaveAttribute('data-theme', 'light');
    });
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');
  });
});
