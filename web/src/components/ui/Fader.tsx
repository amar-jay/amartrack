import { useEffect, useRef, useState, PointerEvent } from 'react';
import { cx } from './Button';
import { formatDb } from '../../lib/format';

/** Fader taper: position (0–1) ↔ dB, with unity at ~0.75 like a console. */
const MIN_DB = -60;
const MAX_DB = 6;
export function dbToPos(db: number): number {
  if (db <= MIN_DB) return 0;
  if (db >= 0) return 0.75 + (Math.min(db, MAX_DB) / MAX_DB) * 0.25;
  // -60..0 → 0..0.75 with a gentle curve
  return 0.75 * Math.pow((db - MIN_DB) / -MIN_DB, 1.8);
}
export function posToDb(pos: number): number {
  const p = Math.min(1, Math.max(0, pos));
  if (p >= 0.75) return ((p - 0.75) / 0.25) * MAX_DB;
  if (p <= 0) return MIN_DB;
  return MIN_DB + Math.pow(p / 0.75, 1 / 1.8) * -MIN_DB;
}

interface FaderProps {
  db: number;
  onCommit: (db: number) => void;
  height?: number;
  color?: string;
  label: string;
}

const SCALE = [6, 0, -6, -12, -24, -48];

export function VerticalFader({ db, onCommit, height = 150, color, label }: FaderProps) {
  const [local, setLocal] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; pos: number } | null>(null);
  const shown = local ?? db;
  const pos = dbToPos(shown);

  useEffect(() => {
    if (!drag.current) setLocal(null);
  }, [db]);

  const travel = height - 16;
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const rect = ref.current!.getBoundingClientRect();
    const onThumb = Math.abs(rect.bottom - 8 - pos * travel - e.clientY) < 10;
    const startPos = onThumb ? pos : Math.min(1, Math.max(0, (rect.bottom - 8 - e.clientY) / travel));
    drag.current = { y: e.clientY, pos: startPos };
    if (!onThumb) setLocal(posToDb(startPos));
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    const scale = e.shiftKey ? 0.25 : 1;
    const p = drag.current.pos + ((drag.current.y - e.clientY) / travel) * scale;
    setLocal(Math.round(posToDb(p) * 10) / 10);
  };
  const onUp = () => {
    if (!drag.current) return;
    drag.current = null;
    if (local !== null && Math.abs(local - db) > 0.05) onCommit(local);
    else setLocal(null);
  };

  return (
    <div className="flex items-stretch gap-1.5" style={{ height }}>
      <div className="relative w-5 text-right">
        {SCALE.map((d) => (
          <div
            key={d}
            className="lcd absolute right-0 -translate-y-1/2 text-[9px] leading-none text-faint"
            style={{ bottom: 8 + dbToPos(d) * travel }}
          >
            {d > 0 ? `+${d}` : d}
          </div>
        ))}
      </div>
      <div
        ref={ref}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuetext={`${formatDb(shown)} dB`}
        title={`${label}: ${formatDb(shown)} dB · double-click for 0 dB`}
        className="group relative w-7 cursor-ns-resize touch-none"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onDoubleClick={() => {
          setLocal(null);
          onCommit(0);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp') onCommit(Math.min(MAX_DB, Math.round((db + 0.5) * 10) / 10));
          if (e.key === 'ArrowDown') onCommit(Math.max(MIN_DB, Math.round((db - 0.5) * 10) / 10));
        }}
      >
        <div className="absolute bottom-2 left-1/2 top-2 w-[3px] -translate-x-1/2 rounded-full bg-sunken shadow-[inset_0_0_0_1px_rgb(var(--line))]" />
        <div
          className="absolute bottom-2 left-1/2 w-[3px] -translate-x-1/2 rounded-full"
          style={{ height: pos * travel, background: color ?? 'rgb(var(--accent))', opacity: 0.85 }}
        />
        <div className="absolute left-0 right-0 h-px bg-line-strong" style={{ bottom: 8 + 0.75 * travel }} />
        <div
          className="absolute left-1/2 h-4 w-7 -translate-x-1/2 rounded-[3px] border border-line-strong bg-overlay shadow-[0_2px_6px_rgb(0_0_0/0.45)] transition-colors group-hover:border-faint"
          style={{ bottom: pos * travel }}
        >
          <div className="mx-auto mt-[7px] h-px w-4 bg-fg/70" />
        </div>
      </div>
    </div>
  );
}

interface HSliderProps {
  value: number;
  min: number;
  max: number;
  defaultValue?: number;
  onCommit: (v: number) => void;
  label: string;
  color?: string;
  className?: string;
  format?: (v: number) => string;
  /** Map between value and a 0–1 position (e.g. fader taper). */
  toPos?: (v: number) => number;
  fromPos?: (p: number) => number;
}

export function HSlider({ value, min, max, defaultValue, onCommit, label, color, className, format, toPos, fromPos }: HSliderProps) {
  const [local, setLocal] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const shown = local ?? value;
  const pos = toPos ? toPos(shown) : (shown - min) / (max - min || 1);

  useEffect(() => {
    if (!dragging.current) setLocal(null);
  }, [value]);

  const at = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    const p = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    return fromPos ? fromPos(p) : min + p * (max - min);
  };
  return (
    <div
      ref={ref}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuetext={format ? format(shown) : String(shown)}
      title={`${label}: ${format ? format(shown) : shown.toFixed(2)}${defaultValue !== undefined ? ' · double-click to reset' : ''}`}
      className={cx('group relative h-4 cursor-ew-resize touch-none', className)}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        dragging.current = true;
        setLocal(at(e.clientX));
      }}
      onPointerMove={(e) => {
        if (dragging.current) setLocal(at(e.clientX));
      }}
      onPointerUp={() => {
        dragging.current = false;
        if (local !== null && Math.abs(local - value) > 1e-6) onCommit(local);
        else setLocal(null);
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (defaultValue !== undefined) {
          setLocal(null);
          onCommit(defaultValue);
        }
      }}
    >
      <div className="absolute left-0 right-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-sunken shadow-[inset_0_0_0_1px_rgb(var(--line))]" />
      <div
        className="absolute left-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full"
        style={{ width: `${Math.min(1, Math.max(0, pos)) * 100}%`, background: color ?? 'rgb(var(--accent))', opacity: 0.85 }}
      />
      <div
        className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-line-strong bg-fg shadow transition-transform group-hover:scale-110"
        style={{ left: `${Math.min(1, Math.max(0, pos)) * 100}%` }}
      />
    </div>
  );
}
