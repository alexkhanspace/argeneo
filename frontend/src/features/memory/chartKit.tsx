import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { formatEuros } from '@/lib/format';

/**
 * Palette des séries des graphiques de l'historique (catégorielle, ordre fixe), validée
 * (séparation daltonisme et contraste) sur les surfaces claire #ffffff et sombre #221b17 :
 *   --viz-est (estimé) bleu, --viz-real (réel) orange ; --viz-muted = repère neutre (budget, barres non mises en avant).
 * Mêmes teintes que RayonDonut du catalogue (cohérence visuelle).
 */
export const VIZ_CLASSES =
  '[--viz-est:#257de0] [--viz-real:#f47230] [--viz-hi:#f47230] dark:[--viz-est:#338ced] dark:[--viz-real:#e76624] dark:[--viz-hi:#e76624] ' +
  '[--viz-muted:color-mix(in_oklab,var(--color-ink-faint)_42%,var(--color-surface))]';

/** Couleurs CSS à passer aux marques recharts. */
export const VIZ = {
  estimated: 'var(--viz-est)',
  actual: 'var(--viz-real)',
  highlight: 'var(--viz-hi)',
  muted: 'var(--viz-muted)',
  grid: 'var(--color-line)',
  axis: 'var(--color-ink-soft)',
} as const;

/** Graduations des axes (texte secondaire, 12 px, chiffres tabulaires). */
export const AXIS_TICK = { fill: 'var(--color-ink-soft)', fontSize: 12, fontVariantNumeric: 'tabular-nums' } as const;

/** Montant d'axe : « 0 € », « 80 € », « 1 200 € ». */
export function euroTick(euros: number): string {
  return formatEuros(Math.round(euros) * 100, { compact: true });
}

/** Pastille de légende (la couleur est portée par la marque, jamais par le texte). */
export function LegendSwatch({ color, shape = 'bar' }: { color: string; shape?: 'bar' | 'dot' | 'line' }) {
  return (
    <span
      aria-hidden="true"
      className={cn('inline-block shrink-0', shape === 'dot' ? 'size-2.5 rounded-full' : shape === 'line' ? 'h-0.5 w-3.5 rounded-full' : 'h-3 w-2 rounded-[3px]')}
      style={{ background: color }}
    />
  );
}

export function ChartLegend({ items, className }: { items: { label: ReactNode; color: string; shape?: 'bar' | 'dot' | 'line' }[]; className?: string }) {
  return (
    <ul className={cn('flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px] font-semibold text-ink-soft', className)}>
      {items.map((it, i) => (
        <li key={i} className="inline-flex items-center gap-1.5">
          <LegendSwatch color={it.color} shape={it.shape} />
          {it.label}
        </li>
      ))}
    </ul>
  );
}

/** Cadre d'info-bulle commun aux graphiques. */
export function TooltipBox({ title, children }: { title?: ReactNode; children: ReactNode }) {
  return (
    <div className="min-w-[150px] rounded-xl border border-line/70 bg-surface px-3 py-2 text-sm shadow-lift">
      {title && <div className="mb-1 font-semibold text-ink">{title}</div>}
      {children}
    </div>
  );
}

export function TooltipRow({ color, label, value, shape = 'bar' }: { color?: string; label: ReactNode; value: ReactNode; shape?: 'bar' | 'dot' | 'line' }) {
  return (
    <div className="flex items-center justify-between gap-4 text-[13px]">
      <span className="inline-flex items-center gap-1.5 text-ink-soft">
        {color && <LegendSwatch color={color} shape={shape} />}
        {label}
      </span>
      <span className="tabular font-semibold text-ink">{value}</span>
    </div>
  );
}

/** Tableau de données repliable (accès aux valeurs sans survol ni couleur). */
export function DataTableToggle({ summary = 'Voir les chiffres', children }: { summary?: string; children: ReactNode }) {
  return (
    <details className="group mt-3">
      <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-full px-1 text-[13px] font-semibold text-ink-soft hover:text-ink [&::-webkit-details-marker]:hidden">
        <span className="transition-transform group-open:rotate-90" aria-hidden="true">
          ▸
        </span>
        {summary}
      </summary>
      <div className="mt-2 overflow-x-auto rounded-2xl border border-line/70">{children}</div>
    </details>
  );
}
