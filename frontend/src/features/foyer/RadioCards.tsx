import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { cn } from '@/lib/cn';

export interface RadioCardOption<T extends string> {
  value: T;
  label: ReactNode;
  emoji?: string;
  description?: ReactNode;
  /** Contenu à droite (montant, badge). */
  aside?: ReactNode;
  disabled?: boolean;
}

export interface RadioCardsProps<T extends string> {
  value: T | null;
  onChange: (value: T) => void;
  options: RadioCardOption<T>[];
  'aria-label': string;
  /** Classes de la grille (ex. « sm:grid-cols-3 »). */
  className?: string;
  size?: 'sm' | 'md';
}

/**
 * Choix exclusif en cartes (radiogroup, flèches clavier) : niveau d'activité, objectif, niveau de budget.
 */
export function RadioCards<T extends string>({ value, onChange, options, className, size = 'md', ...rest }: RadioCardsProps<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const enabled = options.filter((o) => !o.disabled);
  const focusIndex = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const idx = enabled.findIndex((o) => o.value === value);
    let next = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (idx + 1) % enabled.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (idx - 1 + enabled.length) % enabled.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = enabled.length - 1;
    if (next < 0) return;
    e.preventDefault();
    const opt = enabled[next];
    onChange(opt.value);
    refs.current[options.indexOf(opt)]?.focus();
  };

  return (
    <div role="radiogroup" aria-label={rest['aria-label']} onKeyDown={onKeyDown} className={cn('grid grid-cols-1 gap-2', className)}>
      {options.map((o, i) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={i === focusIndex ? 0 : -1}
            disabled={o.disabled}
            onClick={() => onChange(o.value)}
            className={cn(
              'group relative flex w-full min-w-0 items-center gap-3 rounded-2xl border text-left transition-[border-color,background-color,box-shadow,transform] duration-150 active:scale-[0.99] disabled:opacity-45',
              size === 'sm' ? 'min-h-12 px-3 py-2' : 'min-h-14 px-3.5 py-3',
              active
                ? 'border-tomato bg-tomato-soft/70 shadow-[0_0_0_3px_color-mix(in_oklab,var(--color-tomato)_16%,transparent)]'
                : 'border-line-strong bg-surface hover:border-ink-faint/60 hover:bg-surface-2',
            )}
          >
            {o.emoji && (
              <span
                className={cn(
                  'inline-flex shrink-0 items-center justify-center rounded-xl leading-none transition-transform duration-200 group-active:scale-90',
                  size === 'sm' ? 'size-9 text-lg' : 'size-10 text-xl',
                  active ? 'bg-surface' : 'bg-surface-2',
                )}
                aria-hidden="true"
              >
                {o.emoji}
              </span>
            )}
            <span className="min-w-0 flex-1">
              <span className={cn('block font-semibold text-ink', size === 'sm' ? 'text-sm' : 'text-[15px]')}>{o.label}</span>
              {o.description && <span className="mt-0.5 block text-[13px] leading-snug text-ink-soft">{o.description}</span>}
            </span>
            {o.aside && <span className="shrink-0">{o.aside}</span>}
            <span
              aria-hidden="true"
              className={cn(
                'inline-flex size-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors',
                active ? 'border-tomato-strong bg-tomato-strong text-white' : 'border-line-strong bg-surface',
              )}
            >
              {active && <Check className="size-3" strokeWidth={3.5} />}
            </span>
          </button>
        );
      })}
    </div>
  );
}
