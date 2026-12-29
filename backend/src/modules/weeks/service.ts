import type {
  AbsenceDto,
  BaseUnit,
  FeedbackDto,
  IsoDate,
  IsoDateTime,
  MealDto,
  MealKind,
  MealSlot,
  MealStatus,
  PantryItemDto,
  PantryLocation,
  ProductSummary,
  RecipeSummary,
  UnitCode,
  Uuid,
  WeekDayDto,
  WeekDetail,
  WeekSummary,
} from '@shared/api-types';
import type { Queryable } from '../../db/pool';
import { MEAL_SLOT_ORDER } from '../../domain/reference';
import { addDays, daysBetween, mondayOf, todayParis, weekDays } from '../../lib/dates';
import { notFound } from '../../lib/errors';
import { getProductSummaries } from '../catalog/service';
import { getHouseholdRow, type HouseholdRow } from '../household/service';
import { keyOf } from '../recipes/ingredients';
import { dayNutrition, loadRecipesNutrition, mealNutritionFor } from '../nutrition/service';
import { getRecipeSummaries } from '../recipes/service';
import { computeServings, loadAttendance, mealWarnings, presentPersons, resolveServings, roundToQuarter, type AttendanceData } from './attendance';
import { keysMatch, type ExpiringItem } from './heuristic';

/**
 * Service « semaine » — lecture du planning, réutilisable par les autres modules :
 *
 *   getWeekDetail(db, householdId, anyDate)    WeekDetail (crée la semaine et ses repas si besoin)
 *   ensureWeek(db, householdId, anyDate)       ligne de la semaine (+ repas des créneaux du foyer)
 *   buildWeek(db, householdId, week, household) repas de la semaine en MealDto (présents, portions, coûts)
 *   getMealDto(db, householdId, mealId)        un repas (404 si autre foyer)
 *   listWeekSummaries(db, householdId, from, to)
 *   loadExpiringItems(db, householdId, today)  placard à DLC proche (≤ 4 jours)
 *
 * Présents, portions et avertissements sont calculés à la lecture ; `meals.servings`
 * et `meals.estimated_cost_cents` sont mémorisés à chaque lecture (budget, historique).
 * Nutrition (module nutrition) : `MealDto.nutrition` (apports d'une portion adulte, d'après le
 * cache des recettes tenu à jour par getRecipeSummaries) et `WeekDayDto.nutrition` (apports du
 * jour par personne présente comparés à ses besoins).
 */

export const EXPIRING_DAYS = 4;
const NBSP = '\u00a0';

// =============================================================================
// Lignes SQL
// =============================================================================

export interface WeekRow {
  id: Uuid;
  household_id: Uuid;
  start_date: IsoDate;
  status: 'draft' | 'validated' | 'archived';
  budget_cents: number | null;
  notes: string | null;
  generated_by: 'gemini' | 'heuristic' | 'manual' | null;
  generation_notes: string | null;
  created_at: IsoDateTime;
  updated_at: IsoDateTime;
}

export interface MealRow {
  id: Uuid;
  week_id: Uuid;
  household_id: Uuid;
  date: IsoDate;
  slot: MealSlot;
  kind: MealKind;
  recipe_id: Uuid | null;
  title_override: string | null;
  guests: number;
  servings: number | null;
  servings_override: number | null;
  status: MealStatus;
  skipped_reason: string | null;
  skipped_action: 'postponed' | 'cancelled' | null;
  cooked_at: IsoDateTime | null;
  locked: boolean;
  note: string | null;
  estimated_cost_cents: number | null;
  leftovers_of_meal_id: Uuid | null;
}

export const WEEK_COLUMNS = 'id, household_id, start_date, status, budget_cents, notes, generated_by, generation_notes, created_at, updated_at';
export const MEAL_COLUMNS = `id, week_id, household_id, date, slot, kind, recipe_id, title_override, guests, servings, servings_override, status,
  skipped_reason, skipped_action, cooked_at, locked, note, estimated_cost_cents, leftovers_of_meal_id`;
/** Ordre des créneaux en SQL (petit-déjeuner, midi, soir). */
export const SLOT_ORDER_SQL = (col: string) => `CASE ${col} WHEN 'breakfast' THEN 0 WHEN 'lunch' THEN 1 ELSE 2 END`;

export function slotOrderKey(date: IsoDate, slot: MealSlot): string {
  return `${date}#${MEAL_SLOT_ORDER[slot]}`;
}

export function sortMealRows<T extends { date: IsoDate; slot: MealSlot }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => slotOrderKey(a.date, a.slot).localeCompare(slotOrderKey(b.date, b.slot)));
}

/** Le repas a-t-il un contenu (recette, restes, sortie, statut, titre) ? */
export function hasContent(m: Pick<MealRow, 'recipe_id' | 'kind' | 'status' | 'title_override'>): boolean {
  return m.recipe_id != null || m.kind === 'leftovers' || m.kind === 'out' || m.status !== 'planned' || m.title_override != null;
}

/** Repas « à planifier » : créneau de recette sans recette, à venir. */
export function isToPlan(m: Pick<MealRow, 'recipe_id' | 'kind' | 'status' | 'title_override'>): boolean {
  return m.kind === 'recipe' && m.recipe_id == null && m.status === 'planned' && m.title_override == null;
}

/** Repas reporté : son coût est compté à sa nouvelle date. */
export function isPostponed(m: Pick<MealRow, 'status' | 'skipped_action'>): boolean {
  return m.status === 'skipped' && m.skipped_action === 'postponed';
}

// =============================================================================
// Semaine : création à la demande
// =============================================================================

/**
 * Semaine contenant `date` (ramenée au lundi), créée si absente (brouillon, budget du
 * foyer). Les repas des créneaux du foyer sont créés pour une nouvelle semaine et
 * complétés pour la semaine en cours ou à venir (créneau ajouté dans les réglages).
 */
export async function ensureWeek(
  db: Queryable,
  householdId: Uuid,
  date: IsoDate,
  opts: { household?: HouseholdRow; today?: IsoDate } = {},
): Promise<{ week: WeekRow; household: HouseholdRow }> {
  const start = mondayOf(date);
  const household = opts.household ?? (await getHouseholdRow(db, householdId));
  const today = opts.today ?? todayParis();
  const inserted = await db.maybeOne<WeekRow>(
    `INSERT INTO weeks (household_id, start_date, budget_cents) VALUES ($1, $2, $3)
     ON CONFLICT (household_id, start_date) DO NOTHING
     RETURNING ${WEEK_COLUMNS}`,
    [householdId, start, household.weekly_budget_cents],
  );
  const week = inserted ?? (await db.one<WeekRow>(`SELECT ${WEEK_COLUMNS} FROM weeks WHERE household_id = $1 AND start_date = $2`, [householdId, start]));
  if (inserted || addDays(start, 6) >= today) {
    await db.exec(
      `INSERT INTO meals (week_id, household_id, date, slot)
       SELECT $1, $2, d.d, s.s FROM unnest($3::date[]) AS d(d) CROSS JOIN unnest($4::text[]) AS s(s)
       ON CONFLICT (week_id, date, slot) DO NOTHING`,
      [week.id, householdId, weekDays(start), household.meal_slots],
    );
  }
  return { week, household };
}

/** Garantit l'existence du repas (semaine créée si besoin) à cette date et ce créneau ; renvoie sa ligne. */
export async function ensureMealAt(db: Queryable, householdId: Uuid, date: IsoDate, slot: MealSlot, household?: HouseholdRow): Promise<MealRow> {
  const { week } = await ensureWeek(db, householdId, date, { household });
  await db.exec(
    `INSERT INTO meals (week_id, household_id, date, slot) VALUES ($1, $2, $3, $4) ON CONFLICT (week_id, date, slot) DO NOTHING`,
    [week.id, householdId, date, slot],
  );
  return db.one<MealRow>(`SELECT ${MEAL_COLUMNS} FROM meals WHERE week_id = $1 AND date = $2 AND slot = $3`, [week.id, date, slot]);
}

export async function loadMealRow(db: Queryable, householdId: Uuid, mealId: Uuid, forUpdate = false): Promise<MealRow> {
  return db.one<MealRow>(
    `SELECT ${MEAL_COLUMNS} FROM meals WHERE id = $1 AND household_id = $2${forUpdate ? ' FOR UPDATE' : ''}`,
    [mealId, householdId],
    'Repas introuvable.',
  );
}

export async function loadWeekRow(db: Queryable, householdId: Uuid, weekId: Uuid): Promise<WeekRow> {
  return db.one<WeekRow>(`SELECT ${WEEK_COLUMNS} FROM weeks WHERE id = $1 AND household_id = $2`, [weekId, householdId], 'Semaine introuvable.');
}

// =============================================================================
// Construction des repas
// =============================================================================

export interface WeekBuild {
  household: HouseholdRow;
  week: WeekRow;
  /** Lignes affichées (créneaux du foyer + repas ayant un contenu), triées. */
  rows: MealRow[];
  meals: MealDto[];
  mealsById: Map<Uuid, MealDto>;
  recipes: Map<Uuid, RecipeSummary>;
  attendance: AttendanceData;
  /** Clés d'ingrédients (hors produits de base) par recette. */
  ingredientKeys: Map<Uuid, string[]>;
}

/** Clés d'ingrédients (hors produits de base) de plusieurs recettes. */
export async function loadIngredientKeys(db: Queryable, recipeIds: Uuid[]): Promise<Map<Uuid, string[]>> {
  const map = new Map<Uuid, string[]>();
  const ids = [...new Set(recipeIds)];
  if (!ids.length) return map;
  const rows = await db.many<{ recipe_id: Uuid; keys: string[] }>(
    `SELECT recipe_id, array_agg(DISTINCT ingredient_key) AS keys FROM recipe_ingredients
      WHERE recipe_id = ANY($1::uuid[]) AND NOT pantry_staple GROUP BY recipe_id`,
    [ids],
  );
  for (const r of rows) map.set(r.recipe_id, r.keys ?? []);
  return map;
}

function mapFeedback(r: { id: Uuid; rating: number; comment: string | null; person_id: Uuid | null; created_at: IsoDateTime }): FeedbackDto {
  return { id: r.id, rating: Math.min(4, Math.max(1, Number(r.rating))) as 1 | 2 | 3 | 4, comment: r.comment, personId: r.person_id, createdAt: r.created_at };
}

/** Titre affichable d'un repas. */
export function mealTitle(m: Pick<MealRow, 'kind' | 'title_override'>, recipe: RecipeSummary | null, sourceRecipe: RecipeSummary | null = null): string {
  if (m.title_override) return m.title_override;
  switch (m.kind) {
    case 'recipe':
      return recipe?.title ?? 'À planifier';
    case 'leftovers':
      return sourceRecipe ? `Restes${NBSP}: ${sourceRecipe.title}` : 'Restes';
    case 'out':
      return 'Repas à l’extérieur';
    default:
      return 'Repas libre';
  }
}

/** Coût estimé d'un repas : coût de la recette mis à l'échelle des portions (les coûts d'ingrédients sont proportionnels). */
export function mealCost(m: Pick<MealRow, 'kind' | 'status' | 'skipped_action'>, recipe: RecipeSummary | null, servings: number): number | null {
  if (m.kind !== 'recipe' || !recipe || isPostponed(m) || servings <= 0) return null;
  if (recipe.costCents == null || !recipe.servings) return null;
  return Math.round((recipe.costCents * servings) / recipe.servings);
}

/**
 * Repas d'une semaine en MealDto : présents (après absences), portions (forçage,
 * restes prévus), coût estimé, avis, avertissements. Quelques requêtes en lot.
 * Mémorise `meals.servings` et `meals.estimated_cost_cents` quand ils ont changé.
 */
export async function buildWeek(db: Queryable, householdId: Uuid, week: WeekRow, household: HouseholdRow): Promise<WeekBuild> {
  const start = week.start_date;
  const end = addDays(start, 6);
  const allRows = await db.many<MealRow>(
    `SELECT ${MEAL_COLUMNS} FROM meals WHERE week_id = $1 AND household_id = $2 ORDER BY date, ${SLOT_ORDER_SQL('slot')}`,
    [week.id, householdId],
  );
  const slots = household.meal_slots;
  const rows = allRows.filter((r) => slots.includes(r.slot) || hasContent(r));
  const recipeIds = [...new Set(rows.map((r) => r.recipe_id).filter((id): id is Uuid => !!id))];
  const [attendance, recipes, ingredientKeys, feedbackRows] = await Promise.all([
    loadAttendance(db, householdId, start, end),
    getRecipeSummaries(db, householdId, recipeIds),
    loadIngredientKeys(db, recipeIds),
    rows.length
      ? db.many<{ id: Uuid; meal_id: Uuid; rating: number; comment: string | null; person_id: Uuid | null; created_at: IsoDateTime }>(
          `SELECT id, meal_id, rating, comment, person_id, created_at FROM feedback
            WHERE household_id = $1 AND meal_id = ANY($2::uuid[]) ORDER BY created_at, id`,
          [householdId, rows.map((r) => r.id)],
        )
      : Promise.resolve([]),
  ]);
  // Après getRecipeSummaries, qui vient de recalculer et mémoriser les apports des recettes.
  const nutritionByRecipe = await loadRecipesNutrition(db, householdId, recipeIds);
  const feedbackByMeal = new Map<Uuid, FeedbackDto[]>();
  for (const f of feedbackRows) {
    const list = feedbackByMeal.get(f.meal_id) ?? [];
    list.push(mapFeedback(f));
    feedbackByMeal.set(f.meal_id, list);
  }

  // Portions propres (présents + invités, forçage), puis portions ajoutées pour les restes.
  const rowById = new Map(rows.map((r) => [r.id, r]));
  const own = new Map<Uuid, { present: AttendanceData['persons']; computed: number; servings: number }>();
  for (const r of rows) {
    const present = presentPersons(attendance.persons, attendance.absences, r.date, r.slot);
    const computed = computeServings(present, r.guests);
    const override = r.servings_override == null ? null : Number(r.servings_override);
    own.set(r.id, { present, computed, servings: resolveServings({ computed, override }) });
  }
  const leftoverExtra = new Map<Uuid, number>();
  for (const r of rows) {
    if (r.kind !== 'leftovers' || !r.leftovers_of_meal_id || r.status === 'skipped') continue;
    const src = rowById.get(r.leftovers_of_meal_id);
    if (!src || src.kind !== 'recipe' || !src.recipe_id) continue;
    leftoverExtra.set(src.id, (leftoverExtra.get(src.id) ?? 0) + (own.get(r.id)?.servings ?? 0));
  }

  const meals: MealDto[] = [];
  const memo: { id: Uuid; servings: number; cost: number | null }[] = [];
  for (const r of rows) {
    const o = own.get(r.id) as { present: AttendanceData['persons']; computed: number; servings: number };
    const recipe = r.recipe_id ? (recipes.get(r.recipe_id) ?? null) : null;
    const extra = leftoverExtra.get(r.id) ?? 0;
    const servings = roundToQuarter(o.servings + extra);
    const cost = mealCost(r, recipe, servings);
    const src = r.kind === 'leftovers' && r.leftovers_of_meal_id ? rowById.get(r.leftovers_of_meal_id) : undefined;
    const srcRecipe = src?.recipe_id ? (recipes.get(src.recipe_id) ?? null) : null;
    const warnings =
      r.status === 'planned' && r.kind === 'recipe' && recipe
        ? mealWarnings({
            recipe: { ...recipe, ingredientKeys: ingredientKeys.get(recipe.id) ?? [] },
            present: o.present,
            guests: r.guests,
            date: r.date,
            slot: r.slot,
            settings: household.settings ?? {},
          })
        : r.status === 'planned' && r.kind === 'leftovers' && srcRecipe
          ? mealWarnings({
              recipe: { ...srcRecipe, totalMinutes: null, archived: false, ingredientKeys: ingredientKeys.get(srcRecipe.id) ?? [] },
              present: o.present,
              guests: r.guests,
              date: r.date,
              slot: r.slot,
              settings: household.settings ?? {},
            }).filter((w) => !w.startsWith('Personne'))
          : [];
    const dto: MealDto = {
      id: r.id,
      date: r.date,
      slot: r.slot,
      kind: r.kind,
      recipe,
      titleOverride: r.title_override,
      presentPersonIds: o.present.map((p) => p.id),
      guests: r.guests,
      servings,
      servingsOverride: r.servings_override == null ? null : Number(r.servings_override),
      status: r.status,
      skippedReason: r.skipped_reason,
      skippedAction: r.skipped_action,
      cookedAt: r.cooked_at,
      locked: r.locked,
      note: r.note,
      estimatedCostCents: cost,
      feedback: feedbackByMeal.get(r.id) ?? [],
      warnings,
      title: mealTitle(r, recipe, srcRecipe),
      weekStart: start,
      computedServings: o.computed,
      leftoverServings: extra,
      leftoversOf:
        r.kind === 'leftovers'
          ? src
            ? { mealId: src.id, date: src.date, slot: src.slot, recipe: srcRecipe }
            : null
          : undefined,
      nutrition: mealNutritionFor(r.kind, r.recipe_id, src?.kind === 'recipe' ? src.recipe_id : null, nutritionByRecipe),
    };
    if (dto.leftoversOf === undefined) delete dto.leftoversOf;
    meals.push(dto);
    const storedServings = r.servings == null ? null : Number(r.servings);
    if (storedServings !== servings || (r.estimated_cost_cents ?? null) !== cost) memo.push({ id: r.id, servings, cost });
  }
  if (memo.length) {
    await db.exec(
      `UPDATE meals m SET servings = v.servings, estimated_cost_cents = v.cost
         FROM unnest($2::uuid[], $3::numeric[], $4::int[]) AS v(id, servings, cost)
        WHERE m.id = v.id AND m.household_id = $1`,
      [householdId, memo.map((m) => m.id), memo.map((m) => m.servings), memo.map((m) => m.cost)],
    );
  }
  return { household, week, rows, meals, mealsById: new Map(meals.map((m) => [m.id, m])), recipes, attendance, ingredientKeys };
}

// =============================================================================
// Placard : produits à consommer rapidement
// =============================================================================

export interface ExpiringPantryRow extends ExpiringItem {
  productId: number | null;
  expiryKind: 'dlc' | 'ddm' | null;
}

/** Articles disponibles du placard dont la date est dans ≤ 4 jours (DLC dépassées exclues, DDM conservées). */
export async function loadExpiringItems(db: Queryable, householdId: Uuid, today: IsoDate = todayParis(), days = EXPIRING_DAYS): Promise<ExpiringPantryRow[]> {
  const rows = await db.many<{ id: Uuid; label: string; ingredient_key: string | null; product_id: number | null; expiry_date: IsoDate; expiry_kind: 'dlc' | 'ddm' | null }>(
    `SELECT id, label, ingredient_key, product_id, expiry_date, expiry_kind FROM pantry_items
      WHERE household_id = $1 AND status = 'available' AND expiry_date IS NOT NULL
        AND expiry_date <= $2::date + $3::int
        AND (expiry_date >= $2::date OR expiry_kind = 'ddm')
      ORDER BY expiry_date, created_at`,
    [householdId, today, days],
  );
  return rows.map((r) => ({
    pantryItemId: r.id,
    label: r.label,
    key: r.ingredient_key || keyOf(r.label),
    expiryDate: r.expiry_date,
    expiryKind: r.expiry_kind,
    productId: r.product_id,
  }));
}

/** Produits liés aux clés d'ingrédients du foyer (correspondance placard ↔ recette par produit). */
async function linkedProducts(db: Queryable, householdId: Uuid, keys: string[]): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (!keys.length) return map;
  const rows = await db.many<{ ingredient_key: string; product_id: number }>(
    'SELECT ingredient_key, product_id FROM ingredient_product_links WHERE household_id = $1 AND ingredient_key = ANY($2::text[])',
    [householdId, [...new Set(keys)]],
  );
  for (const r of rows) map.set(r.ingredient_key, r.product_id);
  return map;
}

/** Un article du placard est-il utilisé par une recette (clé d'ingrédient ou produit lié) ? */
export function pantryMatchesRecipe(item: ExpiringPantryRow, keys: readonly string[], links: Map<string, number>): boolean {
  return keys.some((k) => keysMatch(k, item.key) || (item.productId != null && links.get(k) === item.productId));
}

/**
 * Articles du placard à consommer vite utilisés par des repas : un repas compte s'il a
 * lieu au plus tard à la date de l'article (DLC) ; une DDM dépassée reste consommable.
 */
export async function expiringForMeals(
  db: Queryable,
  householdId: Uuid,
  meals: { date: IsoDate; keys: string[] }[],
  today: IsoDate = todayParis(),
): Promise<{ items: ExpiringPantryRow[]; used: ExpiringPantryRow[]; links: Map<string, number> }> {
  const upcoming = meals.filter((m) => m.date >= today && m.keys.length);
  if (!upcoming.length) return { items: [], used: [], links: new Map() };
  const items = await loadExpiringItems(db, householdId, today);
  if (!items.length) return { items, used: [], links: new Map() };
  const allKeys = upcoming.flatMap((m) => m.keys);
  const links = items.some((i) => i.productId != null) ? await linkedProducts(db, householdId, allKeys) : new Map<string, number>();
  const used = items.filter((i) =>
    upcoming.some((m) => (i.expiryKind === 'ddm' || i.expiryDate == null || m.date <= i.expiryDate) && pantryMatchesRecipe(i, m.keys, links)),
  );
  return { items, used, links };
}

// =============================================================================
// Détail et résumés
// =============================================================================

function absenceDto(a: AttendanceData['absences'][number]): AbsenceDto {
  return { id: a.id, personId: a.personId, startDate: a.startDate, endDate: a.endDate, slots: a.slots, note: a.note, personName: a.personName };
}

async function actualCost(db: Queryable, householdId: Uuid, week: WeekRow): Promise<number | null> {
  const row = await db.one<{ total: number | null; n: number }>(
    `SELECT sum(amount_cents)::bigint AS total, count(*)::int AS n FROM expenses
      WHERE household_id = $1 AND (week_id = $2 OR (week_id IS NULL AND date BETWEEN $3::date AND $3::date + 6))`,
    [householdId, week.id, week.start_date],
  );
  return row.n > 0 ? Number(row.total) : null;
}

/** WeekDetail à partir d'une semaine déjà chargée. */
export async function buildWeekDetail(db: Queryable, householdId: Uuid, week: WeekRow, household: HouseholdRow, today: IsoDate = todayParis()): Promise<WeekDetail> {
  const build = await buildWeek(db, householdId, week, household);
  const plannedMeals = build.rows
    .filter((r) => r.status === 'planned' && r.kind === 'recipe' && r.recipe_id)
    .map((r) => ({ date: r.date, keys: build.ingredientKeys.get(r.recipe_id as Uuid) ?? [] }));
  const [actual, expiring] = await Promise.all([actualCost(db, householdId, week), expiringForMeals(db, householdId, plannedMeals, today)]);
  const days: WeekDayDto[] = weekDays(week.start_date).map((date) => {
    const meals = build.meals.filter((m) => m.date === date);
    return { date, meals, nutrition: dayNutrition(build.attendance.persons, meals) };
  });
  const costs = build.meals.map((m) => m.estimatedCostCents).filter((c): c is number => c != null);
  return {
    id: week.id,
    startDate: week.start_date,
    status: week.status,
    budgetCents: week.budget_cents,
    estimatedCostCents: costs.length ? costs.reduce((s, c) => s + c, 0) : null,
    actualCostCents: actual,
    mealCount: build.rows.filter((r) => r.kind === 'recipe' && r.recipe_id).length,
    cookedCount: build.rows.filter((r) => r.status === 'cooked').length,
    skippedCount: build.rows.filter((r) => r.status === 'skipped').length,
    notes: week.notes,
    generatedBy: week.generated_by,
    generationNotes: week.generation_notes,
    days,
    absences: build.attendance.absences.map(absenceDto),
    usesExpiringItems: expiring.used.map((i) => ({ pantryItemId: i.pantryItemId, label: i.label, expiryDate: i.expiryDate })),
    slots: [...household.meal_slots].sort((a, b) => MEAL_SLOT_ORDER[a] - MEAL_SLOT_ORDER[b]),
    toPlanCount: build.rows.filter((r) => isToPlan(r) && household.meal_slots.includes(r.slot)).length,
  };
}

/** GET /weeks/:start — semaine contenant `date`, créée si absente. */
export async function getWeekDetail(db: Queryable, householdId: Uuid, date: IsoDate, today: IsoDate = todayParis()): Promise<WeekDetail> {
  const { week, household } = await ensureWeek(db, householdId, date, { today });
  return buildWeekDetail(db, householdId, week, household, today);
}

/** Un repas en MealDto (calculé dans le contexte de sa semaine). 404 si absent du foyer. */
export async function getMealDto(db: Queryable, householdId: Uuid, mealId: Uuid): Promise<MealDto> {
  const row = await loadMealRow(db, householdId, mealId);
  const [week, household] = await Promise.all([loadWeekRow(db, householdId, row.week_id), getHouseholdRow(db, householdId)]);
  const build = await buildWeek(db, householdId, week, household);
  const dto = build.mealsById.get(mealId);
  if (dto) return dto;
  // Repas d'un créneau retiré des réglages et sans contenu : construit à part.
  const extra = await buildWeek(db, householdId, week, { ...household, meal_slots: [...new Set([...household.meal_slots, row.slot])] });
  const found = extra.mealsById.get(mealId);
  if (!found) throw notFound('Repas introuvable.');
  return found;
}

/** GET /weeks — résumés des semaines existantes entre deux dates (plus récentes d'abord). */
export async function listWeekSummaries(db: Queryable, householdId: Uuid, from: IsoDate, to: IsoDate): Promise<WeekSummary[]> {
  const rows = await db.many<{
    id: Uuid;
    start_date: IsoDate;
    status: WeekSummary['status'];
    budget_cents: number | null;
    estimated: number | null;
    actual: number | null;
    meal_count: number;
    cooked_count: number;
    skipped_count: number;
  }>(
    `SELECT w.id, w.start_date, w.status, w.budget_cents, m.estimated, e.actual,
            coalesce(m.meal_count, 0)::int AS meal_count, coalesce(m.cooked_count, 0)::int AS cooked_count,
            coalesce(m.skipped_count, 0)::int AS skipped_count
       FROM weeks w
       LEFT JOIN LATERAL (
         SELECT sum(estimated_cost_cents) FILTER (WHERE NOT (status = 'skipped' AND skipped_action = 'postponed'))::bigint AS estimated,
                count(*) FILTER (WHERE kind = 'recipe' AND recipe_id IS NOT NULL) AS meal_count,
                count(*) FILTER (WHERE status = 'cooked') AS cooked_count,
                count(*) FILTER (WHERE status = 'skipped') AS skipped_count
           FROM meals WHERE week_id = w.id AND household_id = w.household_id
       ) m ON true
       LEFT JOIN LATERAL (
         SELECT CASE WHEN count(*) > 0 THEN sum(amount_cents)::bigint END AS actual FROM expenses ex
          WHERE ex.household_id = w.household_id
            AND (ex.week_id = w.id OR (ex.week_id IS NULL AND ex.date BETWEEN w.start_date AND w.start_date + 6))
       ) e ON true
      WHERE w.household_id = $1 AND w.start_date BETWEEN $2::date AND $3::date
      ORDER BY w.start_date DESC`,
    [householdId, mondayOf(from), to],
  );
  return rows.map((r) => ({
    id: r.id,
    startDate: r.start_date,
    status: r.status,
    budgetCents: r.budget_cents,
    estimatedCostCents: r.estimated == null ? null : Number(r.estimated),
    actualCostCents: r.actual == null ? null : Number(r.actual),
    mealCount: r.meal_count,
    cookedCount: r.cooked_count,
    skippedCount: r.skipped_count,
  }));
}

// =============================================================================
// Placard (articles créés par un repas annulé)
// =============================================================================

export interface PantryRow {
  id: Uuid;
  label: string;
  product_id: number | null;
  ingredient_key: string | null;
  quantity: number | null;
  unit: UnitCode | null;
  location: PantryLocation;
  expiry_date: IsoDate | null;
  expiry_kind: 'dlc' | 'ddm' | null;
  added_via: PantryItemDto['addedVia'];
  status: PantryItemDto['status'];
  created_at: IsoDateTime;
  base_unit?: BaseUnit | null;
}

export function mapPantryItem(r: PantryRow, product: ProductSummary | null, today: IsoDate = todayParis()): PantryItemDto {
  return {
    id: r.id,
    label: r.label,
    product,
    ingredientKey: r.ingredient_key,
    quantity: r.quantity == null ? null : Number(r.quantity),
    unit: r.unit,
    location: r.location,
    expiryDate: r.expiry_date,
    expiryKind: r.expiry_kind,
    daysLeft: r.expiry_date ? daysBetween(today, r.expiry_date) : null,
    addedVia: r.added_via,
    status: r.status,
    createdAt: r.created_at,
  };
}

export async function mapPantryRows(db: Queryable, householdId: Uuid, rows: PantryRow[]): Promise<PantryItemDto[]> {
  const ids = [...new Set(rows.map((r) => r.product_id).filter((id): id is number => id != null))];
  const products = ids.length ? await getProductSummaries(db, householdId, ids) : new Map<number, ProductSummary>();
  const today = todayParis();
  return rows.map((r) => mapPantryItem(r, r.product_id != null ? (products.get(r.product_id) ?? null) : null, today));
}
