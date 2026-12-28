import type { IsoDate } from '@shared/api-types';
import { addDays, daysBetween, isIsoDate, isoWeekday } from '../../lib/dates';

/**
 * Résolution des dates dites ou écrites en français pour les DLC/DDM — fonctions PURES
 * (testées dans dates.test.ts). « Aujourd'hui » est toujours passé en paramètre.
 *
 *   resolveFrenchDate('le 5', '2026-12-28')          -> '2027-01-05'
 *   resolveFrenchDate('à consommer avant mardi', …)  -> mardi qui vient (jamais aujourd'hui)
 *   findDateInText('les yaourts périment le 5', …)   -> { date, start, end } (position dans le texte)
 *
 * Règles :
 *   - « le 5 » : prochain 5 du mois, aujourd'hui compris ;
 *   - jour de la semaine (« mardi », « mardi prochain ») : le prochain à venir, jamais aujourd'hui
 *     (« ce mardi » un mardi = aujourd'hui ; « mardi en huit » = une semaine plus tard) ;
 *   - « demain », « après-demain », « hier », « dans 3 jours », « d'ici une semaine », « J+2 » ;
 *   - « fin de semaine » = dimanche qui vient (aujourd'hui si dimanche) ; « ce week-end » = samedi
 *     qui vient (aujourd'hui le week-end) ; « semaine prochaine » = lundi prochain ;
 *   - « fin du mois », « début du mois prochain », « fin janvier », « mi-janvier », « début janvier » ;
 *   - jour + mois sans année (« 5 janvier », « 05/01 ») : année en cours, sauf si la date est passée
 *     depuis plus de 60 jours (année suivante) ou à plus de 305 jours (année précédente) ;
 *   - formats numériques jour/mois(/année) : « 05/01 », « 5.1 », « 05-01-27 », « 2027-01-05 ».
 */

// =============================================================================
// Normalisation alignée (même longueur que le texte d'origine)
// =============================================================================

/**
 * Minuscules sans accents, caractère par caractère : la chaîne obtenue a exactement la même
 * longueur que l'entrée (les positions trouvées s'appliquent au texte d'origine).
 */
export function foldAligned(text: string): string {
  let out = '';
  for (const ch of text) {
    let f = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (ch === '’' || ch === '‘' || ch === 'ʼ') f = "'";
    else if (ch === '\u00a0' || ch === '\u202f' || ch === '\t') f = ' ';
    // Un caractère qui ne se replie pas en un seul code (ligature, astral…) est conservé tel quel.
    out += f.length === ch.length ? f : ch.length === 1 ? ch.toLowerCase().slice(0, 1) || ch : ch;
  }
  return out;
}

// =============================================================================
// Nombres en lettres (1–31)
// =============================================================================

const UNITS_WORDS: Record<string, number> = {
  un: 1,
  une: 1,
  premier: 1,
  deux: 2,
  trois: 3,
  quatre: 4,
  cinq: 5,
  six: 6,
  sept: 7,
  huit: 8,
  neuf: 9,
  dix: 10,
  onze: 11,
  douze: 12,
  treize: 13,
  quatorze: 14,
  quinze: 15,
  seize: 16,
};

/** Expression régulière des nombres 1–31 en lettres (« cinq », « vingt-deux », « trente et un »). */
const NUMBER_WORD_SRC =
  "(?:(?:vingt|trente)(?:[- ]et[- ]un|[- ](?:deux|trois|quatre|cinq|six|sept|huit|neuf))?|dix[- ](?:sept|huit|neuf)|premier|une?|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze|treize|quatorze|quinze|seize)";

/** « vingt-deux » -> 22, « 1er » -> 1, « 05 » -> 5 ; null si non reconnu. */
export function parseSmallNumberFr(raw: string): number | null {
  const s = foldAligned(raw.trim()).replace(/\s+/g, ' ');
  if (/^\d{1,3}$/.test(s)) return Number(s);
  if (/^1(er|re|ere)$/.test(s)) return 1;
  if (s in UNITS_WORDS) return UNITS_WORDS[s];
  const m = /^(dix|vingt|trente)(?:[- ]et[- ](un|une)|[- ](\w+))?$/.exec(s);
  if (!m) return null;
  const tens = m[1] === 'dix' ? 10 : m[1] === 'vingt' ? 20 : 30;
  if (m[2]) return tens + 1;
  if (!m[3]) return tens;
  const unit = UNITS_WORDS[m[3]];
  if (!unit || unit > 9 || unit === 1) return null;
  if (tens === 10 && unit < 7) return null; // « dix-deux » n'existe pas
  return tens + unit;
}

// =============================================================================
// Calendrier
// =============================================================================

export const WEEKDAYS_FR = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'] as const;
export const MONTHS_FR = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'] as const;

const MONTH_PATTERNS: [RegExp, number][] = [
  [/^janv?(ier)?\.?$/, 1],
  [/^f[eé]v(r(ier)?)?\.?$/, 2],
  [/^mars$/, 3],
  [/^avr(il)?\.?$/, 4],
  [/^mai$/, 5],
  [/^juin$/, 6],
  [/^juil(let)?\.?$/, 7],
  [/^ao[uû]t$/, 8],
  [/^sept?(embre)?\.?$/, 9],
  [/^oct(obre)?\.?$/, 10],
  [/^nov(embre)?\.?$/, 11],
  [/^d[eé]c(embre)?\.?$/, 12],
];

const MONTH_SRC = '(?:janvier|janv\\.?|jan\\.?|fevrier|fevr\\.?|fev\\.?|mars|avril|avr\\.?|mai|juin|juillet|juil\\.?|aout|septembre|sept\\.?|sep\\.?|octobre|oct\\.?|novembre|nov\\.?|decembre|dec\\.?)';
const WEEKDAY_SRC = '(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)';
/** Article ou préposition qui précède un jour (« le 5 », « jusqu'au 5 »). */
const PREFIX_SRC = "(?:le|au|du|jusqu'au|jusqu'a)";
const DAY_NUM_SRC = `(?:\\d{1,2}(?:er|re|ere)?|${NUMBER_WORD_SRC})`;

function monthOf(word: string): number | null {
  const w = foldAligned(word.trim());
  for (const [re, n] of MONTH_PATTERNS) if (re.test(w)) return n;
  return null;
}

function weekdayOf(word: string): number | null {
  const i = (WEEKDAYS_FR as readonly string[]).indexOf(foldAligned(word.trim()));
  return i < 0 ? null : i + 1;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Date valide ou null (31/02 -> null). */
export function makeDate(y: number, m: number, d: number): IsoDate | null {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null;
  const iso = `${String(y).padStart(4, '0')}-${pad(m)}-${pad(d)}`;
  return isIsoDate(iso) ? iso : null;
}

function ymd(iso: IsoDate): { y: number; m: number; d: number } {
  return { y: Number(iso.slice(0, 4)), m: Number(iso.slice(5, 7)), d: Number(iso.slice(8, 10)) };
}

/** Ajoute des mois en bornant au dernier jour du mois (31 janvier + 1 mois = 28/29 février). */
export function addMonths(iso: IsoDate, n: number): IsoDate {
  const { y, m, d } = ymd(iso);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return makeDate(ny, nm, Math.min(d, daysInMonth(ny, nm)))!;
}

/** Prochain jour de la semaine `wd` (1 = lundi), strictement après aujourd'hui. */
export function nextWeekday(today: IsoDate, wd: number): IsoDate {
  const diff = (wd - isoWeekday(today) + 7) % 7;
  return addDays(today, diff === 0 ? 7 : diff);
}

/** Prochain jour de la semaine `wd`, aujourd'hui compris. */
function upcomingWeekday(today: IsoDate, wd: number): IsoDate {
  return addDays(today, (wd - isoWeekday(today) + 7) % 7);
}

/** Prochain « N du mois » à partir d'aujourd'hui (inclus) ; saute les mois trop courts. */
export function nextDayOfMonth(today: IsoDate, day: number): IsoDate | null {
  if (!Number.isInteger(day) || day < 1 || day > 31) return null;
  const { y, m, d } = ymd(today);
  for (let i = 0; i < 13; i++) {
    const total = y * 12 + (m - 1) + i;
    const cy = Math.floor(total / 12);
    const cm = (total % 12) + 1;
    if (i === 0 && day < d) continue;
    const date = makeDate(cy, cm, day);
    if (date) return date;
  }
  return null;
}

/**
 * Jour + mois sans année : année en cours, sauf date passée depuis plus de 60 jours (année
 * suivante) ou située à plus de 305 jours (année précédente : produit déjà périmé).
 */
export function inferYear(today: IsoDate, month: number, day: number): IsoDate | null {
  const { y } = ymd(today);
  // 29 février : première année bissextile plausible.
  const candidates = [y - 1, y, y + 1]
    .map((yy) => makeDate(yy, month, day))
    .filter((x): x is IsoDate => x !== null);
  if (!candidates.length) {
    for (let yy = y + 1; yy <= y + 4; yy++) {
      const leap = makeDate(yy, month, day);
      if (leap) return leap;
    }
    return null;
  }
  const current = makeDate(y, month, day);
  if (current) {
    const diff = daysBetween(today, current);
    if (diff < -60) return makeDate(y + 1, month, day) ?? current;
    if (diff > 305) return makeDate(y - 1, month, day) ?? current;
    return current;
  }
  // Pas de 29 février cette année : la plus proche à venir.
  return candidates.find((c) => daysBetween(today, c) >= -60) ?? candidates[candidates.length - 1];
}

function withYear(today: IsoDate, month: number, day: number, yearRaw?: string): IsoDate | null {
  if (!yearRaw) return inferYear(today, month, day);
  let year = Number(yearRaw);
  if (yearRaw.length === 2) year += 2000;
  if (year < 2000 || year > 2100) return null;
  return makeDate(year, month, day);
}

// =============================================================================
// Motifs reconnus
// =============================================================================

interface DatePattern {
  re: RegExp;
  resolve: (m: RegExpExecArray, today: IsoDate) => IsoDate | null;
  /** Contrôle supplémentaire sur le contexte (texte avant la correspondance). */
  accept?: (m: RegExpExecArray, before: string, after: string) => boolean;
}

/** Bornes de mot (le texte est replié en minuscules sans accents). */
const B = "(?<![a-z0-9'])";
const E = '(?![a-z0-9])';

/** Unités qui suivent une quantité (« 1/2 litre », « le 2 kg ») : pas une date. */
const UNIT_AFTER = /^\s*(?:kg|g|gr|grammes?|kilos?|l|litres?|cl|ml|dl|x|jours?|j|semaines?|mois|ans?|personnes?|min|minutes?|heures?|h|pieces?|paquets?|pots?|boites?|sachets?|tranches?|barquettes?|bouteilles?|briques?|portions?|parts?|tablettes?|plaquettes?|yaourts?|oeufs?|œufs?)(?![a-z])/;
const COMMON_FRACTIONS = new Set(['1/2', '1/3', '2/3', '1/4', '3/4', '1/8']);
const DATE_CONTEXT_BEFORE = /(?:dlc|ddm|le|au|du|avant|jusqu'au|jusqu'a|jusque|pour|d'ici|perime|periment|perimes?|perimees?|expire|expirent|limite|consommer|:)\s*$/;

const RELATIVE_WORDS: [string, number][] = [
  ["aujourd'hui", 0],
  ['ce soir', 0],
  ['ce midi', 0],
  ['ce matin', 0],
  ['apres-demain', 2],
  ['apres demain', 2],
  ['avant-hier', -2],
  ['avant hier', -2],
  ['demain', 1],
  ['hier', -1],
];

function quantityWord(raw: string): number | null {
  const s = foldAligned(raw.trim());
  if (s === 'quelques') return 3;
  if (s === 'huit') return 7; // « dans huit jours » = dans une semaine
  if (s === 'quinze') return 14; // « dans quinze jours » = dans deux semaines
  return parseSmallNumberFr(s);
}

const PATTERNS: DatePattern[] = [
  // 2027-01-05
  {
    re: new RegExp(`${B}(\\d{4})-(\\d{2})-(\\d{2})${E}`, 'g'),
    resolve: (m) => makeDate(Number(m[1]), Number(m[2]), Number(m[3])),
  },
  // 05/01, 5.1, 05-01-2027, le 05/01/27
  {
    re: new RegExp(`${B}(?:${PREFIX_SRC}\\s+)?(\\d{1,2})\\s*([/.-])\\s*(\\d{1,2})(?:\\s*\\2\\s*(\\d{4}|\\d{2}))?${E}(?![.,]\\d)`, 'g'),
    resolve: (m, today) => withYear(today, Number(m[3]), Number(m[1]), m[4]),
    accept: (m, before, after) => {
      if (UNIT_AFTER.test(after)) return false;
      const core = `${Number(m[1])}/${Number(m[3])}`;
      const prefixed = /^(le|au|du|jusqu'au|jusqu'a)\s/.test(m[0]);
      if (COMMON_FRACTIONS.has(core) && !prefixed && !DATE_CONTEXT_BEFORE.test(before)) return false;
      return true;
    },
  },
  // (le) (mardi) 5 janvier (2027), 1er février, cinq mars
  {
    re: new RegExp(`${B}(?:${PREFIX_SRC}\\s+)?(?:${WEEKDAY_SRC}\\s+)?(${DAY_NUM_SRC})\\s+(${MONTH_SRC})(?:\\s+(\\d{4}))?(?![a-z0-9])`, 'g'),
    resolve: (m, today) => {
      const day = parseSmallNumberFr(m[1]);
      const month = monthOf(m[2]);
      if (!day || !month) return null;
      return withYear(today, month, day, m[3]);
    },
  },
  // DDM au mois : 12/2027, fin 12/2027, décembre 2027, fin décembre 2027 (dernier jour du mois)
  {
    re: new RegExp(`${B}(?:(?:fin|a\\s+fin)\\s+)?(\\d{1,2})\\s*[/.-]\\s*(\\d{4})${E}`, 'g'),
    resolve: (m) => {
      const month = Number(m[1]);
      const year = Number(m[2]);
      if (month < 1 || month > 12 || year < 2000 || year > 2100) return null;
      return makeDate(year, month, daysInMonth(year, month));
    },
  },
  {
    re: new RegExp(`${B}(?:(?:fin|a\\s+fin)\\s+)?(?:(?:du\\s+)?mois\\s+(?:de\\s+|d'))?(${MONTH_SRC})\\s+(\\d{4})${E}`, 'g'),
    resolve: (m) => {
      const month = monthOf(m[1]);
      const year = Number(m[2]);
      if (!month || year < 2000 || year > 2100) return null;
      return makeDate(year, month, daysInMonth(year, month));
    },
  },
  // fin janvier, fin du mois de janvier, mi-janvier, début février
  {
    re: new RegExp(`${B}(fin|debut|mi)(?:\\s*-\\s*|\\s+)(?:(?:du\\s+)?mois\\s+(?:de\\s+|d')?|de\\s+|d')?(${MONTH_SRC})(?:\\s+(\\d{4}))?(?![a-z0-9])`, 'g'),
    resolve: (m, today) => {
      const month = monthOf(m[2]);
      if (!month) return null;
      // L'année est celle du 15 du mois (même règle que « 15 janvier »).
      const probe = withYear(today, month, 15, m[3]);
      if (!probe) return null;
      const { y } = ymd(probe);
      const day = m[1] === 'fin' ? daysInMonth(y, month) : m[1] === 'mi' ? 15 : 1;
      return makeDate(y, month, day);
    },
  },
  // le 5, le 1er, le cinq (du mois (prochain)), le mardi 5
  {
    re: new RegExp(`${B}${PREFIX_SRC}\\s+(?:${WEEKDAY_SRC}\\s+)?(${DAY_NUM_SRC})(?:\\s+(du\\s+mois(?:\\s+prochain)?|de\\s+ce\\s+mois))?${E}`, 'g'),
    resolve: (m, today) => {
      const day = parseSmallNumberFr(m[1]);
      if (!day || day > 31) return null;
      if (m[2] && /prochain/.test(m[2])) {
        const first = addMonths(`${today.slice(0, 7)}-01`, 1);
        return nextDayOfMonth(first, day);
      }
      return nextDayOfMonth(today, day);
    },
    accept: (_m, _before, after) => !UNIT_AFTER.test(after) && !/^\s*(?:de|d'|des)\s/.test(after),
  },
  // mardi 5 (sans « le »)
  {
    re: new RegExp(`${B}${WEEKDAY_SRC}\\s+(\\d{1,2}(?:er)?)${E}`, 'g'),
    resolve: (m, today) => nextDayOfMonth(today, parseSmallNumberFr(m[1]) ?? 0),
    accept: (_m, _before, after) => !UNIT_AFTER.test(after),
  },
  // dans 3 jours, d'ici une semaine, sous huit jours, dans 2 mois
  {
    re: new RegExp(`${B}(?:dans|d'ici|sous|encore)\\s+(\\d{1,3}|quelques|${NUMBER_WORD_SRC})\\s+(jours?|j|semaines?|mois)${E}`, 'g'),
    resolve: (m, today) => {
      const unit = m[2];
      const raw = m[1];
      if (unit.startsWith('j')) {
        const n = /^\d/.test(raw) ? Number(raw) : quantityWord(raw);
        return n == null || n > 3650 ? null : addDays(today, n);
      }
      const n = /^\d/.test(raw) ? Number(raw) : parseSmallNumberFr(raw) ?? (raw === 'quelques' ? 3 : null);
      if (n == null || n > 120) return null;
      return unit.startsWith('s') ? addDays(today, 7 * n) : addMonths(today, n);
    },
  },
  // J+3
  {
    re: new RegExp(`${B}j\\s*\\+\\s*(\\d{1,3})${E}`, 'g'),
    resolve: (m, today) => addDays(today, Number(m[1])),
  },
  // fin de semaine (prochaine)
  {
    re: new RegExp(`${B}(?:(?:la|en|d'ici\\s+la|d'ici|avant\\s+la|pour\\s+la)\\s+)?fin\\s+(?:de\\s+(?:la\\s+)?|d')semaine(?:\\s+(prochaine))?${E}`, 'g'),
    resolve: (m, today) => {
      const sunday = upcomingWeekday(today, 7);
      return m[1] ? addDays(sunday, 7) : sunday;
    },
  },
  // ce week-end, le week-end prochain
  {
    re: new RegExp(`${B}(?:(?:ce|le|du|d'ici\\s+le|avant\\s+le|pour\\s+le)\\s+)?week[- ]?end(?:\\s+(prochain))?${E}`, 'g'),
    resolve: (m, today) => {
      const wd = isoWeekday(today);
      const saturday = wd >= 6 ? today : upcomingWeekday(today, 6);
      return m[1] ? (wd >= 6 ? nextWeekday(today, 6) : addDays(saturday, 7)) : saturday;
    },
  },
  // (début de) la semaine prochaine
  {
    re: new RegExp(`${B}(?:(?:debut\\s+de\\s+(?:la\\s+)?|la\\s+|en\\s+)?)semaine\\s+prochaine${E}`, 'g'),
    resolve: (_m, today) => nextWeekday(today, 1),
  },
  // fin du mois (prochain)
  {
    re: new RegExp(`${B}(?:(?:la|en|d'ici\\s+la|d'ici|avant\\s+la|pour\\s+la)\\s+)?fin\\s+(?:du|de|de\\s+ce)\\s+mois(?:\\s+(prochain))?${E}`, 'g'),
    resolve: (m, today) => {
      const base = m[1] ? addMonths(`${today.slice(0, 7)}-01`, 1) : `${today.slice(0, 7)}-01`;
      const { y, m: mm } = ymd(base);
      return makeDate(y, mm, daysInMonth(y, mm));
    },
  },
  // début du mois prochain, le mois prochain
  {
    re: new RegExp(`${B}(?:(?:au\\s+|le\\s+)?debut\\s+(?:du\\s+)?|le\\s+)?mois\\s+prochain${E}`, 'g'),
    resolve: (_m, today) => addMonths(`${today.slice(0, 7)}-01`, 1),
  },
  // aujourd'hui, demain, après-demain, hier…
  {
    re: new RegExp(`${B}(${RELATIVE_WORDS.map(([w]) => w).join('|')})${E}`, 'g'),
    resolve: (m, today) => {
      const hit = RELATIVE_WORDS.find(([w]) => w === m[1]);
      return hit ? addDays(today, hit[1]) : null;
    },
  },
  // (ce) mardi (prochain) (en huit)
  {
    re: new RegExp(`${B}(ce\\s+|cette\\s+semaine\\s+)?(${WEEKDAY_SRC})(?:\\s+(prochain))?(?:\\s+(en\\s+huit|en\\s+quinze))?(?:\\s+(soir|midi|matin))?${E}`, 'g'),
    resolve: (m, today) => {
      const wd = weekdayOf(m[2]);
      if (!wd) return null;
      let date = m[1] && isoWeekday(today) === wd ? today : nextWeekday(today, wd);
      if (m[4]) date = addDays(date, m[4].includes('quinze') ? 14 : 7);
      return date;
    },
  },
];

export interface DateMatch {
  date: IsoDate;
  /** Position dans le texte d'origine (début inclus, fin exclue). */
  start: number;
  end: number;
  /** Expression reconnue, telle qu'écrite. */
  text: string;
}

/** Toutes les expressions de date reconnues dans un texte, sans chevauchement, dans l'ordre. */
export function findDatesInText(text: string, today: IsoDate): DateMatch[] {
  const folded = foldAligned(text);
  const found: DateMatch[] = [];
  for (const p of PATTERNS) {
    p.re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = p.re.exec(folded))) {
      const start = m.index;
      const end = start + m[0].length;
      if (m[0].length === 0) {
        p.re.lastIndex++;
        continue;
      }
      if (p.accept && !p.accept(m, folded.slice(0, start), folded.slice(end))) continue;
      const date = p.resolve(m, today);
      if (!date) continue;
      found.push({ date, start, end, text: text.slice(start, end) });
    }
  }
  // Plus long d'abord à position égale, puis on retire les chevauchements.
  found.sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start));
  const kept: DateMatch[] = [];
  for (const f of found) {
    const overlapping = kept.findIndex((k) => f.start < k.end && k.start < f.end);
    if (overlapping < 0) {
      kept.push(f);
      continue;
    }
    // Garder la plus longue des deux.
    const k = kept[overlapping];
    if (f.end - f.start > k.end - k.start) kept[overlapping] = f;
  }
  return kept.sort((a, b) => a.start - b.start);
}

/** Première expression de date d'un texte (ou null). */
export function findDateInText(text: string, today: IsoDate): DateMatch | null {
  return findDatesInText(text, today)[0] ?? null;
}

/** Formules qui entourent une date de péremption (« à consommer avant », « périme le », « DLC : »…). */
const DATE_FILLERS =
  /^(?:(?:dlc|ddm|date\s+limite(?:\s+de\s+consommation)?|a\s+consommer(?:\s+de\s+preference)?|de\s+preference|a\s+manger|a\s+finir|bon|bons|bonne|bonnes|perime|periment|perimes?|perimees?|expire|expirent|expiration|avant|jusqu'au|jusqu'a|jusque|pour|d'ici|vers|environ|le|au|du|:|-)(?:\s+|$))+/;

/**
 * Résout une expression de date isolée (« le 5 », « mardi », « DLC 05/01 », « dans 3 jours ») ;
 * null si l'expression n'est pas entièrement comprise (rien n'est deviné).
 */
export function resolveFrenchDate(expr: string | null | undefined, today: IsoDate): IsoDate | null {
  if (!expr || !isIsoDate(today)) return null;
  const trimmed = expr.trim().replace(/[.!?;,]+$/, '').trim();
  if (!trimmed || trimmed.length > 80) return null;
  if (isIsoDate(trimmed)) return trimmed;
  const matches = findDatesInText(trimmed, today);
  if (matches.length !== 1) return null;
  const m = matches[0];
  const folded = foldAligned(trimmed);
  if (folded.slice(m.end).trim()) return null;
  // Avant la date : uniquement des formules de péremption (« à consommer avant », « DLC »…).
  const head = folded.slice(0, m.start).replace(/[:\-–]/g, ' ').trim();
  if (head && head.replace(DATE_FILLERS, '').trim()) return null;
  return m.date;
}

// =============================================================================
// Calendrier pour le prompt Gemini
// =============================================================================

/** « lundi 28 décembre 2026 ». */
export function longDateFr(iso: IsoDate): string {
  const { y, m, d } = ymd(iso);
  return `${WEEKDAYS_FR[isoWeekday(iso) - 1]} ${d === 1 ? '1er' : d} ${MONTHS_FR[m - 1]} ${y}`;
}

/** Aujourd'hui + les `days` jours suivants, datés (« mardi 29 décembre 2026 = 2026-12-29 »). */
export function upcomingCalendar(today: IsoDate, days = 14): { date: IsoDate; label: string }[] {
  return Array.from({ length: days + 1 }, (_, i) => {
    const date = addDays(today, i);
    return { date, label: longDateFr(date) };
  });
}
