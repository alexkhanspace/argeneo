import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { cn } from '@/lib/cn';

export interface TabItem<T extends string> {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  /** Compteur à droite du libellé. */
  count?: number;
  disabled?: boolean;
}

export interface TabsProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  items: TabItem<T>[];
  /** Préfixe d'id : les onglets ont l'id `${id}-tab-${value}` et contrôlent `${id}-panel-${value}` (voir TabPanel). */
  id?: string;
  'aria-label'?: string;
  /** underline (défaut) = soulignement animé ; pills = pastilles. */
  variant?: 'underline' | 'pills';
  className?: string;
}

/**
 * Onglets accessibles (flèches gauche/droite), défilement horizontal si trop nombreux.
 *   <Tabs id="recettes" value={tab} onChange={setTab} items={[{ value: 'toutes', label: 'Toutes', count: 42 }, …]} />
 *   <TabPanel tabsId="recettes" value="toutes" active={tab === 'toutes'}>…</TabPanel>
 */
export function Tabs<T extends string>({ value, onChange, items, id, variant = 'underline', className, ...rest }: TabsProps<T>) {
  const autoId = useId();
  const base = id ?? `tabs${autoId.replace(/:/g, '')}`;
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const enabled = items.filter((t) => !t.disabled);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const idx = enabled.findIndex((t) => t.value === value);
    let next = -1;
    if (e.key === 'ArrowRight') next = (idx + 1) % enabled.length;
    else if (e.key === 'ArrowLeft') next = (idx - 1 + enabled.length) % enabled.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = enabled.length - 1;
    if (next < 0) return;
    e.preventDefault();
    const t = enabled[next];
    onChange(t.value);
    const el = refs.current[items.indexOf(t)];
    el?.focus();
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };

  return (
    <div
      role="tablist"
      aria-label={rest['aria-label']}
      onKeyDown={onKeyDown}
      className={cn(
        'no-scrollbar flex max-w-full items-center overflow-x-auto',
        variant === 'underline' ? 'gap-1 border-b border-line' : 'gap-1.5',
        className,
      )}
    >
      {items.map((t, i) => {
        const active = t.value === value;
        return (
          <button
            key={t.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            id={`${base}-tab-${t.value}`}
            type="button"
            role="tab"
            aria-selected={active}
            aria-controls={`${base}-panel-${t.value}`}
            tabIndex={active ? 0 : -1}
            disabled={t.disabled}
            onClick={() => onChange(t.value)}
            className={cn(
              'relative inline-flex h-11 shrink-0 items-center gap-2 px-3 text-sm font-semibold whitespace-nowrap transition-colors duration-150 disabled:opacity-40 [&_svg]:size-4',
              variant === 'pills' && 'rounded-full',
              active ? (variant === 'pills' ? 'text-canvas' : 'text-ink') : 'text-ink-soft hover:text-ink',
            )}
          >
            {active && variant === 'underline' && (
              <motion.span layoutId={`${base}-ind`} className="absolute inset-x-2 -bottom-px h-[3px] rounded-full bg-tomato" transition={{ type: 'spring', stiffness: 500, damping: 40 }} />
            )}
            {active && variant === 'pills' && (
              <motion.span layoutId={`${base}-ind`} className="absolute inset-0 rounded-full bg-ink" transition={{ type: 'spring', stiffness: 500, damping: 40 }} />
            )}
            <span className="relative inline-flex items-center gap-2">
              {t.icon}
              {t.label}
              {t.count !== undefined && (
                <span
                  className={cn(
                    'tabular rounded-full px-1.5 text-[11px] leading-5 font-bold',
                    active ? (variant === 'pills' ? 'bg-canvas/20 text-canvas' : 'bg-tomato-soft text-tomato-ink') : 'bg-surface-3 text-ink-soft',
                  )}
                >
                  {t.count}
                </span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export interface TabPanelProps {
  tabsId: string;
  value: string;
  active: boolean;
  children: ReactNode;
  className?: string;
}

/** Panneau associé à un onglet (rendu seulement s'il est actif). */
export function TabPanel({ tabsId, value, active, children, className }: TabPanelProps) {
  if (!active) return null;
  return (
    <div role="tabpanel" id={`${tabsId}-panel-${value}`} aria-labelledby={`${tabsId}-tab-${value}`} tabIndex={0} className={cn('focus-visible:outline-offset-4', className)}>
      {children}
    </div>
  );
}
