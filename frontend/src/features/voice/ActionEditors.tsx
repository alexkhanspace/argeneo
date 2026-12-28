import { useEffect, useId, useState, type ReactNode } from 'react';
import { PackageSearch, Plus, Trash2 } from 'lucide-react';
import type {
  IsoDate,
  MealSlot,
  MemoryCategory,
  PantryItemInput,
  PantryLocation,
  PersonDto,
  SwapMode,
  VoiceAction,
  VoiceMealRef,
  VoiceShoppingItem,
} from '@shared/api-types';
import { useVoiceWeek } from '@/api/queries/voice';
import { ProductPicker } from '@/components/catalog/ProductPicker';
import { ProductThumb } from '@/components/catalog/ProductThumb';
import { PersonAvatar } from '@/components/persons/PersonAvatar';
import { Button, Chip, Field, IconButton, Input, NumberStepper, SegmentedControl, Select, Textarea } from '@/components/ui';
import { cn } from '@/lib/cn';
import { addDays, formatEuros, formatWeekRange, isIsoDate, mondayOf } from '@/lib/format';
import { LOCATION_LABELS, MEMORY_CATEGORY_LABELS, RATING_OPTIONS, SLOT_OPTIONS, SWAP_MODE_LABELS, mealRefFromDto, momentFr, type VoiceActionUpdate } from './model';

/**
 * Éditeurs des cartes d'action vocale : chaque champ compris par l'assistant est modifiable
 * avant exécution (dates, personnes, articles, quantités…).
 */

export interface ActionEditorProps {
  action: VoiceAction;
  /** Nouvelle action, ou fonction appliquée à l'action courante (synchronisations automatiques). */
  onChange: (update: VoiceActionUpdate) => void;
  persons: PersonDto[];
  today: IsoDate;
}

export function ActionEditor({ action, onChange, persons, today }: ActionEditorProps) {
  switch (action.type) {
    case 'add_shopping_items':
      return <ShoppingItemsEditor items={action.items} withQuantities onChange={(items) => onChange({ ...action, items })} />;
    case 'report_missing':
      return <ShoppingItemsEditor items={action.items} onChange={(items) => onChange({ ...action, items })} />;
    case 'set_absence':
      return <AbsenceEditor action={action} onChange={onChange} persons={persons} />;
    case 'add_recipe':
      return <RecipeEditor action={action} onChange={onChange} />;
    case 'add_memory_fact':
      return <MemoryEditor action={action} onChange={onChange} persons={persons} />;
    case 'add_pantry_items':
      return <PantryEditor action={action} onChange={onChange} />;
    case 'skip_meal':
      return <SkipEditor action={action} onChange={onChange} today={today} />;
    case 'mark_cooked':
      return <MealMomentEditor action={action} onChange={onChange} today={today} />;
    case 'swap_meal':
      return <SwapEditor action={action} onChange={onChange} today={today} />;
    case 'set_budget':
      return <BudgetEditor action={action} onChange={onChange} />;
    case 'generate_week':
      return <GenerateEditor action={action} onChange={onChange} today={today} />;
    case 'feedback':
      return <FeedbackEditor action={action} onChange={onChange} today={today} />;
    case 'answer':
      return null;
  }
}

function Grid({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('grid gap-3 sm:grid-cols-2', className)}>{children}</div>;
}

function DateInput({ id, value, onChange, min }: { id?: string; value: IsoDate; onChange: (v: IsoDate) => void; min?: IsoDate }) {
  return (
    <Input
      id={id}
      type="date"
      value={value}
      min={min}
      onChange={(e) => {
        if (isIsoDate(e.target.value)) onChange(e.target.value);
      }}
    />
  );
}

function SlotSelect({ id, value, onChange }: { id?: string; value: MealSlot; onChange: (v: MealSlot) => void }) {
  return <Select id={id} value={value} onChange={(e) => onChange(e.target.value as MealSlot)} options={SLOT_OPTIONS} />;
}

// ---------------------------------------------------------------------------
// Repas : résolution du repas planifié pour (date, créneau)
// ---------------------------------------------------------------------------

function findMeal(days: { date: IsoDate; meals: Parameters<typeof mealRefFromDto>[0][] }[] | undefined, date: IsoDate, slot: MealSlot): VoiceMealRef | null {
  const meal = days?.find((d) => d.date === date)?.meals.find((m) => m.slot === slot);
  return meal ? mealRefFromDto(meal) : null;
}

/**
 * Garde mealId/meal en phase avec la date et le créneau choisis (planning de la semaine).
 * `apply` doit modifier l'action COURANTE (mise à jour fonction) : plusieurs synchronisations
 * peuvent se déclencher dans le même rendu (repas visé et créneau cible d'un report).
 */
function useMealSync(date: IsoDate, slot: MealSlot, currentId: string | null | undefined, apply: (meal: VoiceMealRef | null) => void, enabled = true) {
  const week = useVoiceWeek(enabled && isIsoDate(date) ? mondayOf(date) : null);
  const meal = week.data ? findMeal(week.data.days, date, slot) : undefined;
  const nextId = meal === undefined ? undefined : (meal?.id ?? null);
  useEffect(() => {
    if (nextId === undefined || nextId === (currentId ?? null)) return;
    apply(meal ?? null);
    // apply est recréé à chaque rendu : seule la cible compte.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nextId, currentId]);
  return { loading: week.isLoading, meal: meal ?? null, error: week.isError };
}

function MealFound({ date, slot, meal, loading, error, today, label = 'Repas visé' }: { date: IsoDate; slot: MealSlot; meal: VoiceMealRef | null; loading: boolean; error?: boolean; today: IsoDate; label?: string }) {
  return (
    <p className={cn('rounded-2xl px-3.5 py-2.5 text-sm', meal ? 'bg-basil-soft text-basil-ink' : 'bg-saffron-soft text-saffron-ink')} aria-live="polite">
      <span className="font-semibold">{label}{'\u00A0'}: </span>
      {loading
        ? 'recherche…'
        : meal
          ? `${meal.title} (${momentFr(date, slot, today)})`
          : error
            ? `impossible de lire le planning (${momentFr(date, slot, today)}) : vérifiez la connexion`
            : `aucun repas prévu ${momentFr(date, slot, today)}`}
    </p>
  );
}

type MealAction = Extract<VoiceAction, { type: 'mark_cooked' | 'swap_meal' | 'feedback' | 'skip_meal' }>;

function isMealAction(a: VoiceAction): a is MealAction {
  return a.type === 'mark_cooked' || a.type === 'swap_meal' || a.type === 'feedback' || a.type === 'skip_meal';
}

function MealMomentFields({ action, onChange, today, label }: { action: MealAction; onChange: (u: VoiceActionUpdate) => void; today: IsoDate; label?: string }) {
  const id = useId();
  const sync = useMealSync(action.date, action.slot, action.mealId, (meal) => onChange((cur) => (isMealAction(cur) ? { ...cur, mealId: meal?.id ?? null, meal } : cur)));
  // Autre jour ou autre créneau : le repas visé n'est plus le même. Il est oublié tout de suite
  // (carte non exécutable) jusqu'à ce que le planning de ce moment soit lu.
  const moveTo = (patch: { date: IsoDate } | { slot: MealSlot }) =>
    onChange((cur) => (isMealAction(cur) ? { ...cur, ...patch, mealId: null, meal: null, ...(cur.type === 'skip_meal' ? { targetMeal: null } : {}) } : cur));
  return (
    <div className="flex flex-col gap-3">
      <Grid>
        <Field label="Jour" htmlFor={`${id}-d`}>
          <DateInput id={`${id}-d`} value={action.date} onChange={(date) => moveTo({ date })} />
        </Field>
        <Field label="Repas" htmlFor={`${id}-s`}>
          <SlotSelect id={`${id}-s`} value={action.slot} onChange={(slot) => moveTo({ slot })} />
        </Field>
      </Grid>
      <MealFound date={action.date} slot={action.slot} meal={sync.meal ?? action.meal ?? null} loading={sync.loading} error={sync.error} today={today} label={label} />
    </div>
  );
}

function MealMomentEditor({ action, onChange, today }: { action: Extract<VoiceAction, { type: 'mark_cooked' }>; onChange: (u: VoiceActionUpdate) => void; today: IsoDate }) {
  return <MealMomentFields action={action} onChange={onChange} today={today} />;
}

function SkipEditor({ action, onChange, today }: { action: Extract<VoiceAction, { type: 'skip_meal' }>; onChange: (u: VoiceActionUpdate) => void; today: IsoDate }) {
  const id = useId();
  const targetDate = action.targetDate ?? addDays(action.date, 1);
  const targetSlot = action.targetSlot ?? action.slot;
  // Créneau cible d'un report uniquement (une annulation n'en a pas).
  const target = useMealSync(
    targetDate,
    targetSlot,
    action.targetMeal?.id ?? null,
    (meal) => onChange((cur) => (cur.type === 'skip_meal' ? { ...cur, targetMeal: meal && meal.id !== cur.mealId ? meal : null } : cur)),
    action.action === 'postpone',
  );
  return (
    <div className="flex flex-col gap-4">
      <MealMomentFields action={action} onChange={onChange} today={today} label="Repas non cuisiné" />
      <SegmentedControl<'postpone' | 'cancel'>
        aria-label="Que faire du repas ?"
        value={action.action}
        onChange={(v) => onChange(v === 'postpone' ? { ...action, action: v, targetDate, targetSlot } : { ...action, action: v, targetDate: null, targetSlot: null, targetMeal: null })}
        fullWidth
        options={[
          { value: 'postpone', label: 'Le reporter' },
          { value: 'cancel', label: 'L’annuler' },
        ]}
      />
      {action.action === 'postpone' ? (
        <>
          <Grid>
            <Field label="Nouveau jour" htmlFor={`${id}-td`}>
              <DateInput id={`${id}-td`} value={targetDate} onChange={(d) => onChange({ ...action, targetDate: d, targetSlot })} />
            </Field>
            <Field label="Nouveau repas" htmlFor={`${id}-ts`}>
              <SlotSelect id={`${id}-ts`} value={targetSlot} onChange={(s) => onChange({ ...action, targetDate, targetSlot: s })} />
            </Field>
          </Grid>
          {!target.loading && (
            <p className="text-sm text-ink-soft">
              {target.meal && target.meal.id !== action.mealId
                ? `« ${target.meal.title} » est déjà prévu ${momentFr(targetDate, targetSlot, today)} : les deux repas seront échangés.`
                : `Le créneau ${momentFr(targetDate, targetSlot, today)} est libre.`}
            </p>
          )}
        </>
      ) : (
        <p className="text-sm text-ink-soft">Les ingrédients frais prévus pour ce repas passeront au placard pour ne pas être rachetés.</p>
      )}
      <Field label="Raison" optional htmlFor={`${id}-r`} hint="Kourses apprend de vos imprévus (« le mercredi, souvent pas le temps »).">
        <Input id={`${id}-r`} value={action.reason ?? ''} maxLength={300} placeholder="Pas eu le temps, restes…" onChange={(e) => onChange({ ...action, reason: e.target.value })} />
      </Field>
    </div>
  );
}

function SwapEditor({ action, onChange, today }: { action: Extract<VoiceAction, { type: 'swap_meal' }>; onChange: (u: VoiceActionUpdate) => void; today: IsoDate }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-4">
      <MealMomentFields action={action} onChange={onChange} today={today} label="Plat à remplacer" />
      <div>
        <p className="mb-2 text-sm font-semibold text-ink">Ce que vous cherchez</p>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Type de proposition">
          {(Object.keys(SWAP_MODE_LABELS) as SwapMode[]).map((mode) => (
            <Chip key={mode} selected={action.mode === mode} onClick={() => onChange({ ...action, mode })} aria-pressed={action.mode === mode}>
              {SWAP_MODE_LABELS[mode]}
            </Chip>
          ))}
        </div>
      </div>
      <Field label="Précisions" optional htmlFor={`${id}-i`}>
        <Input id={`${id}-i`} value={action.instructions ?? ''} maxLength={500} placeholder="Sans four, avec du poisson…" onChange={(e) => onChange({ ...action, instructions: e.target.value })} />
      </Field>
    </div>
  );
}

function FeedbackEditor({ action, onChange, today }: { action: Extract<VoiceAction, { type: 'feedback' }>; onChange: (u: VoiceActionUpdate) => void; today: IsoDate }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-4">
      <MealMomentFields action={action} onChange={onChange} today={today} label="Repas noté" />
      <div role="radiogroup" aria-label="Note" className="grid grid-cols-4 gap-2">
        {RATING_OPTIONS.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={action.rating === o.value}
            onClick={() => onChange({ ...action, rating: o.value })}
            className={cn(
              'flex min-h-16 flex-col items-center justify-center gap-1 rounded-2xl border text-xs font-semibold transition-colors',
              action.rating === o.value ? 'border-tomato/40 bg-tomato-soft text-tomato-ink' : 'border-line bg-surface-2 text-ink-soft hover:bg-surface-3',
            )}
          >
            <span className="text-2xl" aria-hidden="true">
              {o.emoji}
            </span>
            {o.label}
          </button>
        ))}
      </div>
      <Field label="Commentaire" optional htmlFor={`${id}-c`}>
        <Input id={`${id}-c`} value={action.comment ?? ''} maxLength={1000} placeholder="Trop salé, les enfants ont adoré…" onChange={(e) => onChange({ ...action, comment: e.target.value })} />
      </Field>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Articles (courses, manques)
// ---------------------------------------------------------------------------

function ShoppingItemsEditor({ items, onChange, withQuantities = false }: { items: VoiceShoppingItem[]; onChange: (items: VoiceShoppingItem[]) => void; withQuantities?: boolean }) {
  const [picking, setPicking] = useState<number | null>(null);
  const update = (i: number, patch: Partial<VoiceShoppingItem>) => onChange(items.map((it, k) => (k === i ? { ...it, ...patch } : it)));
  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col gap-3">
        {items.map((item, i) => (
          <li key={i} className="rounded-2xl border border-line bg-surface-2/60 p-3">
            <div className="flex items-start gap-3">
              {item.product ? <ProductThumb product={item.product} size="sm" /> : <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-surface-3 text-lg" aria-hidden="true">🛒</span>}
              <div className="min-w-0 flex-1">
                <Input aria-label={`Article ${i + 1}`} value={item.label} maxLength={120} onChange={(e) => update(i, { label: e.target.value })} />
                <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-soft">
                  <span className="min-w-0 truncate">{item.product ? `${item.product.label}${item.product.priceCents != null ? ` · ${formatEuros(item.product.priceCents)}` : ''}` : 'Article libre (sans produit du catalogue)'}</span>
                  <button type="button" className="inline-flex min-h-8 items-center gap-1 font-semibold text-tomato-ink underline-offset-2 hover:underline" onClick={() => setPicking(i)}>
                    <PackageSearch className="size-3.5" aria-hidden="true" />
                    {item.product ? 'Changer' : 'Choisir un produit'}
                  </button>
                  {item.product && (
                    <button type="button" className="min-h-8 font-semibold text-ink-soft underline-offset-2 hover:underline" onClick={() => update(i, { product: null, productId: null })}>
                      Retirer le produit
                    </button>
                  )}
                </div>
              </div>
              <IconButton aria-label={`Retirer « ${item.label} »`} icon={<Trash2 />} size="sm" onClick={() => onChange(items.filter((_, k) => k !== i))} />
            </div>
            {withQuantities && (
              <div className="mt-3 flex flex-wrap items-center gap-3 pl-[52px]">
                <Input aria-label={`Quantité de ${item.label}`} className="w-36" value={item.quantityText ?? ''} maxLength={60} placeholder="Quantité" onChange={(e) => update(i, { quantityText: e.target.value })} />
                <NumberStepper aria-label={`Nombre de paquets de ${item.label}`} size="sm" value={item.packages ?? 1} min={1} max={50} onChange={(packages) => update(i, { packages })} suffix={(v) => (v > 1 ? 'paquets' : 'paquet')} />
              </div>
            )}
          </li>
        ))}
      </ul>
      <Button variant="soft" tone="basil" size="sm" leftIcon={<Plus />} onClick={() => onChange([...items, { label: '', packages: 1 }])} className="self-start">
        Ajouter un article
      </Button>
      <ProductPicker
        open={picking !== null}
        onClose={() => setPicking(null)}
        initialQuery={picking !== null ? items[picking]?.label : undefined}
        title="Choisir le produit"
        onPick={(product) => {
          if (picking !== null) update(picking, { product, productId: product.id, label: items[picking]?.label.trim() ? items[picking].label : product.label });
        }}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Absence
// ---------------------------------------------------------------------------

function AbsenceEditor({ action, onChange, persons }: { action: Extract<VoiceAction, { type: 'set_absence' }>; onChange: (a: VoiceAction) => void; persons: PersonDto[] }) {
  const id = useId();
  const active = persons.filter((p) => p.isActive);
  const toggle = (p: PersonDto) => {
    const has = action.personIds.includes(p.id);
    const ids = has ? action.personIds.filter((x) => x !== p.id) : [...action.personIds, p.id];
    const ordered = active.filter((x) => ids.includes(x.id));
    onChange({ ...action, personIds: ordered.map((x) => x.id), personNames: ordered.map((x) => x.name) });
  };
  const toggleSlot = (slot: MealSlot) => {
    const has = action.slots.includes(slot);
    const next = has ? action.slots.filter((s) => s !== slot) : [...action.slots, slot];
    if (!next.length) return;
    onChange({ ...action, slots: SLOT_OPTIONS.map((o) => o.value).filter((s) => next.includes(s)) });
  };
  return (
    <div className="flex flex-col gap-4">
      <div>
        <p className="mb-2 text-sm font-semibold text-ink">Qui est absent ?</p>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Personnes absentes">
          {active.map((p) => (
            <Chip key={p.id} selected={action.personIds.includes(p.id)} onClick={() => toggle(p)} aria-pressed={action.personIds.includes(p.id)} icon={<PersonAvatar person={p} size="xs" />}>
              {p.name}
            </Chip>
          ))}
        </div>
      </div>
      <Grid>
        <Field label="Du" htmlFor={`${id}-s`}>
          <DateInput id={`${id}-s`} value={action.startDate} onChange={(d) => onChange({ ...action, startDate: d, endDate: action.endDate < d ? d : action.endDate })} />
        </Field>
        <Field label="Au" htmlFor={`${id}-e`}>
          <DateInput id={`${id}-e`} value={action.endDate} min={action.startDate} onChange={(d) => onChange({ ...action, endDate: d < action.startDate ? action.startDate : d })} />
        </Field>
      </Grid>
      <div>
        <p className="mb-2 text-sm font-semibold text-ink">Repas concernés</p>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Repas concernés">
          {SLOT_OPTIONS.map((o) => (
            <Chip key={o.value} tone="aubergine" selected={action.slots.includes(o.value)} onClick={() => toggleSlot(o.value)} aria-pressed={action.slots.includes(o.value)}>
              {o.label}
            </Chip>
          ))}
        </div>
      </div>
      <Field label="Précision" optional htmlFor={`${id}-n`}>
        <Input id={`${id}-n`} value={action.note ?? ''} maxLength={300} placeholder="Cantine, chez mamie…" onChange={(e) => onChange({ ...action, note: e.target.value })} />
      </Field>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Recette, mémoire, placard, budget, semaine
// ---------------------------------------------------------------------------

function RecipeEditor({ action, onChange }: { action: Extract<VoiceAction, { type: 'add_recipe' }>; onChange: (a: VoiceAction) => void }) {
  const id = useId();
  const d = action.draft;
  return (
    <div className="flex flex-col gap-3">
      <Field label="Titre" htmlFor={`${id}-t`}>
        <Input id={`${id}-t`} value={d.title} maxLength={120} onChange={(e) => onChange({ ...action, draft: { ...d, title: e.target.value } })} />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm font-semibold text-ink">Portions</span>
        <NumberStepper aria-label="Nombre de portions" size="sm" value={d.servings} min={1} max={50} onChange={(servings) => onChange({ ...action, draft: { ...d, servings } })} />
      </div>
      <p className="text-sm text-ink-soft">Les ingrédients, les étapes et la photo se modifient ensuite depuis la fiche recette.</p>
    </div>
  );
}

function MemoryEditor({ action, onChange, persons }: { action: Extract<VoiceAction, { type: 'add_memory_fact' }>; onChange: (a: VoiceAction) => void; persons: PersonDto[] }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-3">
      <Field label="À retenir" htmlFor={`${id}-t`}>
        <Textarea id={`${id}-t`} value={action.text} maxLength={500} rows={2} onChange={(e) => onChange({ ...action, text: e.target.value })} />
      </Field>
      <Grid>
        <Field label="Concerne" htmlFor={`${id}-p`}>
          <Select
            id={`${id}-p`}
            value={action.personId ?? ''}
            onChange={(e) => {
              const p = persons.find((x) => x.id === e.target.value);
              onChange({ ...action, personId: p?.id ?? null, personName: p?.name ?? null });
            }}
            options={[{ value: '', label: 'Tout le foyer' }, ...persons.map((p) => ({ value: p.id, label: p.name }))]}
          />
        </Field>
        <Field label="Catégorie" htmlFor={`${id}-c`}>
          <Select
            id={`${id}-c`}
            value={action.category}
            onChange={(e) => onChange({ ...action, category: e.target.value as MemoryCategory })}
            options={(Object.keys(MEMORY_CATEGORY_LABELS) as MemoryCategory[]).map((c) => ({ value: c, label: MEMORY_CATEGORY_LABELS[c] }))}
          />
        </Field>
      </Grid>
    </div>
  );
}

function PantryEditor({ action, onChange }: { action: Extract<VoiceAction, { type: 'add_pantry_items' }>; onChange: (a: VoiceAction) => void }) {
  const update = (i: number, patch: Partial<PantryItemInput>) => onChange({ ...action, items: action.items.map((it, k) => (k === i ? { ...it, ...patch } : it)) });
  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col gap-3">
        {action.items.map((item, i) => (
          <li key={i} className="rounded-2xl border border-line bg-surface-2/60 p-3">
            <div className="flex items-center gap-2">
              <Input aria-label={`Produit ${i + 1}`} value={item.label} maxLength={120} onChange={(e) => update(i, { label: e.target.value })} />
              <IconButton aria-label={`Retirer « ${item.label} »`} icon={<Trash2 />} size="sm" onClick={() => onChange({ ...action, items: action.items.filter((_, k) => k !== i) })} />
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Input
                type="date"
                aria-label={`Date limite de ${item.label}`}
                value={item.expiryDate ?? ''}
                onChange={(e) => update(i, { expiryDate: isIsoDate(e.target.value) ? e.target.value : null, expiryKind: isIsoDate(e.target.value) ? (item.expiryKind ?? 'dlc') : null })}
              />
              <Select
                aria-label={`Rangement de ${item.label}`}
                value={item.location ?? 'frigo'}
                onChange={(e) => update(i, { location: e.target.value as PantryLocation })}
                options={(Object.keys(LOCATION_LABELS) as PantryLocation[]).map((l) => ({ value: l, label: LOCATION_LABELS[l] }))}
              />
            </div>
          </li>
        ))}
      </ul>
      <Button variant="soft" tone="blueberry" size="sm" leftIcon={<Plus />} onClick={() => onChange({ ...action, items: [...action.items, { label: '', location: 'frigo', expiryDate: null, expiryKind: null, addedVia: 'voice' }] })} className="self-start">
        Ajouter un produit
      </Button>
    </div>
  );
}

function BudgetEditor({ action, onChange }: { action: Extract<VoiceAction, { type: 'set_budget' }>; onChange: (a: VoiceAction) => void }) {
  const id = useId();
  const [text, setText] = useState(() => (action.weeklyBudgetCents / 100).toFixed(2).replace('.', ','));
  return (
    <Field label="Budget courses par semaine" htmlFor={`${id}-b`} hint="Entre 0 et 10 000 €.">
      <Input
        id={`${id}-b`}
        inputMode="decimal"
        value={text}
        rightSlot={<span className="pr-3 text-sm font-semibold text-ink-soft">€</span>}
        onChange={(e) => {
          setText(e.target.value);
          const v = Number(e.target.value.replace(/\s/g, '').replace(',', '.'));
          if (Number.isFinite(v) && v >= 0 && v <= 10_000) onChange({ ...action, weeklyBudgetCents: Math.round(v * 100) });
        }}
      />
    </Field>
  );
}

function GenerateEditor({ action, onChange, today }: { action: Extract<VoiceAction, { type: 'generate_week' }>; onChange: (a: VoiceAction) => void; today: IsoDate }) {
  const id = useId();
  const monday = mondayOf(today);
  const weeks = [0, 1, 2].map((k) => addDays(monday, k * 7));
  if (!weeks.includes(action.weekStart)) weeks.push(action.weekStart);
  return (
    <div className="flex flex-col gap-3">
      <Field label="Semaine" htmlFor={`${id}-w`}>
        <Select
          id={`${id}-w`}
          value={action.weekStart}
          onChange={(e) => onChange({ ...action, weekStart: e.target.value })}
          options={weeks.sort().map((w) => ({ value: w, label: `${w === monday ? 'Cette semaine' : w === addDays(monday, 7) ? 'Semaine prochaine' : 'Semaine'} · ${formatWeekRange(w)}` }))}
        />
      </Field>
      <Field label="Consignes" optional htmlFor={`${id}-i`}>
        <Input id={`${id}-i`} value={action.instructions ?? ''} maxLength={500} placeholder="Plus de légumes, raclette samedi…" onChange={(e) => onChange({ ...action, instructions: e.target.value })} />
      </Field>
      <p className="text-sm text-ink-soft">Les repas verrouillés sont conservés.</p>
    </div>
  );
}
