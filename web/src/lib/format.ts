import { NOTE_NAMES } from '../types';

/** Bars.Beats.Sixteenths (1-based) for a zero-based absolute beat. */
export function formatPosition(beat: number, beatsPerBar = 4): { bar: string; beat: string; sixteenth: string } {
  const b = Math.max(0, beat);
  const bar = Math.floor(b / beatsPerBar) + 1;
  const inBar = b - (bar - 1) * beatsPerBar;
  const beatNum = Math.floor(inBar) + 1;
  const sixteenth = Math.floor((inBar - Math.floor(inBar)) * 4) + 1;
  return {
    bar: String(bar).padStart(3, '0'),
    beat: String(beatNum),
    sixteenth: String(sixteenth),
  };
}

export function formatTime(beat: number, bpm: number): string {
  const sec = Math.max(0, (beat * 60) / Math.max(1, bpm));
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}

export function barOf(beat: number, beatsPerBar = 4): number {
  return Math.floor(Math.max(0, beat) / beatsPerBar) + 1;
}

/** "bars 5–8" style label for a half-open beat range. */
export function barRangeLabel(start: number, end: number, beatsPerBar = 4): string {
  const a = barOf(start, beatsPerBar);
  const b = Math.max(a, Math.ceil(end / beatsPerBar));
  return a === b ? `bar ${a}` : `bars ${a}–${b}`;
}

export function trimNumber(n: number, digits = 3): string {
  return String(Number(n.toFixed(digits)));
}

export function formatDb(db: number): string {
  if (db <= -59.5) return '−∞';
  const v = Math.round(db * 10) / 10;
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)}`;
}

export function formatPan(pan: number): string {
  const v = Math.round(pan * 100);
  if (v === 0) return 'C';
  return v < 0 ? `${-v}L` : `${v}R`;
}

export function keyName(root: number, scale: string): string {
  return `${NOTE_NAMES[((root % 12) + 12) % 12]} ${scale.replace(/_/g, ' ')}`;
}

export function snapLabel(snap: number): string {
  if (snap <= 0) return 'Off';
  if (snap >= 4) return `${snap / 4} bar`;
  if (snap >= 1) return `1/${4 / snap}`;
  return `1/${Math.round(4 / snap)}`;
}

export function timeAgo(iso: string, now = Date.now()): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 10) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return new Date(t).toLocaleDateString();
}

export function fileName(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

export function snapBeat(beat: number, snap: number): number {
  if (snap <= 0) return beat;
  return Math.round(beat / snap) * snap;
}

export function floorSnap(beat: number, snap: number): number {
  if (snap <= 0) return beat;
  return Math.floor(beat / snap + 1e-6) * snap;
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
