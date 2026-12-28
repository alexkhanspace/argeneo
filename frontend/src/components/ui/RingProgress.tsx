import type { ReactNode } from 'react';
import { motion } from 'motion/react';
import { cn } from '@/lib/cn';
import { toneVar, type Tone } from './tones';
import { ratioTone } from './ProgressBar';

export interface RingProgressProps {
  /** Valeur entre 0 et 1. */
  value: number;
  /** Diamètre en px (défaut 48). */
  size?: number;
  /** Épaisseur du trait en px (défaut size / 9). */
  thickness?: number;
  tone?: Exclude<Tone, 'neutral'> | 'auto';
  /** Contenu central (défaut : pourcentage). null = rien. */
  children?: ReactNode;
  'aria-label'?: string;
  className?: string;
}

/** Petit anneau de progression (ex. « 5/7 repas planifiés »). */
export function RingProgress({ value, size = 48, thickness, tone = 'basil', children, className, ...rest }: RingProgressProps) {
  const v = Number.isFinite(value) ? value : 0;
  const clamped = Math.max(0, Math.min(1, v));
  const stroke = thickness ?? Math.max(3, Math.round(size / 9));
  const r = (size - stroke) / 2;
  const color = toneVar[tone === 'auto' ? ratioTone(v) : tone];
  const pct = Math.round(clamped * 100);
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      aria-label={rest['aria-label']}
      className={cn('relative inline-flex shrink-0 items-center justify-center', className)}
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--color-surface-3)" strokeWidth={stroke} />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: clamped }}
          transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
          style={{ opacity: clamped === 0 ? 0 : 1 }}
        />
      </svg>
      <span className="tabular absolute inset-0 flex items-center justify-center text-center leading-none font-bold text-ink" style={{ fontSize: Math.max(9, size * (children === undefined ? 0.21 : 0.24)) }}>
        {children === undefined ? `${pct}\u00A0%` : children}
      </span>
    </div>
  );
}
