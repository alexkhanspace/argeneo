import { useState, type DragEvent } from 'react';
import { ChevronDown, Flame } from 'lucide-react';
import type { IsoDate, MealDto, MealSlot, WeekDetail } from '@shared/api-types';
import { DAY_INTAKE_STATUS, DayNutritionBar, dayIntakeStatus } from '@/features/nutrition';
import { STATUS_FILL, STATUS_TEXT } from '@/features/nutrition/palette';
import { cn } from '@/lib/cn';
import { formatDateFr, formatEuros, NBSP, slotLabel } from '@/lib/format';
import { useLocalStorage, useMediaQuery } from '@/lib/hooks';
import { slotEmoji, slotTone } from '@/lib/visual';
import { toneText } from '@/components/ui';
import { MealTile } from './MealCard';
import { capitalize, hasContent, mealAt, mealTitle, type PersonLite } from './meta';
import { daySummary } from './WeekNutrition';

export interface WeekGridProps {
  week: WeekDetail;
  slots: MealSlot[];
  persons: PersonLite[];
  today: string;
  onOpen: (meal: MealDto) => void;
  onToggleCooked: (meal: MealDto) => void;
  cookingId: string | null;
  /** Glisser-déposer : déplacement (échange si la cible est occupée). */
  onMove: (meal: MealDto, toDate: IsoDate, toSlot: MealSlot) => void;
}

const MIME = 'application/x-kourses-meal';

/** Grille desktop 7 jours × créneaux, avec glisser-déposer pour déplacer ou échanger les repas. */
export function WeekGrid({ week, slots, persons, today, onOpen, onToggleCooked, cookingId, onMove }: WeekGridProps) {
  const finePointer = useMediaQuery('(pointer: fine)');
  const [dragged, setDragged] = useState<MealDto | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [showNutrition, setShowNutrition] = useLocalStorage('kourses-week-grid-nutrition', true);
  const cols = { gridTemplateColumns: `4.75rem repeat(7, minmax(0, 1fr))` };
  const hasNutrition = week.days.some((d) => !!daySummary(d.nutrition));

  const canDrag = (m: MealDto) => finePointer && m.status === 'planned' && hasContent(m) && m.date >= today;
  const canDrop = (date: IsoDate, slot: MealSlot): boolean => {
    if (!dragged) return false;
    if (date < today) return false;
    if (dragged.date === date && dragged.slot === slot) return false;
    const target = mealAt(week, date, slot);
    return !target || target.status === 'planned';
  };

  const onDragStart = (e: DragEvent<HTMLElement>, meal: MealDto) => {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData(MIME, meal.id);
    e.dataTransfer.setData('text/plain', mealTitle(meal));
    setDragged(meal);
  };
  const endDrag = () => {
    setDragged(null);
    setOver(null);
  };

  const dayCost = (date: IsoDate) => {
    const costs = (week.days.find((d) => d.date === date)?.meals ?? []).map((m) => m.estimatedCostCents).filter((c): c is number => c !== null);
    return costs.length ? costs.reduce((a, b) => a + b, 0) : null;
  };

  return (
    <div className="flex flex-col gap-2" role="table" aria-label="Menus de la semaine">
      <div className="grid gap-2" style={cols} role="row">
        <div role="columnheader">
          <span className="sr-only">Créneau</span>
        </div>
        {week.days.map((d) => {
          const isToday = d.date === today;
          return (
            <div key={d.date} role="columnheader" className={cn('flex flex-col items-center rounded-2xl py-2 text-center', isToday ? 'bg-tomato-strong text-white shadow-glow' : d.date < today ? 'text-ink-soft' : 'text-ink')}>
              <span className={cn('text-[11px] font-bold tracking-[0.08em] uppercase', isToday ? 'text-white/85' : 'text-ink-soft')}>{formatDateFr(d.date, 'weekdayShort').replace('.', '')}</span>
              <span className="tabular font-display text-[20px] leading-tight font-semibold">{Number(d.date.slice(8))}</span>
              {isToday && <span className="sr-only">(aujourd’hui)</span>}
            </div>
          );
        })}
      </div>

      {hasNutrition && (
        <div className="grid gap-2" style={cols} role="row">
          <div role="rowheader" className="flex">
            <button
              type="button"
              onClick={() => setShowNutrition(!showNutrition)}
              aria-expanded={showNutrition}
              aria-label={showNutrition ? 'Masquer les apports estimés de chaque jour' : 'Afficher les apports estimés de chaque jour'}
              className="flex min-h-11 w-full flex-col items-center justify-center gap-0.5 rounded-2xl bg-surface-2/70 py-1.5 text-tomato-ink transition-colors hover:bg-surface-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <Flame className="size-4" aria-hidden="true" />
              <span className="text-[10.5px] font-bold tracking-[0.06em] uppercase">Apports</span>
              <ChevronDown className={cn('size-3.5 text-ink-soft transition-transform duration-200', showNutrition && 'rotate-180')} aria-hidden="true" />
            </button>
          </div>
          {week.days.map((d) => {
            const summary = daySummary(d.nutrition);
            const dayLabel = formatDateFr(d.date, 'day');
            return (
              <div key={d.date} role="cell" className={cn('flex min-w-0 items-center justify-center rounded-2xl px-1 py-1.5', d.date === today && 'bg-tomato-soft/40')}>
                {!summary ? (
                  <span className="text-xs text-ink-faint" aria-label={`${capitalize(dayLabel)} : pas de valeurs`}>
                    —
                  </span>
                ) : showNutrition ? (
                  <DayNutritionBar nutrition={d.nutrition} persons={persons} variant="compact" dayLabel={dayLabel} className="justify-center" />
                ) : (
                  <span className="inline-flex items-center gap-1.5" aria-label={`${capitalize(dayLabel)} : ${Math.round(summary.avg * 100)} % du besoin en moyenne`}>
                    <span className="flex items-center gap-0.5" aria-hidden="true">
                      {summary.lines.map((l) => (
                        <span key={l.p.personId} className={cn('size-2 rounded-full', STATUS_FILL[DAY_INTAKE_STATUS[l.status].tone])} />
                      ))}
                    </span>
                    <span className={cn('tabular text-[12px] font-bold', STATUS_TEXT[DAY_INTAKE_STATUS[dayIntakeStatus(summary.avg)].tone])} aria-hidden="true">
                      {Math.round(summary.avg * 100)}
                      {NBSP}%
                    </span>
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}

      {slots.map((slot) => (
        <div key={slot} className="grid gap-2" style={cols} role="row">
          <div role="rowheader" className={cn('flex flex-col items-center justify-center gap-1 rounded-2xl bg-surface-2/70 text-center', toneText[slotTone(slot)])}>
            <span className="text-2xl leading-none" aria-hidden="true">
              {slotEmoji(slot)}
            </span>
            <span className="text-[11px] font-bold tracking-[0.06em] uppercase">{slotLabel(slot)}</span>
          </div>
          {week.days.map((d) => {
            const meal = mealAt(week, d.date, slot);
            const key = `${d.date}|${slot}`;
            const droppable = canDrop(d.date, slot);
            const isOver = over === key && droppable;
            return (
              <div
                key={key}
                role="cell"
                aria-label={`${capitalize(formatDateFr(d.date, 'day'))}, ${slotLabel(slot).toLowerCase()}`}
                onDragOver={(e) => {
                  if (!droppable || !e.dataTransfer.types.includes(MIME)) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (over !== key) setOver(key);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null) && over === key) setOver(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const from = dragged;
                  endDrag();
                  if (from && droppable) onMove(from, d.date, slot);
                }}
                className={cn(
                  'relative min-h-[176px] rounded-2xl transition-[box-shadow,background-color,transform] duration-150',
                  d.date === today && 'bg-tomato-soft/40',
                  dragged && droppable && 'outline-2 outline-offset-2 outline-dashed outline-line-strong',
                  isOver && 'scale-[1.02] bg-tomato-soft outline-tomato',
                )}
              >
                {meal ? (
                  <MealTile
                    meal={meal}
                    persons={persons}
                    today={today}
                    onOpen={onOpen}
                    onToggleCooked={onToggleCooked}
                    cookPending={cookingId === meal.id}
                    draggable={canDrag(meal)}
                    onDragStart={onDragStart}
                    onDragEnd={endDrag}
                    dragging={dragged?.id === meal.id}
                  />
                ) : (
                  <div className="flex h-full items-center justify-center rounded-2xl border border-dashed border-line text-xs text-ink-faint">—</div>
                )}
                {isOver && meal && hasContent(meal) && dragged && meal.id !== dragged.id && (
                  <span className="pointer-events-none absolute inset-x-1 bottom-1 z-[3] rounded-full bg-ink px-2 py-1 text-center text-[11px] font-bold text-canvas shadow-lift">Échanger</span>
                )}
              </div>
            );
          })}
        </div>
      ))}

      <div className="grid gap-2" style={cols} role="row">
        <span role="rowheader" className="flex items-center justify-center text-[11px] font-bold tracking-[0.06em] text-ink-soft uppercase">
          Coût
        </span>
        {week.days.map((d) => {
          const c = dayCost(d.date);
          return (
            <span key={d.date} role="cell" className="tabular text-center text-[13px] font-semibold text-ink-soft">
              {c !== null ? formatEuros(c) : `—${NBSP}`}
            </span>
          );
        })}
      </div>
      {finePointer && <p className="mt-1 text-center text-xs text-ink-faint">Astuce{NBSP}: glissez un repas sur un autre créneau pour le déplacer (ou l’échanger).</p>}
    </div>
  );
}
