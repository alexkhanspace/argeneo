import { Users } from 'lucide-react';
import type { RecipeDetail } from '@shared/api-types';
import { NumberStepper, Price, ProgressBar, Spinner } from '@/components/ui';
import { cn } from '@/lib/cn';
import { NBSP, plural } from '@/lib/format';
import { coverageText } from '../format';

export interface ServingsCostCardProps {
  recipe: RecipeDetail;
  servings: number;
  onServingsChange: (servings: number) => void;
  /** Nombre de personnes actives du foyer (raccourci « Pour le foyer »). */
  householdSize: number | null;
  /** Recalcul en cours (nouvelles portions). */
  updating?: boolean;
  className?: string;
}

/** Portions (mise à l'échelle en direct) et coût estimé avec les prix Leclerc. */
export function ServingsCostCard({ recipe, servings, onServingsChange, householdSize, updating, className }: ServingsCostCardProps) {
  const total = recipe.scaledCostCents;
  const perServing = total !== null && recipe.scaledServings > 0 ? Math.round(total / recipe.scaledServings) : null;
  const coverage = recipe.costCoverage;
  const coveragePct = Math.round(Math.max(0, Math.min(1, coverage)) * 100);
  const showHousehold = householdSize !== null && householdSize > 0 && householdSize !== servings && householdSize <= 50;

  return (
    <section
      aria-label="Portions et coût"
      className={cn('relative overflow-hidden rounded-3xl border border-saffron/30 bg-[linear-gradient(140deg,var(--color-saffron-soft),var(--color-surface)_75%)] p-4 shadow-soft sm:p-5', className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <NumberStepper
            value={servings}
            onChange={onServingsChange}
            min={1}
            max={50}
            aria-label="Nombre de portions"
            suffix={(v) => plural(v, 'portion')}
            size="md"
            className="bg-surface/80"
          />
          {updating && <Spinner size="sm" className="text-saffron-ink" label="Recalcul des quantités" />}
        </div>
        {showHousehold && (
          <button
            type="button"
            onClick={() => onServingsChange(householdSize)}
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-saffron/40 bg-surface/70 px-3 text-[13px] font-semibold text-saffron-ink transition-colors hover:bg-surface"
          >
            <Users className="size-4" aria-hidden="true" />
            Pour le foyer ({householdSize})
          </button>
        )}
      </div>
      {servings !== recipe.servings && (
        <p className="mt-2 text-[13px] text-ink-soft">
          Recette prévue pour {recipe.servings}
          {NBSP}
          {plural(recipe.servings, 'portion')}{NBSP}: quantités et coût adaptés.{' '}
          <button type="button" className="font-semibold text-tomato-ink underline-offset-2 hover:underline" onClick={() => onServingsChange(recipe.servings)}>
            Revenir à {recipe.servings}
          </button>
        </p>
      )}

      <div className="mt-4 grid grid-cols-2 gap-3">
        <div className="rounded-2xl bg-surface/80 p-3 shadow-[inset_0_0_0_1px_var(--color-line)]">
          <p className="text-xs font-bold tracking-[0.06em] text-ink-soft uppercase">Total</p>
          <Price cents={total} size="xl" className={cn('mt-1 transition-opacity', updating && 'opacity-50')} empty="—" />
        </div>
        <div className="rounded-2xl bg-surface/80 p-3 shadow-[inset_0_0_0_1px_var(--color-line)]">
          <p className="text-xs font-bold tracking-[0.06em] text-ink-soft uppercase">Par portion</p>
          <Price cents={perServing} size="xl" tone="tomato" className={cn('mt-1 transition-opacity', updating && 'opacity-50')} empty="—" />
        </div>
      </div>

      <div className="mt-4">
        <ProgressBar value={coverage} tone={coveragePct >= 85 ? 'basil' : coveragePct >= 50 ? 'saffron' : 'tomato'} size="xs" aria-label="Part des ingrédients chiffrés" />
        <p className="mt-1.5 text-[13px] text-ink-soft">
          {coverageText(coverage)}
          {coveragePct < 100 && ' · associez un produit aux ingrédients sans prix pour affiner.'}
          {coveragePct >= 100 && ' · prix Leclerc, quantités utilisées seulement.'}
        </p>
      </div>
    </section>
  );
}
