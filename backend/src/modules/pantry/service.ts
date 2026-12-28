import { z } from 'zod';
import type { BaseUnit, IsoDate, PantryItemDto, PantryLocation, PantryStats, ProductSummary, UnitCode, Uuid } from '@shared/api-types';
import { Db, type Queryable } from '../../db/pool';
import { UNIT_CODES } from '../../domain/reference';
import { toBase } from '../../domain/units';
import { addDays, daysBetween, isIsoDate, todayParis } from '../../lib/dates';
import { badRequest, notFound } from '../../lib/errors';
import { logEvent } from '../../lib/events';
import { zIsoDate } from '../../lib/validate';
import { findProductCandidates, getProductSummaries } from '../catalog/service';
import { keyOf } from '../recipes/ingredients';
import { searchTextForKey } from '../recipes/matching';
import { defaultExpiryKind, guessLocation, LABEL_MAX, PANTRY_LOCATIONS } from './parse';

/**
 * Placard / frigo / congélateur avec DLC (ou DDM). Toutes les requêtes sont filtrées
 * sur le foyer ; un article d'un autre foyer répond 404.
 *
 * Réutilisable par les autres modules (semaine, courses, voix) :
 *   createPantryItems(db, householdId, userId, inputs)  -> PantryItemDto[] (+ événement pantry_added)
 *   listPantry(db, householdId, { status, location })    -> PantryItemDto[] (tri DLC croissante)
 *   listExpiring(db, householdId, days)                  -> PantryItemDto[] (disponibles, date ≤ aujourd'hui + days)
 *   availablePantryKeys(db, householdId)                 -> Map<ingredientKey, PantryItemDto[]>
 *   pantryKey(label)                                     -> clé d'ingrédient (identique aux recettes)
 */

// =============================================================================
// Validation
// =============================================================================

export const PANTRY_STATUSES = ['available', 'used', 'thrown'] as const;
export const ADDED_VIA = ['manual', 'voice', 'skipped_meal', 'shopping'] as const;
export const BULK_MAX = 100;
export const QUANTITY_MAX = 100_000;
/** Score minimal (0–1) pour associer automatiquement un produit du catalogue à un article. */
export const MIN_PRODUCT_SCORE = 0.55;

const zLabel = z
  .string({ invalid_type_error: 'texte attendu', required_error: 'obligatoire' })
  .transform((s) => s.replace(/\s+/g, ' ').trim())
  .pipe(z.string().min(1, 'libellé obligatoire').max(LABEL_MAX, `${LABEL_MAX} caractères maximum`));

const zQuantity = z
  .number({ invalid_type_error: 'nombre attendu' })
  .positive('quantité positive attendue')
  .max(QUANTITY_MAX, `quantité ${QUANTITY_MAX} maximum`)
  .transform((n) => Math.round(n * 1000) / 1000)
  .nullable();

const zExpiryDate = zIsoDate
  .refine((s) => isIsoDate(s), 'date inexistante')
  .refine((s) => {
    const y = Number(s.slice(0, 4));
    return y >= 2000 && y <= 2100;
  }, 'année entre 2000 et 2100 attendue')
  .nullable();

const itemShape = {
  label: zLabel,
  productId: z.number({ invalid_type_error: 'identifiant numérique attendu' }).int().positive().nullable().optional(),
  quantity: zQuantity.optional(),
  unit: z.enum(UNIT_CODES, { errorMap: () => ({ message: 'unité inconnue' }) }).nullable().optional(),
  location: z.enum(PANTRY_LOCATIONS, { errorMap: () => ({ message: 'frigo, congelateur ou placard attendu' }) }).optional(),
  expiryDate: zExpiryDate.optional(),
  expiryKind: z.enum(['dlc', 'ddm'], { errorMap: () => ({ message: 'dlc ou ddm attendu' }) }).nullable().optional(),
  addedVia: z.enum(ADDED_VIA, { errorMap: () => ({ message: 'origine inconnue' }) }).optional(),
  /** Information de POST /pantry/parse renvoyée telle quelle par le front : ignorée. */
  dateText: z.string().max(500).nullable().optional(),
};

export const PantryItemInputSchema = z.object(itemShape).strict();
export type PantryItemInputParsed = z.infer<typeof PantryItemInputSchema>;

export const PantryBulkSchema = z
  .object({
    items: z.array(PantryItemInputSchema, { invalid_type_error: 'liste attendue', required_error: 'obligatoire' }).min(1, 'au moins un article').max(BULK_MAX, `${BULK_MAX} articles maximum`),
  })
  .strict();

export const PantryPatchSchema = z
  .object({
    ...itemShape,
    label: zLabel.optional(),
    status: z.enum(PANTRY_STATUSES, { errorMap: () => ({ message: 'available, used ou thrown attendu' }) }).optional(),
  })
  .strict();
export type PantryPatchParsed = z.infer<typeof PantryPatchSchema>;

export const PantryListQuerySchema = z.object({
  status: z.enum([...PANTRY_STATUSES, 'all'], { errorMap: () => ({ message: 'available, used, thrown ou all attendu' }) }).optional(),
  location: z.enum(PANTRY_LOCATIONS, { errorMap: () => ({ message: 'frigo, congelateur ou placard attendu' }) }).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

export const PantryExpiringQuerySchema = z.object({
  days: z.coerce.number({ invalid_type_error: 'nombre de jours attendu' }).int('nombre entier attendu').min(0, '0 minimum').max(60, '60 maximum').optional(),
});

export const PantryStatsQuerySchema = z
  .object({ from: zIsoDate.optional(), to: zIsoDate.optional() })
  .refine((q) => !q.from || isIsoDate(q.from), { message: 'date de début inexistante', path: ['from'] })
  .refine((q) => !q.to || isIsoDate(q.to), { message: 'date de fin inexistante', path: ['to'] })
  .refine((q) => !q.from || !q.to || q.from <= q.to, { message: 'la date de fin précède la date de début', path: ['to'] });

// =============================================================================
// Lignes SQL -> DTO
// =============================================================================

interface PantryRow {
  id: Uuid;
  product_id: number | null;
  ingredient_key: string | null;
  label: string;
  quantity: number | null;
  unit: UnitCode | null;
  quantity_base: number | null;
  base_unit: BaseUnit | null;
  location: PantryLocation;
  expiry_date: IsoDate | null;
  expiry_kind: 'dlc' | 'ddm' | null;
  added_via: PantryItemDto['addedVia'];
  status: PantryItemDto['status'];
  consumed_at: string | null;
  created_at: string;
  updated_at: string;
}

const COLUMNS = `id, product_id, ingredient_key, label, quantity, unit, quantity_base, base_unit, location,
  expiry_date, expiry_kind, added_via, status, consumed_at, created_at, updated_at`;

/** Clé d'ingrédient d'un libellé (même règle que les recettes : « Œufs frais » -> « oeuf frais »). */
export function pantryKey(label: string): string | null {
  const key = keyOf(label);
  return key || null;
}

export function mapPantryItem(row: PantryRow, product: ProductSummary | null, today: IsoDate = todayParis()): PantryItemDto {
  return {
    id: row.id,
    label: row.label,
    product,
    ingredientKey: row.ingredient_key,
    quantity: row.quantity == null ? null : Number(row.quantity),
    unit: row.unit,
    location: row.location,
    expiryDate: row.expiry_date,
    expiryKind: row.expiry_kind,
    daysLeft: row.expiry_date ? daysBetween(today, row.expiry_date) : null,
    addedVia: row.added_via,
    status: row.status,
    createdAt: row.created_at,
    quantityBase: row.quantity_base == null ? null : Number(row.quantity_base),
    baseUnit: row.base_unit,
    consumedAt: row.consumed_at,
    updatedAt: row.updated_at,
  };
}

async function toDtos(db: Queryable, householdId: Uuid, rows: PantryRow[]): Promise<PantryItemDto[]> {
  const ids = rows.map((r) => r.product_id).filter((x): x is number => x != null).map(Number);
  const products = ids.length ? await getProductSummaries(db, householdId, ids) : new Map<number, ProductSummary>();
  const today = todayParis();
  return rows.map((r) => mapPantryItem(r, r.product_id != null ? (products.get(Number(r.product_id)) ?? null) : null, today));
}

// =============================================================================
// Rapprochement produit
// =============================================================================

/**
 * Produit du catalogue pour un article : lien ingrédient → produit déjà choisi pour le foyer
 * (par lui ou par Gemini, dans les recettes), sinon meilleur candidat du catalogue alimentaire
 * s'il est assez sûr (score ≥ MIN_PRODUCT_SCORE) ; null sinon.
 */
export async function matchPantryProduct(db: Queryable, householdId: Uuid, key: string | null): Promise<number | null> {
  if (!key) return null;
  const link = await db.maybeOne<{ product_id: number }>(
    `SELECT l.product_id FROM ingredient_product_links l
       JOIN products p ON p.id = l.product_id
      WHERE l.household_id = $1 AND l.ingredient_key = $2
        AND (p.household_id IS NULL OR p.household_id = $1)
        AND (l.confirmed OR l.source IN ('user', 'gemini'))`,
    [householdId, key],
  );
  if (link) return Number(link.product_id);
  // Libellé tel quel (« jambon blanc ») et terme de recherche des recettes (« pâtes » -> « spaghetti ») : le plus sûr gagne.
  const texts = [...new Set([key, searchTextForKey(key)])];
  let best: { id: number; score: number } | null = null;
  for (const text of texts) {
    const [top] = await findProductCandidates(db, householdId, text, { food: true, limit: 1 });
    if (top && (!best || top.score > best.score)) best = { id: top.product.id, score: top.score };
  }
  return best && best.score >= MIN_PRODUCT_SCORE ? best.id : null;
}

/** Vérifie qu'un produit est visible par le foyer (404 sinon). */
async function assertVisibleProduct(db: Queryable, householdId: Uuid, productId: number): Promise<void> {
  const map = await getProductSummaries(db, householdId, [productId]);
  if (!map.has(productId)) throw notFound('Produit introuvable.');
}

// =============================================================================
// Préparation d'une ligne
// =============================================================================

interface PreparedItem {
  label: string;
  key: string | null;
  productId: number | null | undefined;
  quantity: number | null;
  unit: UnitCode | null;
  quantityBase: number | null;
  baseUnit: BaseUnit | null;
  location: PantryLocation;
  expiryDate: IsoDate | null;
  expiryKind: 'dlc' | 'ddm' | null;
  addedVia: PantryItemDto['addedVia'];
}

function baseOf(quantity: number | null, unit: UnitCode | null): { quantityBase: number | null; baseUnit: BaseUnit | null } {
  if (quantity == null) return { quantityBase: null, baseUnit: null };
  const b = toBase(quantity, unit ?? 'piece');
  return b ? { quantityBase: b.qty, baseUnit: b.unit } : { quantityBase: null, baseUnit: null };
}

function prepare(input: PantryItemInputParsed, defaultVia: PantryItemDto['addedVia']): PreparedItem {
  const quantity = input.quantity ?? null;
  const unit = quantity != null ? (input.unit ?? 'piece') : null;
  const location = input.location ?? guessLocation(input.label);
  const expiryDate = input.expiryDate ?? null;
  return {
    label: input.label,
    key: pantryKey(input.label),
    productId: input.productId,
    quantity,
    unit,
    ...baseOf(quantity, unit),
    location,
    expiryDate,
    expiryKind: expiryDate ? (input.expiryKind ?? defaultExpiryKind(location)) : null,
    addedVia: input.addedVia ?? defaultVia,
  };
}

// =============================================================================
// Lecture
// =============================================================================

export async function listPantry(
  db: Queryable,
  householdId: Uuid,
  opts: { status?: (typeof PANTRY_STATUSES)[number] | 'all'; location?: PantryLocation; limit?: number } = {},
): Promise<PantryItemDto[]> {
  const params: unknown[] = [householdId];
  const where = ['household_id = $1'];
  const status = opts.status ?? 'available';
  if (status !== 'all') {
    params.push(status);
    where.push(`status = $${params.length}`);
  }
  if (opts.location) {
    params.push(opts.location);
    where.push(`location = $${params.length}`);
  }
  params.push(opts.limit ?? (status === 'available' ? 500 : 200));
  // Disponibles : date limite la plus proche d'abord ; historique : plus récents d'abord.
  const order =
    status === 'available'
      ? 'expiry_date ASC NULLS LAST, f_norm(label), created_at DESC'
      : "(status = 'available') DESC, consumed_at DESC NULLS LAST, expiry_date ASC NULLS LAST, created_at DESC";
  const rows = await db.many<PantryRow>(`SELECT ${COLUMNS} FROM pantry_items WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT $${params.length}`, params);
  return toDtos(db, householdId, rows);
}

/** Articles disponibles dont la date limite est dans `days` jours au plus (dépassées comprises). */
export async function listExpiring(db: Queryable, householdId: Uuid, days = 3): Promise<PantryItemDto[]> {
  const limit = addDays(todayParis(), Math.max(0, Math.min(60, Math.trunc(days))));
  const rows = await db.many<PantryRow>(
    `SELECT ${COLUMNS} FROM pantry_items
      WHERE household_id = $1 AND status = 'available' AND expiry_date IS NOT NULL AND expiry_date <= $2::date
      ORDER BY expiry_date ASC, f_norm(label)`,
    [householdId, limit],
  );
  return toDtos(db, householdId, rows);
}

export async function getPantryItem(db: Queryable, householdId: Uuid, id: Uuid): Promise<PantryItemDto> {
  const row = await db.one<PantryRow>(`SELECT ${COLUMNS} FROM pantry_items WHERE id = $1 AND household_id = $2`, [id, householdId], 'Article introuvable.');
  return (await toDtos(db, householdId, [row]))[0];
}

/** Articles disponibles regroupés par clé d'ingrédient (déduction de la liste de courses, planning). */
export async function availablePantryKeys(db: Queryable, householdId: Uuid): Promise<Map<string, PantryItemDto[]>> {
  const items = await listPantry(db, householdId, { status: 'available' });
  const map = new Map<string, PantryItemDto[]>();
  for (const it of items) {
    if (!it.ingredientKey) continue;
    const list = map.get(it.ingredientKey) ?? [];
    list.push(it);
    map.set(it.ingredientKey, list);
  }
  return map;
}

// =============================================================================
// Écriture
// =============================================================================

/**
 * Ajoute des articles (une transaction) et journalise un événement `pantry_added`.
 * `productId` absent : rapprochement automatique ; `null` : aucun produit.
 * `db` peut être une transaction en cours (ex. repas annulé dont les ingrédients vont au placard).
 */
export async function createPantryItems(
  db: Queryable,
  householdId: Uuid,
  userId: Uuid | null,
  inputs: PantryItemInputParsed[],
  opts: { defaultVia?: PantryItemDto['addedVia'] } = {},
): Promise<PantryItemDto[]> {
  if (!inputs.length) return [];
  if (inputs.length > BULK_MAX) throw badRequest(`${BULK_MAX} articles maximum par envoi.`);
  const prepared = inputs.map((i) => prepare(i, opts.defaultVia ?? 'manual'));

  // Produits : vérification des choix explicites, rapprochement pour les autres (hors transaction).
  const explicit = [...new Set(prepared.map((p) => p.productId).filter((x): x is number => typeof x === 'number'))];
  if (explicit.length) {
    const visible = await getProductSummaries(db, householdId, explicit);
    for (const id of explicit) if (!visible.has(id)) throw notFound('Produit introuvable.');
  }
  const matchCache = new Map<string, number | null>();
  for (const p of prepared) {
    if (p.productId !== undefined) continue;
    const cacheKey = p.key ?? '';
    if (!matchCache.has(cacheKey)) matchCache.set(cacheKey, await matchPantryProduct(db, householdId, p.key));
    p.productId = matchCache.get(cacheKey) ?? null;
  }

  const inTransaction = <T>(fn: (q: Queryable) => Promise<T>): Promise<T> => (db instanceof Db ? db.tx(fn) : fn(db));
  const rows = await inTransaction(async (tx) => {
    const out: PantryRow[] = [];
    for (const p of prepared) {
      out.push(
        await tx.one<PantryRow>(
          `INSERT INTO pantry_items (household_id, product_id, ingredient_key, label, quantity, unit, quantity_base, base_unit,
                                     location, expiry_date, expiry_kind, added_via)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
           RETURNING ${COLUMNS}`,
          [householdId, p.productId ?? null, p.key, p.label, p.quantity, p.unit, p.quantityBase, p.baseUnit, p.location, p.expiryDate, p.expiryKind, p.addedVia],
        ),
      );
    }
    await logEvent(tx, {
      householdId,
      userId,
      type: 'pantry_added',
      payload: {
        count: out.length,
        via: [...new Set(out.map((r) => r.added_via))],
        items: out.slice(0, 20).map((r) => ({ pantryItemId: r.id, label: r.label, expiryDate: r.expiry_date, location: r.location })),
      },
    });
    return out;
  });
  return toDtos(db, householdId, rows);
}

export async function updatePantryItem(db: Db, householdId: Uuid, userId: Uuid | null, id: Uuid, patch: PantryPatchParsed): Promise<PantryItemDto> {
  const current = await db.one<PantryRow>(`SELECT ${COLUMNS} FROM pantry_items WHERE id = $1 AND household_id = $2`, [id, householdId], 'Article introuvable.');

  const label = patch.label ?? current.label;
  const key = patch.label !== undefined ? pantryKey(label) : current.ingredient_key;

  // Produit : choix explicite, sinon nouveau rapprochement si le libellé change de sens.
  let productId: number | null = current.product_id == null ? null : Number(current.product_id);
  if (patch.productId !== undefined) {
    if (patch.productId !== null) await assertVisibleProduct(db, householdId, patch.productId);
    productId = patch.productId;
  } else if (patch.label !== undefined && key !== current.ingredient_key) {
    productId = await matchPantryProduct(db, householdId, key);
  }

  const quantity = patch.quantity !== undefined ? patch.quantity : current.quantity == null ? null : Number(current.quantity);
  let unit: UnitCode | null = patch.unit !== undefined ? patch.unit : current.unit;
  if (quantity == null) unit = null;
  else if (!unit) unit = 'piece';
  const location = patch.location ?? current.location;
  const expiryDate = patch.expiryDate !== undefined ? patch.expiryDate : current.expiry_date;
  let expiryKind = patch.expiryKind !== undefined ? patch.expiryKind : current.expiry_kind;
  if (!expiryDate) expiryKind = null;
  else if (!expiryKind) expiryKind = defaultExpiryKind(location);
  const addedVia = patch.addedVia ?? current.added_via;
  const status = patch.status ?? current.status;
  const statusChanged = status !== current.status;
  const base = baseOf(quantity, unit);

  const row = await db.tx(async (tx) => {
    const updated = await tx.one<PantryRow>(
      `UPDATE pantry_items SET
         label = $3, ingredient_key = $4, product_id = $5, quantity = $6, unit = $7, quantity_base = $8, base_unit = $9,
         location = $10, expiry_date = $11, expiry_kind = $12, added_via = $13, status = $14,
         consumed_at = CASE WHEN $14 = 'available' THEN NULL WHEN $15::boolean THEN now() ELSE consumed_at END,
         updated_at = now()
       WHERE id = $1 AND household_id = $2
       RETURNING ${COLUMNS}`,
      [id, householdId, label, key, productId, quantity, unit, base.quantityBase, base.baseUnit, location, expiryDate, expiryKind, addedVia, status, statusChanged],
    );
    if (statusChanged) {
      if (current.status !== 'available') {
        // Retour en arrière (« Annuler ») : l'événement précédent n'a plus lieu d'être.
        await tx.exec(
          `DELETE FROM events WHERE household_id = $1 AND type = $2 AND payload->>'pantryItemId' = $3::text
             AND created_at > now() - interval '2 days'`,
          [householdId, current.status === 'used' ? 'pantry_used' : 'pantry_thrown', id],
        );
      }
      if (status !== 'available') {
        await logEvent(tx, {
          householdId,
          userId,
          type: status === 'used' ? 'pantry_used' : 'pantry_thrown',
          payload: {
            pantryItemId: id,
            label: updated.label,
            ingredientKey: updated.ingredient_key,
            location: updated.location,
            expiryDate: updated.expiry_date,
            daysLeft: updated.expiry_date ? daysBetween(todayParis(), updated.expiry_date) : null,
            productId: updated.product_id,
          },
        });
      }
    }
    return updated;
  });
  return (await toDtos(db, householdId, [row]))[0];
}

export async function deletePantryItem(db: Queryable, householdId: Uuid, id: Uuid): Promise<void> {
  const n = await db.exec('DELETE FROM pantry_items WHERE id = $1 AND household_id = $2', [id, householdId]);
  if (!n) throw notFound('Article introuvable.');
}

// =============================================================================
// Statistiques
// =============================================================================

/** Bilan d'une période (défaut : mois en cours, heure de Paris). */
export async function getPantryStats(db: Queryable, householdId: Uuid, range: { from?: IsoDate; to?: IsoDate } = {}): Promise<PantryStats> {
  const today = todayParis();
  const from = range.from ?? `${today.slice(0, 7)}-01`;
  const to = range.to ?? today;
  const soon = addDays(today, 3);
  const r = await db.one<{
    added: number;
    used: number;
    thrown: number;
    available: number;
    expired: number;
    expiring: number;
    frigo: number;
    congelateur: number;
    placard: number;
  }>(
    `SELECT
       count(*) FILTER (WHERE (created_at AT TIME ZONE 'Europe/Paris')::date BETWEEN $2::date AND $3::date)::int AS added,
       count(*) FILTER (WHERE status = 'used' AND (consumed_at AT TIME ZONE 'Europe/Paris')::date BETWEEN $2::date AND $3::date)::int AS used,
       count(*) FILTER (WHERE status = 'thrown' AND (consumed_at AT TIME ZONE 'Europe/Paris')::date BETWEEN $2::date AND $3::date)::int AS thrown,
       count(*) FILTER (WHERE status = 'available')::int AS available,
       count(*) FILTER (WHERE status = 'available' AND expiry_date < $4::date)::int AS expired,
       count(*) FILTER (WHERE status = 'available' AND expiry_date >= $4::date AND expiry_date <= $5::date)::int AS expiring,
       count(*) FILTER (WHERE status = 'available' AND location = 'frigo')::int AS frigo,
       count(*) FILTER (WHERE status = 'available' AND location = 'congelateur')::int AS congelateur,
       count(*) FILTER (WHERE status = 'available' AND location = 'placard')::int AS placard
     FROM pantry_items WHERE household_id = $1`,
    [householdId, from, to, today, soon],
  );
  return {
    from,
    to,
    added: r.added,
    used: r.used,
    thrown: r.thrown,
    available: r.available,
    expired: r.expired,
    expiringSoon: r.expiring,
    byLocation: { frigo: r.frigo, congelateur: r.congelateur, placard: r.placard },
  };
}
