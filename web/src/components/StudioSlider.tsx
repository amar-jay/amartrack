import React, { useEffect, useRef, useState } from 'react';

interface StudioSliderProps {
  value: number;
  min: number;
  max: number;
  step?: number;
  defaultValue?: number;
  onCommit: (value: number) => void;
  onDraftChange?: (value: number) => void;
  className?: string;
  title?: string;
  disabled?: boolean;
}

/**
 * Precision horizontal DAW slider that tracks local drag state at 60fps
 * and commits cleanly on pointer release / keyboard blur to avoid API spam.
 * Double-click resets to `defaultValue` if provided.
 */
export const StudioSlider: React.FC<StudioSliderProps> = ({
  value,
  min,
  max,
  step = 0.1,
  defaultValue,
  onCommit,
  onDraftChange,
  className = 'studio-slider w-full',
  title,
  disabled = false,
}) => {
  const [draft, setDraft] = useState(value);
  const draggingRef = useRef(false);
  const lastCommittedRef = useRef(value);

  useEffect(() => {
    if (!draggingRef.current) {
      setDraft(value);
      lastCommittedRef.current = value;
    }
  }, [value]);

  const commit = (val: number) => {
    draggingRef.current = false;
    if (Math.abs(val - lastCommittedRef.current) > 1e-6) {
      lastCommittedRef.current = val;
      onCommit(val);
    }
  };

  return (
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={draft}
      disabled={disabled}
      title={defaultValue !== undefined ? `${title || ''} (Double-click to reset)`.trim() : title}
      className={className}
      onPointerDown={() => {
        draggingRef.current = true;
      }}
      onChange={(e) => {
        const next = Number(e.target.value);
        setDraft(next);
        onDraftChange?.(next);
        if (!draggingRef.current) {
          commit(next);
        }
      }}
      onPointerUp={(e) => {
        commit(Number((e.target as HTMLInputElement).value));
      }}
      onBlur={(e) => {
        if (draggingRef.current) {
          commit(Number((e.target as HTMLInputElement).value));
        }
      }}
      onKeyUp={(e) => {
        if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) {
          commit(Number((e.target as HTMLInputElement).value));
        }
      }}
      onDoubleClick={(e) => {
        if (defaultValue === undefined || disabled) return;
        e.stopPropagation();
        setDraft(defaultValue);
        onDraftChange?.(defaultValue);
        lastCommittedRef.current = defaultValue;
        onCommit(defaultValue);
      }}
    />
  );
};

interface VerticalFaderProps {
  value: number;
  min: number;
  max: number;
  step?: number;
  defaultValue?: number;
  accentColor?: string;
  onCommit: (value: number) => void;
  onDraftChange?: (value: number) => void;
  height?: number;
  title?: string;
}

/**
 * Authentic studio console vertical channel fader with smooth pointer drag
 * and double-click 0 dB unity reset.
 */
export const VerticalFader: React.FC<VerticalFaderProps> = ({
  value,
  min,
  max,
  step = 0.5,
  defaultValue = 0,
  accentColor = '#f59e0b',
  onCommit,
  onDraftChange,
  height = 128,
  title,
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [draft, setDraft] = useState(value);
  const draggingRef = useRef(false);

  useEffect(() => {
    if (!draggingRef.current) {
      setDraft(value);
    }
  }, [value]);

  const clampAndSnap = (raw: number) => {
    const clamped = Math.max(min, Math.min(max, raw));
    const snapped = Math.round(clamped / step) * step;
    return Number(snapped.toFixed(3));
  };

  const valueFromClientY = (clientY: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.height <= 0) return draft;
    const norm = 1 - Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    return clampAndSnap(min + norm * (max - min));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    draggingRef.current = true;
    const next = valueFromClientY(e.clientY);
    setDraft(next);
    onDraftChange?.(next);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    const next = valueFromClientY(e.clientY);
    setDraft(next);
    onDraftChange?.(next);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    const next = valueFromClientY(e.clientY);
    setDraft(next);
    onDraftChange?.(next);
    onCommit(next);
  };

  const norm = Math.max(0, Math.min(1, (draft - min) / (max - min)));
  const unityNorm = Math.max(0, Math.min(1, (0 - min) / (max - min)));

  return (
    <div
      ref={trackRef}
      style={{ height: `${height}px` }}
      title={title ? `${title} (Double-click to reset to ${defaultValue} dB)` : undefined}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onDoubleClick={(e) => {
        e.stopPropagation();
        setDraft(defaultValue);
        onDraftChange?.(defaultValue);
        onCommit(defaultValue);
      }}
      className="relative w-7 flex items-center justify-center cursor-ns-resize select-none touch-none"
    >
      {/* Fader Track Groove */}
      <div className="w-1.5 h-full rounded-full bg-studio-bg border border-studio-border relative overflow-hidden">
        <div
          style={{
            height: `${norm * 100}%`,
            backgroundColor: accentColor,
          }}
          className="absolute bottom-0 left-0 right-0 opacity-65 rounded-full"
        />
      </div>

      {/* 0 dB Unity Reference Notch */}
      <div
        style={{ bottom: `${unityNorm * 100}%` }}
        className="absolute left-0 right-0 h-[1px] bg-amber-400/50 pointer-events-none"
      />

      {/* Sculpted Studio Fader Cap */}
      <div
        style={{ bottom: `calc(${norm * 100}% - 10px)` }}
        className="absolute w-6 h-5 rounded-[3px] bg-gradient-to-b from-[#3c465c] via-[#262d3d] to-[#191e29] border border-studio-borderLight shadow-md flex items-center justify-center pointer-events-none"
      >
        <div
          style={{ backgroundColor: accentColor }}
          className="w-4 h-[2px] rounded-full shadow-[0_0_6px_rgba(245,158,11,0.7)]"
        />
      </div>
    </div>
  );
};
