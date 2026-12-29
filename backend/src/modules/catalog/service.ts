import crypto from 'node:crypto';
import type {
  AllergenCode,
  BaseUnit,
  CatalogImportDto,
  CatalogStats,
  CreateProductRequest,
  FreshPackResponse,
  Nutrition,
  Paged,
  PriceSource,
  ProductDetail,
  ProductOfferDto,
  ProductSearchQuery,
  ProductSummary,
  PromoKind,
  RayonCode,
  UpdateProductRequest,
  Uuid,
} from '@shared/api-types';
import type { Queryable } from '../../db/pool';
import { RAYON_BY_CODE } from '../../domain/reference';
import { parsePackSize } from '../../domain/packsize';
import { rayonFromLabel } from '../../domain/rayons';
import { todayParis } from '../../lib/dates';
import { badRequest, forbidden, notFound } from '../../lib/errors';
import { FRESH_PACK } from './fresh-pack';
import { activePromoSql, effectivePrice, promoColumns, type PromoRow, toProductPromo } from './promo';
import { classifyQuality } from './quality';

/**
 * Service du catalogue : recherche, prix (source préférée du foyer, repli sur
 * l'autre), produits personnels du foyer. Fonctions exportées pour les autres
 * modules (recettes, courses, voix) :
 *
 *   getPriceSource, getProductSummaries, searchProducts, findProductCandidates,
 *   mapProductSummary, getProductDetail, listPromos.
 *
 * Promotions : la promotion d'un résumé est celle de l'offre retenue (même source que le
 * prix) ; `effectivePriceCents` = prix remisé si une remise immédiate est active, sinon le prix.
 *
 * Qualité : chaque résumé porte sa gamme et ses labels (`quality`, quality.ts), déduits de l'EAN,
 * des libellés et du rayon — recherche, fiches, ingrédients, courses, bons plans.
 *
 * Visibilité : un produit du catalogue Leclerc (household_id NULL) est visible de
 * tous ; un produit personnel uniquement de son foyer (sinon 404).
 */

// =============================================================================
// Lignes SQL -> DTO
// =============================================================================

export interface ProductSummaryRow extends PromoRow {
  id: number;
  ean: string;
  label: string;
  label_long: string | null;
  rayon: RayonCode;
  is_food: boolean;
  image_url: string | null;
  off_image_url: string | null;
  pack_qty: number | null;
  pack_unit: BaseUnit | null;
  pack_count: number | null;
  household_id: Uuid | null;
  /** Meilleure offre disponible (source préférée d'abord), null si aucune. */
  offer_source: PriceSource | 'manual' | null;
  offer_price_cents: number | null;
  offer_estimate: boolean | null;
  // promo_* (PromoRow) : promotion de l'offre retenue, absente si la requête ne la sélectionne pas.
}

/** Colonnes d'un ProductSummary (alias `p` = products, `o` = offre retenue). */
export const PRODUCT_SUMMARY_COLUMNS = `p.id, p.ean, p.label, p.label_long, p.rayon, p.is_food, p.image_url, p.off_image_url,
  p.pack_qty, p.pack_unit, p.pack_count, p.household_id,
  o.source AS offer_source, o.price_cents AS offer_price_cents, o.price_is_estimate AS offer_estimate,
  ${promoColumns('o')}`;

/**
 * Jointure de l'offre retenue : offres disponibles uniquement, source préférée du
 * foyer d'abord (`prefParam` = paramètre SQL contenant 'drive' ou 'magasin').
 */
export function bestOfferJoin(prefParam: string): string {
  return `LEFT JOIN LATERAL (
    SELECT po.source, po.price_cents, po.price_is_estimate, ${promoColumns('po')}
    FROM product_offers po
    WHERE po.product_id = p.id AND po.available
    ORDER BY (po.source = ${prefParam}::text) DESC, po.price_cents ASC
    LIMIT 1
  ) o ON true`;
}

/** Condition de visibilité d'un produit pour un foyer (`hidParam` = paramètre SQL uuid). */
export function visibleTo(hidParam: string): string {
  return `(p.household_id IS NULL OR p.household_id = ${hidParam}::uuid)`;
}

/** Prix au kg / L / pièce (centimes arrondis), null si non calculable. */
export function unitPrice(
  priceCents: number | null,
  packQty: number | null,
  packUnit: BaseUnit | null,
): { cents: number; unit: 'kg' | 'l' | 'piece' } | null {
  if (priceCents == null || !packQty || packQty <= 0 || !packUnit) return null;
  if (packUnit === 'g') return { cents: Math.round((priceCents * 1000) / packQty), unit: 'kg' };
  if (packUnit === 'ml') return { cents: Math.round((priceCents * 1000) / packQty), unit: 'l' };
  return { cents: Math.round(priceCents / packQty), unit: 'piece' };
}

/** « Aujourd'hui » à Paris, recalculé au plus toutes les 30 s (mapping de nombreuses lignes). */
let todayCache: { at: number; value: string } | null = null;
function today(): string {
  const now = Date.now();
  if (!todayCache || now - todayCache.at > 30_000) todayCache = { at: now, value: todayParis(new Date(now)) };
  return todayCache.value;
}

export function mapProductSummary(row: ProductSummaryRow): ProductSummary {
  const custom = row.household_id != null;
  const priceCents = row.offer_price_cents ?? null;
  const packQty = row.pack_qty == null ? null : Number(row.pack_qty);
  const up = unitPrice(priceCents, packQty, row.pack_unit);
  const promo = row.promo_kind && row.offer_source != null ? toProductPromo(row, priceCents, today()) : null;
  const rayon = RAYON_BY_CODE.has(row.rayon) ? row.rayon : 'autre';
  return {
    id: Number(row.id),
    ean: row.ean,
    label: row.label,
    labelLong: row.label_long,
    rayon,
    isFood: row.is_food,
    imageUrl: row.off_image_url ?? row.image_url ?? null,
    priceCents,
    priceSource: row.offer_source === 'drive' || row.offer_source === 'magasin' ? row.offer_source : null,
    packQty,
    packUnit: row.pack_unit,
    packCount: row.pack_count,
    unitPriceCents: up?.cents ?? null,
    unitPriceUnit: up?.unit ?? null,
    available: custom || row.offer_source != null,
    custom,
    priceIsEstimate: row.offer_estimate === true,
    promo,
    effectivePriceCents: effectivePrice(priceCents, promo),
    quality: classifyQuality({ ean: custom ? null : row.ean, label: row.label, labelLong: row.label_long, rayon, isFood: row.is_food }),
  };
}

// =============================================================================
// Prix, résumés
// =============================================================================

/** Source de prix préférée du foyer (défaut drive). */
export async function getPriceSource(db: Queryable, householdId: Uuid): Promise<PriceSource> {
  const row = await db.maybeOne<{ price_source: PriceSource }>('SELECT price_source FROM households WHERE id = $1', [householdId]);
  return row?.price_source === 'magasin' ? 'magasin' : 'drive';
}

/**
 * Résumés de produits par id (produits indisponibles inclus, prix null dans ce cas).
 * Les ids invisibles pour le foyer (produit personnel d'un autre foyer) sont absents de la Map.
 */
export async function getProductSummaries(db: Queryable, householdId: Uuid, ids: number[]): Promise<Map<number, ProductSummary>> {
  const unique = [...new Set(ids.filter((x) => Number.isSafeInteger(x) && x > 0))];
  const map = new Map<number, ProductSummary>();
  if (!unique.length) return map;
  const pref = await getPriceSource(db, householdId);
  const rows = await db.many<ProductSummaryRow>(
    `SELECT ${PRODUCT_SUMMARY_COLUMNS}
     FROM products p ${bestOfferJoin('$2')}
     WHERE p.id = ANY($3::bigint[]) AND ${visibleTo('$1')}`,
    [householdId, pref, unique],
  );
  for (const r of rows) map.set(Number(r.id), mapProductSummary(r));
  return map;
}

// =============================================================================
// Recherche
// =============================================================================

const STOP_WORDS = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'l', 'd', 'au', 'aux', 'a', 'et', 'en', 'un', 'une', 'pour', 'avec', 'sur']);

/** Abréviations courantes des libellés Leclerc (regex PostgreSQL, comparées en mots entiers). */
const WORD_SYNONYMS: Record<string, string[]> = {
  sauce: ['sce'],
  fromage: ['from', 'fro'],
  poulet: ['plet', 'plt'],
  chocolat: ['choco', 'choc'],
  jambon: ['jbon', 'jbn', 'jb'],
  creme: ['cr'],
  boeuf: ['bf', 'bv'],
  tomate: ['tom'],
  legume: ['leg'],
  lessive: ['less', 'lessiv', 'lqd'],
  liquide: ['liq', 'lqd'],
  vaisselle: ['vaiss', 'vsl'],
  escalope: ['esc'],
  saucisse: ['sauc', 'scisse', 'saucis'],
  beurre: ['beur'],
  dentifrice: ['dent'],
  shampoing: ['shp', 'shampooing', 'shampoo'],
  douche: ['dch'],
  confiture: ['conf'],
  emmental: ['emment', 'emmen'],
  parmesan: ['parmigiano', 'parmig', 'grana'],
  cereale: ['cer'],
  yaourt: ['yt', 'yaourts', 'yaos'],
  sans: ['ss', 's/'],
  bouteille: ['btl', 'btle'],
  boite: ['bte'],
  sachet: ['sach', 'sch', 'scht'],
  dinde: ['dde'],
  canard: ['cnd'],
  porc: ['pc'],
  pomme: ['pom'],
  poivre: ['pvre'],
  surgele: ['surg'],
  epinard: ['epin'],
  champignon: ['champi', 'champ'],
  haricot: ['hcot', 'har'],
  ecreme: ['ecr', 'ec'],
};

/** Expressions complètes (remplacent leurs mots). */
const PHRASE_SYNONYMS: { words: string[]; alts: string[] }[] = [
  { words: ['papier', 'toilette'], alts: ['papier toilette', 'papier hygienique', 'pap\\.? ?toil', 'p\\.? ?hygienique', 'ph'] },
  { words: ['pomme', 'terre'], alts: ['pommes? de terre', 'pdt'] },
  { words: ['steak', 'hache'], alts: ['stea?c?k hache', 'sh', 'hache'] },
  { words: ['essuie', 'tout'], alts: ['essuie[- ]?tout', 'essuie tt', 'essuie-tt'] },
  { words: ['huile', 'olive'], alts: ["h(uile|uil|\\.)? ?d?'?oli(ve|v)?"] },
];

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** Minuscules, sans accents ni ligatures (comme f_norm côté SQL). */
export function normSearch(s: string): string {
  return s
    .replace(/[œŒ]/g, 'oe')
    .replace(/[æÆ]/g, 'ae')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/** Racine approximative d'un mot (« oeufs » -> « oeuf », « poireaux » -> « poireau »). */
function stem(w: string): string {
  if (w.length >= 6 && w.endsWith('eaux')) return w.slice(0, -1);
  if (w.length >= 5 && w.endsWith('oux')) return w.slice(0, -1);
  if (w.length >= 5 && w.endsWith('s') && !w.endsWith('ss') && !/(ais|ois|us)$/.test(w)) return w.slice(0, -1);
  return w;
}

interface WordGroup {
  /** Sous-chaîne (LIKE) ; null pour une expression uniquement en regex. */
  like: string | null;
  /** Alternatives regex en mots entiers. */
  regex: string[];
}

/** Mots significatifs d'une requête, racinisés. */
export function searchWords(q: string): string[] {
  return normSearch(q)
    .replace(/[^a-z0-9' -]/g, ' ')
    .replace(/'/g, ' ')
    .split(/[\s-]+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w))
    .map(stem)
    .slice(0, 8);
}

function wordGroups(words: string[]): WordGroup[] {
  const groups: WordGroup[] = [];
  const used = new Set<number>();
  for (const ph of PHRASE_SYNONYMS) {
    const idx = ph.words.map((w) => words.indexOf(w));
    if (idx.every((i) => i >= 0)) {
      idx.forEach((i) => used.add(i));
      groups.push({ like: null, regex: ph.alts });
    }
  }
  words.forEach((w, i) => {
    if (used.has(i)) return;
    groups.push({ like: w, regex: (WORD_SYNONYMS[w] ?? []).map(escapeRegex) });
  });
  return groups;
}

interface SearchSqlParts {
  conditions: string[];
  params: unknown[];
}

/** Conditions « chaque mot doit apparaître » (mode 'all') ou « au moins un » ('any'). */
function wordConditions(groups: WordGroup[], startIndex: number, mode: 'all' | 'any'): SearchSqlParts {
  const params: unknown[] = [];
  const parts: string[] = [];
  let i = startIndex;
  for (const g of groups) {
    const alts: string[] = [];
    if (g.like) {
      params.push(`%${escapeLike(g.like)}%`);
      alts.push(`p.search_norm LIKE $${i++}`);
    }
    if (g.regex.length) {
      params.push(`(^|[^a-z0-9])(${g.regex.join('|')})($|[^a-z0-9])`);
      alts.push(`p.search_norm ~ $${i++}`);
    }
    if (alts.length) parts.push(`(${alts.join(' OR ')})`);
  }
  if (!parts.length) return { conditions: [], params };
  return { conditions: mode === 'all' ? parts : [`(${parts.join(' OR ')})`], params };
}

interface SearchRow extends ProductSummaryRow {
  total_count: number;
  score: number;
  lbl: string;
}

interface SearchOptions {
  q?: string;
  rayon?: RayonCode;
  food?: boolean;
  availableOnly: boolean;
  custom?: boolean;
  limit: number;
  offset: number;
  mode: 'all' | 'any';
  /** Exclure les produits pour animaux (rapprochement d'ingrédients). */
  excludeAnimals?: boolean;
  /** Seulement les produits dont l'offre retenue est en promotion active. */
  promo?: boolean;
  /** 'promo' : alimentaire d'abord puis remise décroissante (liste des promotions). */
  order?: 'relevance' | 'promo';
}

/** Rayon attendu pour une requête (« lait » -> crèmerie, « lessive » -> entretien), ou null. */
export function expectedRayon(q: string, food?: boolean): RayonCode | null {
  const r = rayonFromLabel(q, { foodOnly: food === true, nonFoodOnly: food === false });
  return r && r.rayon !== 'autre' ? r.rayon : null;
}

async function searchRows(
  db: Queryable,
  householdId: Uuid,
  pref: PriceSource,
  o: SearchOptions,
): Promise<{ rows: SearchRow[]; total: number | null }> {
  const params: unknown[] = [householdId, pref];
  const where: string[] = [visibleTo('$1')];
  const words = o.q ? searchWords(o.q) : [];
  const groups = wordGroups(words);
  const wc = wordConditions(groups, params.length + 1, o.mode);
  params.push(...wc.params);
  where.push(...wc.conditions);

  const qNorm = words.join(' ');
  let scoreSql = '0::float8';
  if (qNorm) {
    const first = escapeRegex(words[0]);
    const expected = expectedRayon(o.q ?? '', o.food);
    params.push(qNorm, `^${first}(s|x)?([^a-z0-9]|$)`, `(^|[^a-z0-9])${first}(s|x)?([^a-z0-9]|$)`, `${escapeLike(words[0])}%`, expected);
    const [qIdx, startWordIdx, wordIdx, prefixIdx, rayonIdx] = [1, 2, 3, 4, 5].map((k) => params.length - 5 + k);
    scoreSql = `(similarity(p.sort_label, $${qIdx}::text)
        + CASE WHEN p.sort_label ~ $${startWordIdx}::text THEN 0.35
               WHEN p.sort_label ~ $${wordIdx}::text THEN 0.12
               WHEN p.sort_label LIKE $${prefixIdx}::text THEN 0.08 ELSE 0 END
        + CASE WHEN p.rayon = $${rayonIdx}::text THEN 0.15 ELSE 0 END
        + CASE WHEN p.household_id IS NOT NULL THEN 0.25 ELSE 0 END
        + CASE WHEN p.household_id IS NOT NULL OR EXISTS (
                 SELECT 1 FROM product_offers d WHERE d.product_id = p.id AND d.source = 'drive' AND d.available)
               THEN 0.08 ELSE 0 END
        - CASE WHEN p.rayon IN ('papeterie_multimedia', 'textile') THEN 0.2 ELSE 0 END
        - CASE WHEN p.rayon = 'bebe' AND $${rayonIdx}::text IS DISTINCT FROM 'bebe' THEN 0.15 ELSE 0 END
        - CASE WHEN f_norm(p.label) ~ '^(#agd|#dc)' THEN 0.1 ELSE 0 END)`;
  }

  if (o.rayon) {
    params.push(o.rayon);
    where.push(`p.rayon = $${params.length}`);
  }
  if (o.food !== undefined) {
    params.push(o.food);
    where.push(`p.is_food = $${params.length}`);
  }
  if (o.custom === true) where.push('p.household_id IS NOT NULL');
  if (o.custom === false) where.push('p.household_id IS NULL');
  if (o.excludeAnimals) where.push(`p.rayon <> 'animaux'`);
  if (o.promo) {
    // Pré-filtre par l'index partiel des promotions (offres disponibles en promotion active) ;
    // la promotion doit aussi être celle de l'offre retenue (condition sur « o » plus bas).
    where.push(`EXISTS (SELECT 1 FROM product_offers pp WHERE pp.product_id = p.id AND pp.available AND ${activePromoSql('pp')})`);
  }

  // Parcours sans mots-clés : tri alphabétique par l'index (sort_label, id), total compté à part.
  if (!qNorm && !o.promo) {
    if (o.availableOnly) {
      where.push(`(p.household_id IS NOT NULL OR EXISTS (
        SELECT 1 FROM product_offers pa WHERE pa.product_id = p.id AND pa.available))`);
    }
    const countParams = params.slice(0, 1).concat(params.slice(2));
    const countSql = `SELECT count(*)::int AS n FROM products p WHERE ${where.join(' AND ')}`;
    // $2 (source préférée) n'apparaît pas dans le comptage : renuméroter les paramètres suivants.
    const renumbered = countSql.replace(/\$(\d+)/g, (_m, d: string) => `$${Number(d) > 2 ? Number(d) - 1 : Number(d)}`);
    params.push(o.limit, o.offset);
    const [rows, total] = await Promise.all([
      db.many<SearchRow>(
        `SELECT ${PRODUCT_SUMMARY_COLUMNS}, p.sort_label AS lbl, 0::float8 AS score, 0 AS total_count
         FROM (
           SELECT p.* FROM products p
           WHERE ${where.join(' AND ')}
           ORDER BY p.sort_label, p.id
           LIMIT $${params.length - 1} OFFSET $${params.length}
         ) p
         ${bestOfferJoin('$2')}
         ORDER BY p.sort_label, p.id`,
        params,
      ),
      db.one<{ n: number }>(renumbered, countParams),
    ]);
    return { rows, total: total.n };
  }

  if (o.availableOnly) where.push('(o.source IS NOT NULL OR p.household_id IS NOT NULL)');
  if (o.promo) where.push(activePromoSql('o'));
  params.push(o.limit, o.offset);
  const orderBy =
    o.order === 'promo'
      ? `p.is_food DESC, o.promo_pct DESC NULLS LAST, (o.promo_kind = 'highlight') ASC, ${qNorm ? 'score DESC, ' : ''}p.sort_label ASC, p.id ASC`
      : '(o.source IS NOT NULL OR p.household_id IS NOT NULL) DESC, score DESC, p.sort_label ASC, p.id ASC';
  const sql = `
    SELECT ${PRODUCT_SUMMARY_COLUMNS}, p.sort_label AS lbl, ${scoreSql} AS score, count(*) OVER () AS total_count
    FROM products p
    ${bestOfferJoin('$2')}
    WHERE ${where.join(' AND ')}
    ORDER BY ${orderBy}
    LIMIT $${params.length - 1} OFFSET $${params.length}`;
  const rows = await db.many<SearchRow>(sql, params);
  return { rows, total: rows.length ? Number(rows[0].total_count) : null };
}

/**
 * Recherche par mots (chaque mot doit apparaître, abréviations Leclerc comprises),
 * classée par pertinence (similarité trigramme, libellé commençant par le mot),
 * produits disponibles d'abord. Les produits personnels du foyer sont inclus.
 */
export async function searchProducts(db: Queryable, householdId: Uuid, q: ProductSearchQuery): Promise<Paged<ProductSummary>> {
  return pagedSearch(db, householdId, q.page, q.pageSize, {
    q: q.q?.trim() || undefined,
    rayon: q.rayon,
    food: q.food,
    availableOnly: q.availableOnly ?? true,
    custom: q.custom,
    promo: q.promo === true,
    mode: 'all',
  });
}

/**
 * Promotions actives (offre retenue du foyer en promotion aujourd'hui) : alimentaire d'abord,
 * puis remise décroissante (les simples mises en avant à la fin).
 */
export async function listPromos(
  db: Queryable,
  householdId: Uuid,
  q: { food?: boolean; rayon?: RayonCode; page?: number; pageSize?: number } = {},
): Promise<Paged<ProductSummary>> {
  return pagedSearch(db, householdId, q.page, q.pageSize, {
    rayon: q.rayon,
    food: q.food,
    availableOnly: true,
    custom: false,
    promo: true,
    order: 'promo',
    mode: 'all',
  });
}

async function pagedSearch(
  db: Queryable,
  householdId: Uuid,
  pageIn: number | undefined,
  pageSizeIn: number | undefined,
  o: Omit<SearchOptions, 'limit' | 'offset'>,
): Promise<Paged<ProductSummary>> {
  const page = Math.max(1, Math.floor(pageIn ?? 1));
  const pageSize = Math.min(100, Math.max(1, Math.floor(pageSizeIn ?? 30)));
  const pref = await getPriceSource(db, householdId);
  const { rows, total: found } = await searchRows(db, householdId, pref, { ...o, limit: pageSize, offset: (page - 1) * pageSize });
  let total = found ?? 0;
  if (found == null && page > 1) {
    const count = await searchRows(db, householdId, pref, { ...o, limit: 1, offset: 0 });
    total = count.total ?? 0;
  }
  return { items: rows.map(mapProductSummary), total, page, pageSize };
}

// =============================================================================
// Rapprochement ingrédient -> produit
// =============================================================================

/** Mots désignant un produit transformé : pénalisés quand l'ingrédient est un produit simple. */
const PREPARED_WORDS = new Set(
  [
    'chips', 'snack', 'snacks', 'biscuit', 'biscuits', 'aperitif', 'apero', 'crackers', 'cracker', 'croquette', 'croquettes',
    'patee', 'chat', 'chats', 'chien', 'chiens', 'bebe', 'bledina', 'blediner', 'plat', 'plats', 'cuisine', 'cuisinee',
    'cuisines', 'salade', 'pizza', 'pizzas', 'tarte', 'tartes', 'quiche', 'sandwich', 'wrap', 'wraps', 'soupe', 'veloute',
    'mouline', 'nuggets', 'cordon', 'pane', 'panes', 'panee', 'aromatise', 'aromatisee', 'saveur', 'saveurs', 'gout', 'arome',
    'sauce', 'sce', 'bonbon', 'bonbons', 'gateau', 'gateaux', 'glace', 'glaces', 'dessert', 'desserts', 'yaourt', 'barre',
    'barres', 'cereales', 'mousse', 'terrine', 'rillettes', 'preparation', 'prepa', 'kit', 'box', 'coffret', 'sirop',
    'boisson', 'nectar', 'compote', 'puree', 'gourde', 'gourdes', 'surimi', 'tartinable', 'tartinade', 'feuillete',
    'feuilletes', 'croustillant', 'croustillants', 'friand', 'beignet', 'beignets', 'chewing', 'gum', 'dragees', 'cookies',
    'cookie', 'brioche', 'viennoiserie', 'ravioli', 'raviolis', 'lasagne', 'lasagnes', 'parmentier', 'gratin', 'hachis',
    'risotto', 'paella', 'couscous', 'tajine', 'curry', 'nems', 'sushi', 'sushis', 'friandise', 'friandises', 'litiere',
    'dentastix', 'pedigree', 'whiskas', 'felix', 'sheba', 'friskies', 'purina', 'gaufrette', 'gaufrettes', 'petillant',
    'crepe', 'crepes', 'galette', 'galettes', 'confiserie', 'pastille', 'pastilles', 'infusion', 'the', 'farci', 'farcie',
    'farcies', 'farcis', 'tandoori', 'marine', 'marinee', 'cuit', 'cuite', 'roti', 'rotie', 'provencal', 'basquaise',
  ].map((w) => w),
);

/** Parfums / variantes : légère pénalité quand l'ingrédient est demandé nature (« lait » ≠ « lait vanille »). */
const FLAVOUR_WORDS = new Set([
  'vanille', 'chocolat', 'choco', 'chocolate', 'fraise', 'framboise', 'caramel', 'amande', 'noisette', 'coco', 'cacao',
  'banane', 'abricot', 'peche', 'pistache', 'cerise', 'mangue', 'myrtille', 'fruits', 'fruit', 'citron', 'miel',
  'cacahuete', 'speculoos', 'cafe', 'menthe', 'epice', 'epices', 'piment', 'ail', 'fine', 'herbes', 'truffe',
]);

export interface ProductCandidate {
  product: ProductSummary;
  /** Pertinence 0–1. */
  score: number;
}

function labelWords(lbl: string): string[] {
  return lbl
    .replace(/[^a-z0-9' ]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map(stem);
}

/**
 * Candidats pour un ingrédient (« penne », « crème fraîche », « poulet »…), du plus
 * au moins pertinent. Privilégie les produits bruts : les produits transformés
 * (chips, plats préparés, aliments pour animaux, bébé…) sont pénalisés quand le
 * texte ne les mentionne pas. Seulement des produits disponibles ; les produits
 * personnels du foyer sont inclus (et favorisés).
 */
export async function findProductCandidates(
  db: Queryable,
  householdId: Uuid,
  text: string,
  opts: { food?: boolean; limit?: number } = {},
): Promise<ProductCandidate[]> {
  const limit = Math.min(50, Math.max(1, opts.limit ?? 8));
  const words = searchWords(text);
  if (!words.length) return [];
  const pref = await getPriceSource(db, householdId);
  const wantsAnimals = words.some((w) => ['chat', 'chien', 'animal', 'animaux', 'croquette', 'litiere'].includes(w));
  const base: Omit<SearchOptions, 'mode'> = {
    q: words.join(' '),
    food: opts.food,
    availableOnly: true,
    limit: 80,
    offset: 0,
    excludeAnimals: !wantsAnimals,
  };
  let rows = (await searchRows(db, householdId, pref, { ...base, mode: 'all' })).rows;
  if (!rows.length && words.length > 1) rows = (await searchRows(db, householdId, pref, { ...base, mode: 'any' })).rows;
  if (!rows.length) return [];

  const queryWords = new Set(words);
  const mentionsBaby = words.some((w) => ['bebe', 'infantile', 'bledina'].includes(w));
  const expected = expectedRayon(text, opts.food);
  const scored = rows.map((r) => {
    const lw = labelWords(r.lbl);
    let s = Number(r.score) || 0; // similarité + bonus SQL (début de libellé, rayon attendu, produit perso, #AGD/#DC)
    // Tous les mots de la requête présents comme mots entiers (pluriel toléré)
    const whole = (w: string) => lw.some((x) => x === w);
    if (words.every(whole)) s += 0.15;
    // Le mot principal n'apparaît que dans un mot plus long (« lait » dans « laitue ») : autre produit
    else if (!whole(words[0])) s -= 0.25;
    if (expected && r.rayon === expected) s += 0.1;
    // Produits transformés non demandés
    const prepared = lw.filter((w) => PREPARED_WORDS.has(w) && !queryWords.has(w));
    if (prepared.length) s -= Math.min(0.6, 0.35 + 0.1 * (prepared.length - 1));
    if (lw.some((w) => FLAVOUR_WORDS.has(w) && !queryWords.has(w))) s -= 0.15;
    if (r.rayon === 'bebe' && !mentionsBaby) s -= 0.4;
    if (r.rayon === 'aperitif' && !words.some((w) => ['olive', 'cacahuete', 'pistache', 'amande', 'cajou', 'noix'].includes(w))) s -= 0.15;
    if (/^(#agd|#dc)/.test(normSearch(r.label))) s -= 0.15; // anti-gaspi / date courte : offre temporaire
    if (r.offer_price_cents == null) s -= 0.3;
    if (r.pack_qty == null) s -= 0.1;
    // Libellé très long par rapport à la requête : produit plus spécifique
    s -= Math.min(0.15, Math.max(0, lw.length - words.length - 3) * 0.02);
    return { row: r, raw: s };
  });
  scored.sort((a, b) => b.raw - a.raw || a.row.lbl.localeCompare(b.row.lbl));
  return scored.slice(0, limit).map(({ row, raw }) => ({
    product: mapProductSummary(row),
    score: Math.round(Math.min(1, Math.max(0, raw / 1.8)) * 100) / 100,
  }));
}

// =============================================================================
// Détail, mise à jour, produits personnels
// =============================================================================

interface ProductRow {
  id: number;
  ean: string;
  label: string;
  label_long: string | null;
  codelec: string | null;
  rayon: RayonCode;
  is_food: boolean;
  pack_qty: number | null;
  pack_unit: BaseUnit | null;
  pack_count: number | null;
  pack_source: ProductDetail['packSource'];
  image_url: string | null;
  off_image_url: string | null;
  nutrition: Nutrition | null;
  nutrition_source: 'catalog' | 'off' | null;
  allergens: AllergenCode[];
  nutriscore: string | null;
  off_checked_at: string | null;
  household_id: Uuid | null;
}

/** Produit visible par le foyer (404 sinon). */
export async function getVisibleProduct(db: Queryable, householdId: Uuid, id: number): Promise<ProductRow> {
  return db.one<ProductRow>(`SELECT * FROM products p WHERE p.id = $2 AND ${visibleTo('$1')}`, [householdId, id], 'Produit introuvable.');
}

/** Un EAN est interrogeable sur Open Food Facts (code public, pas un EAN interne « 2… »). */
export function isOffEligible(p: { ean: string; household_id: Uuid | null }): boolean {
  return p.household_id == null && /^\d{8,14}$/.test(p.ean) && !p.ean.startsWith('2');
}

export async function getProductDetail(db: Queryable, householdId: Uuid, id: number): Promise<ProductDetail> {
  const p = await getVisibleProduct(db, householdId, id);
  const summary = (await getProductSummaries(db, householdId, [id])).get(id);
  if (!summary) throw notFound('Produit introuvable.');
  const offers = await db.many<
    { source: PriceSource; price_cents: number; nivactif: number | null; available: boolean; updated_at: string; statut: number | null } & PromoRow
  >(
    `SELECT po.source, po.price_cents, po.nivactif, po.available, po.updated_at, po.statut, ${promoColumns('po')}
     FROM product_offers po
     WHERE po.product_id = $1 AND po.source IN ('drive', 'magasin') ORDER BY po.source`,
    [id],
  );
  const history = await db.many<{ source: PriceSource; price_cents: number; recorded_at: string }>(
    `SELECT source, price_cents, recorded_at FROM (
       SELECT source, price_cents, recorded_at FROM price_history
       WHERE product_id = $1 AND source IN ('drive', 'magasin')
       ORDER BY recorded_at DESC, id DESC LIMIT 100
     ) h ORDER BY recorded_at ASC`,
    [id],
  );
  return {
    ...summary,
    codelec: p.codelec,
    offers: offers.map(
      (o): ProductOfferDto => ({
        source: o.source,
        priceCents: o.price_cents,
        nivactif: o.nivactif,
        available: o.available,
        updatedAt: o.updated_at,
        statut: o.statut ?? null,
        promo: toProductPromo(o, o.price_cents, today()),
      }),
    ),
    priceHistory: history.map((h) => ({ source: h.source, priceCents: h.price_cents, recordedAt: h.recorded_at })),
    nutrition: p.nutrition && Object.keys(p.nutrition).length ? p.nutrition : null,
    nutritionSource: p.nutrition_source,
    allergens: p.allergens ?? [],
    nutriscore: p.nutriscore,
    packSource: p.pack_source,
    offCheckedAt: p.off_checked_at,
    offEligible: isOffEligible(p),
  };
}

function checkPack(qty: number | null | undefined, unit: BaseUnit | null | undefined, count: number | null | undefined): void {
  if (qty != null && (!Number.isFinite(qty) || qty <= 0 || qty > 1_000_000)) throw badRequest('Contenance invalide (nombre positif attendu).');
  if (count != null && (!Number.isInteger(count) || count < 1 || count > 1000)) throw badRequest('Nombre d’éléments invalide (entier de 1 à 1000).');
  if (qty != null && !unit) throw badRequest('Précisez l’unité de la contenance (g, ml ou pièce).');
}

/**
 * Correction d'un produit : contenance (pack_source « manual »), rayon, prix et libellé d'un produit perso.
 * Un produit Leclerc (household_id NULL) est partagé par tous les foyers et sa correction survit aux
 * réimports : seul l'administrateur de Kourses peut corriger sa contenance, son rayon ou « alimentaire ».
 */
export async function updateProduct(
  db: Queryable,
  householdId: Uuid,
  id: number,
  body: UpdateProductRequest,
  actor: { isAdmin: boolean },
): Promise<ProductDetail> {
  const p = await getVisibleProduct(db, householdId, id);
  const custom = p.household_id != null;
  if (!custom && (body.priceCents !== undefined || body.label !== undefined)) {
    throw forbidden('Le prix et le libellé d’un produit du catalogue Leclerc viennent de l’import et ne se modifient pas.');
  }
  if (!custom && !actor.isAdmin) {
    throw forbidden(
      'Ce produit Leclerc est partagé par tous les foyers : seul l’administrateur de Kourses peut corriger sa contenance ou son rayon.',
    );
  }
  // Colonne -> valeur (une colonne n'est affectée qu'une fois, la dernière valeur l'emporte).
  const values = new Map<string, unknown>();
  const set = (col: string, v: unknown) => values.set(col, v);

  const packTouched = body.packQty !== undefined || body.packUnit !== undefined || body.packCount !== undefined;
  if (packTouched) {
    const qty = body.packQty !== undefined ? body.packQty : p.pack_qty;
    const unit = body.packUnit !== undefined ? body.packUnit : p.pack_unit;
    const count = body.packCount !== undefined ? body.packCount : p.pack_count;
    if (qty == null) {
      set('pack_qty', null);
      set('pack_unit', null);
      set('pack_count', null);
    } else {
      checkPack(qty, unit, count);
      set('pack_qty', qty);
      set('pack_unit', unit);
      set('pack_count', count ?? 1);
    }
    set('pack_source', 'manual');
  }
  if (body.rayon !== undefined) {
    set('rayon', body.rayon);
    set('rayon_manual', true);
    if (body.isFood === undefined) set('is_food', RAYON_BY_CODE.get(body.rayon)?.isFood ?? p.is_food);
  }
  if (body.isFood !== undefined) {
    set('is_food', body.isFood);
    set('rayon_manual', true);
  }
  if (body.label !== undefined) {
    const label = body.label.trim();
    if (!label) throw badRequest('Le libellé ne peut pas être vide.');
    set('label', label);
  }
  if (values.size) {
    const params: unknown[] = [id, ...values.values()];
    const sets = [...values.keys()].map((col, i) => `${col} = $${i + 2}`);
    await db.exec(`UPDATE products SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`, params);
  }
  if (custom && body.priceCents !== undefined) await setCustomPrice(db, id, body.priceCents, false);
  return getProductDetail(db, householdId, id);
}

/** Prix d'un produit personnel (offre « manual »), historisé s'il change. */
async function setCustomPrice(db: Queryable, productId: number, priceCents: number | null, isEstimate: boolean): Promise<void> {
  if (priceCents == null) {
    await db.exec(`DELETE FROM product_offers WHERE product_id = $1 AND source = 'manual'`, [productId]);
    return;
  }
  if (!Number.isInteger(priceCents) || priceCents < 0 || priceCents > 10_000_000) throw badRequest('Prix invalide (centimes, entier positif).');
  const prev = await db.maybeOne<{ price_cents: number }>(
    `SELECT price_cents FROM product_offers WHERE product_id = $1 AND source = 'manual'`,
    [productId],
  );
  await db.exec(
    `INSERT INTO product_offers (product_id, source, price_cents, nivactif, available, price_is_estimate, updated_at)
     VALUES ($1, 'manual', $2, NULL, true, $3, now())
     ON CONFLICT (product_id, source) DO UPDATE
       SET price_cents = EXCLUDED.price_cents, available = true, price_is_estimate = EXCLUDED.price_is_estimate, updated_at = now()`,
    [productId, priceCents, isEstimate],
  );
  if (!prev || prev.price_cents !== priceCents) {
    await db.exec(`INSERT INTO price_history (product_id, source, price_cents) VALUES ($1, 'manual', $2)`, [productId, priceCents]);
  }
}

interface NewCustomProduct extends CreateProductRequest {
  customKey?: string | null;
  priceIsEstimate?: boolean;
}

async function insertCustomProduct(db: Queryable, householdId: Uuid, input: NewCustomProduct): Promise<number> {
  const label = input.label.trim();
  if (!label) throw badRequest('Le libellé est obligatoire.');
  const rayon: RayonCode = input.rayon ?? 'autre';
  const isFood = input.isFood ?? RAYON_BY_CODE.get(rayon)?.isFood ?? true;
  let packQty = input.packQty ?? null;
  let packUnit = input.packUnit ?? null;
  let packCount = input.packCount ?? null;
  let packSource: 'manual' | 'parsed' | null = packQty != null ? 'manual' : null;
  if (packQty == null) {
    const parsed = parsePackSize(label, null, { food: isFood });
    if (parsed) {
      packQty = parsed.packQty;
      packUnit = parsed.packUnit;
      packCount = parsed.packCount;
      packSource = 'parsed';
    }
  }
  checkPack(packQty, packUnit, packCount);
  const row = await db.one<{ id: number }>(
    `INSERT INTO products (ean, label, rayon, is_food, pack_qty, pack_unit, pack_count, pack_source, household_id, custom_key, rayon_manual)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, true) RETURNING id`,
    [`perso-${crypto.randomUUID()}`, label, rayon, isFood, packQty, packQty != null ? packUnit : null, packQty != null ? packCount ?? 1 : null, packSource, householdId, input.customKey ?? null],
  );
  if (input.priceCents != null) await setCustomPrice(db, Number(row.id), input.priceCents, input.priceIsEstimate ?? false);
  return Number(row.id);
}

export async function createCustomProduct(db: Queryable, householdId: Uuid, input: CreateProductRequest): Promise<ProductDetail> {
  const id = await insertCustomProduct(db, householdId, input);
  return getProductDetail(db, householdId, id);
}

export async function deleteCustomProduct(db: Queryable, householdId: Uuid, id: number): Promise<void> {
  const p = await getVisibleProduct(db, householdId, id);
  if (p.household_id == null) throw forbidden('Seuls les produits personnels du foyer peuvent être supprimés.');
  await db.exec('DELETE FROM products WHERE id = $1 AND household_id = $2', [id, householdId]);
}

/** Crée les produits frais courants à prix indicatifs (les produits déjà créés par le pack sont conservés). */
export async function createFreshPack(db: Queryable, householdId: Uuid): Promise<FreshPackResponse> {
  const existing = await db.many<{ custom_key: string }>(
    `SELECT custom_key FROM products WHERE household_id = $1 AND custom_key LIKE 'fresh:%'`,
    [householdId],
  );
  const have = new Set(existing.map((r) => r.custom_key));
  let created = 0;
  for (const item of FRESH_PACK) {
    const key = `fresh:${item.key}`;
    if (have.has(key)) continue;
    await insertCustomProduct(db, householdId, {
      label: item.label,
      rayon: item.rayon,
      isFood: true,
      priceCents: item.priceCents,
      packQty: item.packQty,
      packUnit: item.packUnit,
      packCount: item.packCount ?? 1,
      customKey: key,
      priceIsEstimate: true,
    });
    created++;
  }
  const pref = await getPriceSource(db, householdId);
  const rows = await db.many<ProductSummaryRow>(
    `SELECT ${PRODUCT_SUMMARY_COLUMNS} FROM products p ${bestOfferJoin('$2')}
     WHERE p.household_id = $1 AND p.custom_key LIKE 'fresh:%'
     ORDER BY p.rayon, p.label`,
    [householdId, pref],
  );
  return { created, skipped: FRESH_PACK.length - created, products: rows.map(mapProductSummary) };
}

// =============================================================================
// Statistiques, imports
// =============================================================================

export async function getCatalogStats(db: Queryable, householdId: Uuid): Promise<CatalogStats> {
  const totals = await db.one<{ total: number; available: number; with_pack: number; with_nutrition: number; custom: number }>(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE p.household_id IS NOT NULL OR EXISTS (
              SELECT 1 FROM product_offers po WHERE po.product_id = p.id AND po.available))::int AS available,
            count(*) FILTER (WHERE p.pack_qty IS NOT NULL)::int AS with_pack,
            count(*) FILTER (WHERE p.nutrition IS NOT NULL)::int AS with_nutrition,
            count(*) FILTER (WHERE p.household_id IS NOT NULL)::int AS custom
     FROM products p WHERE ${visibleTo('$1')}`,
    [householdId],
  );
  const bySource = await db.many<{ source: PriceSource; offers: number; available: number; last_import_at: string | null }>(
    `SELECT s.source,
            (SELECT count(*) FROM product_offers po WHERE po.source = s.source)::int AS offers,
            (SELECT count(*) FROM product_offers po WHERE po.source = s.source AND po.available)::int AS available,
            (SELECT max(finished_at) FROM catalog_imports ci
             WHERE ci.status = 'done' AND (ci.source = s.source OR s.source = ANY(ci.sources))) AS last_import_at
     FROM (VALUES ('drive'), ('magasin')) AS s(source)`,
  );
  const promos = await db.one<{ n: number }>(
    `SELECT count(DISTINCT pp.product_id)::int AS n FROM product_offers pp
     WHERE pp.available AND ${activePromoSql('pp')}`,
  );
  const byRayon = await db.many<{ rayon: RayonCode; count: number }>(
    `SELECT p.rayon, count(*)::int AS count FROM products p
     WHERE ${visibleTo('$1')} AND (p.household_id IS NOT NULL OR EXISTS (
       SELECT 1 FROM product_offers po WHERE po.product_id = p.id AND po.available))
     GROUP BY p.rayon ORDER BY count DESC`,
    [householdId],
  );
  return {
    totalProducts: totals.total,
    availableProducts: totals.available,
    bySource: bySource.map((s) => ({ source: s.source, offers: s.offers, available: s.available, lastImportAt: s.last_import_at })),
    byRayon: byRayon.filter((r) => RAYON_BY_CODE.has(r.rayon)),
    withPackSize: totals.with_pack,
    withNutrition: totals.with_nutrition,
    customProducts: totals.custom,
    activePromos: promos.n,
  };
}

/** Offres et promotions actives par source et par mécanique (CLI, supervision). */
export async function getActivePromoCounts(
  db: Queryable,
): Promise<{ source: PriceSource; offers: number; available: number; activePromos: number; byKind: Partial<Record<PromoKind, number>> }[]> {
  const rows = await db.many<{ source: PriceSource; offers: number; available: number; kind: PromoKind | null; n: number }>(
    `SELECT s.source,
            (SELECT count(*) FROM product_offers po WHERE po.source = s.source)::int AS offers,
            (SELECT count(*) FROM product_offers po WHERE po.source = s.source AND po.available)::int AS available,
            k.kind, coalesce(k.n, 0)::int AS n
     FROM (VALUES ('drive'), ('magasin')) AS s(source)
     LEFT JOIN LATERAL (
       SELECT pp.promo_kind AS kind, count(*) AS n FROM product_offers pp
       WHERE pp.source = s.source AND pp.available AND ${activePromoSql('pp')}
       GROUP BY pp.promo_kind
     ) k ON true
     ORDER BY s.source, k.n DESC NULLS LAST`,
  );
  const out = new Map<PriceSource, { source: PriceSource; offers: number; available: number; activePromos: number; byKind: Partial<Record<PromoKind, number>> }>();
  for (const r of rows) {
    const e = out.get(r.source) ?? { source: r.source, offers: r.offers, available: r.available, activePromos: 0, byKind: {} };
    if (r.kind) {
      e.byKind[r.kind] = r.n;
      e.activePromos += r.n;
    }
    out.set(r.source, e);
  }
  return [...out.values()];
}

export interface CatalogImportRow {
  id: Uuid;
  source: PriceSource | 'unified';
  sources?: PriceSource[] | null;
  filename: string | null;
  status: 'running' | 'done' | 'failed';
  rows_total: number;
  rows_imported: number;
  rows_skipped: number;
  price_changes: number;
  error: string | null;
  started_at: string;
  finished_at: string | null;
  new_products: number;
  retired_offers: number;
  unavailable_rows: number;
}

export function mapImport(r: CatalogImportRow): CatalogImportDto {
  return {
    id: r.id,
    source: r.source,
    sources: r.sources ?? (r.source === 'unified' ? [] : [r.source]),
    filename: r.filename,
    status: r.status,
    rowsTotal: r.rows_total,
    rowsImported: r.rows_imported,
    rowsSkipped: r.rows_skipped,
    priceChanges: r.price_changes,
    error: r.error,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
    newProducts: r.new_products,
    unavailableRows: r.unavailable_rows,
    retiredOffers: r.retired_offers,
  };
}

/** Battement de cœur figé au-delà duquel un import « en cours » est considéré comme interrompu. */
export const STALE_IMPORT_MINUTES = 10;

/**
 * Marque comme échoués les imports « en cours » interrompus : battement de cœur figé
 * depuis STALE_IMPORT_MINUTES, ou tous (`all`) — à appeler au démarrage du serveur,
 * puisqu'aucun import ne peut alors être en cours.
 */
export async function failStaleImports(db: Queryable, opts: { all?: boolean } = {}): Promise<number> {
  return db.exec(
    `UPDATE catalog_imports
     SET status = 'failed', finished_at = now(),
         error = 'Import interrompu (arrêt ou redémarrage du serveur). Relancez-le.'
     WHERE status = 'running' AND ($1::boolean OR heartbeat_at < now() - make_interval(mins => $2))`,
    [opts.all === true, STALE_IMPORT_MINUTES],
  );
}

export async function listImports(db: Queryable, limit = 20): Promise<CatalogImportDto[]> {
  await failStaleImports(db);
  const rows = await db.many<CatalogImportRow>('SELECT * FROM catalog_imports ORDER BY started_at DESC LIMIT $1', [limit]);
  return rows.map(mapImport);
}

export async function getImport(db: Queryable, id: Uuid): Promise<CatalogImportDto> {
  await failStaleImports(db);
  return mapImport(await db.one<CatalogImportRow>('SELECT * FROM catalog_imports WHERE id = $1', [id], 'Import introuvable.'));
}
