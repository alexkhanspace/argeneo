import { cloneElement, isValidElement, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { MoreHorizontal } from 'lucide-react';
import { cn } from '@/lib/cn';
import { IconButton } from './Button';

export type DropdownItem =
  | {
      label: ReactNode;
      icon?: ReactNode;
      onSelect: () => void;
      /** danger = texte rouge (suppression). */
      tone?: 'default' | 'danger';
      disabled?: boolean;
      /** Texte secondaire à droite (raccourci, info). */
      hint?: ReactNode;
    }
  | 'separator'
  | { heading: ReactNode };

export interface DropdownMenuProps {
  items: DropdownItem[];
  /** Élément déclencheur (Button, IconButton…) ; défaut : bouton « ⋯ ». Ses props onClick/aria sont complétées. */
  trigger?: ReactElement<Record<string, unknown>>;
  /** Libellé du déclencheur par défaut. */
  label?: string;
  align?: 'start' | 'end';
  className?: string;
}

interface Position {
  top: number;
  left: number;
  originY: 'top' | 'bottom';
}

const MENU_WIDTH = 240;

/**
 * Menu déroulant accessible (flèches, Échap, Tab, clic extérieur), rendu en portail (jamais rogné).
 *   <DropdownMenu label="Actions de la recette" items={[
 *     { label: 'Modifier', icon: <Pencil />, onSelect: edit },
 *     'separator',
 *     { label: 'Supprimer', icon: <Trash2 />, tone: 'danger', onSelect: remove },
 *   ]} />
 */
export function DropdownMenu({ items, trigger, label = 'Plus d’actions', align = 'end', className }: DropdownMenuProps) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<Position | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const place = useCallback(() => {
    const t = triggerRef.current;
    if (!t) return;
    const r = t.getBoundingClientRect();
    const menuH = menuRef.current?.offsetHeight ?? 260;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = Math.min(MENU_WIDTH, vw - 16);
    let left = align === 'end' ? r.right - width : r.left;
    left = Math.max(8, Math.min(left, vw - width - 8));
    const below = vh - r.bottom;
    const openUp = below < menuH + 16 && r.top > below;
    const top = openUp ? Math.max(8, r.top - menuH - 6) : r.bottom + 6;
    setPos({ top, left, originY: openUp ? 'bottom' : 'top' });
  }, [align]);

  const close = useCallback((restoreFocus = true) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  }, []);

  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      close(false);
    };
    const onScroll = (e: Event) => {
      if (menuRef.current?.contains(e.target as Node)) return;
      place();
    };
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', onScroll, true);
    const t = window.setTimeout(() => menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')?.focus(), 20);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open, place, close]);

  const onMenuKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const els = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? []);
    const i = els.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      els[(i + 1) % els.length]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      els[(i - 1 + els.length) % els.length]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      els[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      els[els.length - 1]?.focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'Tab') {
      close(false);
    }
  };

  const triggerProps = {
    ref: (el: HTMLElement | null) => {
      triggerRef.current = el;
    },
    'aria-haspopup': 'menu' as const,
    'aria-expanded': open,
    'aria-controls': open ? menuId : undefined,
    onClick: (e: { stopPropagation: () => void; preventDefault: () => void }) => {
      e.stopPropagation();
      e.preventDefault();
      setOpen((o) => !o);
    },
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown' && !open) {
        e.preventDefault();
        setOpen(true);
      }
    },
  };

  const triggerEl =
    trigger && isValidElement(trigger) ? (
      cloneElement(trigger, triggerProps)
    ) : (
      <IconButton aria-label={label} icon={<MoreHorizontal />} {...triggerProps} />
    );

  return (
    <>
      {triggerEl}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {open && (
              <motion.div
                ref={menuRef}
                id={menuId}
                role="menu"
                aria-label={label}
                onKeyDown={onMenuKeyDown}
                initial={{ opacity: 0, scale: 0.96, y: pos?.originY === 'bottom' ? 4 : -4 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.1 } }}
                transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                style={{
                  position: 'fixed',
                  top: pos?.top ?? -9999,
                  left: pos?.left ?? -9999,
                  width: Math.min(MENU_WIDTH, typeof window !== 'undefined' ? window.innerWidth - 16 : MENU_WIDTH),
                  transformOrigin: `${align === 'end' ? 'right' : 'left'} ${pos?.originY ?? 'top'}`,
                }}
                className={cn('z-[80] rounded-2xl border border-line bg-surface p-1.5 text-ink shadow-pop', className)}
              >
                {items.map((item, i) => {
                  if (item === 'separator') return <div key={i} role="separator" className="mx-2 my-1.5 h-px bg-line" />;
                  if ('heading' in item)
                    return (
                      <div key={i} role="presentation" className="px-3 pt-2 pb-1 text-[11px] font-bold tracking-wider text-ink-soft uppercase">
                        {item.heading}
                      </div>
                    );
                  return (
                    <button
                      key={i}
                      type="button"
                      role="menuitem"
                      disabled={item.disabled}
                      onClick={() => {
                        close();
                        item.onSelect();
                      }}
                      className={cn(
                        'flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-[15px] font-medium transition-colors outline-none disabled:opacity-40 [&_svg]:size-[18px] [&_svg]:shrink-0',
                        item.tone === 'danger' ? 'text-danger-ink hover:bg-danger-soft focus-visible:bg-danger-soft' : 'hover:bg-surface-2 focus-visible:bg-surface-2',
                      )}
                    >
                      {item.icon && <span className={cn('inline-flex', item.tone === 'danger' ? '' : 'text-ink-soft')}>{item.icon}</span>}
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      {item.hint && <span className="text-xs text-ink-soft">{item.hint}</span>}
                    </button>
                  );
                })}
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </>
  );
}
