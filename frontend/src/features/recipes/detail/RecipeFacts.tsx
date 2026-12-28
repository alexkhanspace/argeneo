import { toast } from 'sonner';
import type { RecipeDetail, RecipeFrequency } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { usePatchRecipe } from '@/api/queries/recipes';
import { useReference } from '@/api/queries/reference';
import { Card, CardHeader, CardTitle, SegmentedControl } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatDateFr, formatGrams, formatKcal, NBSP } from '@/lib/format';
import { ALLERGEN_FALLBACK, DIET_FLAG_FALLBACK, FREQUENCY_OPTIONS } from '../constants';
import { cookedCountText, ratingLook, ratingText, sinceText } from '../format';

/** Allergènes, marqueurs de régime et régimes compatibles. */
export function AllergenFacts({ recipe, className }: { recipe: RecipeDetail; className?: string }) {
  const ref = useReference();
  const allergens = ref.data?.allergens ?? ALLERGEN_FALLBACK;
  const flags = ref.data?.dietFlags ?? DIET_FLAG_FALLBACK;
  const diets = ref.data?.diets ?? [];
  const present = allergens.filter((a) => recipe.allergens.includes(a.code));
  const markers = flags.filter((f) => recipe.dietFlags.includes(f.code) && f.code !== 'viande' && f.code !== 'gluten' && f.code !== 'oeuf' && f.code !== 'laitier');
  const compatible = diets.filter((d) => !d.excludes.some((x) => recipe.dietFlags.includes(x)) && !(d.code === 'sans_gluten' && recipe.allergens.includes('gluten')) && !(d.code === 'sans_lactose' && recipe.allergens.includes('lait')));

  return (
    <div className={cn('space-y-3', className)}>
      <div>
        <h3 className="mb-1.5 text-xs font-bold tracking-[0.08em] text-ink-soft uppercase">Allergènes</h3>
        {present.length ? (
          <ul className="flex flex-wrap gap-1.5">
            {present.map((a) => (
              <li key={a.code} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-tomato-soft px-3 text-[13px] font-semibold text-tomato-ink">
                <span aria-hidden="true">{a.emoji}</span>
                {a.label}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-ink-soft">Aucun des 14 allergènes réglementaires repéré.</p>
        )}
      </div>
      {markers.length > 0 && (
        <div>
          <h3 className="mb-1.5 text-xs font-bold tracking-[0.08em] text-ink-soft uppercase">Contient</h3>
          <ul className="flex flex-wrap gap-1.5">
            {markers.map((f) => (
              <li key={f.code} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-surface-3 px-3 text-[13px] font-semibold text-ink-soft">
                <span aria-hidden="true">{f.emoji}</span>
                {f.label}
              </li>
            ))}
          </ul>
        </div>
      )}
      {compatible.length > 0 && (
        <div>
          <h3 className="mb-1.5 text-xs font-bold tracking-[0.08em] text-ink-soft uppercase">Convient aux régimes</h3>
          <ul className="flex flex-wrap gap-1.5">
            {compatible.map((d) => (
              <li key={d.code} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-basil-soft px-3 text-[13px] font-semibold text-basil-ink">
                <span aria-hidden="true">{d.emoji}</span>
                {d.label}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Apports estimés par portion (si connus). */
export function NutritionFacts({ recipe, className }: { recipe: RecipeDetail; className?: string }) {
  const n = recipe.nutritionPerServing;
  if (!n || (n.kcal === undefined && n.proteins === undefined && n.carbs === undefined && n.fat === undefined)) return null;
  const tiles = [
    { label: 'Énergie', value: formatKcal(n.kcal), tone: 'bg-tomato-soft text-tomato-ink' },
    { label: 'Protéines', value: formatGrams(n.proteins), tone: 'bg-blueberry-soft text-blueberry-ink' },
    { label: 'Glucides', value: formatGrams(n.carbs), tone: 'bg-saffron-soft text-saffron-ink' },
    { label: 'Lipides', value: formatGrams(n.fat), tone: 'bg-aubergine-soft text-aubergine-ink' },
  ];
  return (
    <div className={className}>
      <h3 className="mb-1.5 text-xs font-bold tracking-[0.08em] text-ink-soft uppercase">Apports par portion (estimés)</h3>
      <dl className="grid grid-cols-4 gap-2">
        {tiles.map((t) => (
          <div key={t.label} className={cn('rounded-2xl px-2 py-2.5 text-center', t.tone)}>
            <dt className="text-[11px] font-bold tracking-wide uppercase opacity-80">{t.label}</dt>
            <dd className="tabular mt-0.5 font-display text-[15px] font-semibold">{t.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** Historique (cuisinée, dernière fois, note) et fréquence souhaitée. */
export function HistoryCard({ recipe, className }: { recipe: RecipeDetail; className?: string }) {
  const patch = usePatchRecipe();
  const look = ratingLook(recipe.avgRating);
  const setFrequency = (value: RecipeFrequency | 'none') => {
    const frequency = value === 'none' ? null : value;
    if (frequency === recipe.frequency) return;
    patch.mutate({ id: recipe.id, patch: { frequency } }, { onError: (err) => toast.error(errorMessage(err)) });
  };

  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle icon="📒">Dans notre famille</CardTitle>
      </CardHeader>
      <dl className="grid grid-cols-3 gap-2">
        <div className="rounded-2xl bg-surface-2 px-3 py-3">
          <dt className="text-[12px] font-semibold text-ink-soft">Cuisinée</dt>
          <dd className="tabular mt-0.5 font-display text-2xl leading-none font-semibold text-ink">
            {recipe.timesCooked}
            <span className="ml-1 font-sans text-[13px] font-semibold text-ink-soft">fois</span>
          </dd>
        </div>
        <div className="rounded-2xl bg-surface-2 px-3 py-3">
          <dt className="text-[12px] font-semibold text-ink-soft">Dernière fois</dt>
          <dd className="mt-1 text-[14px] leading-tight font-semibold text-ink" title={recipe.lastCookedAt ? formatDateFr(recipe.lastCookedAt) : undefined}>
            {recipe.lastCookedAt ? sinceText(recipe.lastCookedAt) : 'Jamais'}
          </dd>
        </div>
        <div className="rounded-2xl bg-surface-2 px-3 py-3">
          <dt className="text-[12px] font-semibold text-ink-soft">Avis</dt>
          <dd className="mt-0.5 flex items-center gap-1 text-[14px] font-semibold text-ink">
            {look && recipe.avgRating !== null ? (
              <>
                <span className="text-xl leading-none" aria-hidden="true">
                  {look.emoji}
                </span>
                <span className="tabular">{ratingText(recipe.avgRating)}</span>
              </>
            ) : (
              <span className="mt-0.5 text-ink-soft">Aucun</span>
            )}
          </dd>
        </div>
      </dl>
      <p className="mt-3 text-[13px] text-ink-soft">
        {recipe.timesCooked ? `${cookedCountText(recipe.timesCooked)}${look ? ` · ${look.label.toLowerCase()} par la famille` : ''}.` : 'Pas encore au menu\u00A0: elle sera proposée comme nouveauté.'}
      </p>
      <div className="mt-4">
        <p className="mb-2 text-sm font-semibold text-ink">À quelle fréquence la prévoir{NBSP}?</p>
        <SegmentedControl<RecipeFrequency | 'none'>
          aria-label="Fréquence souhaitée"
          size="sm"
          fullWidth
          value={recipe.frequency ?? 'none'}
          onChange={setFrequency}
          options={[...FREQUENCY_OPTIONS.map((f) => ({ value: f.value, label: f.value === 'sometimes' ? 'Parfois' : f.label })), { value: 'none' as const, label: 'Libre' }]}
        />
        <p className="mt-1.5 text-[12.5px] text-ink-soft">{recipe.frequency ? FREQUENCY_OPTIONS.find((f) => f.value === recipe.frequency)?.hint : 'Le planificateur décide selon l’historique.'}</p>
      </div>
      {recipe.sourceNote && (
        <blockquote className="mt-4 rounded-2xl border-l-4 border-saffron bg-saffron-soft/60 px-4 py-3 font-display text-[15px] text-ink italic">
          {recipe.sourceNote}
        </blockquote>
      )}
    </Card>
  );
}
