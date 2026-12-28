import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { MealDto, MealKind, UpdateMealRequest } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useUpdateMeal } from '@/api/queries/weeks';
import { Field, NumberStepper, Switch, Textarea } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatNumber, NBSP } from '@/lib/format';
import { KIND_META, servingsText } from './meta';

/** Enregistre un patch après une courte pause (compteurs tapés plusieurs fois de suite). */
function useDebouncedPatch(meal: MealDto, delay = 450) {
  const update = useUpdateMeal();
  const timer = useRef<number | null>(null);
  const pending = useRef<UpdateMealRequest>({});
  const flush = () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    const patch = pending.current;
    pending.current = {};
    if (Object.keys(patch).length) update.mutate({ id: meal.id, patch }, { onError: (err) => toast.error(errorMessage(err)) });
  };
  const schedule = (patch: UpdateMealRequest) => {
    pending.current = { ...pending.current, ...patch };
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, delay);
  };
  useEffect(
    () => () => {
      if (timer.current) {
        window.clearTimeout(timer.current);
        flush();
      }
    },
    // Enregistre ce qui reste en attente à la fermeture.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  return { schedule, update };
}

export interface MealSettingsProps {
  meal: MealDto;
}

/** Invités, portions manuelles, verrou et note d'un repas. */
export function MealSettings({ meal }: MealSettingsProps) {
  const { schedule, update } = useDebouncedPatch(meal);
  const leftovers = meal.leftoverServings ?? 0;
  const computed = meal.computedServings ?? Math.max(0, meal.servings - leftovers);
  const [guests, setGuests] = useState(meal.guests);
  const [manual, setManual] = useState(meal.servingsOverride !== null);
  const [portions, setPortions] = useState(meal.servingsOverride ?? Math.max(0.25, computed));
  const [note, setNote] = useState(meal.note ?? '');
  const cooksHere = meal.kind === 'recipe';

  const saveNote = () => {
    const value = note.trim();
    if (value === (meal.note ?? '')) return;
    update.mutate({ id: meal.id, patch: { note: value || null } }, { onSuccess: () => toast.success('Note enregistrée.'), onError: (err) => toast.error(errorMessage(err)) });
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Invités" hint="Ajoutés aux portions de ce repas.">
          <NumberStepper
            aria-label="Nombre d’invités"
            value={guests}
            min={0}
            max={50}
            onChange={(v) => {
              setGuests(v);
              schedule({ guests: v });
            }}
            suffix={(v) => (v > 1 ? 'invités' : 'invité')}
          />
        </Field>
        {cooksHere && (
          <div className="flex flex-col gap-2">
            <Switch
              checked={manual}
              onChange={(on) => {
                setManual(on);
                schedule({ servingsOverride: on ? portions : null });
              }}
              label="Portions manuelles"
              description={manual ? 'Le calcul automatique est ignoré.' : `Calcul automatique${NBSP}: ${servingsText(computed)}.`}
            />
            {manual && (
              <NumberStepper
                aria-label="Nombre de portions"
                value={portions}
                min={0.25}
                max={100}
                step={0.25}
                onChange={(v) => {
                  setPortions(v);
                  schedule({ servingsOverride: v });
                }}
                suffix={(v) => (v > 1 ? 'portions' : 'portion')}
              />
            )}
            {leftovers > 0 && (
              <p className="text-xs text-saffron-ink">
                + {formatNumber(leftovers)} {leftovers > 1 ? 'portions' : 'portion'} cuisinées en plus pour les restes.
              </p>
            )}
          </div>
        )}
      </div>
      <Switch
        checked={meal.locked}
        onChange={(locked) => update.mutate({ id: meal.id, patch: { locked } }, { onSuccess: () => toast.success(locked ? 'Repas verrouillé : la génération n’y touchera pas.' : 'Repas déverrouillé.'), onError: (err) => toast.error(errorMessage(err)) })}
        tone="tomato"
        label="Verrouiller ce repas 🔒"
        description="La génération automatique de la semaine ne le remplacera pas."
      />
      <Field label="Note" optional hint="Visible sur la carte du repas (« Paul cuisine », « prévoir le dessert »…).">
        <Textarea value={note} onChange={(e) => setNote(e.target.value)} onBlur={saveNote} rows={1} maxLength={500} placeholder="Ajouter une note…" />
      </Field>
    </div>
  );
}

const KIND_OPTIONS: { kind: MealKind; label: string; emoji: string }[] = [
  { kind: 'recipe', label: 'Recette', emoji: '🍲' },
  { kind: 'leftovers', label: KIND_META.leftovers.label, emoji: KIND_META.leftovers.emoji },
  { kind: 'out', label: KIND_META.out.label, emoji: KIND_META.out.emoji },
  { kind: 'free', label: KIND_META.free.label, emoji: KIND_META.free.emoji },
];

/** Transformer le repas : recette, restes, resto / dehors, libre. */
export function MealKindPicker({ meal, onPickRecipe }: { meal: MealDto; onPickRecipe: () => void }) {
  const update = useUpdateMeal();
  const choose = (kind: MealKind) => {
    if (kind === meal.kind) {
      if (kind === 'recipe') onPickRecipe();
      return;
    }
    if (kind === 'recipe') {
      onPickRecipe();
      return;
    }
    update.mutate(
      { id: meal.id, patch: { kind }, optimistic: { title: undefined, leftoversOf: null } },
      {
        onSuccess: () => toast.success(kind === 'leftovers' ? 'Repas transformé en restes.' : kind === 'out' ? 'Repas pris à l’extérieur.' : 'Repas libre.'),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="Type de repas">
      {KIND_OPTIONS.map((o) => {
        const active = meal.kind === o.kind && !(o.kind === 'recipe' && !meal.recipe && meal.status === 'planned');
        return (
          <button
            key={o.kind}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => choose(o.kind)}
            disabled={update.isPending}
            className={cn(
              'flex h-[68px] flex-col items-center justify-center gap-1 rounded-2xl border-2 px-2 text-center transition-[transform,border-color,background-color] duration-150 active:scale-95 disabled:opacity-60',
              active ? 'border-tomato bg-tomato-soft' : 'border-line bg-surface hover:border-line-strong',
            )}
          >
            <span className="text-2xl leading-none" aria-hidden="true">
              {o.emoji}
            </span>
            <span className={cn('text-[12px] leading-tight font-bold', active ? 'text-tomato-ink' : 'text-ink-soft')}>{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}
