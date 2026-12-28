import { ReactNode, useEffect, useRef } from 'react';
import { cx } from './Button';
import { audioPlayer } from '../../audio/AudioPlayer';

interface SegmentedProps<T extends string | number> {
  value: T;
  options: Array<{ value: T; label: ReactNode; title?: string }>;
  onChange: (v: T) => void;
  size?: 'xs' | 'sm';
  className?: string;
}

export function Segmented<T extends string | number>({ value, options, onChange, size = 'sm', className }: SegmentedProps<T>) {
  return (
    <div className={cx('inline-flex rounded-md border border-line bg-sunken p-0.5', className)} role="radiogroup">
      {options.map((o) => (
        <button
          key={String(o.value)}
          role="radio"
          aria-checked={o.value === value}
          title={o.title}
          onClick={() => onChange(o.value)}
          className={cx(
            'rounded-[5px] font-medium transition-colors',
            size === 'xs' ? 'h-5 px-1.5 text-2xs' : 'h-6 px-2 text-xs',
            o.value === value ? 'bg-overlay text-fg shadow-[0_1px_2px_rgb(0_0_0/0.35)]' : 'text-muted hover:text-fg'
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cx(
        'relative h-[18px] w-8 shrink-0 rounded-full border transition-colors',
        checked ? 'border-accent/60 bg-accent' : 'border-line-strong bg-sunken'
      )}
    >
      <span
        className={cx(
          'absolute top-1/2 h-3 w-3 -translate-y-1/2 rounded-full shadow transition-all',
          checked ? 'left-[15px] bg-on-accent' : 'left-[2px] bg-muted'
        )}
      />
    </button>
  );
}

/** Real stereo peak meter driven by the Web Audio analysers. */
export function StereoMeter({ orientation = 'horizontal', className, length = 64 }: { orientation?: 'horizontal' | 'vertical'; className?: string; length?: number }) {
  const l = useRef<HTMLDivElement>(null);
  const r = useRef<HTMLDivElement>(null);
  const pl = useRef<HTMLDivElement>(null);
  const pr = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const m = audioPlayer.getMeterLevels();
      const horiz = orientation === 'horizontal';
      const apply = (el: HTMLDivElement | null, v: number) => {
        if (!el) return;
        el.style[horiz ? 'width' : 'height'] = `${Math.min(1, v) * 100}%`;
      };
      const applyPeak = (el: HTMLDivElement | null, v: number) => {
        if (!el) return;
        el.style[horiz ? 'left' : 'bottom'] = `calc(${Math.min(1, v) * 100}% - 1px)`;
        el.style.opacity = v > 0.01 ? '1' : '0';
        el.style.background = v > 0.97 ? 'rgb(var(--danger))' : 'rgb(var(--fg) / 0.8)';
      };
      apply(l.current, m.left);
      apply(r.current, m.right);
      applyPeak(pl.current, m.peakLeft);
      applyPeak(pr.current, m.peakRight);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [orientation]);

  const gradient =
    orientation === 'horizontal'
      ? 'linear-gradient(90deg, rgb(var(--success)) 0%, rgb(var(--success)) 62%, rgb(var(--warn)) 82%, rgb(var(--danger)) 100%)'
      : 'linear-gradient(0deg, rgb(var(--success)) 0%, rgb(var(--success)) 62%, rgb(var(--warn)) 82%, rgb(var(--danger)) 100%)';

  if (orientation === 'vertical') {
    return (
      <div className={cx('flex gap-[2px]', className)} style={{ height: length }} title="Master output (stereo peak)">
        {[l, r].map((ref, i) => (
          <div key={i} className="relative h-full w-[5px] overflow-hidden rounded-sm bg-sunken shadow-[inset_0_0_0_1px_rgb(var(--line))]">
            <div className="absolute bottom-0 left-0 w-full" style={{ height: 0 }} ref={ref}>
              <div className="absolute bottom-0 left-0 w-full" style={{ height: length, background: gradient }} />
            </div>
            <div ref={i === 0 ? pl : pr} className="absolute left-0 h-[2px] w-full" style={{ opacity: 0 }} />
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className={cx('flex flex-col gap-[2px]', className)} style={{ width: length }} title="Master output (stereo peak)">
      {[l, r].map((ref, i) => (
        <div key={i} className="relative h-[4px] w-full overflow-hidden rounded-sm bg-sunken shadow-[inset_0_0_0_1px_rgb(var(--line))]">
          <div className="absolute left-0 top-0 h-full overflow-hidden" style={{ width: 0 }} ref={ref}>
            <div className="h-full" style={{ width: length, background: gradient }} />
          </div>
          <div ref={i === 0 ? pl : pr} className="absolute top-0 h-full w-[2px]" style={{ opacity: 0 }} />
        </div>
      ))}
    </div>
  );
}

export function EmptyState({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
      {icon && <div className="mb-1 flex h-10 w-10 items-center justify-center rounded-xl border border-line bg-raised text-faint">{icon}</div>}
      <div className="text-base font-medium text-fg/90">{title}</div>
      {children && <div className="max-w-[300px] text-sm text-muted">{children}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
