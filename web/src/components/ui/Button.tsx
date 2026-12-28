import { ButtonHTMLAttributes, forwardRef, ReactNode } from 'react';

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

type Variant = 'ghost' | 'subtle' | 'accent' | 'danger' | 'outline' | 'agent';
type Size = 'xs' | 'sm' | 'md';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  icon?: ReactNode;
  trailing?: ReactNode;
  active?: boolean;
}

const variants: Record<Variant, string> = {
  ghost: 'text-muted hover:text-fg hover:bg-fg/[0.06]',
  subtle: 'bg-raised text-fg/90 border border-line hover:border-line-strong hover:bg-overlay',
  accent:
    'bg-accent text-on-accent font-semibold hover:brightness-110 shadow-[0_0_0_1px_rgb(var(--accent)/0.4),0_6px_18px_-6px_rgb(var(--accent)/0.6)]',
  danger: 'text-danger border border-danger/35 hover:bg-danger/10 hover:border-danger/60',
  outline: 'text-fg/90 border border-line-strong hover:bg-fg/[0.05]',
  agent: 'bg-agent/15 text-agent border border-agent/35 hover:bg-agent/25',
};

const sizes: Record<Size, string> = {
  xs: 'h-6 px-2 text-xs gap-1 rounded-md',
  sm: 'h-7 px-2.5 text-sm gap-1.5 rounded-md',
  md: 'h-8 px-3 text-base gap-2 rounded-lg',
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'subtle', size = 'sm', icon, trailing, active, className, children, type = 'button', ...rest },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cx(
        'inline-flex shrink-0 items-center justify-center whitespace-nowrap font-medium transition-[background-color,border-color,color,filter] duration-100 disabled:pointer-events-none disabled:opacity-40',
        variants[variant],
        sizes[size],
        active && 'bg-accent/15 text-accent border-accent/40',
        className
      )}
      {...rest}
    >
      {icon}
      {children}
      {trailing}
    </button>
  );
});

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  active?: boolean;
  size?: 'xs' | 'sm' | 'md';
  tone?: 'default' | 'accent' | 'agent' | 'danger';
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, active, size = 'sm', tone = 'default', className, children, type = 'button', ...rest },
  ref
) {
  const dim = size === 'xs' ? 'h-6 w-6' : size === 'sm' ? 'h-7 w-7' : 'h-8 w-8';
  const activeCls =
    tone === 'agent'
      ? 'bg-agent/15 text-agent'
      : tone === 'danger'
        ? 'bg-danger/15 text-danger'
        : 'bg-accent/15 text-accent';
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      aria-pressed={active}
      className={cx(
        'inline-flex shrink-0 items-center justify-center rounded-md transition-colors duration-100 disabled:pointer-events-none disabled:opacity-35',
        dim,
        active ? activeCls : 'text-muted hover:bg-fg/[0.07] hover:text-fg',
        className
      )}
      {...rest}
    >
      {children}
    </button>
  );
});

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={cx(
        'inline-flex h-[18px] min-w-[18px] items-center justify-center rounded border border-line-strong bg-raised px-1 font-mono text-2xs text-muted shadow-[0_1px_0_rgb(var(--line-strong))]',
        className
      )}
    >
      {children}
    </kbd>
  );
}

export function Divider({ vertical = true, className }: { vertical?: boolean; className?: string }) {
  return <div className={cx(vertical ? 'h-5 w-px' : 'h-px w-full', 'shrink-0 bg-line', className)} />;
}
