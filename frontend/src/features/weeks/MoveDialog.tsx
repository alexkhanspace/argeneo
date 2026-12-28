import { useMemo, useState } from 'react';
import { ArrowLeftRight, MoveRight } from 'lucide-react';
import { toast } from 'sonner';
import type { IsoDate, MealDto, MealSlot, WeekDetail } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useMoveMeal, useWeek } from '@/api/queries/weeks';
import { Button, Dialog, SegmentedControl } from '@/components/ui';
import { addDays, todayIso, weekDays } from '@/lib/format';
import { allMeals, isToPlan, mealMoment, mealTitle } from './meta';
import { indexMeals, SlotGrid, slotKey, type SlotTarget } from './SlotGrid';

export interface MoveDialogProps {
  open: boolean;
  onClose: () => void;
  meal: MealDto | null;
  week: WeekDetail;
  slots: MealSlot[];
}

/** Déplacer un repas vers un autre jour/créneau (échange si occupé) — alternative au glisser-déposer. */
export function MoveDialog(props: MoveDialogProps) {
  const title = props.meal ? `Déplacer « ${mealTitle(props.meal)} »` : 'Déplacer le repas';
  return (
    <Dialog open={props.open && !!props.meal} onClose={props.onClose} title={title} description="Choisissez le nouveau créneau. S’il est déjà pris, les deux repas sont échangés." size="md">
      {props.meal && <MoveForm {...props} meal={props.meal} />}
    </Dialog>
  );
}

function MoveForm({ onClose, meal, week, slots }: MoveDialogProps & { meal: MealDto }) {
  const today = todayIso();
  const [which, setWhich] = useState<'this' | 'next'>('this');
  const [target, setTarget] = useState<SlotTarget | null>(null);
  const nextStart = addDays(week.startDate, 7);
  const next = useWeek(nextStart, { enabled: which === 'next' });
  const move = useMoveMeal();
  const shown: WeekDetail | undefined = which === 'this' ? week : next.data;
  const days: IsoDate[] = weekDays(which === 'this' ? week.startDate : nextStart);
  const meals = useMemo(() => indexMeals(shown ? allMeals(shown) : []), [shown]);
  const targetMeal = target ? (meals.get(slotKey(target.date, target.slot)) ?? null) : null;
  const swapWith = targetMeal && !isToPlan(targetMeal) ? targetMeal : null;

  const disabledReason = (date: IsoDate, _slot: MealSlot, m: MealDto | null): string | null => {
    if (m?.id === meal.id) return 'Repas actuel';
    if (date < today) return 'Jour passé';
    if (m && m.status === 'cooked') return 'Déjà cuisiné';
    if (m && m.status === 'skipped') return 'Marqué comme non cuisiné';
    return null;
  };

  const submit = () => {
    if (!target) return;
    move.mutate(
      { fromMealId: meal.id, toDate: target.date, toSlot: target.slot },
      {
        onSuccess: () => {
          toast.success(swapWith ? `« ${mealTitle(meal)} » et « ${mealTitle(swapWith)} » ont été échangés.` : `« ${mealTitle(meal)} » est déplacé ${mealMoment(target.date, target.slot)}.`);
          onClose();
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <SegmentedControl
        aria-label="Semaine"
        value={which}
        onChange={(v) => {
          setWhich(v);
          setTarget(null);
        }}
        fullWidth
        size="sm"
        options={[
          { value: 'this', label: 'Cette semaine' },
          { value: 'next', label: 'Semaine suivante' },
        ]}
      />
      <SlotGrid
        label="Nouveau créneau"
        days={days}
        slots={slots}
        meals={meals}
        value={target}
        onChange={setTarget}
        disabledReason={disabledReason}
        loading={which === 'next' && next.isPending}
      />
      {next.isError && which === 'next' && <p className="text-sm text-danger-ink">{errorMessage(next.error)}</p>}
      <div className="flex flex-col-reverse gap-2 border-t border-line/70 pt-4 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={onClose}>
          Annuler
        </Button>
        <Button onClick={submit} disabled={!target} loading={move.isPending} leftIcon={swapWith ? <ArrowLeftRight /> : <MoveRight />}>
          {!target ? 'Choisir un créneau' : swapWith ? `Échanger avec « ${mealTitle(swapWith)} »` : 'Déplacer ici'}
        </Button>
      </div>
    </div>
  );
}
