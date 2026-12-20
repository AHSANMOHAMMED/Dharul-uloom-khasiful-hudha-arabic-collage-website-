import { createContext, createElement, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { storage } from './storage';

const THEME_KEY = 'kh_theme';

export const LIGHT_COLORS = {
  primary: '#11694A',        // Scholarly emerald
  primaryDark: '#0B3B2E',    // Ink green
  primaryLight: '#E3F1EA',   // Mint wash
  gold: '#C29A3A',           // Brass gold accent
  goldLight: '#F7EDD2',      // Gold wash
  bg: '#FBF8F0',             // Warm parchment canvas
  card: '#FFFFFF',           // Crisp paper white surface
  border: '#E8E1D0',         // 1px warm sand border
  text: '#14201B',           // Deep ink charcoal
  muted: '#4A5E56',          // Muted scholarly ink
  danger: '#B91C1C',
  dangerLight: '#FEE2E2',
  warning: '#C29A3A',
  warningLight: '#F7EDD2',
  info: '#0F7C86',
  infoLight: '#E0F2F1',
  white: '#FFFFFF',
};

export const SEPIA_COLORS = {
  ...LIGHT_COLORS,
  bg: '#F4ECD8',
  card: '#FAF4E6',
  border: '#DFD2B5',
  text: '#433422',
  muted: '#6E5B43',
};

export const DARK_COLORS = {
  ...LIGHT_COLORS,
  primary: '#34D399',
  primaryDark: '#06281E',
  primaryLight: '#12382B',
  gold: '#E5B94E',
  goldLight: '#2E2614',
  bg: '#0E1714',
  card: '#16231E',
  border: '#243830',
  text: '#ECFDF5',
  muted: '#94B0A5',
  danger: '#F87171',
  dangerLight: '#3B1818',
  warning: '#FBBF24',
  warningLight: '#33270F',
  info: '#2DD4BF',
  infoLight: '#133330',
};

export const THEMES = {
  light: LIGHT_COLORS,
  sepia: SEPIA_COLORS,
  dark: DARK_COLORS,
};

// Backwards-compatible static export
export const colors = LIGHT_COLORS;
export const radius = { sm: 6, md: 10, lg: 14 };
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 };

const ThemeCtx = createContext({
  themeName: 'light',
  colors: LIGHT_COLORS,
  isDark: false,
  setTheme: () => {},
});

export function ThemeProvider({ children }) {
  const [themeName, setThemeName] = useState('light');

  useEffect(() => {
    storage.get(THEME_KEY).then((saved) => {
      if (saved === 'light' || saved === 'sepia' || saved === 'dark') {
        setThemeName(saved);
      }
    }).catch(() => {});
  }, []);

  const setTheme = useCallback((next) => {
    if (next !== 'light' && next !== 'sepia' && next !== 'dark') return;
    setThemeName(next);
    storage.set(THEME_KEY, next).catch(() => {});
  }, []);

  const value = useMemo(() => ({
    themeName,
    colors: THEMES[themeName] || LIGHT_COLORS,
    isDark: themeName === 'dark',
    setTheme,
  }), [themeName, setTheme]);

  return createElement(ThemeCtx.Provider, { value }, children);
}

export function useTheme() {
  return useContext(ThemeCtx);
}
