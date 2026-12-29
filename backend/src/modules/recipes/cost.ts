import type { BaseUnit, IngredientDto, Nutrition, NutritionSource, ProductSummary, RayonCode, UnitCode, Uuid } from '@shared/api-types';
import type { Queryable } from '../../db/pool';
import { round, scaleQuantity } from '../../domain/units';
import { notFound } from '../../lib/errors';
import { effectiveNutrition } from '../nutrition/compute';
import { refreshRecipesNutrition } from '../nutrition/store';
import { formatIngredientDisplay } from './ingredients';
import { ensureIngredientLinks, type LinkRequest, type ResolvedLink } from './matching';
import { effectiveGramsPerPiece, quantityCost } from './pricing';

export { effectiveGramsPerPiece } from './pricing';

/**
 * Coût des recettes — EXPORTÉ pour le planning (coût d'un repas) et les courses
 * (ingrédients à l'échelle) :
 *
 *   computeRecipeCost(db, householdId, recipeId, servings?)
 *   getScaledIngredients(db, householdId, recipeId, servings)
 *   getScaledIngredientsBatch(db, householdId, [{ recipeId, servings }])
 *   computeRecipeCosts(db, householdId, [{ id, servings }])   (lot, résumés)
 *
 * Coût d'un ingrédient = part proportionnelle du prix payé du produit associé (source
 * préférée du foyer, repli sur l'autre ; remise immédiate active déduite, comme la liste
 * de courses) : costOfQuantity(domain/units.ts), via recipes/pricing.ts.
 * Les produits de base (pantryStaple : sel, poivre, huile…) comptent pour leur coût
 * proportionnel quand il est connu, sans peser sur la couverture (calculée sur les
 * ingrédients principaux). Les ingrédients facultatifs sont chiffrés individuellement
 * mais exclus du total. L'eau du robinet (notPurchased) coûte 0.
 *
 * Nutrition (module nutrition) : chaque calcul de coût (unitaire ou en lot) calcule aussi les
 * apports par portion avec les mêmes lignes et liens, et met à jour le cache
 * recipes.nutrition_per_serving / nutrition_computed / nutrition_coverage ; computeRecipeCost
 * renvoie la valeur affichée (`nutrition`).
 */

export interface IngredientRow {
  id: Uuid;
  recipe_id: Uuid;
  position: number;
  name: string;
  ingredient_key: string;
  display: string | null;
  quantity: number | null;
  unit: UnitCode | null;
  quantity_base: number | null;
  base_unit: BaseUnit | null;
  grams_per_piece: number | null;
  optional: boolean;
  pantry_staple: boolean;
  rayon_hint: RayonCode | null;
  note: string | null;
}

export interface RecipeCostSummary {
  /** Coût total pour les portions demandées (centimes), null si aucun ingrédient chiffré. */
  costCents: number | null;
  perServingCents: number | null;
  /** Part des ingrédients chiffrée (0–1). */
  coverage: number;
}

export interface RecipeNutritionInfo {
  /** Calcul d'après les ingrédients (par portion), null si rien n'est chiffré. */
  computed: Nutrition | null;
  /** Part du poids des ingrédients dont les valeurs sont connues (0–1). */
  computedCoverage: number;
  /** Valeur à afficher : saisie sur la recette (complétée par le calcul), sinon calcul si couverture ≥ 70 %. */
  perServing: Nutrition | null;
  /** Couverture de la valeur affichée (1 pour une valeur saisie). */
  coverage: number;
  source: NutritionSource | null;
}

export interface RecipeCostResult extends RecipeCostSummary {
  servings: number;
  /** Coût pour les portions de base de la recette (valeur mise en cache). */
  baseCostCents: number | null;
  ingredients: IngredientDto[];
  /** Apports par portion (module nutrition). */
  nutrition?: RecipeNutritionInfo;
}

const INGREDIENT_COLUMNS = `id, recipe_id, position, name, ingredient_key, display, quantity, unit, quantity_base, base_unit,
  grams_per_piece, optional, pantry_staple, rayon_hint, note`;

/** Ingrédients de plusieurs recettes (ordre de saisie), sans contrôle de foyer : à appeler sur des ids déjà vérifiés. */
export async function loadIngredientRows(db: Queryable, recipeIds: Uuid[]): Promise<Map<Uuid, IngredientRow[]>> {
  const map = new Map<Uuid, IngredientRow[]>();
  const ids = [...new Set(recipeIds)];
  for (const id of ids) map.set(id, []);
  if (!ids.length) return map;
  const rows = await db.many<IngredientRow>(
    `SELECT ${INGREDIENT_COLUMNS} FROM recipe_ingredients WHERE recipe_id = ANY($1::uuid[]) ORDER BY recipe_id, position, id`,
    [ids],
  );
  for (const r of rows) map.get(r.recipe_id)?.push(r);
  return map;
}

export function linkRequestsFor(rows: IngredientRow[]): LinkRequest[] {
  return rows.map((r) => ({
    key: r.ingredient_key,
    baseUnit: r.base_unit,
    unit: r.unit,
    gramsPerPiece: r.grams_per_piece == null ? null : Number(r.grams_per_piece),
  }));
}

function ingredientCost(row: IngredientRow, qtyBase: number | null, product: ProductSummary | null, notPurchased: boolean): number | null {
  if (notPurchased) return 0;
  return quantityCost(qtyBase, row.base_unit, row.unit, product, row.grams_per_piece == null ? null : Number(row.grams_per_piece), {
    key: row.ingredient_key,
    unit: row.unit,
  });
}

interface BuiltIngredients {
  ingredients: IngredientDto[];
  costCents: number | null;
  baseCostCents: number | null;
  coverage: number;
}

/** Ingrédients mis à l'échelle + coûts (fonction pure sur des lignes et des liens déjà résolus). */
export function buildIngredients(rows: IngredientRow[], baseServings: number, targetServings: number, links: Map<string, ResolvedLink>): BuiltIngredients {
  const sameServings = Math.abs(baseServings - targetServings) < 1e-9;
  let considered = 0;
  let covered = 0;
  let priced = 0;
  let total = 0;
  let baseTotal = 0;
  const ingredients: IngredientDto[] = rows.map((r) => {
    const link = links.get(r.ingredient_key);
    const product = link?.product ?? null;
    const notPurchased = link?.notPurchased ?? false;
    const quantity = r.quantity == null ? null : scaleQuantity(Number(r.quantity), baseServings, targetServings);
    const quantityBase = r.quantity_base == null ? null : scaleQuantity(Number(r.quantity_base), baseServings, targetServings);
    const gpp = effectiveGramsPerPiece(r.grams_per_piece == null ? null : Number(r.grams_per_piece), product, { key: r.ingredient_key, unit: r.unit });
    const costCents = ingredientCost(r, quantityBase, product, notPurchased);
    const baseCost = sameServings ? costCents : ingredientCost(r, r.quantity_base == null ? null : Number(r.quantity_base), product, notPurchased);

    if (!r.optional) {
      if (!r.pantry_staple) considered++;
      if (costCents != null) {
        if (!r.pantry_staple) covered++;
        priced++;
        total += costCents;
        baseTotal += baseCost ?? 0;
      }
    }
    const display = sameServings && r.display ? r.display : formatIngredientDisplay(r.name, quantity, r.unit);
    const dto: IngredientDto = {
      id: r.id,
      name: r.name,
      ingredientKey: r.ingredient_key,
      display,
      quantity,
      unit: r.unit,
      quantityBase,
      baseUnit: r.base_unit,
      gramsPerPiece: gpp,
      optional: r.optional,
      pantryStaple: r.pantry_staple,
      rayonHint: r.rayon_hint,
      note: r.note,
      product,
      productLinkConfirmed: link?.confirmed ?? false,
      costCents,
    };
    if (notPurchased) dto.notPurchased = true;
    return dto;
  });
  return {
    ingredients,
    costCents: priced ? total : null,
    baseCostCents: priced ? baseTotal : null,
    coverage: considered ? round(covered / considered, 2) : priced ? 1 : 0,
  };
}

/** Met à jour le cache recipes.cost_cents / cost_computed_at (seulement si la valeur a changé ou n'a jamais été calculée). */
export async function updateCostCache(db: Queryable, householdId: Uuid, entries: { id: Uuid; baseCostCents: number | null }[]): Promise<void> {
  if (!entries.length) return;
  await db.exec(
    `UPDATE recipes r SET cost_cents = v.cost, cost_computed_at = now()
     FROM unnest($2::uuid[], $3::int[]) AS v(id, cost)
     WHERE r.id = v.id AND r.household_id = $1
       AND (r.cost_cents IS DISTINCT FROM v.cost OR r.cost_computed_at IS NULL)`,
    [householdId, entries.map((e) => e.id), entries.map((e) => (e.baseCostCents == null ? null : Math.round(e.baseCostCents)))],
  );
}

/**
 * Coût d'une recette pour `servings` portions (défaut : portions de la recette), avec le
 * détail des ingrédients mis à l'échelle. Recherche les produits manquants et met à jour
 * le cache de coût. 404 si la recette n'appartient pas au foyer.
 */
export async function computeRecipeCost(db: Queryable, householdId: Uuid, recipeId: Uuid, servings?: number | null): Promise<RecipeCostResult> {
  const recipe = await db.maybeOne<{ servings: number; nutrition_per_serving: Nutrition | null; nutrition_computed: Nutrition | null }>(
    'SELECT servings, nutrition_per_serving, nutrition_computed FROM recipes WHERE id = $1 AND household_id = $2',
    [recipeId, householdId],
  );
  if (!recipe) throw notFound('Recette introuvable.');
  const target = servings != null && servings > 0 ? servings : recipe.servings;
  const rows = (await loadIngredientRows(db, [recipeId])).get(recipeId) ?? [];
  const links = await ensureIngredientLinks(db, householdId, linkRequestsFor(rows));
  const built = buildIngredients(rows, recipe.servings, target, links);
  await updateCostCache(db, householdId, [{ id: recipeId, baseCostCents: built.baseCostCents }]);
  const calc = (await refreshRecipesNutrition(db, householdId, [{ id: recipeId, servings: recipe.servings, rows }], links)).get(recipeId);
  const shown = effectiveNutrition(recipe.nutrition_per_serving, recipe.nutrition_computed, calc ?? { perServing: null, coverage: 0 });
  return {
    servings: target,
    costCents: built.costCents,
    perServingCents: built.costCents == null ? null : Math.round(built.costCents / target),
    coverage: built.coverage,
    baseCostCents: built.baseCostCents,
    ingredients: built.ingredients,
    nutrition: {
      computed: calc?.perServing ?? null,
      computedCoverage: calc?.coverage ?? 0,
      perServing: shown.perServing,
      coverage: shown.coverage,
      source: shown.source,
    },
  };
}

/** Ingrédients d'une recette à l'échelle de `servings` portions, avec leur produit (pour les courses). */
export async function getScaledIngredients(db: Queryable, householdId: Uuid, recipeId: Uuid, servings: number): Promise<IngredientDto[]> {
  return (await computeRecipeCost(db, householdId, recipeId, servings)).ingredients;
}

/**
 * Version en lot de getScaledIngredients (liste de courses d'une semaine) : un résultat
 * par demande, dans l'ordre. Une recette d'un autre foyer (ou inexistante) donne [].
 */
export async function getScaledIngredientsBatch(
  db: Queryable,
  householdId: Uuid,
  requests: { recipeId: Uuid; servings: number }[],
): Promise<IngredientDto[][]> {
  if (!requests.length) return [];
  const ids = [...new Set(requests.map((r) => r.recipeId))];
  const recipes = await db.many<{ id: Uuid; servings: number }>('SELECT id, servings FROM recipes WHERE id = ANY($1::uuid[]) AND household_id = $2', [
    ids,
    householdId,
  ]);
  const baseServings = new Map(recipes.map((r) => [r.id, r.servings]));
  const rowsByRecipe = await loadIngredientRows(db, [...baseServings.keys()]);
  const links = await ensureIngredientLinks(db, householdId, [...rowsByRecipe.values()].flatMap(linkRequestsFor));
  return requests.map((req) => {
    const base = baseServings.get(req.recipeId);
    if (base == null) return [];
    const target = req.servings > 0 ? req.servings : base;
    return buildIngredients(rowsByRecipe.get(req.recipeId) ?? [], base, target, links).ingredients;
  });
}

/**
 * Coûts de plusieurs recettes (résumés, listes) : un seul aller-retour pour les
 * ingrédients, les liens et les produits. `maxSearches` borne les recherches de
 * produits pour les ingrédients encore sans lien (défaut 20). Met à jour le cache.
 */
export async function computeRecipeCosts(
  db: Queryable,
  householdId: Uuid,
  recipes: { id: Uuid; servings: number }[],
  opts: { maxSearches?: number } = {},
): Promise<Map<Uuid, RecipeCostSummary>> {
  const out = new Map<Uuid, RecipeCostSummary>();
  if (!recipes.length) return out;
  const rowsByRecipe = await loadIngredientRows(
    db,
    recipes.map((r) => r.id),
  );
  const links = await ensureIngredientLinks(db, householdId, [...rowsByRecipe.values()].flatMap(linkRequestsFor), {
    maxSearches: opts.maxSearches ?? 20,
  });
  const cache: { id: Uuid; baseCostCents: number | null }[] = [];
  for (const r of recipes) {
    const built = buildIngredients(rowsByRecipe.get(r.id) ?? [], r.servings, r.servings, links);
    out.set(r.id, {
      costCents: built.baseCostCents,
      perServingCents: built.baseCostCents == null ? null : Math.round(built.baseCostCents / r.servings),
      coverage: built.coverage,
    });
    cache.push({ id: r.id, baseCostCents: built.baseCostCents });
  }
  await updateCostCache(db, householdId, cache);
  await refreshRecipesNutrition(
    db,
    householdId,
    recipes.map((r) => ({ id: r.id, servings: r.servings, rows: rowsByRecipe.get(r.id) ?? [] })),
    links,
  );
  return out;
}
