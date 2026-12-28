import { useMemo, useState } from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip, type TooltipContentProps } from 'recharts';
import type { NameType, ValueType } from 'recharts/types/component/DefaultTooltipContent';
import { ChevronDown } from 'lucide-react';
import type { CatalogStats, RayonCode, RayonRef } from '@shared/api-types';
import { useReference } from '@/api/queries/reference';
import { Button } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatPercent } from '@/lib/format';
import { usePrefersReducedMotion } from '@/lib/hooks';
import { formatCount } from './format';

/** Parts nommées dans l'anneau ; le reste est regroupé dans « Autres rayons ». */
const TOP_PARTS = 5;
/**
 * Palette catégorielle (ordre fixe, du plus gros rayon au 5e), validée daltonisme et contraste
 * sur les surfaces claire (#ffffff) et sombre (#221b17) ; valeurs sombres via la variante `dark:`.
 */
const SLOT_VARS = ['var(--viz-1)', 'var(--viz-2)', 'var(--viz-3)', 'var(--viz-4)', 'var(--viz-5)'];
const PALETTE_CLASSES =
  '[--viz-1:#257de0] [--viz-2:#f47230] [--viz-3:#00b894] [--viz-4:#f2a600] [--viz-5:#ee7fac] ' +
  'dark:[--viz-1:#338ced] dark:[--viz-2:#e76624] dark:[--viz-3:#00a888] dark:[--viz-4:#d28e05] dark:[--viz-5:#e24d8b]';
const OTHER_COLOR = 'color-mix(in oklab, var(--color-ink-faint) 45%, var(--color-surface))';

interface Slice {
  key: RayonCode | 'other';
  label: string;
  emoji: string;
  color: string;
  count: number;
  share: number;
}

interface Row {
  rayon: RayonRef;
  count: number;
  share: number;
}

export interface RayonDonutProps {
  byRayon: CatalogStats['byRayon'];
  /** Rayon sélectionné (filtre du catalogue). */
  selected?: RayonCode | null;
  onSelect?: (rayon: RayonCode) => void;
  className?: string;
}

/**
 * Répartition des produits disponibles par rayon : anneau (5 premiers rayons + « Autres »),
 * total au centre, et liste classée de tous les rayons (nom, part, nombre) qui sert aussi de filtre.
 */
export function RayonDonut({ byRayon, selected, onSelect, className }: RayonDonutProps) {
  const { data: ref } = useReference();
  const reduced = usePrefersReducedMotion();
  const [expanded, setExpanded] = useState(false);

  const { rows, slices, total } = useMemo(() => {
    const byCode = new Map((ref?.rayons ?? []).map((r) => [r.code, r]));
    const sum = byRayon.reduce((s, r) => s + r.count, 0);
    const ranked: Row[] = byRayon
      .filter((r) => r.count > 0 && byCode.has(r.rayon))
      .map((r) => ({ rayon: byCode.get(r.rayon) as RayonRef, count: r.count, share: sum ? r.count / sum : 0 }))
      .sort((a, b) => b.count - a.count);
    const top = ranked.slice(0, TOP_PARTS);
    const rest = ranked.slice(TOP_PARTS);
    const restCount = rest.reduce((s, r) => s + r.count, 0);
    const out: Slice[] = top.map((r, i) => ({ key: r.rayon.code, label: r.rayon.label, emoji: r.rayon.emoji, color: SLOT_VARS[i], count: r.count, share: r.share }));
    if (restCount > 0) out.push({ key: 'other', label: `${rest.length} autres rayons`, emoji: '🛒', color: OTHER_COLOR, count: restCount, share: sum ? restCount / sum : 0 });
    return { rows: ranked, slices: out, total: sum };
  }, [byRayon, ref]);

  if (!total) return null;
  const colorOf = new Map(slices.map((s) => [s.key, s.color]));
  const visibleRows = expanded ? rows : rows.slice(0, TOP_PARTS);
  const max = rows[0]?.count ?? 1;

  return (
    <div className={cn('grid items-center gap-5 sm:grid-cols-[minmax(0,180px)_minmax(0,1fr)]', PALETTE_CLASSES, className)}>
      <div className="relative mx-auto aspect-square w-full max-w-[200px]">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={slices}
              dataKey="count"
              nameKey="label"
              innerRadius="64%"
              outerRadius="100%"
              startAngle={90}
              endAngle={-270}
              stroke="var(--color-surface)"
              strokeWidth={2}
              cornerRadius={4}
              isAnimationActive={!reduced}
              animationDuration={500}
            >
              {slices.map((s) => (
                <Cell key={s.key} fill={s.color} />
              ))}
            </Pie>
            <Tooltip content={DonutTooltip} wrapperStyle={{ outline: 'none', zIndex: 5 }} />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="tabular font-display text-[26px] leading-none font-semibold tracking-[-0.02em] text-ink">{formatCount(total)}</span>
          <span className="mt-1 text-xs font-semibold text-ink-soft">produits</span>
        </div>
      </div>

      <div className="min-w-0">
        <ul className="flex flex-col gap-0.5" aria-label="Produits disponibles par rayon">
          {visibleRows.map((r) => {
            const isSel = selected === r.rayon.code;
            const content = (
              <>
                <span className="size-3 shrink-0 rounded-full" style={{ background: colorOf.get(r.rayon.code) ?? OTHER_COLOR }} aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-sm font-semibold text-ink">
                      <span aria-hidden="true">{r.rayon.emoji}</span> {r.rayon.label}
                    </span>
                    <span className="tabular shrink-0 text-sm font-semibold text-ink">{formatCount(r.count)}</span>
                  </span>
                  <span className="mt-1 flex items-center gap-2">
                    <span className="block h-1.5 flex-1 overflow-hidden rounded-full bg-surface-3" aria-hidden="true">
                      <span className="block h-full rounded-full bg-ink-faint/60" style={{ width: `${Math.max(2, (r.count / max) * 100)}%` }} />
                    </span>
                    <span className="tabular w-10 shrink-0 text-right text-xs text-ink-soft">{formatPercent(r.share)}</span>
                  </span>
                </span>
              </>
            );
            return (
              <li key={r.rayon.code}>
                {onSelect ? (
                  <button
                    type="button"
                    onClick={() => onSelect(r.rayon.code)}
                    aria-pressed={isSel}
                    className={cn('flex min-h-11 w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-surface-2', isSel && 'bg-tomato-soft/70 hover:bg-tomato-soft')}
                  >
                    {content}
                  </button>
                ) : (
                  <div className="flex min-h-11 items-center gap-2.5 px-2 py-1.5">{content}</div>
                )}
              </li>
            );
          })}
        </ul>
        {rows.length > TOP_PARTS && (
          <Button
            variant="ghost"
            size="sm"
            className="mt-1"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
            rightIcon={<ChevronDown className={cn('transition-transform', expanded && 'rotate-180')} />}
          >
            {expanded ? 'Réduire' : `Voir les ${rows.length} rayons`}
          </Button>
        )}
      </div>
    </div>
  );
}

function DonutTooltip({ active, payload }: TooltipContentProps<ValueType, NameType>) {
  if (!active || !payload?.length) return null;
  const s = payload[0].payload as Slice;
  return (
    <div className="rounded-xl border border-line/70 bg-surface px-3 py-2 text-sm shadow-lift">
      <div className="tabular font-semibold text-ink">
        {formatCount(s.count)} · {formatPercent(s.share)}
      </div>
      <div className="flex items-center gap-1.5 text-[13px] text-ink-soft">
        <span className="h-0.5 w-3 rounded-full" style={{ background: s.color }} aria-hidden="true" />
        {s.emoji} {s.label}
      </div>
    </div>
  );
}
