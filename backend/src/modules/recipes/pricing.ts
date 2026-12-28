import type { BaseUnit, ProductSummary, UnitCode } from '@shared/api-types';
import { costOfQuantity, round, type PackInfo } from '../../domain/units';
import { normName } from './ingredients';

/**
 * Chiffrage d'une quantité d'ingrédient avec un produit du catalogue — fonctions PURES
 * partagées par le coût des recettes (cost.ts) et le choix du produit (matching.ts).
 */

/**
 * Poids d'une pièce utilisé pour convertir : valeur saisie (ou estimée par ingrédient),
 * sinon taille d'un élément du conditionnement du produit (« 6X125G » -> 125 g,
 * « 400G » -> 400 g : une boîte, un pot, un sachet = un produit).
 */
export function effectiveGramsPerPiece(stored: number | null, product: ProductSummary | null): number | null {
  if (stored != null && stored > 0) return stored;
  if (!product || !product.packQty || !product.packUnit || product.packUnit === 'piece') return null;
  const n = product.packCount && product.packCount > 1 ? product.packCount : 1;
  return round(product.packQty / n, 3);
}

/** Produit vendu à l'unité d'après son libellé (« POIVRON VERT PIECE », « AVOCAT PCE ») sans contenance connue. */
export function soldByPiece(p: ProductSummary): boolean {
  if (p.packQty) return false;
  return /\b(piece|pieces|pce|unite|l'unite)\b/.test(normName(p.label));
}

/**
 * Conditionnement retenu pour chiffrer : celui du produit, ou « 1 pièce » pour un produit
 * vendu à l'unité quand l'ingrédient se compte (2 poivrons, 1 botte de radis).
 */
export function effectivePack(product: ProductSummary, unit: UnitCode | null, baseUnit: BaseUnit | null): PackInfo {
  if (product.packQty && product.packUnit) return { priceCents: product.priceCents, packQty: product.packQty, packUnit: product.packUnit };
  if (baseUnit === 'piece' && (unit == null || unit === 'piece' || unit === 'botte') && soldByPiece(product)) {
    return { priceCents: product.priceCents, packQty: 1, packUnit: 'piece' };
  }
  return { priceCents: product.priceCents, packQty: null, packUnit: null };
}

/** Coût proportionnel (centimes) d'une quantité en unité de base, null si non chiffrable. */
export function quantityCost(
  qtyBase: number | null,
  baseUnit: BaseUnit | null,
  unit: UnitCode | null,
  product: ProductSummary | null,
  storedGramsPerPiece: number | null,
): number | null {
  if (qtyBase == null || !baseUnit || !product) return null;
  return costOfQuantity({ qty: qtyBase, unit: baseUnit }, effectivePack(product, unit, baseUnit), effectiveGramsPerPiece(storedGramsPerPiece, product));
}

/** Prix de 1000 unités de base (g, ml ou pièces) : comparaison des produits candidats. */
export function pricePerThousand(product: ProductSummary, baseUnit: BaseUnit | null, unit: UnitCode | null, gramsPerPiece: number | null): number | null {
  const base = baseUnit ?? product.packUnit ?? null;
  if (!base) return null;
  return quantityCost(1000, base, unit, product, gramsPerPiece);
}
