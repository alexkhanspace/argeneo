import type { IsoDate, MealSlot } from '@shared/api-types';
import { addDays, daysBetween, isIsoDate, isoWeekday } from '../../lib/dates';
import { formatEurosFr } from '../../domain/budget';

/**
 * Petits outils de rédaction en français pour les phrases de l'historique et les
 * propositions de faits : dates courtes, périodes, listes, accords, typographie
 * (espace insécable avant « : ; ! ? », guillemets « »).
 */

export const NBSP = '\u00a0';
export const NNBSP = '\u202f';
/** « : » précédé d'une espace insécable. */
export const COLON = `${NBSP}:`;

export { formatEurosFr };

/** « Lasagnes » entre guillemets français (espaces insécables) ; guillemets imbriqués -> “ ”. */
export function quoteFr(s: string): string {
  const inner = s.replace(/«[\s\u00a0\u202f]*/g, '“').replace(/[\s\u00a0\u202f]*»/g, '”');
  return `«${NBSP}${inner}${NBSP}»`;
}

/** Entier avec séparateur de milliers fin : 12900 -> « 12 900 ». */
export function formatIntFr(n: number): string {
  const sign = n < 0 ? '−' : '';
  return sign + String(Math.round(Math.abs(n))).replace(/\B(?=(\d{3})+(?!\d))/g, NNBSP);
}

/** 0 et 1 au singulier (règle française). */
export function countFr(n: number, singular: string, plural = singular + 's'): string {
  return `${formatIntFr(n)} ${Math.abs(n) >= 2 ? plural : singular}`;
}

/** « a », « a et b », « a, b et c ». */
export function listFr(items: string[]): string {
  const xs = items.filter((s) => s.length > 0);
  if (xs.length <= 1) return xs[0] ?? '';
  return `${xs.slice(0, -1).join(', ')} et ${xs[xs.length - 1]}`;
}

/** Liste limitée : « a, b, c et 2 autres ». */
export function shortListFr(items: string[], max = 3): string {
  if (items.length <= max) return listFr(items);
  const rest = items.length - max;
  return `${items.slice(0, max).join(', ')} et ${rest} autre${rest > 1 ? 's' : ''}`;
}

/** Coupe un texte trop long sur un mot, avec « … ». */
export function truncateFr(s: string, max: number): string {
  const t = s.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,;:.!?-]+$/, '')}…`;
}

/** Prénom seul (« Léa Martin » -> « Léa ») : jamais de nom de famille dans un prompt. */
export function firstNameOf(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

/** Première lettre en majuscule. */
export function capitalizeFr(s: string): string {
  return s ? s.charAt(0).toLocaleUpperCase('fr') + s.slice(1) : s;
}

/** Première lettre en minuscule, sauf sigle (« Pas eu le temps » -> « pas eu le temps », « BBQ » inchangé). */
export function lowerFirstFr(s: string): string {
  if (s.length < 2) return s.toLocaleLowerCase('fr');
  const second = s.charAt(1);
  if (second !== second.toLocaleLowerCase('fr')) return s;
  return s.charAt(0).toLocaleLowerCase('fr') + s.slice(1);
}

/** Libellé de catalogue tout en majuscules -> minuscules (« BEURRE DOUX 250G » -> « beurre doux 250g »). */
export function tidyLabelFr(label: string): string {
  const t = label.replace(/\s+/g, ' ').trim();
  if (/\p{Ll}/u.test(t)) return lowerFirstFr(t);
  return t.toLocaleLowerCase('fr');
}

/** « de beurre », « d'huile », « d'Antoine » (élision devant voyelle ou h muet usuel). */
export function deFr(word: string): string {
  return /^(?:[aeiouyàâäéèêëîïôöùûüœæ]|h(?:uile|erbe|uître|uitre|ugo|élène|elene|enri|ector|ortense|ippolyte|onorine))/iu.test(word)
    ? `d'${word}`
    : `de ${word}`;
}

/** Normalisation pour comparer deux textes (minuscules, sans accents ni ponctuation). */
export function normalizeTextFr(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .replace(/['’`]/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Texte saisi : espaces normalisés, apostrophe droite, guillemets droits -> « ». */
export function cleanTextFr(s: string): string {
  return s
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/’/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

// -----------------------------------------------------------------------------
// Dates
// -----------------------------------------------------------------------------

export const WEEKDAYS_FR = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'] as const;
const MONTHS_SHORT_FR = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

/** Nom du jour d'une date : « mardi ». */
export function weekdayFr(date: IsoDate): string {
  return WEEKDAYS_FR[isoWeekday(date) - 1];
}

/** Nom du jour ISO (1 = lundi). */
export function weekdayNameFr(isoDay: number): string {
  return WEEKDAYS_FR[Math.min(7, Math.max(1, Math.round(isoDay))) - 1];
}

function parts(date: IsoDate): { y: number; m: number; d: number } {
  return { y: Number(date.slice(0, 4)), m: Number(date.slice(5, 7)), d: Number(date.slice(8, 10)) };
}

function dayNumberFr(d: number): string {
  return d === 1 ? '1er' : String(d);
}

/** « 2 janv. », « 1er janv. 2027 » (année si demandée). */
export function shortDateFr(date: IsoDate, withYear = false): string {
  const p = parts(date);
  return `${dayNumberFr(p.d)} ${MONTHS_SHORT_FR[p.m - 1]}${withYear ? ` ${p.y}` : ''}`;
}

/** L'année est utile si la date est à plus de six mois de la date de référence. */
export function needsYear(date: IsoDate, refDate?: IsoDate | null): boolean {
  return refDate != null && Math.abs(daysBetween(refDate, date)) > 183;
}

/** « 2 janv. » (+ année si la date est à plus de six mois de `refDate`). */
export function dateFr(date: IsoDate, refDate?: IsoDate | null): string {
  return shortDateFr(date, needsYear(date, refDate));
}

/**
 * Période : « le 2 janv. », « du 2 au 5 janv. », « du 30 déc. au 2 janv. », et avec
 * l'année si la période est à plus de six mois de `refDate` : « du 2 au 5 janv. 2025 »,
 * « du 30 déc. 2024 au 2 janv. 2025 ».
 */
export function dateRangeFr(start: IsoDate, end: IsoDate, refDate?: IsoDate | null): string {
  const a = parts(start);
  const b = parts(end);
  const withYear = needsYear(start, refDate) || needsYear(end, refDate);
  if (start === end) return `le ${shortDateFr(start, withYear)}`;
  if (withYear && a.y !== b.y) return `du ${shortDateFr(start, true)} au ${shortDateFr(end, true)}`;
  const yearSuffix = withYear ? ` ${b.y}` : '';
  if (a.m === b.m && a.y === b.y) return `du ${dayNumberFr(a.d)} au ${shortDateFr(end)}${yearSuffix}`;
  return `du ${shortDateFr(start)} au ${shortDateFr(end)}${yearSuffix}`;
}

/** « semaine du 4 au 10 janv. » pour le lundi `monday`. */
export function weekLabelFr(monday: IsoDate, refDate?: IsoDate | null): string {
  return `semaine ${dateRangeFr(monday, addDays(monday, 6), refDate)}`;
}

/**
 * Désignation d'un jour par rapport à la date de l'événement : le nom du jour s'il est
 * proche (« mardi »), sinon le jour et la date (« mardi 5 janv. »).
 */
export function dayRefFr(date: IsoDate, refDate: IsoDate): string {
  const diff = Math.abs(daysBetween(refDate, date));
  if (diff <= 6) return weekdayFr(date);
  return `${weekdayFr(date)} ${dateFr(date, refDate)}`;
}

export const SLOT_WORDS_FR: Record<MealSlot, string> = { breakfast: 'matin', lunch: 'midi', dinner: 'soir' };

export function isMealSlot(v: unknown): v is MealSlot {
  return v === 'breakfast' || v === 'lunch' || v === 'dinner';
}

/** « mardi soir », « jeudi 5 janv. midi », « mardi » (sans créneau). */
export function mealWhenFr(date: IsoDate | null, slot: MealSlot | null, refDate: IsoDate): string | null {
  if (!date || !isIsoDate(date)) return slot ? `au repas du ${SLOT_WORDS_FR[slot]}` : null;
  const day = dayRefFr(date, refDate);
  return slot ? `${day} ${SLOT_WORDS_FR[slot]}` : day;
}

// -----------------------------------------------------------------------------
// Accords (genre et nombre devinés d'après le titre d'un plat)
// -----------------------------------------------------------------------------

/** Mots terminés par s/x/z qui sont au singulier. */
const SINGULAR_S = new Set([
  'hachis', 'couscous', 'houmous', 'hoummous', 'riz', 'ananas', 'anchois', 'cassis', 'maïs', 'mais', 'jus', 'bras',
  'clafoutis', 'croque', 'paris', 'os', 'repas', 'radis', 'panais', 'salsifis',
]);
/** Noms (ou adjectifs de tête) masculins terminés par -e ou -a. */
const MASCULINE_E = new Set([
  'légume', 'legume', 'crumble', 'tajine', 'tartare', 'minestrone', 'cookie', 'brownie', 'smoothie', 'porridge', 'pancake',
  'cake', 'reste', 'croque', 'croque-monsieur', 'croque-madame', 'mille-feuille', 'mille', 'ceviche', 'quinoa', 'gyoza',
  'magnum', 'parfait', 'pique-nique', 'apéritif', 'dîner', 'déjeuner', 'goûter', 'crème-dessert', 'mélange', 'melange',
  'potage', 'fromage', 'pâté', 'chou', 'chou-fleur', 'pot-au-feu', 'wok', 'poke', 'nasi', 'kebab', 'menu', 'plat',
  'repas', 'dessert', 'buffet', 'brunch', 'barbecue', 'petit', 'grand', 'bon', 'vrai', 'faux', 'super', 'mini', 'maxi',
]);
function headWord(title: string): { word: string; article: 'le' | 'la' | 'les' | null } {
  const tokens = title
    .trim()
    .toLocaleLowerCase('fr')
    .split(/\s+/)
    .filter((t) => /\p{L}/u.test(t))
    .map((t) => t.replace(/^[^\p{L}]+/u, ''));
  let article: 'le' | 'la' | 'les' | null = null;
  let i = 0;
  const first = tokens[0] ?? '';
  if (first === 'le' || first === 'la' || first === 'les') {
    article = first;
    i = 1;
  } else if (/^l['’]/.test(first)) {
    tokens[0] = first.replace(/^l['’]/, '');
  }
  const word = (tokens[i] ?? '').replace(/[^\p{L}-]+$/u, '');
  return { word, article };
}

function singularOf(word: string): string {
  if (/eaux$/.test(word)) return word.slice(0, -1);
  if (/[sx]$/.test(word) && word.length > 3) return word.slice(0, -1);
  return word;
}

/** Genre et nombre devinés d'un titre de plat (« Lasagnes » : féminin pluriel). */
export function guessGenderNumberFr(title: string): { feminine: boolean; plural: boolean } {
  const { word, article } = headWord(title);
  if (!word) return { feminine: false, plural: false };
  const plural = article === 'les' || (article == null && /[sx]$/.test(word) && !SINGULAR_S.has(word) && !SINGULAR_S.has(word.split('-')[0]));
  const base = plural ? singularOf(word) : word;
  const first = base.split('-')[0];
  if (article === 'la') return { feminine: true, plural: false };
  if (article === 'le') return { feminine: false, plural: false };
  if (MASCULINE_E.has(base) || MASCULINE_E.has(first)) return { feminine: false, plural };
  const feminine = (/e$/.test(base) && !/(age|isme)$/.test(base)) || (/a$/.test(base) && base.length > 2);
  return { feminine, plural };
}

/**
 * Accorde un participe (« cuisiné », « non cuisiné », « reporté ») avec le titre d'un plat :
 * agreeFr('Lasagnes', 'cuisiné') -> « cuisinées » ; agreeFr('Poulet rôti', 'cuisiné') -> « cuisiné ».
 */
export function agreeFr(subject: string | null, participle: string): string {
  if (!subject) return participle;
  const { feminine, plural } = guessGenderNumberFr(subject);
  const words = participle.split(' ');
  const last = words.pop() ?? '';
  let w = last;
  if (feminine && !/e$/.test(w)) w += 'e';
  if (plural && !/[sx]$/.test(w)) w += 's';
  return [...words, w].join(' ');
}

/** Montant en euros, ou null. */
export function eurosOrNull(cents: number | null | undefined): string | null {
  return typeof cents === 'number' && Number.isFinite(cents) ? formatEurosFr(cents) : null;
}
