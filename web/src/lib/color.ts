import { useSettings } from '../store/settingsStore';
import { themeInfo } from '../theme/themes';

function hexToHsl(hex: string): { h: number; s: number; l: number } | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return { h, s: s * 100, l: l * 100 };
}

export interface TrackPalette {
  /** Solid colour for strips, notes, waveforms. */
  solid: string;
  /** Returns the colour at the given alpha (0–1). */
  alpha: (a: number) => string;
  /** Brighter variant for text on dark fills. */
  bright: string;
}

const cache = new Map<string, TrackPalette>();

export function trackPalette(color: string, themeId: string, mode: 'harmonized' | 'session'): TrackPalette {
  const key = `${color}|${themeId}|${mode}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const hsl = hexToHsl(color) ?? { h: 24, s: 70, l: 60 };
  const t = themeInfo(themeId as never).track;
  const s = mode === 'harmonized' ? Math.min(hsl.s, t.s) * 0.35 + t.s * 0.65 : hsl.s;
  const l = mode === 'harmonized' ? t.l : hsl.l;
  const h = Math.round(hsl.h);
  const solid = `hsl(${h} ${s.toFixed(1)}% ${l.toFixed(1)}%)`;
  const bright = `hsl(${h} ${Math.min(100, s + 10).toFixed(1)}% ${Math.min(88, l + 16).toFixed(1)}%)`;
  const palette: TrackPalette = {
    solid,
    bright,
    alpha: (a: number) => `hsl(${h} ${s.toFixed(1)}% ${l.toFixed(1)}% / ${a})`,
  };
  cache.set(key, palette);
  return palette;
}

export function useTrackPalette(color: string): TrackPalette {
  const theme = useSettings((s) => s.theme);
  const mode = useSettings((s) => s.trackColorMode);
  return trackPalette(color, theme, mode);
}

/** Colours offered when recolouring a track (stored on the session). */
export const TRACK_SWATCHES = [
  '#f43f5e',
  '#fb7185',
  '#f97316',
  '#f59e0b',
  '#eab308',
  '#84cc16',
  '#10b981',
  '#14b8a6',
  '#22d3ee',
  '#3b82f6',
  '#8b5cf6',
  '#d946ef',
];
