import { useMemo, useState } from 'react';
import { CalendarClock, Refrigerator, Snowflake, Trash2, Warehouse } from 'lucide-react';
import { toast } from 'sonner';
import type { IsoDate, MealDto, MealSlot, PantryItemDto, PantryLocation, WeekDetail } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useSkipMeal, useWeek } from '@/api/queries/weeks';
import { Button, Chip, Dialog, Field, LinkButton, Switch, Textarea } from '@/components/ui';
import { cn } from '@/lib/cn';
import { addDays, formatDateFr, formatQuantity, NBSP, plural, SLOT_ORDER, todayIso } from '@/lib/format';
import { allMeals, isToPlan, mealMoment, mealTitle, SKIP_REASONS } from './meta';
import { indexMeals, SlotGrid, slotKey, type SlotTarget } from './SlotGrid';

export interface SkipDialogProps {
  open: boolean;
  onClose: () => void;
  /** Appelé après un report ou une annulation réussis (ex. fermer la fiche du repas). */
  onDone?: () => void;
  meal: MealDto | null;
  week: WeekDetail;
  slots: MealSlot[];
}

/** « Pas cuisiné » : raison, puis reporter (choix du créneau) ou annuler (ingrédients frais au placard). */
export function SkipDialog(props: SkipDialogProps) {
  const [created, setCreated] = useState<PantryItemDto[] | null>(null);
  const close = () => {
    props.onClose();
    if (created) props.onDone?.();
    window.setTimeout(() => setCreated(null), 250);
  };
  const title = created ? 'Repas annulé' : props.meal ? `« ${mealTitle(props.meal)} » pas cuisiné` : 'Repas pas cuisiné';
  return (
    <Dialog
      open={props.open && !!props.meal}
      onClose={close}
      title={title}
      description={created ? undefined : 'Pas de souci, ça arrive. On le reporte ou on l’annule ?'}
      emoji={created ? '🧊' : '🤷'}
      size="md"
    >
      {props.meal && (created ? <CancelResult items={created} onClose={close} /> : <SkipForm {...props} meal={props.meal} onClose={close} onCancelled={setCreated} />)}
    </Dialog>
  );
}

const LOCATION_ICON: Record<PantryLocation, typeof Refrigerator> = { frigo: Refrigerator, congelateur: Snowflake, placard: Warehouse };
const LOCATION_LABEL: Record<PantryLocation, string> = { frigo: 'Frigo', congelateur: 'Congélateur', placard: 'Placard' };

function CancelResult({ items, onClose }: { items: PantryItemDto[]; onClose: () => void }) {
  return (
    <div className="flex flex-col gap-4">
      {items.length === 0 ? (
        <p className="text-[15px] text-ink-soft">Aucun ingrédient frais à ranger{NBSP}: rien n’a été ajouté au placard.</p>
      ) : (
        <>
          <p className="text-[15px] text-ink-soft">
            {items.length} {plural(items.length, 'ingrédient rangé', 'ingrédients rangés')} pour ne pas les racheter{NBSP}:
          </p>
          <ul className="flex flex-col divide-y divide-line/70 rounded-2xl border border-line/70 bg-surface-2/50">
            {items.map((it) => {
              const Icon = LOCATION_ICON[it.location];
              return (
                <li key={it.id} className="flex items-center gap-3 px-3.5 py-2.5">
                  <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-surface text-blueberry-ink shadow-soft">
                    <Icon className="size-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[15px] font-semibold text-ink">{it.label}</div>
                    <div className="text-xs text-ink-soft">
                      {LOCATION_LABEL[it.location]}
                      {it.quantity !== null && ` · ${formatQuantity(it.quantity, it.unit)}`}
                      {it.expiryDate && ` · à consommer avant le ${formatDateFr(it.expiryDate, 'short')}`}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <LinkButton to="/placard" variant="outline" onClick={onClose}>
          Voir le placard
        </LinkButton>
        <Button onClick={onClose}>C’est noté</Button>
      </div>
    </div>
  );
}

/** Créneau suivant le repas (même créneau le lendemain par défaut). */
function isAfter(a: { date: IsoDate; slot: MealSlot }, b: { date: IsoDate; slot: MealSlot }): boolean {
  return a.date > b.date || (a.date === b.date && SLOT_ORDER.indexOf(a.slot) > SLOT_ORDER.indexOf(b.slot));
}

function SkipForm({ meal, week, slots, onClose, onDone, onCancelled }: SkipDialogProps & { meal: MealDto; onClose: () => void; onCancelled: (items: PantryItemDto[]) => void }) {
  const today = todayIso();
  const [reason, setReason] = useState<string | null>(null);
  const [details, setDetails] = useState('');
  const [action, setAction] = useState<'postpone' | 'cancel' | null>(null);
  const [addToPantry, setAddToPantry] = useState(true);
  const skip = useSkipMeal();

  const sunday = addDays(week.startDate, 6);
  const nextStart = addDays(week.startDate, 7);
  const lastDay = addDays(meal.date, 6);
  const needsNext = lastDay > sunday;
  const next = useWeek(nextStart, { enabled: needsNext && action === 'postpone' });
  const days = useMemo(() => {
    const out: IsoDate[] = [];
    for (let d = meal.date; d <= lastDay; d = addDays(d, 1)) if (d >= today) out.push(d);
    return out;
  }, [meal.date, lastDay, today]);
  const meals = useMemo(() => indexMeals([...allMeals(week), ...(next.data ? allMeals(next.data) : [])]), [week, next.data]);

  const disabledReason = (date: IsoDate, slot: MealSlot, m: MealDto | null): string | null => {
    if (!isAfter({ date, slot }, meal)) return m?.id === meal.id ? 'Repas actuel' : 'Avant le repas d’origine';
    if (!m) return null;
    if (m.status !== 'planned') return 'Déjà passé';
    if (m.kind === 'leftovers' || m.kind === 'out') return m.kind === 'out' ? 'Repas à l’extérieur prévu' : 'Restes prévus';
    if (m.locked && !isToPlan(m)) return 'Repas verrouillé';
    return null;
  };

  const defaultTarget = useMemo<SlotTarget | null>(() => {
    const candidates: SlotTarget[] = [];
    for (const d of days) for (const s of slots) candidates.push({ date: d, slot: s });
    const sameSlotTomorrow = { date: addDays(meal.date, 1), slot: meal.slot };
    const free = (t: SlotTarget) => disabledReason(t.date, t.slot, meals.get(slotKey(t.date, t.slot)) ?? null) === null;
    if (sameSlotTomorrow.date >= today && free(sameSlotTomorrow)) return sameSlotTomorrow;
    return candidates.find(free) ?? null;
    // disabledReason ne dépend que de meal et meals.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days, slots, meal, meals, today]);
  const [picked, setPicked] = useState<SlotTarget | null>(null);
  const target = picked ?? defaultTarget;
  const targetMeal = target ? (meals.get(slotKey(target.date, target.slot)) ?? null) : null;
  const displaced = targetMeal && !isToPlan(targetMeal) ? targetMeal : null;

  const fullReason = [reason, details.trim()].filter(Boolean).join(' — ') || undefined;

  const submit = () => {
    if (!action) return;
    if (action === 'postpone' && !target) return;
    skip.mutate(
      {
        id: meal.id,
        request:
          action === 'postpone' && target
            ? { action: 'postpone', reason: fullReason, targetDate: target.date, targetSlot: target.slot }
            : { action: 'cancel', reason: fullReason, addToPantry },
      },
      {
        onSuccess: (res) => {
          if (action === 'postpone') {
            const to = res.movedTo;
            const moved = res.displaced;
            toast.success(`« ${mealTitle(meal)} » est reporté ${to ? mealMoment(to.date, to.slot) : ''}.`.replace(' .', '.'), {
              description: moved ? `« ${mealTitle(moved)} » passe ${mealMoment(moved.date, moved.slot)}.` : undefined,
            });
            onClose();
            onDone?.();
          } else if (addToPantry) {
            onCancelled(res.pantryItemsCreated);
          } else {
            toast.success(`« ${mealTitle(meal)} » est annulé.`);
            onClose();
            onDone?.();
          }
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  const optionCls = (active: boolean) =>
    cn(
      'flex min-h-[88px] flex-1 flex-col items-start gap-1 rounded-2xl border-2 p-3.5 text-left transition-[border-color,background-color,transform] duration-150 active:scale-[0.98]',
      active ? 'border-tomato bg-tomato-soft' : 'border-line bg-surface hover:border-line-strong',
    );

  return (
    <div className="flex flex-col gap-5">
      <Field label="Que s’est-il passé ?" optional>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Raison">
          {SKIP_REASONS.map((r) => (
            <Chip key={r} size="sm" selected={reason === r} onClick={() => setReason((cur) => (cur === r ? null : r))}>
              {r}
            </Chip>
          ))}
        </div>
      </Field>
      <Textarea value={details} onChange={(e) => setDetails(e.target.value)} rows={1} maxLength={300} placeholder="Une précision ? (facultatif)" aria-label="Précision sur la raison" className="-mt-3" />

      <div role="radiogroup" aria-label="Que faire du repas ?" className="flex flex-col gap-2 sm:flex-row">
        <button type="button" role="radio" aria-checked={action === 'postpone'} className={optionCls(action === 'postpone')} onClick={() => setAction('postpone')}>
          <span className="flex items-center gap-2 font-display text-[17px] font-semibold text-ink">
            <CalendarClock className="size-5 text-tomato-ink" aria-hidden="true" /> Reporter
          </span>
          <span className="text-[13px] text-ink-soft">On le cuisine un autre jour, rien n’est perdu.</span>
        </button>
        <button type="button" role="radio" aria-checked={action === 'cancel'} className={optionCls(action === 'cancel')} onClick={() => setAction('cancel')}>
          <span className="flex items-center gap-2 font-display text-[17px] font-semibold text-ink">
            <Trash2 className="size-5 text-tomato-ink" aria-hidden="true" /> Annuler
          </span>
          <span className="text-[13px] text-ink-soft">On ne le fera pas cette fois-ci.</span>
        </button>
      </div>

      {action === 'postpone' && (
        <div className="flex flex-col gap-3">
          <SlotGrid label="Reporter à" days={days} slots={slots} meals={meals} value={target} onChange={setPicked} disabledReason={disabledReason} loading={needsNext && next.isPending} />
          {!target && !(needsNext && next.isPending) && <p className="text-sm text-saffron-ink">Aucun créneau disponible dans les jours qui viennent.</p>}
          {target && displaced && (
            <p className="rounded-2xl bg-saffron-soft p-3 text-[13px] text-saffron-ink">
              « {mealTitle(displaced)} » est prévu {mealMoment(target.date, target.slot)}{NBSP}: il sera décalé au prochain créneau libre.
            </p>
          )}
        </div>
      )}

      {action === 'cancel' && (
        <div className="flex flex-col gap-3 rounded-2xl bg-blueberry-soft p-4">
          <p className="flex gap-2 text-[14px] leading-snug text-blueberry-ink">
            <span aria-hidden="true">🧊</span>
            <span>
              Les ingrédients frais (légumes, viande, crèmerie…) iront au placard, au frigo avec une date limite estimée à 3{NBSP}jours, pour ne pas les racheter. Les produits de base ne sont pas
              comptés.
            </span>
          </p>
          <Switch checked={addToPantry} onChange={setAddToPantry} label="Les courses sont déjà faites" description={addToPantry ? 'Les ingrédients seront ajoutés au placard.' : 'Rien ne sera ajouté au placard.'} />
        </div>
      )}

      <div className="flex flex-col-reverse gap-2 border-t border-line/70 pt-4 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={onClose}>
          Retour
        </Button>
        <Button onClick={submit} disabled={!action || (action === 'postpone' && !target)} loading={skip.isPending} variant={action === 'cancel' ? 'danger' : 'primary'}>
          {action === 'postpone' ? (target ? `Reporter ${mealMoment(target.date, target.slot)}` : 'Reporter') : action === 'cancel' ? 'Annuler le repas' : 'Choisir une option'}
        </Button>
      </div>
    </div>
  );
}
