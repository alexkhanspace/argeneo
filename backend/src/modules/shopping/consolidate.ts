import type { BaseUnit, IngredientDto, IsoDate, MealSlot, ProductSummary, RayonCode, UnitCode, Uuid } from '@shared/api-types';
import { RAYON_BY_CODE, UNITS } from '../../domain/reference';
import { rayonFromLabel } from '../../domain/rayons';
import { convertBase, formatBaseQuantity, packagesFor, round, type PackInfo } from '../../domain/units';
import { agreeName, formatQuantityFr, gramsPerPieceFor, tidyName, unitLabel } from '../recipes/ingredients';
import { effectiveGramsPerPiece, effectivePack } from '../recipes/pricing';

/**
 * Consolidation de la liste de courses depuis le menu — fonctions PURES (testées dans
 * consolidate.test.ts) :
 *
 *   consolidateShopping(meals, { pantry, includeStaples, includeOptional })
 *     -> lignes regroupées par produit associé (sinon par clé d'ingrédient), quantités
 *        additionnées en unité de base (conversions g ↔ ml, pièce ↔ g avec le poids d'une
 *        pièce ; unités incompatibles -> lignes séparées), placard déduit, nombre de
 *        conditionnements, prix et texte lisible.
 *   finalizeLine(draft)   paquets, prix et besoin lisible d'une ligne (régénération, fusion)
 *   linePrice(product, packages)   prix d'un conditionnement et total (remise par lot comprise)
 *   packagesText / composeQuantityText / formatNeed   textes FR
 *
 * Produits de base (sel, poivre, huile…) et ingrédients facultatifs : exclus par défaut
 * (listés dans `skippedStaples` / `skippedOptional`). L'eau du robinet n'est jamais ajoutée.
 */

const NBSP = '\u00a0';
/** Le placard couvre le besoin à 8 % près (même tolérance que les conditionnements). */
export const PANTRY_TOLERANCE = 0.08;

const UNIT_REF = new Map(UNITS.map((u) => [u.code, u]));
/** Unités « métriques » : le besoin s'affiche en g / kg / ml / cl / L. */
const METRIC_UNITS = new Set<UnitCode>(['g', 'kg', 'mg', 'ml', 'cl', 'dl', 'l']);

// =============================================================================
// Entrées / sorties
// =============================================================================

export interface ConsolidateMeal {
  mealId: Uuid;
  date: IsoDate;
  slot: MealSlot;
  title: string;
  /** Ingrédients de la recette à l'échelle des portions du repas (getScaledIngredients). */
  ingredients: IngredientDto[];
}

/** Article disponible du placard (quantité en unité de base si connue). */
export interface PantryStock {
  id: Uuid;
  label: string;
  ingredientKey: string | null;
  productId: number | null;
  quantityBase: number | null;
  baseUnit: BaseUnit | null;
}

export interface ConsolidateOptions {
  /** Articles disponibles du placard à déduire (absent = pas de déduction). */
  pantry?: PantryStock[] | null;
  includeStaples?: boolean;
  includeOptional?: boolean;
}

/** Ligne avant chiffrage (régénération : fusion avec une ligne existante). */
export interface LineDraft {
  label: string;
  product: ProductSummary | null;
  /** Besoin restant (après placard) en unité de base ; null = quantité non précisée. */
  neededQty: number | null;
  baseUnit: BaseUnit | null;
  /** Unité saisie commune à toutes les contributions (gousse, c. à soupe…), sinon null. */
  displayUnit: UnitCode | null;
  /**
   * Unité de base commune des contributions quand elle diffère de celle de la ligne (recette en
   * pièces ou en ml, produit vendu au poids) : le besoin s'affiche dans l'unité de la recette.
   */
  displayBase?: BaseUnit | null;
  /** Poids d'une pièce (conversion pièce ↔ g pour les conditionnements). */
  gramsPerPiece: number | null;
  /** Quantité déduite grâce au placard (même unité que neededQty). */
  pantryQty: number | null;
}

export interface ConsolidatedLine extends LineDraft {
  /** Clé stable (produit ou ingrédient + unité de base) : conserve l'état coché à la régénération. */
  lineKey: string;
  /** Clé d'ingrédient principale (la plus fréquente). */
  ingredientKey: string;
  ingredientKeys: string[];
  /** Besoin total avant déduction du placard. */
  totalQty: number | null;
  packages: number;
  priceCents: number | null;
  estimatedCents: number | null;
  /** « 750 g nécessaires (250 g au placard) », null si quantité inconnue. */
  needText: string | null;
  rayon: RayonCode;
  isFood: boolean;
  mealIds: Uuid[];
}

export interface PantryCoverage {
  label: string;
  pantryLabel: string;
  pantryItemId: Uuid;
  fully: boolean;
}

export interface ConsolidateResult {
  lines: ConsolidatedLine[];
  skippedStaples: string[];
  skippedOptional: string[];
  pantry: PantryCoverage[];
}

// =============================================================================
// Textes
// =============================================================================

function capitalize(s: string): string {
  return s ? s.charAt(0).toLocaleUpperCase('fr-FR') + s.slice(1) : s;
}

/** Nombre de conditionnements lisible : « 2 paquets », « 3 pièces » (produit vendu à l'unité). */
export function packagesText(packages: number, product: ProductSummary | null, pack: PackInfo | null): string | null {
  if (!product) return null;
  const byPiece = pack?.packUnit === 'piece' && pack.packQty === 1;
  if (byPiece) return `${packages}${NBSP}${packages > 1 ? 'pièces' : 'pièce'}`;
  return `${packages}${NBSP}${packages > 1 ? 'paquets' : 'paquet'}`;
}

/** Arrondi d'affichage des grammes et millilitres (lisibilité en magasin). */
function roundMetric(qty: number): number {
  if (qty <= 0) return 0;
  if (qty < 100) return Math.max(1, Math.round(qty));
  if (qty < 1000) return Math.round(qty / 5) * 5;
  return qty;
}

/** Ce qui se compte s'achète entier : 2,3 oignons -> 3 (une demi-pièce reste affichée « ½ »). */
function roundCount(qty: number): number {
  return qty > 1 ? Math.ceil(qty - 0.05) : qty;
}

/**
 * Quantité lisible d'un besoin en unité de base : unité saisie commune (« 3 gousses »,
 * « 2 c. à soupe »), sinon g / kg / ml / cl / L, sinon nombre de pièces accordé au nom
 * (« 4 œufs », « ½ chou-fleur »). `display.base` : unité de la recette quand elle diffère de
 * celle de la ligne (pièces converties en grammes pour un produit vendu au poids…).
 */
export function formatNeed(
  qty: number,
  baseUnit: BaseUnit,
  displayUnit: UnitCode | null,
  name: string,
  display: { base?: BaseUnit | null; gramsPerPiece?: number | null } = {},
): string {
  let unit = baseUnit;
  let value = qty;
  if (display.base && display.base !== baseUnit) {
    const converted = convertBase(qty, baseUnit, display.base, display.gramsPerPiece ?? null);
    if (converted != null) {
      unit = display.base;
      value = converted;
    }
  }
  const ref = displayUnit ? UNIT_REF.get(displayUnit) : undefined;
  if (displayUnit && ref && ref.base === unit && ref.toBase && !METRIC_UNITS.has(displayUnit) && displayUnit !== 'piece') {
    let q = value / ref.toBase;
    if (unit === 'piece') q = roundCount(q);
    const shown = formatQuantityFr(q, displayUnit);
    const n = Number(shown.replace(',', '.'));
    return `${shown === '0,5' ? '½' : shown}${NBSP}${unitLabel(displayUnit, n)}`;
  }
  if (unit === 'g' || unit === 'ml') return formatBaseQuantity(roundMetric(value), unit).replace(' ', NBSP);
  const shown = formatQuantityFr(roundCount(value), 'piece');
  const n = Number(shown.replace(',', '.'));
  const noun = agreeName(tidyName(name), n);
  return `${shown === '0,5' ? '½' : shown}${NBSP}${noun}`;
}

/** Valeur numérique affichée en tête d'un texte de quantité (accord de « nécessaire »). */
function leadingNumber(text: string): number {
  if (text.startsWith('½')) return 0.5;
  const m = /^(\d+(?:,\d+)?)/.exec(text);
  return m ? Number(m[1].replace(',', '.')) : 1;
}

/** « 750 g nécessaires (250 g au placard) ». */
export function buildNeedText(
  d: Pick<LineDraft, 'neededQty' | 'baseUnit' | 'displayUnit' | 'pantryQty' | 'label'> & Partial<Pick<LineDraft, 'displayBase' | 'gramsPerPiece'>>,
): string | null {
  if (d.neededQty == null || !d.baseUnit) return null;
  const display = { base: d.displayBase ?? null, gramsPerPiece: d.gramsPerPiece ?? null };
  const need = formatNeed(d.neededQty, d.baseUnit, d.displayUnit, d.label, display);
  const plural = leadingNumber(need) >= 2;
  let text = `${need} ${plural ? 'nécessaires' : 'nécessaire'}`;
  if (d.pantryQty != null && d.pantryQty > 0) text += ` (${formatNeed(d.pantryQty, d.baseUnit, d.displayUnit, d.label, display)} au placard)`;
  return text;
}

/** Texte complet d'une ligne « menu » : « 2 paquets · 750 g nécessaires ». */
export function composeQuantityText(pkText: string | null, needText: string | null): string | null {
  if (pkText && needText) return `${pkText} · ${needText}`;
  return needText ?? pkText ?? null;
}

// =============================================================================
// Prix
// =============================================================================

/**
 * Prix d'un conditionnement (remise immédiate active dès 1 article déduite) et total pour
 * `packages` conditionnements ; une remise par lot (« BRI : 6,42 € / 2 UVC ») s'applique aux
 * lots complets. null si le produit n'a pas de prix (indisponible).
 */
export function linePrice(product: ProductSummary | null, packages: number): { priceCents: number | null; estimatedCents: number | null } {
  if (!product) return { priceCents: null, estimatedCents: null };
  const unit = product.effectivePriceCents ?? product.priceCents;
  if (unit == null) return { priceCents: null, estimatedCents: null };
  const n = Math.max(0, Math.round(packages));
  let total = unit * n;
  const promo = product.promo;
  const min = promo?.minQuantity ?? 1;
  if (promo?.active && promo.kind === 'instant_discount' && promo.effectivePriceCents != null && min > 1 && n >= min) {
    const discounted = Math.floor(n / min) * min;
    total = Math.min(total, promo.effectivePriceCents * discounted + unit * (n - discounted));
  }
  return { priceCents: unit, estimatedCents: Math.round(total) };
}

// =============================================================================
// Chiffrage d'une ligne
// =============================================================================

/** Conditionnement retenu pour compter les paquets (null sans produit ou sans contenance). */
export function packFor(product: ProductSummary | null, displayUnit: UnitCode | null, baseUnit: BaseUnit | null): PackInfo | null {
  if (!product) return null;
  const pack = effectivePack(product, displayUnit, baseUnit);
  return pack.packQty && pack.packUnit ? pack : null;
}

/** Paquets, prix et textes d'une ligne (besoin déjà déduit du placard). */
export function finalizeLine(d: LineDraft): Pick<ConsolidatedLine, 'packages' | 'priceCents' | 'estimatedCents' | 'needText'> & { quantityText: string | null } {
  const pack = packFor(d.product, d.displayUnit, d.baseUnit);
  let packages = 1;
  if (pack && d.neededQty != null && d.baseUnit) {
    packages = packagesFor({ qty: d.neededQty, unit: d.baseUnit }, pack, d.gramsPerPiece) ?? 1;
    if (packages < 1) packages = 1;
  }
  const price = linePrice(d.product, packages);
  const needText = buildNeedText(d);
  return { packages, ...price, needText, quantityText: composeQuantityText(packagesText(packages, d.product, pack), needText) };
}

// =============================================================================
// Consolidation
// =============================================================================

interface Bucket {
  unit: BaseUnit | null;
  qty: number;
  /** Au moins une contribution sans quantité. */
  unknown: boolean;
  units: Set<UnitCode | null>;
  /** Unités de base des contributions (affichage dans l'unité de la recette). */
  bases: Set<BaseUnit>;
  gpp: number | null;
  mealIds: Uuid[];
  order: number;
}

interface Group {
  key: string;
  product: ProductSummary | null;
  names: Map<string, { count: number; order: number }>;
  keys: Map<string, { count: number; order: number }>;
  rayonHints: RayonCode[];
  buckets: Bucket[];
  order: number;
}

function bump(map: Map<string, { count: number; order: number }>, k: string, order: number) {
  const cur = map.get(k);
  if (cur) cur.count++;
  else map.set(k, { count: 1, order });
}

function mostFrequent(map: Map<string, { count: number; order: number }>): string {
  return [...map.entries()].sort((a, b) => b[1].count - a[1].count || a[1].order - b[1].order)[0]?.[0] ?? '';
}

function pushMeal(b: Bucket, mealId: Uuid) {
  if (!b.mealIds.includes(mealId)) b.mealIds.push(mealId);
}

/** Pièce ↔ gramme : valeur de l'ingrédient, sinon estimation par clé, sinon taille d'un élément du produit. */
function gramsPerPieceOf(i: IngredientDto, product: ProductSummary | null): number | null {
  const stored = i.gramsPerPiece != null && i.gramsPerPiece > 0 ? i.gramsPerPiece : gramsPerPieceFor(i.ingredientKey);
  return effectiveGramsPerPiece(stored, product);
}

function rayonOf(g: Group, label: string): { rayon: RayonCode; isFood: boolean } {
  if (g.product) return { rayon: RAYON_BY_CODE.has(g.product.rayon) ? g.product.rayon : 'autre', isFood: g.product.isFood };
  const hint = g.rayonHints.find((r) => RAYON_BY_CODE.has(r));
  if (hint) return { rayon: hint, isFood: true };
  const byLabel = rayonFromLabel(label, { foodOnly: true });
  return { rayon: byLabel?.rayon ?? 'autre', isFood: true };
}

/**
 * Regroupe les ingrédients des repas en lignes de courses (voir l'en-tête du fichier).
 * Ordre des lignes : rayon (ordre de parcours), puis libellé.
 */
export function consolidateShopping(meals: readonly ConsolidateMeal[], opts: ConsolidateOptions = {}): ConsolidateResult {
  const groups = new Map<string, Group>();
  const staples = new Map<string, string>();
  const optional = new Map<string, string>();
  let order = 0;

  for (const meal of meals) {
    for (const ing of meal.ingredients) {
      order++;
      if (ing.notPurchased) continue;
      const key = ing.ingredientKey;
      if (!key) continue;
      const name = (ing.name || key).trim();
      if (ing.pantryStaple && !opts.includeStaples) {
        if (!staples.has(key)) staples.set(key, capitalize(tidyName(name)));
        continue;
      }
      if (ing.optional && !opts.includeOptional) {
        if (!optional.has(key)) optional.set(key, capitalize(tidyName(name)));
        continue;
      }
      const product = ing.product ?? null;
      const gKey = product ? `p:${product.id}` : `k:${key}`;
      let g = groups.get(gKey);
      if (!g) {
        g = { key: gKey, product, names: new Map(), keys: new Map(), rayonHints: [], buckets: [], order };
        groups.set(gKey, g);
      }
      bump(g.names, tidyName(name), order);
      bump(g.keys, key, order);
      if (ing.rayonHint) g.rayonHints.push(ing.rayonHint);

      const gpp = gramsPerPieceOf(ing, product);
      const qty = ing.quantityBase;
      const unit = ing.baseUnit;
      if (qty == null || !unit || !Number.isFinite(qty) || qty <= 0) {
        let b = g.buckets.find((x) => x.unit == null);
        if (!b) {
          b = { unit: null, qty: 0, unknown: true, units: new Set(), bases: new Set(), gpp, mealIds: [], order };
          g.buckets.push(b);
        }
        pushMeal(b, meal.mealId);
        continue;
      }
      // Unité de regroupement : celle du conditionnement du produit d'abord, sinon la première rencontrée.
      const packUnit = product?.packQty && product.packUnit ? product.packUnit : null;
      const known = g.buckets.filter((x) => x.unit != null).sort((a, b) => (a.unit === packUnit ? -1 : b.unit === packUnit ? 1 : a.order - b.order));
      let placed = false;
      for (const b of known) {
        const converted = convertBase(qty, unit, b.unit as BaseUnit, gpp ?? b.gpp);
        if (converted == null) continue;
        b.qty += converted;
        b.units.add(ing.unit ?? null);
        b.bases.add(unit);
        if (b.gpp == null && gpp != null) b.gpp = gpp;
        pushMeal(b, meal.mealId);
        placed = true;
        break;
      }
      if (!placed) {
        const toPack = packUnit ? convertBase(qty, unit, packUnit, gpp) : null;
        const b: Bucket = {
          unit: toPack != null ? packUnit : unit,
          qty: toPack ?? qty,
          unknown: false,
          units: new Set([ing.unit ?? null]),
          bases: new Set([unit]),
          gpp,
          mealIds: [meal.mealId],
          order,
        };
        g.buckets.push(b);
      }
    }
  }

  // Lignes (un seau d'unité = une ligne) ; une contribution sans quantité rejoint la première ligne chiffrée.
  type Raw = { g: Group; b: Bucket };
  const raws: Raw[] = [];
  for (const g of groups.values()) {
    const unknown = g.buckets.find((b) => b.unit == null);
    const known = g.buckets.filter((b) => b.unit != null);
    if (unknown && known.length) {
      for (const id of unknown.mealIds) pushMeal(known[0], id);
      known[0].unknown = true;
    }
    for (const b of known.length ? known : g.buckets) raws.push({ g, b });
  }

  const pantryLeft = new Map<Uuid, number | null>((opts.pantry ?? []).map((p) => [p.id, p.quantityBase]));
  const coverage: PantryCoverage[] = [];
  const lines: ConsolidatedLine[] = [];

  for (const { g, b } of raws.sort((x, y) => x.g.order - y.g.order || x.b.order - y.b.order)) {
    const label = capitalize(mostFrequent(g.names));
    const keys = [...g.keys.entries()].sort((a, b2) => b2[1].count - a[1].count || a[1].order - b2[1].order).map(([k]) => k);
    const unitsSeen = [...b.units];
    const displayUnit = unitsSeen.length === 1 ? (unitsSeen[0] ?? null) : null;
    const basesSeen = [...b.bases];
    const displayBase = basesSeen.length === 1 && basesSeen[0] !== b.unit ? basesSeen[0] : null;
    const total = b.unit ? round(b.qty, 3) : null;
    let remaining = total;
    let pantryQty = 0;
    let fullyCovered = false;

    if (opts.pantry?.length) {
      const matches = opts.pantry.filter(
        (p) => (g.product != null && p.productId === g.product.id) || (p.ingredientKey != null && g.keys.has(p.ingredientKey)),
      );
      for (const p of matches) {
        if (fullyCovered) break;
        const left = pantryLeft.get(p.id);
        if (left === 0) continue;
        if (remaining == null || left == null || p.baseUnit == null) {
          // Quantité inconnue (d'un côté ou de l'autre) : l'article du placard couvre la ligne.
          fullyCovered = true;
          coverage.push({ label, pantryLabel: p.label, pantryItemId: p.id, fully: true });
          break;
        }
        const available = convertBase(left, p.baseUnit, b.unit as BaseUnit, b.gpp);
        if (available == null || available <= 0) continue;
        const take = Math.min(available, remaining);
        remaining = round(remaining - take, 3);
        pantryQty = round(pantryQty + take, 3);
        const backToItem = convertBase(take, b.unit as BaseUnit, p.baseUnit, b.gpp) ?? left;
        pantryLeft.set(p.id, Math.max(0, round(left - backToItem, 3)));
        if (total != null && remaining <= total * PANTRY_TOLERANCE + 1e-9) {
          fullyCovered = true;
          coverage.push({ label, pantryLabel: p.label, pantryItemId: p.id, fully: true });
        } else {
          coverage.push({ label, pantryLabel: p.label, pantryItemId: p.id, fully: false });
        }
      }
    }
    if (fullyCovered) continue;

    const draft: LineDraft = {
      label,
      product: g.product,
      neededQty: remaining,
      baseUnit: b.unit,
      displayUnit,
      displayBase,
      gramsPerPiece: b.gpp,
      pantryQty: pantryQty > 0 ? pantryQty : null,
    };
    const fin = finalizeLine(draft);
    const { rayon, isFood } = rayonOf(g, label);
    lines.push({
      ...draft,
      lineKey: `${g.key}|${b.unit ?? '-'}`,
      ingredientKey: keys[0] ?? '',
      ingredientKeys: keys,
      totalQty: total,
      packages: fin.packages,
      priceCents: fin.priceCents,
      estimatedCents: fin.estimatedCents,
      needText: fin.needText,
      rayon,
      isFood,
      mealIds: b.mealIds,
    });
  }

  const rayonOrder = (r: RayonCode) => RAYON_BY_CODE.get(r)?.order ?? 999;
  lines.sort((a, b) => rayonOrder(a.rayon) - rayonOrder(b.rayon) || a.label.localeCompare(b.label, 'fr', { sensitivity: 'base' }) || a.lineKey.localeCompare(b.lineKey));
  return {
    lines,
    skippedStaples: [...staples.values()].sort((a, b) => a.localeCompare(b, 'fr')),
    skippedOptional: [...optional.values()].sort((a, b) => a.localeCompare(b, 'fr')),
    pantry: coverage,
  };
}

/** Pour fusionner deux besoins (régénération sans remplacement) : somme si l'unité est la même. */
export function addNeeds(a: number | null, b: number | null): number | null {
  if (a == null || b == null) return a ?? b ?? null;
  return round(a + b, 3);
}
