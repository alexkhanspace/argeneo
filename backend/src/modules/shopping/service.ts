import type {
  BaseUnit,
  IsoDate,
  IsoDateTime,
  MealSlot,
  PantryItemDto,
  PantryLocation,
  ProductSummary,
  RayonCode,
  RecurringItemDto,
  ReportMissingResponse,
  ShoppingGenerationInfo,
  ShoppingItemDto,
  ShoppingItemSource,
  ShoppingListDetail,
  ShoppingListSummary,
  UnitCode,
  Uuid,
} from '@shared/api-types';
import { Db, type Queryable } from '../../db/pool';
import { MEAL_SLOT_ORDER, RAYON_BY_CODE } from '../../domain/reference';
import { rayonFromLabel } from '../../domain/rayons';
import { round } from '../../domain/units';
import { addDays, daysBetween, mondayOf, todayParis } from '../../lib/dates';
import { conflict, notFound } from '../../lib/errors';
import { logEvent } from '../../lib/events';
import { findProductCandidates, getProductSummaries } from '../catalog/service';
import { createExpense } from '../memory/expenses';
import { createPantryItems, updatePantryItem, type PantryItemInputParsed } from '../pantry/service';
import { guessLocation } from '../pantry/parse';
import { getScaledIngredientsBatch } from '../recipes/cost';
import { effectiveGramsPerPiece } from '../recipes/pricing';
import { gramsPerPieceFor, keyOf } from '../recipes/ingredients';
import { pickCandidate, searchTextForKey, setIngredientLink } from '../recipes/matching';
import { buildWeek, ensureWeek, loadMealRow } from '../weeks/service';
import {
  addNeeds,
  composeQuantityText,
  consolidateShopping,
  finalizeLine,
  linePrice,
  packagesText,
  packFor,
  type ConsolidateMeal,
  type ConsolidatedLine,
  type PantryStock,
} from './consolidate';
import type {
  AddItemParsed,
  CompleteListParsed,
  GenerateListParsed,
  RecurringInputParsed,
  RecurringPatchParsed,
  ReportMissingParsed,
  UpdateItemParsed,
} from './schemas';
import { PACKAGES_MAX } from './schemas';
import { buildMissingSuggestions } from './substitutes';
import type { GeminiClient } from '../../services/gemini';

/**
 * Service « courses » — une liste ACTIVE unique par foyer (créée à la demande), historique
 * des listes terminées, génération depuis le menu de la semaine, articles libres ou du
 * catalogue (alimentaire ou non), articles récurrents, signalement d'un manque.
 *
 * Réutilisable par les autres modules :
 *   getOrCreateActiveList(db, householdId)      id de la liste active
 *   getListDetail(db, householdId, listId)      ShoppingListDetail
 *   generateFromWeek(db, householdId, userId, date, options)
 *   addItem / updateItem / deleteItem, completeList, reportMissing
 *   listRecurring / createRecurring / updateRecurring / deleteRecurring
 *
 * Prix : une liste active est rechiffrée à la lecture avec les prix courants du catalogue
 * (source préférée du foyer) ; une liste terminée garde les prix du jour des courses.
 */

const NBSP = '\u00a0';
/** Score minimal (0–1) pour associer un produit du catalogue à un manque signalé. */
export const MISSING_MIN_SCORE = 0.5;

// =============================================================================
// Lignes SQL
// =============================================================================

interface ListRow {
  id: Uuid;
  household_id: Uuid;
  week_id: Uuid | null;
  title: string;
  status: 'active' | 'done' | 'archived';
  generated_at: IsoDateTime | null;
  completed_at: IsoDateTime | null;
  created_at: IsoDateTime;
  generation_info: ShoppingGenerationInfo | null;
  week_start: IsoDate | null;
  week_budget_cents: number | null;
}

export interface ItemRow {
  id: Uuid;
  list_id: Uuid;
  product_id: number | null;
  label: string;
  ingredient_key: string | null;
  needed_qty: number | null;
  base_unit: BaseUnit | null;
  quantity_text: string | null;
  packages: number;
  price_cents: number | null;
  estimated_cents: number | null;
  rayon: string;
  is_food: boolean;
  source: ShoppingItemSource;
  meal_ids: Uuid[];
  checked: boolean;
  checked_at: IsoDateTime | null;
  note: string | null;
  position: number;
  created_at: IsoDateTime;
  line_key: string | null;
  need_text: string | null;
  recurring_item_id: Uuid | null;
}

const LIST_SELECT = `SELECT l.id, l.household_id, l.week_id, l.title, l.status, l.generated_at, l.completed_at, l.created_at,
       l.generation_info, w.start_date AS week_start, w.budget_cents AS week_budget_cents
  FROM shopping_lists l
  LEFT JOIN weeks w ON w.id = l.week_id AND w.household_id = l.household_id`;

const ITEM_COLUMNS = `id, list_id, product_id, label, ingredient_key, needed_qty, base_unit, quantity_text, packages, price_cents,
  estimated_cents, rayon, is_food, source, meal_ids, checked, checked_at, note, position, created_at, line_key, need_text, recurring_item_id`;

interface RecurringRow {
  id: Uuid;
  product_id: number | null;
  label: string;
  packages: number;
  every_n_weeks: number;
  last_added_week: IsoDate | null;
  rayon: string;
  is_food: boolean;
  active: boolean;
}

const RECURRING_COLUMNS = 'id, product_id, label, packages, every_n_weeks, last_added_week, rayon, is_food, active';

// =============================================================================
// Outils
// =============================================================================

const MONTHS_SHORT = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

/** « 28 déc. », « 1er janv. » */
export function shortDateFr(iso: IsoDate): string {
  const d = Number(iso.slice(8, 10));
  const m = Number(iso.slice(5, 7));
  return `${d === 1 ? '1er' : d}${NBSP}${MONTHS_SHORT[m - 1] ?? ''}`;
}

export function defaultListTitle(today: IsoDate): string {
  return `Courses du ${shortDateFr(today)}`;
}

export function weekListTitle(weekStart: IsoDate): string {
  return `Courses de la semaine du ${shortDateFr(weekStart)}`;
}

/** Titre attribué automatiquement (remplaçable à la génération). */
const AUTO_TITLE = /^Courses (du|de la semaine du) /;

function capitalize(s: string): string {
  return s ? s.charAt(0).toLocaleUpperCase('fr-FR') + s.slice(1) : s;
}

function rayonCode(r: string): RayonCode {
  return RAYON_BY_CODE.has(r as RayonCode) ? (r as RayonCode) : 'autre';
}

function rayonOrder(r: RayonCode): number {
  return RAYON_BY_CODE.get(r)?.order ?? 999;
}

/** Rayon deviné d'après le libellé (alimentaire ou non), sinon « autre ». */
export function guessRayon(label: string): { rayon: RayonCode; isFood: boolean } {
  return rayonFromLabel(label) ?? { rayon: 'autre', isFood: false };
}

/** Rayon et caractère alimentaire d'un article : choix explicite, sinon produit, sinon libellé. */
function resolveRayon(label: string, product: ProductSummary | null, rayon?: RayonCode, isFood?: boolean): { rayon: RayonCode; isFood: boolean } {
  if (rayon) return { rayon, isFood: isFood ?? RAYON_BY_CODE.get(rayon)?.isFood ?? false };
  if (product) return { rayon: rayonCode(product.rayon), isFood: isFood ?? product.isFood };
  const guess = guessRayon(label);
  return { rayon: guess.rayon, isFood: isFood ?? guess.isFood };
}

async function productOrNull(db: Queryable, householdId: Uuid, productId: number | null | undefined): Promise<ProductSummary | null> {
  if (productId == null) return null;
  const product = (await getProductSummaries(db, householdId, [productId])).get(productId);
  if (!product) throw notFound('Produit introuvable.');
  return product;
}

function slotKey(date: IsoDate, slot: MealSlot): string {
  return `${date}#${MEAL_SLOT_ORDER[slot]}`;
}

const inTransaction = <T>(db: Queryable, fn: (q: Queryable) => Promise<T>): Promise<T> => (db instanceof Db ? db.tx(fn) : fn(db));

// =============================================================================
// Liste active
// =============================================================================

/** Liste active du foyer (créée si besoin, titre « Courses du 28 déc. »). */
export async function getOrCreateActiveList(db: Queryable, householdId: Uuid, today: IsoDate = todayParis()): Promise<Uuid> {
  const existing = await db.maybeOne<{ id: Uuid }>(`SELECT id FROM shopping_lists WHERE household_id = $1 AND status = 'active'`, [householdId]);
  if (existing) return existing.id;
  const created = await db.maybeOne<{ id: Uuid }>(
    `INSERT INTO shopping_lists (household_id, title) VALUES ($1, $2)
     ON CONFLICT (household_id) WHERE status = 'active' DO NOTHING RETURNING id`,
    [householdId, defaultListTitle(today)],
  );
  if (created) return created.id;
  const row = await db.one<{ id: Uuid }>(`SELECT id FROM shopping_lists WHERE household_id = $1 AND status = 'active'`, [householdId]);
  return row.id;
}

async function loadListRow(db: Queryable, householdId: Uuid, listId: Uuid): Promise<ListRow> {
  return db.one<ListRow>(`${LIST_SELECT} WHERE l.id = $1 AND l.household_id = $2`, [listId, householdId], 'Liste de courses introuvable.');
}

async function assertActive(db: Queryable, householdId: Uuid, listId: Uuid): Promise<ListRow> {
  const list = await loadListRow(db, householdId, listId);
  if (list.status !== 'active') throw conflict('Cette liste de courses est terminée : ajoutez l’article à la liste en cours.');
  return list;
}

async function loadItems(db: Queryable, householdId: Uuid, listId: Uuid, forUpdate = false): Promise<ItemRow[]> {
  return db.many<ItemRow>(
    `SELECT ${ITEM_COLUMNS} FROM shopping_items WHERE list_id = $1 AND household_id = $2 ORDER BY position, created_at, id${forUpdate ? ' FOR UPDATE' : ''}`,
    [listId, householdId],
  );
}

async function nextPosition(db: Queryable, listId: Uuid): Promise<number> {
  const row = await db.one<{ p: number | null }>('SELECT max(position) AS p FROM shopping_items WHERE list_id = $1', [listId]);
  return (row.p ?? -1) + 1;
}

// =============================================================================
// Lecture : DTO
// =============================================================================

type UsedFor = ShoppingItemDto['usedFor'][number];

async function loadUsedFor(db: Queryable, householdId: Uuid, mealIds: Uuid[]): Promise<Map<Uuid, UsedFor>> {
  const map = new Map<Uuid, UsedFor>();
  const ids = [...new Set(mealIds)];
  if (!ids.length) return map;
  const rows = await db.many<{ id: Uuid; date: IsoDate; slot: MealSlot; kind: string; title_override: string | null; recipe_title: string | null }>(
    `SELECT m.id, m.date, m.slot, m.kind, m.title_override, r.title AS recipe_title
       FROM meals m LEFT JOIN recipes r ON r.id = m.recipe_id AND r.household_id = m.household_id
      WHERE m.household_id = $1 AND m.id = ANY($2::uuid[])`,
    [householdId, ids],
  );
  for (const r of rows) {
    const title = r.title_override ?? r.recipe_title ?? (r.kind === 'leftovers' ? 'Restes' : 'Repas');
    map.set(r.id, { mealId: r.id, date: r.date, slot: r.slot, title });
  }
  return map;
}

function mapItem(r: ItemRow, product: ProductSummary | null, usedFor: Map<Uuid, UsedFor>): ShoppingItemDto {
  const meals = (r.meal_ids ?? [])
    .map((id) => usedFor.get(id))
    .filter((m): m is UsedFor => !!m)
    .sort((a, b) => slotKey(a.date, a.slot).localeCompare(slotKey(b.date, b.slot)));
  return {
    id: r.id,
    product,
    label: r.label,
    ingredientKey: r.ingredient_key,
    neededQty: r.needed_qty == null ? null : Number(r.needed_qty),
    baseUnit: r.base_unit,
    quantityText: r.quantity_text,
    packages: r.packages,
    priceCents: r.price_cents,
    estimatedCents: r.estimated_cents,
    rayon: rayonCode(r.rayon),
    isFood: r.is_food,
    source: r.source,
    usedFor: meals,
    checked: r.checked,
    note: r.note,
    checkedAt: r.checked_at,
    recurringItemId: r.recurring_item_id,
    createdAt: r.created_at,
  };
}

function sortItems(items: ShoppingItemDto[]): ShoppingItemDto[] {
  return items.sort(
    (a, b) =>
      rayonOrder(a.rayon) - rayonOrder(b.rayon) ||
      a.label.localeCompare(b.label, 'fr', { sensitivity: 'base' }) ||
      (a.createdAt ?? '').localeCompare(b.createdAt ?? '') ||
      a.id.localeCompare(b.id),
  );
}

/** Rechiffre les articles d'une liste active avec les prix courants (persisté si changé). */
async function refreshPrices(db: Queryable, householdId: Uuid, rows: ItemRow[], products: Map<number, ProductSummary>): Promise<void> {
  const changed: { id: Uuid; price: number | null; estimated: number | null }[] = [];
  for (const r of rows) {
    if (r.product_id == null) continue;
    const product = products.get(r.product_id);
    if (!product) continue;
    const p = linePrice(product, r.packages);
    if (p.priceCents !== r.price_cents || p.estimatedCents !== r.estimated_cents) {
      r.price_cents = p.priceCents;
      r.estimated_cents = p.estimatedCents;
      changed.push({ id: r.id, price: p.priceCents, estimated: p.estimatedCents });
    }
  }
  if (!changed.length) return;
  await db.exec(
    `UPDATE shopping_items i SET price_cents = v.price, estimated_cents = v.estimated, updated_at = now()
       FROM unnest($2::uuid[], $3::int[], $4::int[]) AS v(id, price, estimated)
      WHERE i.id = v.id AND i.household_id = $1`,
    [householdId, changed.map((c) => c.id), changed.map((c) => c.price), changed.map((c) => c.estimated)],
  );
}

async function itemDtos(db: Queryable, householdId: Uuid, rows: ItemRow[], opts: { refresh: boolean }): Promise<ShoppingItemDto[]> {
  const productIds = rows.map((r) => r.product_id).filter((id): id is number => id != null);
  const [products, usedFor] = await Promise.all([
    productIds.length ? getProductSummaries(db, householdId, productIds) : Promise.resolve(new Map<number, ProductSummary>()),
    loadUsedFor(
      db,
      householdId,
      rows.flatMap((r) => r.meal_ids ?? []),
    ),
  ]);
  if (opts.refresh) await refreshPrices(db, householdId, rows, products);
  return rows.map((r) => mapItem(r, r.product_id != null ? (products.get(r.product_id) ?? null) : null, usedFor));
}

async function loadItemDto(db: Queryable, householdId: Uuid, itemId: Uuid): Promise<ShoppingItemDto> {
  const row = await db.one<ItemRow>(`SELECT ${ITEM_COLUMNS} FROM shopping_items WHERE id = $1 AND household_id = $2`, [itemId, householdId], 'Article introuvable.');
  const [dto] = await itemDtos(db, householdId, [row], { refresh: false });
  return dto;
}

function isGenerationInfo(v: unknown): v is ShoppingGenerationInfo {
  return !!v && typeof v === 'object' && typeof (v as ShoppingGenerationInfo).weekStart === 'string' && Array.isArray((v as ShoppingGenerationInfo).pantry);
}

/** ShoppingListDetail d'une liste du foyer (404 sinon). */
export async function getListDetail(db: Queryable, householdId: Uuid, listId: Uuid): Promise<ShoppingListDetail> {
  const list = await loadListRow(db, householdId, listId);
  const rows = await loadItems(db, householdId, listId);
  const items = sortItems(await itemDtos(db, householdId, rows, { refresh: list.status === 'active' }));

  const [household, weekCost, actual] = await Promise.all([
    db.one<{ weekly_budget_cents: number | null }>('SELECT weekly_budget_cents FROM households WHERE id = $1', [householdId]),
    list.week_id
      ? db.one<{ total: number | null; n: number }>(
          `SELECT sum(estimated_cost_cents) FILTER (WHERE NOT (status = 'skipped' AND skipped_action = 'postponed'))::bigint AS total,
                  count(estimated_cost_cents)::int AS n
             FROM meals WHERE week_id = $1 AND household_id = $2`,
          [list.week_id, householdId],
        )
      : Promise.resolve(null),
    db.one<{ total: number | null; n: number }>('SELECT sum(amount_cents)::bigint AS total, count(*)::int AS n FROM expenses WHERE household_id = $1 AND list_id = $2', [
      householdId,
      listId,
    ]),
  ]);

  const byRayon = new Map<RayonCode, { rayon: RayonCode; count: number; estimatedCents: number; checkedCount: number }>();
  let estimated = 0;
  let food = 0;
  let nonFood = 0;
  let checkedEstimated = 0;
  let unpriced = 0;
  for (const it of items) {
    const cents = it.estimatedCents ?? 0;
    if (it.estimatedCents == null) unpriced++;
    estimated += cents;
    if (it.isFood) food += cents;
    else nonFood += cents;
    if (it.checked) checkedEstimated += cents;
    const entry = byRayon.get(it.rayon) ?? { rayon: it.rayon, count: 0, estimatedCents: 0, checkedCount: 0 };
    entry.count++;
    entry.estimatedCents += cents;
    if (it.checked) entry.checkedCount++;
    byRayon.set(it.rayon, entry);
  }

  return {
    id: list.id,
    title: list.title,
    status: list.status,
    weekStartDate: list.week_start,
    itemCount: items.length,
    checkedCount: items.filter((i) => i.checked).length,
    estimatedCents: estimated,
    createdAt: list.created_at,
    completedAt: list.completed_at,
    generatedAt: list.generated_at,
    actualCents: actual.n > 0 ? Number(actual.total) : null,
    items,
    byRayon: [...byRayon.values()].sort((a, b) => rayonOrder(a.rayon) - rayonOrder(b.rayon)),
    budgetCents: list.week_budget_cents ?? household.weekly_budget_cents ?? null,
    foodEstimatedCents: food,
    nonFoodEstimatedCents: nonFood,
    checkedEstimatedCents: checkedEstimated,
    unpricedCount: unpriced,
    weekEstimatedCostCents: weekCost && weekCost.n > 0 ? Number(weekCost.total) : null,
    lastGeneration: isGenerationInfo(list.generation_info) ? list.generation_info : null,
  };
}

/** GET /shopping/lists/current */
export async function getCurrentList(db: Queryable, householdId: Uuid, today: IsoDate = todayParis()): Promise<ShoppingListDetail> {
  const id = await getOrCreateActiveList(db, householdId, today);
  return getListDetail(db, householdId, id);
}

/** GET /shopping/lists — liste active d'abord, puis plus récentes. */
export async function listSummaries(db: Queryable, householdId: Uuid, q: { status?: ShoppingListSummary['status']; limit?: number } = {}): Promise<ShoppingListSummary[]> {
  const params: unknown[] = [householdId];
  let where = 'l.household_id = $1';
  if (q.status) {
    params.push(q.status);
    where += ` AND l.status = $${params.length}`;
  }
  params.push(q.limit ?? 30);
  const rows = await db.many<{
    id: Uuid;
    title: string;
    status: ShoppingListSummary['status'];
    week_start: IsoDate | null;
    item_count: number;
    checked_count: number;
    estimated: number;
    created_at: IsoDateTime;
    completed_at: IsoDateTime | null;
    generated_at: IsoDateTime | null;
    actual: number | null;
  }>(
    `SELECT l.id, l.title, l.status, w.start_date AS week_start, l.created_at, l.completed_at, l.generated_at,
            coalesce(i.item_count, 0)::int AS item_count, coalesce(i.checked_count, 0)::int AS checked_count,
            coalesce(i.estimated, 0)::bigint AS estimated, e.actual
       FROM shopping_lists l
       LEFT JOIN weeks w ON w.id = l.week_id AND w.household_id = l.household_id
       LEFT JOIN LATERAL (
         SELECT count(*) AS item_count, count(*) FILTER (WHERE checked) AS checked_count, sum(estimated_cents) AS estimated
           FROM shopping_items WHERE list_id = l.id AND household_id = l.household_id
       ) i ON true
       LEFT JOIN LATERAL (
         SELECT CASE WHEN count(*) > 0 THEN sum(amount_cents)::bigint END AS actual
           FROM expenses WHERE household_id = l.household_id AND list_id = l.id
       ) e ON true
      WHERE ${where}
      ORDER BY (l.status = 'active') DESC, coalesce(l.completed_at, l.created_at) DESC, l.id
      LIMIT $${params.length}`,
    params,
  );
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    status: r.status,
    weekStartDate: r.week_start,
    itemCount: r.item_count,
    checkedCount: r.checked_count,
    estimatedCents: Number(r.estimated),
    createdAt: r.created_at,
    completedAt: r.completed_at,
    generatedAt: r.generated_at,
    actualCents: r.actual == null ? null : Number(r.actual),
  }));
}

// =============================================================================
// Articles
// =============================================================================

interface NewItem {
  productId: number | null;
  label: string;
  ingredientKey: string | null;
  neededQty?: number | null;
  baseUnit?: BaseUnit | null;
  quantityText: string | null;
  needText?: string | null;
  packages: number;
  priceCents: number | null;
  estimatedCents: number | null;
  rayon: RayonCode;
  isFood: boolean;
  source: ShoppingItemSource;
  mealIds?: Uuid[];
  note?: string | null;
  lineKey?: string | null;
  recurringItemId?: Uuid | null;
  checked?: boolean;
  checkedAt?: IsoDateTime | null;
}

async function insertItem(db: Queryable, householdId: Uuid, listId: Uuid, it: NewItem, position: number): Promise<Uuid> {
  const row = await db.one<{ id: Uuid }>(
    `INSERT INTO shopping_items (list_id, household_id, product_id, label, ingredient_key, needed_qty, base_unit, quantity_text, need_text,
                                 packages, price_cents, estimated_cents, rayon, is_food, source, meal_ids, note, line_key, recurring_item_id,
                                 checked, checked_at, position)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::uuid[], $17, $18, $19, $20, $21, $22)
     RETURNING id`,
    [
      listId,
      householdId,
      it.productId,
      it.label,
      it.ingredientKey,
      it.neededQty ?? null,
      it.baseUnit ?? null,
      it.quantityText,
      it.needText ?? null,
      it.packages,
      it.priceCents,
      it.estimatedCents,
      it.rayon,
      it.isFood,
      it.source,
      it.mealIds ?? [],
      it.note ?? null,
      it.lineKey ?? null,
      it.recurringItemId ?? null,
      it.checked ?? false,
      it.checkedAt ?? null,
      position,
    ],
  );
  return row.id;
}

/** Ligne non cochée hors menu équivalente (même produit, ou même clé sans produit) : fusion plutôt que doublon. */
async function findMergeable(db: Queryable, householdId: Uuid, listId: Uuid, product: ProductSummary | null, key: string | null): Promise<ItemRow | null> {
  if (product) {
    return db.maybeOne<ItemRow>(
      `SELECT ${ITEM_COLUMNS} FROM shopping_items
        WHERE list_id = $1 AND household_id = $2 AND NOT checked AND source <> 'menu' AND product_id = $3
        ORDER BY position LIMIT 1`,
      [listId, householdId, product.id],
    );
  }
  if (!key) return null;
  return db.maybeOne<ItemRow>(
    `SELECT ${ITEM_COLUMNS} FROM shopping_items
      WHERE list_id = $1 AND household_id = $2 AND NOT checked AND source <> 'menu' AND product_id IS NULL AND ingredient_key = $3
      ORDER BY position LIMIT 1`,
    [listId, householdId, key],
  );
}

/**
 * POST /shopping/lists/:id/items — produit du catalogue (alimentaire ou non) ou libellé libre.
 * Une ligne non cochée hors menu du même produit (ou du même libellé sans produit) est
 * complétée (paquets additionnés) au lieu d'être dupliquée : `created` vaut alors false.
 */
export async function addItem(db: Queryable, householdId: Uuid, listId: Uuid, body: AddItemParsed): Promise<{ item: ShoppingItemDto; created: boolean }> {
  await assertActive(db, householdId, listId);
  const product = await productOrNull(db, householdId, body.productId);
  const label = capitalize(body.label ?? product?.label ?? '');
  const key = keyOf(label) || null;
  const { rayon, isFood } = resolveRayon(label, product, body.rayon, body.isFood);
  const packages = body.packages ?? 1;
  const source: ShoppingItemSource = body.source ?? 'manual';

  return inTransaction(db, async (tx) => {
    const existing = await findMergeable(tx, householdId, listId, product, key);
    if (existing) {
      const merged = Math.min(PACKAGES_MAX, existing.packages + packages);
      const price = product ? linePrice(product, merged) : { priceCents: existing.price_cents, estimatedCents: existing.price_cents == null ? null : existing.price_cents * merged };
      await tx.exec(
        `UPDATE shopping_items SET packages = $3, price_cents = $4, estimated_cents = $5,
                quantity_text = coalesce($6, quantity_text), note = coalesce($7, note), updated_at = now()
          WHERE id = $1 AND household_id = $2`,
        [existing.id, householdId, merged, price.priceCents, price.estimatedCents, body.quantityText ?? null, body.note ?? null],
      );
      return { item: await loadItemDto(tx, householdId, existing.id), created: false };
    }
    const price = linePrice(product, packages);
    const id = await insertItem(
      tx,
      householdId,
      listId,
      {
        productId: product?.id ?? null,
        label,
        ingredientKey: key,
        quantityText: body.quantityText ?? null,
        packages,
        ...price,
        rayon,
        isFood,
        source,
        note: body.note ?? null,
      },
      await nextPosition(tx, listId),
    );
    await tx.exec('UPDATE shopping_lists SET updated_at = now() WHERE id = $1', [listId]);
    return { item: await loadItemDto(tx, householdId, id), created: true };
  });
}

/** PATCH /shopping/items/:id */
export async function updateItem(db: Queryable, householdId: Uuid, itemId: Uuid, body: UpdateItemParsed): Promise<ShoppingItemDto> {
  const row = await db.one<ItemRow>(`SELECT ${ITEM_COLUMNS} FROM shopping_items WHERE id = $1 AND household_id = $2`, [itemId, householdId], 'Article introuvable.');
  const oldProduct = row.product_id != null ? ((await getProductSummaries(db, householdId, [row.product_id])).get(row.product_id) ?? null) : null;
  let product = oldProduct;
  let productChanged = false;
  if (body.productId !== undefined) {
    product = await productOrNull(db, householdId, body.productId);
    productChanged = (product?.id ?? null) !== row.product_id;
  }

  const next = { ...row };
  if (body.checked !== undefined) {
    next.checked = body.checked;
    next.checked_at = body.checked ? (row.checked ? row.checked_at : new Date().toISOString()) : null;
  }
  if (body.label !== undefined) {
    next.label = capitalize(body.label);
    if (row.source !== 'menu') next.ingredient_key = keyOf(next.label) || null;
  }
  if (body.note !== undefined) next.note = body.note;

  if (productChanged) {
    next.product_id = product?.id ?? null;
    // Libellé repris du produit précédent : il suit le nouveau produit.
    if (body.label === undefined && oldProduct && row.label.toLocaleLowerCase('fr-FR') === oldProduct.label.toLocaleLowerCase('fr-FR') && product) {
      next.label = product.label;
    }
    if (product && body.rayon === undefined) {
      next.rayon = rayonCode(product.rayon);
      if (body.isFood === undefined) next.is_food = product.isFood;
    }
  }
  if (body.rayon !== undefined) {
    next.rayon = body.rayon;
    if (body.isFood === undefined) next.is_food = RAYON_BY_CODE.get(body.rayon)?.isFood ?? next.is_food;
  }
  if (body.isFood !== undefined) next.is_food = body.isFood;

  // Paquets : choix explicite, sinon recalculés pour une ligne « menu » dont le produit change.
  if (body.packages !== undefined) next.packages = body.packages;
  else if (productChanged && row.source === 'menu' && row.needed_qty != null && row.base_unit) {
    next.packages = finalizeLine({
      label: next.label,
      product,
      neededQty: Number(row.needed_qty),
      baseUnit: row.base_unit,
      displayUnit: null,
      gramsPerPiece: effectiveGramsPerPiece(row.ingredient_key ? gramsPerPieceFor(row.ingredient_key) : null, product),
      pantryQty: null,
    }).packages;
  }

  if (body.quantityText !== undefined) {
    next.quantity_text = body.quantityText;
    if (row.source === 'menu') next.need_text = null;
  } else if (row.source === 'menu' && next.need_text && (next.packages !== row.packages || productChanged)) {
    next.quantity_text = composeQuantityText(packagesText(next.packages, product, packFor(product, null, next.base_unit)), next.need_text);
  }

  // Prix recalculé seulement si le produit ou les paquets changent (une liste terminée garde ses prix).
  if (productChanged || next.packages !== row.packages) {
    if (product) {
      const p = linePrice(product, next.packages);
      next.price_cents = p.priceCents;
      next.estimated_cents = p.estimatedCents;
    } else if (productChanged) {
      next.price_cents = null;
      next.estimated_cents = null;
    } else if (next.price_cents != null) {
      next.estimated_cents = next.price_cents * next.packages;
    }
  }

  await db.exec(
    `UPDATE shopping_items SET checked = $3, checked_at = $4, label = $5, ingredient_key = $6, note = $7, product_id = $8, rayon = $9,
            is_food = $10, packages = $11, quantity_text = $12, need_text = $13, price_cents = $14, estimated_cents = $15, updated_at = now()
      WHERE id = $1 AND household_id = $2`,
    [
      itemId,
      householdId,
      next.checked,
      next.checked_at,
      next.label,
      next.ingredient_key,
      next.note,
      next.product_id,
      next.rayon,
      next.is_food,
      next.packages,
      next.quantity_text,
      next.need_text,
      next.price_cents,
      next.estimated_cents,
    ],
  );

  // Produit choisi pour un ingrédient du menu : mémorisé (recettes, prochaines listes).
  const remember = body.rememberProduct ?? row.source === 'menu';
  if (productChanged && product && remember && row.ingredient_key) {
    await setIngredientLink(db, householdId, row.ingredient_key, product.id);
  }
  return loadItemDto(db, householdId, itemId);
}

/** DELETE /shopping/items/:id */
export async function deleteItem(db: Queryable, householdId: Uuid, itemId: Uuid): Promise<void> {
  const n = await db.exec('DELETE FROM shopping_items WHERE id = $1 AND household_id = $2', [itemId, householdId]);
  if (!n) throw notFound('Article introuvable.');
}

// =============================================================================
// Génération depuis le menu
// =============================================================================

/** Placard disponible (DLC dépassées exclues, DDM conservées), date la plus proche d'abord. */
export async function loadPantryStock(db: Queryable, householdId: Uuid, today: IsoDate = todayParis()): Promise<PantryStock[]> {
  const rows = await db.many<{ id: Uuid; label: string; ingredient_key: string | null; product_id: number | null; quantity_base: number | null; base_unit: BaseUnit | null }>(
    `SELECT id, label, ingredient_key, product_id, quantity_base, base_unit FROM pantry_items
      WHERE household_id = $1 AND status = 'available'
        AND NOT (expiry_date IS NOT NULL AND expiry_date < $2::date AND coalesce(expiry_kind, 'dlc') = 'dlc')
      ORDER BY expiry_date ASC NULLS LAST, created_at`,
    [householdId, today],
  );
  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    ingredientKey: r.ingredient_key || keyOf(r.label) || null,
    productId: r.product_id == null ? null : Number(r.product_id),
    quantityBase: r.quantity_base == null ? null : Number(r.quantity_base),
    baseUnit: r.base_unit,
  }));
}

/** Clé d'une ligne existante (lignes antérieures sans line_key). */
function rowLineKey(r: ItemRow): string {
  return r.line_key ?? `${r.product_id != null ? `p:${r.product_id}` : `k:${r.ingredient_key ?? ''}`}|${r.base_unit ?? '-'}`;
}

/** Un article récurrent est-il dû pour la semaine `weekStart` ? */
export function isRecurringDue(r: { active: boolean; every_n_weeks: number; last_added_week: IsoDate | null }, weekStart: IsoDate): boolean {
  if (!r.active) return false;
  if (!r.last_added_week) return true;
  return daysBetween(mondayOf(r.last_added_week), mondayOf(weekStart)) >= r.every_n_weeks * 7;
}

/** Semaine (lundi) du prochain ajout d'un article récurrent, null s'il est désactivé. */
export function nextDueWeek(r: { active: boolean; every_n_weeks: number; last_added_week: IsoDate | null }, today: IsoDate = todayParis()): IsoDate | null {
  if (!r.active) return null;
  const current = mondayOf(today);
  if (!r.last_added_week) return current;
  const due = addDays(mondayOf(r.last_added_week), r.every_n_weeks * 7);
  return due > current ? due : current;
}

function lineToNewItem(line: ConsolidatedLine): NewItem {
  return {
    productId: line.product?.id ?? null,
    label: line.label,
    ingredientKey: line.ingredientKey || null,
    neededQty: line.neededQty,
    baseUnit: line.baseUnit,
    quantityText: composeQuantityText(packagesText(line.packages, line.product, packFor(line.product, line.displayUnit, line.baseUnit)), line.needText),
    needText: line.needText,
    packages: line.packages,
    priceCents: line.priceCents,
    estimatedCents: line.estimatedCents,
    rayon: line.rayon,
    isFood: line.isFood,
    source: 'menu',
    mealIds: line.mealIds,
    lineKey: line.lineKey,
  };
}

async function updateMenuRow(db: Queryable, householdId: Uuid, rowId: Uuid, it: NewItem): Promise<void> {
  await db.exec(
    `UPDATE shopping_items SET product_id = $3, label = $4, ingredient_key = $5, needed_qty = $6, base_unit = $7, quantity_text = $8,
            need_text = $9, packages = $10, price_cents = $11, estimated_cents = $12, rayon = $13, is_food = $14, meal_ids = $15::uuid[],
            line_key = $16, updated_at = now()
      WHERE id = $1 AND household_id = $2`,
    [
      rowId,
      householdId,
      it.productId,
      it.label,
      it.ingredientKey,
      it.neededQty ?? null,
      it.baseUnit ?? null,
      it.quantityText,
      it.needText ?? null,
      it.packages,
      it.priceCents,
      it.estimatedCents,
      it.rayon,
      it.isFood,
      it.mealIds ?? [],
      it.lineKey ?? null,
    ],
  );
}

/**
 * POST /shopping/lists/from-week/:start — liste active générée depuis le menu de la semaine :
 * repas prévus avec une recette (à venir, sauf includePastMeals), ingrédients à l'échelle des
 * portions, consolidés (consolidate.ts). Les lignes « menu » sont remplacées en conservant l'état
 * coché des lignes de même clé (les lignes cochées disparues du menu restent : déjà achetées) ;
 * les lignes manuelles, récurrentes et « manque » ne sont pas touchées. Articles récurrents dus
 * ajoutés. Événement `list_generated`.
 */
export async function generateFromWeek(
  db: Db,
  householdId: Uuid,
  userId: Uuid | null,
  date: IsoDate,
  body: GenerateListParsed,
  today: IsoDate = todayParis(),
): Promise<ShoppingListDetail> {
  const { week, household } = await ensureWeek(db, householdId, date, { today });
  const build = await buildWeek(db, householdId, week, household);
  const eligible = build.meals.filter(
    (m) => m.status === 'planned' && m.kind === 'recipe' && m.recipe != null && m.servings > 0 && (body.includePastMeals === true || m.date >= today),
  );
  const scaled = await getScaledIngredientsBatch(
    db,
    householdId,
    eligible.map((m) => ({ recipeId: (m.recipe as NonNullable<typeof m.recipe>).id, servings: m.servings })),
  );
  const meals: ConsolidateMeal[] = eligible.map((m, i) => ({ mealId: m.id, date: m.date, slot: m.slot, title: m.title ?? m.recipe?.title ?? 'Repas', ingredients: scaled[i] ?? [] }));
  const pantry = body.subtractPantry === false ? null : await loadPantryStock(db, householdId, today);
  const result = consolidateShopping(meals, { pantry, includeStaples: body.includeStaples === true, includeOptional: body.includeOptional === true });
  const replace = body.replaceMenuItems !== false;

  const listId = await inTransaction(db, async (tx) => {
    const id = await getOrCreateActiveList(tx, householdId, today);
    const list = await tx.one<{ id: Uuid; title: string }>('SELECT id, title FROM shopping_lists WHERE id = $1 AND household_id = $2 FOR UPDATE', [id, householdId]);
    const existing = await loadItems(tx, householdId, id, true);
    let position = existing.reduce((m, r) => Math.max(m, r.position), -1) + 1;
    const menuRows = existing.filter((r) => r.source === 'menu');
    const used = new Set<Uuid>();
    let keptChecked = 0;

    for (const line of result.lines) {
      const it = lineToNewItem(line);
      if (replace) {
        const match =
          menuRows.find((r) => !used.has(r.id) && rowLineKey(r) === line.lineKey) ??
          menuRows.find((r) => !used.has(r.id) && r.ingredient_key != null && line.ingredientKeys.includes(r.ingredient_key) && (r.base_unit ?? null) === (line.baseUnit ?? null));
        if (match) {
          used.add(match.id);
          if (match.checked) keptChecked++;
          await updateMenuRow(tx, householdId, match.id, it);
          continue;
        }
      } else {
        const match = menuRows.find((r) => !used.has(r.id) && !r.checked && rowLineKey(r) === line.lineKey);
        if (match) {
          used.add(match.id);
          const sameUnit = (match.base_unit ?? null) === (line.baseUnit ?? null);
          const needed = sameUnit ? addNeeds(match.needed_qty == null ? null : Number(match.needed_qty), line.neededQty) : line.neededQty;
          const fin = finalizeLine({ ...line, neededQty: needed, pantryQty: null });
          const mealIds = [...new Set([...(match.meal_ids ?? []), ...line.mealIds])];
          await updateMenuRow(tx, householdId, match.id, {
            ...it,
            label: match.label,
            neededQty: needed,
            packages: fin.packages,
            priceCents: fin.priceCents,
            estimatedCents: fin.estimatedCents,
            needText: fin.needText,
            quantityText: fin.quantityText,
            mealIds,
          });
          continue;
        }
      }
      await insertItem(tx, householdId, id, it, position++);
    }

    if (replace) {
      for (const r of menuRows) {
        if (used.has(r.id)) continue;
        if (r.checked) {
          keptChecked++;
          continue;
        }
        await tx.exec('DELETE FROM shopping_items WHERE id = $1 AND household_id = $2', [r.id, householdId]);
      }
    }

    // Articles récurrents dus pour cette semaine.
    const recurringAdded: string[] = [];
    if (body.includeRecurring !== false) {
      const recs = await tx.many<RecurringRow>(`SELECT ${RECURRING_COLUMNS} FROM recurring_items WHERE household_id = $1 AND active ORDER BY created_at FOR UPDATE`, [householdId]);
      const due = recs.filter((r) => isRecurringDue(r, week.start_date));
      if (due.length) {
        const products = await getProductSummaries(
          tx,
          householdId,
          due.map((r) => r.product_id).filter((x): x is number => x != null),
        );
        const present = new Set(existing.map((r) => r.recurring_item_id).filter((x): x is Uuid => !!x));
        for (const r of due) {
          if (!present.has(r.id)) {
            const product = r.product_id != null ? (products.get(r.product_id) ?? null) : null;
            const price = linePrice(product, r.packages);
            await insertItem(
              tx,
              householdId,
              id,
              {
                productId: product?.id ?? null,
                label: r.label,
                ingredientKey: keyOf(r.label) || null,
                quantityText: null,
                packages: r.packages,
                ...price,
                rayon: rayonCode(r.rayon),
                isFood: r.is_food,
                source: 'recurring',
                recurringItemId: r.id,
              },
              position++,
            );
            recurringAdded.push(r.label);
          }
          await tx.exec(
            `UPDATE recurring_items SET last_added_week = GREATEST(coalesce(last_added_week, $3::date), $3::date) WHERE id = $1 AND household_id = $2`,
            [r.id, householdId, week.start_date],
          );
        }
      }
    }

    const counts = await tx.one<{ items: number; menu: number; estimated: number }>(
      `SELECT count(*)::int AS items, count(*) FILTER (WHERE source = 'menu')::int AS menu, coalesce(sum(estimated_cents), 0)::bigint AS estimated
         FROM shopping_items WHERE list_id = $1 AND household_id = $2`,
      [id, householdId],
    );
    const pantrySeen = new Set<string>();
    const info: ShoppingGenerationInfo = {
      weekStart: week.start_date,
      generatedAt: new Date().toISOString(),
      mealCount: eligible.length,
      menuItemCount: counts.menu,
      keptCheckedCount: keptChecked,
      recurringAdded,
      skippedStaples: result.skippedStaples,
      skippedOptional: result.skippedOptional,
      pantry: result.pantry
        .filter((p) => {
          const k = `${p.label}|${p.pantryLabel}`;
          if (pantrySeen.has(k)) return false;
          pantrySeen.add(k);
          return true;
        })
        .map((p) => ({ label: p.label, pantryLabel: p.pantryLabel, fully: p.fully })),
    };
    const title = AUTO_TITLE.test(list.title) ? weekListTitle(week.start_date) : list.title;
    await tx.exec(
      `UPDATE shopping_lists SET week_id = $3, title = $4, generated_at = $5::timestamptz, generation_info = $6::jsonb, updated_at = now()
        WHERE id = $1 AND household_id = $2`,
      [id, householdId, week.id, title, info.generatedAt, JSON.stringify(info)],
    );
    await logEvent(tx, {
      householdId,
      userId,
      type: 'list_generated',
      payload: {
        listId: id,
        weekStart: week.start_date,
        itemCount: counts.items,
        menuItemCount: counts.menu,
        mealCount: eligible.length,
        estimatedCents: Number(counts.estimated),
        recurringAdded: recurringAdded.length,
        pantryCovered: info.pantry.filter((p) => p.fully).length,
      },
    });
    return id;
  });
  return getListDetail(db, householdId, listId);
}

// =============================================================================
// Fin des courses
// =============================================================================

const FRIDGE_RAYONS: RayonCode[] = ['cremerie', 'fromage', 'boucherie', 'poissonnerie', 'charcuterie_traiteur'];

/** Emplacement d'un article acheté : surgelés au congélateur, frais au frigo, le reste au placard. */
export function pantryLocationFor(rayon: RayonCode, label: string): PantryLocation {
  if (rayon === 'surgeles') return 'congelateur';
  if (FRIDGE_RAYONS.includes(rayon)) return 'frigo';
  if (rayon === 'fruits_legumes') return guessLocation(label);
  return 'placard';
}

/** Quantité achetée d'une ligne (paquets × contenance), en unité lisible ; null si inconnue. */
export function purchasedQuantity(
  item: Pick<ItemRow, 'packages' | 'needed_qty' | 'base_unit'>,
  product: ProductSummary | null,
): { quantity: number; unit: UnitCode } | null {
  let qty: number | null = null;
  let unit: BaseUnit | null = null;
  if (product?.packQty && product.packUnit) {
    qty = item.packages * product.packQty;
    unit = product.packUnit;
  } else if (item.needed_qty != null && item.base_unit) {
    qty = Number(item.needed_qty);
    unit = item.base_unit;
  } else if (item.packages > 1) {
    qty = item.packages;
    unit = 'piece';
  }
  if (qty == null || !unit || !(qty > 0)) return null;
  if (unit === 'g' && qty >= 1000) return { quantity: Math.min(100_000, round(qty / 1000, 3)), unit: 'kg' };
  if (unit === 'ml' && qty >= 1000) return { quantity: Math.min(100_000, round(qty / 1000, 3)), unit: 'l' };
  return { quantity: Math.min(100_000, round(qty, 3)), unit };
}

/**
 * POST /shopping/lists/:id/complete — liste terminée (`done`, `completed_at`) ; dépense créée si
 * `actualTotalCents` (rattachée à la semaine de la liste) ; articles alimentaires cochés au placard
 * si `moveToPantry` (`addedVia: 'shopping'`) ; non cochés reportés sur une nouvelle liste active si
 * `carryOverUnchecked`. Événement `list_completed`. La prochaine liste active est créée à la demande.
 */
export async function completeList(
  db: Db,
  householdId: Uuid,
  userId: Uuid | null,
  listId: Uuid,
  body: CompleteListParsed,
  today: IsoDate = todayParis(),
): Promise<ShoppingListDetail> {
  const list = await loadListRow(db, householdId, listId);
  if (list.status !== 'active') throw conflict('Cette liste de courses est déjà terminée.');

  const completion = await db.tx(async (tx) => {
    const done = await tx.maybeOne<{ id: Uuid }>(
      `UPDATE shopping_lists SET status = 'done', completed_at = now(), updated_at = now()
        WHERE id = $1 AND household_id = $2 AND status = 'active' RETURNING id`,
      [listId, householdId],
    );
    if (!done) throw conflict('Cette liste de courses est déjà terminée.');
    const items = await loadItems(tx, householdId, listId);

    let expenseId: Uuid | null = null;
    if (body.actualTotalCents != null) {
      const expense = await createExpense(tx, { householdId, userId }, { date: today, amountCents: body.actualTotalCents, listId }, { today });
      expenseId = expense.id;
    }

    let pantryItemsCreated = 0;
    if (body.moveToPantry === true) {
      const bought = items.filter((i) => i.checked && i.is_food);
      const products = await getProductSummaries(
        tx,
        householdId,
        bought.map((i) => i.product_id).filter((x): x is number => x != null),
      );
      const inputs: PantryItemInputParsed[] = bought.map((i) => {
        const product = i.product_id != null ? (products.get(i.product_id) ?? null) : null;
        const q = purchasedQuantity(i, product);
        return {
          label: i.label.slice(0, 120),
          productId: product?.id ?? null,
          quantity: q?.quantity ?? null,
          unit: q?.unit ?? null,
          location: pantryLocationFor(rayonCode(i.rayon), i.label),
          addedVia: 'shopping',
        };
      });
      for (let k = 0; k < inputs.length; k += 100) {
        const created = await createPantryItems(tx, householdId, userId, inputs.slice(k, k + 100), { defaultVia: 'shopping' });
        pantryItemsCreated += created.length;
      }
    }

    let carriedOver = 0;
    if (body.carryOverUnchecked === true) {
      const left = items.filter((i) => !i.checked);
      if (left.length) {
        const newId = await getOrCreateActiveList(tx, householdId, today);
        let position = 0;
        for (const i of left) {
          await insertItem(
            tx,
            householdId,
            newId,
            {
              productId: i.product_id,
              label: i.label,
              ingredientKey: i.ingredient_key,
              neededQty: i.needed_qty,
              baseUnit: i.base_unit,
              quantityText: i.quantity_text,
              needText: i.need_text,
              packages: i.packages,
              priceCents: i.price_cents,
              estimatedCents: i.estimated_cents,
              rayon: rayonCode(i.rayon),
              isFood: i.is_food,
              source: i.source,
              mealIds: i.meal_ids ?? [],
              note: i.note,
              lineKey: i.line_key,
              recurringItemId: i.recurring_item_id,
            },
            position++,
          );
          carriedOver++;
        }
        if (list.week_id) await tx.exec('UPDATE shopping_lists SET week_id = $2 WHERE id = $1', [newId, list.week_id]);
      }
    }

    const checked = items.filter((i) => i.checked);
    await logEvent(tx, {
      householdId,
      userId,
      type: 'list_completed',
      payload: {
        listId,
        weekStart: list.week_start,
        itemCount: items.length,
        checkedCount: checked.length,
        estimatedCents: items.reduce((s, i) => s + (i.estimated_cents ?? 0), 0),
        checkedEstimatedCents: checked.reduce((s, i) => s + (i.estimated_cents ?? 0), 0),
        actualTotalCents: body.actualTotalCents ?? null,
        expenseId,
        pantryCount: pantryItemsCreated,
        carriedOver,
      },
    });
    return { expenseId, pantryItemsCreated, carriedOver };
  });

  const detail = await getListDetail(db, householdId, listId);
  detail.completion = completion;
  return detail;
}

// =============================================================================
// « Il manque… »
// =============================================================================

/**
 * Produit pour un libellé : lien ingrédient → produit du foyer, sinon meilleur candidat du
 * catalogue (score ≥ 0,5) — pour un aliment, choix des recettes (`pickCandidate` : variantes et
 * exclusions écartées, le moins cher parmi les équivalents) ; pour le reste (lessive, piles…),
 * meilleur candidat non alimentaire. null si rien de sûr.
 */
export async function resolveProductForLabel(db: Queryable, householdId: Uuid, label: string): Promise<ProductSummary | null> {
  const key = keyOf(label);
  if (!key) return null;
  const link = await db.maybeOne<{ product_id: number }>(
    `SELECT l.product_id FROM ingredient_product_links l JOIN products p ON p.id = l.product_id
      WHERE l.household_id = $1 AND l.ingredient_key = $2 AND (p.household_id IS NULL OR p.household_id = $1)`,
    [householdId, key],
  );
  if (link) {
    const p = (await getProductSummaries(db, householdId, [Number(link.product_id)])).get(Number(link.product_id));
    if (p && p.available) return p;
  }
  const guess = rayonFromLabel(label);
  if (guess?.isFood !== false) {
    for (const text of [...new Set([searchTextForKey(key), label])]) {
      const chosen = pickCandidate(await findProductCandidates(db, householdId, text, { food: true, limit: 8 }), { key });
      if (chosen && chosen.score >= MISSING_MIN_SCORE) return chosen.product;
    }
    if (guess?.isFood) return null;
  }
  const [top] = await findProductCandidates(db, householdId, label, { food: guess ? false : undefined, limit: 1 });
  return top && top.score >= MISSING_MIN_SCORE ? top.product : null;
}

/**
 * POST /shopping/missing — « il manque… » : ajouté à la liste active (source 'missing', produit
 * rapproché si besoin ; pas de doublon avec une ligne non cochée hors menu), articles du placard
 * correspondants passés « utilisé », événement `item_missing`, et si `mealId` : remplacements
 * proposés (Gemini sinon table de remplacements) + autres recettes du foyer sans cet ingrédient.
 */
export async function reportMissing(
  db: Db,
  householdId: Uuid,
  userId: Uuid | null,
  body: ReportMissingParsed,
  opts: { gemini?: GeminiClient; today?: IsoDate } = {},
): Promise<ReportMissingResponse> {
  const today = opts.today ?? todayParis();
  if (body.mealId) await loadMealRow(db, householdId, body.mealId);
  const product = body.productId != null ? await productOrNull(db, householdId, body.productId) : await resolveProductForLabel(db, householdId, body.label ?? '');
  const label = capitalize(body.label ?? product?.label ?? '');
  const key = keyOf(label) || null;
  const listId = await getOrCreateActiveList(db, householdId, today);

  const { rayon, isFood } = resolveRayon(label, product);
  const { item, alreadyListed } = await db.tx(async (tx) => {
    const existing = await tx.maybeOne<ItemRow>(
      `SELECT ${ITEM_COLUMNS} FROM shopping_items
        WHERE list_id = $1 AND household_id = $2 AND NOT checked AND source <> 'menu'
          AND (($3::bigint IS NOT NULL AND product_id = $3::bigint) OR ($4::text IS NOT NULL AND ingredient_key = $4::text))
        ORDER BY position LIMIT 1`,
      [listId, householdId, product?.id ?? null, key],
    );
    if (existing) {
      if (body.note && !existing.note) await tx.exec('UPDATE shopping_items SET note = $3, updated_at = now() WHERE id = $1 AND household_id = $2', [existing.id, householdId, body.note]);
      return { item: existing.id, alreadyListed: true };
    }
    const id = await insertItem(
      tx,
      householdId,
      listId,
      {
        productId: product?.id ?? null,
        label,
        ingredientKey: key,
        quantityText: null,
        packages: 1,
        ...linePrice(product, 1),
        rayon,
        isFood,
        source: 'missing',
        note: body.note ?? null,
      },
      await nextPosition(tx, listId),
    );
    return { item: id, alreadyListed: false };
  });

  // Il n'y en a plus : les articles correspondants du placard passent « utilisé ».
  const pantryRows = await db.many<{ id: Uuid }>(
    `SELECT id FROM pantry_items
      WHERE household_id = $1 AND status = 'available'
        AND (($2::bigint IS NOT NULL AND product_id = $2::bigint) OR ($3::text IS NOT NULL AND ingredient_key = $3::text))
      ORDER BY expiry_date ASC NULLS LAST, created_at`,
    [householdId, product?.id ?? null, key],
  );
  const pantryItemsUsed: PantryItemDto[] = [];
  for (const p of pantryRows) pantryItemsUsed.push(await updatePantryItem(db, householdId, userId, p.id, { status: 'used' }));

  await logEvent(db, {
    householdId,
    userId,
    type: 'item_missing',
    payload: {
      label,
      itemId: item,
      listId,
      productId: product?.id ?? null,
      mealId: body.mealId ?? null,
      alreadyListed,
      pantryItemIds: pantryItemsUsed.map((p) => p.id),
    },
  });

  // Remplacements : seulement pour un ingrédient (pas pour la lessive en pleine recette).
  const suggestions =
    body.mealId && isFood
      ? await buildMissingSuggestions(db, householdId, body.mealId, { label, key: key ?? '', product }, { gemini: opts.gemini })
      : { suggestions: [], source: null };

  return {
    item: await loadItemDto(db, householdId, item),
    suggestions: suggestions.suggestions,
    alreadyListed,
    pantryItemsUsed,
    suggestionsSource: suggestions.source,
  };
}

// =============================================================================
// Articles récurrents
// =============================================================================

function mapRecurring(r: RecurringRow, product: ProductSummary | null, today: IsoDate): RecurringItemDto {
  return {
    id: r.id,
    label: r.label,
    packages: r.packages,
    everyNWeeks: r.every_n_weeks,
    rayon: rayonCode(r.rayon),
    isFood: r.is_food,
    active: r.active,
    product,
    lastAddedWeek: r.last_added_week,
    nextDueWeek: nextDueWeek(r, today),
  };
}

async function recurringDtos(db: Queryable, householdId: Uuid, rows: RecurringRow[], today: IsoDate): Promise<RecurringItemDto[]> {
  const ids = rows.map((r) => r.product_id).filter((x): x is number => x != null);
  const products = ids.length ? await getProductSummaries(db, householdId, ids) : new Map<number, ProductSummary>();
  return rows.map((r) => mapRecurring(r, r.product_id != null ? (products.get(r.product_id) ?? null) : null, today));
}

async function loadRecurring(db: Queryable, householdId: Uuid, id: Uuid): Promise<RecurringRow> {
  return db.one<RecurringRow>(`SELECT ${RECURRING_COLUMNS} FROM recurring_items WHERE id = $1 AND household_id = $2`, [id, householdId], 'Article récurrent introuvable.');
}

/** GET /shopping/recurring — actifs d'abord, puis libellé. */
export async function listRecurring(db: Queryable, householdId: Uuid, today: IsoDate = todayParis()): Promise<RecurringItemDto[]> {
  const rows = await db.many<RecurringRow>(`SELECT ${RECURRING_COLUMNS} FROM recurring_items WHERE household_id = $1 ORDER BY active DESC, f_norm(label), created_at`, [
    householdId,
  ]);
  return recurringDtos(db, householdId, rows, today);
}

export async function createRecurring(db: Queryable, householdId: Uuid, body: RecurringInputParsed, today: IsoDate = todayParis()): Promise<RecurringItemDto> {
  const product = await productOrNull(db, householdId, body.productId);
  const label = capitalize(body.label ?? product?.label ?? '');
  const { rayon, isFood } = resolveRayon(label, product, body.rayon, body.isFood);
  const row = await db.one<RecurringRow>(
    `INSERT INTO recurring_items (household_id, product_id, label, packages, every_n_weeks, rayon, is_food, active)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING ${RECURRING_COLUMNS}`,
    [householdId, product?.id ?? null, label, body.packages ?? 1, body.everyNWeeks ?? 1, rayon, isFood, body.active ?? true],
  );
  return (await recurringDtos(db, householdId, [row], today))[0];
}

export async function updateRecurring(db: Queryable, householdId: Uuid, id: Uuid, patch: RecurringPatchParsed, today: IsoDate = todayParis()): Promise<RecurringItemDto> {
  const row = await loadRecurring(db, householdId, id);
  const next = { ...row };
  if (patch.productId !== undefined) {
    const product = await productOrNull(db, householdId, patch.productId);
    next.product_id = product?.id ?? null;
    if (product && patch.rayon === undefined) {
      next.rayon = rayonCode(product.rayon);
      if (patch.isFood === undefined) next.is_food = product.isFood;
    }
  }
  if (patch.label !== undefined) next.label = capitalize(patch.label);
  if (patch.packages !== undefined) next.packages = patch.packages;
  if (patch.everyNWeeks !== undefined) next.every_n_weeks = patch.everyNWeeks;
  if (patch.rayon !== undefined) {
    next.rayon = patch.rayon;
    if (patch.isFood === undefined) next.is_food = RAYON_BY_CODE.get(patch.rayon)?.isFood ?? next.is_food;
  }
  if (patch.isFood !== undefined) next.is_food = patch.isFood;
  if (patch.active !== undefined) next.active = patch.active;
  const updated = await db.one<RecurringRow>(
    `UPDATE recurring_items SET product_id = $3, label = $4, packages = $5, every_n_weeks = $6, rayon = $7, is_food = $8, active = $9
      WHERE id = $1 AND household_id = $2 RETURNING ${RECURRING_COLUMNS}`,
    [id, householdId, next.product_id, next.label, next.packages, next.every_n_weeks, next.rayon, next.is_food, next.active],
  );
  return (await recurringDtos(db, householdId, [updated], today))[0];
}

export async function deleteRecurring(db: Queryable, householdId: Uuid, id: Uuid): Promise<void> {
  const n = await db.exec('DELETE FROM recurring_items WHERE id = $1 AND household_id = $2', [id, householdId]);
  if (!n) throw notFound('Article récurrent introuvable.');
}
