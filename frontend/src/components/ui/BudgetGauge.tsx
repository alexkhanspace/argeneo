import type { ReactNode } from 'react';
import { motion } from 'motion/react';
import { cn } from '@/lib/cn';
import { formatEuros } from '@/lib/format';
import { toneVar } from './tones';
import { ratioTone } from './ProgressBar';

export interface BudgetGaugeProps {
  /** Montant principal en centimes (dépensé ou estimé). */
  valueCents: number;
  /** Budget en centimes ; null = pas de budget défini. */
  budgetCents: number | null | undefined;
  /** Montant prévisionnel supplémentaire (arc plus clair au-delà de la valeur), ex. liste en cours. */
  previewCents?: number | null;
  /** Repère sur l'arc (ex. budget conseillé). */
  markerCents?: number | null;
  markerLabel?: string;
  /** Libellé du montant (« Estimé », « Dépensé »…). */
  label?: string;
  /** semi = demi-cercle (défaut), ring = anneau complet. */
  variant?: 'semi' | 'ring';
  size?: 'sm' | 'md' | 'lg';
  /** Contenu sous la jauge (remplace la ligne « Reste … »). */
  caption?: ReactNode;
  className?: string;
}

const DIM = { sm: 168, md: 220, lg: 280 } as const;

/**
 * Jauge de budget animée (basilic → safran → tomate selon le ratio), « 84,20 € / 120 € ».
 *   <BudgetGauge label="Estimé" valueCents={8420} budgetCents={12000} markerCents={11000} markerLabel="Conseillé" />
 */
export function BudgetGauge({ valueCents, budgetCents, previewCents, markerCents, markerLabel = 'Conseillé', label, variant = 'semi', size = 'md', caption, className }: BudgetGaugeProps) {
  const hasBudget = typeof budgetCents === 'number' && budgetCents > 0;
  const ratio = hasBudget ? valueCents / budgetCents : 0;
  const previewRatio = hasBudget && previewCents ? (valueCents + previewCents) / budgetCents : ratio;
  const tone = hasBudget ? ratioTone(previewRatio) : 'basil';
  const color = toneVar[tone];
  const fill = hasBudget ? Math.min(1, ratio) : 0;
  const previewFill = hasBudget ? Math.min(1, previewRatio) : 0;
  const markerRatio = hasBudget && markerCents ? Math.min(1, markerCents / budgetCents) : null;
  const over = hasBudget ? valueCents + (previewCents ?? 0) - budgetCents : 0;
  const width = DIM[size];
  const semi = variant === 'semi';
  const stroke = size === 'sm' ? 13 : size === 'md' ? 16 : 19;

  // Géométrie (viewBox 200 × 112 en demi-cercle, 200 × 200 en anneau).
  const r = 84;
  const cx = 100;
  const cy = 100;
  const arc = semi ? `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}` : `M ${cx} ${cy - r} A ${r} ${r} 0 1 1 ${cx - 0.01} ${cy - r}`;
  const markerPoint = (t: number, radius: number) => {
    const angle = semi ? Math.PI * (1 - t) : Math.PI / 2 - 2 * Math.PI * t;
    return { x: cx + radius * Math.cos(angle), y: cy - radius * Math.sin(angle) };
  };

  const status = !hasBudget
    ? 'Aucun budget défini'
    : over > 0
      ? `Dépassement de ${formatEuros(over, { auto: true })}`
      : `Reste ${formatEuros(-over, { auto: true })}`;

  const ariaLabel = hasBudget
    ? `${label ? label + ' : ' : ''}${formatEuros(valueCents)} sur un budget de ${formatEuros(budgetCents, { auto: true })}. ${status}.`
    : `${label ? label + ' : ' : ''}${formatEuros(valueCents)}. ${status}.`;

  return (
    <div className={cn('flex flex-col items-center', className)} role="img" aria-label={ariaLabel}>
      <div className="relative" style={{ width, height: semi ? width * 0.56 + 8 : width }}>
        <svg viewBox={semi ? '0 0 200 112' : '0 0 200 200'} width={width} height={semi ? width * 0.56 : width} className="overflow-visible" aria-hidden="true">
          <path d={arc} fill="none" stroke="var(--color-surface-3)" strokeWidth={stroke} strokeLinecap="round" />
          {previewFill > fill && (
            <motion.path
              d={arc}
              fill="none"
              stroke={color}
              strokeOpacity={0.35}
              strokeWidth={stroke}
              strokeLinecap="round"
              initial={{ pathLength: 0 }}
              animate={{ pathLength: previewFill }}
              transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
            />
          )}
          {fill > 0 && (
            <motion.path
              d={arc}
              fill="none"
              stroke={color}
              strokeWidth={stroke}
              strokeLinecap="round"
              initial={{ pathLength: 0 }}
              animate={{ pathLength: fill }}
              transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
            />
          )}
          {markerRatio !== null &&
            (() => {
              // Repère radial qui traverse l'arc (contour clair pour rester lisible sur l'aplat).
              const inner = markerPoint(markerRatio, r - stroke / 2 - 2.5);
              const outer = markerPoint(markerRatio, r + stroke / 2 + 2.5);
              return (
                <g strokeLinecap="round">
                  <line x1={inner.x} y1={inner.y} x2={outer.x} y2={outer.y} stroke="var(--color-surface)" strokeWidth={6.5} />
                  <line x1={inner.x} y1={inner.y} x2={outer.x} y2={outer.y} stroke="var(--color-ink)" strokeWidth={3} />
                </g>
              );
            })()}
        </svg>
        <div className={cn('absolute inset-x-0 flex flex-col items-center text-center', semi ? 'bottom-0' : 'inset-y-0 justify-center')}>
          {label && <span className="text-[11px] font-bold tracking-[0.08em] text-ink-soft uppercase">{label}</span>}
          <span className={cn('tabular font-display leading-tight font-semibold tracking-[-0.02em] text-ink', size === 'sm' ? 'text-2xl' : size === 'md' ? 'text-[32px]' : 'text-[40px]')}>
            {formatEuros(valueCents)}
          </span>
          {hasBudget && <span className="tabular text-[13px] font-semibold text-ink-soft">sur {formatEuros(budgetCents, { auto: true })}</span>}
        </div>
      </div>
      <div className="mt-2.5 flex flex-col items-center gap-1 text-center">
        {caption ?? (
          <span
            className={cn(
              'tabular inline-flex items-center rounded-full px-3 py-1 text-[13px] font-semibold',
              !hasBudget ? 'bg-surface-3 text-ink-soft' : tone === 'basil' ? 'bg-basil-soft text-basil-ink' : tone === 'saffron' ? 'bg-saffron-soft text-saffron-ink' : 'bg-tomato-soft text-tomato-ink',
            )}
          >
            {status}
          </span>
        )}
        {markerRatio !== null && markerCents && (
          <span className="tabular inline-flex items-center gap-1.5 text-xs text-ink-soft">
            <span className="inline-block h-3 w-[3px] rounded-full bg-ink" aria-hidden="true" />
            {markerLabel} : {formatEuros(markerCents, { auto: true })}
          </span>
        )}
      </div>
    </div>
  );
}
