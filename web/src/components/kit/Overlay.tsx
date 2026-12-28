import { ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cx, IconButton } from './Button';
import { MenuItem } from '../../store/studioStore';

/** Hook: close on outside pointer-down or Escape. */
export function useDismiss(open: boolean, onClose: () => void, refs: Array<React.RefObject<HTMLElement | null>>) {
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      if (refs.some((r) => r.current?.contains(e.target as Node))) return;
      onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [open, onClose, refs]);
}

interface PopoverProps {
  open: boolean;
  onClose: () => void;
  anchor: React.RefObject<HTMLElement | null>;
  children: ReactNode;
  align?: 'start' | 'end' | 'center';
  width?: number;
  className?: string;
}

/** Floating panel anchored under a trigger, rendered in a portal and kept on-screen. */
export function Popover({ open, onClose, anchor, children, align = 'start', width = 240, className }: PopoverProps) {
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useDismiss(open, onClose, [panel, anchor]);

  useLayoutEffect(() => {
    if (!open || !anchor.current) return;
    const r = anchor.current.getBoundingClientRect();
    let left = align === 'end' ? r.right - width : align === 'center' ? r.left + r.width / 2 - width / 2 : r.left;
    left = Math.max(8, Math.min(window.innerWidth - width - 8, left));
    const h = panel.current?.offsetHeight ?? 0;
    let top = r.bottom + 6;
    if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 6);
    setPos({ left, top });
  }, [open, anchor, align, width]);

  if (!open) return null;
  return createPortal(
    <div
      ref={panel}
      className={cx(
        'fixed z-[60] animate-slide-up rounded-xl border border-line-strong bg-raised p-1 shadow-pop',
        className
      )}
      style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, width }}
    >
      {children}
    </div>,
    document.body
  );
}

export function MenuList({ items, onDone }: { items: MenuItem[]; onDone: () => void }) {
  return (
    <div role="menu" className="flex flex-col">
      {items.map((item, i) =>
        item.separator ? (
          <div key={i} className="my-1 h-px bg-line" />
        ) : (
          <button
            key={i}
            role="menuitem"
            disabled={item.disabled}
            className={cx(
              'flex h-7 items-center gap-2 rounded-md px-2 text-left text-sm transition-colors disabled:opacity-35',
              item.danger ? 'text-danger hover:bg-danger/10' : 'text-fg/90 hover:bg-fg/[0.07]'
            )}
            onClick={() => {
              onDone();
              item.onSelect?.();
            }}
          >
            <span className="flex w-4 justify-center text-subtle">{item.icon}</span>
            <span className="flex-1 truncate">{item.label}</span>
            {item.hint && <span className="font-mono text-2xs text-faint">{item.hint}</span>}
          </button>
        )
      )}
    </div>
  );
}

export function ContextMenu({
  menu,
  onClose,
}: {
  menu: { x: number; y: number; items: MenuItem[] } | null;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  useDismiss(!!menu, onClose, [ref]);
  useLayoutEffect(() => {
    if (!menu || !ref.current) return;
    const w = ref.current.offsetWidth;
    const h = ref.current.offsetHeight;
    setPos({
      left: Math.min(menu.x, window.innerWidth - w - 8),
      top: Math.min(menu.y, window.innerHeight - h - 8),
    });
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    const close = () => onClose();
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
    };
  }, [menu, onClose]);
  if (!menu) return null;
  return createPortal(
    <div
      ref={ref}
      className="fixed z-[70] w-64 animate-fade-in rounded-xl border border-line-strong bg-raised p-1 shadow-pop"
      style={pos}
      onContextMenu={(e) => e.preventDefault()}
    >
      <MenuList items={menu.items} onDone={onClose} />
    </div>,
    document.body
  );
}

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  children: ReactNode;
  width?: number;
  className?: string;
  bare?: boolean;
}

export function Modal({ open, onClose, title, children, width = 440, className, bare }: ModalProps) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex animate-fade-in items-center justify-center bg-black/55 p-6 backdrop-blur-[2px]"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        className={cx('flex max-h-full animate-slide-up flex-col overflow-hidden rounded-2xl border border-line-strong bg-surface shadow-pop', className)}
        style={{ width }}
      >
        {!bare && (
          <div className="flex h-12 shrink-0 items-center justify-between border-b border-line px-4">
            <div className="text-base font-semibold">{title}</div>
            <IconButton label="Close" onClick={onClose}>
              <X size={15} />
            </IconButton>
          </div>
        )}
        {children}
      </div>
    </div>,
    document.body
  );
}
