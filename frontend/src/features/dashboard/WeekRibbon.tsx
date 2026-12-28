import { Link } from 'react-router-dom';
import { ArrowRight, Check } from 'lucide-react';
import type { MealDto, MealSlot, WeekDetail } from '@shared/api-types';
import { recipeEmoji } from '@/components/recipes/RecipeImage';
import { Card, Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatDateFr, formatWeekRange, slotLabel } from '@/lib/format';
import { foodEmojiFor, slotEmoji } from '@/lib/visual';
import { capitalize, isToPlan, KIND_META, mealRecipe, mealTitle } from '@/features/weeks/meta';

export interface WeekRibbonProps {
  week: WeekDetail;
  slots: MealSlot[];
  today: string;
}

function mealGlyph(meal: MealDto): string {
  if (isToPlan(meal)) return '';
  if (meal.kind !== 'recipe') return KIND_META[meal.kind].emoji;
  const recipe = mealRecipe(meal);
  if (recipe) return recipeEmoji(recipe);
  // Plat saisi à la main (« Raclette chez mamie ») : emoji d'après son titre.
  return meal.titleOverride ? foodEmojiFor(meal.titleOverride, slotEmoji(meal.slot)) : slotEmoji(meal.slot);
}

/** Pastille d'un repas dans le ruban (emoji du plat, coche si cuisiné). */
function MealBubble({ meal, slot, past }: { meal: MealDto | undefined; slot: MealSlot; past: boolean }) {
  if (!meal || isToPlan(meal)) {
    return (
      <span className="flex size-8 items-center justify-center rounded-full border-[1.5px] border-dashed border-line-strong text-[11px] font-bold text-ink-faint sm:size-10" aria-hidden="true">
        {slotLabel(slot).charAt(0)}
      </span>
    );
  }
  const skipped = meal.status === 'skipped';
  const cooked = meal.status === 'cooked';
  return (
    <span
      className={cn(
        'relative flex size-8 items-center justify-center rounded-full bg-surface text-[17px] leading-none shadow-soft ring-1 ring-line sm:size-10 sm:text-[21px]',
        (skipped || (past && !cooked)) && 'opacity-45 grayscale',
      )}
      aria-hidden="true"
    >
      {mealGlyph(meal)}
      {cooked && (
        <span className="absolute -right-1 -bottom-1 flex size-4 items-center justify-center rounded-full bg-basil-strong text-white ring-2 ring-surface">
          <Check className="size-2.5" strokeWidth={3.5} />
        </span>
      )}
    </span>
  );
}

/** Ruban des 7 jours de la semaine : un emoji par repas, jour courant en évidence. */
export function WeekRibbon({ week, slots, today }: WeekRibbonProps) {
  return (
    <Card padding="sm" className="sm:p-5">
      <div className="mb-3 flex items-center justify-between gap-3 px-1">
        <div className="min-w-0">
          <h2 className="font-display text-xl leading-tight font-semibold tracking-[-0.015em] text-ink">Cette semaine</h2>
          <p className="text-[13px] text-ink-soft">{formatWeekRange(week.startDate)}</p>
        </div>
        <Link
          to="/semaine"
          className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full px-3 text-sm font-semibold text-tomato-ink transition-colors hover:bg-tomato-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          Voir la semaine
          <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      </div>
      <ol className="grid grid-cols-7 gap-1 sm:gap-2">
        {week.days.map((day) => {
          const isToday = day.date === today;
          const past = day.date < today;
          const titles = slots
            .map((s) => day.meals.find((m) => m.slot === s))
            .filter((m): m is MealDto => !!m && !isToPlan(m))
            .map((m) => `${slotLabel(m.slot)} : ${mealTitle(m)}${m.status === 'cooked' ? ' (cuisiné)' : ''}`);
          const label = `${capitalize(formatDateFr(day.date, 'day'))}${isToday ? ', aujourd’hui' : ''} — ${titles.length ? titles.join(', ') : 'rien de prévu'}`;
          return (
            <li key={day.date}>
              <Link
                to="/semaine"
                aria-label={label}
                aria-current={isToday ? 'date' : undefined}
                className={cn(
                  'flex h-full flex-col items-center gap-1.5 rounded-2xl px-0.5 pt-2 pb-2.5 transition-[background-color,transform] duration-150 active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:gap-2 sm:pt-3 sm:pb-3',
                  isToday ? 'bg-tomato-soft ring-2 ring-tomato/40' : 'hover:bg-surface-2',
                )}
              >
                <span className={cn('text-[11px] font-bold tracking-[0.04em] uppercase', isToday ? 'text-tomato-ink' : 'text-ink-soft')}>{formatDateFr(day.date, 'weekdayShort').replace('.', '')}</span>
                <span className={cn('tabular font-display text-lg leading-none font-semibold sm:text-2xl', isToday ? 'text-tomato-ink' : past ? 'text-ink-faint' : 'text-ink')}>
                  {formatDateFr(day.date, 'dayMonth').split(' ')[0]}
                </span>
                <span className="mt-0.5 flex w-full flex-col items-center gap-1 sm:gap-1.5">
                  {slots.map((slot) => {
                    const meal = day.meals.find((m) => m.slot === slot);
                    return (
                      <span key={slot} className="flex w-full flex-col items-center gap-1">
                        <MealBubble meal={meal} slot={slot} past={past} />
                        {meal && !isToPlan(meal) && (
                          <span className="hidden h-7 w-full px-1 text-center text-[11px] leading-tight font-medium text-ink-soft lg:line-clamp-2" aria-hidden="true">
                            {mealTitle(meal)}
                          </span>
                        )}
                      </span>
                    );
                  })}
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

export function WeekRibbonSkeleton({ slots = 2 }: { slots?: number }) {
  return (
    <Card padding="sm" className="sm:p-5" aria-hidden="true">
      <div className="mb-3 flex items-center justify-between px-1">
        <div className="flex flex-col gap-2">
          <Skeleton shape="text" className="h-5 w-36" />
          <Skeleton shape="text" className="w-24" />
        </div>
        <Skeleton className="h-9 w-32 rounded-full" />
      </div>
      <div className="grid grid-cols-7 gap-1 sm:gap-2">
        {Array.from({ length: 7 }, (_, i) => (
          <div key={i} className="flex flex-col items-center gap-2 py-2">
            <Skeleton shape="text" className="w-6" />
            <Skeleton shape="text" className="h-5 w-5" />
            {Array.from({ length: slots }, (_, j) => (
              <Skeleton key={j} shape="circle" className="size-8 sm:size-10" />
            ))}
          </div>
        ))}
      </div>
    </Card>
  );
}
