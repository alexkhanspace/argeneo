import type { RecipeSummary } from '@shared/api-types';
import { daysBetween, formatDateFr, formatNumber, NBSP, plural, todayIso } from '@/lib/format';

/** Apparence d'une note moyenne (échelle 1–4 des avis). */
export function ratingLook(avg: number | null | undefined): { emoji: string; label: string } | null {
  if (avg === null || avg === undefined || !Number.isFinite(avg)) return null;
  if (avg >= 3.5) return { emoji: '😍', label: 'Adorée' };
  if (avg >= 2.5) return { emoji: '👍', label: 'Appréciée' };
  if (avg >= 1.5) return { emoji: '😐', label: 'Mitigée' };
  return { emoji: '👎', label: 'Peu appréciée' };
}

/** « 3,5/4 ». */
export function ratingText(avg: number): string {
  return `${formatNumber(avg, 1)}/4`;
}

/** Temps total (préparation + cuisson) ou null. */
export function totalMinutesOf(r: Pick<RecipeSummary, 'totalMinutes' | 'prepMinutes' | 'cookMinutes'>): number | null {
  if (r.totalMinutes !== null && r.totalMinutes !== undefined && r.totalMinutes > 0) return r.totalMinutes;
  const t = (r.prepMinutes ?? 0) + (r.cookMinutes ?? 0);
  return t > 0 ? t : null;
}

/** « il y a 3 jours », « il y a 2 semaines », « en mars 2026 ». */
export function sinceText(iso: string | null | undefined, today = todayIso()): string {
  if (!iso) return '';
  let diff: number;
  try {
    diff = daysBetween(iso.slice(0, 10), today);
  } catch {
    return '';
  }
  if (diff <= 0) return 'aujourd’hui';
  if (diff === 1) return 'hier';
  if (diff < 7) return `il y a ${diff}${NBSP}jours`;
  if (diff < 30) {
    const w = Math.round(diff / 7);
    return `il y a ${w}${NBSP}${plural(w, 'semaine')}`;
  }
  if (diff < 365) {
    const m = Math.round(diff / 30);
    return `il y a ${m}${NBSP}mois`;
  }
  return `en ${formatDateFr(iso, 'monthYear')}`;
}

/** « Jamais cuisinée », « Cuisinée 1 fois », « Cuisinée 12 fois ». */
export function cookedCountText(n: number): string {
  if (!n) return 'Jamais cuisinée';
  return `Cuisinée ${n}${NBSP}fois`;
}

/** La recette n'a jamais été cuisinée : badge « Nouveau ». */
export function isNewRecipe(r: Pick<RecipeSummary, 'timesCooked'>): boolean {
  return !r.timesCooked;
}

/** Part chiffrée → « 85 % des ingrédients chiffrés ». */
export function coverageText(coverage: number | null | undefined): string {
  if (coverage === null || coverage === undefined || !Number.isFinite(coverage)) return '';
  const pct = Math.round(Math.max(0, Math.min(1, coverage)) * 100);
  if (pct >= 100) return 'Tous les ingrédients sont chiffrés';
  if (pct <= 0) return 'Aucun ingrédient chiffré pour l’instant';
  return `${pct}${NBSP}% des ingrédients chiffrés`;
}

/** Texte entre guillemets français avec espaces insécables : « Gratin dauphinois ». */
export function quoted(text: string): string {
  return `«${NBSP}${text}${NBSP}»`;
}
