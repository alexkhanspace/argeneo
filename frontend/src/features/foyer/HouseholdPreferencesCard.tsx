import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { toast } from 'sonner';
import type { HouseholdDto, HouseholdSettings, MealSlot, PriceSource, UpdateHouseholdRequest } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useUpdateHousehold } from '@/api/queries/household';
import { Button, Card, NumberStepper, Switch, Textarea } from '@/components/ui';
import { cn } from '@/lib/cn';
import { MAX_PLANNER_INSTRUCTIONS, SETTINGS_DEFAULTS, WEEKDAYS } from './constants';
import { MealSlotsPicker } from './MealSlotsPicker';
import { RadioCards } from './RadioCards';

interface Prefs {
  mealSlots: MealSlot[];
  priceSource: PriceSource;
  weekdayMaxMinutes: number;
  weekendMaxMinutes: number;
  newRecipesPerWeek: number;
  shoppingDay: number;
  plannedLeftovers: boolean;
  autoRecipeImages: boolean;
  plannerInstructions: string;
}

function prefsOf(h: HouseholdDto): Prefs {
  const s = h.settings;
  return {
    mealSlots: h.mealSlots,
    priceSource: h.priceSource,
    weekdayMaxMinutes: s.weekdayMaxMinutes ?? SETTINGS_DEFAULTS.weekdayMaxMinutes,
    weekendMaxMinutes: s.weekendMaxMinutes ?? SETTINGS_DEFAULTS.weekendMaxMinutes,
    newRecipesPerWeek: s.newRecipesPerWeek ?? SETTINGS_DEFAULTS.newRecipesPerWeek,
    shoppingDay: s.shoppingDay ?? SETTINGS_DEFAULTS.shoppingDay,
    plannedLeftovers: s.plannedLeftovers ?? SETTINGS_DEFAULTS.plannedLeftovers,
    autoRecipeImages: s.autoRecipeImages ?? SETTINGS_DEFAULTS.autoRecipeImages,
    plannerInstructions: s.plannerInstructions ?? '',
  };
}

/** Corps PATCH minimal : seuls les champs modifiés. */
function buildPatch(before: Prefs, after: Prefs): UpdateHouseholdRequest {
  const patch: UpdateHouseholdRequest = {};
  if (before.mealSlots.join() !== after.mealSlots.join()) patch.mealSlots = after.mealSlots;
  if (before.priceSource !== after.priceSource) patch.priceSource = after.priceSource;
  const settings: Partial<HouseholdSettings> = {};
  const keys = ['weekdayMaxMinutes', 'weekendMaxMinutes', 'newRecipesPerWeek', 'shoppingDay', 'plannedLeftovers', 'autoRecipeImages'] as const;
  for (const k of keys) if (before[k] !== after[k]) (settings as Record<string, unknown>)[k] = after[k];
  // Des consignes vides suppriment le réglage côté serveur.
  if (before.plannerInstructions.trim() !== after.plannerInstructions.trim()) settings.plannerInstructions = after.plannerInstructions.trim();
  if (Object.keys(settings).length) patch.settings = settings;
  return patch;
}

function Row({ title, description, children, stack }: { title: ReactNode; description?: ReactNode; children: ReactNode; stack?: boolean }) {
  return (
    <div className={cn('flex flex-col gap-3 border-b border-line/70 py-5 last:border-b-0 last:pb-0 first:pt-0', !stack && 'sm:flex-row sm:items-center sm:justify-between sm:gap-6')}>
      <div className="min-w-0 sm:max-w-md">
        <p className="text-[15px] font-semibold text-ink">{title}</p>
        {description && <p className="mt-0.5 text-[13px] text-ink-soft">{description}</p>}
      </div>
      <div className={cn('min-w-0', !stack && 'sm:shrink-0')}>{children}</div>
    </div>
  );
}

function DayPicker({ value, onChange }: { value: number; onChange: (d: number) => void }) {
  return (
    <div role="radiogroup" aria-label="Jour des courses" className="grid w-full grid-cols-7 gap-1 sm:flex sm:w-auto sm:gap-1.5">
      {WEEKDAYS.map((d) => {
        const on = d.value === value;
        return (
          <button
            key={d.value}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={d.long}
            onClick={() => onChange(d.value)}
            className={cn(
              'inline-flex h-11 min-w-0 items-center justify-center rounded-full border text-[13px] font-bold transition-[background-color,color,border-color,transform] active:scale-90 sm:w-11',
              on ? 'border-transparent bg-blueberry-strong text-white' : 'border-line-strong bg-surface text-ink hover:bg-surface-2',
            )}
          >
            {d.short}
          </button>
        );
      })}
    </div>
  );
}

/** Préférences du foyer (planification, courses, prix, assistant), enregistrées ensemble. */
export function HouseholdPreferencesCard({ household }: { household: HouseholdDto }) {
  const update = useUpdateHousehold();
  const saved = useMemo(() => prefsOf(household), [household]);
  const [prefs, setPrefs] = useState<Prefs>(saved);

  // Après un enregistrement (ou une modification depuis un autre écran), on repart de l'état serveur ;
  // un simple rafraîchissement sans changement ne doit pas effacer la saisie en cours.
  const savedKey = JSON.stringify(saved);
  useEffect(() => {
    setPrefs(saved);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey]);

  const patch = buildPatch(saved, prefs);
  const dirty = Object.keys(patch).length > 0;
  const set = <K extends keyof Prefs>(k: K, v: Prefs[K]) => setPrefs((p) => ({ ...p, [k]: v }));

  const save = async () => {
    try {
      await update.mutateAsync(patch);
      toast.success('Préférences enregistrées');
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  return (
    <Card className="pb-0 sm:pb-0">
      <div className="flex flex-col">
        <Row title="Repas à planifier" description="Au moins un créneau par jour." stack>
          <MealSlotsPicker value={prefs.mealSlots} onChange={(v) => set('mealSlots', v)} />
        </Row>
        <Row title="Temps max en semaine" description="Préparation et cuisson, les soirs de semaine.">
          <NumberStepper aria-label="Temps maximal en semaine" value={prefs.weekdayMaxMinutes} onChange={(v) => set('weekdayMaxMinutes', v)} min={10} max={240} step={5} suffix="min" />
        </Row>
        <Row title="Temps max le week-end" description="Pour les plats plus longs du samedi et du dimanche.">
          <NumberStepper aria-label="Temps maximal le week-end" value={prefs.weekendMaxMinutes} onChange={(v) => set('weekendMaxMinutes', v)} min={10} max={360} step={5} suffix="min" />
        </Row>
        <Row title="Nouvelles recettes par semaine" description="Au plus, en plus de vos recettes connues (0 = uniquement les vôtres).">
          <NumberStepper aria-label="Nouvelles recettes par semaine" value={prefs.newRecipesPerWeek} onChange={(v) => set('newRecipesPerWeek', v)} min={0} max={7} suffix={(n) => (n > 1 ? 'nouvelles' : 'nouvelle')} />
        </Row>
        <Row title="Jour des courses" description="Les menus et la liste de courses sont préparés pour ce jour-là.">
          <DayPicker value={prefs.shoppingDay} onChange={(v) => set('shoppingDay', v)} />
        </Row>
        <Row title="Source des prix Leclerc" description="Repli automatique sur l’autre source si un produit n’y est pas proposé." stack>
          <RadioCards<PriceSource>
            aria-label="Source des prix"
            size="sm"
            className="sm:grid-cols-2"
            value={prefs.priceSource}
            onChange={(v) => set('priceSource', v)}
            options={[
              { value: 'drive', emoji: '🚗', label: 'Drive', description: 'Prix du drive Leclerc (catalogue principal).' },
              { value: 'magasin', emoji: '🏬', label: 'Magasin', description: 'Prix relevés en magasin, si le fichier a été importé.' },
            ]}
          />
        </Row>
        <div className="flex flex-col gap-1 border-b border-line/70 py-4">
          <Switch
            checked={prefs.plannedLeftovers}
            onChange={(v) => set('plannedLeftovers', v)}
            label="Prévoir des restes"
            description="Cuisiner un peu plus le soir pour le déjeuner du lendemain."
          />
          <Switch
            checked={prefs.autoRecipeImages}
            onChange={(v) => set('autoRecipeImages', v)}
            label="Photos automatiques des recettes"
            description="Une image appétissante est générée pour chaque nouvelle recette sans photo."
          />
        </div>
        <Row title="Consignes permanentes pour l’assistant" description="Transmises à chaque génération de menus (sans nom ni donnée de contact)." stack>
          <Textarea
            aria-label="Consignes permanentes pour l’assistant"
            value={prefs.plannerInstructions}
            onChange={(e) => set('plannerInstructions', e.target.value.slice(0, MAX_PLANNER_INSTRUCTIONS))}
            rows={3}
            placeholder="Ex. « Le vendredi soir, c’est pizza maison. Pas de poisson le lundi. Des légumes de saison au maximum. »"
          />
          <p className="tabular mt-1.5 text-right text-xs text-ink-soft">
            {prefs.plannerInstructions.length} / {MAX_PLANNER_INSTRUCTIONS}
          </p>
        </Row>
      </div>

      <div className="sticky z-20 -mx-4 mt-2 sm:-mx-5" style={{ bottom: 'calc(var(--app-bottom-offset) + 0.75rem)' }}>
        <AnimatePresence initial={false}>
          {dirty && (
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 12 }}
              transition={{ duration: 0.18 }}
              className="mx-2 mb-2 flex items-center gap-2 rounded-2xl border border-line/70 bg-surface/95 p-2 pl-4 shadow-pop backdrop-blur max-sm:mr-20"
              role="region"
              aria-label="Modifications non enregistrées"
            >
              <p className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink">Modifications non enregistrées</p>
              <Button size="sm" variant="ghost" onClick={() => setPrefs(saved)} disabled={update.isPending}>
                Annuler
              </Button>
              <Button size="sm" onClick={() => void save()} loading={update.isPending}>
                Enregistrer
              </Button>
            </motion.div>
          )}
        </AnimatePresence>
        {!dirty && <div className="h-4 sm:h-5" aria-hidden="true" />}
      </div>
    </Card>
  );
}
