export type ThemeId = 'ember' | 'ash' | 'midnight' | 'graphite';

export interface ThemeInfo {
  id: ThemeId;
  name: string;
  description: string;
  dark: boolean;
  /** Preview swatches: background, surface, accent, agent, text. */
  swatch: { bg: string; surface: string; line: string; accent: string; agent: string; fg: string };
  /** Saturation / lightness used to harmonize session track colors with the theme. */
  track: { s: number; l: number };
}

export const THEMES: ThemeInfo[] = [
  {
    id: 'ember',
    name: 'Ember',
    description: 'Warm charcoal with a glowing ember accent.',
    dark: true,
    swatch: { bg: '#0d0a09', surface: '#1c1714', line: '#2d2520', accent: '#ff6a2c', agent: '#ffc857', fg: '#f4ece4' },
    track: { s: 64, l: 60 },
  },
  {
    id: 'ash',
    name: 'Ash',
    description: 'Light, paper-warm studio for daytime sessions.',
    dark: false,
    swatch: { bg: '#efeae4', surface: '#ffffff', line: '#dcd2c7', accent: '#de5016', agent: '#ba7a00', fg: '#211914' },
    track: { s: 62, l: 52 },
  },
  {
    id: 'midnight',
    name: 'Midnight',
    description: 'Cool blue-black with an electric accent.',
    dark: true,
    swatch: { bg: '#090c12', surface: '#141923', line: '#212836', accent: '#5c9cff', agent: '#c696ff', fg: '#e4eaf5' },
    track: { s: 62, l: 63 },
  },
  {
    id: 'graphite',
    name: 'Graphite',
    description: 'Neutral greys, acid-lime accent, maximum focus.',
    dark: true,
    swatch: { bg: '#0c0c0c', surface: '#1a1a1a', line: '#282828', accent: '#c8ff3c', agent: '#6ecdff', fg: '#ececec' },
    track: { s: 56, l: 60 },
  },
];

export function themeInfo(id: ThemeId): ThemeInfo {
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}

export function applyTheme(id: ThemeId): void {
  document.documentElement.dataset.theme = id;
}
