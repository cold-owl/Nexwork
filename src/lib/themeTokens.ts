/**
 * Canonical Draftwork theme constants shared between CSS custom properties,
 * pre-hydration theme sync, browser theme-color, manifest, and offline shell.
 */
export type DraftworkTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'draftwork_theme';

export const THEME_TOKENS = {
  light: {
    canvas: '#f6efe0',
    canvasSubtle: '#ece2cc',
    surface: '#fbf6eb',
    vellum: '#f8f1e2',
    ink: '#1e1a2e',
    inkSecondary: '#403954',
    inkMuted: '#685f7d',
    accent: '#4f46b8',
    outline: '#221c33',
    shadow: 'rgba(34, 28, 51, 0.22)',
    focus: '#4f46b8',
    themeColor: '#f6efe0',
  },
  dark: {
    canvas: '#171a29',
    canvasSubtle: '#1d2236',
    surface: '#23283d',
    vellum: '#252b42',
    ink: '#f5efe0',
    inkSecondary: '#d1cab9',
    inkMuted: '#9f99ad',
    accent: '#8f9bff',
    outline: '#0b0d17',
    shadow: 'rgba(9, 11, 20, 0.45)',
    focus: '#8f9bff',
    themeColor: '#171a29',
  },
} as const;
