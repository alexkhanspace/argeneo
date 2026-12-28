import { cloneElement, isValidElement, useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/cn';

export interface TooltipProps {
  content: ReactNode;
  /** Élément déclencheur unique (doit accepter ref et événements). */
  children: ReactElement<Record<string, unknown>>;
  side?: 'top' | 'bottom';
  /** Délai d'apparition (ms). */
  delay?: number;
  className?: string;
}

/**
 * Info-bulle simple (survol et focus clavier), rendue en portail. Complément visuel :
 * l'élément doit rester compréhensible sans elle (aria-label sur les boutons-icônes).
 *   <Tooltip content="Prix au kilo"><span>3,45 €/kg</span></Tooltip>
 */
export function Tooltip({ content, children, side = 'top', delay = 350, className }: TooltipProps) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; side: 'top' | 'bottom' } | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const id = useId();

  const show = () => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(true), delay);
  };
  const hide = () => {
    window.clearTimeout(timer.current);
    setOpen(false);
  };

  useEffect(() => () => window.clearTimeout(timer.current), []);

  useEffect(() => {
    if (!open) return;
    const t = triggerRef.current;
    const tip = tipRef.current;
    if (!t || !tip) return;
    const r = t.getBoundingClientRect();
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    let s = side;
    if (s === 'top' && r.top < h + 12) s = 'bottom';
    if (s === 'bottom' && window.innerHeight - r.bottom < h + 12) s = 'top';
    const left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 8));
    const top = s === 'top' ? r.top - h - 8 : r.bottom + 8;
    setPos({ top, left, side: s });
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && hide();
    const onScroll = () => hide();
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open, side]);

  if (!isValidElement(children)) return children;
  const props = children.props as Record<string, unknown>;
  const chain =
    (name: string, fn: () => void) =>
    (e: unknown): void => {
      fn();
      const original = props[name];
      if (typeof original === 'function') (original as (ev: unknown) => void)(e);
    };

  const trigger = cloneElement(children, {
    ref: (el: HTMLElement | null) => {
      triggerRef.current = el;
    },
    'aria-describedby': open ? id : (props['aria-describedby'] as string | undefined),
    onMouseEnter: chain('onMouseEnter', show),
    onMouseLeave: chain('onMouseLeave', hide),
    onFocus: chain('onFocus', show),
    onBlur: chain('onBlur', hide),
  });

  return (
    <>
      {trigger}
      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={tipRef}
            id={id}
            role="tooltip"
            style={{ position: 'fixed', top: pos?.top ?? -9999, left: pos?.left ?? -9999 }}
            className={cn(
              'pointer-events-none z-[90] max-w-[260px] rounded-xl bg-ink px-3 py-2 text-[13px] leading-snug font-medium text-canvas shadow-lift animate-pop-in',
              className,
            )}
          >
            {content}
          </div>,
          document.body,
        )}
    </>
  );
}
