import type { BaseUnit, MealNutrition, MealSlot, Nutrition, NutritionSource, PersonDayNutrition, ProductSummary, UnitCode, Uuid } from '@shared/api-types';
import { REFERENCE_KCAL } from '../../domain/needs';
import { round } from '../../domain/units';
import { gramsPerPieceFor, keyOf } from '../recipes/ingredients';
import { effectiveGramsPerPiece, herbGrams, isFreshHerbKey } from '../recipes/pricing';
import { NUTRITION_ENTRIES, type NutrientVector, type NutritionEntry } from './data';

/**
 * Valeurs nutritionnelles — fonctions PURES (testées dans nutrition.test.ts) :
 *
 *   findNutritionEntry(key)                          entrée de la table de référence (data.ts) ou null
 *   ingredientGrams(row, entry, product)             poids consommé d'une ligne d'ingrédient (g)
 *   computeNutritionFromRows(rows, servings, links, productNutrition)
 *                                                    apports par portion + couverture (part du poids chiffrée)
 *   effectiveNutrition(stored, storedComputed, calc) valeur affichée (saisie sur la recette ou calcul)
 *   dayNutritionPerPerson(persons, meals)            apports du jour par personne présente vs besoins
 *
 * Source des valeurs d'un ingrédient : table de référence (≈ 270 ingrédients courants),
 * sinon valeurs nutritionnelles du produit Leclerc associé (export catalogue ou Open Food
 * Facts), sinon inconnu (non compté, fait baisser la couverture).
 */

/** Couverture minimale (part du poids des ingrédients aux valeurs connues) pour afficher et mémoriser un calcul. */
export const NUTRITION_MIN_COVERAGE = 0.7;
/** Poids supposé d'un ingrédient principal dont la quantité est inconnue (pour la couverture seulement). */
export const UNKNOWN_INGREDIENT_GRAMS = 50;
/** Part consommée du sel ajouté à l'eau de cuisson (pâtes, riz, légumes). */
export const COOKING_WATER_SALT_RETENTION = 0.2;

/**
 * Part des besoins de la journée apportée par chaque repas (repères usuels : petit-déjeuner
 * 25 %, déjeuner 35 %, dîner 30 %, le reste — goûter, collations — n'est pas planifié).
 * Midi + soir ≈ 65 % des besoins quand aucun petit-déjeuner n'est planifié.
 */
export const SLOT_SHARE: Record<MealSlot, number> = { breakfast: 0.25, lunch: 0.35, dinner: 0.3 };

const NUTRIENT_KEYS = ['kcal', 'proteins', 'carbs', 'sugars', 'fat', 'saturatedFat', 'fiber', 'salt'] as const;
type NutrientKey = (typeof NUTRIENT_KEYS)[number];

// =============================================================================
// Table : index et recherche
// =============================================================================

interface IndexedAlias {
  entry: NutritionEntry;
  exact: boolean;
}

const ENTRY_BY_ID = new Map(NUTRITION_ENTRIES.map((x) => [x.id, x]));
const ALIAS_INDEX = new Map<string, IndexedAlias>();
for (const entry of NUTRITION_ENTRIES) {
  for (const raw of [entry.label, ...entry.aliases]) {
    const k = keyOf(raw);
    if (k && !ALIAS_INDEX.has(k)) ALIAS_INDEX.set(k, { entry, exact: false });
  }
  for (const raw of entry.exact ?? []) {
    const k = keyOf(raw);
    if (k && !ALIAS_INDEX.has(k)) ALIAS_INDEX.set(k, { entry, exact: true });
  }
}

/** Entrée de la table par identifiant (tests, détail). */
export function nutritionEntryById(id: string): NutritionEntry | null {
  return ENTRY_BY_ID.get(id) ?? null;
}

/** Alias normalisés de la table → id de l'entrée (contrôle des collisions dans les tests). */
export function aliasIndex(): ReadonlyMap<string, { id: string; exact: boolean }> {
  return new Map([...ALIAS_INDEX].map(([k, v]) => [k, { id: v.entry.id, exact: v.exact }]));
}

/** Qualificatifs en tête de clé sans effet sur la composition (« gros oignon », « belle tomate »). */
const LEADING_QUALIFIERS = /^(gros|grosse|petit|petite|beau|belle|jeune|bio|bon|bonne|grand|grande|mini|demi|moitie|fin|fine|extra|vieux|vieille|nouveau|nouvelle|frais|fraiche|surgele|surgelee)( d'| |$)/;
/** Contenants et morceaux en tête de clé (« filet de cabillaud », « gousse d'ail », « jus de citron »). */
const LEADING_CONTAINERS =
  /^(jus|zeste|filet|pave|dos|tranche|brin|feuille|gousse|botte|bouquet|boite|pot|sachet|morceau|copeau|rondelle|quartier|tete|branche|tige|poignee|cuillere|verre|bol|pincee|trait|goutte|barquette|paquet|brique|bloc|tablette|rouleau|portion|part|lamelle|laniere|cube|de|blanc|coeur|fond|pointe|noix|noisette|julienne|emince|puree|creme|bouillon|sauce|reste|chair|pulpe|grain|graine|flocon|poudre|miette|lame|steak|bloc|demi|moitie|carre|boule|lit|nid|petale) (de |d')/;

function matchPrefix(key: string): NutritionEntry | null {
  const words = key.split(' ').filter(Boolean);
  for (let i = words.length; i >= 1; i--) {
    const hit = ALIAS_INDEX.get(words.slice(0, i).join(' '));
    if (hit && (!hit.exact || i === words.length)) return hit.entry;
  }
  return null;
}

function applyVariants(entry: NutritionEntry, key: string): NutritionEntry {
  for (const [re, id] of entry.variants ?? []) {
    if (re.test(key)) {
      const v = ENTRY_BY_ID.get(id);
      if (v) return v;
    }
  }
  return entry;
}

/** Normalise une clé reçue (déjà produite par keyOf en général). */
function normKey(key: string): string {
  return keyOf(key).replace(/\s+/g, ' ').trim();
}

const lookupCache = new Map<string, NutritionEntry | null>();

/**
 * Entrée de la table pour une clé d'ingrédient : alias le plus long en préfixe de mots, en
 * retirant au besoin un qualificatif (« gros oignon ») ou un contenant (« filet de lieu »),
 * puis précision éventuelle (variants : « lait entier », « crème légère »…). null si inconnue.
 */
export function findNutritionEntry(rawKey: string | null | undefined): NutritionEntry | null {
  if (!rawKey) return null;
  const cached = lookupCache.get(rawKey);
  if (cached !== undefined) return cached;
  const key = normKey(rawKey);
  let found: NutritionEntry | null = null;
  let candidate = key;
  for (let step = 0; step < 4 && candidate && !found; step++) {
    found = matchPrefix(candidate);
    if (found) break;
    const next = candidate.replace(LEADING_QUALIFIERS, '').replace(LEADING_CONTAINERS, '').trim();
    if (next === candidate) break;
    candidate = next;
  }
  const result = found ? applyVariants(found, key) : null;
  if (lookupCache.size > 5000) lookupCache.clear();
  lookupCache.set(rawKey, result);
  return result;
}

export function vectorToNutrition(v: NutrientVector): Required<Nutrition> {
  return { kcal: v[0], proteins: v[1], carbs: v[2], sugars: v[3], fat: v[4], saturatedFat: v[5], fiber: v[6], salt: v[7] };
}

// =============================================================================
// Valeurs d'un produit du catalogue (repli)
// =============================================================================

export interface ProductNutrition {
  /** Valeurs pour 100 g (ou 100 ml si `per` = 'ml'). */
  nutrition: Nutrition;
  per: 'g' | 'ml';
}

/**
 * Valeurs d'un produit utilisables (repli) : énergie présente, entre 0 et 900 kcal/100 g, et
 * cohérente avec les macronutriments quand ils sont renseignés (écart ≤ 35 % ou 40 kcal) —
 * écarte les valeurs « par portion » ou mal saisies.
 */
export function plausibleProductNutrition(n: Nutrition | null | undefined): Nutrition | null {
  if (!n || typeof n !== 'object') return null;
  const kcal = Number(n.kcal);
  if (!Number.isFinite(kcal) || kcal < 0 || kcal > 900) return null;
  const out: Nutrition = {};
  for (const k of NUTRIENT_KEYS) {
    const v = n[k];
    if (v == null) continue;
    const x = Number(v);
    if (!Number.isFinite(x) || x < 0 || (k !== 'kcal' && x > 100)) return null;
    out[k] = x;
  }
  const p = out.proteins;
  const c = out.carbs;
  const f = out.fat;
  if (p != null && c != null && f != null) {
    const est = 4 * p + 4 * c + 9 * f + 2 * (out.fiber ?? 0);
    if (Math.abs(est - kcal) > Math.max(40, 0.35 * kcal)) return null;
    if (p + c + f > 101) return null;
  }
  return out;
}

// =============================================================================
// Poids consommé d'une ligne d'ingrédient
// =============================================================================

/** Ligne d'ingrédient (sous-ensemble de recipe_ingredients). */
export interface NutritionRow {
  ingredient_key: string;
  quantity_base: number | string | null;
  base_unit: BaseUnit | null;
  unit: UnitCode | null;
  grams_per_piece: number | string | null;
  optional: boolean;
  pantry_staple: boolean;
  note?: string | null;
}

export interface IngredientWeight {
  /** Grammes consommés (après part comestible et rétention), null si non convertible. */
  grams: number | null;
  /** Millilitres mesurés (pour les valeurs d'un produit liquide données pour 100 ml). */
  ml: number | null;
  /** Mesure en volume d'un liquide (bouillon prêt…) plutôt qu'en cuillères de poudre. */
  liquidMeasure: boolean;
}

const SPOON_UNITS = new Set<UnitCode>(['cas', 'cac', 'pincee']);
const COOKING_WATER_NOTE = /(eau de cuisson|l'eau des pates|cuisson des pates|pour l'eau|eau de la cuisson)/;

function num(v: number | string | null | undefined): number | null {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Poids d'une pièce : valeur saisie (sauf estimation générique quand la table est plus précise), table, produit, estimation. */
function pieceGrams(row: NutritionRow, entry: NutritionEntry | null, product: ProductSummary | null): number | null {
  const stored = num(row.grams_per_piece);
  const unitSpecific = entry?.unitGrams?.[row.unit ?? 'piece'] ?? (row.unit == null ? entry?.unitGrams?.piece : undefined);
  const estimate = gramsPerPieceFor(row.ingredient_key);
  if (stored != null && stored > 0) {
    // Estimation générique enregistrée d'office (« pain » = 400 g) : la table sait qu'une tranche pèse 35 g.
    if (unitSpecific != null && estimate != null && Math.abs(stored - estimate) < 1e-9) return unitSpecific;
    return effectiveGramsPerPiece(stored, product, { key: row.ingredient_key, unit: row.unit });
  }
  if (unitSpecific != null) return unitSpecific;
  return effectiveGramsPerPiece(null, product, { key: row.ingredient_key, unit: row.unit }) ?? estimate;
}

/**
 * Poids consommé d'une ligne (quantité de la recette, portions de base) : g tels quels, ml × densité,
 * pièces × poids d'une pièce ; part comestible des pièces (épluchures, coquille) ou de tout poids
 * (os) ; rétention (gros sel de l'eau de cuisson, huile de friture).
 */
export function ingredientGrams(row: NutritionRow, entry: NutritionEntry | null, product: ProductSummary | null = null): IngredientWeight {
  const qty = num(row.quantity_base);
  const base = row.base_unit;
  const out: IngredientWeight = { grams: null, ml: null, liquidMeasure: false };
  if (qty == null || qty < 0 || !base) return out;
  let grams: number | null;
  let fromPieces = false;
  if (isFreshHerbKey(row.ingredient_key) && entry?.id === 'herbes_fraiches') {
    grams = herbGrams(qty, base, row.unit, row.ingredient_key);
  } else if (base === 'g') {
    grams = qty;
  } else if (base === 'ml') {
    out.ml = qty;
    out.liquidMeasure = row.unit == null || !SPOON_UNITS.has(row.unit);
    grams = qty * (entry?.density ?? 1);
  } else {
    const gpp = pieceGrams(row, entry, product);
    grams = gpp == null ? null : qty * gpp;
    fromPieces = true;
  }
  if (grams == null) return out;
  if (entry?.edible != null && (fromPieces || entry.edibleAll)) grams *= entry.edible;
  let retention = entry?.retention ?? 1;
  if (entry && (entry.id === 'sel' || entry.id === 'gros_sel') && row.note && COOKING_WATER_NOTE.test(keyOf(row.note))) {
    retention = Math.min(retention, COOKING_WATER_SALT_RETENTION);
  }
  grams *= retention;
  if (out.ml != null) out.ml *= retention;
  out.grams = grams;
  return out;
}

// =============================================================================
// Recette : apports par portion
// =============================================================================

export interface ResolvedProductLink {
  product: ProductSummary | null;
  notPurchased?: boolean;
}

export type IngredientNutritionSource = 'table' | 'product' | null;

export interface IngredientNutritionDetail {
  key: string;
  /** Entrée de la table retenue (null : produit ou inconnu). */
  entryId: string | null;
  source: IngredientNutritionSource;
  /** Grammes consommés pour la recette entière (portions de base), null si non convertibles. */
  grams: number | null;
  /** Énergie apportée à la recette entière, null si inconnue. */
  kcal: number | null;
  /** Compté dans la couverture (hors eau, facultatifs et petites quantités non précisées). */
  counted: boolean;
}

export interface RecipeNutritionCalc {
  /** Apports par portion (8 valeurs arrondies), null si aucun ingrédient chiffré. */
  perServing: Nutrition | null;
  /** Part du poids des ingrédients (hors eau et facultatifs) dont les valeurs sont connues (0–1). */
  coverage: number;
  /** Poids d'une portion (g, ingrédients pesés). */
  gramsPerServing: number;
  ingredients: IngredientNutritionDetail[];
}

/** Ids des produits dont il faut lire les valeurs : ingrédients absents de la table mais liés à un produit. */
export function productIdsNeedingNutrition(rows: readonly NutritionRow[], links: ReadonlyMap<string, ResolvedProductLink>): number[] {
  const ids = new Set<number>();
  for (const r of rows) {
    if (r.optional || findNutritionEntry(r.ingredient_key)) continue;
    const p = links.get(r.ingredient_key)?.product;
    if (p) ids.add(p.id);
  }
  return [...ids];
}

/** Arrondis d'affichage : kcal entières, grammes au dixième, sel au centième. */
export function roundNutrition(n: Record<NutrientKey, number>): Nutrition {
  return {
    kcal: Math.round(n.kcal),
    proteins: round(n.proteins, 1),
    carbs: round(n.carbs, 1),
    sugars: round(n.sugars, 1),
    fat: round(n.fat, 1),
    saturatedFat: round(n.saturatedFat, 1),
    fiber: round(n.fiber, 1),
    salt: round(n.salt, 2),
  };
}

function zero(): Record<NutrientKey, number> {
  return { kcal: 0, proteins: 0, carbs: 0, sugars: 0, fat: 0, saturatedFat: 0, fiber: 0, salt: 0 };
}

/**
 * Apports par portion d'une recette : somme des ingrédients (hors facultatifs) aux portions de
 * base, divisée par `servings`. Valeurs : table de référence, sinon produit associé (`links` +
 * `productNutrition`), sinon ingrédient inconnu (exclu, fait baisser la couverture).
 * Couverture = poids des ingrédients connus / poids total (eau exclue ; un ingrédient principal
 * de quantité inconnue compte pour 50 g non chiffrés ; sel, épices, herbes sans quantité ignorés).
 */
export function computeNutritionFromRows(
  rows: readonly NutritionRow[],
  servings: number,
  links: ReadonlyMap<string, ResolvedProductLink> = new Map(),
  productNutrition: ReadonlyMap<number, ProductNutrition> = new Map(),
): RecipeNutritionCalc {
  const totals = zero();
  let totalWeight = 0;
  let coveredWeight = 0;
  let knownGrams = 0;
  let any = false;
  const details: IngredientNutritionDetail[] = [];
  for (const r of rows) {
    const entry = findNutritionEntry(r.ingredient_key);
    const link = links.get(r.ingredient_key);
    const product = link?.product ?? null;
    const detail: IngredientNutritionDetail = { key: r.ingredient_key, entryId: entry?.id ?? null, source: null, grams: null, kcal: null, counted: false };
    details.push(detail);
    if (r.optional) continue;
    const water = entry?.water || (!entry && link?.notPurchased);
    const w = ingredientGrams(r, entry, product);
    detail.grams = w.grams == null ? null : round(w.grams, 1);
    if (water) {
      if (w.grams != null) detail.kcal = 0;
      detail.source = entry ? 'table' : null;
      continue;
    }

    // Valeurs pour 100 g (ou 100 ml) et quantité correspondante.
    let values: Nutrition | null = null;
    let amount: number | null = w.grams;
    if (entry) {
      const vector = entry.liquid && w.liquidMeasure && w.ml != null ? entry.liquid : entry.n;
      values = vectorToNutrition(vector);
      if (entry.liquid && w.liquidMeasure && w.ml != null) amount = w.ml;
      detail.source = 'table';
    } else if (product) {
      const pn = productNutrition.get(product.id);
      if (pn) {
        values = pn.nutrition;
        if (pn.per === 'ml' && w.ml != null) amount = w.ml;
        detail.source = 'product';
      }
    }

    if (w.grams == null) {
      // Quantité inconnue : négligeable pour le sel, les épices, les herbes ; sinon non chiffrée.
      if (entry?.minor || (!entry && r.pantry_staple)) continue;
      detail.counted = true;
      totalWeight += UNKNOWN_INGREDIENT_GRAMS;
      continue;
    }
    detail.counted = true;
    totalWeight += w.grams;
    if (!values || amount == null) continue;
    coveredWeight += w.grams;
    knownGrams += w.grams;
    any = true;
    const f = amount / 100;
    for (const k of NUTRIENT_KEYS) totals[k] += (values[k] ?? 0) * f;
    detail.kcal = round((values.kcal ?? 0) * f, 1);
  }
  const s = servings > 0 ? servings : 1;
  const coverage = totalWeight > 0 ? round(coveredWeight / totalWeight, 2) : any ? 1 : 0;
  if (!any) return { perServing: null, coverage, gramsPerServing: 0, ingredients: details };
  const per = zero();
  for (const k of NUTRIENT_KEYS) per[k] = totals[k] / s;
  return { perServing: roundNutrition(per), coverage, gramsPerServing: Math.round(knownGrams / s), ingredients: details };
}

// =============================================================================
// Valeur affichée : saisie sur la recette ou calcul
// =============================================================================

/** Deux valeurs nutritionnelles identiques (mêmes clés, mêmes nombres). */
export function sameNutrition(a: Nutrition | null | undefined, b: Nutrition | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  for (const k of NUTRIENT_KEYS) {
    const x = a[k];
    const y = b[k];
    if (x == null && y == null) continue;
    if (x == null || y == null || Math.abs(Number(x) - Number(y)) > 1e-9) return false;
  }
  return true;
}

/**
 * Valeur saisie à la main (ou estimée par Gemini à la création) : présente et différente du
 * dernier calcul mémorisé. Une valeur calculée renvoyée telle quelle par le formulaire
 * d'édition reste « calculée » (elle sera recalculée).
 */
export function isProvidedNutrition(stored: Nutrition | null | undefined, storedComputed: Nutrition | null | undefined): boolean {
  return stored != null && Object.keys(stored).length > 0 && !sameNutrition(stored, storedComputed);
}

export interface EffectiveNutrition {
  perServing: Nutrition | null;
  /** Couverture du calcul (1 pour une valeur saisie). */
  coverage: number;
  source: NutritionSource | null;
}

/**
 * Valeur saisie complétée par le calcul pour les nutriments qu'elle ne donne pas (une estimation
 * Gemini ne donne souvent que kcal, protéines, glucides et lipides) : la saisie prime toujours.
 */
export function completeNutrition(provided: Nutrition, computed: Nutrition | null | undefined): Nutrition {
  if (!computed) return provided;
  const out: Nutrition = {};
  for (const k of NUTRIENT_KEYS) {
    const v = provided[k] ?? computed[k];
    if (v != null) out[k] = v;
  }
  return out;
}

/**
 * Valeur à afficher : saisie sur la recette si elle existe (complétée par le calcul s'il est
 * suffisant), sinon calcul (couverture ≥ 70 %), sinon rien.
 */
export function effectiveNutrition(stored: Nutrition | null | undefined, storedComputed: Nutrition | null | undefined, calc: { perServing: Nutrition | null; coverage: number }): EffectiveNutrition {
  const enough = calc.perServing != null && calc.coverage >= NUTRITION_MIN_COVERAGE;
  if (isProvidedNutrition(stored, storedComputed)) {
    return { perServing: completeNutrition(stored as Nutrition, enough ? calc.perServing : null), coverage: 1, source: 'recipe' };
  }
  if (enough) return { perServing: calc.perServing, coverage: calc.coverage, source: 'computed' };
  return { perServing: null, coverage: calc.coverage, source: null };
}

// =============================================================================
// Journée : apports par personne présente
// =============================================================================

export interface DayPerson {
  id: Uuid;
  name: string;
  portionFactor: number;
  kcalPerDay?: number | null;
}

export interface DayMeal {
  slot: MealSlot;
  kind: string;
  status: string;
  presentPersonIds: readonly Uuid[];
  nutrition?: MealNutrition | null;
}

/**
 * Apports du jour par personne : Σ (apports d'une portion × facteur de portion de la personne)
 * sur les repas prévus ou cuisinés où elle est présente et dont les valeurs sont connues.
 * Besoins comparables (`kcalTarget`) = besoins du jour × Σ part des créneaux comptés
 * (SLOT_SHARE : midi + soir ≈ 65 %). Les repas sans valeurs (extérieur, libre, à planifier,
 * recette non chiffrée) sont comptés dans `missingMeals` et ne pèsent pas sur la cible.
 * Personnes sans aucun repas chiffré ce jour-là : absentes du résultat.
 */
export function dayNutritionPerPerson(persons: readonly DayPerson[], meals: readonly DayMeal[]): PersonDayNutrition[] {
  const out: PersonDayNutrition[] = [];
  for (const p of persons) {
    const sum = zero();
    let share = 0;
    let counted = 0;
    let missing = 0;
    const factor = Number.isFinite(p.portionFactor) && p.portionFactor > 0 ? p.portionFactor : 1;
    for (const m of meals) {
      if (m.status === 'skipped' || !m.presentPersonIds.includes(p.id)) continue;
      const n = m.nutrition?.perPortion;
      if (!n || n.kcal == null) {
        missing++;
        continue;
      }
      counted++;
      share += SLOT_SHARE[m.slot] ?? 0;
      for (const k of NUTRIENT_KEYS) sum[k] += (n[k] ?? 0) * factor;
    }
    if (!counted) continue;
    share = round(share, 4);
    const r = roundNutrition(sum);
    // Besoins du profil ; à défaut, repère adulte (2100 kcal) × facteur de portion.
    const kcalPerDay = p.kcalPerDay != null && p.kcalPerDay > 0 ? p.kcalPerDay : Math.round((REFERENCE_KCAL * factor) / 10) * 10;
    out.push({
      personId: p.id,
      name: p.name,
      kcal: r.kcal as number,
      kcalTarget: Math.round((kcalPerDay * share) / 10) * 10,
      proteins: r.proteins as number,
      carbs: r.carbs as number,
      sugars: r.sugars as number,
      fat: r.fat as number,
      saturatedFat: r.saturatedFat as number,
      fiber: r.fiber as number,
      salt: r.salt as number,
      kcalPerDay,
      targetShare: round(share, 2),
      portionFactor: factor,
      mealCount: counted,
      missingMeals: missing,
    });
  }
  return out;
}
