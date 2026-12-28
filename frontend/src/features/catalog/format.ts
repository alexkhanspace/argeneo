import type { BaseUnit, CatalogImportDto, ProductDetail, ProductSummary } from '@shared/api-types';
import { formatNumber, formatQuantity, formatUnitPrice, NBSP, plural } from '@/lib/format';

/** Libellé d'une source de prix. */
export const SOURCE_LABEL: Record<CatalogImportDto['source'], string> = { drive: 'Drive', magasin: 'Magasin', unified: 'Drive + magasin' };

/** Emoji d'une source (import ou offre). */
export const SOURCE_EMOJI: Record<CatalogImportDto['source'], string> = { drive: '🚗', magasin: '🏬', unified: '🧾' };

/** Libellés des unités de base (formulaires). */
export const BASE_UNIT_OPTIONS: { value: BaseUnit; label: string }[] = [
  { value: 'g', label: 'grammes (g)' },
  { value: 'ml', label: 'millilitres (ml)' },
  { value: 'piece', label: 'pièces' },
];

/** Statut Leclerc (`nivactif`) lisible. */
export function nivactifLabel(n: number | null): string {
  switch (n) {
    case 0:
      return 'Nouveau, pas encore référencé';
    case 1:
      return 'Vendu récemment';
    case 2:
      return 'En stock';
    case 3:
      return 'Nouveau référencé';
    case 5:
      return 'En sommeil';
    case 6:
      return 'En sommeil, retiré des caisses';
    case 9:
      return 'Retiré des caisses';
    case null:
      return 'Statut inconnu';
    default:
      return `Statut ${n}`;
  }
}

/** Origine de la contenance. */
export function packSourceLabel(s: ProductDetail['packSource']): string {
  switch (s) {
    case 'parsed':
      return 'lue dans le libellé';
    case 'manual':
      return 'corrigée à la main';
    case 'gemini':
      return 'estimée par l’assistant';
    case 'off':
      return 'fournie par Open Food Facts';
    default:
      return 'inconnue';
  }
}

/**
 * Contenance lisible : « 500 g », « 1,5 L », « 6 × 330 ml », « 12 pièces » ; null si inconnue.
 */
export function formatPack(p: Pick<ProductSummary, 'packQty' | 'packUnit' | 'packCount'>): string | null {
  if (!p.packQty || p.packQty <= 0 || !p.packUnit) return null;
  if (p.packUnit === 'piece') {
    const n = Math.round(p.packQty * 100) / 100;
    return `${formatNumber(n)}${NBSP}${plural(n, 'pièce')}`;
  }
  const count = p.packCount && p.packCount > 1 ? p.packCount : 1;
  if (count > 1) return `${count}${NBSP}×${NBSP}${formatQuantity(p.packQty / count, p.packUnit)}`;
  return formatQuantity(p.packQty, p.packUnit);
}

/** Total d'un lot quand il diffère de l'affichage principal (« soit 1,98 L »). */
export function formatPackTotal(p: Pick<ProductSummary, 'packQty' | 'packUnit' | 'packCount'>): string | null {
  if (!p.packQty || !p.packUnit || p.packUnit === 'piece' || !p.packCount || p.packCount < 2) return null;
  return formatQuantity(p.packQty, p.packUnit);
}

/** Prix unitaire lisible (« 3,45 €/kg »), null si non calculable. */
export function formatProductUnitPrice(p: Pick<ProductSummary, 'unitPriceCents' | 'unitPriceUnit'>): string | null {
  if (p.unitPriceCents === null || p.unitPriceUnit === null) return null;
  return formatUnitPrice(p.unitPriceCents, p.unitPriceUnit);
}

/**
 * Saisie d'un montant en euros (« 1,99 », « 1.99 € », « 2 ») -> centimes.
 * Retourne null pour une saisie vide, NaN pour une saisie invalide.
 */
export function parseEurosInput(text: string): number | null {
  const t = text.replace(/[\s\u00A0\u202F€]/g, '').replace(',', '.');
  if (!t) return null;
  if (!/^\d+(\.\d{0,2})?$/.test(t)) return Number.NaN;
  return Math.round(Number(t) * 100);
}

/** Centimes -> texte de saisie (« 1,99 »). */
export function centsToInput(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return '';
  return (cents / 100).toFixed(2).replace('.', ',');
}

/** Saisie d'une quantité positive (« 500 », « 1,5 ») ; null si vide, NaN si invalide. */
export function parseQtyInput(text: string): number | null {
  const t = text.replace(/[\s\u00A0]/g, '').replace(',', '.');
  if (!t) return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n <= 0) return Number.NaN;
  return n;
}

/** Quantité -> texte de saisie (virgule décimale). */
export function qtyToInput(n: number | null | undefined): string {
  if (n === null || n === undefined) return '';
  return String(Math.round(n * 1000) / 1000).replace('.', ',');
}

/** Octets lisibles (« 5,4 Mo »). */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes}${NBSP}o`;
  if (bytes < 1024 * 1024) return `${formatNumber(bytes / 1024, 0)}${NBSP}ko`;
  return `${formatNumber(bytes / (1024 * 1024), 1)}${NBSP}Mo`;
}

/** Nombre entier avec séparateur de milliers (« 9 900 »). */
export function formatCount(n: number): string {
  return formatNumber(n, 0);
}
