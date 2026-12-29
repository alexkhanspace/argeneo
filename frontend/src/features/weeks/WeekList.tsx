import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import type { MealDto, WeekDayDto, WeekDetail } from '@shared/api-types';
import { Badge } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatDateFr, formatEuros, NBSP } from '@/lib/format';
import { MealFeature, MealRow } from './MealCard';
import { capitalize, isToPlan, type PersonLite } from './meta';
import { DayNutritionSection } from './WeekNutrition';

export interface WeekListProps {
  week: WeekDetail;
  persons: PersonLite[];
  today: string;
  onOpen: (meal: MealDto) => void;
  onToggleCooked: (meal: MealDto) => void;
  cookingId: string | null;
}

export const dayAnchor = (date: string) => `jour-${date}`;

function dayCost(day: WeekDayDto): number | null {
  const costs = day.meals.map((m) => m.estimatedCostCents).filter((c): c is number => c !== null);
  return costs.length ? costs.reduce((a, b) => a + b, 0) : null;
}

/** Liste verticale par jour (mobile et vue « Liste ») ; le jour courant est mis en avant. */
export function WeekList({ week, persons, today, onOpen, onToggleCooked, cookingId }: WeekListProps) {
  return (
    <div className="flex flex-col gap-7 md:grid md:grid-cols-2 md:items-start md:gap-x-6 md:gap-y-8">
      {week.days.map((day) => {
        const isToday = day.date === today;
        const past = day.date < today;
        const cost = dayCost(day);
        const weekday = capitalize(formatDateFr(day.date, 'weekday'));
        return (
          <section
            key={day.date}
            id={dayAnchor(day.date)}
            aria-labelledby={`${dayAnchor(day.date)}-titre`}
            className={cn('scroll-mt-24', isToday && '-mx-2.5 rounded-[30px] bg-tomato-soft/60 p-2.5 ring-1 ring-tomato/20 md:col-span-2 dark:bg-tomato-soft/40')}
          >
            <header className="mb-1 flex items-center gap-2 px-1.5">
              <h2 id={`${dayAnchor(day.date)}-titre`} className={cn('font-display text-[22px] leading-none font-semibold tracking-[-0.015em]', past && !isToday ? 'text-ink-soft' : 'text-ink')}>
                {weekday}
              </h2>
              <span className="tabular text-sm font-semibold text-ink-soft">{formatDateFr(day.date, 'short')}</span>
              {isToday && (
                <Badge tone="tomato" variant="solid">
                  Aujourd’hui
                </Badge>
              )}
              {cost !== null && (
                <span className="tabular ml-auto text-[13px] font-semibold text-ink-soft">
                  <span className="sr-only">Coût estimé du jour{NBSP}: </span>
                  {formatEuros(cost)}
                </span>
              )}
            </header>
            <DayNutritionSection day={day} persons={persons} className="px-1.5" />
            <div className={cn('mt-1.5 flex flex-col gap-2.5', isToday && 'sm:grid sm:grid-cols-2 sm:gap-3')}>
              {day.meals.map((meal) =>
                isToday && !isToPlan(meal) ? (
                  <MealFeature key={meal.id} meal={meal} persons={persons} today={today} onOpen={onOpen} onToggleCooked={onToggleCooked} cookPending={cookingId === meal.id} />
                ) : (
                  <MealRow key={meal.id} meal={meal} persons={persons} today={today} onOpen={onOpen} onToggleCooked={onToggleCooked} cookPending={cookingId === meal.id} />
                ),
              )}
              {day.meals.length === 0 && <p className="px-1.5 text-sm text-ink-soft">Aucun repas prévu ce jour-là.</p>}
            </div>
          </section>
        );
      })}
    </div>
  );
}

/** Barre de jours collante (mobile) : un toucher fait défiler jusqu'au jour. */
export function DayStrip({ week, today }: { week: WeekDetail; today: string }) {
  const [active, setActive] = useState<string | null>(null);

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const sections = week.days.map((d) => document.getElementById(dayAnchor(d.date))).filter((el): el is HTMLElement => !!el);
    const visible = new Map<string, number>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) visible.set(e.target.id, e.isIntersecting ? e.boundingClientRect.top : Number.POSITIVE_INFINITY);
        let best: string | null = null;
        let bestTop = Number.POSITIVE_INFINITY;
        for (const [id, top] of visible) if (top < bestTop) [best, bestTop] = [id, top];
        if (best) setActive(best.replace('jour-', ''));
      },
      { rootMargin: '-96px 0px -55% 0px', threshold: [0, 0.01] },
    );
    for (const s of sections) io.observe(s);
    return () => io.disconnect();
  }, [week.days]);

  const go = (date: string) => {
    const el = document.getElementById(dayAnchor(date));
    if (!el) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    setActive(date);
  };

  return (
    <div className="sticky top-safe z-30 -mx-4 border-b border-line/60 bg-canvas/85 px-4 py-2 backdrop-blur-xl backdrop-saturate-150 sm:-mx-6 sm:px-6 md:hidden">
      <nav aria-label="Jours de la semaine" className="grid grid-cols-7 gap-1">
        {week.days.map((day) => {
          const isToday = day.date === today;
          const isActive = active ? active === day.date : isToday;
          const meals = day.meals;
          const allCooked = meals.length > 0 && meals.every((m) => m.status === 'cooked' || m.kind === 'out' || m.kind === 'free' || m.status === 'skipped') && meals.some((m) => m.status === 'cooked');
          const toPlan = meals.filter(isToPlan).length;
          const dot = allCooked ? null : toPlan === 0 ? 'bg-basil' : toPlan === meals.length ? 'bg-line-strong' : 'bg-saffron';
          return (
            <button
              key={day.date}
              type="button"
              onClick={() => go(day.date)}
              aria-current={isActive ? 'true' : undefined}
              aria-label={`${capitalize(formatDateFr(day.date, 'day'))}${isToday ? ' (aujourd’hui)' : ''}${toPlan ? ` : ${toPlan} à planifier` : ''}`}
              className={cn(
                'flex h-12 flex-col items-center justify-center rounded-2xl transition-colors duration-150',
                isActive ? 'bg-ink text-canvas' : isToday ? 'bg-tomato-soft text-tomato-ink' : 'text-ink hover:bg-surface-3',
              )}
            >
              <span className={cn('text-[10px] font-bold tracking-wide uppercase', isActive ? 'opacity-80' : 'text-ink-soft', isToday && !isActive && 'text-tomato-ink')}>{formatDateFr(day.date, 'weekdayShort').replace('.', '')}</span>
              <span className="tabular flex items-center gap-0.5 font-display text-[16px] leading-tight font-semibold">
                {Number(day.date.slice(8))}
              </span>
              <span className="mt-0.5 flex h-1.5 items-center" aria-hidden="true">
                {allCooked ? <Check className={cn('size-3', isActive ? 'text-canvas' : 'text-basil-ink')} strokeWidth={3.5} /> : dot && <span className={cn('size-1.5 rounded-full', dot)} />}
              </span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
