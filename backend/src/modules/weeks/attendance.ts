import type { AllergenCode, DietCode, DietFlag, HouseholdSettings, IsoDate, MealSlot, Uuid } from '@shared/api-types';
import type { Queryable } from '../../db/pool';
import { DIETS } from '../../domain/reference';
import { isoWeekday } from '../../lib/dates';
import { listPersons } from '../persons/service';
import { keyOf, normName } from '../recipes/ingredients';

/**
 * Présence aux repas — EXPORTÉ (planning, courses, assistant vocal).
 *
 *   presentPersons(persons, absences, date, slot)   personnes actives non absentes
 *   computeServings(present, guests)                Σ facteurs de portion + invités, arrondi au 0,25
 *   resolveServings({ computed, override, ... })    portions retenues (override prioritaire)
 *   mealWarnings({ recipe, present, ... })          avertissements en français
 *   loadAttendance(db, householdId, from, to)       personnes actives + absences de la période
 *
 * Tout est calculé à la lecture : un changement de profil ou d'absence est pris en
 * compte immédiatement, sans recalcul stocké.
 */

export interface AttendancePerson {
  id: Uuid;
  name: string;
  portionFactor: number;
  /** Besoins estimés (kcal/jour) : apports du jour comparés aux besoins (module nutrition). */
  kcalPerDay?: number;
  allergens: AllergenCode[];
  diets: DietCode[];
  dislikes: string[];
  likes?: string[];
}

export interface AbsenceSpan {
  personId: Uuid;
  startDate: IsoDate;
  endDate: IsoDate;
  slots: MealSlot[];
}

/**
 * Valeurs par défaut du planificateur quand le foyer n'a pas fixé de limite (minutes) : celles
 * qu'affichent les Réglages et que propose l'accueil (SETTINGS_DEFAULTS du front).
 */
export const DEFAULT_WEEKDAY_MAX_MINUTES = 30;
export const DEFAULT_WEEKEND_MAX_MINUTES = 60;

/** Une absence couvre ce repas : date ∈ [début, fin] et créneau ∈ créneaux de l'absence. */
export function absenceCovers(a: AbsenceSpan, date: IsoDate, slot: MealSlot): boolean {
  return a.startDate <= date && date <= a.endDate && a.slots.includes(slot);
}

export function isAbsent(personId: Uuid, absences: readonly AbsenceSpan[], date: IsoDate, slot: MealSlot): boolean {
  return absences.some((a) => a.personId === personId && absenceCovers(a, date, slot));
}

/** Personnes (actives) présentes à un repas, dans l'ordre d'affichage du foyer. */
export function presentPersons<P extends { id: Uuid }>(persons: readonly P[], absences: readonly AbsenceSpan[], date: IsoDate, slot: MealSlot): P[] {
  return persons.filter((p) => !isAbsent(p.id, absences, date, slot));
}

/** Arrondi au quart de portion le plus proche. */
export function roundToQuarter(n: number): number {
  return Math.round(n * 4) / 4;
}

/**
 * Portions calculées : Σ facteurs de portion des présents + 1 par invité, arrondi au
 * 0,25 ; au moins 1 dès qu'il y a quelqu'un, 0 si personne.
 */
export function computeServings(present: readonly { portionFactor: number }[], guests: number): number {
  const g = Math.max(0, Math.floor(guests || 0));
  if (!present.length && g === 0) return 0;
  const total = present.reduce((s, p) => s + (Number.isFinite(p.portionFactor) ? p.portionFactor : 1), 0) + g;
  return Math.max(1, roundToQuarter(total));
}

/** Portions retenues : forçage manuel sinon calcul, plus les portions cuisinées pour des restes. */
export function resolveServings(o: { computed: number; override: number | null; leftoverServings?: number }): number {
  const own = o.override != null && o.override > 0 ? o.override : o.computed;
  return roundToQuarter(own + (o.leftoverServings ?? 0));
}

/** Limite de temps (minutes) du jour : réglage du foyer, sinon valeur par défaut. */
export function maxMinutesFor(date: IsoDate, settings: HouseholdSettings, useDefaults = true): number | null {
  const weekend = isoWeekday(date) >= 6;
  const v = weekend ? settings.weekendMaxMinutes : settings.weekdayMaxMinutes;
  if (v != null && v > 0) return v;
  if (!useDefaults) return null;
  return weekend ? DEFAULT_WEEKEND_MAX_MINUTES : DEFAULT_WEEKDAY_MAX_MINUTES;
}

// =============================================================================
// Avertissements
// =============================================================================

const NBSP = '\u00a0';

const ALLERGEN_PHRASE: Record<AllergenCode, string> = {
  gluten: 'au gluten',
  crustaces: 'aux crustacés',
  oeufs: 'aux œufs',
  poissons: 'au poisson',
  arachides: 'aux arachides',
  soja: 'au soja',
  lait: 'au lait',
  fruits_a_coque: 'aux fruits à coque',
  celeri: 'au céleri',
  moutarde: 'à la moutarde',
  sesame: 'au sésame',
  sulfites: 'aux sulfites',
  lupin: 'au lupin',
  mollusques: 'aux mollusques',
};

const FLAG_PHRASE: Record<DietFlag, string> = {
  porc: 'du porc',
  boeuf: 'du bœuf',
  volaille: 'de la volaille',
  agneau: "de l'agneau",
  viande: 'de la viande',
  poisson: 'du poisson',
  fruits_de_mer: 'des fruits de mer',
  oeuf: 'des œufs',
  laitier: 'des produits laitiers',
  gluten: 'du gluten',
  alcool: "de l'alcool",
  miel: 'du miel',
};

/** Marqueur de régime équivalent à un allergène (une recette marquée « laitier » contient du lait). */
const ALLERGEN_FLAG: Partial<Record<AllergenCode, DietFlag>> = {
  gluten: 'gluten',
  oeufs: 'oeuf',
  lait: 'laitier',
  poissons: 'poisson',
  crustaces: 'fruits_de_mer',
  mollusques: 'fruits_de_mer',
};

const SPECIFIC_MEATS: DietFlag[] = ['porc', 'boeuf', 'volaille', 'agneau'];
const DIET_BY_CODE = new Map(DIETS.map((d) => [d.code, d]));

/** « a », « a et b », « a, b et c ». */
export function joinFr(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} et ${items[items.length - 1]}`;
}

/** « 55 min », « 1 h », « 1 h 15 ». */
export function formatMinutesFr(min: number): string {
  const m = Math.round(min);
  if (m < 60) return `${m}${NBSP}min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h}${NBSP}h${NBSP}${String(r).padStart(2, '0')}` : `${h}${NBSP}h`;
}

/** Allergènes d'une personne présents dans une recette (déclarés ou via le marqueur équivalent). */
export function allergenHits(person: { allergens: readonly AllergenCode[] }, recipe: { allergens: readonly string[]; dietFlags: readonly string[] }): AllergenCode[] {
  return person.allergens.filter((a) => recipe.allergens.includes(a) || (ALLERGEN_FLAG[a] != null && recipe.dietFlags.includes(ALLERGEN_FLAG[a] as string)));
}

/** Marqueurs d'une recette exclus par les régimes d'une personne (hors ceux déjà couverts par une allergie). */
export function dietHits(
  person: { allergens: readonly AllergenCode[]; diets: readonly DietCode[] },
  recipe: { allergens: readonly string[]; dietFlags: readonly string[] },
): { diet: DietCode; flags: DietFlag[] }[] {
  const coveredByAllergy = new Set(allergenHits(person, recipe).map((a) => ALLERGEN_FLAG[a]).filter(Boolean));
  const out: { diet: DietCode; flags: DietFlag[] }[] = [];
  for (const code of person.diets) {
    const diet = DIET_BY_CODE.get(code);
    if (!diet) continue;
    let flags = diet.excludes.filter((f) => recipe.dietFlags.includes(f) && !coveredByAllergy.has(f));
    // « sans gluten » : un allergène gluten déclaré sans marqueur compte aussi.
    if (diet.excludes.includes('gluten') && recipe.allergens.includes('gluten') && !flags.includes('gluten') && !coveredByAllergy.has('gluten')) flags.push('gluten');
    // « de la viande » est redondant quand une viande précise est citée.
    if (flags.includes('viande') && flags.some((f) => SPECIFIC_MEATS.includes(f))) flags = flags.filter((f) => f !== 'viande');
    if (flags.length) out.push({ diet: code, flags });
  }
  return out;
}

/** Un ingrédient ou le titre correspond-il à ce que la personne n'aime pas ? */
export function dislikeHits(dislikes: readonly string[], recipe: { title: string; ingredientKeys?: readonly string[] }): string[] {
  if (!dislikes.length) return [];
  const title = ` ${normName(recipe.title).replace(/[^a-z0-9]+/g, ' ')} `;
  const keys = (recipe.ingredientKeys ?? []).map((k) => ` ${k} `);
  const hits: string[] = [];
  for (const d of dislikes) {
    const k = keyOf(d);
    if (k.length < 3) continue;
    const needle = ` ${k} `;
    const raw = ` ${normName(d).replace(/[^a-z0-9]+/g, ' ').trim()} `;
    if (keys.some((x) => x.includes(needle)) || title.includes(needle) || (raw.trim().length >= 3 && title.includes(raw))) hits.push(d);
  }
  return hits;
}

export interface WarningInput {
  recipe: {
    title: string;
    allergens: readonly string[];
    dietFlags: readonly string[];
    totalMinutes: number | null;
    archived?: boolean;
    ingredientKeys?: readonly string[];
  } | null;
  present: readonly AttendancePerson[];
  guests: number;
  date: IsoDate;
  slot: MealSlot;
  settings: HouseholdSettings;
}

/**
 * Avertissements d'un repas planifié : allergie ou régime d'un présent, ce que
 * quelqu'un n'aime pas, temps au-delà de la limite du foyer, personne présente.
 */
export function mealWarnings(w: WarningInput): string[] {
  const out: string[] = [];
  const r = w.recipe;
  if (!r) return out;
  if (!w.present.length && w.guests <= 0) out.push('Personne n’est présent à ce repas.');
  for (const p of w.present) {
    const first = firstName(p.name);
    const a = allergenHits(p, r);
    if (a.length) out.push(`${first} est allergique ${joinFr(a.map((x) => ALLERGEN_PHRASE[x]))}.`);
    for (const d of dietHits(p, r)) {
      const label = (DIET_BY_CODE.get(d.diet)?.label ?? d.diet).toLocaleLowerCase('fr-FR');
      out.push(`Ne convient pas au régime de ${first} (${label})${NBSP}: contient ${joinFr(d.flags.map((f) => FLAG_PHRASE[f]))}.`);
    }
    const dis = dislikeHits(p.dislikes, r);
    if (dis.length) out.push(`${first} n’aime pas${NBSP}: ${joinFr(dis)}.`);
  }
  const limit = maxMinutesFor(w.date, w.settings, false);
  if (limit != null && r.totalMinutes != null && r.totalMinutes > limit) {
    const weekend = isoWeekday(w.date) >= 6;
    const where = weekend ? 'du week-end' : w.slot === 'dinner' ? 'du soir en semaine' : 'en semaine';
    out.push(`${formatMinutesFr(r.totalMinutes)}${NBSP}: au-delà de votre limite ${where} (${formatMinutesFr(limit)}).`);
  }
  if (r.archived) out.push('Cette recette a été retirée de vos recettes.');
  return out;
}

export function firstName(name: string): string {
  return String(name).trim().split(/\s+/)[0] || name;
}

// =============================================================================
// Chargement
// =============================================================================

export interface AttendanceData {
  persons: AttendancePerson[];
  /** Absences (toutes personnes du foyer, actives ou non) qui chevauchent la période. */
  absences: (AbsenceSpan & { id: Uuid; note: string | null; personName: string })[];
}

/** Personnes actives du foyer et absences qui chevauchent [from, to]. */
export async function loadAttendance(db: Queryable, householdId: Uuid, from: IsoDate, to: IsoDate): Promise<AttendanceData> {
  const [persons, absences] = await Promise.all([
    listPersons(db, householdId, { activeOnly: true }),
    db.many<{ id: Uuid; person_id: Uuid; start_date: IsoDate; end_date: IsoDate; slots: MealSlot[]; note: string | null; person_name: string }>(
      `SELECT a.id, a.person_id, a.start_date, a.end_date, a.slots, a.note, p.name AS person_name
         FROM absences a JOIN persons p ON p.id = a.person_id AND p.household_id = a.household_id
        WHERE a.household_id = $1 AND a.start_date <= $3 AND a.end_date >= $2
        ORDER BY a.start_date, p.sort_order, a.created_at`,
      [householdId, from, to],
    ),
  ]);
  return {
    persons: persons.map((p) => ({
      id: p.id,
      name: p.name,
      portionFactor: p.portionFactor,
      kcalPerDay: p.kcalPerDay,
      allergens: p.allergens,
      diets: p.diets,
      dislikes: p.dislikes,
      likes: p.likes,
    })),
    absences: absences.map((a) => ({
      id: a.id,
      personId: a.person_id,
      personName: a.person_name,
      startDate: a.start_date,
      endDate: a.end_date,
      slots: a.slots,
      note: a.note,
    })),
  };
}
