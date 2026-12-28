import { ArrowLeftRight, Ban } from 'lucide-react';
import type { IsoDate, MealDto, MealSlot } from '@shared/api-types';
import { RecipeImage } from '@/components/recipes/RecipeImage';
import { Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatDateFr, slotLabel, todayIso } from '@/lib/format';
import { slotEmoji } from '@/lib/visual';
import { capitalize, isToPlan, KIND_META, mealRecipe, mealTitle } from './meta';

export interface SlotTarget {
  date: IsoDate;
  slot: MealSlot;
}

export interface SlotGridProps {
  days: IsoDate[];
  slots: MealSlot[];
  /** Repas connus (clé `date|slot`). Un créneau absent est libre. */
  meals: Map<string, MealDto>;
  value: SlotTarget | null;
  onChange: (target: SlotTarget) => void;
  /** Raison d'indisponibilité d'un créneau, ou null s'il peut être choisi. */
  disabledReason: (date: IsoDate, slot: MealSlot, meal: MealDto | null) => string | null;
  loading?: boolean;
  /** Libellé accessible du groupe. */
  label: string;
}

export const slotKey = (date: IsoDate, slot: MealSlot) => `${date}|${slot}`;

/** Indexe les repas de plusieurs semaines par `date|slot`. */
export function indexMeals(meals: MealDto[]): Map<string, MealDto> {
  return new Map(meals.map((m) => [slotKey(m.date, m.slot), m]));
}

/** Grille de choix d'un créneau (jour × repas) qui montre ce qui est déjà prévu. */
export function SlotGrid({ days, slots, meals, value, onChange, disabledReason, loading, label }: SlotGridProps) {
  const today = todayIso();
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-col gap-2">
      <div className="grid gap-2" style={{ gridTemplateColumns: `4.25rem repeat(${slots.length}, minmax(0, 1fr))` }} aria-hidden="true">
        <span />
        {slots.map((s) => (
          <span key={s} className="text-center text-[11px] font-bold tracking-[0.08em] text-ink-soft uppercase">
            {slotEmoji(s)} {slotLabel(s)}
          </span>
        ))}
      </div>
      {days.map((date) => (
        <div key={date} className="grid items-stretch gap-2" style={{ gridTemplateColumns: `4.25rem repeat(${slots.length}, minmax(0, 1fr))` }}>
          <div className="flex flex-col justify-center leading-tight">
            <span className={cn('text-sm font-bold', date === today ? 'text-tomato-ink' : 'text-ink')}>{capitalize(formatDateFr(date, 'weekdayShort'))}</span>
            <span className="tabular text-xs text-ink-soft">{date === today ? 'auj.' : formatDateFr(date, 'short')}</span>
          </div>
          {slots.map((slot) => {
            if (loading) return <Skeleton key={slot} className="h-14 rounded-2xl" />;
            const meal = meals.get(slotKey(date, slot)) ?? null;
            const reason = disabledReason(date, slot, meal);
            const selected = value?.date === date && value.slot === slot;
            const occupied = !!meal && !isToPlan(meal);
            const recipe = meal ? mealRecipe(meal) : null;
            const title = meal ? mealTitle(meal) : 'Libre';
            const a11y = `${capitalize(formatDateFr(date, 'day'))} ${slotLabel(slot).toLowerCase()} : ${occupied ? title : 'libre'}${reason ? ` (${reason})` : ''}`;
            return (
              <button
                key={slot}
                type="button"
                role="radio"
                aria-checked={selected}
                aria-label={a11y}
                title={reason ?? (occupied ? `Échange avec « ${title} »` : 'Créneau libre')}
                disabled={!!reason}
                onClick={() => onChange({ date, slot })}
                className={cn(
                  'relative flex h-14 min-w-0 items-center gap-2 rounded-2xl border px-2 text-left transition-[border-color,background-color,box-shadow,transform] duration-150 active:scale-[0.97]',
                  selected
                    ? 'border-tomato bg-tomato-soft shadow-[0_0_0_3px_color-mix(in_oklab,var(--color-tomato)_22%,transparent)]'
                    : occupied
                      ? 'border-line bg-surface hover:border-line-strong'
                      : 'border-dashed border-line-strong bg-surface-2/60 hover:bg-surface',
                  reason && 'cursor-not-allowed opacity-45',
                  occupied && selected && !reason && 'pr-4',
                )}
              >
                {occupied && meal ? (
                  recipe ? (
                    <RecipeImage recipe={recipe} className="size-9 shrink-0 rounded-xl" />
                  ) : (
                    <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-surface-3 text-lg" aria-hidden="true">
                      {meal.kind !== 'recipe' ? KIND_META[meal.kind].emoji : '🍽️'}
                    </span>
                  )
                ) : (
                  <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl text-sm text-ink-faint" aria-hidden="true">
                    {reason ? <Ban className="size-4" /> : '＋'}
                  </span>
                )}
                <span className={cn('line-clamp-2 min-w-0 text-[12px] leading-tight font-semibold', occupied ? 'text-ink' : 'text-ink-soft')}>{occupied ? title : 'Libre'}</span>
                {occupied && selected && !reason && <ArrowLeftRight className="absolute top-1 right-1 size-3.5 text-tomato-ink" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
