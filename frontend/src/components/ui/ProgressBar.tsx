import type { ReactNode } from 'react';
import { motion } from 'motion/react';
import { cn } from '@/lib/cn';
import { formatPercent } from '@/lib/format';
import type { Tone } from './tones';

export interface ProgressBarProps {
  /** Valeur entre 0 et 1 (bornée à l'affichage). */
  value: number;
  /** Ton fixe, ou 'auto' = basilic → safran → tomate selon la valeur (budget). */
  tone?: Exclude<Tone, 'neutral'> | 'auto';
  size?: 'xs' | 'sm' | 'md';
  /** Libellé à gauche au-dessus de la barre. */
  label?: ReactNode;
  /** Texte à droite au-dessus de la barre (défaut : pourcentage si label fourni). */
  valueLabel?: ReactNode;
  'aria-label'?: string;
  className?: string;
}

const FILL: Record<Exclude<Tone, 'neutral'>, string> = {
  tomato: 'bg-tomato',
  basil: 'bg-basil',
  saffron: 'bg-saffron',
  blueberry: 'bg-blueberry',
  aubergine: 'bg-aubergine',
  danger: 'bg-danger',
};

/** Couleur d'un ratio de budget : ≤ 80 % basilic, ≤ 100 % safran, au-delà tomate. */
export function ratioTone(ratio: number): 'basil' | 'saffron' | 'tomato' {
  if (ratio <= 0.8) return 'basil';
  if (ratio <= 1) return 'saffron';
  return 'tomato';
}

/** Barre de progression arrondie animée. */
export function ProgressBar({ value, tone = 'tomato', size = 'sm', label, valueLabel, className, ...rest }: ProgressBarProps) {
  const v = Number.isFinite(value) ? value : 0;
  const clamped = Math.max(0, Math.min(1, v));
  const t = tone === 'auto' ? ratioTone(v) : tone;
  const right = valueLabel ?? (label ? formatPercent(clamped) : null);
  return (
    <div className={cn('w-full', className)}>
      {(label || right) && (
        <div className="mb-1.5 flex items-baseline justify-between gap-2 text-[13px]">
          <span className="font-semibold text-ink">{label}</span>
          {right && <span className="tabular font-semibold text-ink-soft">{right}</span>}
        </div>
      )}
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(clamped * 100)}
        aria-label={rest['aria-label'] ?? (typeof label === 'string' ? label : undefined)}
        className={cn('w-full overflow-hidden rounded-full bg-surface-3', size === 'xs' ? 'h-1.5' : size === 'sm' ? 'h-2.5' : 'h-3.5')}
      >
        <motion.div
          className={cn('h-full rounded-full', FILL[t])}
          initial={{ width: 0 }}
          animate={{ width: `${clamped * 100}%` }}
          transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
        />
      </div>
    </div>
  );
}
