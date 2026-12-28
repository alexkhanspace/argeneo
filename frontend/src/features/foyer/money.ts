import { LIMITS } from './constants';

/** « 120 », « 120,50 », « 120.5 € » -> centimes ; vide -> null ; illisible -> NaN. */
export function parseEurosToCents(text: string): number | null {
  const t = text.replace(/[\s€]/g, '').replace(',', '.');
  if (!t) return null;
  if (!/^\d+(\.\d{0,2})?$/.test(t)) return Number.NaN;
  return Math.round(Number(t) * 100);
}

/** Centimes -> texte d'édition (« 120 » ou « 120,50 »). */
export function centsToInput(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return '';
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2).replace('.', ',');
}

/** Message d'erreur d'un montant de budget saisi (null si valide). */
export function budgetInputError(text: string): string | null {
  const cents = parseEurosToCents(text);
  if (cents === null) return null;
  if (Number.isNaN(cents)) return 'Montant invalide (ex. 120 ou 120,50).';
  if (cents > LIMITS.budgetMaxCents) return 'Budget trop élevé (10\u00a0000\u00a0€ maximum).';
  return null;
}
