/**
 * Formatage FR (montants, durées, dates, quantités) — Kourses.
 *
 * Règles typographiques : espace insécable (U+00A0) entre un nombre et son unité
 * (« 12,50 € », « 25 min », « 1 h 15 »), virgule décimale, séparateur de milliers fin.
 * Les dates « jour » (IsoDate « AAAA-MM-JJ ») sont traitées sans fuseau ; « aujourd'hui »
 * est évalué dans le fuseau Europe/Paris (comme le backend).
 */
import type { IsoDate, MealSlot, UnitCode } from '@shared/api-types';

/** Espace insécable. */
export const NBSP = '\u00A0';

// ---------------------------------------------------------------------------
// Nombres et montants
// ---------------------------------------------------------------------------

const eur2 = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const eur0 = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: 0, maximumFractionDigits: 0 });

export interface FormatEurosOptions {
  /** Arrondi à l'euro, sans décimales : « 12 € ». */
  compact?: boolean;
  /** Décimales seulement si nécessaires : 1200 -> « 12 € », 1250 -> « 12,50 € ». */
  auto?: boolean;
  /** Préfixe « + » pour les montants positifs (écarts, tendances). */
  signed?: boolean;
  /** Texte affiché si le montant est nul/indéfini (défaut « — »). */
  empty?: string;
}

/** Remplace l'espace fine insécable (absente des sous-ensembles de polices latin) par une insécable. */
function nbsp(text: string): string {
  return text.replace(/\u202F/g, NBSP);
}

/** Centimes -> « 12,50 € ». formatEuros(1250, { compact: true }) -> « 13 € ». */
export function formatEuros(cents: number | null | undefined, opts: FormatEurosOptions = {}): string {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return opts.empty ?? '—';
  const euros = cents / 100;
  const whole = Math.round(cents) % 100 === 0;
  const fmt = opts.compact || (opts.auto && whole) ? eur0 : eur2;
  const text = nbsp(fmt.format(opts.compact ? Math.round(euros) : euros));
  if (opts.signed && cents > 0) return '+' + text;
  return text;
}

/** Nombre avec virgule décimale : formatNumber(1.5) -> « 1,5 ». */
export function formatNumber(n: number, maxDecimals = 2): string {
  return nbsp(new Intl.NumberFormat('fr-FR', { maximumFractionDigits: maxDecimals }).format(n));
}

/** Pourcentage : formatPercent(0.84) -> « 84 % ». */
export function formatPercent(ratio: number, decimals = 0): string {
  return `${formatNumber(ratio * 100, decimals)}${NBSP}%`;
}

/** Calories : formatKcal(1850) -> « 1 850 kcal ». */
export function formatKcal(kcal: number | null | undefined): string {
  if (kcal === null || kcal === undefined || !Number.isFinite(kcal)) return '—';
  return `${formatNumber(Math.round(kcal), 0)}${NBSP}kcal`;
}

/** Grammes de macronutriment : formatGrams(12.34) -> « 12,3 g ». */
export function formatGrams(g: number | null | undefined): string {
  if (g === null || g === undefined || !Number.isFinite(g)) return '—';
  return `${formatNumber(g, g < 10 ? 1 : 0)}${NBSP}g`;
}

// ---------------------------------------------------------------------------
// Pluriels
// ---------------------------------------------------------------------------

/** Forme du mot selon n (règle française : 0 et 1 au singulier). plural(3, 'repas') -> « repas ». */
export function plural(n: number, singular: string, pluralForm?: string): string {
  return Math.abs(n) < 2 ? singular : (pluralForm ?? singular + 's');
}

/** Nombre + mot accordé : pluralize(3, 'personne') -> « 3 personnes », pluralize(0, 'article') -> « 0 article ». */
export function pluralize(n: number, singular: string, pluralForm?: string): string {
  return `${formatNumber(n, 2)}${NBSP}${plural(n, singular, pluralForm)}`;
}

// ---------------------------------------------------------------------------
// Durées
// ---------------------------------------------------------------------------

/** Minutes -> « 25 min », « 1 h », « 1 h 15 », « 2 h 05 ». */
export function formatMinutes(min: number | null | undefined): string {
  if (min === null || min === undefined || !Number.isFinite(min) || min < 0) return '—';
  const total = Math.round(min);
  if (total < 60) return `${total}${NBSP}min`;
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (m === 0) return `${h}${NBSP}h`;
  return `${h}${NBSP}h${NBSP}${String(m).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// Dates (IsoDate « AAAA-MM-JJ »)
// ---------------------------------------------------------------------------

const MONTHS_LONG = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const MONTHS_SHORT = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const WEEKDAYS_LONG = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const WEEKDAYS_SHORT = ['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.'];

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})/;

interface DayParts {
  y: number;
  m: number; // 1-12
  d: number;
  /** 1 = lundi … 7 = dimanche */
  wd: number;
}

function partsOf(iso: string): DayParts {
  const m = ISO_RE.exec(iso);
  if (!m) throw new Error(`Date invalide : ${iso}`);
  // Horodatage complet : on prend le jour à Paris.
  if (iso.length > 10 && iso.includes('T')) return partsOf(parisDate(new Date(iso)));
  const date = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  const wd = date.getUTCDay();
  return { y: date.getUTCFullYear(), m: date.getUTCMonth() + 1, d: date.getUTCDate(), wd: wd === 0 ? 7 : wd };
}

function toIso(y: number, m: number, d: number): IsoDate {
  return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
}

function parisDate(now: Date): IsoDate {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** Date du jour à Paris (« 2026-12-28 »). */
export function todayIso(now: Date = new Date()): IsoDate {
  return parisDate(now);
}

/** true si la chaîne est une date AAAA-MM-JJ valide. */
export function isIsoDate(s: unknown): s is IsoDate {
  if (typeof s !== 'string' || s.length !== 10) return false;
  const m = ISO_RE.exec(s);
  if (!m) return false;
  return toIso(+m[1], +m[2], +m[3]) === s;
}

/** addDays('2026-12-28', 7) -> '2027-01-04'. */
export function addDays(iso: IsoDate, n: number): IsoDate {
  const p = partsOf(iso);
  return toIso(p.y, p.m, p.d + n);
}

/** 1 = lundi … 7 = dimanche. */
export function isoWeekday(iso: IsoDate): number {
  return partsOf(iso).wd;
}

/** Lundi de la semaine contenant la date. */
export function mondayOf(iso: IsoDate): IsoDate {
  return addDays(iso.slice(0, 10), 1 - partsOf(iso).wd);
}

/** Nombre de jours de a vers b (b − a). */
export function daysBetween(a: IsoDate, b: IsoDate): number {
  const pa = partsOf(a);
  const pb = partsOf(b);
  return Math.round((Date.UTC(pb.y, pb.m - 1, pb.d) - Date.UTC(pa.y, pa.m - 1, pa.d)) / 86_400_000);
}

/** Les 7 jours (lundi → dimanche) de la semaine commençant à `monday`. */
export function weekDays(monday: IsoDate): IsoDate[] {
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

function dayNumber(d: number): string {
  return d === 1 ? '1er' : String(d);
}

export type DateFormat =
  /** « jeudi 1er janvier 2027 » */
  | 'long'
  /** « 1er janv. » (+ année si la date est à plus de six mois) */
  | 'short'
  /** « jeudi 1er » */
  | 'day'
  /** « jeu. 1er » */
  | 'dayShort'
  /** « jeudi » */
  | 'weekday'
  /** « jeu. » */
  | 'weekdayShort'
  /** « 1er janvier » */
  | 'dayMonth'
  /** « janvier 2027 » */
  | 'monthYear'
  /** « 01/01/2027 » */
  | 'numeric';

/** Formate une IsoDate (ou un horodatage ISO, ramené au jour de Paris). */
export function formatDateFr(iso: string | null | undefined, format: DateFormat = 'long'): string {
  if (!iso) return '—';
  let p: DayParts;
  try {
    p = partsOf(iso);
  } catch {
    return '—';
  }
  const wdLong = WEEKDAYS_LONG[p.wd - 1];
  const wdShort = WEEKDAYS_SHORT[p.wd - 1];
  switch (format) {
    case 'long':
      return `${wdLong} ${dayNumber(p.d)} ${MONTHS_LONG[p.m - 1]} ${p.y}`;
    case 'short': {
      const far = Math.abs(daysBetween(todayIso(), toIso(p.y, p.m, p.d))) > 180;
      return `${dayNumber(p.d)}${NBSP}${MONTHS_SHORT[p.m - 1]}${far ? ' ' + p.y : ''}`;
    }
    case 'day':
      return `${wdLong} ${dayNumber(p.d)}`;
    case 'dayShort':
      return `${wdShort} ${dayNumber(p.d)}`;
    case 'weekday':
      return wdLong;
    case 'weekdayShort':
      return wdShort;
    case 'dayMonth':
      return `${dayNumber(p.d)} ${MONTHS_LONG[p.m - 1]}`;
    case 'monthYear':
      return `${MONTHS_LONG[p.m - 1]} ${p.y}`;
    case 'numeric':
      return `${String(p.d).padStart(2, '0')}/${String(p.m).padStart(2, '0')}/${p.y}`;
  }
}

/** Heure d'un horodatage ISO à Paris : « 18 h 30 ». */
export function formatTimeFr(isoDateTime: string | null | undefined): string {
  if (!isoDateTime) return '—';
  const d = new Date(isoDateTime);
  if (Number.isNaN(d.getTime())) return '—';
  const parts = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const h = parts.find((x) => x.type === 'hour')?.value ?? '00';
  const m = parts.find((x) => x.type === 'minute')?.value ?? '00';
  return `${Number(h)}${NBSP}h${NBSP}${m}`;
}

/**
 * Jour relatif : « aujourd’hui », « demain », « hier », sinon « jeudi 2 janv. »
 * (année ajoutée si la date est à plus de six mois).
 */
export function relativeDayFr(iso: string | null | undefined, today: IsoDate = todayIso()): string {
  if (!iso) return '—';
  let diff: number;
  try {
    diff = daysBetween(today, iso.length > 10 ? formatIsoDay(iso) : iso);
  } catch {
    return '—';
  }
  if (diff === 0) return 'aujourd’hui';
  if (diff === 1) return 'demain';
  if (diff === -1) return 'hier';
  const p = partsOf(iso);
  const far = Math.abs(diff) > 180;
  return `${WEEKDAYS_LONG[p.wd - 1]} ${dayNumber(p.d)}${NBSP}${MONTHS_SHORT[p.m - 1]}${far ? ' ' + p.y : ''}`;
}

/** Échéance d'une DLC : « périmé depuis 2 jours », « aujourd’hui », « demain », « dans 3 jours », « dans 2 semaines ». */
export function relativeDeadlineFr(iso: IsoDate, today: IsoDate = todayIso()): string {
  const diff = daysBetween(today, iso);
  if (diff < -1) return `périmé depuis ${pluralize(-diff, 'jour')}`;
  if (diff === -1) return 'périmé depuis hier';
  if (diff === 0) return 'aujourd’hui';
  if (diff === 1) return 'demain';
  if (diff < 14) return `dans ${pluralize(diff, 'jour')}`;
  if (diff < 60) return `dans ${pluralize(Math.round(diff / 7), 'semaine')}`;
  return `le ${formatDateFr(iso, 'short')}`;
}

/** Jour (IsoDate) d'un horodatage ISO, à Paris. */
export function formatIsoDay(isoDateTime: string): IsoDate {
  if (isoDateTime.length === 10) return isoDateTime;
  return parisDate(new Date(isoDateTime));
}

/** Plage d'une semaine : « 29 déc. – 4 janv. », « 5 – 11 janv. ». */
export function formatWeekRange(monday: IsoDate, days = 7): string {
  const a = partsOf(monday);
  const b = partsOf(addDays(monday, days - 1));
  const yearSuffix = Math.abs(daysBetween(todayIso(), monday)) > 180 ? ' ' + b.y : '';
  if (a.m === b.m && a.y === b.y) return `${dayNumber(a.d)} – ${dayNumber(b.d)}${NBSP}${MONTHS_SHORT[b.m - 1]}${yearSuffix}`;
  return `${dayNumber(a.d)}${NBSP}${MONTHS_SHORT[a.m - 1]} – ${dayNumber(b.d)}${NBSP}${MONTHS_SHORT[b.m - 1]}${yearSuffix}`;
}

// ---------------------------------------------------------------------------
// Repas
// ---------------------------------------------------------------------------

const SLOT_LABELS: Record<MealSlot, string> = { breakfast: 'Petit-déj', lunch: 'Midi', dinner: 'Soir' };
const SLOT_LABELS_LONG: Record<MealSlot, string> = { breakfast: 'Petit-déjeuner', lunch: 'Déjeuner', dinner: 'Dîner' };

/** « Petit-déj », « Midi », « Soir ». */
export function slotLabel(slot: MealSlot): string {
  return SLOT_LABELS[slot] ?? slot;
}

/** « Petit-déjeuner », « Déjeuner », « Dîner ». */
export function slotLabelLong(slot: MealSlot): string {
  return SLOT_LABELS_LONG[slot] ?? slot;
}

/** Ordre d'affichage des créneaux. */
export const SLOT_ORDER: MealSlot[] = ['breakfast', 'lunch', 'dinner'];

// ---------------------------------------------------------------------------
// Quantités
// ---------------------------------------------------------------------------

const UNIT_LABELS: Record<string, [string, string]> = {
  g: ['g', 'g'],
  kg: ['kg', 'kg'],
  mg: ['mg', 'mg'],
  ml: ['ml', 'ml'],
  cl: ['cl', 'cl'],
  dl: ['dl', 'dl'],
  l: ['l', 'l'],
  piece: ['', ''],
  cas: ['c. à soupe', 'c. à soupe'],
  cac: ['c. à café', 'c. à café'],
  pincee: ['pincée', 'pincées'],
  gousse: ['gousse', 'gousses'],
  tranche: ['tranche', 'tranches'],
  botte: ['botte', 'bottes'],
  sachet: ['sachet', 'sachets'],
  boite: ['boîte', 'boîtes'],
  pot: ['pot', 'pots'],
  verre: ['verre', 'verres'],
  bol: ['bol', 'bols'],
  brin: ['brin', 'brins'],
  feuille: ['feuille', 'feuilles'],
  filet: ['filet', 'filets'],
  noix: ['noix', 'noix'],
  poignee: ['poignée', 'poignées'],
};

const METRIC = new Set(['g', 'kg', 'mg', 'ml', 'cl', 'dl', 'l']);

const FRACTIONS: [number, string][] = [
  [0.25, '¼'],
  [1 / 3, '⅓'],
  [0.5, '½'],
  [2 / 3, '⅔'],
  [0.75, '¾'],
];

function fractionText(q: number): string {
  const whole = Math.floor(q);
  const rest = q - whole;
  if (rest < 0.04) return String(whole);
  for (const [v, glyph] of FRACTIONS) {
    if (Math.abs(rest - v) < 0.04) return whole === 0 ? glyph : `${whole}${NBSP}${glyph}`;
  }
  return formatNumber(q, 1);
}

/** Libellé d'unité accordé : unitLabel('gousse', 2) -> « gousses ». */
export function unitLabel(unit: UnitCode | string | null | undefined, qty = 1): string {
  if (!unit) return '';
  const l = UNIT_LABELS[unit];
  if (!l) return unit;
  return qty >= 2 ? l[1] : l[0];
}

/**
 * Quantité lisible : formatQuantity(200, 'g') -> « 200 g », (1500, 'g') -> « 1,5 kg »,
 * (0.5, 'cas') -> « ½ c. à soupe », (3, 'piece') -> « 3 », (2, 'gousse') -> « 2 gousses ».
 */
export function formatQuantity(qty: number | null | undefined, unit?: UnitCode | string | null): string {
  if (qty === null || qty === undefined || !Number.isFinite(qty)) return unit ? unitLabel(unit) : '';
  let q = qty;
  let u = unit ?? '';
  if (u === 'g' && q >= 1000) {
    q = q / 1000;
    u = 'kg';
  } else if (u === 'ml' && q >= 1000) {
    q = q / 1000;
    u = 'l';
  } else if (u === 'kg' && q < 1) {
    q = q * 1000;
    u = 'g';
  }
  const num = METRIC.has(u) ? formatNumber(q, q >= 100 ? 0 : 2) : fractionText(q);
  const label = unitLabel(u, q);
  if (u === 'l') return `${num}${NBSP}L`;
  return label ? `${num}${NBSP}${label}` : num;
}

/** Prix unitaire : formatUnitPrice(345, 'kg') -> « 3,45 €/kg ». */
export function formatUnitPrice(cents: number | null | undefined, per: 'kg' | 'l' | 'piece' | string): string {
  if (cents === null || cents === undefined) return '—';
  const suffix = per === 'piece' ? 'pièce' : per === 'l' ? 'L' : per;
  return `${formatEuros(cents)}/${suffix}`;
}
