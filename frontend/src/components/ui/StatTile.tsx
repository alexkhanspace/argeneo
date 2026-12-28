import type { ReactNode } from 'react';
import { ArrowDownRight, ArrowRight, ArrowUpRight } from 'lucide-react';
import { cn } from '@/lib/cn';
import { toneSoft, type Tone } from './tones';

export interface StatTrend {
  /** Texte de la tendance (« −8 % », « +3,20 € »). */
  label: string;
  direction: 'up' | 'down' | 'flat';
  /** La tendance est-elle bonne ? (vert si oui, tomate sinon ; neutre si non précisé). */
  positive?: boolean;
}

export interface StatTileProps {
  /** Icône lucide ou emoji. */
  icon?: ReactNode;
  label: ReactNode;
  value: ReactNode;
  /** Texte d'appoint sous la valeur. */
  hint?: ReactNode;
  trend?: StatTrend;
  tone?: Exclude<Tone, 'danger'>;
  size?: 'sm' | 'md';
  className?: string;
}

/** Tuile de statistique : icône teintée, valeur en Fraunces, libellé, tendance. */
export function StatTile({ icon, label, value, hint, trend, tone = 'tomato', size = 'md', className }: StatTileProps) {
  const TrendIcon = trend?.direction === 'up' ? ArrowUpRight : trend?.direction === 'down' ? ArrowDownRight : ArrowRight;
  return (
    <div className={cn('relative flex min-w-0 flex-col overflow-hidden rounded-3xl border border-line/70 bg-surface shadow-card', size === 'sm' ? 'gap-2 p-3.5' : 'gap-3 p-4 sm:p-5', className)}>
      <div className="flex items-start justify-between gap-2">
        {icon && (
          <span className={cn('inline-flex shrink-0 items-center justify-center rounded-2xl leading-none [&_svg]:size-5', size === 'sm' ? 'size-9 text-lg' : 'size-11 text-xl', toneSoft[tone])} aria-hidden="true">
            {icon}
          </span>
        )}
        {trend && (
          <span
            className={cn(
              'tabular inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-xs font-bold',
              trend.positive === undefined ? 'bg-surface-3 text-ink-soft' : trend.positive ? 'bg-basil-soft text-basil-ink' : 'bg-tomato-soft text-tomato-ink',
            )}
          >
            <TrendIcon className="size-3.5" aria-hidden="true" />
            {trend.label}
          </span>
        )}
      </div>
      <div className="min-w-0">
        <div className={cn('tabular truncate font-display leading-none font-semibold tracking-[-0.02em] text-ink', size === 'sm' ? 'text-2xl' : 'text-[30px]')}>{value}</div>
        <div className="mt-1.5 truncate text-[13px] font-semibold text-ink-soft">{label}</div>
        {hint && <div className="mt-0.5 truncate text-xs text-ink-soft">{hint}</div>}
      </div>
    </div>
  );
}
