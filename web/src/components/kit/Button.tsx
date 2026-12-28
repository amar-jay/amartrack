import { buttonVariants } from '@/components/ui/button';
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

const shadVariant = {
  ghost: 'outline',
  subtle: 'secondary',
  accent: 'default',
  danger: 'destructive',
  outline: 'outline',
  agent: 'secondary',
} as const;
const shadSize = { xs: 'xs', sm: 'sm', md: 'default' } as const;

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'subtle', size = 'sm', icon, trailing, active, className, children, type = 'button', ...rest },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cx(buttonVariants({ variant: shadVariant[variant], size: shadSize[size] }), active && 'bg-muted', className)}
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
        : 'bg-muted text-foreground';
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
        active ? activeCls : 'text-muted-foreground hover:bg-muted hover:text-foreground',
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
        'inline-flex h-[18px] min-w-[18px] items-center justify-center rounded border border-line-strong bg-raised px-1 font-mono text-2xs text-subtle shadow-[0_1px_0_rgb(var(--line-strong))]',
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
