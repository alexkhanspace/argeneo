import { Flame } from 'lucide-react';
import type { MealNutrition, MealSlot, Nutrition } from '@shared/api-types';
import { cn } from '@/lib/cn';
import { formatGrams, formatKcal, NBSP } from '@/lib/format';
import { coverageLabel, kcalOf, MEAL_ENERGY_LEVELS, mealEnergyLevel, mealKindText, num, unwrapNutrition } from './model';
import { STATUS_SOFT } from './palette';

export interface NutritionBadgeProps {
  /**
   * Apports d'une portion adulte : `MealDto.nutrition` (MealNutrition, couverture incluse) ou
   * des valeurs brutes (`RecipeDetail.nutritionPerServing`). Rien n'est affiché sans énergie connue.
   */
  value: Nutrition | MealNutrition | null | undefined;
  /** Couverture du calcul (0–1) ; défaut : celle de `MealNutrition`. Sous 90 % : « ≈ 620 kcal ». */
  coverage?: number | null;
  /** Créneau du repas : ajuste le repère (petit-déjeuner 525 kcal, midi 735, soir 630 ; défaut 680). */
  slot?: MealSlot | null;
  /** xs : cartes denses (20 px) · sm (24 px, défaut) · md (28 px). */
  size?: 'xs' | 'sm' | 'md';
  /** Ajoute les protéines : « 608 kcal · 30 g prot. ». */
  showProteins?: boolean;
  /** Ajoute le niveau en clair : « 608 kcal · Équilibré ». */
  showLevel?: boolean;
  /** auto (défaut) : teinte selon le niveau du repas ; neutral : sans jugement (dessert, entrée…). */
  tone?: 'auto' | 'neutral';
  className?: string;
}

const SIZES = {
  xs: 'h-5 gap-0.5 px-1.5 text-[11px] [&_svg]:size-3',
  sm: 'h-6 gap-1 px-2.5 text-xs [&_svg]:size-3.5',
  md: 'h-7 gap-1 px-3 text-[13px] [&_svg]:size-4',
} as const;

/**
 * Pastille compacte « 🔥 620 kcal » d'une portion adulte, teintée selon le niveau du repas :
 * bleu léger · vert équilibré · safran copieux · tomate très copieux (le niveau est aussi
 * donné en texte : info-bulle et lecteur d'écran, ou `showLevel`).
 *   <NutritionBadge value={meal.nutrition} slot={meal.slot} size="xs" />
 */
export function NutritionBadge({ value, coverage, slot, size = 'sm', showProteins, showLevel, tone = 'auto', className }: NutritionBadgeProps) {
  const { values, coverage: ownCoverage } = unwrapNutrition(value);
  const kcal = kcalOf(values);
  if (kcal === undefined) return null;
  const cov = num(coverage ?? undefined) ?? ownCoverage;
  const approx = cov !== undefined && cov < 0.9;
  const level = MEAL_ENERGY_LEVELS[mealEnergyLevel(kcal, slot)];
  const proteins = showProteins ? num(values?.proteins) : undefined;
  const neutral = tone === 'neutral';
  const levelText = neutral ? null : `${level.label.toLowerCase()} pour ${mealKindText(slot)}`;
  const title = [`${formatKcal(kcal)} par portion adulte`, levelText, proteins !== undefined ? `${formatGrams(proteins)} de protéines` : null, cov !== undefined ? coverageLabel(cov).toLowerCase() : null]
    .filter(Boolean)
    .join(' · ');

  return (
    <span
      title={title}
      className={cn('inline-flex max-w-full shrink-0 items-center rounded-full font-semibold whitespace-nowrap', SIZES[size], neutral ? 'bg-surface-3 text-ink-soft' : STATUS_SOFT[level.tone], className)}
    >
      <Flame aria-hidden="true" className="shrink-0" />
      <span className="tabular truncate">
        {approx && (
          <>
            <span aria-hidden="true">≈{NBSP}</span>
            <span className="sr-only">environ </span>
          </>
        )}
        {formatKcal(kcal)}
        {proteins !== undefined && (
          <span className="font-medium opacity-80">
            {' '}
            · {formatGrams(proteins)}
            {NBSP}prot.
          </span>
        )}
        {showLevel && !neutral && <span className="font-medium opacity-80"> · {level.label}</span>}
      </span>
      <span className="sr-only">
        {' '}
        par portion{levelText ? `, ${levelText}` : ''}
      </span>
    </span>
  );
}
