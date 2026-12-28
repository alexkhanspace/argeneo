import { useMemo, useState } from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip, type TooltipContentProps } from 'recharts';
import type { NameType, ValueType } from 'recharts/types/component/DefaultTooltipContent';
import { ChevronDown } from 'lucide-react';
import type { RayonCode, StatsResponse } from '@shared/api-types';
import { useReference } from '@/api/queries/reference';
import { Button } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatEuros, formatPercent } from '@/lib/format';
import { usePrefersReducedMotion } from '@/lib/hooks';
import { TooltipBox, TooltipRow } from './chartKit';

/** Parts nommées dans l'anneau ; le reste est regroupé dans « Autres rayons ». */
const TOP_PARTS = 5;
const OTHER_COLOR = 'color-mix(in oklab, var(--color-ink-faint) 45%, var(--color-surface))';
const FALLBACK = { label: 'Autre', emoji: '🛒', color: '#99A3A4' };

interface Row {
  key: RayonCode | 'other';
  label: string;
  emoji: string;
  color: string;
  cents: number;
  share: number;
}

export interface RayonSpendDonutProps {
  spendByRayon: StatsResponse['spendByRayon'];
  className?: string;
}

/** Dépenses par rayon (articles cochés des listes terminées) : anneau aux couleurs du référentiel + liste classée. */
export function RayonSpendDonut({ spendByRayon, className }: RayonSpendDonutProps) {
  const { data: ref } = useReference();
  const reduced = usePrefersReducedMotion();
  const [expanded, setExpanded] = useState(false);

  const { rows, slices, total } = useMemo(() => {
    const byCode = new Map((ref?.rayons ?? []).map((r) => [r.code, r]));
    const sum = spendByRayon.reduce((s, r) => s + Math.max(0, r.cents), 0);
    const ranked: Row[] = spendByRayon
      .filter((r) => r.cents > 0)
      .map((r) => {
        const rr = byCode.get(r.rayon);
        return {
          key: r.rayon,
          label: rr?.label ?? FALLBACK.label,
          emoji: rr?.emoji ?? FALLBACK.emoji,
          color: rr?.color ?? FALLBACK.color,
          cents: r.cents,
          share: sum ? r.cents / sum : 0,
        };
      })
      .sort((a, b) => b.cents - a.cents);
    const top = ranked.slice(0, TOP_PARTS);
    const rest = ranked.slice(TOP_PARTS);
    const restCents = rest.reduce((s, r) => s + r.cents, 0);
    const out: Row[] = [...top];
    if (restCents > 0)
      out.push({
        key: 'other',
        label: `${rest.length} autres rayons`,
        emoji: '🛒',
        color: OTHER_COLOR,
        cents: restCents,
        share: sum ? restCents / sum : 0,
      });
    return { rows: ranked, slices: out, total: sum };
  }, [spendByRayon, ref]);

  if (!total) return null;
  const inTop = new Set(slices.map((s) => s.key));
  const visible = expanded ? rows : rows.slice(0, TOP_PARTS);
  const max = rows[0]?.cents ?? 1;

  return (
    <div className={cn('@container', className)}>
      <div className="grid items-center gap-5 @[400px]:grid-cols-[minmax(0,150px)_minmax(0,1fr)] @[560px]:grid-cols-[minmax(0,190px)_minmax(0,1fr)]">
        <div
          className="relative mx-auto aspect-square w-full max-w-[210px]"
          role="img"
          aria-label={`Anneau\u00A0: ${formatEuros(total)} dépensés, ${slices.map((s) => `${s.label} ${formatPercent(s.share)}`).join(', ')}.`}
        >
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={slices}
                dataKey="cents"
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
            <span className="font-display text-[24px] leading-none font-semibold tracking-[-0.02em] text-ink">{formatEuros(total, { compact: true })}</span>
            <span className="mt-1 text-xs font-semibold text-ink-soft">en magasin</span>
          </div>
        </div>

        <div className="min-w-0">
          <ul className="flex flex-col gap-0.5" aria-label="Dépenses par rayon">
            {visible.map((r) => (
              <li key={r.key} className="flex min-h-11 items-center gap-2.5 px-1 py-1.5">
                <span
                  className="size-3 shrink-0 rounded-full"
                  style={{
                    background: inTop.has(r.key) ? r.color : OTHER_COLOR,
                  }}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-sm font-semibold text-ink">
                      <span aria-hidden="true">{r.emoji}</span> {r.label}
                    </span>
                    <span className="tabular shrink-0 text-sm font-semibold text-ink">{formatEuros(r.cents)}</span>
                  </span>
                  <span className="mt-1 flex items-center gap-2">
                    <span className="block h-1.5 flex-1 overflow-hidden rounded-full bg-surface-3" aria-hidden="true">
                      <span
                        className="block h-full rounded-full bg-ink-faint/60"
                        style={{
                          width: `${Math.max(2, (r.cents / max) * 100)}%`,
                        }}
                      />
                    </span>
                    <span className="tabular w-10 shrink-0 text-right text-xs text-ink-soft">{formatPercent(r.share)}</span>
                  </span>
                </span>
              </li>
            ))}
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
    </div>
  );
}

function DonutTooltip({ active, payload }: TooltipContentProps<ValueType, NameType>) {
  if (!active || !payload?.length) return null;
  const s = payload[0].payload as Row;
  return (
    <TooltipBox title={`${s.emoji} ${s.label}`}>
      <TooltipRow color={s.color} shape="dot" label={formatPercent(s.share)} value={formatEuros(s.cents)} />
    </TooltipBox>
  );
}
