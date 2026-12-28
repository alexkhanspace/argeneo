import type { BaseUnit, ProductSummary, UnitCode } from '@shared/api-types';
import { costOfQuantity, round, type PackInfo } from '../../domain/units';
import { gramsPerPieceFor, normName } from './ingredients';

/**
 * Chiffrage d'une quantité d'ingrédient avec un produit du catalogue — fonctions PURES
 * partagées par le coût des recettes (cost.ts), le choix du produit (matching.ts) et la
 * liste de courses (shopping/consolidate.ts).
 */

/** Ingrédient chiffré : clé et unité saisie (conversions plus justes), prix retenu. */
export interface PricingContext {
  /** Clé d'ingrédient (keyOf). */
  key?: string | null;
  /** Unité saisie dans la recette (tranche, botte, c. à soupe…). */
  unit?: UnitCode | null;
  /** Prix en rayon plutôt que prix payé (comparaison des produits candidats). */
  shelfPrice?: boolean;
}

// =============================================================================
// Herbes fraîches
// =============================================================================

/**
 * Herbes aromatiques fraîches : dans une recette, une « pièce » est un brin ou une feuille
 * (≈ 1 g, voir gramsPerPieceFor), alors qu'un produit vendu à la pièce est un bouquet ou un
 * pot entier. Les quantités sont donc ramenées en grammes avant d'être converties.
 */
const FRESH_HERB_KEY = /^(aneth|persil|coriandre|ciboulette|estragon|menthe|basilic|romarin|sauge|cerfeuil)( |$)/;
const NOT_FRESH_HERB = /\b(seche|sechee|seches|sechees|lyophilise|lyophilisee|poudre|moulu|moulue|graine|graines|surgele|surgelee)\b/;
/** Herbes ciselées : ≈ 3 g la cuillère à soupe (15 ml). */
export const HERB_GRAMS_PER_ML = 0.2;
/** Poids d'une botte (bouquet) d'herbes. */
export const HERB_BUNCH_GRAMS = 30;
/** Poids d'herbe d'un pot (basilic en pot…). */
export const HERB_POT_GRAMS = 20;

export function isFreshHerbKey(key: string | null | undefined): key is string {
  return !!key && FRESH_HERB_KEY.test(key) && !NOT_FRESH_HERB.test(key);
}

/** Quantité d'herbe fraîche en grammes : c. à soupe ≈ 3 g, brin ou feuille ≈ 1 g, botte ≈ 30 g, pot ≈ 20 g. */
export function herbGrams(qtyBase: number, baseUnit: BaseUnit, unit: UnitCode | null | undefined, key: string): number {
  if (baseUnit === 'g') return qtyBase;
  if (baseUnit === 'ml') return round(qtyBase * HERB_GRAMS_PER_ML, 3);
  if (unit === 'botte') return qtyBase * HERB_BUNCH_GRAMS;
  if (unit === 'pot') return qtyBase * HERB_POT_GRAMS;
  return round(qtyBase * (gramsPerPieceFor(key) ?? 1), 3);
}

/** Grammes d'herbe -> quantité en unité de base pour une unité saisie (inverse de herbGrams). */
export function herbFromGrams(grams: number, baseUnit: BaseUnit, unit: UnitCode | null | undefined, key: string): number | null {
  const one = herbGrams(1, baseUnit, unit, key);
  return one > 0 ? grams / one : null;
}

/** Poids d'herbe d'une « pièce » d'un produit (pot ≈ 20 g, sinon bouquet ≈ 30 g). */
export function herbPieceGrams(product: ProductSummary | null): number | null {
  if (!product) return null;
  return /\bpots?\b/.test(normName(product.label)) ? HERB_POT_GRAMS : HERB_BUNCH_GRAMS;
}

// =============================================================================
// Poids d'une pièce
// =============================================================================

/** Unités qui désignent un élément du conditionnement (« 4 tranches » d'un paquet « 4T 160G »). */
const ELEMENT_UNITS = new Set<UnitCode>(['piece', 'tranche', 'boite', 'pot', 'sachet']);

/** Poids (ou volume) d'un élément d'un lot vendu au poids (« 4X100G » -> 100), null sinon. */
function elementSize(product: ProductSummary | null): number | null {
  if (!product?.packQty || !product.packCount || product.packCount <= 1) return null;
  if (product.packUnit !== 'g' && product.packUnit !== 'ml') return null;
  return round(product.packQty / product.packCount, 3);
}

/**
 * Poids d'une pièce utilisé pour convertir : valeur saisie (ou estimée par ingrédient),
 * sinon taille d'un élément du conditionnement du produit (« 6X125G » -> 125 g,
 * « 400G » -> 400 g : une boîte, un pot, un sachet = un produit).
 *
 * L'estimation par clé (`gramsPerPieceFor` : steak haché 125 g, tranche de jambon 45 g,
 * enregistrée d'office avec l'ingrédient) cède la place à la taille réelle d'un élément du
 * lot quand l'ingrédient se compte et que les deux valeurs sont du même ordre (« 4 steaks
 * hachés » avec « 4 × 100 g » -> 1 paquet, pas 2). Une valeur saisie différente de
 * l'estimation reste prioritaire.
 */
export function effectiveGramsPerPiece(stored: number | null, product: ProductSummary | null, ctx: PricingContext = {}): number | null {
  if (stored != null && stored > 0) {
    const element = elementSize(product);
    const estimate = ctx.key ? gramsPerPieceFor(ctx.key) : null;
    const counted = ctx.unit == null || ELEMENT_UNITS.has(ctx.unit);
    if (element != null && estimate != null && Math.abs(stored - estimate) < 1e-9 && counted && element >= stored / 2 && element <= stored * 2) {
      return element;
    }
    return stored;
  }
  if (!product || !product.packQty || !product.packUnit || product.packUnit === 'piece') return null;
  const n = product.packCount && product.packCount > 1 ? product.packCount : 1;
  return round(product.packQty / n, 3);
}

// =============================================================================
// Conditionnement, coût
// =============================================================================

/** Produit vendu à l'unité d'après son libellé (« POIVRON VERT PIECE », « AVOCAT PCE ») sans contenance connue. */
export function soldByPiece(p: ProductSummary): boolean {
  if (p.packQty) return false;
  return /\b(piece|pieces|pce|unite|l'unite)\b/.test(normName(p.label));
}

/**
 * Prix d'un conditionnement : prix payé (remise immédiate active dès 1 article déduite,
 * `effectivePriceCents`, comme la liste de courses), ou prix en rayon si `shelfPrice`
 * (comparaison des candidats : un lien choisi pendant une promotion ne lui survit pas).
 */
function packPrice(product: ProductSummary, shelfPrice?: boolean): number | null {
  return shelfPrice ? product.priceCents : (product.effectivePriceCents ?? product.priceCents);
}

/**
 * Conditionnement retenu pour chiffrer : celui du produit, ou « 1 pièce » pour un produit
 * vendu à l'unité quand l'ingrédient se compte (2 poivrons, 1 botte de radis).
 */
export function effectivePack(product: ProductSummary, unit: UnitCode | null, baseUnit: BaseUnit | null, opts: { shelfPrice?: boolean } = {}): PackInfo {
  const priceCents = packPrice(product, opts.shelfPrice);
  if (product.packQty && product.packUnit) return { priceCents, packQty: product.packQty, packUnit: product.packUnit };
  if (baseUnit === 'piece' && (unit == null || unit === 'piece' || unit === 'botte') && soldByPiece(product)) {
    return { priceCents, packQty: 1, packUnit: 'piece' };
  }
  return { priceCents, packQty: null, packUnit: null };
}

/** Coût proportionnel (centimes) d'une quantité en unité de base, null si non chiffrable. */
export function quantityCost(
  qtyBase: number | null,
  baseUnit: BaseUnit | null,
  unit: UnitCode | null,
  product: ProductSummary | null,
  storedGramsPerPiece: number | null,
  ctx: PricingContext = {},
): number | null {
  if (qtyBase == null || !baseUnit || !product) return null;
  const pack = effectivePack(product, unit, baseUnit, { shelfPrice: ctx.shelfPrice });
  if (isFreshHerbKey(ctx.key)) {
    // Herbe fraîche : besoin en grammes ; une pièce du produit est un bouquet ou un pot.
    const grams = herbGrams(qtyBase, baseUnit, unit, ctx.key);
    return costOfQuantity({ qty: grams, unit: 'g' }, pack, pack.packUnit === 'piece' ? herbPieceGrams(product) : null);
  }
  return costOfQuantity({ qty: qtyBase, unit: baseUnit }, pack, effectiveGramsPerPiece(storedGramsPerPiece, product, { key: ctx.key, unit }));
}

/** Prix de 1000 unités de base (g, ml ou pièces) au prix en rayon : comparaison des produits candidats. */
export function pricePerThousand(product: ProductSummary, baseUnit: BaseUnit | null, unit: UnitCode | null, gramsPerPiece: number | null, key?: string | null): number | null {
  const base = baseUnit ?? product.packUnit ?? null;
  if (!base) return null;
  return quantityCost(1000, base, unit, product, gramsPerPiece, { key, shelfPrice: true });
}
