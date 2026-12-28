import type { AllergenCode, BaseUnit, Nutrition, Uuid } from '@shared/api-types';
import type { Queryable } from '../../db/pool';
import { HttpError, badRequest } from '../../lib/errors';
import { isOffEligible } from './service';

/**
 * Enrichissement d'un produit par Open Food Facts (EAN) : valeurs nutritionnelles,
 * allergènes, Nutri-Score, photo et contenance si elle manque.
 *
 *   GET https://world.openfoodfacts.org/api/v2/product/{ean}.json?fields=…
 *
 * Les EAN internes (commençant par « 2 ») et les produits personnels sont ignorés.
 * Les valeurs nutritionnelles de l'export Leclerc (source « catalog ») priment.
 */

export const OFF_FIELDS = [
  'product_name',
  'nutriments',
  'allergens_tags',
  'image_front_small_url',
  'image_front_url',
  'nutriscore_grade',
  'product_quantity',
  'product_quantity_unit',
].join(',');

const OFF_ALLERGENS: Record<string, AllergenCode> = {
  'en:gluten': 'gluten',
  'en:milk': 'lait',
  'en:eggs': 'oeufs',
  'en:nuts': 'fruits_a_coque',
  'en:peanuts': 'arachides',
  'en:soybeans': 'soja',
  'en:celery': 'celeri',
  'en:mustard': 'moutarde',
  'en:sesame-seeds': 'sesame',
  'en:sulphur-dioxide-and-sulphites': 'sulfites',
  'en:lupin': 'lupin',
  'en:molluscs': 'mollusques',
  'en:crustaceans': 'crustaces',
  'en:fish': 'poissons',
};

const OFF_NUTRIMENTS: [string, keyof Nutrition][] = [
  ['energy-kcal_100g', 'kcal'],
  ['fat_100g', 'fat'],
  ['saturated-fat_100g', 'saturatedFat'],
  ['carbohydrates_100g', 'carbs'],
  ['sugars_100g', 'sugars'],
  ['fiber_100g', 'fiber'],
  ['proteins_100g', 'proteins'],
  ['salt_100g', 'salt'],
];

export interface OffProduct {
  product_name?: string;
  nutriments?: Record<string, unknown>;
  allergens_tags?: string[];
  image_front_small_url?: string;
  image_front_url?: string;
  nutriscore_grade?: string;
  product_quantity?: number | string;
  product_quantity_unit?: string;
}

export interface EnrichOptions {
  fetchImpl?: typeof fetch;
  userAgent: string;
  /** Délai max de la requête (ms), défaut 8000. */
  timeoutMs?: number;
  /** Foyer du demandeur (vérifie la visibilité du produit). */
  householdId?: Uuid;
}

export type EnrichStatus = 'enriched' | 'not_found' | 'skipped';

function num(v: unknown): number | null {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) && n >= 0 && n < 10_000 ? Math.round(n * 100) / 100 : null;
}

export function mapOffNutrition(nutriments: Record<string, unknown> | undefined): Nutrition | null {
  if (!nutriments) return null;
  const out: Nutrition = {};
  for (const [k, key] of OFF_NUTRIMENTS) {
    const v = num(nutriments[k]);
    if (v != null) out[key] = v;
  }
  if (out.kcal == null) {
    const kj = num(nutriments['energy-kj_100g'] ?? nutriments['energy_100g']);
    if (kj != null) out.kcal = Math.round(kj / 4.184);
  }
  return Object.keys(out).length ? out : null;
}

export function mapOffAllergens(tags: string[] | undefined): AllergenCode[] {
  const set = new Set<AllergenCode>();
  for (const t of tags ?? []) {
    const code = OFF_ALLERGENS[t];
    if (code) set.add(code);
  }
  return [...set];
}

/** « 500 » + « g » -> 500 g ; « 1.5 » + « l » -> 1500 ml. */
export function mapOffQuantity(qty: unknown, unit: unknown): { qty: number; unit: BaseUnit } | null {
  const q = typeof qty === 'string' ? Number(qty.replace(',', '.')) : typeof qty === 'number' ? qty : NaN;
  if (!Number.isFinite(q) || q <= 0) return null;
  const u = String(unit ?? 'g').trim().toLowerCase();
  const table: Record<string, [BaseUnit, number]> = {
    g: ['g', 1],
    gr: ['g', 1],
    kg: ['g', 1000],
    mg: ['g', 0.001],
    ml: ['ml', 1],
    cl: ['ml', 10],
    dl: ['ml', 100],
    l: ['ml', 1000],
  };
  const t = table[u];
  if (!t) return null;
  const value = Math.round(q * t[1] * 1000) / 1000;
  return value > 0 && value <= 100_000 ? { qty: value, unit: t[0] } : null;
}

function validGrade(g: unknown): string | null {
  const s = String(g ?? '').trim().toLowerCase();
  return /^[a-e]$/.test(s) ? s : null;
}

function httpsUrl(u: unknown): string | null {
  return typeof u === 'string' && /^https:\/\//.test(u) ? u.slice(0, 1000) : null;
}

/**
 * Interroge Open Food Facts pour un produit et met à jour la fiche. Renvoie
 * « skipped » (EAN non public), « not_found » (inconnu d'OFF) ou « enriched ».
 * Lève 502 `off_unavailable` si OFF ne répond pas.
 */
export async function enrichProduct(db: Queryable, productId: number, opts: EnrichOptions): Promise<EnrichStatus> {
  const p = await db.one<{
    id: number;
    ean: string;
    household_id: Uuid | null;
    pack_qty: number | null;
    nutrition_source: 'catalog' | 'off' | null;
    label_long: string | null;
  }>(
    `SELECT id, ean, household_id, pack_qty, nutrition_source, label_long FROM products
     WHERE id = $1 AND ($2::uuid IS NULL OR household_id IS NULL OR household_id = $2::uuid)`,
    [productId, opts.householdId ?? null],
    'Produit introuvable.',
  );
  if (!isOffEligible(p)) return 'skipped';

  const fetchImpl = opts.fetchImpl ?? fetch;
  const url = `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(p.ean)}.json?fields=${OFF_FIELDS}`;
  let res: Response;
  try {
    res = await fetchImpl(url, {
      headers: { 'User-Agent': opts.userAgent, Accept: 'application/json' },
      signal: AbortSignal.timeout(opts.timeoutMs ?? 8000),
    });
  } catch {
    throw new HttpError(502, 'off_unavailable', 'Open Food Facts ne répond pas pour le moment. Réessayez plus tard.');
  }
  if (res.status === 404) {
    await db.exec('UPDATE products SET off_checked_at = now() WHERE id = $1', [p.id]);
    return 'not_found';
  }
  if (!res.ok) {
    throw new HttpError(502, 'off_unavailable', `Open Food Facts a répondu une erreur (HTTP ${res.status}). Réessayez plus tard.`);
  }
  let body: { status?: number; product?: OffProduct };
  try {
    body = (await res.json()) as { status?: number; product?: OffProduct };
  } catch {
    throw new HttpError(502, 'off_unavailable', 'Réponse d’Open Food Facts illisible. Réessayez plus tard.');
  }
  const prod = body.product;
  if (body.status === 0 || !prod) {
    await db.exec('UPDATE products SET off_checked_at = now() WHERE id = $1', [p.id]);
    return 'not_found';
  }

  const nutrition = mapOffNutrition(prod.nutriments);
  const allergens = mapOffAllergens(prod.allergens_tags);
  const image = httpsUrl(prod.image_front_url) ?? httpsUrl(prod.image_front_small_url);
  const grade = validGrade(prod.nutriscore_grade);
  const qty = p.pack_qty == null ? mapOffQuantity(prod.product_quantity, prod.product_quantity_unit) : null;
  const name = typeof prod.product_name === 'string' && prod.product_name.trim() ? prod.product_name.trim().slice(0, 300) : null;

  await db.exec(
    `UPDATE products SET
       nutrition = CASE WHEN $2::jsonb IS NOT NULL AND nutrition_source IS DISTINCT FROM 'catalog' THEN $2::jsonb ELSE nutrition END,
       nutrition_source = CASE WHEN $2::jsonb IS NOT NULL AND nutrition_source IS DISTINCT FROM 'catalog' THEN 'off' ELSE nutrition_source END,
       allergens = ARRAY(SELECT DISTINCT unnest(allergens || $3::text[]) ORDER BY 1),
       off_image_url = COALESCE($4, off_image_url),
       nutriscore = COALESCE($5, nutriscore),
       pack_qty = CASE WHEN pack_qty IS NULL AND $6::numeric IS NOT NULL THEN $6::numeric ELSE pack_qty END,
       pack_unit = CASE WHEN pack_qty IS NULL AND $6::numeric IS NOT NULL THEN $7 ELSE pack_unit END,
       pack_count = CASE WHEN pack_qty IS NULL AND $6::numeric IS NOT NULL THEN 1 ELSE pack_count END,
       pack_source = CASE WHEN pack_qty IS NULL AND $6::numeric IS NOT NULL THEN 'off' ELSE pack_source END,
       label_long = COALESCE(label_long, $8),
       off_checked_at = now(),
       updated_at = now()
     WHERE id = $1`,
    [p.id, nutrition ? JSON.stringify(nutrition) : null, allergens, image, grade, qty?.qty ?? null, qty?.unit ?? null, name],
  );
  return 'enriched';
}

/** Vérifie qu'un produit est interrogeable avant d'appeler OFF (message pour l'utilisateur). */
export function assertOffEligible(p: { ean: string; household_id: Uuid | null }): void {
  if (!isOffEligible(p)) {
    throw badRequest(
      p.household_id != null
        ? 'Ce produit personnel n’a pas de code-barres : Open Food Facts ne peut pas le compléter.'
        : 'Ce produit a un code interne au magasin (EAN commençant par 2) : Open Food Facts ne le connaît pas.',
    );
  }
}
