import type { ComponentProps, ReactNode } from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { toneBorder, toneSoft, toneSolid, toneText, type Tone } from './tones';

export interface BadgeProps extends ComponentProps<'span'> {
  tone?: Tone;
  /** soft (défaut) = fond teinté ; solid = aplat ; outline = contour. */
  variant?: 'soft' | 'solid' | 'outline';
  size?: 'sm' | 'md';
  /** Icône lucide ou emoji avant le texte. */
  icon?: ReactNode;
}

/** Pastille d'information : <Badge tone="basil" icon={<Leaf />}>De saison</Badge> */
export function Badge({ tone = 'neutral', variant = 'soft', size = 'sm', icon, className, children, ...rest }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex max-w-full shrink-0 items-center gap-1 rounded-full font-semibold whitespace-nowrap',
        size === 'sm' ? 'h-6 px-2.5 text-xs [&_svg]:size-3.5' : 'h-7 px-3 text-[13px] [&_svg]:size-4',
        variant === 'soft' && toneSoft[tone],
        variant === 'solid' && toneSolid[tone],
        variant === 'outline' && cn('border bg-transparent', toneBorder[tone], toneText[tone]),
        className,
      )}
      {...rest}
    >
      {icon && <span className="inline-flex shrink-0 leading-none">{icon}</span>}
      <span className="truncate">{children}</span>
    </span>
  );
}

export interface ChipProps extends Omit<ComponentProps<'button'>, 'onChange'> {
  /** Sélectionnée (filtre actif) : aria-pressed. */
  selected?: boolean;
  tone?: Exclude<Tone, 'neutral' | 'danger'>;
  icon?: ReactNode;
  /** Compteur affiché à droite. */
  count?: number;
  /** Affiche une croix et appelle onRemove (ex. tag). */
  onRemove?: () => void;
  size?: 'sm' | 'md';
}

const CHIP_SELECTED = {
  tomato: 'bg-tomato-strong text-white border-transparent',
  basil: 'bg-basil-strong text-white border-transparent',
  saffron: 'bg-saffron-strong text-[#2b2118] border-transparent',
  blueberry: 'bg-blueberry-strong text-white border-transparent',
  aubergine: 'bg-aubergine-strong text-white border-transparent',
} as const;

/**
 * Puce sélectionnable (filtres) :
 *   <Chip selected={fast} onClick={() => setFast(!fast)} icon="⚡">Rapide</Chip>
 * Avec onRemove, une croix permet de la retirer (le clic principal reste disponible).
 */
export function Chip({ selected = false, tone = 'tomato', icon, count, onRemove, size = 'md', className, children, type = 'button', ...rest }: ChipProps) {
  const body = (
    <>
      {icon && <span className="inline-flex shrink-0 text-[1.05em] leading-none [&_svg]:size-4">{icon}</span>}
      <span className="truncate">{children}</span>
      {count !== undefined && (
        <span className={cn('tabular rounded-full px-1.5 text-[11px] leading-5 font-bold', selected ? 'bg-white/25' : 'bg-surface-3 text-ink-soft')}>{count}</span>
      )}
    </>
  );
  const base = cn(
    'inline-flex max-w-full shrink-0 items-center gap-1.5 rounded-full border font-semibold whitespace-nowrap transition-[background-color,color,border-color,transform] duration-150 active:scale-[0.96]',
    size === 'sm' ? 'h-8 px-3 text-[13px]' : 'h-10 px-4 text-sm',
    selected ? CHIP_SELECTED[tone] : 'border-line-strong bg-surface text-ink hover:border-ink-faint/50 hover:bg-surface-2',
    className,
  );
  if (onRemove) {
    return (
      <span className={cn(base, 'pr-1')}>
        <button type={type} aria-pressed={rest.onClick ? selected : undefined} className="inline-flex min-w-0 items-center gap-1.5 rounded-full" {...rest}>
          {body}
        </button>
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Retirer ${typeof children === 'string' ? children : ''}`.trim()}
          className={cn('relative ml-0.5 inline-flex size-7 items-center justify-center rounded-full transition-colors', selected ? 'hover:bg-white/20' : 'text-ink-soft hover:bg-surface-3 hover:text-ink', "after:absolute after:-inset-2 after:content-['']")}
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      </span>
    );
  }
  return (
    <button type={type} aria-pressed={selected} className={cn(base, "relative after:absolute after:inset-x-0 after:-inset-y-1 after:content-['']")} {...rest}>
      {body}
    </button>
  );
}
