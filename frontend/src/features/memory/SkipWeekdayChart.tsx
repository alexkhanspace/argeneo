import { useMemo } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipContentProps } from 'recharts';
import type { NameType, ValueType } from 'recharts/types/component/DefaultTooltipContent';
import type { StatsResponse } from '@shared/api-types';
import { cn } from '@/lib/cn';
import { formatPercent, NBSP } from '@/lib/format';
import { usePrefersReducedMotion } from '@/lib/hooks';
import { AXIS_TICK, ChartLegend, DataTableToggle, TooltipBox, TooltipRow, VIZ, VIZ_CLASSES } from './chartKit';

const DAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const DAYS_SHORT = ['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.'];

interface Point {
  day: number;
  label: string;
  rate: number;
  planned: number;
  skipped: number;
  highlight: boolean;
}

export interface SkipWeekdayChartProps {
  skipRateByWeekday: StatsResponse['skipRateByWeekday'];
  className?: string;
}

/** Part des repas prévus mais pas cuisinés, par jour de la semaine (le jour le plus touché est mis en avant). */
export function SkipWeekdayChart({ skipRateByWeekday, className }: SkipWeekdayChartProps) {
  const reduced = usePrefersReducedMotion();
  const data = useMemo<Point[]>(() => {
    const byDay = new Map(skipRateByWeekday.map((d) => [d.isoWeekday, d]));
    const points = DAYS_SHORT.map((label, i) => {
      const d = byDay.get(i + 1);
      const rate = d?.rate ?? 0;
      const planned = d?.planned ?? 0;
      return { day: i + 1, label, rate, planned, skipped: Math.round(rate * planned), highlight: false };
    });
    const max = Math.max(...points.map((p) => p.rate));
    if (max > 0) for (const p of points) p.highlight = p.rate === max;
    return points;
  }, [skipRateByWeekday]);

  const worst = data.filter((d) => d.highlight);
  const max = worst[0]?.rate ?? 0;
  const yMax = Math.max(0.25, Math.ceil((max + 0.05) * 4) / 4);

  return (
    <div className={cn(VIZ_CLASSES, className)}>
      <ChartLegend
        className="mb-3"
        items={
          max > 0
            ? [
                { label: worst.length > 1 ? 'Jours les plus touchés' : 'Jour le plus touché', color: VIZ.highlight },
                { label: 'Autres jours', color: VIZ.muted },
              ]
            : [{ label: 'Repas non cuisinés', color: VIZ.muted }]
        }
      />
      <div
        className="h-[200px] w-full"
        role="img"
        aria-label={`Graphique\u00A0: part des repas non cuisinés par jour. ${worst.length && max > 0 ? `Le plus souvent le ${worst.map((w) => DAYS[w.day - 1]).join(' et le ')} (${formatPercent(max)}).` : 'Aucun repas non cuisiné.'}`}
      >
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} barCategoryGap="28%" margin={{ top: 22, right: 4, bottom: 0, left: -12 }}>
            <CartesianGrid vertical={false} stroke={VIZ.grid} />
            <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: VIZ.grid }} tickMargin={8} />
            <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} domain={[0, yMax]} ticks={[0, yMax / 2, yMax]} tickFormatter={(v: number) => formatPercent(v)} width={48} />
            <Tooltip content={SkipTooltip} cursor={{ fill: 'var(--color-surface-3)', opacity: 0.55 }} wrapperStyle={{ outline: 'none', zIndex: 5 }} />
            <Bar dataKey="rate" maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={!reduced} animationDuration={450}>
              {data.map((d) => (
                <Cell key={d.day} fill={d.highlight ? VIZ.highlight : VIZ.muted} />
              ))}
              <LabelList
                dataKey="rate"
                position="top"
                offset={6}
                className="tabular"
                fill="var(--color-ink)"
                fontSize={12}
                fontWeight={700}
                formatter={(v: unknown) => (typeof v === 'number' && v > 0 && v === max ? formatPercent(v) : '')}
              />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <DataTableToggle>
        <table className="w-full text-left text-[13px]">
          <caption className="sr-only">Repas non cuisinés par jour de la semaine</caption>
          <thead className="bg-surface-2 text-xs text-ink-soft">
            <tr>
              <th scope="col" className="px-3 py-2 font-semibold">
                Jour
              </th>
              <th scope="col" className="px-3 py-2 text-right font-semibold">
                Non cuisinés
              </th>
              <th scope="col" className="px-3 py-2 text-right font-semibold">
                Part
              </th>
            </tr>
          </thead>
          <tbody className="tabular">
            {data.map((d) => (
              <tr key={d.day} className="border-t border-line/70">
                <th scope="row" className="px-3 py-2 font-medium text-ink capitalize">
                  {DAYS[d.day - 1]}
                </th>
                <td className="px-3 py-2 text-right text-ink-soft">
                  {d.skipped}
                  {NBSP}/{NBSP}
                  {d.planned}
                </td>
                <td className="px-3 py-2 text-right font-semibold text-ink">{formatPercent(d.rate)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </DataTableToggle>
    </div>
  );
}

function SkipTooltip({ active, payload }: TooltipContentProps<ValueType, NameType>) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload as Point;
  return (
    <TooltipBox title={DAYS[p.day - 1].charAt(0).toUpperCase() + DAYS[p.day - 1].slice(1)}>
      <TooltipRow color={p.highlight ? VIZ.highlight : VIZ.muted} label="Non cuisinés" value={formatPercent(p.rate)} />
      <div className="mt-1 text-xs text-ink-soft">{p.planned ? `${p.skipped} sur ${p.planned} repas prévus` : 'Aucun repas prévu'}</div>
    </TooltipBox>
  );
}

/** Phrase de synthèse (« Le mardi, 2 repas sur 5 ne sont pas cuisinés. »). */
export function skipHeadline(skipRateByWeekday: StatsResponse['skipRateByWeekday']): string | null {
  const ranked = [...skipRateByWeekday].filter((d) => d.planned > 0 && d.rate > 0).sort((a, b) => b.rate - a.rate);
  const top = ranked[0];
  if (!top) return null;
  const skipped = Math.round(top.rate * top.planned);
  return `Le ${DAYS[top.isoWeekday - 1]}, ${skipped}${NBSP}repas sur ${top.planned} ${skipped > 1 ? 'ne sont' : 'n’est'} pas cuisiné${skipped > 1 ? 's' : ''}.`;
}
