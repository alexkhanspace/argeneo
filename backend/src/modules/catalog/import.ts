import type { CatalogImportDto, Nutrition, PriceSource, RayonCode, Uuid } from '@shared/api-types';
import type { Queryable } from '../../db/pool';
import { parsePackSize } from '../../domain/packsize';
import { familyCode, rayonFor } from '../../domain/rayons';
import { badRequest, conflict, HttpError } from '../../lib/errors';
import { logEvent } from '../../lib/events';
import { buildOfferPromo, type OfferPromo } from './promo';
import { type CatalogFileFormat, detectFileFormat, readCatalogRecords, readHeaderRecord } from './reader';
import { type CatalogImportRow, failStaleImports, getImport, mapImport } from './service';

/**
 * Import d'un export Leclerc, en flux, CSV (« ; ») ou Excel (.xlsx). Deux schémas reconnus :
 *
 *  - ancien format (une source par fichier, source fournie par l'appelant) :
 *      noart;ean;codelec;libelle;libelle_long;prix_ttc;nivactif;image;Val. Energétique en kCal;…
 *  - format unifié (colonne « site » = Drive | Magasin, les deux sources dans un fichier, promotions) :
 *      site;noart;ean;codelec;libelle;libelle_long;prix_vente_ttc;prix_caisse_ttc;nivactif;statut;en_promo;
 *      type_promo;remise_pct;prix_hors_promo_ttc;operation;libelle_operation;promo_du;promo_au;avantage;image;…
 *    Source déduite de chaque ligne ; si l'appelant force une source, seules ses lignes sont gardées.
 *    Prix = prix_caisse_ttc s'il est > 0, sinon prix_vente_ttc.
 *
 * Pipeline unique (reader.ts lit les lignes, parseRow les normalise) :
 *  - lots de 1000 lignes, une requête par lot (upsert produits par EAN, upsert offres par
 *    produit × source, historique des prix) ;
 *  - disponible = nivactif ∈ {1, 2, 3} et prix > 0 ; lignes sans EAN, sans libellé ou à
 *    prix nul : ignorées ;
 *  - contenance (packsize) et rayon (rayons) déduits du libellé et du codelec ; une
 *    contenance corrigée à la main (pack_source « manual », « gemini », « off ») ou un
 *    rayon corrigé ne sont pas écrasés ; un EAN présent dans les deux sources d'un même
 *    fichier garde les données produit de la ligne drive ;
 *  - promotions (promo.ts) stockées sur l'offre ; un fichier sans colonnes de promotion
 *    (ancien format) ne modifie pas les promotions existantes ;
 *  - en fin d'import, pour chaque source présente dans le fichier, les offres absentes passent
 *    indisponibles et leurs promotions sont effacées.
 *
 * Un seul import à la fois (index unique sur status = 'running') ; un import dont le
 * battement de cœur est figé depuis plus de 10 minutes est considéré comme interrompu
 * (voir failStaleImports dans service.ts).
 */

export const DEFAULT_BATCH_SIZE = 1000;
const AVAILABLE_NIVACTIF = new Set([1, 2, 3]);

/** Source demandée : une source précise, ou 'auto' (déduite du fichier). */
export type ImportSourceOption = PriceSource | 'auto';

export interface ImportCatalogOptions {
  /** 'auto' / absent : colonne « site » du fichier (obligatoire pour l'ancien format sans « site »). */
  source?: ImportSourceOption | null;
  filePath: string;
  filename?: string | null;
  userId?: Uuid | null;
  batchSize?: number;
  /** Appelé après chaque lot (progression). */
  onProgress?: (p: CatalogImportDto) => void;
}

// -----------------------------------------------------------------------------
// En-tête
// -----------------------------------------------------------------------------

export type CatalogSchema = 'legacy' | 'unified';

export interface Columns {
  /** Colonne « site » (format unifié), null pour l'ancien format. */
  site: number | null;
  noart: number | null;
  ean: number;
  codelec: number | null;
  libelle: number | null;
  libelleLong: number | null;
  /** Ancien format : prix_ttc. */
  prix: number | null;
  prixCaisse: number | null;
  prixVente: number | null;
  nivactif: number | null;
  statut: number | null;
  image: number | null;
  /** Colonnes de promotion (null si absentes). */
  promo: {
    enPromo: number | null;
    type: number | null;
    remisePct: number | null;
    regular: number | null;
    code: number | null;
    label: number | null;
    start: number | null;
    end: number | null;
    benefit: number | null;
  } | null;
  nutrition: Partial<Record<keyof Nutrition | 'kj', number>>;
}

function normHeader(h: string): string {
  return h
    .replace(/^\uFEFF/, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function mapColumns(header: string[]): Columns {
  const names = header.map((h) => normHeader(String(h ?? '')));
  const find = (re: RegExp) => {
    const i = names.findIndex((n) => re.test(n));
    return i >= 0 ? i : null;
  };
  const ean = find(/^ean( 13)?$/);
  const prix = find(/^prix( ttc)?$/);
  const prixCaisse = find(/^prix caisse( ttc)?$/);
  const prixVente = find(/^prix (de )?vente( ttc)?$/);
  const libelle = find(/^libelle$/);
  const libelleLong = find(/^libelle long$/);
  if (ean == null || (prix == null && prixCaisse == null && prixVente == null) || (libelle == null && libelleLong == null)) {
    throw new HttpError(
      400,
      'validation',
      'Fichier non reconnu : l’en-tête doit contenir au moins les colonnes « ean », « libelle » et « prix_ttc » (ou « prix_caisse_ttc ») — export Leclerc en CSV séparé par des points-virgules ou en Excel (.xlsx).',
    );
  }
  const promoCols = {
    enPromo: find(/^en promo$/),
    type: find(/^type promo$/),
    remisePct: find(/^remise( pct)?$/),
    regular: find(/^prix hors promo( ttc)?$/),
    code: find(/^operation$/),
    label: find(/^libelle operation$/),
    start: find(/^promo du$/),
    end: find(/^promo au$/),
    benefit: find(/^avantage$/),
  };
  return {
    site: find(/^site$/),
    noart: find(/^noart$/),
    ean,
    codelec: find(/^codelec$/),
    libelle,
    libelleLong,
    prix,
    prixCaisse,
    prixVente,
    nivactif: find(/^nivactif$/),
    statut: find(/^statut$/),
    image: find(/^image$/),
    promo: promoCols.enPromo != null || promoCols.type != null ? promoCols : null,
    nutrition: {
      kcal: find(/energetique.*kcal/) ?? undefined,
      kj: find(/energetique.*kj/) ?? undefined,
      fat: find(/^matieres grasses/) ?? undefined,
      saturatedFat: find(/satures/) ?? undefined,
      carbs: find(/^glucides/) ?? undefined,
      sugars: find(/sucres/) ?? undefined,
      fiber: find(/^fibres/) ?? undefined,
      proteins: find(/^proteines/) ?? undefined,
      salt: find(/^sel$/) ?? undefined,
    },
  };
}

export function schemaOf(cols: Columns): CatalogSchema {
  return cols.site != null ? 'unified' : 'legacy';
}

export interface CatalogFileInfo {
  format: CatalogFileFormat;
  schema: CatalogSchema;
  /** Colonnes de promotion présentes. */
  hasPromo: boolean;
  columns: Columns;
}

/** Lit seulement l'en-tête : format (CSV / Excel) et schéma. 400 si le fichier n'est pas un export Leclerc. */
export async function inspectCatalogFile(filePath: string, filename?: string | null): Promise<CatalogFileInfo> {
  const format = await detectFileFormat(filePath, filename);
  const header = await readHeaderRecord(filePath, format);
  if (!header) throw badRequest('Le fichier est vide.');
  const columns = mapColumns(header);
  return { format, schema: schemaOf(columns), hasPromo: columns.promo != null, columns };
}

/** Message d'erreur : ancien format (sans colonne « site ») importé sans préciser la source. */
export const MISSING_SOURCE_MESSAGE =
  'Ce fichier ne contient pas de colonne « site » (ancien format, une seule source) : précisez la source, « drive » ou « magasin ».';

// -----------------------------------------------------------------------------
// Lignes
// -----------------------------------------------------------------------------

export interface ParsedRow {
  source: PriceSource;
  ean: string;
  label: string;
  labelLong: string | null;
  codelec: string | null;
  familyCode: string | null;
  rayon: RayonCode;
  isFood: boolean;
  packQty: number | null;
  packUnit: string | null;
  packCount: number | null;
  imageUrl: string | null;
  nutrition: string | null; // JSON
  noart: string | null;
  priceCents: number;
  nivactif: number | null;
  available: boolean;
  statut: number | null;
  promo: OfferPromo | null;
}

function cell(rec: string[], i: number | null | undefined): string {
  if (i == null) return '';
  return (rec[i] ?? '').replace(/\s+/g, ' ').trim();
}

/** « 1,52 » ou « 1.52 » -> 152 ; null si illisible. */
export function parsePriceCents(raw: string): number | null {
  const s = raw.replace(/\s|€/g, '').replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const cents = Math.round(Number(s) * 100);
  return Number.isFinite(cents) && cents >= 0 && cents < 100_000_000 ? cents : null;
}

function parseNutrientValue(raw: string): number | null {
  const m = /(-?\d+(?:[.,]\d+)?)/.exec(raw);
  if (!m) return null;
  const n = Number(m[1].replace(',', '.'));
  return Number.isFinite(n) && n >= 0 && n < 10_000 ? n : null;
}

function parseNutrition(rec: string[], cols: Columns['nutrition']): Nutrition | null {
  const out: Nutrition = {};
  for (const key of ['kcal', 'fat', 'saturatedFat', 'carbs', 'sugars', 'fiber', 'proteins', 'salt'] as const) {
    const v = parseNutrientValue(cell(rec, cols[key] ?? null));
    if (v != null) out[key] = v;
  }
  if (out.kcal == null) {
    const kj = parseNutrientValue(cell(rec, cols.kj ?? null));
    if (kj != null) out.kcal = Math.round(kj / 4.184);
  }
  return Object.keys(out).length ? out : null;
}

/** « Drive » -> 'drive', « Magasin » -> 'magasin', null sinon. */
export function parseSite(raw: string): PriceSource | null {
  const s = normHeader(raw);
  if (s === 'drive' || s.startsWith('drive ')) return 'drive';
  if (s === 'magasin' || s.startsWith('magasin ') || s === 'hyper' || s === 'super') return 'magasin';
  return null;
}

function smallInt(raw: string): number | null {
  return /^\d{1,2}(\.0+)?$/.test(raw) ? Number.parseInt(raw, 10) : null;
}

export type SkipReason = 'no_ean' | 'no_label' | 'no_price' | 'bad_site';
export type RowResult =
  | { ok: true; row: ParsedRow }
  | { ok: false; reason: SkipReason }
  /** Ligne d'une autre source que celle demandée (format unifié, source forcée) : hors import. */
  | { ok: false; reason: 'other_source' };

/**
 * Ligne de l'export -> ligne normalisée. `source` : source de l'ancien format, ou source forcée
 * pour le format unifié (les lignes des autres sources sont écartées).
 */
export function parseRow(rec: string[], cols: Columns, source?: PriceSource | null): RowResult {
  let rowSource: PriceSource;
  if (cols.site != null) {
    const site = parseSite(cell(rec, cols.site));
    if (!site) return { ok: false, reason: 'bad_site' };
    if (source && site !== source) return { ok: false, reason: 'other_source' };
    rowSource = site;
  } else {
    rowSource = source ?? 'drive';
  }
  const ean = cell(rec, cols.ean).replace(/\s/g, '');
  if (!ean || ean.length > 32) return { ok: false, reason: 'no_ean' };
  const caisse = cols.prixCaisse != null ? parsePriceCents(cell(rec, cols.prixCaisse)) : null;
  const vente = cols.prixVente != null ? parsePriceCents(cell(rec, cols.prixVente)) : null;
  const legacy = cols.prix != null ? parsePriceCents(cell(rec, cols.prix)) : null;
  const priceCents = caisse != null && caisse > 0 ? caisse : vente != null && vente > 0 ? vente : legacy;
  if (priceCents == null || priceCents <= 0) return { ok: false, reason: 'no_price' };
  const short = cell(rec, cols.libelle);
  const long = cell(rec, cols.libelleLong);
  const label = short || long;
  if (!label) return { ok: false, reason: 'no_label' };
  const labelLong = long && long !== label ? long : null;
  const codelecRaw = cell(rec, cols.codelec);
  const codelec = /^\d{1,9}$/.test(codelecRaw) ? codelecRaw : null;
  const { rayon, isFood } = rayonFor(codelec, labelLong ? `${label} ${labelLong}` : label);
  const pack = parsePackSize(label, labelLong, { food: isFood, drink: rayon === 'boissons' || rayon === 'alcools' });
  const nivactif = smallInt(cell(rec, cols.nivactif));
  const image = cell(rec, cols.image);
  const nutrition = parseNutrition(rec, cols.nutrition);
  const p = cols.promo;
  const promo = p
    ? buildOfferPromo(
        {
          enPromo: cell(rec, p.enPromo),
          type: cell(rec, p.type),
          remisePct: cell(rec, p.remisePct),
          regular: cell(rec, p.regular),
          code: cell(rec, p.code),
          label: cell(rec, p.label),
          start: cell(rec, p.start),
          end: cell(rec, p.end),
          benefit: cell(rec, p.benefit),
        },
        priceCents,
      )
    : null;
  return {
    ok: true,
    row: {
      source: rowSource,
      ean,
      label: label.slice(0, 300),
      labelLong: labelLong ? labelLong.slice(0, 500) : null,
      codelec,
      familyCode: familyCode(codelec),
      rayon,
      isFood,
      packQty: pack?.packQty ?? null,
      packUnit: pack?.packUnit ?? null,
      packCount: pack?.packCount ?? null,
      imageUrl: /^https?:\/\//i.test(image) ? image.slice(0, 1000) : null,
      nutrition: nutrition ? JSON.stringify(nutrition) : null,
      noart: cell(rec, cols.noart) || null,
      priceCents,
      nivactif,
      available: nivactif != null && AVAILABLE_NIVACTIF.has(nivactif) && priceCents > 0,
      statut: smallInt(cell(rec, cols.statut)),
      promo,
    },
  };
}

// -----------------------------------------------------------------------------
// Écriture d'un lot
// -----------------------------------------------------------------------------

const PROMO_COLS = [
  'promo_kind',
  'promo_type',
  'promo_label',
  'promo_code',
  'promo_start',
  'promo_end',
  'promo_regular_cents',
  'promo_pct',
  'promo_price_cents',
  'promo_min_qty',
  'promo_ticket_cents',
  'promo_benefit',
] as const;

const BATCH_SQL = `
WITH input AS (
  SELECT * FROM unnest(
    $1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::bool[], $9::numeric[],
    $10::text[], $11::int[], $12::text[], $13::text[], $14::text[], $15::int[], $16::int[], $17::bool[],
    $18::int[], $19::text[], $20::text[], $21::text[], $22::text[], $23::date[], $24::date[], $25::int[],
    $26::numeric[], $27::int[], $28::int[], $29::int[], $30::text[]
  ) AS t(source, ean, label, label_long, codelec, family_code, rayon, is_food, pack_qty,
         pack_unit, pack_count, image_url, nutrition, noart, price_cents, nivactif, available,
         statut, ${PROMO_COLS.join(', ')})
),
-- Données produit : une ligne par EAN ; dans un même import, la ligne drive l'emporte.
pinput AS (
  SELECT DISTINCT ON (i.ean) i.* FROM input i
  WHERE i.source = 'drive' OR NOT EXISTS (
    SELECT 1 FROM products p0 JOIN product_offers d ON d.product_id = p0.id AND d.source = 'drive'
    WHERE p0.ean = i.ean AND d.last_import_id = $31::uuid)
  ORDER BY i.ean, (i.source = 'drive') DESC
),
up AS (
  INSERT INTO products AS p (ean, label, label_long, codelec, family_code, rayon, is_food,
                             pack_qty, pack_unit, pack_count, pack_source, image_url, nutrition, nutrition_source)
  SELECT ean, label, label_long, codelec, family_code, rayon, is_food,
         pack_qty, pack_unit, pack_count, CASE WHEN pack_qty IS NULL THEN NULL ELSE 'parsed' END,
         image_url, nutrition::jsonb, CASE WHEN nutrition IS NULL THEN NULL ELSE 'catalog' END
  FROM pinput
  ON CONFLICT (ean) DO UPDATE SET
    label = EXCLUDED.label,
    label_long = EXCLUDED.label_long,
    codelec = EXCLUDED.codelec,
    family_code = EXCLUDED.family_code,
    rayon = CASE WHEN p.rayon_manual THEN p.rayon ELSE EXCLUDED.rayon END,
    is_food = CASE WHEN p.rayon_manual THEN p.is_food ELSE EXCLUDED.is_food END,
    pack_qty = CASE WHEN p.pack_source IN ('manual', 'gemini', 'off') THEN p.pack_qty ELSE EXCLUDED.pack_qty END,
    pack_unit = CASE WHEN p.pack_source IN ('manual', 'gemini', 'off') THEN p.pack_unit ELSE EXCLUDED.pack_unit END,
    pack_count = CASE WHEN p.pack_source IN ('manual', 'gemini', 'off') THEN p.pack_count ELSE EXCLUDED.pack_count END,
    pack_source = CASE WHEN p.pack_source IN ('manual', 'gemini', 'off') THEN p.pack_source ELSE EXCLUDED.pack_source END,
    image_url = COALESCE(EXCLUDED.image_url, p.image_url),
    nutrition = COALESCE(EXCLUDED.nutrition, p.nutrition),
    nutrition_source = CASE WHEN EXCLUDED.nutrition IS NOT NULL THEN 'catalog' ELSE p.nutrition_source END,
    updated_at = now()
  WHERE p.household_id IS NULL AND (
       (p.label, p.label_long, p.codelec) IS DISTINCT FROM (EXCLUDED.label, EXCLUDED.label_long, EXCLUDED.codelec)
    OR (EXCLUDED.image_url IS NOT NULL AND p.image_url IS DISTINCT FROM EXCLUDED.image_url)
    OR (NOT p.rayon_manual AND (p.rayon, p.is_food) IS DISTINCT FROM (EXCLUDED.rayon, EXCLUDED.is_food))
    OR (COALESCE(p.pack_source, 'parsed') = 'parsed'
        AND (p.pack_qty, p.pack_unit, p.pack_count) IS DISTINCT FROM (EXCLUDED.pack_qty, EXCLUDED.pack_unit, EXCLUDED.pack_count))
    OR (EXCLUDED.nutrition IS NOT NULL AND p.nutrition IS DISTINCT FROM EXCLUDED.nutrition)
  )
  RETURNING p.id, p.ean, (xmax = 0) AS inserted
),
ids AS (
  SELECT id, ean FROM up WHERE inserted
  UNION ALL
  SELECT p.id, p.ean FROM products p WHERE p.ean IN (SELECT ean FROM input) AND p.household_id IS NULL
),
prev AS (
  SELECT po.product_id, po.source, po.price_cents
  FROM product_offers po JOIN ids ON ids.id = po.product_id
  WHERE po.source IN ('drive', 'magasin')
),
off AS (
  INSERT INTO product_offers AS po (product_id, source, noart, price_cents, nivactif, available, updated_at, last_import_id,
                                    statut, ${PROMO_COLS.join(', ')})
  SELECT ids.id, i.source, i.noart, i.price_cents, i.nivactif, i.available, now(), $31::uuid,
         i.statut, ${PROMO_COLS.map((c) => `i.${c}`).join(', ')}
  FROM input i JOIN ids ON ids.ean = i.ean
  ON CONFLICT (product_id, source) DO UPDATE SET
    noart = EXCLUDED.noart,
    price_cents = EXCLUDED.price_cents,
    nivactif = EXCLUDED.nivactif,
    available = EXCLUDED.available,
    last_import_id = EXCLUDED.last_import_id,
    statut = CASE WHEN $32::bool THEN po.statut ELSE EXCLUDED.statut END,
    ${PROMO_COLS.map((c) => `${c} = CASE WHEN $32::bool THEN po.${c} ELSE EXCLUDED.${c} END`).join(',\n    ')},
    updated_at = CASE
      WHEN (po.price_cents, po.nivactif, po.available) IS DISTINCT FROM (EXCLUDED.price_cents, EXCLUDED.nivactif, EXCLUDED.available)
      THEN now() ELSE po.updated_at END
  RETURNING po.product_id, po.source, po.price_cents
),
hist AS (
  INSERT INTO price_history (product_id, source, price_cents)
  SELECT off.product_id, off.source, off.price_cents
  FROM off LEFT JOIN prev ON prev.product_id = off.product_id AND prev.source = off.source
  WHERE prev.product_id IS NULL OR prev.price_cents <> off.price_cents
  RETURNING product_id
)
SELECT
  (SELECT count(*) FROM up WHERE inserted)::int AS new_products,
  (SELECT count(*) FROM off JOIN prev ON prev.product_id = off.product_id AND prev.source = off.source
    WHERE prev.price_cents <> off.price_cents)::int AS price_changes,
  (SELECT count(*) FROM off)::int AS offers,
  (SELECT count(*) FROM hist)::int AS history_rows`;

async function writeBatch(
  db: Queryable,
  importId: Uuid,
  rows: ParsedRow[],
  keepPromos: boolean,
): Promise<{ newProducts: number; priceChanges: number; offers: number }> {
  const col = <K extends keyof ParsedRow>(k: K) => rows.map((r) => r[k]);
  const promo = <K extends keyof OfferPromo>(k: K) => rows.map((r) => (r.promo ? r.promo[k] : null));
  const res = await db.one<{ new_products: number; price_changes: number; offers: number }>(BATCH_SQL, [
    col('source'),
    col('ean'),
    col('label'),
    col('labelLong'),
    col('codelec'),
    col('familyCode'),
    col('rayon'),
    col('isFood'),
    col('packQty'),
    col('packUnit'),
    col('packCount'),
    col('imageUrl'),
    col('nutrition'),
    col('noart'),
    col('priceCents'),
    col('nivactif'),
    col('available'),
    col('statut'),
    promo('kind'),
    promo('type'),
    promo('label'),
    promo('code'),
    promo('start'),
    promo('end'),
    promo('regularCents'),
    promo('pct'),
    promo('priceCents'),
    promo('minQty'),
    promo('ticketCents'),
    promo('benefit'),
    importId,
    keepPromos,
  ]);
  return { newProducts: res.new_products, priceChanges: res.price_changes, offers: res.offers };
}

// -----------------------------------------------------------------------------
// Orchestration
// -----------------------------------------------------------------------------

/** Crée la ligne d'import (statut « running »). 409 si un import est déjà en cours. */
export async function createCatalogImport(
  db: Queryable,
  opts: { source: PriceSource | 'unified'; filename?: string | null; userId?: Uuid | null },
): Promise<CatalogImportDto> {
  await failStaleImports(db);
  try {
    const row = await db.one<CatalogImportRow>(
      `INSERT INTO catalog_imports (source, filename, imported_by) VALUES ($1, $2, $3) RETURNING *`,
      [opts.source, opts.filename ?? null, opts.userId ?? null],
    );
    return mapImport(row);
  } catch (err) {
    if ((err as { code?: string }).code === '23505') {
      throw conflict('Un import du catalogue est déjà en cours. Attendez qu’il se termine avant d’en lancer un autre.');
    }
    throw err;
  }
}

/**
 * Source à enregistrer pour un import : la source forcée, sinon 'unified' (format unifié).
 * 400 si l'ancien format (sans colonne « site ») est importé sans source.
 */
export function importSourceFor(info: Pick<CatalogFileInfo, 'schema'>, requested?: ImportSourceOption | null): PriceSource | 'unified' {
  if (requested === 'drive' || requested === 'magasin') return requested;
  if (info.schema === 'legacy') throw badRequest(MISSING_SOURCE_MESSAGE);
  return 'unified';
}

interface Counters {
  total: number;
  imported: number;
  skipped: number;
  unavailable: number;
  priceChanges: number;
  newProducts: number;
}

async function saveProgress(db: Queryable, importId: Uuid, c: Counters): Promise<CatalogImportDto> {
  const row = await db.one<CatalogImportRow>(
    `UPDATE catalog_imports SET rows_total = $2, rows_imported = $3, rows_skipped = $4, price_changes = $5,
            new_products = $6, unavailable_rows = $7, heartbeat_at = now()
     WHERE id = $1 RETURNING *`,
    [importId, c.total, c.imported, c.skipped, c.priceChanges, c.newProducts, c.unavailable],
  );
  return mapImport(row);
}

/** Traite le fichier d'un import déjà créé. Ne lève pas : l'échec est enregistré sur l'import. */
export async function runCatalogImport(
  db: Queryable,
  importId: Uuid,
  opts: {
    /** Source forcée ('drive' | 'magasin'), ou 'auto' / 'unified' / absent : colonne « site ». */
    source?: PriceSource | 'unified' | 'auto' | null;
    filePath: string;
    filename?: string | null;
    userId?: Uuid | null;
    batchSize?: number;
    onProgress?: (p: CatalogImportDto) => void;
  },
): Promise<CatalogImportDto> {
  const batchSize = Math.max(1, opts.batchSize ?? DEFAULT_BATCH_SIZE);
  const forced: PriceSource | null = opts.source === 'drive' || opts.source === 'magasin' ? opts.source : null;
  const c: Counters = { total: 0, imported: 0, skipped: 0, unavailable: 0, priceChanges: 0, newProducts: 0 };
  const present = new Set<PriceSource>();
  try {
    const format = await detectFileFormat(opts.filePath, opts.filename);
    let cols: Columns | null = null;
    let keepPromos = true;
    let batch = new Map<string, ParsedRow>();

    const flush = async () => {
      if (!batch.size) return;
      const rows = [...batch.values()];
      batch = new Map();
      const r = await writeBatch(db, importId, rows, keepPromos);
      c.imported += r.offers;
      c.newProducts += r.newProducts;
      c.priceChanges += r.priceChanges;
      for (const row of rows) present.add(row.source);
      const dto = await saveProgress(db, importId, c);
      opts.onProgress?.(dto);
    };

    for await (const rec of readCatalogRecords(opts.filePath, format)) {
      if (!cols) {
        cols = mapColumns(rec);
        if (schemaOf(cols) === 'legacy' && !forced) throw badRequest(MISSING_SOURCE_MESSAGE);
        // Ancien format : pas d'information de promotion, les promotions existantes sont conservées.
        keepPromos = cols.promo == null;
        continue;
      }
      const r = parseRow(rec, cols, forced);
      if (!r.ok && r.reason === 'other_source') continue;
      c.total++;
      if (!r.ok) {
        c.skipped++;
        continue;
      }
      if (!r.row.available) c.unavailable++;
      // Doublon (source, EAN) dans un même lot : la dernière ligne l'emporte.
      const key = `${r.row.source}|${r.row.ean}`;
      if (batch.has(key)) c.skipped++;
      batch.set(key, r.row);
      if (batch.size >= batchSize) await flush();
    }
    if (!cols) throw badRequest('Le fichier est vide.');
    await flush();
    if (c.imported === 0) {
      throw badRequest(
        forced && cols.site != null
          ? `Aucun produit ${forced} importable dans ce fichier.`
          : 'Aucun produit importable dans ce fichier (EAN ou prix manquants sur toutes les lignes).',
      );
    }

    // Offres absentes du fichier, pour chaque source présente : indisponibles, promotions effacées.
    const sources = (['drive', 'magasin'] as const).filter((s) => present.has(s));
    let retired = 0;
    for (const source of sources) {
      retired += await db.exec(
        `UPDATE product_offers SET available = false, updated_at = now()
         WHERE source = $1 AND available AND last_import_id IS DISTINCT FROM $2::uuid`,
        [source, importId],
      );
      await db.exec(
        `UPDATE product_offers SET ${PROMO_COLS.map((col) => `${col} = NULL`).join(', ')}
         WHERE source = $1 AND promo_kind IS NOT NULL AND last_import_id IS DISTINCT FROM $2::uuid`,
        [source, importId],
      );
    }
    await db.exec('ANALYZE products');
    await db.exec('ANALYZE product_offers');
    // Événement de l'historique AVANT de marquer l'import terminé (un client qui voit « done » le trouve).
    if (opts.userId) {
      const u = await db.maybeOne<{ household_id: Uuid }>('SELECT household_id FROM users WHERE id = $1', [opts.userId]);
      const row = await db.maybeOne<{ source: string }>('SELECT source FROM catalog_imports WHERE id = $1', [importId]);
      if (u) {
        await logEvent(db, {
          householdId: u.household_id,
          userId: opts.userId,
          type: 'catalog_imported',
          payload: {
            source: row?.source ?? null,
            sources,
            importId,
            rowsImported: c.imported,
            priceChanges: c.priceChanges,
            newProducts: c.newProducts,
          },
        });
      }
    }
    const done = await db.one<CatalogImportRow>(
      `UPDATE catalog_imports SET status = 'done', finished_at = now(), retired_offers = $2,
              rows_total = $3, rows_imported = $4, rows_skipped = $5, price_changes = $6,
              new_products = $7, unavailable_rows = $8, sources = $9::text[], heartbeat_at = now()
       WHERE id = $1 RETURNING *`,
      [importId, retired, c.total, c.imported, c.skipped, c.priceChanges, c.newProducts, c.unavailable, sources],
    );
    const dto = mapImport(done);
    opts.onProgress?.(dto);
    return dto;
  } catch (err) {
    const code = (err as { code?: string }).code;
    const message =
      err instanceof HttpError
        ? err.message
        : (typeof code === 'string' && code.startsWith('CSV_')) || /csv|quote|delimiter/i.test((err as Error).message)
          ? `Fichier CSV illisible : ${(err as Error).message}`
          : `L’import a échoué : ${(err as Error).message}`;
    try {
      const failed = await db.one<CatalogImportRow>(
        `UPDATE catalog_imports SET status = 'failed', finished_at = now(), error = $2,
                rows_total = $3, rows_imported = $4, rows_skipped = $5, price_changes = $6,
                new_products = $7, unavailable_rows = $8
         WHERE id = $1 RETURNING *`,
        [importId, message.slice(0, 1000), c.total, c.imported, c.skipped, c.priceChanges, c.newProducts, c.unavailable],
      );
      const dto = mapImport(failed);
      opts.onProgress?.(dto);
      return dto;
    } catch {
      return getImport(db, importId).catch(() => {
        throw err;
      });
    }
  }
}

/**
 * Crée puis exécute un import (CLI, tests). Lit d'abord l'en-tête : 400 (HttpError) si le
 * fichier n'est pas reconnu ou si l'ancien format est importé sans source.
 */
export async function importCatalogFile(db: Queryable, opts: ImportCatalogOptions): Promise<CatalogImportDto> {
  const info = await inspectCatalogFile(opts.filePath, opts.filename);
  const source = importSourceFor(info, opts.source);
  const created = await createCatalogImport(db, { source, filename: opts.filename ?? null, userId: opts.userId ?? null });
  return runCatalogImport(db, created.id, {
    source,
    filePath: opts.filePath,
    filename: opts.filename,
    userId: opts.userId,
    batchSize: opts.batchSize,
    onProgress: opts.onProgress,
  });
}

/** Ancien nom (CSV uniquement à l'origine) : accepte aussi les fichiers .xlsx. */
export const importCatalogCsv = importCatalogFile;
