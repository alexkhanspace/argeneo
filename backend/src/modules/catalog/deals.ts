import type {
  DealIngredient,
  DealPromo,
  DealRecipe,
  DealRecipeUse,
  DealsResponse,
  IsoDate,
  ProductSummary,
  RayonCode,
  RecipeSummary,
  Uuid,
} from '@shared/api-types';
import type { Queryable } from '../../db/pool';
import { formatEurosFr } from '../../domain/budget';
import { todayParis } from '../../lib/dates';
import { activePortionFactors } from '../persons/service';
import { linkRequestsFor, loadIngredientRows, type IngredientRow } from '../recipes/cost';
import { inferMarkers, isCompatible, normName } from '../recipes/ingredients';
import { ensureIngredientLinks, searchTextForKey, type ResolvedLink } from '../recipes/matching';
import { pricePerThousand, quantityCost } from '../recipes/pricing';
import { exclusionsForPersonIds, listRecipes } from '../recipes/service';
import { computeServings } from '../weeks/attendance';
import { activePromoSql, promoPrices } from './promo';
import { bestOfferJoin, getPriceSource, mapProductSummary, PRODUCT_SUMMARY_COLUMNS, type ProductSummaryRow } from './service';

/**
 * Bons plans — promotions alimentaires actives utiles en cuisine, rapprochées des recettes du foyer.
 *
 *   loadPromoOffers(db, householdId)               promotions alimentaires actives (1 requête)
 *   matchOffers(offers, keys)                      produit en promotion équivalent à chaque clé d'ingrédient
 *   computeRecipePromoSavings(db, hid, recipes)    économie par recette grâce aux promotions (planning, échanges)
 *   getDeals(db, hid, { limit, forPersonIds })     GET /api/deals
 *   promoPromptLines(analysis, …)                  lignes de prompt Gemini (menu, idées de recettes)
 *
 * Équivalence produit ↔ ingrédient (pure, en mémoire, sans requête par produit) :
 *   - le produit lié à l'ingrédient (ingredient_product_links) est lui-même en promotion ; ou
 *   - tous les mots de la clé (ou de son texte de recherche) figurent dans le libellé, dont le premier
 *     mot significatif (le nom du produit chez Leclerc : « CR FRAICHE ENT… », « LARDON FUME… ») est un
 *     mot de la clé ; abréviations Leclerc dépliées (« CR » crème, « PLET » poulet…) ;
 *   - ni variante non demandée (allégé, sans sel, aromatisé, pané, sauce…), ni exclusion propre à
 *     l'ingrédient (œufs de caille, lait de coco, crème dessert…) ;
 *   - même famille de rayon que le produit habituel (crèmerie/fromage, boucherie/charcuterie…) ;
 *   - chiffrable pour l'unité de la recette, sans prix au kilo aberrant par rapport au produit habituel.
 * Une promotion équivalente mais nettement plus chère que le produit habituel reste signalée
 * (« utilisable pour … »), sans économie.
 *
 * Économie d'un ingrédient (« coût au prix normal − coût au prix promo ») = coût de la quantité de la
 * recette avec le produit en promotion à son prix habituel − au prix payé, retenue seulement si le
 * produit remisé reste à prix comparable au produit habituel (au plus COMPETITIVE_RATIO fois son prix
 * au kilo normal) : on ne pousse pas un produit nettement plus cher que celui qu'on achète d'habitude.
 * Les produits de base (sel, huile, épices…) et les ingrédients facultatifs ne comptent pas.
 */

const NBSP = '\u00a0';

// =============================================================================
// Texte : mots normalisés des libellés et des clés
// =============================================================================

const STOP = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'l', 'd', 'a', 'au', 'aux', 'et', 'en', 'un', 'une', 'pour', 'avec', 'sur', 'x', 'ou']);

/** Abréviations des libellés Leclerc (mot entier, après mise au singulier). */
const ABBREV: Record<string, string> = {
  cr: 'creme',
  crm: 'creme',
  sce: 'sauce',
  from: 'fromage',
  fro: 'fromage',
  plet: 'poulet',
  plt: 'poulet',
  jbon: 'jambon',
  jbn: 'jambon',
  bf: 'boeuf',
  tom: 'tomate',
  leg: 'legume',
  sauc: 'saucisse',
  beur: 'beurre',
  emment: 'emmental',
  emmen: 'emmental',
  dde: 'dinde',
  champi: 'champignon',
  champ: 'champignon',
  epin: 'epinard',
  hcot: 'haricot',
  choco: 'chocolat',
  choc: 'chocolat',
  parmig: 'parmigiano',
  parmesan: 'parmigiano',
  moz: 'mozzarella',
  mozza: 'mozzarella',
  vde: 'viande',
  hach: 'hache',
  fum: 'fume',
  ent: 'entier',
  ep: 'epaisse',
  fluide: 'liquide',
  oeu: 'oeuf',
  pdts: 'pdt',
  sal: 'salade',
};

function canon(word: string): string {
  let w = word;
  if (w.length > 3 && /[sx]$/.test(w) && !/(ss|us|is|os)$/.test(w)) w = w.slice(0, -1);
  w = w.replace(/ee$/, 'e').replace(/iere$/, 'ier');
  return ABBREV[w] ?? w;
}

/** Mots normalisés d'un texte (minuscules, sans accents, singulier approximatif, abréviations dépliées). */
export function dealWords(text: string): string[] {
  return normName(text)
    .replace(/\b1\/2\b/g, ' demi ')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter(Boolean)
    .map(canon);
}

function significant(words: string[]): string[] {
  return words.filter((w) => !STOP.has(w) && w.length > 1 && !/^\d/.test(w));
}

/** Mots d'une clé d'ingrédient (clé brute et texte de recherche du rapprochement). */
export function keyWordSets(key: string): string[][] {
  const sets = [significant(dealWords(key)), significant(dealWords(searchTextForKey(key)))].filter((s) => s.length > 0);
  const seen = new Set<string>();
  return sets.filter((s) => {
    const id = s.join(' ');
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

// =============================================================================
// Catégories de produits
// =============================================================================

/** Rayons « gourmandises / boissons » : exclus des bons plans sauf si une recette du foyer utilise le produit. */
const TREAT_RAYONS = new Set<RayonCode>(['aperitif', 'epicerie_sucree', 'petit_dejeuner', 'boissons', 'alcools', 'bebe']);
/** Rayons de produits bruts : promotions retenues même sans recette (hors produits préparés). */
const RAW_RAYONS = new Set<RayonCode>(['fruits_legumes', 'boucherie', 'poissonnerie']);
/** Familles de rayons : un produit équivalent reste dans la famille du produit habituel. */
const RAYON_FAMILY: Partial<Record<RayonCode, string>> = {
  fruits_legumes: 'legumes',
  boucherie: 'viande',
  charcuterie_traiteur: 'viande',
  poissonnerie: 'poisson',
  cremerie: 'cremerie',
  fromage: 'cremerie',
  surgeles: 'surgeles',
  epicerie_salee: 'epicerie',
  conserves: 'epicerie',
  condiments_sauces: 'epicerie',
  monde: 'epicerie',
  epicerie_sucree: 'epicerie',
  petit_dejeuner: 'epicerie',
  aperitif: 'epicerie',
  boulangerie: 'boulangerie',
};

/** Mots de produits préparés, sucrés ou d'apéritif (absents de la clé) : pas un ingrédient de cuisine. */
const PREPARED_WORDS = new Set(
  [
    'box', 'pizza', 'burger', 'kebab', 'nugget', 'pane', 'cordon', 'sandwich', 'wrap', 'plat', 'cuisine', 'cuisinee', 'prepare',
    'preparation', 'sauce', 'soupe', 'veloute', 'mouline', 'gratine', 'tarte', 'tartelette', 'quiche', 'feuillete', 'friand', 'chips',
    'snack', 'aperitif', 'apero', 'cocktail', 'dessert', 'mousse', 'yaourt', 'yao', 'yab', 'danette', 'liegeois', 'flan', 'compote',
    'gourde', 'biscuit', 'gateau', 'cookie', 'confiserie', 'bonbon', 'chocolat', 'glace', 'sorbet', 'boisson', 'soda', 'jus', 'sirop',
    'nectar', 'tartiner', 'bebe', 'infantile', 'croissance', 'ficello', 'aromatise', 'saveur', 'gout', 'farci', 'marine', 'traiteur',
    'terrine', 'rillette', 'nem', 'sushi', 'samoussa', 'croquette', 'croustillant', 'beignet', 'brioche', 'viennoiserie', 'crepe',
    'gaufre', 'barre', 'cereale', 'muesli', 'smoothie', 'boule', 'truffe', 'caviar', 'emiette', 'surimi', 'tarama', 'croute',
    'tartiflette', 'raclette', 'fondue', 'konjac', 'tapena', 'tapenade', 'chouchou', 'cacahuete', 'houmous', 'blini', 'blinis', 'toast', 'cuit',
    'pop', 'popcorn', 'pistache', 'apericube',
  ],
);
/** Mots qui font d'un produit « de base » une spécialité (pas un ingrédient de base). */
const NOT_STAPLE_WORDS = new Set(['seche', 'morille', 'roti', 'eveil', 'campagne', 'foie', 'bio', 'caille', 'fermier', 'label']);
/** Spécialités propres à certains produits (saumon fumé, jambon cru…), mais lardons fumés = ingrédient de base. */
const NOT_STAPLE_BY_HEAD: Record<string, string[]> = { saumon: ['fume'], jambon: ['cru', 'sec', 'fume'], saucisse: ['seche', 'sec'] };
/** Rayons où un produit n'est jamais un ingrédient de base. */
const NO_STAPLE_RAYONS = new Set<RayonCode>(['bebe', 'alcools', 'boissons', 'aperitif', 'petit_dejeuner']);
/** Produit en promotion « à prix comparable » : au plus 25 % plus cher au kilo que le produit habituel. */
export const COMPETITIVE_RATIO = 1.25;
/** Remise au-delà de laquelle le prix est jugé aberrant (prix au kilo comparé à un prix à la pièce…). */
const MAX_CREDIBLE_PCT = 75;
/** Variantes à éviter quand la clé ne les demande pas. */
const VARIANT_WORDS = new Set(['allege', 'light', 'minceur', 'delactose', 'sans', 'vegetal', 'vegan', 'soja', 'konjac']);

/** Exclusions propres à certains ingrédients (clé normalisée -> mots du libellé). */
const KEY_EXCLUSIONS: [RegExp, RegExp][] = [
  [/^oeuf/, /\b(caille|chocolat|paque|lump)\b/],
  [/^lait/, /\b(coco|amande|soja|avoine|riz|chocolat|fraise|vanille|concentre|poudre|infantile|croissance|fermente|ribot)\b/],
  [/^creme/, /\b(dessert|anglaise|brule|glace|caramel|chocolat|vanille|marron|coco|soja|avoine|riz|asperge|champignon|legume|potiron|balsamique)\b/],
  [/^beurre/, /\b(cacahuete|cacao|karite)\b/],
  [/^tomate$/, /\b(cerise|cocktail|seche|confite|concasse|pele|pulpe|coulis|ketchup|farcie)\b/],
  [/^poulet/, /\b(roti|cuit|tandoori|grille)\b/],
  [/^jambon( blanc| cuit| de paris| superieur)?$/, /\b(sec|cru|serrano|parme|bayonne|fume|foret|dinde|poulet|volaille)\b/],
  [/^lardon/, /\b(volaille|dinde|poulet)\b/],
  [/^pomme$/, /\b(terre|pdt|chips|noisette|dauphine|frite)\b/],
  [/^(saumon|pave de saumon|filet de saumon)$/, /\b(fume|gravlax)\b/],
  [/^ail$/, /\b(ours|semoule)\b/],
];

/** Premiers mots des ingrédients de base de la cuisine familiale. */
const STAPLE_HEADS = new Set(
  [
    'beurre', 'oeuf', 'lait', 'creme', 'farine', 'sucre', 'riz', 'pate', 'spaghetti', 'penne', 'tagliatelle', 'fusilli', 'coquillette',
    'macaroni', 'linguine', 'lasagne', 'semoule', 'lentille', 'pois', 'haricot', 'huile', 'vinaigre', 'tomate', 'concentre', 'oignon',
    'echalote', 'ail', 'pomme', 'pdt', 'carotte', 'courgette', 'poireau', 'poivron', 'champignon', 'salade', 'chou', 'epinard',
    'aubergine', 'brocoli', 'jambon', 'lardon', 'poulet', 'dinde', 'boeuf', 'viande', 'steak', 'porc', 'saucisse', 'escalope', 'saumon',
    'cabillaud', 'colin', 'merlu', 'thon', 'crevette', 'emmental', 'gruyere', 'comte', 'mozzarella', 'parmigiano', 'bouillon', 'levure',
    'chapelure', 'moutarde', 'citron', 'banane',
  ],
);
/** Têtes ambiguës : ingrédient de base seulement dans ces rayons (« PATE BRISEE » ≠ « PATE CROUTE »). */
const STAPLE_HEAD_RAYONS: Record<string, RayonCode[]> = {
  pate: ['epicerie_salee', 'epicerie_sucree', 'cremerie', 'surgeles'],
  jambon: ['charcuterie_traiteur'],
};

// =============================================================================
// Promotions actives
// =============================================================================

export interface PromoOffer {
  product: ProductSummary;
  regularCents: number;
  dealCents: number;
  /** Remise effective (%). */
  pct: number;
  words: Set<string>;
  /** Premier mot significatif du libellé (nom du produit). */
  head: string;
  /** Texte normalisé (libellé + libellé long, abréviations dépliées) pour les exclusions. */
  text: string;
  markers: { allergens: string[]; dietFlags: string[] };
  staple: boolean;
  /** Préparé, sucré, apéritif, boisson… (retenu seulement si une recette l'utilise). */
  treat: boolean;
}

interface PromoRow extends ProductSummaryRow {
  search_norm: string;
  product_allergens: string[] | null;
}

function toOffer(row: PromoRow): PromoOffer | null {
  const product = mapProductSummary(row);
  const prices = promoPrices(product);
  if (!prices || !product.available || prices.pct > MAX_CREDIBLE_PCT) return null;
  let words = dealWords(`${row.label} ${row.label_long ?? ''}`);
  const labelWords = significant(dealWords(row.label));
  let head = labelWords[0] ?? '';
  if (product.rayon === 'fruits_legumes' || product.rayon === 'surgeles') {
    // « PDT » = pommes de terre au rayon frais (ailleurs : « produit »).
    if (words.includes('pdt')) words = [...words, 'pomme', 'terre'];
    if (head === 'pdt') head = 'pomme';
  }
  const text = words.join(' ');
  const inferred = inferMarkers([text]);
  const markers = {
    allergens: [...new Set([...(row.product_allergens ?? []), ...inferred.allergens])],
    dietFlags: inferred.dietFlags,
  };
  // « DES D'EMMENTAL », « DES DE CHEDDAR » : dés pour l'apéritif.
  const prepared = words.some((w) => PREPARED_WORDS.has(w)) || /^des\b/.test(normName(row.label));
  const treat = TREAT_RAYONS.has(product.rayon) || prepared;
  const staple =
    !prepared &&
    STAPLE_HEADS.has(head) &&
    !NO_STAPLE_RAYONS.has(product.rayon) &&
    !words.some((w) => NOT_STAPLE_WORDS.has(w) || VARIANT_WORDS.has(w) || NOT_STAPLE_BY_HEAD[head]?.includes(w)) &&
    (!STAPLE_HEAD_RAYONS[head] || STAPLE_HEAD_RAYONS[head].includes(product.rayon));
  return {
    product,
    regularCents: prices.regularCents,
    dealCents: prices.dealCents,
    pct: prices.pct,
    words: new Set(words),
    head: /^des\b/.test(normName(row.label)) ? 'des' : head,
    text,
    markers,
    staple,
    treat: treat && !staple,
  };
}

/**
 * Promotions alimentaires actives du catalogue Leclerc, sur l'offre retenue du foyer (source de prix
 * préférée, repli sur l'autre) : une requête, sans parcourir le catalogue (index partiel des promotions).
 * Seules les promotions à remise chiffrable sont retenues (pas les simples mises en avant).
 */
export async function loadPromoOffers(db: Queryable, householdId: Uuid): Promise<PromoOffer[]> {
  const pref = await getPriceSource(db, householdId);
  const rows = await db.many<PromoRow>(
    `SELECT ${PRODUCT_SUMMARY_COLUMNS}, p.search_norm, p.allergens AS product_allergens
       FROM products p ${bestOfferJoin('$1')}
      WHERE p.household_id IS NULL AND p.is_food
        AND p.id IN (SELECT pp.product_id FROM product_offers pp WHERE pp.available AND ${activePromoSql('pp')})
        AND o.source IS NOT NULL AND ${activePromoSql('o')}`,
    [pref],
  );
  const offers: PromoOffer[] = [];
  for (const r of rows) {
    const o = toOffer(r);
    if (o) offers.push(o);
  }
  offers.sort((a, b) => a.product.id - b.product.id);
  return offers;
}

// =============================================================================
// Équivalence produit en promotion <-> clé d'ingrédient
// =============================================================================

/** Ingrédient à rapprocher : clé, unités de la recette, produit habituel. */
export interface KeyRequest {
  key: string;
  baseUnit: IngredientRow['base_unit'];
  unit: IngredientRow['unit'];
  gramsPerPiece: number | null;
  linked: ProductSummary | null;
}

export function withPrice(p: ProductSummary, cents: number): ProductSummary {
  return { ...p, priceCents: cents, effectivePriceCents: cents, promo: null };
}

/** Prix habituel (hors promotion) d'un produit : prix habituel de sa promotion active, sinon le prix en rayon. */
export function regularPriceOf(p: ProductSummary): number | null {
  return promoPrices(p)?.regularCents ?? p.priceCents;
}

function variantWords(offer: PromoOffer, keyWords: Set<string>): boolean {
  for (const w of offer.words) {
    if ((PREPARED_WORDS.has(w) || VARIANT_WORDS.has(w)) && !keyWords.has(w)) return true;
  }
  return false;
}

function excludedForKey(key: string, offer: PromoOffer): boolean {
  return KEY_EXCLUSIONS.some(([k, bad]) => k.test(key) && bad.test(offer.text));
}

/** Le produit en promotion est-il équivalent à l'ingrédient (hors contrôle de prix) ? */
export function offerMatchesKey(offer: PromoOffer, req: Pick<KeyRequest, 'key' | 'linked'>, sets: string[][] = keyWordSets(req.key)): boolean {
  if (req.linked && req.linked.id === offer.product.id) return true;
  if (!sets.length || excludedForKey(req.key, offer)) return false;
  const all = new Set(sets.flat());
  const wordsOk = sets.some((s) => s.every((w) => offer.words.has(w)) && s.includes(offer.head));
  if (!wordsOk || variantWords(offer, all)) return false;
  if (req.linked) {
    const a = RAYON_FAMILY[req.linked.rayon];
    const b = RAYON_FAMILY[offer.product.rayon];
    if (!a || a !== b) return false;
  }
  return true;
}

/**
 * Chiffrable pour l'unité de la recette, sans prix aberrant par rapport au produit habituel (contenance
 * mal lue : moins de 30 % de son prix au kilo, ou plus de 4 fois). L'économie réelle (produit en
 * promotion moins cher que le produit habituel) est calculée par recette (recipeSavings).
 */
function comparable(offer: PromoOffer, req: KeyRequest): boolean {
  const deal = pricePerThousand(withPrice(offer.product, offer.dealCents), req.baseUnit, req.unit, req.gramsPerPiece, req.key);
  if (deal == null || deal <= 0) return false;
  if (!req.linked || req.linked.id === offer.product.id) return true;
  const regular = regularPriceOf(req.linked);
  if (regular == null) return true;
  const usual = pricePerThousand(withPrice(req.linked, regular), req.baseUnit, req.unit, req.gramsPerPiece, req.key);
  if (usual == null || usual <= 0) return true;
  return deal >= usual * 0.3 && deal <= usual * 4;
}

/**
 * Produits en promotion équivalents à chaque clé (les plus remisés d'abord), chiffrables pour la
 * recette. Index par premier mot : aucune comparaison produit × clé inutile.
 */
export function matchOffers(offers: readonly PromoOffer[], requests: readonly KeyRequest[]): Map<string, PromoOffer[]> {
  const byHead = new Map<string, PromoOffer[]>();
  const byId = new Map<number, PromoOffer>();
  for (const o of offers) {
    byId.set(o.product.id, o);
    if (!o.head) continue;
    const list = byHead.get(o.head) ?? [];
    list.push(o);
    byHead.set(o.head, list);
  }
  const out = new Map<string, PromoOffer[]>();
  for (const req of requests) {
    if (out.has(req.key)) continue;
    const sets = keyWordSets(req.key);
    const candidates = new Set<PromoOffer>();
    if (req.linked && byId.has(req.linked.id)) candidates.add(byId.get(req.linked.id) as PromoOffer);
    for (const w of new Set(sets.flat())) for (const o of byHead.get(w) ?? []) candidates.add(o);
    const matched = [...candidates].filter((o) => offerMatchesKey(o, req, sets) && comparable(o, req));
    if (matched.length) out.set(req.key, matched.sort((a, b) => b.pct - a.pct || a.product.id - b.product.id));
  }
  return out;
}

// =============================================================================
// Économies par recette
// =============================================================================

export interface PromoItem {
  key: string;
  name: string;
  offer: PromoOffer;
  savingsCents: number;
}

export interface RecipePromoSavings {
  /** Portions chiffrées. */
  servings: number;
  normalCostCents: number | null;
  dealCostCents: number | null;
  savingsCents: number;
  /** Économie par portion (centimes, arrondie). */
  perServingCents: number;
  items: PromoItem[];
}

function gppOf(row: IngredientRow): number | null {
  return row.grams_per_piece == null ? null : Number(row.grams_per_piece);
}

function costAt(row: IngredientRow, qty: number, product: ProductSummary, cents: number): number | null {
  return quantityCost(qty, row.base_unit, row.unit, withPrice(product, cents), gppOf(row), { key: row.ingredient_key, unit: row.unit });
}

/** Économie d'une recette pour `servings` portions grâce aux promotions (fonction pure). */
export function recipeSavings(
  rows: readonly IngredientRow[],
  baseServings: number,
  servings: number,
  links: Map<string, ResolvedLink>,
  matches: Map<string, PromoOffer[]>,
): RecipePromoSavings {
  const factor = baseServings > 0 ? servings / baseServings : 1;
  let normal = 0;
  let deal = 0;
  let costed = 0;
  const byKey = new Map<string, PromoItem>();
  for (const row of rows) {
    if (row.optional || row.quantity_base == null) continue;
    const link = links.get(row.ingredient_key);
    if (link?.notPurchased) continue;
    const qty = Number(row.quantity_base) * factor;
    const linked = link?.product ?? null;
    const regular = linked ? regularPriceOf(linked) : null;
    const usual = linked && regular != null ? costAt(row, qty, linked, regular) : null;
    let best: { offer: PromoOffer; ref: number; cost: number } | null = null;
    if (!row.pantry_staple) {
      for (const offer of matches.get(row.ingredient_key) ?? []) {
        const cost = costAt(row, qty, offer.product, offer.dealCents);
        const ref = costAt(row, qty, offer.product, offer.regularCents);
        if (cost == null || ref == null || ref - cost < 0.5) continue;
        // Produit remisé nettement plus cher que le produit habituel : pas une économie pour le foyer.
        const isUsual = linked?.id === offer.product.id;
        if (!isUsual && usual != null && cost > usual * COMPETITIVE_RATIO) continue;
        if (!best || ref - cost > best.ref - best.cost) best = { offer, ref, cost };
      }
    }
    if (best) {
      normal += best.ref;
      deal += best.cost;
      costed++;
      const prev = byKey.get(row.ingredient_key);
      const s = best.ref - best.cost;
      if (prev && prev.offer === best.offer) prev.savingsCents += s;
      else if (!prev || s > prev.savingsCents) byKey.set(row.ingredient_key, { key: row.ingredient_key, name: row.name, offer: best.offer, savingsCents: s });
    } else if (usual != null) {
      normal += usual;
      deal += usual;
      costed++;
    }
  }
  const items = [...byKey.values()]
    .map((i) => ({ ...i, savingsCents: Math.round(i.savingsCents) }))
    .filter((i) => i.savingsCents > 0)
    .sort((a, b) => b.savingsCents - a.savingsCents || a.key.localeCompare(b.key));
  const savings = items.reduce((s, i) => s + i.savingsCents, 0);
  return {
    servings,
    normalCostCents: costed ? Math.round(normal) : null,
    dealCostCents: costed ? Math.round(normal) - savings : null,
    savingsCents: savings,
    perServingCents: servings > 0 ? Math.round(savings / servings) : 0,
    items,
  };
}

export interface PromoAnalysis {
  today: IsoDate;
  offers: PromoOffer[];
  /** Produits en promotion équivalents par clé d'ingrédient. */
  matches: Map<string, PromoOffer[]>;
  /** Économie par recette (portions demandées). */
  savings: Map<Uuid, RecipePromoSavings>;
  /** Recettes qui utilisent chaque clé d'ingrédient (hors produits de base et facultatifs). */
  recipesByKey: Map<string, Uuid[]>;
}

/**
 * Économies grâce aux promotions de la semaine pour un lot de recettes (portions données, sinon
 * celles de la recette). Requêtes : promotions, ingrédients, liens et produits liés — aucune recherche
 * dans le catalogue (les liens manquants restent sans produit habituel). `validUntil` : ne garder que
 * les promotions qui se terminent ce jour-là ou après.
 */
export async function computeRecipePromoSavings(
  db: Queryable,
  householdId: Uuid,
  recipes: readonly { id: Uuid; servings: number; targetServings?: number }[],
  opts: { validUntil?: IsoDate } = {},
): Promise<PromoAnalysis> {
  const today = todayParis();
  // Planning d'une semaine à venir : seulement les promotions qui courent encore au moment des courses.
  const offers = (await loadPromoOffers(db, householdId)).filter((o) => !opts.validUntil || !o.product.promo?.endsOn || o.product.promo.endsOn >= opts.validUntil);
  const savings = new Map<Uuid, RecipePromoSavings>();
  if (!recipes.length || !offers.length) return { today, offers, matches: new Map(), savings, recipesByKey: new Map() };
  const rowsByRecipe = await loadIngredientRows(
    db,
    recipes.map((r) => r.id),
  );
  const allRows = [...rowsByRecipe.values()].flat();
  const recipesByKey = new Map<string, Uuid[]>();
  for (const r of allRows) {
    if (r.pantry_staple || r.optional) continue;
    const list = recipesByKey.get(r.ingredient_key) ?? [];
    if (!list.includes(r.recipe_id)) list.push(r.recipe_id);
    recipesByKey.set(r.ingredient_key, list);
  }
  const links = await ensureIngredientLinks(db, householdId, linkRequestsFor(allRows), { maxSearches: 0 });
  const requests: KeyRequest[] = [];
  const seen = new Set<string>();
  for (const r of allRows) {
    if (seen.has(r.ingredient_key) || r.pantry_staple || r.optional) continue;
    seen.add(r.ingredient_key);
    const link = links.get(r.ingredient_key);
    if (link?.notPurchased) continue;
    requests.push({ key: r.ingredient_key, baseUnit: r.base_unit, unit: r.unit, gramsPerPiece: gppOf(r), linked: link?.product ?? null });
  }
  const matches = matchOffers(offers, requests);
  for (const r of recipes) {
    const target = r.targetServings && r.targetServings > 0 ? r.targetServings : r.servings;
    savings.set(r.id, recipeSavings(rowsByRecipe.get(r.id) ?? [], r.servings, target, links, matches));
  }
  return { today, offers, matches, savings, recipesByKey };
}

// =============================================================================
// Textes
// =============================================================================

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

function dayMonthFr(date: IsoDate): string {
  const [, m, d] = date.split('-').map(Number);
  return `${d === 1 ? '1er' : d}${NBSP}${MONTHS[m - 1]}`;
}

function pctFr(pct: number): string {
  return `−${Math.round(pct)}${NBSP}%`;
}

/** « −30 % jusqu'au 10 janvier » / « 20 % crédités sur la carte jusqu'au 3 janvier » / « −34 % dès 2 achetés ». */
export function offerBenefitFr(o: PromoOffer): string {
  const promo = o.product.promo;
  const parts: string[] = [];
  if (promo?.kind === 'loyalty') parts.push(`${Math.round(o.pct)}${NBSP}% crédités sur la carte E.Leclerc`);
  else parts.push(pctFr(o.pct));
  if (promo?.minQuantity && promo.minQuantity > 1) parts.push(`dès ${promo.minQuantity} achetés`);
  if (promo?.endsOn) parts.push(`jusqu’au ${dayMonthFr(promo.endsOn)}`);
  return parts.join(' ');
}

/** Ligne de prompt : « CR FRAICHE ENT EP.PRESIDENT POT : 1,58 € au lieu de 2,26 € (−30 %), jusqu'au 10 janvier ». */
export function offerPromptLine(o: PromoOffer, extra?: string): string {
  const promo = o.product.promo;
  const bits = [`${formatEurosFr(o.dealCents)} au lieu de ${formatEurosFr(o.regularCents)} (${pctFr(o.pct)}${promo?.kind === 'loyalty' ? ', crédité sur la carte' : ''})`];
  if (promo?.minQuantity && promo.minQuantity > 1) bits.push(`dès ${promo.minQuantity} achetés`);
  if (promo?.endsOn) bits.push(`jusqu’au ${dayMonthFr(promo.endsOn)}`);
  return `- ${o.product.label}${NBSP}: ${bits.join(', ')}${extra ? ` — ${extra}` : ''}`;
}

/** Promotions de cuisine les plus intéressantes pour un prompt (produits liés aux recettes d'abord). */
export function promptOffers(analysis: Pick<PromoAnalysis, 'offers' | 'matches'>, limit = 40, ex?: { allergens: readonly string[]; flags: readonly string[] }): PromoOffer[] {
  const used = new Set<PromoOffer>();
  for (const list of analysis.matches.values()) for (const o of list) used.add(o);
  return analysis.offers
    .filter((o) => (used.has(o) || o.staple || (!o.treat && RAW_RAYONS.has(o.product.rayon))) && (!ex || isCompatible(o.markers, ex)))
    .map((o) => ({ o, s: (used.has(o) ? 3 : 0) + (o.staple ? 1.5 : 0) + o.pct / 10 }))
    .sort((a, b) => b.s - a.s || b.o.pct - a.o.pct || a.o.product.label.localeCompare(b.o.product.label))
    .slice(0, limit)
    .map((x) => x.o);
}

// =============================================================================
// GET /api/deals
// =============================================================================

export interface DealsOptions {
  limit?: number;
  /** Personnes dont les allergies et régimes sont respectés (défaut : toutes les personnes actives). */
  forPersonIds?: Uuid[];
}

function joinTitlesFr(titles: string[]): string {
  if (titles.length <= 1) return titles[0] ?? '';
  return `${titles.slice(0, -1).join(', ')} et ${titles[titles.length - 1]}`;
}

/** Bons plans de la semaine : promotions utiles en cuisine et recettes du foyer qui en profitent. */
export async function getDeals(db: Queryable, householdId: Uuid, opts: DealsOptions = {}): Promise<DealsResponse> {
  const limit = Math.min(100, Math.max(1, Math.floor(opts.limit ?? 30)));
  const [recipes, factors] = await Promise.all([listRecipes(db, householdId, {}), activePortionFactors(db, householdId)]);
  const groupIds = opts.forPersonIds?.length ? opts.forPersonIds : factors.map((p) => p.id);
  const ex = await exclusionsForPersonIds(db, householdId, groupIds);
  const group = factors.filter((p) => groupIds.includes(p.id));
  const servings = group.length ? Math.max(1, computeServings(group, 0)) : 4;

  const compatible = recipes.filter((r) => isCompatible(r, ex));
  const analysis = await computeRecipePromoSavings(
    db,
    householdId,
    compatible.map((r) => ({ id: r.id, servings: r.servings, targetServings: servings })),
  );
  const byId = new Map<Uuid, RecipeSummary>(compatible.map((r) => [r.id, r]));

  // Recettes qui profitent de chaque promotion.
  const uses = new Map<PromoOffer, DealRecipeUse[]>();
  for (const [recipeId, s] of analysis.savings) {
    const r = byId.get(recipeId);
    if (!r) continue;
    for (const item of s.items) {
      const list = uses.get(item.offer) ?? [];
      list.push({ recipeId, title: r.title, emoji: r.emoji, ingredientName: item.name, savingsCents: item.savingsCents });
      uses.set(item.offer, list);
    }
  }
  const keysByOffer = new Map<PromoOffer, string[]>();
  for (const [key, list] of analysis.matches) for (const o of list) keysByOffer.set(o, [...(keysByOffer.get(o) ?? []), key]);

  const recipeTitlesFor = (keys: string[]): string[] => {
    const titles = [...new Set(keys.flatMap((k) => analysis.recipesByKey.get(k) ?? []))]
      .map((id) => byId.get(id)?.title)
      .filter((t): t is string => !!t)
      .sort((a, b) => a.localeCompare(b, 'fr'));
    return titles.length > 3 ? [...titles.slice(0, 2), `${titles.length - 2} autres recettes`] : titles.length ? titles : ['vos recettes'];
  };
  const promos: DealPromo[] = [];
  for (const o of analysis.offers) {
    const used = uses.get(o) ?? [];
    const keys = keysByOffer.get(o) ?? [];
    const useful = used.length > 0 || keys.length > 0 || o.staple || (!o.treat && RAW_RAYONS.has(o.product.rayon));
    if (!useful || !isCompatible(o.markers, ex)) continue;
    used.sort((a, b) => b.savingsCents - a.savingsCents || a.title.localeCompare(b.title, 'fr'));
    const best = used[0]?.savingsCents ?? 0;
    const effectivePct = o.product.promo?.kind === 'loyalty' ? o.pct * 0.75 : o.pct;
    const score = effectivePct / 10 + (used.length ? 3 + Math.min(1.5, (used.length - 1) * 0.5) : keys.length ? 1 : 0) + Math.min(3, best / 100) + (o.staple ? 1.5 : 0);
    const benefit = offerBenefitFr(o);
    const titles = used.slice(0, 3).map((u) => u.title);
    const reason = used.length
      ? `${benefit} · pour ${joinTitlesFr(used.length > 3 ? [...titles, `${used.length - 3} autre${used.length > 4 ? 's recettes' : ' recette'}`] : titles)} (jusqu’à ${formatEurosFr(best)} d’économie)`
      : keys.length
        ? `${benefit} · utilisable pour ${joinTitlesFr(recipeTitlesFor(keys))}, mais votre produit habituel reste moins cher`
        : o.staple
          ? `${benefit} · ingrédient de base`
          : benefit;
    promos.push({
      product: o.product,
      regularPriceCents: o.regularCents,
      dealPriceCents: o.dealCents,
      discountPct: Math.round(o.pct),
      staple: o.staple,
      ingredientKeys: keys.sort(),
      recipes: used.slice(0, 5),
      savingsCents: best,
      score: Math.round(score * 100) / 100,
      reason,
    });
  }
  promos.sort((a, b) => b.score - a.score || b.discountPct - a.discountPct || a.product.label.localeCompare(b.product.label) || a.product.id - b.product.id);

  const dealRecipes: DealRecipe[] = compatible.map((r) => {
    const s = analysis.savings.get(r.id);
    const items: DealIngredient[] = (s?.items ?? []).map((i) => ({
      ingredientKey: i.key,
      name: i.name,
      productId: i.offer.product.id,
      productLabel: i.offer.product.label,
      discountPct: Math.round(i.offer.pct),
      endsOn: i.offer.product.promo?.endsOn ?? null,
      savingsCents: i.savingsCents,
    }));
    const normal = s?.normalCostCents ?? (r.costPerServingCents != null ? r.costPerServingCents * servings : null);
    const dealCost = s?.dealCostCents ?? normal;
    return {
      recipe: r,
      servings,
      normalCostCents: normal,
      dealCostCents: dealCost,
      savingsCents: s?.savingsCents ?? 0,
      normalCostPerServingCents: normal == null ? null : Math.round(normal / servings),
      dealCostPerServingCents: dealCost == null ? null : Math.round(dealCost / servings),
      promoIngredients: items,
    };
  });
  const perServing = (d: DealRecipe) => d.dealCostPerServingCents ?? Number.POSITIVE_INFINITY;
  dealRecipes.sort(
    (a, b) =>
      b.savingsCents - a.savingsCents || perServing(a) - perServing(b) || a.recipe.title.localeCompare(b.recipe.title, 'fr') || (a.recipe.id < b.recipe.id ? -1 : 1),
  );

  return {
    today: analysis.today,
    servings,
    totalPromos: promos.length,
    promos: promos.slice(0, limit),
    recipes: dealRecipes.slice(0, limit),
  };
}
