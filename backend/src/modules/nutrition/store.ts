import type { MealNutrition, Nutrition, Uuid } from '@shared/api-types';
import type { Queryable } from '../../db/pool';
import {
  completeNutrition,
  computeNutritionFromRows,
  NUTRITION_MIN_COVERAGE,
  plausibleProductNutrition,
  productIdsNeedingNutrition,
  type NutritionRow,
  type ProductNutrition,
  type RecipeNutritionCalc,
  type ResolvedProductLink,
} from './compute';

/**
 * Valeurs nutritionnelles — accès base (cache des recettes, valeurs des produits) :
 *
 *   loadProductNutrition(db, productIds)              valeurs plausibles des produits (pour 100 g / 100 ml)
 *   refreshRecipesNutrition(db, householdId, items, links)
 *                                                     calcule et mémorise (recipes.nutrition_*) un lot de recettes
 *   loadRecipesNutrition(db, householdId, recipeIds)  valeur affichée par recette (MealNutrition) d'après le cache
 *
 * Mémorisation : `nutrition_computed` / `nutrition_coverage` / `nutrition_computed_at` reçoivent
 * toujours le dernier calcul ; `nutrition_per_serving` (valeur affichée, lue aussi par le
 * planificateur) reçoit le calcul si la couverture atteint 70 %, et redevient NULL sinon — sauf
 * si elle contient une valeur saisie (différente du dernier calcul), jamais écrasée.
 */

/** Valeurs nutritionnelles des produits (repli quand l'ingrédient n'est pas dans la table). */
export async function loadProductNutrition(db: Queryable, productIds: readonly number[]): Promise<Map<number, ProductNutrition>> {
  const map = new Map<number, ProductNutrition>();
  const ids = [...new Set(productIds)];
  if (!ids.length) return map;
  const rows = await db.many<{ id: number | string; nutrition: Nutrition | null; pack_unit: string | null }>(
    'SELECT id, nutrition, pack_unit FROM products WHERE id = ANY($1::bigint[]) AND nutrition IS NOT NULL',
    [ids],
  );
  for (const r of rows) {
    const n = plausibleProductNutrition(r.nutrition);
    if (n) map.set(Number(r.id), { nutrition: n, per: r.pack_unit === 'ml' ? 'ml' : 'g' });
  }
  return map;
}

export interface RecipeNutritionItem {
  id: Uuid;
  /** Portions de base de la recette. */
  servings: number;
  rows: readonly NutritionRow[];
}

/** Calcule les apports d'un lot de recettes (liens déjà résolus) et met à jour le cache ; un résultat par recette. */
export async function refreshRecipesNutrition(
  db: Queryable,
  householdId: Uuid,
  items: readonly RecipeNutritionItem[],
  links: ReadonlyMap<string, ResolvedProductLink>,
): Promise<Map<Uuid, RecipeNutritionCalc>> {
  const out = new Map<Uuid, RecipeNutritionCalc>();
  if (!items.length) return out;
  const productIds = items.flatMap((i) => productIdsNeedingNutrition(i.rows, links));
  const productNutrition = await loadProductNutrition(db, productIds);
  for (const i of items) out.set(i.id, computeNutritionFromRows(i.rows, i.servings, links, productNutrition));
  await saveRecipesNutrition(
    db,
    householdId,
    items.map((i) => {
      const calc = out.get(i.id) as RecipeNutritionCalc;
      return { id: i.id, nutrition: calc.perServing, coverage: calc.coverage };
    }),
  );
  return out;
}

/**
 * Mémorise les calculs (une seule requête, lignes inchangées non réécrites). La valeur affichée
 * n'est remplacée que si elle est vide ou égale au calcul précédent (jsonb : mêmes clés et nombres).
 */
export async function saveRecipesNutrition(
  db: Queryable,
  householdId: Uuid,
  entries: readonly { id: Uuid; nutrition: Nutrition | null; coverage: number }[],
): Promise<void> {
  if (!entries.length) return;
  const payload = JSON.stringify(entries.map((e) => ({ id: e.id, nutrition: e.nutrition, coverage: e.coverage })));
  await db.exec(
    `WITH v AS (
       SELECT x.id, CASE WHEN jsonb_typeof(x.nutrition) = 'object' THEN x.nutrition END AS nutrition, x.coverage
         FROM jsonb_to_recordset($2::jsonb) AS x(id uuid, nutrition jsonb, coverage numeric)
     ), c AS (
       SELECT r.id, v.nutrition, v.coverage,
              (r.nutrition_per_serving IS NOT NULL AND r.nutrition_per_serving IS DISTINCT FROM r.nutrition_computed) AS provided,
              CASE WHEN v.coverage >= $3 THEN v.nutrition END AS shown
         FROM recipes r JOIN v ON v.id = r.id
        WHERE r.household_id = $1
     )
     UPDATE recipes r SET
       nutrition_per_serving = CASE WHEN c.provided THEN r.nutrition_per_serving ELSE c.shown END,
       nutrition_computed = c.nutrition,
       nutrition_coverage = c.coverage,
       nutrition_computed_at = now()
     FROM c
     WHERE r.id = c.id AND r.household_id = $1
       AND (r.nutrition_computed_at IS NULL
            OR r.nutrition_computed IS DISTINCT FROM c.nutrition
            OR r.nutrition_coverage IS DISTINCT FROM c.coverage
            OR (NOT c.provided AND r.nutrition_per_serving IS DISTINCT FROM c.shown))`,
    [householdId, payload, NUTRITION_MIN_COVERAGE],
  );
}

/**
 * Valeur nutritionnelle affichée de chaque recette d'après le cache (à appeler après un calcul :
 * getRecipeSummaries / computeRecipeCosts le tiennent à jour) : valeur saisie (source `recipe`,
 * couverture 1) ou calcul suffisant (source `computed`). Recettes sans valeur : absentes.
 */
export async function loadRecipesNutrition(db: Queryable, householdId: Uuid, recipeIds: readonly Uuid[]): Promise<Map<Uuid, MealNutrition>> {
  const map = new Map<Uuid, MealNutrition>();
  const ids = [...new Set(recipeIds)];
  if (!ids.length) return map;
  const rows = await db.many<{ id: Uuid; nutrition: Nutrition | null; computed: Nutrition | null; coverage: number | string | null; provided: boolean }>(
    `SELECT id, nutrition_per_serving AS nutrition, nutrition_computed AS computed, nutrition_coverage AS coverage,
            (nutrition_per_serving IS DISTINCT FROM nutrition_computed) AS provided
       FROM recipes
      WHERE household_id = $1 AND id = ANY($2::uuid[]) AND nutrition_per_serving IS NOT NULL`,
    [householdId, ids],
  );
  for (const r of rows) {
    if (!r.nutrition || typeof r.nutrition !== 'object' || r.nutrition.kcal == null) continue;
    const coverage = r.coverage == null ? null : Number(r.coverage);
    const enough = r.computed != null && coverage != null && coverage >= NUTRITION_MIN_COVERAGE;
    map.set(
      r.id,
      r.provided
        ? { perPortion: completeNutrition(r.nutrition, enough ? r.computed : null), coverage: 1, source: 'recipe' }
        : { perPortion: r.nutrition, coverage: coverage ?? 1, source: 'computed' },
    );
  }
  return map;
}
