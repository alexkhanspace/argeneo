import { z } from 'zod';
import type { BaseUnit, IngredientMatchResponse, ProductSummary, UnitCode, Uuid } from '@shared/api-types';
import type { Queryable } from '../../db/pool';
import { getGemini, type GeminiClient } from '../../services/gemini';
import {
  describeQualityPrefs,
  loadQualityPrefs,
  qualityBonus,
  qualitySummaryFr,
  tagQualityPrefs,
  wantsLabelledProducts,
  type ResolvedQualityPrefs,
} from '../catalog/quality';
import { findProductCandidates, getProductSummaries, getVisibleProduct, type ProductCandidate } from '../catalog/service';
import { isNotPurchasedKey, keyOf, normName } from './ingredients';
import { pricePerThousand } from './pricing';

/**
 * Rapprochement ingrédient -> produit du catalogue, mémorisé par foyer dans
 * `ingredient_product_links` :
 *   - source 'user'   : choisi par le foyer (confirmé, jamais remplacé automatiquement) ;
 *   - source 'gemini' : choisi par Gemini parmi les meilleurs candidats (non confirmé) ;
 *   - source 'auto'   : meilleur candidat de findProductCandidates (non confirmé).
 * Un lien non confirmé dont le produit n'est plus disponible est recherché à nouveau.
 * Les recherches sans résultat sont notées dans `ingredient_match_misses` pour ne pas
 * être relancées tant que le catalogue (import, produits personnels) n'a pas changé.
 *
 * Deux usages distincts d'un même classement (rankCandidates) :
 *   - PORTION : le lien (moins cher au kilo parmi les équivalents) chiffre une portion de recette ;
 *   - ACHAT : la liste de courses choisit parmi les équivalents (findEquivalentProducts) le
 *     conditionnement le moins cher en caisse pour le besoin de la semaine — sauf lien confirmé.
 *
 * Préférences de qualité du foyer (réglage `quality`, catalog/quality.ts) : le lien automatique est
 * le moins cher au kilo CORRIGÉ du bonus de chaque produit (bio, Label Rouge, premier prix évité…) ;
 * les équivalents restent les mêmes produits, marqués des préférences pour la liste de courses
 * (choosePurchase). Un lien confirmé par le foyer n'est jamais remplacé.
 */

/** Score minimal (0–1) pour retenir automatiquement un candidat. */
export const MIN_AUTO_SCORE = 0.3;
/**
 * Candidats jugés équivalents au meilleur (écart de score) : le moins cher au kilo (au litre, à la
 * pièce) devient le lien de l'ingrédient (portion) ; la liste de courses achète parmi eux le
 * conditionnement le moins cher en caisse pour le besoin de la semaine.
 */
const PRICE_WINDOW = 0.15;
/** À défaut, un candidat chiffrable est préféré au meilleur s'il le suit de moins de cet écart. */
const COSTABLE_TOLERANCE = 0.2;
/** Prix unitaire anormalement bas (contenance mal lue) : écarté en dessous de cette fraction du prix médian. */
const OUTLIER_RATIO = 0.35;
/** Durée de validité d'une recherche infructueuse. */
const MISS_TTL = "interval '7 days'";
/** Candidats examinés par ingrédient (davantage quand le foyer recherche des produits labellisés). */
const CANDIDATE_LIMIT = 8;
const LABELLED_CANDIDATE_LIMIT = 14;

function candidateLimit(prefs: ResolvedQualityPrefs | null | undefined): number {
  return prefs && wantsLabelledProducts(prefs) ? LABELLED_CANDIDATE_LIMIT : CANDIDATE_LIMIT;
}

/**
 * Candidats examinés : les CANDIDATE_LIMIT premiers, plus, au-delà, ceux que les préférences du foyer
 * favorisent nettement (bio, Label Rouge, labels en priorité qualité) — la recherche élargie ne
 * modifie pas le choix des autres ingrédients.
 */
export function preferredCandidates(cands: ProductCandidate[], prefs: ResolvedQualityPrefs | null | undefined): ProductCandidate[] {
  if (!prefs || cands.length <= CANDIDATE_LIMIT) return cands;
  return cands.filter((c, i) => i < CANDIDATE_LIMIT || qualityBonus(c.product, prefs).bonus >= 0.15);
}

export type LinkSource = 'auto' | 'gemini' | 'user';

export interface ResolvedLink {
  ingredientKey: string;
  product: ProductSummary | null;
  confirmed: boolean;
  source: LinkSource | null;
  /** Ingrédient qui ne s'achète pas (eau du robinet) : coût nul, hors liste de courses. */
  notPurchased: boolean;
}

export interface LinkRequest {
  key: string;
  baseUnit?: BaseUnit | null;
  /** Unité saisie (pièce, botte, boîte…), pour chiffrer les produits vendus à la pièce. */
  unit?: UnitCode | null;
  gramsPerPiece?: number | null;
}

interface LinkRow {
  ingredient_key: string;
  product_id: number;
  confirmed: boolean;
  source: LinkSource;
}

// =============================================================================
// Texte de recherche
// =============================================================================

/** Termes de recherche plus efficaces dans les libellés Leclerc pour certains ingrédients génériques. */
const SEARCH_ALIASES: [RegExp, string][] = [
  [/^parmesan( rape)?$/, 'parmigiano'],
  [/^(pate|pate seche|pates seches)$/, 'spaghetti'],
  [/^tomate concassee/, 'concasse tomate'],
  [/^jambon (blanc|cuit|de paris)/, 'jambon superieur'],
  [/^riz (arborio|a risotto|pour risotto|carnaroli)/, 'riz risotto'],
  [/^champignon de paris/, 'champignon'],
  [/^champignon frais/, 'champignon'],
  [/^citron$/, 'citron jaune'],
  [/^sucre$/, 'sucre poudre'],
  [/^gousse d'ail/, 'ail'],
  [/^pate a tarte/, 'pate brisee'],
  [/^poulet( fermier| entier| roti| label rouge)+$/, 'poulet'],
  [/^creme$/, 'creme fraiche'],
  [/^(boeuf hache|viande hachee de boeuf|viande de boeuf hachee|hache de boeuf)/, 'viande hachee'],
  [/^noix de muscade/, 'muscade'],
  [/^thon au naturel/, 'thon naturel'],
  [/^feuille de lasagne/, 'lasagne'],
  [/^filet d'anchois/, 'anchois'],
  [/^salade verte$/, 'salade'],
  [/^oignon$/, 'oignon jaune'],
  [/^huile$/, 'huile tournesol'],
  [/^(cube de bouillon|bouillon cube|tablette de bouillon) ?/, 'bouillon '],
  [/^lait$/, 'lait demi ecreme'],
  [/^curry en poudre/, 'curry'],
  [/^gingembre frais/, 'gingembre'],
  [/^pomme de terre (a chair ferme|nouvelle|grenaille)/, 'pomme de terre'],
];

/** Texte envoyé à findProductCandidates pour une clé d'ingrédient. */
export function searchTextForKey(key: string): string {
  for (const [re, alias] of SEARCH_ALIASES) {
    if (re.test(key)) return key.replace(re, alias).replace(/\s+/g, ' ').trim();
  }
  return key;
}

// =============================================================================
// Choix d'un candidat
// =============================================================================

/** Variantes à éviter quand l'ingrédient ne les demande pas (beurre allégé, lait délactosé…). */
const VARIANT_WORDS = /\b(allege|allegee|legere?|light|minceur|delactose|sans lactose|sans gluten|ss gluten|sans sel|bebe|infantile)\b|-\s?\d+\s?%|^#(agd|dc)\b/;

/** Produits à écarter pour certains ingrédients (jambon blanc ≠ jambon sec, lardons de porc…). */
const KEY_EXCLUSIONS: [RegExp, RegExp][] = [
  [/^jambon( blanc| cuit| de paris| superieur)?$/, /\b(sec|cru|serrano|parme|bayonne|fume|fumee|griller|poeler|truffe|pata|iberique|forets?|dinde|poulet|volaille)\b/],
  [/^lardon/, /\b(vol|volaille|dinde|poulet)\b/],
  [/^creme( fraiche| liquide| epaisse| entiere)*$/, /\b(anglaise|dessert|brulee|glacee|caramel|chocolat|marron|coco|soja|avoine|riz)\b/],
  [/^lait( demi.?ecreme| entier| ecreme| frais)?$/, /\b(coco|amande|soja|avoine|riz|choco|chocolat|fraise|vanille|concentre|poudre|infantile|croissance|fermente)\b/],
  [/^beurre( dou| doux| demi.?sel)?$/, /\b(cacahuete|cacao|karite)\b|\b[1-7]\d\s?%/],
  [/^tomate$/, /\b(cerise|cocktail|coktail|sechee?s?|confite?s?|concasse|pelee?s?|pulpe|coulis|sauce|ketchup|farcie?s?|cerises)\b/],
  // Poulet entier : pas de morceaux (« Cuisses de poulet », « Blancs de poulet » : pluriels compris).
  [
    /^poulet( fermier| entier| roti| label rouge| jaune)*$/,
    /\b(panes?|nuggets?|roti|cuits?|tandoori|filets?|cuisses?|ailes?|pilons?|escalopes?|aiguillettes?|eminces?|emincees?|brochettes?|haches?|hachees?|manchons?|morceaux)\b|\bblancs? (de|du)\b/,
  ],
  [/^(oeuf|oeufs)$/, /\b(caille|choco|chocolat|paques|lump)\b/],
];

function excludedFor(key: string | undefined, label: string): boolean {
  if (!key) return false;
  const l = normName(label);
  return KEY_EXCLUSIONS.some(([k, bad]) => k.test(key) && bad.test(l));
}

function variantPenalty(key: string | undefined, label: string): number {
  const m = VARIANT_WORDS.exec(normName(label));
  if (!m) return 0;
  const word = m[0].replace(/^#/, '').trim();
  return key && normName(key).includes(word) ? 0 : 0.15;
}

/** Le produit permet-il de chiffrer une quantité exprimée dans `baseUnit` ? */
export function isCostable(p: ProductSummary, req: Partial<LinkRequest> = {}): boolean {
  return pricePerThousand(p, req.baseUnit ?? null, req.unit ?? null, req.gramsPerPiece ?? null, req.key) != null;
}

interface RankedCandidate {
  c: ProductCandidate;
  /** Score corrigé (variante non demandée pénalisée). */
  s: number;
  variant: boolean;
}

/**
 * Classement d'un ingrédient (mêmes règles pour la portion et pour l'achat) :
 *   - `chosen` : produit retenu pour le LIEN ingrédient → produit, qui sert à estimer une portion
 *     (coût proportionnel des recettes) : parmi les candidats équivalents au meilleur, le moins cher
 *     à l'unité (kilo, litre, pièce), hors variantes non demandées et prix aberrants ; null si aucun
 *     candidat n'atteint le score minimal ;
 *   - `equivalents` : ces candidats équivalents (même produit demandé, pas de variante non demandée,
 *     prix au kilo plausible), du moins cher au plus cher à l'unité — parmi eux, la liste de courses
 *     choisit le conditionnement le moins cher EN CAISSE pour le besoin de la semaine
 *     (shopping/purchase.ts). Contient toujours `chosen`.
 * Avec des préférences de qualité (`prefs`), `chosen` est le moins cher à l'unité corrigé du bonus de
 * chaque produit (prix / (1 + bonus)) et les équivalents sont triés de même ; sans préférences, le
 * classement est celui du prix seul.
 */
export function rankCandidates(
  cands: ProductCandidate[],
  req: Partial<LinkRequest> = {},
  prefs: ResolvedQualityPrefs | null = null,
): { chosen: ProductCandidate | null; equivalents: ProductCandidate[] } {
  const scored: RankedCandidate[] = cands
    .filter((c) => !excludedFor(req.key, c.product.label))
    .map((c) => {
      const penalty = variantPenalty(req.key, c.product.label);
      return { c, s: c.score - penalty, variant: penalty > 0 };
    })
    .filter((x) => x.s >= MIN_AUTO_SCORE)
    .sort((a, b) => b.s - a.s);
  if (!scored.length) return { chosen: null, equivalents: [] };
  const best = scored[0].s;
  const price = (p: ProductSummary) => pricePerThousand(p, req.baseUnit ?? null, req.unit ?? null, req.gramsPerPiece ?? null, req.key);
  const priced = scored
    .filter((x) => x.s >= best - PRICE_WINDOW)
    .map((x) => ({ ...x, ppk: price(x.c.product) }))
    .filter((x): x is typeof x & { ppk: number } => x.ppk != null && x.ppk > 0);
  // Une variante (allégé, sans sel…) n'est retenue que s'il n'y a pas d'équivalent nature.
  const pool = priced.some((x) => !x.variant) ? priced.filter((x) => !x.variant) : priced;
  if (pool.length) {
    const byPrice = [...pool].sort((a, b) => a.ppk - b.ppk || b.s - a.s);
    // Préférences de qualité : prix à l'unité corrigé du bonus du produit (ordre inchangé sans préférences).
    const byPreference = <T extends { c: ProductCandidate; ppk: number }>(xs: T[]): T[] => {
      if (!prefs) return xs;
      const adjusted = new Map(xs.map((x) => [x, x.ppk / (1 + qualityBonus(x.c.product, prefs).bonus)]));
      return [...xs].sort((a, b) => (adjusted.get(a) as number) - (adjusted.get(b) as number));
    };
    if (byPrice.length === 2) {
      // Deux prix très éloignés : impossible de savoir lequel est faux, on suit le classement de la recherche.
      if (byPrice[0].ppk < byPrice[1].ppk * OUTLIER_RATIO) return { chosen: pool[0].c, equivalents: [pool[0].c] };
      const ranked = byPreference(byPrice);
      return { chosen: ranked[0].c, equivalents: ranked.map((x) => x.c) };
    }
    // Un prix très inférieur à la médiane trahit une contenance mal lue.
    const median = byPrice[Math.floor(byPrice.length / 2)].ppk;
    const plausible = byPreference(byPrice.filter((x) => x.ppk >= median * OUTLIER_RATIO));
    const chosen = (plausible[0] ?? pool[0]).c;
    return { chosen, equivalents: plausible.length ? plausible.map((x) => x.c) : [chosen] };
  }
  const costable = scored.find((x) => x.s >= best - COSTABLE_TOLERANCE && price(x.c.product) != null);
  const chosen = (costable ?? scored[0]).c;
  return { chosen, equivalents: [chosen] };
}

/**
 * Produit retenu automatiquement parmi les candidats de findProductCandidates (null si
 * aucun n'atteint le score minimal) : parmi les candidats équivalents au meilleur, le
 * moins cher à l'unité (kilo, litre, pièce), hors variantes non demandées et prix aberrants.
 * C'est le produit qui sert à estimer une portion ; le produit à ACHETER pour la semaine est
 * choisi par la liste de courses parmi les équivalents (rankCandidates).
 */
export function pickCandidate(
  cands: ProductCandidate[],
  req: Partial<LinkRequest> = {},
  prefs: ResolvedQualityPrefs | null = null,
): ProductCandidate | null {
  return rankCandidates(cands, req, prefs).chosen;
}

/**
 * Produits équivalents pour un lot d'ingrédients (une entrée par clé ayant au moins un
 * candidat) : candidats de findProductCandidates retenus par rankCandidates. Sert à la liste de
 * courses (format le moins cher en caisse, promotions équivalentes) ; ne mémorise rien. Chaque liste
 * est marquée des préférences de qualité du foyer (tagQualityPrefs) : choosePurchase les applique.
 * `opts.prefs` remplace les préférences enregistrées (tests, simulations).
 */
export async function findEquivalentProducts(
  db: Queryable,
  householdId: Uuid,
  requests: LinkRequest[],
  opts: { concurrency?: number; prefs?: ResolvedQualityPrefs } = {},
): Promise<Map<string, ProductSummary[]>> {
  const byKey = new Map<string, LinkRequest>();
  for (const r of requests) if (r.key && !isNotPurchasedKey(r.key) && !byKey.has(r.key)) byKey.set(r.key, r);
  const out = new Map<string, ProductSummary[]>();
  const todo = [...byKey.values()];
  if (!todo.length) return out;
  const prefs = opts.prefs ?? (await loadQualityPrefs(db, householdId));
  const limit = candidateLimit(prefs);
  const concurrency = Math.max(1, opts.concurrency ?? 4);
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const req = todo[next++];
      const candidates = preferredCandidates(await findProductCandidates(db, householdId, searchTextForKey(req.key), { food: true, limit }), prefs);
      const { equivalents } = rankCandidates(candidates, req, prefs);
      if (equivalents.length) out.set(req.key, tagQualityPrefs(equivalents.map((c) => c.product), prefs));
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, todo.length) }, worker));
  return out;
}

// =============================================================================
// Accès aux liens
// =============================================================================

async function loadLinks(db: Queryable, householdId: Uuid, keys: string[]): Promise<Map<string, LinkRow>> {
  const map = new Map<string, LinkRow>();
  if (!keys.length) return map;
  const rows = await db.many<LinkRow>(
    `SELECT ingredient_key, product_id, confirmed, source FROM ingredient_product_links
     WHERE household_id = $1 AND ingredient_key = ANY($2::text[])`,
    [householdId, keys],
  );
  for (const r of rows) map.set(r.ingredient_key, { ...r, product_id: Number(r.product_id) });
  return map;
}

/** Clés pour lesquelles une recherche récente n'a rien donné (catalogue inchangé depuis). */
async function loadValidMisses(db: Queryable, householdId: Uuid, keys: string[]): Promise<Set<string>> {
  if (!keys.length) return new Set();
  const rows = await db.many<{ ingredient_key: string }>(
    `SELECT m.ingredient_key FROM ingredient_match_misses m
     WHERE m.household_id = $1 AND m.ingredient_key = ANY($2::text[])
       AND m.checked_at > now() - ${MISS_TTL}
       AND m.checked_at >= coalesce(greatest(
             (SELECT max(finished_at) FROM catalog_imports WHERE status = 'done'),
             (SELECT max(updated_at) FROM products WHERE household_id = $1)
           ), '-infinity'::timestamptz)`,
    [householdId, keys],
  );
  return new Set(rows.map((r) => r.ingredient_key));
}

/**
 * Mémorise un lien automatique (non confirmé, source 'auto') : jamais à la place d'un lien confirmé
 * par le foyer. Utilisé par le rapprochement et par la liste de courses (promotion adoptée).
 */
export async function storeAutoLink(db: Queryable, householdId: Uuid, key: string, productId: number): Promise<void> {
  await db.exec(
    `INSERT INTO ingredient_product_links (household_id, ingredient_key, product_id, confirmed, source, updated_at)
     VALUES ($1, $2, $3, false, 'auto', now())
     ON CONFLICT (household_id, ingredient_key) DO UPDATE
       SET product_id = EXCLUDED.product_id, source = 'auto', updated_at = now()
       WHERE NOT ingredient_product_links.confirmed`,
    [householdId, key, productId],
  );
  await db.exec('DELETE FROM ingredient_match_misses WHERE household_id = $1 AND ingredient_key = $2', [householdId, key]);
}

/**
 * Oublie les liens automatiques (sources 'auto' et 'gemini', non confirmés) du foyer : ils seront
 * recherchés à nouveau, avec les préférences de qualité actuelles. Les liens confirmés restent.
 */
export async function resetAutomaticLinks(db: Queryable, householdId: Uuid): Promise<number> {
  return db.exec('DELETE FROM ingredient_product_links WHERE household_id = $1 AND NOT confirmed', [householdId]);
}

async function storeMiss(db: Queryable, householdId: Uuid, key: string): Promise<void> {
  await db.exec(
    `INSERT INTO ingredient_match_misses (household_id, ingredient_key, checked_at) VALUES ($1, $2, now())
     ON CONFLICT (household_id, ingredient_key) DO UPDATE SET checked_at = now()`,
    [householdId, key],
  );
}

/** Recherche le meilleur produit et mémorise le résultat (lien 'auto' ou recherche infructueuse). */
async function searchAndStore(
  db: Queryable,
  householdId: Uuid,
  req: LinkRequest,
  prefs: ResolvedQualityPrefs | null,
): Promise<{ chosen: ProductCandidate | null; candidates: ProductCandidate[] }> {
  const found = await findProductCandidates(db, householdId, searchTextForKey(req.key), { food: true, limit: candidateLimit(prefs) });
  const candidates = preferredCandidates(found, prefs);
  const chosen = pickCandidate(candidates, req, prefs);
  if (chosen) await storeAutoLink(db, householdId, req.key, chosen.product.id);
  else await storeMiss(db, householdId, req.key);
  return { chosen, candidates };
}

function usable(link: LinkRow | undefined, product: ProductSummary | undefined): boolean {
  if (!link || !product) return false;
  return link.confirmed || product.priceCents != null;
}

// =============================================================================
// API du module
// =============================================================================

/**
 * Produits associés à un lot d'ingrédients (une entrée par clé). Recherche et mémorise
 * les liens manquants (au plus `maxSearches` recherches, toutes par défaut) ; au-delà,
 * l'ingrédient reste sans produit jusqu'à un prochain appel.
 */
export async function ensureIngredientLinks(
  db: Queryable,
  householdId: Uuid,
  requests: LinkRequest[],
  opts: { maxSearches?: number } = {},
): Promise<Map<string, ResolvedLink>> {
  const byKey = new Map<string, LinkRequest>();
  for (const r of requests) if (r.key && !byKey.has(r.key)) byKey.set(r.key, r);
  const keys = [...byKey.keys()];
  const out = new Map<string, ResolvedLink>();
  if (!keys.length) return out;

  const links = await loadLinks(db, householdId, keys);
  const products = await getProductSummaries(db, householdId, [...links.values()].map((l) => l.product_id));

  const pending: LinkRequest[] = [];
  for (const key of keys) {
    const link = links.get(key);
    const product = link ? products.get(link.product_id) : undefined;
    if (link?.confirmed && product) {
      out.set(key, { ingredientKey: key, product, confirmed: true, source: link.source, notPurchased: false });
    } else if (isNotPurchasedKey(key)) {
      out.set(key, { ingredientKey: key, product: null, confirmed: false, source: null, notPurchased: true });
    } else if (usable(link, product)) {
      out.set(key, { ingredientKey: key, product: product ?? null, confirmed: false, source: link!.source, notPurchased: false });
    } else {
      // Pas de lien, ou lien non confirmé vers un produit devenu indisponible.
      out.set(key, { ingredientKey: key, product: product ?? null, confirmed: false, source: link?.source ?? null, notPurchased: false });
      pending.push(byKey.get(key)!);
    }
  }
  if (!pending.length) return out;

  const misses = await loadValidMisses(db, householdId, pending.map((p) => p.key));
  const limit = opts.maxSearches ?? Number.POSITIVE_INFINITY;
  let searches = 0;
  let prefs: ResolvedQualityPrefs | null = null;
  for (const req of pending) {
    if (misses.has(req.key)) continue;
    if (searches >= limit) break;
    searches++;
    prefs ??= await loadQualityPrefs(db, householdId);
    const { chosen } = await searchAndStore(db, householdId, req, prefs);
    if (chosen) out.set(req.key, { ingredientKey: req.key, product: chosen.product, confirmed: false, source: 'auto', notPurchased: false });
  }
  return out;
}

/**
 * Produit associé à un ingrédient : 1) lien mémorisé ; 2) sinon meilleur candidat du
 * catalogue (score ≥ MIN_AUTO_SCORE), mémorisé en lien 'auto' non confirmé.
 */
export async function matchIngredient(
  db: Queryable,
  householdId: Uuid,
  key: string,
  opts: { gramsPerPiece?: number | null; baseUnit?: BaseUnit | null } = {},
): Promise<ResolvedLink> {
  const res = await ensureIngredientLinks(db, householdId, [{ key, gramsPerPiece: opts.gramsPerPiece, baseUnit: opts.baseUnit }]);
  return res.get(key) ?? { ingredientKey: key, product: null, confirmed: false, source: null, notPurchased: false };
}

/** GET /ingredients/match : lien courant (recherché si absent) + candidats. */
export async function getIngredientMatch(db: Queryable, householdId: Uuid, name: string): Promise<IngredientMatchResponse> {
  const key = keyOf(name);
  if (!key) return { ingredientKey: '', linked: null, confirmed: false, candidates: [], source: null, notPurchased: false };
  const link = await matchIngredient(db, householdId, key);
  const candidates = await findProductCandidates(db, householdId, searchTextForKey(key), { food: true, limit: 8 });
  return {
    ingredientKey: key,
    linked: link.product,
    confirmed: link.confirmed,
    candidates: candidates.map((c) => ({ product: c.product, score: c.score })),
    source: link.source,
    notPurchased: link.notPurchased,
  };
}

/**
 * PUT /ingredients/links/:ingredientKey : lien choisi par le foyer (confirmé, source
 * 'user') ; `productId` null oublie le lien (retour au rapprochement automatique).
 */
export async function setIngredientLink(db: Queryable, householdId: Uuid, rawKey: string, productId: number | null): Promise<IngredientMatchResponse> {
  const key = keyOf(rawKey);
  if (!key) return { ingredientKey: '', linked: null, confirmed: false, candidates: [], source: null, notPurchased: false };
  let linked: ProductSummary | null = null;
  if (productId == null) {
    await db.exec('DELETE FROM ingredient_product_links WHERE household_id = $1 AND ingredient_key = $2', [householdId, key]);
    await db.exec('DELETE FROM ingredient_match_misses WHERE household_id = $1 AND ingredient_key = $2', [householdId, key]);
  } else {
    await getVisibleProduct(db, householdId, productId); // 404 si invisible pour ce foyer
    await db.exec(
      `INSERT INTO ingredient_product_links (household_id, ingredient_key, product_id, confirmed, source, updated_at)
       VALUES ($1, $2, $3, true, 'user', now())
       ON CONFLICT (household_id, ingredient_key) DO UPDATE
         SET product_id = EXCLUDED.product_id, confirmed = true, source = 'user', updated_at = now()`,
      [householdId, key, productId],
    );
    await db.exec('DELETE FROM ingredient_match_misses WHERE household_id = $1 AND ingredient_key = $2', [householdId, key]);
    linked = (await getProductSummaries(db, householdId, [productId])).get(productId) ?? null;
  }
  const candidates = await findProductCandidates(db, householdId, searchTextForKey(key), { food: true, limit: 8 });
  return {
    ingredientKey: key,
    linked,
    confirmed: productId != null,
    candidates: candidates.map((c) => ({ product: c.product, score: c.score })),
    source: productId != null ? 'user' : null,
    notPurchased: productId == null && isNotPurchasedKey(key),
  };
}

// =============================================================================
// Gemini
// =============================================================================

const GeminiMatchSchema = z.object({
  matches: z.array(
    z.object({
      ingredientKey: z.string(),
      productId: z.number().int().nullable(),
    }),
  ),
});

const GEMINI_MATCH_JSON_SCHEMA = {
  type: 'object',
  properties: {
    matches: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          ingredientKey: { type: 'string', description: "Clé de l'ingrédient, recopiée telle quelle." },
          productId: { type: ['integer', 'null'], description: "Identifiant du produit choisi parmi les candidats, ou null si aucun ne convient." },
        },
        required: ['ingredientKey', 'productId'],
      },
    },
  },
  required: ['matches'],
};

const GEMINI_MATCH_SYSTEM = `Tu aides une application de courses familiale à relier les ingrédients de ses recettes aux produits d'un supermarché Leclerc.
Pour chaque ingrédient, choisis parmi les candidats proposés le produit qu'une famille achèterait pour cuisiner cet ingrédient :
- le produit brut et nature plutôt qu'un produit transformé, aromatisé ou un plat préparé ;
- jamais d'aliment pour animaux ni d'aliment pour bébé ;
- à qualité équivalente, un format courant au meilleur prix au kilo ;
- si des préférences de qualité du foyer sont indiquées (bio, Label Rouge, premier prix à éviter…), un candidat qui les respecte à un prix raisonnable ;
- productId = null si aucun candidat ne correspond vraiment à l'ingrédient.
Les libellés Leclerc sont abrégés (« CR » crème, « PDT » pommes de terre, « S/AT » sous atmosphère, « MR » marque repère).
Réponds uniquement avec le JSON demandé, une entrée par ingrédient.`;

/**
 * Affine les rapprochements avec Gemini (si configuré) : pour les clés sans lien confirmé
 * ni décision Gemini (lien automatique, ou jamais recherchées), envoie les 5 meilleurs
 * candidats et laisse Gemini choisir un produit
 * (lien 'gemini') ou aucun (lien automatique oublié, recherche notée infructueuse).
 * Ne lève jamais pour une IA absente : renvoie simplement zéro.
 */
export async function matchIngredientsWithGemini(
  db: Queryable,
  householdId: Uuid,
  keys: string[],
  opts: { gemini?: GeminiClient; maxKeys?: number } = {},
): Promise<{ matched: number; cleared: number; asked: number }> {
  const gemini = opts.gemini ?? getGemini();
  const result = { matched: 0, cleared: 0, asked: 0 };
  if (!gemini.configured) return result;
  const unique = [...new Set(keys.filter((k) => k && !isNotPurchasedKey(k)))];
  const links = await loadLinks(db, householdId, unique);
  // Recherche infructueuse récente (catalogue inchangé) : rien de nouveau à proposer.
  const misses = await loadValidMisses(db, householdId, unique.filter((k) => !links.has(k)));
  const todo = unique.filter((k) => {
    const l = links.get(k);
    return l ? !l.confirmed && l.source === 'auto' : !misses.has(k);
  });
  const maxKeys = opts.maxKeys ?? 40;
  const prefs = await loadQualityPrefs(db, householdId);
  const perKey = wantsLabelledProducts(prefs) ? 7 : 5;
  const entries: { key: string; candidates: ProductCandidate[] }[] = [];
  for (const key of todo.slice(0, maxKeys)) {
    const candidates = await findProductCandidates(db, householdId, searchTextForKey(key), { food: true, limit: perKey });
    if (candidates.length) entries.push({ key, candidates });
  }
  if (!entries.length) return result;
  result.asked = entries.length;

  const fmt = (p: ProductSummary) => {
    const price = p.priceCents != null ? `${(p.priceCents / 100).toFixed(2).replace('.', ',')} €` : 'prix inconnu';
    const pack = p.packQty && p.packUnit ? ` ; contenance ${p.packQty} ${p.packUnit === 'piece' ? 'pièce(s)' : p.packUnit}` : '';
    const quality = p.quality ? ` ; gamme ${qualitySummaryFr(p.quality)}` : '';
    return `  - id ${p.id} : ${p.label}${p.labelLong && p.labelLong !== p.label ? ` (${p.labelLong})` : ''} ; ${price}${pack} ; rayon ${p.rayon}${quality}`;
  };
  const wishes = describeQualityPrefs(prefs);
  const prompt = [
    ...(wishes ? [`Préférences de qualité du foyer : ${wishes}.`] : []),
    'Ingrédients à relier :',
    ...entries.map((e) => [`Ingrédient « ${e.key} » :`, ...e.candidates.map((c) => fmt(c.product))].join('\n')),
  ].join('\n\n');

  const allowed = new Map(entries.map((e) => [e.key, new Set(e.candidates.map((c) => c.product.id))]));
  const answer = await gemini.generateJson({
    label: 'ingredients.match',
    system: GEMINI_MATCH_SYSTEM,
    parts: prompt,
    schema: GEMINI_MATCH_JSON_SCHEMA,
    validate: (v) => GeminiMatchSchema.parse(v),
  });

  for (const m of answer.matches) {
    const ids = allowed.get(m.ingredientKey);
    if (!ids) continue;
    if (m.productId != null && ids.has(m.productId)) {
      const n = await db.exec(
        `INSERT INTO ingredient_product_links (household_id, ingredient_key, product_id, confirmed, source, updated_at)
         VALUES ($1, $2, $3, false, 'gemini', now())
         ON CONFLICT (household_id, ingredient_key) DO UPDATE
           SET product_id = EXCLUDED.product_id, source = 'gemini', updated_at = now()
           WHERE NOT ingredient_product_links.confirmed`,
        [householdId, m.ingredientKey, m.productId],
      );
      if (n) {
        result.matched++;
        await db.exec('DELETE FROM ingredient_match_misses WHERE household_id = $1 AND ingredient_key = $2', [householdId, m.ingredientKey]);
      }
    } else if (m.productId == null) {
      const n = await db.exec(
        `DELETE FROM ingredient_product_links WHERE household_id = $1 AND ingredient_key = $2 AND NOT confirmed AND source = 'auto'`,
        [householdId, m.ingredientKey],
      );
      await storeMiss(db, householdId, m.ingredientKey);
      if (n) result.cleared++;
    }
  }
  return result;
}
