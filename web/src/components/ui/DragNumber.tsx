import { useEffect, useRef, useState, PointerEvent } from 'react';
import { cx } from './Button';

interface DragNumberProps {
  value: number;
  min: number;
  max: number;
  step?: number;
  /** Pixels of vertical drag per step. */
  pxPerStep?: number;
  format?: (v: number) => string;
  onCommit: (v: number) => void;
  label: string;
  className?: string;
  suffix?: string;
  digits?: number;
}

/** Ableton-style number box: drag vertically, scroll, or double-click to type. */
export function DragNumber({
  value,
  min,
  max,
  step = 1,
  pxPerStep = 4,
  format,
  onCommit,
  label,
  className,
  suffix,
  digits = 2,
}: DragNumberProps) {
  const [local, setLocal] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const drag = useRef<{ y: number; v: number; moved: boolean } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const wheelTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!drag.current) setLocal(null);
  }, [value]);
  useEffect(() => {
    if (editing) inputRef.current?.select();
  }, [editing]);

  const clampRound = (v: number) => {
    const s = Math.round(v / step) * step;
    return Math.min(max, Math.max(min, Number(s.toFixed(6))));
  };
  const shown = local ?? value;
  const fmt = (v: number) => (format ? format(v) : v.toFixed(digits));

  if (editing) {
    return (
      <input
        ref={inputRef}
        aria-label={label}
        className={cx('lcd w-full rounded bg-sunken px-1 text-center outline-none ring-1 ring-accent/70', className)}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => setEditing(false)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') {
            const n = parseFloat(text);
            if (Number.isFinite(n)) onCommit(clampRound(n));
            setEditing(false);
          } else if (e.key === 'Escape') {
            setEditing(false);
          }
        }}
      />
    );
  }

  return (
    <div
      role="spinbutton"
      tabIndex={0}
      aria-label={label}
      aria-valuenow={shown}
      aria-valuemin={min}
      aria-valuemax={max}
      title={`${label} — drag, scroll, or double-click to type`}
      className={cx('lcd cursor-ns-resize touch-none select-none', className)}
      onPointerDown={(e: PointerEvent<HTMLDivElement>) => {
        if (e.button !== 0) return;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        drag.current = { y: e.clientY, v: value, moved: false };
      }}
      onPointerMove={(e) => {
        if (!drag.current) return;
        const dy = drag.current.y - e.clientY;
        if (Math.abs(dy) > 2) drag.current.moved = true;
        if (!drag.current.moved) return;
        const scale = e.shiftKey ? 0.1 : 1;
        setLocal(clampRound(drag.current.v + (dy / pxPerStep) * step * scale));
      }}
      onPointerUp={() => {
        const d = drag.current;
        drag.current = null;
        if (d?.moved && local !== null && local !== value) onCommit(local);
        else setLocal(null);
      }}
      onDoubleClick={() => {
        setText(String(value));
        setEditing(true);
      }}
      onWheel={(e) => {
        e.stopPropagation();
        const next = clampRound((local ?? value) + (e.deltaY < 0 ? step : -step) * (e.shiftKey ? 0.1 : 1));
        setLocal(next);
        if (wheelTimer.current) clearTimeout(wheelTimer.current);
        wheelTimer.current = setTimeout(() => onCommit(next), 350);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          setText(String(value));
          setEditing(true);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          onCommit(clampRound(value + step));
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          onCommit(clampRound(value - step));
        }
      }}
    >
      {fmt(shown)}
      {suffix && <span className="ml-0.5 text-faint">{suffix}</span>}
    </div>
  );
}
