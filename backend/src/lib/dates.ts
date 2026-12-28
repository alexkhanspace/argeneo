import type { IsoDate } from '@shared/api-types';

/**
 * Dates « jour » au format AAAA-MM-JJ, calculées sans fuseau (arithmétique UTC).
 * « Aujourd'hui » est évalué dans le fuseau Europe/Paris.
 */

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isIsoDate(s: unknown): s is IsoDate {
  if (typeof s !== 'string') return false;
  const m = ISO_RE.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.toISOString().slice(0, 10) === s;
}

function toUtc(date: IsoDate): Date {
  const m = ISO_RE.exec(date);
  if (!m) throw new Error(`Date invalide : ${date}`);
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
}

function fromUtc(d: Date): IsoDate {
  return d.toISOString().slice(0, 10);
}

/** Date du jour à Paris. */
export function todayParis(now: Date = new Date()): IsoDate {
  // en-CA formate en AAAA-MM-JJ
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function addDays(date: IsoDate, n: number): IsoDate {
  const d = toUtc(date);
  d.setUTCDate(d.getUTCDate() + n);
  return fromUtc(d);
}

/** 1 = lundi … 7 = dimanche. */
export function isoWeekday(date: IsoDate): number {
  const wd = toUtc(date).getUTCDay();
  return wd === 0 ? 7 : wd;
}

/** Lundi de la semaine contenant `date`. */
export function mondayOf(date: IsoDate): IsoDate {
  return addDays(date, 1 - isoWeekday(date));
}

/** Nombre de jours de a vers b (b - a). */
export function daysBetween(a: IsoDate, b: IsoDate): number {
  return Math.round((toUtc(b).getTime() - toUtc(a).getTime()) / 86_400_000);
}

/** Les 7 jours (lundi → dimanche) de la semaine commençant à `monday`. */
export function weekDays(monday: IsoDate): IsoDate[] {
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

const DAY_NAMES = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
export function dayNameFr(date: IsoDate): string {
  return DAY_NAMES[isoWeekday(date) - 1];
}

export const SLOT_LABELS_FR: Record<string, string> = {
  breakfast: 'petit-déjeuner',
  lunch: 'midi',
  dinner: 'soir',
};
