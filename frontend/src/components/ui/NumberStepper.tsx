import { Minus, Plus } from 'lucide-react';
import { cn } from '@/lib/cn';
import { formatNumber } from '@/lib/format';

export interface NumberStepperProps {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  /** Libellé accessible (ex. « Nombre de personnes »). */
  'aria-label': string;
  /** Texte après la valeur (« pers. », « portions »), ou fonction selon la valeur. */
  suffix?: string | ((value: number) => string);
  size?: 'sm' | 'md' | 'lg';
  disabled?: boolean;
  className?: string;
}

const SIZES = {
  sm: { wrap: 'h-10 gap-0.5 p-0.5', btn: "size-9 relative after:absolute after:inset-x-0 after:-inset-y-1 after:content-['']", icon: 'size-4', value: 'min-w-10 text-sm' },
  md: { wrap: 'h-12 gap-1 p-0.5', btn: 'size-11', icon: 'size-[18px]', value: 'min-w-12 text-base' },
  lg: { wrap: 'h-14 gap-1 p-1', btn: 'size-12', icon: 'size-5', value: 'min-w-16 text-xl' },
} as const;

/** Compteur « − 4 personnes + » (portions, personnes, quantités). Flèches clavier ↑ ↓ sur les boutons. */
export function NumberStepper({ value, onChange, min = 0, max = Number.POSITIVE_INFINITY, step = 1, suffix, size = 'md', disabled, className, ...rest }: NumberStepperProps) {
  const s = SIZES[size];
  const clamp = (v: number) => Math.min(max, Math.max(min, Math.round(v * 1000) / 1000));
  const dec = () => onChange(clamp(value - step));
  const inc = () => onChange(clamp(value + step));
  const suffixText = typeof suffix === 'function' ? suffix(value) : suffix;
  const btn = cn(
    'inline-flex shrink-0 items-center justify-center rounded-full bg-surface text-ink shadow-soft transition-[transform,background-color,opacity] duration-150 hover:bg-tomato-soft hover:text-tomato-ink active:scale-90 disabled:pointer-events-none disabled:opacity-35',
    s.btn,
  );
  const label = rest['aria-label'];
  return (
    <div
      role="group"
      aria-label={label}
      onKeyDown={(e) => {
        if (disabled) return;
        if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
          e.preventDefault();
          inc();
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
          e.preventDefault();
          dec();
        }
      }}
      className={cn('inline-flex items-center self-start rounded-full bg-surface-3/70 select-none', s.wrap, disabled && 'opacity-60', className)}
    >
      <button type="button" aria-label={`Diminuer (${label})`} className={btn} onClick={dec} disabled={disabled || value <= min}>
        <Minus className={s.icon} strokeWidth={2.5} aria-hidden="true" />
      </button>
      <output aria-live="polite" className={cn('tabular flex flex-col items-center px-1 text-center leading-none font-display font-semibold text-ink', s.value)}>
        <span>{formatNumber(value)}</span>
        {suffixText && <span className="mt-0.5 font-sans text-[10px] font-semibold tracking-wide text-ink-soft">{suffixText}</span>}
      </output>
      <button type="button" aria-label={`Augmenter (${label})`} className={btn} onClick={inc} disabled={disabled || value >= max}>
        <Plus className={s.icon} strokeWidth={2.5} aria-hidden="true" />
      </button>
    </div>
  );
}
