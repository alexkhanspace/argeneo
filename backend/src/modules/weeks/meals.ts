import type { IngredientDto, IsoDate, MealDto, MealSlot, PantryItemDto, PantryLocation, RayonCode, SkipMealResponse, Uuid, WeekDetail } from '@shared/api-types';
import type { Db, Queryable } from '../../db/pool';
import { rayonFromLabel } from '../../domain/rayons';
import { addDays, mondayOf, todayParis } from '../../lib/dates';
import { badRequest, conflict, notFound } from '../../lib/errors';
import { logEvent } from '../../lib/events';
import { getHouseholdRow, type HouseholdRow } from '../household/service';
import { getScaledIngredients } from '../recipes/cost';
import { firstName } from './attendance';
import { mealLabelFr } from './prompts';
import {
  buildWeekDetail,
  ensureMealAt,
  ensureWeek,
  getMealDto,
  isToPlan,
  loadMealRow,
  loadWeekRow,
  mapPantryRows,
  MEAL_COLUMNS,
  slotOrderKey,
  SLOT_ORDER_SQL,
  type MealRow,
  type PantryRow,
} from './service';
import type { FeedbackParsed, MoveMealParsed, SkipMealParsed, UpdateMealParsed } from './schemas';

/**
 * Actions sur les repas : modification, cuisiné, non cuisiné (reporter / annuler),
 * avis, déplacement. Toutes les requêtes sont limitées au foyer (autre foyer = 404).
 */

const NBSP = '\u00a0';
/** Rayons frais : DLC estimée à J+3 pour les ingrédients d'un repas annulé. */
export const FRESH_RAYONS: RayonCode[] = ['fruits_legumes', 'cremerie', 'boucherie', 'poissonnerie', 'charcuterie_traiteur'];
export const FRESH_SHELF_DAYS = 3;
const FRIDGE_RAYONS: RayonCode[] = [...FRESH_RAYONS, 'fromage'];

function quote(title: string): string {
  return `«${NBSP}${title}${NBSP}»`;
}

/** Contenu « planifiable » d'un repas (ce qui se déplace avec le plat). */
interface MealContent {
  kind: MealRow['kind'];
  recipe_id: Uuid | null;
  title_override: string | null;
  note: string | null;
  locked: boolean;
  leftovers_of_meal_id: Uuid | null;
}

function contentOf(r: MealRow): MealContent {
  return { kind: r.kind, recipe_id: r.recipe_id, title_override: r.title_override, note: r.note, locked: r.locked, leftovers_of_meal_id: r.leftovers_of_meal_id };
}

async function writeContent(db: Queryable, householdId: Uuid, mealId: Uuid, c: MealContent): Promise<void> {
  await db.exec(
    `UPDATE meals SET kind = $3, recipe_id = $4, title_override = $5, note = $6, locked = $7, leftovers_of_meal_id = $8,
            status = 'planned', skipped_reason = NULL, skipped_action = NULL, cooked_at = NULL, updated_at = now()
      WHERE id = $1 AND household_id = $2`,
    [mealId, householdId, c.kind, c.recipe_id, c.title_override, c.note, c.locked, c.leftovers_of_meal_id],
  );
}

/** Retire les liens « restes » devenus incohérents (repas d'origine dans une autre semaine ou pas avant). */
async function cleanLeftoverLinks(db: Queryable, householdId: Uuid, mealIds: Uuid[]): Promise<void> {
  await db.exec(
    `UPDATE meals l SET leftovers_of_meal_id = NULL, updated_at = now()
       FROM meals s
      WHERE l.leftovers_of_meal_id = s.id AND l.household_id = $1
        AND (l.id = ANY($2::uuid[]) OR s.id = ANY($2::uuid[]))
        AND (s.week_id <> l.week_id OR l.kind <> 'leftovers'
             OR (s.date, ${SLOT_ORDER_SQL('s.slot')}) >= (l.date, ${SLOT_ORDER_SQL('l.slot')}))`,
    [householdId, mealIds],
  );
}

/**
 * Repas « restes » qui dépendaient d'un plat finalement non cuisiné : ils redeviennent
 * « à planifier » (avec une note explicative).
 */
async function releaseLeftovers(db: Queryable, householdId: Uuid, sourceId: Uuid, title: string): Promise<void> {
  await db.exec(
    `UPDATE meals SET kind = 'recipe', recipe_id = NULL, leftovers_of_meal_id = NULL, note = $3, updated_at = now()
      WHERE household_id = $1 AND leftovers_of_meal_id = $2 AND kind = 'leftovers' AND status = 'planned'`,
    [householdId, sourceId, `Les restes prévus de ${quote(title)} ne sont plus disponibles (repas non cuisiné).`],
  );
}

/**
 * Passe un repas « prévu » à un autre statut, seulement s'il l'est encore (deux demandes
 * simultanées : la seconde échoue au lieu de refaire l'action) ; 409 sinon.
 */
async function updatePlannedMeal(db: Queryable, householdId: Uuid, mealId: Uuid, set: string, params: unknown[] = []): Promise<void> {
  const done = await db.maybeOne<{ id: Uuid }>(
    `UPDATE meals SET ${set}, updated_at = now() WHERE id = $1 AND household_id = $2 AND status = 'planned' RETURNING id`,
    [mealId, householdId, ...params],
  );
  if (done) return;
  const cur = await db.maybeOne<{ status: string }>('SELECT status FROM meals WHERE id = $1 AND household_id = $2', [mealId, householdId]);
  if (!cur) throw notFound('Repas introuvable.');
  throw conflict(cur.status === 'cooked' ? 'Ce repas est déjà marqué comme cuisiné.' : 'Ce repas est déjà marqué comme non cuisiné.');
}

async function recipeTitle(db: Queryable, householdId: Uuid, recipeId: Uuid | null): Promise<string | null> {
  if (!recipeId) return null;
  const r = await db.maybeOne<{ title: string }>('SELECT title FROM recipes WHERE id = $1 AND household_id = $2', [recipeId, householdId]);
  return r?.title ?? null;
}

// =============================================================================
// PATCH /meals/:id
// =============================================================================

export async function patchMeal(db: Db, householdId: Uuid, mealId: Uuid, body: UpdateMealParsed): Promise<MealDto> {
  await db.tx(async (tx) => {
    const row = await loadMealRow(tx, householdId, mealId, true);
    const next: MealContent = contentOf(row);
    let guests = row.guests;
    let servingsOverride = row.servings_override;
    let contentChanged = false;

    if (body.recipeId !== undefined && body.recipeId !== null) {
      const r = await tx.maybeOne<{ id: Uuid; archived: boolean }>('SELECT id, archived FROM recipes WHERE id = $1 AND household_id = $2', [body.recipeId, householdId]);
      if (!r) throw notFound('Recette introuvable.');
      if (r.archived && r.id !== row.recipe_id) throw badRequest('Cette recette a été retirée de vos recettes : restaurez-la avant de la planifier.');
      if (body.kind !== undefined && body.kind !== 'recipe') throw badRequest('Une recette ne peut être associée qu’à un repas de type « recette ».');
    }
    if (body.kind !== undefined && body.kind !== next.kind) {
      next.kind = body.kind;
      contentChanged = true;
      if (body.kind !== 'recipe') next.recipe_id = null;
    }
    if (body.recipeId !== undefined && body.recipeId !== next.recipe_id) {
      next.recipe_id = body.recipeId;
      if (body.recipeId) next.kind = 'recipe';
      contentChanged = true;
    }
    if (next.kind !== 'leftovers') next.leftovers_of_meal_id = null;
    else if (body.leftoversOfMealId !== undefined) {
      if (body.leftoversOfMealId === null) next.leftovers_of_meal_id = null;
      else {
        const src = await tx.maybeOne<MealRow>(`SELECT ${MEAL_COLUMNS} FROM meals WHERE id = $1 AND household_id = $2`, [body.leftoversOfMealId, householdId]);
        if (!src) throw notFound('Repas d’origine des restes introuvable.');
        if (src.week_id !== row.week_id || slotOrderKey(src.date, src.slot) >= slotOrderKey(row.date, row.slot)) {
          throw badRequest('Les restes doivent venir d’un repas plus tôt dans la même semaine.');
        }
        if (src.kind !== 'recipe' || !src.recipe_id) throw badRequest('Le repas d’origine des restes doit être une recette.');
        next.leftovers_of_meal_id = src.id;
      }
      contentChanged = true;
    } else if (row.kind !== 'leftovers' || !row.leftovers_of_meal_id) {
      // Restes sans origine précisée : le repas-recette précédent de la semaine (au plus la veille).
      const prev = await tx.maybeOne<{ id: Uuid }>(
        `SELECT id FROM meals
          WHERE week_id = $1 AND household_id = $2 AND kind = 'recipe' AND recipe_id IS NOT NULL AND status <> 'skipped'
            AND (date, ${SLOT_ORDER_SQL('slot')}) < ($3::date, ${SLOT_ORDER_SQL('$4::text')})
            AND date >= $3::date - 1
          ORDER BY date DESC, ${SLOT_ORDER_SQL('slot')} DESC LIMIT 1`,
        [row.week_id, householdId, row.date, row.slot],
      );
      next.leftovers_of_meal_id = prev?.id ?? null;
    }
    if (body.titleOverride !== undefined) next.title_override = body.titleOverride;
    if (body.note !== undefined) next.note = body.note;
    if (body.locked !== undefined) next.locked = body.locked;
    if (body.guests !== undefined) guests = body.guests;
    if (body.servingsOverride !== undefined) servingsOverride = body.servingsOverride;

    // Replanifier : changer le contenu d'un repas « non cuisiné » le remet à venir ; `status: 'planned'`
    // rouvre explicitement un repas cuisiné ou non cuisiné (« Replanifier ce repas »).
    const reopen = (contentChanged && row.status === 'skipped') || (body.status === 'planned' && row.status !== 'planned');
    await tx.exec(
      `UPDATE meals SET kind = $3, recipe_id = $4, title_override = $5, note = $6, locked = $7, leftovers_of_meal_id = $8,
              guests = $9, servings_override = $10,
              status = CASE WHEN $11::boolean THEN 'planned' ELSE status END,
              skipped_reason = CASE WHEN $11::boolean THEN NULL ELSE skipped_reason END,
              skipped_action = CASE WHEN $11::boolean THEN NULL ELSE skipped_action END,
              cooked_at = CASE WHEN $11::boolean THEN NULL ELSE cooked_at END,
              updated_at = now()
        WHERE id = $1 AND household_id = $2`,
      [mealId, householdId, next.kind, next.recipe_id, next.title_override, next.note, next.locked, next.leftovers_of_meal_id, guests, servingsOverride, reopen],
    );
    if (contentChanged) await cleanLeftoverLinks(tx, householdId, [mealId]);
  });
  return getMealDto(db, householdId, mealId);
}

// =============================================================================
// POST /meals/:id/cooked
// =============================================================================

export async function setMealCooked(db: Db, householdId: Uuid, userId: Uuid | null, mealId: Uuid, cooked: boolean): Promise<MealDto> {
  const row = await loadMealRow(db, householdId, mealId);
  if (cooked) {
    if (row.status === 'cooked') return getMealDto(db, householdId, mealId);
    if (row.status === 'skipped') throw conflict('Ce repas est marqué comme non cuisiné : replanifiez-le avant de le marquer comme cuisiné.');
    if (row.kind === 'out' || row.kind === 'free') throw badRequest('Ce repas n’est pas cuisiné à la maison.');
    if (row.kind === 'recipe' && !row.recipe_id) throw badRequest('Choisissez d’abord une recette pour ce repas.');
    try {
      await updatePlannedMeal(db, householdId, mealId, `status = 'cooked', cooked_at = now()`);
    } catch (err) {
      // Déjà cuisiné entre-temps (double envoi) : rien à refaire, pas de second événement.
      const now = await loadMealRow(db, householdId, mealId);
      if (now.status === 'cooked') return getMealDto(db, householdId, mealId);
      throw err;
    }
    const title = (await recipeTitle(db, householdId, row.recipe_id)) ?? row.title_override ?? (row.kind === 'leftovers' ? 'Restes' : 'Repas');
    await logEvent(db, {
      householdId,
      userId,
      type: 'meal_cooked',
      payload: { mealId, recipeId: row.recipe_id, title, date: row.date, slot: row.slot, kind: row.kind },
    });
  } else if (row.status === 'cooked') {
    await db.exec(`UPDATE meals SET status = 'planned', cooked_at = NULL, updated_at = now() WHERE id = $1 AND household_id = $2 AND status = 'cooked'`, [
      mealId,
      householdId,
    ]);
  }
  return getMealDto(db, householdId, mealId);
}

// =============================================================================
// POST /meals/:id/skip
// =============================================================================

function capitalize(s: string): string {
  return s ? s.charAt(0).toLocaleUpperCase('fr-FR') + s.slice(1) : s;
}

/** Rayon d'un ingrédient : produit associé, indication de la recette, sinon mots-clés du nom. */
export function ingredientRayon(i: Pick<IngredientDto, 'product' | 'rayonHint' | 'name'>): RayonCode {
  return i.product?.rayon ?? i.rayonHint ?? rayonFromLabel(i.name, { foodOnly: true })?.rayon ?? 'autre';
}

/** Emplacement et DLC estimée d'un ingrédient mis au placard (repas annulé). */
export function pantryPlacement(rayon: RayonCode, today: IsoDate): { location: PantryLocation; expiryDate: IsoDate | null; expiryKind: 'dlc' | null } {
  if (rayon === 'surgeles') return { location: 'congelateur', expiryDate: null, expiryKind: null };
  if (FRESH_RAYONS.includes(rayon)) return { location: 'frigo', expiryDate: addDays(today, FRESH_SHELF_DAYS), expiryKind: 'dlc' };
  if (FRIDGE_RAYONS.includes(rayon)) return { location: 'frigo', expiryDate: null, expiryKind: null };
  return { location: 'placard', expiryDate: null, expiryKind: null };
}

const COUNT_UNITS = new Set<string>(['piece', 'gousse', 'tranche', 'botte', 'sachet', 'boite', 'pot', 'brin', 'feuille', 'filet', 'noix', 'poignee', 'verre', 'bol', 'cas', 'cac', 'pincee']);

/** Quantité lisible pour le placard : demi-unité supérieure pour ce qui se compte, gramme ou millilitre près sinon. */
export function pantryQuantity(qty: number | null, unit: string | null): number | null {
  if (qty == null || !Number.isFinite(qty) || qty <= 0) return null;
  if (unit == null || COUNT_UNITS.has(unit)) return Math.max(0.5, Math.ceil(qty * 2 - 1e-9) / 2);
  if (unit === 'g' || unit === 'ml' || unit === 'mg') return Math.max(1, Math.round(qty));
  if (unit === 'cl' || unit === 'dl') return Math.round(qty * 10) / 10;
  return Math.round(qty * 100) / 100;
}

/** Ingrédients achetés pour un repas annulé -> placard (hors produits de base, facultatifs et eau). */
async function moveIngredientsToPantry(db: Queryable, householdId: Uuid, recipeId: Uuid, servings: number): Promise<PantryItemDto[]> {
  const ingredients = await getScaledIngredients(db, householdId, recipeId, servings);
  const today = todayParis();
  const items = ingredients
    .filter((i) => !i.pantryStaple && !i.optional && !i.notPurchased)
    .map((i) => {
      const placement = pantryPlacement(ingredientRayon(i), today);
      return {
        label: capitalize(i.name),
        productId: i.product?.id ?? null,
        key: i.ingredientKey,
        quantity: pantryQuantity(i.quantity, i.unit),
        unit: i.unit,
        quantityBase: i.quantityBase == null ? null : Math.round(i.quantityBase * 1000) / 1000,
        baseUnit: i.baseUnit,
        ...placement,
      };
    });
  if (!items.length) return [];
  const rows = await db.many<PantryRow>(
    `INSERT INTO pantry_items (household_id, product_id, ingredient_key, label, quantity, unit, quantity_base, base_unit,
                               location, expiry_date, expiry_kind, added_via)
     SELECT $1, v.product_id, v.ingredient_key, v.label, v.quantity, v.unit, v.quantity_base, v.base_unit, v.location, v.expiry_date, v.expiry_kind, 'skipped_meal'
       FROM unnest($2::bigint[], $3::text[], $4::text[], $5::numeric[], $6::text[], $7::numeric[], $8::text[], $9::text[], $10::date[], $11::text[])
            AS v(product_id, ingredient_key, label, quantity, unit, quantity_base, base_unit, location, expiry_date, expiry_kind)
     RETURNING id, label, product_id, ingredient_key, quantity, unit, location, expiry_date, expiry_kind, added_via, status, created_at`,
    [
      householdId,
      items.map((i) => i.productId),
      items.map((i) => i.key),
      items.map((i) => i.label),
      items.map((i) => i.quantity),
      items.map((i) => i.unit),
      items.map((i) => i.quantityBase),
      items.map((i) => i.baseUnit),
      items.map((i) => i.location),
      items.map((i) => i.expiryDate),
      items.map((i) => i.expiryKind),
    ],
  );
  return mapPantryRows(db, householdId, rows);
}

/** Premier repas « à planifier » après une date/un créneau, dans la semaine de la cible et la suivante (même créneau d'abord). */
async function findFreeMealAfter(db: Queryable, householdId: Uuid, household: HouseholdRow, after: MealRow, excludeIds: Uuid[]): Promise<MealRow | null> {
  const start = mondayOf(after.date);
  await ensureWeek(db, householdId, addDays(start, 7), { household });
  const today = todayParis();
  const rows = await db.many<MealRow>(
    `SELECT ${MEAL_COLUMNS} FROM meals
      WHERE household_id = $1 AND date BETWEEN $2::date AND $2::date + 13 AND date >= $5::date
        AND slot = ANY($3::text[]) AND NOT (id = ANY($4::uuid[]))
        AND kind = 'recipe' AND recipe_id IS NULL AND title_override IS NULL AND status = 'planned'
      ORDER BY date, ${SLOT_ORDER_SQL('slot')}`,
    [householdId, start, household.meal_slots, excludeIds, today],
  );
  const later = rows.filter((r) => slotOrderKey(r.date, r.slot) > slotOrderKey(after.date, after.slot) && isToPlan(r));
  return later.find((r) => r.slot === after.slot) ?? later[0] ?? null;
}

export async function skipMeal(db: Db, householdId: Uuid, userId: Uuid | null, mealId: Uuid, body: SkipMealParsed): Promise<SkipMealResponse> {
  const household = await getHouseholdRow(db, householdId);
  const before = await getMealDto(db, householdId, mealId);
  const row = await loadMealRow(db, householdId, mealId);
  if (row.status === 'cooked') throw conflict('Ce repas est déjà marqué comme cuisiné.');
  if (row.status === 'skipped') throw conflict('Ce repas est déjà marqué comme non cuisiné.');
  if (row.kind !== 'recipe' || !row.recipe_id) throw badRequest('Ce repas n’a pas de recette prévue.');
  const title = before.recipe?.title ?? before.title ?? 'Repas';
  const reason = body.reason ?? null;

  let movedToId: Uuid | null = null;
  let displacedId: Uuid | null = null;
  let pantry: PantryItemDto[] = [];

  if (body.action === 'postpone') {
    const targetDate = body.targetDate ?? addDays(row.date, 1);
    const targetSlot: MealSlot = body.targetSlot ?? row.slot;
    const weekStart = mondayOf(row.date);
    if (targetDate < weekStart || targetDate > addDays(weekStart, 13)) {
      throw badRequest('Reportez le repas dans cette semaine ou la suivante.');
    }
    if (slotOrderKey(targetDate, targetSlot) <= slotOrderKey(row.date, row.slot)) {
      throw badRequest('Choisissez un créneau après le repas d’origine.');
    }
    const target = await ensureMealAt(db, householdId, targetDate, targetSlot, household);
    if (target.status !== 'planned') throw conflict(`Le repas du ${mealLabelFr(targetDate, targetSlot)} est déjà passé : choisissez un autre créneau.`);
    if (target.kind === 'leftovers' || target.kind === 'out') {
      throw conflict(`Le ${mealLabelFr(targetDate, targetSlot)} est déjà prévu (${target.kind === 'out' ? 'repas à l’extérieur' : 'restes'})${NBSP}: choisissez un autre créneau.`);
    }
    // Créneau occupé : recette, mais aussi repas libre ou plat saisi sans recette (« Raclette chez Mamie ») :
    // son contenu est décalé au prochain créneau libre au lieu d'être écrasé.
    const occupied = !isToPlan(target);
    if (occupied && target.locked) throw conflict(`Le repas du ${mealLabelFr(targetDate, targetSlot)} est verrouillé${NBSP}: choisissez un autre créneau.`);
    let free: MealRow | null = null;
    if (occupied) {
      free = await findFreeMealAfter(db, householdId, household, target, [row.id, target.id]);
      if (!free) {
        const t = (await recipeTitle(db, householdId, target.recipe_id)) ?? target.title_override ?? (target.kind === 'free' ? 'repas libre' : 'le plat prévu');
        throw conflict(`Le ${mealLabelFr(targetDate, targetSlot)} est déjà prévu (${quote(t)}) et aucun créneau libre n’a été trouvé pour le décaler${NBSP}: choisissez un autre créneau.`);
      }
    }
    await db.tx(async (tx) => {
      await updatePlannedMeal(tx, householdId, row.id, `status = 'skipped', skipped_action = 'postponed', skipped_reason = $3, locked = false`, [reason]);
      if (occupied && free) {
        await writeContent(tx, householdId, free.id, {
          ...contentOf(target),
          leftovers_of_meal_id: null,
          note: `Décalé du ${mealLabelFr(target.date, target.slot)} pour faire place à ${quote(title)}.`,
        });
        displacedId = free.id;
      }
      await writeContent(tx, householdId, target.id, {
        kind: 'recipe',
        recipe_id: row.recipe_id,
        title_override: row.title_override,
        note: `Reporté du ${mealLabelFr(row.date, row.slot)}${reason ? ` (${reason})` : ''}.`,
        locked: false,
        leftovers_of_meal_id: null,
      });
      await releaseLeftovers(tx, householdId, row.id, title);
      await cleanLeftoverLinks(tx, householdId, [row.id, target.id, ...(free ? [free.id] : [])]);
    });
    movedToId = target.id;
  } else {
    const addToPantry = body.addToPantry ?? true;
    await db.tx(async (tx) => {
      await updatePlannedMeal(tx, householdId, row.id, `status = 'skipped', skipped_action = 'cancelled', skipped_reason = $3`, [reason]);
      await releaseLeftovers(tx, householdId, row.id, title);
      if (addToPantry) pantry = await moveIngredientsToPantry(tx, householdId, row.recipe_id as Uuid, before.servings);
    });
  }

  await logEvent(db, {
    householdId,
    userId,
    type: 'meal_skipped',
    payload: {
      mealId: row.id,
      recipeId: row.recipe_id,
      title,
      date: row.date,
      slot: row.slot,
      action: body.action === 'postpone' ? 'postponed' : 'cancelled',
      reason,
      targetMealId: movedToId,
      targetDate: body.action === 'postpone' ? (body.targetDate ?? addDays(row.date, 1)) : null,
      targetSlot: body.action === 'postpone' ? (body.targetSlot ?? row.slot) : null,
      displacedMealId: displacedId,
      pantryItems: pantry.length,
    },
  });

  return {
    meal: await getMealDto(db, householdId, row.id),
    movedTo: movedToId ? await getMealDto(db, householdId, movedToId) : null,
    pantryItemsCreated: pantry,
    displaced: displacedId ? await getMealDto(db, householdId, displacedId) : null,
  };
}

// =============================================================================
// POST /meals/:id/feedback
// =============================================================================

export async function addFeedback(db: Db, householdId: Uuid, userId: Uuid | null, mealId: Uuid, body: FeedbackParsed): Promise<MealDto> {
  const row = await loadMealRow(db, householdId, mealId);
  let personName: string | null = null;
  if (body.personId) {
    const p = await db.maybeOne<{ name: string }>('SELECT name FROM persons WHERE id = $1 AND household_id = $2', [body.personId, householdId]);
    if (!p) throw notFound('Personne introuvable.');
    personName = firstName(p.name);
  }
  // Recette évaluée : celle du repas, ou celle d'origine pour des restes.
  let recipeId = row.recipe_id;
  if (!recipeId && row.kind === 'leftovers' && row.leftovers_of_meal_id) {
    const src = await db.maybeOne<{ recipe_id: Uuid | null }>('SELECT recipe_id FROM meals WHERE id = $1 AND household_id = $2', [row.leftovers_of_meal_id, householdId]);
    recipeId = src?.recipe_id ?? null;
  }
  const recipe = recipeId
    ? await db.maybeOne<{ id: Uuid; title: string; frequency: string | null }>('SELECT id, title, frequency FROM recipes WHERE id = $1 AND household_id = $2', [recipeId, householdId])
    : null;
  const comment = body.comment ?? null;

  let memoryFact: string | null = null;
  await db.tx(async (tx) => {
    // Un avis par personne (ou par compte sans personne) et par repas : le dernier remplace le précédent.
    const existing = await tx.maybeOne<{ id: Uuid }>(
      body.personId
        ? 'SELECT id FROM feedback WHERE household_id = $1 AND meal_id = $2 AND person_id = $3 ORDER BY created_at DESC LIMIT 1'
        : 'SELECT id FROM feedback WHERE household_id = $1 AND meal_id = $2 AND person_id IS NULL AND user_id IS NOT DISTINCT FROM $3 ORDER BY created_at DESC LIMIT 1',
      [householdId, mealId, body.personId ?? userId],
    );
    if (existing) {
      await tx.exec('UPDATE feedback SET rating = $3, comment = $4, recipe_id = $5, created_at = now() WHERE id = $1 AND household_id = $2', [
        existing.id,
        householdId,
        body.rating,
        comment,
        recipe?.id ?? null,
      ]);
    } else {
      await tx.exec(
        `INSERT INTO feedback (household_id, meal_id, recipe_id, person_id, user_id, rating, comment) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [householdId, mealId, recipe?.id ?? null, body.personId ?? null, userId, body.rating, comment],
      );
    }
    if (recipe && body.rating === 4 && recipe.frequency == null) {
      await tx.exec(`UPDATE recipes SET frequency = 'often', updated_at = now() WHERE id = $1 AND household_id = $2 AND frequency IS NULL`, [recipe.id, householdId]);
    }
    if (recipe && body.rating === 1) {
      const text = `${personName ?? 'Le foyer'} n’a pas aimé ${quote(recipe.title)}${comment ? ` (${comment})` : ''}.`;
      const dup = await tx.maybeOne<{ id: Uuid }>(
        `SELECT id FROM memory_facts WHERE household_id = $1 AND active AND person_id IS NOT DISTINCT FROM $2 AND text = $3 LIMIT 1`,
        [householdId, body.personId ?? null, text],
      );
      if (!dup) {
        await tx.exec(`INSERT INTO memory_facts (household_id, person_id, category, text, source) VALUES ($1, $2, 'preference', $3, 'feedback')`, [
          householdId,
          body.personId ?? null,
          text,
        ]);
        memoryFact = text;
      }
    }
  });

  await logEvent(db, {
    householdId,
    userId,
    type: 'meal_feedback',
    payload: {
      mealId,
      recipeId: recipe?.id ?? null,
      title: recipe?.title ?? row.title_override ?? null,
      rating: body.rating,
      comment,
      personId: body.personId ?? null,
      personName,
      date: row.date,
      slot: row.slot,
    },
  });
  if (memoryFact) {
    await logEvent(db, { householdId, userId, type: 'memory_added', payload: { text: memoryFact, personId: body.personId ?? null, source: 'feedback' } });
  }
  return getMealDto(db, householdId, mealId);
}

// =============================================================================
// POST /meals/move
// =============================================================================

export async function moveMeal(db: Db, householdId: Uuid, userId: Uuid | null, body: MoveMealParsed): Promise<WeekDetail> {
  const household = await getHouseholdRow(db, householdId);
  const from = await loadMealRow(db, householdId, body.fromMealId);
  if (from.status !== 'planned') throw conflict('Seuls les repas à venir peuvent être déplacés.');
  const target = await ensureMealAt(db, householdId, body.toDate, body.toSlot, household);
  if (target.id !== from.id) {
    if (target.status !== 'planned') throw conflict(`Le repas du ${mealLabelFr(body.toDate, body.toSlot)} est déjà passé (cuisiné ou non cuisiné).`);
    const swapped = target.recipe_id != null || target.kind !== 'recipe' || target.title_override != null;
    await db.tx(async (tx) => {
      const a = await loadMealRow(tx, householdId, from.id, true);
      const b = await loadMealRow(tx, householdId, target.id, true);
      await writeContent(tx, householdId, b.id, contentOf(a));
      await writeContent(tx, householdId, a.id, contentOf(b));
      // Les restes suivent leur plat d'origine.
      await tx.exec(
        `UPDATE meals SET leftovers_of_meal_id = CASE WHEN leftovers_of_meal_id = $2 THEN $3::uuid ELSE $2::uuid END, updated_at = now()
          WHERE household_id = $1 AND leftovers_of_meal_id IN ($2, $3) AND NOT (id = ANY(ARRAY[$2, $3]::uuid[]))`,
        [householdId, a.id, b.id],
      );
      await cleanLeftoverLinks(tx, householdId, [a.id, b.id]);
    });
    const [fromTitle, toTitle] = await Promise.all([recipeTitle(db, householdId, from.recipe_id), recipeTitle(db, householdId, target.recipe_id)]);
    await logEvent(db, {
      householdId,
      userId,
      type: 'meal_moved',
      payload: {
        fromMealId: from.id,
        toMealId: target.id,
        title: fromTitle ?? from.title_override ?? null,
        recipeId: from.recipe_id,
        from: { date: from.date, slot: from.slot },
        to: { date: target.date, slot: target.slot },
        swappedWith: swapped ? (toTitle ?? target.title_override ?? target.kind) : null,
      },
    });
  }
  const week = await loadWeekRow(db, householdId, from.week_id);
  return buildWeekDetail(db, householdId, week, household);
}
