import { useMemo } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipContentProps } from 'recharts';
import type { NameType, ValueType } from 'recharts/types/component/DefaultTooltipContent';
import type { IsoDate, StatsResponse } from '@shared/api-types';
import { cn } from '@/lib/cn';
import { formatDateFr, formatEuros, formatWeekRange, mondayOf, todayIso } from '@/lib/format';
import { useIsMobile, usePrefersReducedMotion } from '@/lib/hooks';
import { AXIS_TICK, ChartLegend, DataTableToggle, euroTick, TooltipBox, TooltipRow, VIZ, VIZ_CLASSES } from './chartKit';

type Week = StatsResponse['weeks'][number];

interface Point {
  weekStart: IsoDate;
  label: string;
  budget: number | null;
  estimated: number | null;
  actual: number | null;
  week: Week;
}

const SERIES = [
  { key: 'budget', label: 'Budget', color: VIZ.muted },
  { key: 'estimated', label: 'Estimé (menus)', color: VIZ.estimated },
  { key: 'actual', label: 'Réel (tickets)', color: VIZ.actual },
] as const;

const euros = (cents: number | null) => (cents === null ? null : cents / 100);

export interface BudgetChartProps {
  weeks: Week[];
  className?: string;
}

/** Budget, coût estimé des menus et dépenses réelles, semaine par semaine (barres groupées). */
export function BudgetChart({ weeks, className }: BudgetChartProps) {
  const reduced = usePrefersReducedMotion();
  const mobile = useIsMobile();
  const thisMonday = mondayOf(todayIso());

  const data = useMemo<Point[]>(
    () =>
      weeks.map((w) => ({
        weekStart: w.weekStart,
        label: w.weekStart === thisMonday ? 'Cette sem.' : formatDateFr(w.weekStart, 'short'),
        budget: euros(w.budgetCents),
        estimated: euros(w.estimatedCents),
        actual: euros(w.actualCents),
        week: w,
      })),
    [weeks, thisMonday],
  );

  const many = data.length > 8;
  const barSize = mobile ? (many ? 6 : 9) : many ? 12 : 18;
  // Au plus ~4 graduations lisibles sur téléphone, ~9 sur grand écran.
  const tickInterval = Math.max(0, Math.ceil(data.length / (mobile ? 4 : 9)) - 1);

  return (
    <div className={cn(VIZ_CLASSES, className)}>
      <ChartLegend items={SERIES.map((s) => ({ label: s.label, color: s.color }))} className="mb-3" />
      <div className="h-[240px] w-full sm:h-[280px]" role="img" aria-label="Graphique&nbsp;: budget, coût estimé et dépenses réelles par semaine. Les valeurs sont détaillées dans le tableau ci-dessous.">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} barGap={2} barCategoryGap={mobile ? '18%' : '24%'} margin={{ top: 8, right: 4, bottom: 0, left: -8 }}>
            <CartesianGrid vertical={false} stroke={VIZ.grid} strokeWidth={1} />
            <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: VIZ.grid }} interval={tickInterval} tickMargin={8} />
            <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} tickFormatter={euroTick} width={52} allowDecimals={false} />
            <Tooltip content={BudgetTooltip} cursor={{ fill: 'var(--color-surface-3)', opacity: 0.55 }} wrapperStyle={{ outline: 'none', zIndex: 5 }} />
            {SERIES.map((s) => (
              <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.color} barSize={barSize} radius={[4, 4, 0, 0]} isAnimationActive={!reduced} animationDuration={450} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <DataTableToggle>
        <table className="w-full min-w-[420px] text-left text-[13px]">
          <caption className="sr-only">Budget, estimé et réel par semaine</caption>
          <thead className="bg-surface-2 text-xs text-ink-soft">
            <tr>
              <th scope="col" className="px-3 py-2 font-semibold">
                Semaine
              </th>
              <th scope="col" className="px-3 py-2 text-right font-semibold">
                Budget
              </th>
              <th scope="col" className="px-3 py-2 text-right font-semibold">
                Estimé
              </th>
              <th scope="col" className="px-3 py-2 text-right font-semibold">
                Réel
              </th>
              <th scope="col" className="px-3 py-2 text-right font-semibold">
                Repas cuisinés
              </th>
            </tr>
          </thead>
          <tbody className="tabular">
            {[...data].reverse().map((d) => (
              <tr key={d.weekStart} className="border-t border-line/70">
                <th scope="row" className="px-3 py-2 font-medium whitespace-nowrap text-ink">
                  {formatWeekRange(d.weekStart)}
                </th>
                <td className="px-3 py-2 text-right text-ink-soft">{formatEuros(d.week.budgetCents)}</td>
                <td className="px-3 py-2 text-right text-ink">{formatEuros(d.week.estimatedCents)}</td>
                <td className="px-3 py-2 text-right font-semibold text-ink">{formatEuros(d.week.actualCents)}</td>
                <td className="px-3 py-2 text-right text-ink-soft">
                  {d.week.mealsCooked}&nbsp;/&nbsp;{d.week.mealsPlanned}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </DataTableToggle>
    </div>
  );
}

function BudgetTooltip({ active, payload }: TooltipContentProps<ValueType, NameType>) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload as Point;
  const w = p.week;
  const ref = w.actualCents ?? w.estimatedCents;
  const gap = ref !== null && w.budgetCents ? ref - w.budgetCents : null;
  return (
    <TooltipBox title={`Semaine du ${formatWeekRange(p.weekStart)}`}>
      <div className="flex flex-col gap-0.5">
        <TooltipRow color={VIZ.muted} label="Budget" value={formatEuros(w.budgetCents)} />
        <TooltipRow color={VIZ.estimated} label="Estimé" value={formatEuros(w.estimatedCents)} />
        <TooltipRow color={VIZ.actual} label="Réel" value={formatEuros(w.actualCents)} />
      </div>
      {gap !== null && (
        <div className={cn('mt-1.5 border-t border-line/70 pt-1.5 text-[13px] font-semibold', gap > 0 ? 'text-tomato-ink' : 'text-basil-ink')}>
          {gap > 0 ? `${formatEuros(gap)} au-dessus du budget` : gap < 0 ? `${formatEuros(-gap)} sous le budget` : 'Pile dans le budget'}
        </div>
      )}
      {w.mealsPlanned > 0 && (
        <div className="mt-1 text-xs text-ink-soft">
          {w.mealsCooked}&nbsp;/&nbsp;{w.mealsPlanned} repas cuisinés
        </div>
      )}
    </TooltipBox>
  );
}
