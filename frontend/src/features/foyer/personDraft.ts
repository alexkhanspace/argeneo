import type { ActivityLevel, AllergenCode, DietCode, Goal, PersonDto, PersonInput, Sex } from '@shared/api-types';
import { formatNumber, NBSP, todayIso } from '@/lib/format';
import { defaultLookFor, LIMITS } from './constants';

/** État d'édition d'une personne (champs numériques gardés en texte pour la saisie). */
export interface PersonDraft {
  id?: string;
  name: string;
  avatar: string | null;
  color: string | null;
  birthYear: string;
  sex: Sex | null;
  weightKg: string;
  heightCm: string;
  activityLevel: ActivityLevel;
  sportNotes: string;
  goal: Goal;
  allergens: AllergenCode[];
  diets: DietCode[];
  likes: string[];
  dislikes: string[];
  notes: string;
  isActive: boolean;
}

export type DraftErrors = Partial<Record<'name' | 'birthYear' | 'weightKg' | 'heightCm' | 'sportNotes' | 'notes', string>>;

export function currentYear(): number {
  return Number(todayIso().slice(0, 4));
}

/** Brouillon vide (nouvelle personne n° index du foyer). */
export function emptyDraft(index = 0, name = ''): PersonDraft {
  const look = defaultLookFor(index);
  return {
    name,
    avatar: look.avatar,
    color: look.color,
    birthYear: '',
    sex: null,
    weightKg: '',
    heightCm: '',
    activityLevel: 'moderate',
    sportNotes: '',
    goal: 'maintain',
    allergens: [],
    diets: [],
    likes: [],
    dislikes: [],
    notes: '',
    isActive: true,
  };
}

export function draftFromPerson(p: PersonDto): PersonDraft {
  return {
    id: p.id,
    name: p.name,
    avatar: p.avatar,
    color: p.color,
    birthYear: p.birthYear !== null ? String(p.birthYear) : '',
    sex: p.sex,
    weightKg: p.weightKg !== null ? formatNumber(p.weightKg, 1).replace(/\s/g, '') : '',
    heightCm: p.heightCm !== null ? String(p.heightCm) : '',
    activityLevel: p.activityLevel,
    sportNotes: p.sportNotes ?? '',
    goal: p.goal,
    allergens: [...p.allergens],
    diets: [...p.diets],
    likes: [...p.likes],
    dislikes: [...p.dislikes],
    notes: p.notes ?? '',
    isActive: p.isActive,
  };
}

/** « 72,5 » ou « 72.5 » -> 72.5 ; vide -> null ; illisible -> NaN. */
export function parseDecimal(text: string): number | null {
  const t = text.trim().replace(/\s/g, '').replace(',', '.');
  if (!t) return null;
  if (!/^\d+(\.\d+)?$/.test(t)) return Number.NaN;
  return Number(t);
}

/** Âge déduit d'une année saisie (null si vide ou invalide). */
export function ageFromYearText(text: string): number | null {
  const y = parseDecimal(text);
  if (y === null || !Number.isInteger(y)) return null;
  const age = currentYear() - y;
  return age >= 0 && age <= LIMITS.ageMax ? age : null;
}

export function validateDraft(d: PersonDraft): DraftErrors {
  const errors: DraftErrors = {};
  const name = d.name.trim();
  if (!name) errors.name = 'Indiquez un prénom.';
  else if (name.length > LIMITS.nameMax) errors.name = `${LIMITS.nameMax} caractères maximum.`;

  const year = parseDecimal(d.birthYear);
  const thisYear = currentYear();
  if (year !== null && (!Number.isInteger(year) || year < thisYear - LIMITS.ageMax || year > thisYear)) {
    errors.birthYear = `Année entre ${thisYear - LIMITS.ageMax} et ${thisYear} attendue.`;
  }
  const w = parseDecimal(d.weightKg);
  if (w !== null && (Number.isNaN(w) || w < LIMITS.weightMin || w > LIMITS.weightMax)) {
    errors.weightKg = `Poids entre ${LIMITS.weightMin} et ${LIMITS.weightMax}${NBSP}kg attendu.`;
  }
  const h = parseDecimal(d.heightCm);
  if (h !== null && (Number.isNaN(h) || h < LIMITS.heightMin || h > LIMITS.heightMax)) {
    errors.heightCm = `Taille entre ${LIMITS.heightMin} et ${LIMITS.heightMax}${NBSP}cm attendue.`;
  }
  if (d.sportNotes.length > LIMITS.sportMax) errors.sportNotes = `${LIMITS.sportMax} caractères maximum.`;
  if (d.notes.length > LIMITS.notesMax) errors.notes = `${LIMITS.notesMax} caractères maximum.`;
  return errors;
}

/** Brouillon -> corps d'API complet (à valider au préalable). */
export function draftToInput(d: PersonDraft): PersonInput {
  const year = parseDecimal(d.birthYear);
  const w = parseDecimal(d.weightKg);
  const h = parseDecimal(d.heightCm);
  return {
    name: d.name.trim(),
    avatar: d.avatar || null,
    color: d.color || null,
    birthYear: year === null || Number.isNaN(year) ? null : Math.round(year),
    sex: d.sex,
    weightKg: w === null || Number.isNaN(w) ? null : Math.round(w * 10) / 10,
    heightCm: h === null || Number.isNaN(h) ? null : Math.round(h),
    activityLevel: d.activityLevel,
    sportNotes: d.sportNotes.trim() || null,
    goal: d.goal,
    allergens: d.allergens,
    diets: d.diets,
    likes: d.likes,
    dislikes: d.dislikes,
    notes: d.notes.trim() || null,
    isActive: d.isActive,
  };
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** Champs réellement modifiés par rapport à la personne enregistrée (PATCH minimal). */
export function diffInput(p: PersonDto, input: PersonInput): Partial<PersonInput> {
  const patch: Partial<PersonInput> = {};
  const scalar = ['name', 'avatar', 'color', 'birthYear', 'sex', 'weightKg', 'heightCm', 'activityLevel', 'sportNotes', 'goal', 'notes', 'isActive'] as const;
  for (const k of scalar) {
    const next = input[k];
    if (next !== undefined && next !== p[k]) (patch as Record<string, unknown>)[k] = next;
  }
  const lists = ['allergens', 'diets', 'likes', 'dislikes'] as const;
  for (const k of lists) {
    const next = input[k];
    if (next !== undefined && !sameList(next, p[k])) (patch as Record<string, unknown>)[k] = next;
  }
  return patch;
}

/** « 8 ans », « 1 an », « moins d’un an », null si inconnu. */
export function ageLabel(age: number | null | undefined): string | null {
  if (age === null || age === undefined) return null;
  if (age <= 0) return 'moins d’un an';
  return `${age}${NBSP}${age === 1 ? 'an' : 'ans'}`;
}

/** Facteur de portion lisible : « ×\u00A00,65 ». */
export function portionLabel(factor: number): string {
  return `×${NBSP}${formatNumber(factor, 2)}`;
}

export function isChild(age: number | null | undefined): boolean {
  return age !== null && age !== undefined && age < 18;
}

// ---------------------------------------------------------------------------
// Allergie hors liste UE (texte libre rangé dans les notes, transmises à l'assistant)
// ---------------------------------------------------------------------------

const OTHER_ALLERGY_RE = /^autres? allergies?(?: ou intolérances?)?\s*:\s*/i;
const OTHER_ALLERGY_PREFIX = 'Autre allergie ou intolérance : ';

/** Texte de l'allergie libre contenue dans les notes (« » si aucune). */
export function otherAllergyOf(notes: string): string {
  const line = notes.split('\n').find((l) => OTHER_ALLERGY_RE.test(l.trim()));
  return line ? line.trim().replace(OTHER_ALLERGY_RE, '') : '';
}

/** Notes avec la ligne d'allergie libre remplacée (ou retirée si `text` est vide). */
export function withOtherAllergy(notes: string, text: string): string {
  const others = notes.split('\n').filter((l) => !OTHER_ALLERGY_RE.test(l.trim()));
  const clean = text.replace(/\s+/g, ' ').trim();
  const lines = clean ? [...others.filter((l, i) => l.trim() || i < others.length - 1), OTHER_ALLERGY_PREFIX + clean] : others;
  return lines.join('\n').replace(/^\n+|\n+$/g, '');
}
