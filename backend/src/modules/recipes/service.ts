import type {
  AllergenCode,
  BaseUnit,
  DietFlag,
  MealSlot,
  Nutrition,
  RayonCode,
  RecipeCourse,
  RecipeDetail,
  RecipeFrequency,
  RecipeOrigin,
  RecipeStep,
  RecipeSummary,
  UnitCode,
  Uuid,
} from '@shared/api-types';
import type { Db, Queryable } from '../../db/pool';
import { MEAL_SLOT_ORDER } from '../../domain/reference';
import { toBase, unitBase } from '../../domain/units';
import { badRequest, notFound } from '../../lib/errors';
import { logEvent } from '../../lib/events';
import { mediaUrl } from '../../lib/media';
import { computeRecipeCost, computeRecipeCosts, type RecipeCostSummary } from './cost';
import {
  exclusionsFor,
  formatIngredientDisplay,
  gramsPerPieceFor,
  inferMarkers,
  isPackagingUnit,
  isPantryStapleKey,
  keyOf,
  normalizeMarkers,
  normName,
  parseIngredientText,
  startsWithQuantity,
  tidyName,
} from './ingredients';
import type { IngredientInputParsed, RecipeInputParsed, RecipeListQueryParsed, RecipePatchParsed } from './schemas';

/**
 * Service « recettes » — fonctions réutilisables par les autres modules :
 *
 *   getRecipeSummaries(db, householdId, ids)  -> Map<id, RecipeSummary> (archivées comprises)
 *   listRecipes(db, householdId, query)       -> RecipeSummary[] (non archivées)
 *   getRecipeDetail(db, householdId, id, servings?)
 *   createRecipe / updateRecipe / patchRecipe / archiveRecipe
 *   exclusionsForPersonIds(db, householdId, personIds) (allergies + régimes)
 *
 * Toutes les requêtes sont filtrées sur le foyer : une recette d'un autre foyer = 404.
 */

// =============================================================================
// Lignes SQL -> DTO
// =============================================================================

export interface RecipeRow {
  id: Uuid;
  household_id: Uuid;
  title: string;
  description: string | null;
  emoji: string | null;
  image_path: string | null;
  image_source: 'generated' | 'upload' | null;
  servings: number;
  prep_minutes: number | null;
  cook_minutes: number | null;
  difficulty: 1 | 2 | 3 | null;
  course: RecipeCourse;
  meal_slots: MealSlot[];
  tags: string[];
  cuisine: string | null;
  steps: RecipeStep[];
  allergens: AllergenCode[];
  diet_flags: DietFlag[];
  origin: RecipeOrigin;
  source_note: string | null;
  frequency: RecipeFrequency | null;
  is_favorite: boolean;
  nutrition_per_serving: Nutrition | null;
  cost_cents: number | null;
  archived: boolean;
  updated_at: string;
  created_at: string;
  times_cooked: number;
  last_cooked_at: string | null;
  avg_rating: number | null;
  ingredient_count: number;
}

/** Colonnes d'une recette + statistiques (repas cuisinés, avis, nombre d'ingrédients). */
const SUMMARY_SELECT = `
  SELECT r.id, r.household_id, r.title, r.description, r.emoji, r.image_path, r.image_source, r.servings,
         r.prep_minutes, r.cook_minutes, r.difficulty, r.course, r.meal_slots, r.tags, r.cuisine, r.steps,
         r.allergens, r.diet_flags, r.origin, r.source_note, r.frequency, r.is_favorite, r.nutrition_per_serving,
         r.cost_cents, r.archived, r.updated_at, r.created_at,
         coalesce(st.times_cooked, 0)::int AS times_cooked, st.last_cooked_at,
         fb.avg_rating, coalesce(ic.n, 0)::int AS ingredient_count
  FROM recipes r
  LEFT JOIN LATERAL (
    SELECT count(*) AS times_cooked, max(m.date) AS last_cooked_at
    FROM meals m WHERE m.recipe_id = r.id AND m.household_id = r.household_id AND m.status = 'cooked'
  ) st ON true
  LEFT JOIN LATERAL (
    SELECT round(avg(f.rating)::numeric, 1) AS avg_rating
    FROM feedback f WHERE f.recipe_id = r.id AND f.household_id = r.household_id
  ) fb ON true
  LEFT JOIN LATERAL (SELECT count(*) AS n FROM recipe_ingredients ri WHERE ri.recipe_id = r.id) ic ON true`;

function sortSlots(slots: MealSlot[]): MealSlot[] {
  return [...new Set(slots)].filter((s) => s in MEAL_SLOT_ORDER).sort((a, b) => MEAL_SLOT_ORDER[a] - MEAL_SLOT_ORDER[b]);
}

export function mapRecipeSummary(row: RecipeRow, cost?: RecipeCostSummary): RecipeSummary {
  const total = row.prep_minutes == null && row.cook_minutes == null ? null : (row.prep_minutes ?? 0) + (row.cook_minutes ?? 0);
  const costCents = cost ? cost.costCents : row.cost_cents;
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    emoji: row.emoji,
    imageUrl: mediaUrl(row.image_path),
    servings: row.servings,
    prepMinutes: row.prep_minutes,
    cookMinutes: row.cook_minutes,
    totalMinutes: total,
    difficulty: row.difficulty == null ? null : (Number(row.difficulty) as 1 | 2 | 3),
    course: row.course,
    mealSlots: sortSlots(row.meal_slots ?? []),
    tags: row.tags ?? [],
    allergens: row.allergens ?? [],
    dietFlags: row.diet_flags ?? [],
    origin: row.origin,
    frequency: row.frequency,
    isFavorite: row.is_favorite,
    costCents,
    costPerServingCents: costCents == null ? null : Math.round(costCents / row.servings),
    timesCooked: Number(row.times_cooked) || 0,
    lastCookedAt: row.last_cooked_at,
    avgRating: row.avg_rating == null ? null : Number(row.avg_rating),
    ingredientCount: Number(row.ingredient_count) || 0,
    updatedAt: row.updated_at,
    costCoverage: cost?.coverage,
    archived: row.archived,
    imageSource: row.image_source,
  };
}

// =============================================================================
// Lecture
// =============================================================================

async function summaryRows(db: Queryable, householdId: Uuid, ids: Uuid[]): Promise<RecipeRow[]> {
  if (!ids.length) return [];
  return db.many<RecipeRow>(`${SUMMARY_SELECT} WHERE r.household_id = $1 AND r.id = ANY($2::uuid[])`, [householdId, [...new Set(ids)]]);
}

/**
 * Résumés de recettes par id, avec statistiques et coût à jour (lot : pour le planning,
 * l'historique…). Les recettes archivées sont incluses (`archived: true`) ; les ids
 * d'un autre foyer sont absents de la Map.
 */
export async function getRecipeSummaries(db: Queryable, householdId: Uuid, ids: Uuid[]): Promise<Map<Uuid, RecipeSummary>> {
  const rows = await summaryRows(db, householdId, ids.filter((id) => typeof id === 'string' && id.length > 0));
  const costs = await computeRecipeCosts(db, householdId, rows.map((r) => ({ id: r.id, servings: r.servings })));
  return new Map(rows.map((r) => [r.id, mapRecipeSummary(r, costs.get(r.id))]));
}

/** Résumé d'une recette (404 si absente du foyer). */
export async function getRecipeSummary(db: Queryable, householdId: Uuid, id: Uuid): Promise<RecipeSummary> {
  const s = (await getRecipeSummaries(db, householdId, [id])).get(id);
  if (!s) throw notFound('Recette introuvable.');
  return s;
}

/** Exclusions (allergènes, marqueurs) des personnes du foyer données ; ids inconnus ignorés. */
export async function exclusionsForPersonIds(db: Queryable, householdId: Uuid, personIds: Uuid[]): Promise<{ allergens: AllergenCode[]; flags: DietFlag[] }> {
  if (!personIds.length) return { allergens: [], flags: [] };
  const persons = await db.many<{ allergens: string[]; diets: string[] }>(
    'SELECT allergens, diets FROM persons WHERE household_id = $1 AND id = ANY($2::uuid[])',
    [householdId, [...new Set(personIds)]],
  );
  return exclusionsFor(persons);
}

const SEARCH_STOP_WORDS = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'l', 'd', 'au', 'aux', 'a', 'et', 'en', 'un', 'une', 'avec', 'sans', 'pour', 'recette']);

/** Mots de recherche normalisés (sans accents, au singulier approximatif). */
export function recipeSearchWords(q: string): string[] {
  return normName(q)
    .replace(/[^a-z0-9' -]/g, ' ')
    .split(/[\s'-]+/)
    .filter((w) => w.length >= 2 && !SEARCH_STOP_WORDS.has(w))
    .map((w) => (w.length > 3 && /[sx]$/.test(w) && !/(ss|us|is|os)$/.test(w) ? w.slice(0, -1) : w))
    .slice(0, 8);
}

function compareFr(a: string, b: string): number {
  return a.localeCompare(b, 'fr', { sensitivity: 'base' });
}

function nullsLast(a: number | null, b: number | null, dir: 1 | -1): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return (a - b) * dir;
}

/** GET /recipes : recettes non archivées du foyer, filtrées et triées. */
export async function listRecipes(db: Queryable, householdId: Uuid, query: RecipeListQueryParsed): Promise<RecipeSummary[]> {
  const params: unknown[] = [householdId];
  const where: string[] = ['r.household_id = $1', 'NOT r.archived'];
  const p = (v: unknown) => {
    params.push(v);
    return `$${params.length}`;
  };

  let relevance = '0';
  if (query.q) {
    const words = recipeSearchWords(query.q);
    if (!words.length) return [];
    for (const w of words) {
      const pw = p(w);
      where.push(`(
        f_norm(r.title) LIKE '%' || ${pw} || '%'
        OR word_similarity(${pw}, f_norm(r.title)) >= 0.6
        OR EXISTS (SELECT 1 FROM recipe_ingredients ri WHERE ri.recipe_id = r.id
                   AND (ri.ingredient_key LIKE '%' || ${pw} || '%' OR f_norm(ri.name) LIKE '%' || ${pw} || '%'))
        OR EXISTS (SELECT 1 FROM unnest(r.tags) t WHERE f_norm(t) LIKE '%' || ${pw} || '%')
      )`);
    }
    const pq = p(words.join(' '));
    relevance = `(similarity(f_norm(s.title), ${pq})
      + CASE WHEN f_norm(s.title) LIKE ${pq} || '%' THEN 0.5 WHEN f_norm(s.title) LIKE '%' || ${pq} || '%' THEN 0.3 ELSE 0 END)`;
  }
  if (query.tag) where.push(`EXISTS (SELECT 1 FROM unnest(r.tags) t WHERE f_norm(t) = f_norm(${p(query.tag)}))`);
  if (query.course) where.push(`r.course = ${p(query.course)}`);
  if (query.maxMinutes != null) {
    where.push(`(r.prep_minutes IS NOT NULL OR r.cook_minutes IS NOT NULL)`);
    where.push(`coalesce(r.prep_minutes, 0) + coalesce(r.cook_minutes, 0) <= ${p(query.maxMinutes)}`);
  }
  if (query.favorite != null) where.push(`r.is_favorite = ${p(query.favorite)}`);
  if (query.origin) where.push(`r.origin = ${p(query.origin)}`);
  if (query.forPersonIds?.length) {
    const ex = await exclusionsForPersonIds(db, householdId, query.forPersonIds);
    if (ex.allergens.length) where.push(`NOT (r.allergens && ${p(ex.allergens)}::text[])`);
    if (ex.flags.length) where.push(`NOT (r.diet_flags && ${p(ex.flags)}::text[])`);
  }

  const rows = await db.many<RecipeRow & { relevance: number }>(
    `SELECT s.*, ${relevance} AS relevance FROM (${SUMMARY_SELECT} WHERE ${where.join(' AND ')}) s`,
    params,
  );
  const costs = await computeRecipeCosts(db, householdId, rows.map((r) => ({ id: r.id, servings: r.servings })));
  const items = rows.map((r) => ({ summary: mapRecipeSummary(r, costs.get(r.id)), relevance: Number(r.relevance) || 0 }));

  const sort = query.sort ?? (query.q ? 'relevance' : 'title');
  items.sort((a, b) => {
    const x = a.summary;
    const y = b.summary;
    let c = 0;
    switch (sort) {
      case 'relevance':
        c = b.relevance - a.relevance;
        break;
      case 'recent':
        c = y.updatedAt.localeCompare(x.updatedAt);
        break;
      case 'cooked':
        c = y.timesCooked - x.timesCooked || (y.lastCookedAt ?? '').localeCompare(x.lastCookedAt ?? '');
        break;
      case 'cost':
        c = nullsLast(x.costPerServingCents, y.costPerServingCents, 1);
        break;
      case 'time':
        c = nullsLast(x.totalMinutes, y.totalMinutes, 1);
        break;
      case 'rating':
        c = nullsLast(x.avgRating, y.avgRating, -1) || y.timesCooked - x.timesCooked;
        break;
      default:
        c = 0;
    }
    return c || compareFr(x.title, y.title);
  });
  return items.map((i) => i.summary);
}

/**
 * Détail d'une recette, quantités et coûts pour `servings` portions (défaut : portions
 * de la recette). Les recettes archivées restent lisibles (repas passés).
 */
export async function getRecipeDetail(db: Queryable, householdId: Uuid, id: Uuid, servings?: number | null): Promise<RecipeDetail> {
  const row = (await summaryRows(db, householdId, [id]))[0];
  if (!row) throw notFound('Recette introuvable.');
  const cost = await computeRecipeCost(db, householdId, id, servings);
  const coverage = cost.coverage;
  const summary = mapRecipeSummary(row, {
    costCents: cost.baseCostCents,
    perServingCents: cost.baseCostCents == null ? null : Math.round(cost.baseCostCents / row.servings),
    coverage,
  });
  return {
    ...summary,
    cuisine: row.cuisine,
    sourceNote: row.source_note,
    steps: (row.steps ?? []).map((s) => (s.minutes == null ? { text: s.text } : { text: s.text, minutes: s.minutes })),
    // Valeur saisie renvoyée telle quelle (le formulaire la renvoie) ; sinon le calcul à jour.
    nutritionPerServing: cost.nutrition?.source === 'recipe' ? row.nutrition_per_serving : (cost.nutrition?.perServing ?? row.nutrition_per_serving),
    nutritionCoverage: cost.nutrition?.coverage ?? undefined,
    nutritionSource: cost.nutrition?.source ?? null,
    scaledServings: cost.servings,
    ingredients: cost.ingredients,
    scaledCostCents: cost.costCents,
    costCoverage: coverage,
  };
}

// =============================================================================
// Écriture
// =============================================================================

export interface PreparedIngredient {
  position: number;
  name: string;
  ingredientKey: string;
  display: string;
  quantity: number | null;
  unit: UnitCode | null;
  quantityBase: number | null;
  baseUnit: BaseUnit | null;
  gramsPerPiece: number | null;
  optional: boolean;
  pantryStaple: boolean;
  rayonHint: RayonCode | null;
  note: string | null;
}

/** Normalise un ingrédient saisi : clé, unité, quantité de base, poids à la pièce, libellé. */
export function prepareIngredient(input: IngredientInputParsed, position: number): PreparedIngredient {
  let name = input.name.trim();
  let quantity = input.quantity ?? null;
  let unit = input.unit ?? null;
  let note = input.note ?? null;
  let display = input.display ?? null;
  // « 200 g de penne » saisi d'un bloc dans le nom
  if (quantity == null && unit == null && startsWithQuantity(name)) {
    const parsed = parseIngredientText(name);
    if (parsed.name && parsed.quantity != null) {
      display = display ?? name;
      name = parsed.name;
      quantity = parsed.quantity;
      unit = parsed.unit;
      note = note ?? parsed.note;
    }
  }
  name = tidyName(name);
  const key = keyOf(name);
  if (!key) throw badRequest(`Données invalides (ingrédient ${position + 1}\u00a0: nom «\u00a0${input.name}\u00a0» non reconnu).`);
  const base = toBase(quantity, unit);
  const baseUnit: BaseUnit | null = base?.unit ?? (unit ? (unitBase(unit)?.base ?? null) : null);
  const gramsPerPiece = input.gramsPerPiece ?? (isPackagingUnit(unit) ? null : gramsPerPieceFor(key));
  return {
    position,
    name,
    ingredientKey: key,
    display: display ?? formatIngredientDisplay(name, quantity, unit),
    quantity,
    unit,
    quantityBase: base?.qty ?? null,
    baseUnit,
    gramsPerPiece,
    optional: input.optional ?? false,
    pantryStaple: input.pantryStaple ?? isPantryStapleKey(key),
    rayonHint: input.rayonHint ?? null,
    note,
  };
}

export interface PreparedRecipe {
  title: string;
  description: string | null;
  emoji: string | null;
  servings: number;
  prepMinutes: number | null;
  cookMinutes: number | null;
  difficulty: 1 | 2 | 3 | null;
  course: RecipeCourse;
  mealSlots: MealSlot[];
  tags: string[];
  cuisine: string | null;
  steps: RecipeStep[];
  allergens: AllergenCode[];
  dietFlags: DietFlag[];
  origin: RecipeOrigin | undefined;
  sourceNote: string | null;
  frequency: RecipeFrequency | null | undefined;
  isFavorite: boolean | undefined;
  nutritionPerServing: Nutrition | null;
  ingredients: PreparedIngredient[];
}

/**
 * Prépare une recette validée. Les allergènes et marqueurs déduits des ingrédients
 * (crème -> lait, lardons -> porc…) sont ajoutés à ceux déclarés : exclusion stricte
 * des allergies même si la saisie est incomplète.
 */
export function prepareRecipe(input: RecipeInputParsed): PreparedRecipe {
  const ingredients = input.ingredients.map((ing, i) => prepareIngredient(ing, i));
  const inferred = inferMarkers(ingredients.map((i) => i.ingredientKey));
  const markers = normalizeMarkers([...(input.allergens ?? []), ...inferred.allergens], [...(input.dietFlags ?? []), ...inferred.dietFlags]);
  return {
    title: input.title.replace(/\s+/g, ' '),
    description: input.description ?? null,
    emoji: input.emoji ?? null,
    servings: input.servings,
    prepMinutes: input.prepMinutes ?? null,
    cookMinutes: input.cookMinutes ?? null,
    difficulty: input.difficulty ?? null,
    course: input.course ?? 'main',
    mealSlots: sortSlots(input.mealSlots ?? ['lunch', 'dinner']),
    tags: input.tags ?? [],
    cuisine: input.cuisine ?? null,
    steps: (input.steps ?? []).map((s) => (s.minutes == null ? { text: s.text } : { text: s.text, minutes: s.minutes })),
    allergens: markers.allergens,
    dietFlags: markers.dietFlags,
    origin: input.origin,
    sourceNote: input.sourceNote ?? null,
    frequency: input.frequency,
    isFavorite: input.isFavorite,
    nutritionPerServing: input.nutritionPerServing ?? null,
    ingredients,
  };
}

async function insertIngredients(db: Queryable, recipeId: Uuid, ingredients: PreparedIngredient[]): Promise<void> {
  if (!ingredients.length) return;
  const cols = 14;
  const values: string[] = [];
  const params: unknown[] = [];
  ingredients.forEach((i, n) => {
    values.push(`(${Array.from({ length: cols }, (_, k) => `$${n * cols + k + 1}`).join(', ')})`);
    params.push(
      recipeId,
      i.position,
      i.name,
      i.ingredientKey,
      i.display,
      i.quantity,
      i.unit,
      i.quantityBase,
      i.baseUnit,
      i.gramsPerPiece,
      i.optional,
      i.pantryStaple,
      i.rayonHint,
      i.note,
    );
  });
  await db.exec(
    `INSERT INTO recipe_ingredients (recipe_id, position, name, ingredient_key, display, quantity, unit, quantity_base, base_unit,
       grams_per_piece, optional, pantry_staple, rayon_hint, note)
     VALUES ${values.join(', ')}`,
    params,
  );
}

/** Insère une recette préparée (dans une transaction fournie ou non) ; renvoie son id. */
export async function insertRecipe(db: Queryable, householdId: Uuid, userId: Uuid | null, r: PreparedRecipe): Promise<Uuid> {
  const row = await db.one<{ id: Uuid }>(
    `INSERT INTO recipes (household_id, title, description, emoji, servings, prep_minutes, cook_minutes, difficulty, course,
       meal_slots, tags, cuisine, steps, allergens, diet_flags, origin, source_note, frequency, is_favorite,
       nutrition_per_serving, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)
     RETURNING id`,
    [
      householdId,
      r.title,
      r.description,
      r.emoji,
      r.servings,
      r.prepMinutes,
      r.cookMinutes,
      r.difficulty,
      r.course,
      r.mealSlots,
      r.tags,
      r.cuisine,
      JSON.stringify(r.steps),
      r.allergens,
      r.dietFlags,
      r.origin ?? 'family',
      r.sourceNote,
      r.frequency ?? null,
      r.isFavorite ?? false,
      r.nutritionPerServing ? JSON.stringify(r.nutritionPerServing) : null,
      userId,
    ],
  );
  await insertIngredients(db, row.id, r.ingredients);
  return row.id;
}

/** POST /recipes : crée la recette et journalise `recipe_created`. Renvoie l'id. */
export async function createRecipe(db: Db, householdId: Uuid, userId: Uuid | null, input: RecipeInputParsed): Promise<Uuid> {
  const prepared = prepareRecipe(input);
  const id = await db.tx((tx) => insertRecipe(tx, householdId, userId, prepared));
  await logEvent(db, {
    householdId,
    userId,
    type: 'recipe_created',
    payload: { recipeId: id, title: prepared.title, origin: prepared.origin ?? 'family', ingredientCount: prepared.ingredients.length },
  });
  return id;
}

/**
 * PUT /recipes/:id : remplacement complet (ingrédients compris, en transaction). Les
 * métadonnées `origin`, `isFavorite` et `frequency` absentes du corps sont conservées.
 */
export async function updateRecipe(db: Db, householdId: Uuid, userId: Uuid | null, id: Uuid, input: RecipeInputParsed): Promise<void> {
  const r = prepareRecipe(input);
  await db.tx(async (tx) => {
    const cur = await tx.maybeOne<{ id: Uuid }>('SELECT id FROM recipes WHERE id = $1 AND household_id = $2 AND NOT archived FOR UPDATE', [id, householdId]);
    if (!cur) throw notFound('Recette introuvable.');
    await tx.exec(
      `UPDATE recipes SET title = $3, description = $4, emoji = $5, servings = $6, prep_minutes = $7, cook_minutes = $8,
         difficulty = $9, course = $10, meal_slots = $11, tags = $12, cuisine = $13, steps = $14, allergens = $15,
         diet_flags = $16, origin = coalesce($17, origin), source_note = $18,
         frequency = CASE WHEN $19::boolean THEN $20 ELSE frequency END,
         is_favorite = coalesce($21, is_favorite), nutrition_per_serving = $22,
         cost_cents = NULL, cost_computed_at = NULL, updated_at = now()
       WHERE id = $1 AND household_id = $2`,
      [
        id,
        householdId,
        r.title,
        r.description,
        r.emoji,
        r.servings,
        r.prepMinutes,
        r.cookMinutes,
        r.difficulty,
        r.course,
        r.mealSlots,
        r.tags,
        r.cuisine,
        JSON.stringify(r.steps),
        r.allergens,
        r.dietFlags,
        r.origin ?? null,
        r.sourceNote,
        r.frequency !== undefined,
        r.frequency ?? null,
        r.isFavorite ?? null,
        r.nutritionPerServing ? JSON.stringify(r.nutritionPerServing) : null,
      ],
    );
    await tx.exec('DELETE FROM recipe_ingredients WHERE recipe_id = $1', [id]);
    await insertIngredients(tx, id, r.ingredients);
  });
  await logEvent(db, { householdId, userId, type: 'recipe_updated', payload: { recipeId: id, title: r.title } });
}

/** PATCH /recipes/:id : favori, fréquence, archivage (et restauration). */
export async function patchRecipe(db: Queryable, householdId: Uuid, userId: Uuid | null, id: Uuid, body: RecipePatchParsed): Promise<void> {
  const row = await db.maybeOne<{ title: string; archived: boolean }>('SELECT title, archived FROM recipes WHERE id = $1 AND household_id = $2', [id, householdId]);
  if (!row) throw notFound('Recette introuvable.');
  const sets: string[] = [];
  const params: unknown[] = [id, householdId];
  if (body.isFavorite !== undefined) {
    params.push(body.isFavorite);
    sets.push(`is_favorite = $${params.length}`);
  }
  if (body.frequency !== undefined) {
    params.push(body.frequency);
    sets.push(`frequency = $${params.length}`);
  }
  if (body.archived !== undefined) {
    params.push(body.archived);
    sets.push(`archived = $${params.length}`);
  }
  if (!sets.length) return;
  await db.exec(`UPDATE recipes SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 AND household_id = $2`, params);
  if (body.archived !== undefined && body.archived !== row.archived) {
    await logEvent(db, { householdId, userId, type: 'recipe_updated', payload: { recipeId: id, title: row.title, archived: body.archived } });
  }
}

/** DELETE /recipes/:id : archivage (idempotent). La recette reste visible dans l'historique des repas. */
export async function archiveRecipe(db: Queryable, householdId: Uuid, userId: Uuid | null, id: Uuid): Promise<void> {
  const row = await db.maybeOne<{ title: string; archived: boolean }>('SELECT title, archived FROM recipes WHERE id = $1 AND household_id = $2', [id, householdId]);
  if (!row) throw notFound('Recette introuvable.');
  if (row.archived) return;
  await db.exec('UPDATE recipes SET archived = true, updated_at = now() WHERE id = $1 AND household_id = $2', [id, householdId]);
  await logEvent(db, { householdId, userId, type: 'recipe_updated', payload: { recipeId: id, title: row.title, archived: true } });
}

/** Titres normalisés des recettes non archivées du foyer (doublons, prompts). */
export async function activeRecipeTitles(db: Queryable, householdId: Uuid, limit = 500): Promise<string[]> {
  const rows = await db.many<{ title: string }>(
    'SELECT title FROM recipes WHERE household_id = $1 AND NOT archived ORDER BY updated_at DESC LIMIT $2',
    [householdId, limit],
  );
  return rows.map((r) => r.title);
}

/** Ingrédients clés d'une recette (affichage, prompts), hors produits de base. */
export async function mainIngredientNames(db: Queryable, recipeId: Uuid, limit = 6): Promise<string[]> {
  const rows = await db.many<{ name: string }>(
    `SELECT name FROM recipe_ingredients WHERE recipe_id = $1 AND NOT pantry_staple AND NOT optional ORDER BY position LIMIT $2`,
    [recipeId, limit],
  );
  return rows.map((r) => r.name);
}
