import type { DayNutrition, MealDto, MealNutrition, Nutrition, NutritionSource, Uuid } from '@shared/api-types';
import type { Queryable } from '../../db/pool';
import { round } from '../../domain/units';
import { notFound } from '../../lib/errors';
import { linkRequestsFor, loadIngredientRows } from '../recipes/cost';
import { ensureIngredientLinks } from '../recipes/matching';
import { dayNutritionPerPerson, effectiveNutrition, type DayPerson, type IngredientNutritionDetail } from './compute';
import { refreshRecipesNutrition } from './store';

/**
 * Service « nutrition » — EXPORTÉ pour les recettes et le planning :
 *
 *   computeRecipeNutrition(db, householdId, recipeId, servings?)  apports par portion, couverture, total, détail
 *   loadRecipesNutrition(db, householdId, recipeIds)              valeur affichée par recette (cache, en lot)
 *   mealNutritionFor(kind, recipeId, sourceRecipeId, byRecipe)    MealDto.nutrition d'un repas
 *   dayNutrition(persons, meals)                                  WeekDayDto.nutrition (apports par personne)
 *
 * Le calcul (compute.ts) s'appuie sur la table de référence (data.ts) puis sur les valeurs du
 * produit Leclerc associé ; les coûts (recipes/cost.ts) le relancent et tiennent le cache à jour.
 */

export { loadRecipesNutrition } from './store';

export interface RecipeNutritionResult {
  recipeId: Uuid;
  /** Portions de base de la recette. */
  baseServings: number;
  /** Portions demandées pour `total`. */
  servings: number;
  /** Calcul d'après les ingrédients, par portion (null si rien n'est chiffré). */
  perServing: Nutrition | null;
  /** Part du poids des ingrédients (hors eau et facultatifs) aux valeurs connues (0–1). */
  coverage: number;
  /** Calcul pour `servings` portions. */
  total: Nutrition | null;
  /** Poids d'une portion (g, ingrédients pesés). */
  gramsPerServing: number;
  /** Valeur affichée : saisie sur la recette (complétée), sinon calcul si couverture ≥ 70 %. */
  shown: Nutrition | null;
  shownCoverage: number;
  source: NutritionSource | null;
  ingredients: IngredientNutritionDetail[];
}

function scale(n: Nutrition | null, factor: number): Nutrition | null {
  if (!n) return null;
  const out: Nutrition = {};
  for (const [k, v] of Object.entries(n) as [keyof Nutrition, number | undefined][]) {
    if (v == null) continue;
    out[k] = k === 'kcal' ? Math.round(v * factor) : round(v * factor, k === 'salt' ? 2 : 1);
  }
  return out;
}

/**
 * Apports d'une recette du foyer (404 sinon) : somme des ingrédients (g, ml × densité, pièces ×
 * poids d'une pièce), par portion et pour `servings` portions (défaut : portions de la recette).
 * Recherche les produits manquants (repli sur leurs valeurs) et met à jour le cache.
 */
export async function computeRecipeNutrition(db: Queryable, householdId: Uuid, recipeId: Uuid, servings?: number | null): Promise<RecipeNutritionResult> {
  const recipe = await db.maybeOne<{ servings: number; nutrition_per_serving: Nutrition | null; nutrition_computed: Nutrition | null }>(
    'SELECT servings, nutrition_per_serving, nutrition_computed FROM recipes WHERE id = $1 AND household_id = $2',
    [recipeId, householdId],
  );
  if (!recipe) throw notFound('Recette introuvable.');
  const target = servings != null && servings > 0 ? servings : recipe.servings;
  const rows = (await loadIngredientRows(db, [recipeId])).get(recipeId) ?? [];
  const links = await ensureIngredientLinks(db, householdId, linkRequestsFor(rows));
  const calc = (await refreshRecipesNutrition(db, householdId, [{ id: recipeId, servings: recipe.servings, rows }], links)).get(recipeId);
  const perServing = calc?.perServing ?? null;
  const coverage = calc?.coverage ?? 0;
  const shown = effectiveNutrition(recipe.nutrition_per_serving, recipe.nutrition_computed, { perServing, coverage });
  return {
    recipeId,
    baseServings: recipe.servings,
    servings: target,
    perServing,
    coverage,
    total: scale(perServing, target),
    gramsPerServing: calc?.gramsPerServing ?? 0,
    shown: shown.perServing,
    shownCoverage: shown.coverage,
    source: shown.source,
    ingredients: calc?.ingredients ?? [],
  };
}

/**
 * Valeurs d'un repas : recette du repas, ou recette d'origine pour des restes ; null pour une
 * sortie, un repas libre, un créneau à planifier ou une recette sans valeurs suffisantes.
 */
export function mealNutritionFor(
  kind: MealDto['kind'],
  recipeId: Uuid | null,
  sourceRecipeId: Uuid | null,
  byRecipe: ReadonlyMap<Uuid, MealNutrition>,
): MealNutrition | null {
  const id = kind === 'recipe' ? recipeId : kind === 'leftovers' ? sourceRecipeId : null;
  return id ? (byRecipe.get(id) ?? null) : null;
}

/** Apports du jour par personne présente (null si aucun repas chiffré ce jour-là). */
export function dayNutrition(persons: readonly DayPerson[], meals: readonly Pick<MealDto, 'slot' | 'kind' | 'status' | 'presentPersonIds' | 'nutrition'>[]): DayNutrition | null {
  if (!meals.some((m) => m.nutrition && m.status !== 'skipped')) return null;
  const perPerson = dayNutritionPerPerson(persons, meals);
  return perPerson.length ? { perPerson } : null;
}
