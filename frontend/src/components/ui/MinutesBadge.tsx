import { Clock } from 'lucide-react';
import { cn } from '@/lib/cn';
import { formatMinutes } from '@/lib/format';

export interface MinutesBadgeProps {
  minutes: number | null | undefined;
  size?: 'sm' | 'md';
  /** surface = pastille claire (sur photo), soft = teintée, plain = texte seul. */
  variant?: 'soft' | 'surface' | 'plain';
  /** Seuil « rapide » (minutes) : teinte basilic en dessous (défaut 30). */
  fastUnder?: number;
  className?: string;
}

/** Durée « ⏱ 25 min » (verte si rapide). Rien si la durée est inconnue. */
export function MinutesBadge({ minutes, size = 'sm', variant = 'soft', fastUnder = 30, className }: MinutesBadgeProps) {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes) || minutes <= 0) return null;
  const fast = minutes <= fastUnder;
  return (
    <span
      className={cn(
        'tabular inline-flex shrink-0 items-center gap-1 rounded-full font-semibold whitespace-nowrap',
        size === 'sm' ? 'h-6 px-2 text-xs [&_svg]:size-3.5' : 'h-7 px-2.5 text-[13px] [&_svg]:size-4',
        variant === 'soft' && (fast ? 'bg-basil-soft text-basil-ink' : 'bg-surface-3 text-ink-soft'),
        variant === 'surface' && 'bg-surface/90 text-ink shadow-soft backdrop-blur',
        variant === 'plain' && cn('px-0', fast ? 'text-basil-ink' : 'text-ink-soft'),
        className,
      )}
    >
      <Clock aria-hidden="true" />
      <span className="sr-only">Durée : </span>
      {formatMinutes(minutes)}
    </span>
  );
}
