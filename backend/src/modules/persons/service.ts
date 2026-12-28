import { z } from 'zod';
import type { ActivityLevel, AllergenCode, DietCode, Goal, IsoDate, PersonDto, PersonInput, Sex, Uuid } from '@shared/api-types';
import type { Queryable } from '../../db/pool';
import { ALLERGEN_CODES, DIET_CODES } from '../../domain/reference';
import { computePersonNeeds } from '../../domain/needs';
import { todayParis } from '../../lib/dates';
import { notFound } from '../../lib/errors';

/**
 * Personnes du foyer (profils) : lecture, création, mise à jour, suppression.
 * Le nombre de personnes est libre ; désactiver une personne (isActive = false) la
 * retire du planning et du budget tout en gardant son historique (avis, absences, mémoire).
 *
 * Réutilisable par les autres modules :
 *   listPersons(db, householdId, { activeOnly: true })  -> PersonDto[] (besoins calculés)
 *   getPerson(db, householdId, id)                      -> PersonDto (404 si autre foyer)
 */

// -----------------------------------------------------------------------------
// Validation
// -----------------------------------------------------------------------------

export const MAX_NAME_LENGTH = 60;
export const MAX_PREFERENCES = 30;
export const MAX_PREFERENCE_LENGTH = 60;
export const MIN_WEIGHT_KG = 2;
export const MAX_WEIGHT_KG = 300;
export const MIN_HEIGHT_CM = 40;
export const MAX_HEIGHT_CM = 250;
export const MAX_AGE_YEARS = 120;

const numberMsg = { invalid_type_error: 'nombre attendu', required_error: 'obligatoire' };

/** Texte libre facultatif : espaces retirés, chaîne vide => null. */
const optionalText = (max: number) =>
  z
    .string({ invalid_type_error: 'texte attendu' })
    .trim()
    .max(max, `${max} caractères maximum`)
    .nullable()
    .transform((v) => (v ? v : null));

/** Liste de goûts : entrées nettoyées, vides retirées, doublons (sans tenir compte de la casse) supprimés. */
const preferenceList = z
  .array(z.string({ invalid_type_error: 'texte attendu' }), { invalid_type_error: 'liste attendue' })
  .transform((items) => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of items) {
      const v = raw.trim().replace(/\s+/g, ' ');
      const key = v.toLocaleLowerCase('fr');
      if (v && !seen.has(key)) {
        seen.add(key);
        out.push(v);
      }
    }
    return out;
  })
  .pipe(
    z
      .array(z.string().max(MAX_PREFERENCE_LENGTH, `${MAX_PREFERENCE_LENGTH} caractères maximum par entrée`))
      .max(MAX_PREFERENCES, `${MAX_PREFERENCES} entrées maximum`),
  );

const uniqueList = <T extends string>(values: [T, ...T[]], label: string) =>
  z
    .array(z.enum(values, { errorMap: () => ({ message: `${label} inconnu` }) }), { invalid_type_error: 'liste attendue' })
    .transform((arr) => [...new Set(arr)]);

const birthYearSchema = z
  .number(numberMsg)
  .int('année entière attendue')
  .superRefine((year, ctx) => {
    const current = Number(todayParis().slice(0, 4));
    if (year > current || year < current - MAX_AGE_YEARS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `année de naissance entre ${current - MAX_AGE_YEARS} et ${current} attendue`,
      });
    }
  });

/** Messages français des erreurs portées par l'objet lui-même (clé inconnue, corps non JSON). */
const objectErrorMap: z.ZodErrorMap = (issue, ctx) => {
  if (issue.code === z.ZodIssueCode.unrecognized_keys) {
    return { message: `champ${issue.keys.length > 1 ? 's' : ''} inconnu${issue.keys.length > 1 ? 's' : ''} (${issue.keys.join(', ')})` };
  }
  if (issue.code === z.ZodIssueCode.invalid_type) return { message: 'objet JSON attendu' };
  return { message: ctx.defaultError };
};

const personShape = {
  name: z
    .string({ required_error: 'le prénom est obligatoire', invalid_type_error: 'texte attendu' })
    .trim()
    .min(1, 'le prénom est obligatoire')
    .max(MAX_NAME_LENGTH, `${MAX_NAME_LENGTH} caractères maximum`),
  avatar: optionalText(32),
  color: z
    .string({ invalid_type_error: 'texte attendu' })
    .trim()
    .regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, 'couleur au format #RRGGBB attendue')
    .transform((v) => v.toLowerCase())
    .nullable(),
  birthYear: birthYearSchema.nullable(),
  sex: z.enum(['f', 'm', 'x'], { errorMap: () => ({ message: 'f, m ou x attendu' }) }).nullable(),
  weightKg: z
    .number(numberMsg)
    .min(MIN_WEIGHT_KG, `poids entre ${MIN_WEIGHT_KG} et ${MAX_WEIGHT_KG} kg attendu`)
    .max(MAX_WEIGHT_KG, `poids entre ${MIN_WEIGHT_KG} et ${MAX_WEIGHT_KG} kg attendu`)
    .transform((v) => Math.round(v * 10) / 10)
    .nullable(),
  heightCm: z
    .number(numberMsg)
    .min(MIN_HEIGHT_CM, `taille entre ${MIN_HEIGHT_CM} et ${MAX_HEIGHT_CM} cm attendue`)
    .max(MAX_HEIGHT_CM, `taille entre ${MIN_HEIGHT_CM} et ${MAX_HEIGHT_CM} cm attendue`)
    .transform((v) => Math.round(v))
    .nullable(),
  activityLevel: z.enum(['sedentary', 'light', 'moderate', 'active', 'very_active'], {
    errorMap: () => ({ message: "niveau d'activité inconnu" }),
  }),
  sportNotes: optionalText(500),
  goal: z.enum(['maintain', 'lose', 'gain'], { errorMap: () => ({ message: 'objectif inconnu' }) }),
  allergens: uniqueList<AllergenCode>(ALLERGEN_CODES, 'allergène'),
  diets: uniqueList<DietCode>(DIET_CODES, 'régime'),
  dislikes: preferenceList,
  likes: preferenceList,
  notes: optionalText(1000),
  isActive: z.boolean({ invalid_type_error: 'vrai ou faux attendu' }),
  sortOrder: z.number(numberMsg).int('nombre entier attendu').min(0, 'minimum 0').max(10_000, 'maximum 10000'),
};

/** Schéma complet d'une personne (création). Pour une mise à jour : PersonPatchSchema. */
export const PersonInputSchema = z.object(personShape, { errorMap: objectErrorMap }).partial().required({ name: true }).strict();

export const PersonPatchSchema = PersonInputSchema.partial().strict();

export type ValidPersonInput = z.infer<typeof PersonInputSchema>;
export type ValidPersonPatch = z.infer<typeof PersonPatchSchema>;

// -----------------------------------------------------------------------------
// Lignes SQL et mapping
// -----------------------------------------------------------------------------

export interface PersonRow {
  id: Uuid;
  household_id: Uuid;
  name: string;
  avatar: string | null;
  color: string | null;
  birth_year: number | null;
  sex: Sex | null;
  weight_kg: number | null;
  height_cm: number | null;
  activity_level: ActivityLevel;
  sport_notes: string | null;
  goal: Goal;
  allergens: AllergenCode[];
  diets: DietCode[];
  dislikes: string[];
  likes: string[];
  notes: string | null;
  is_active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

/** Colonnes modifiables : clé du DTO -> colonne SQL. */
const COLUMNS: Record<keyof PersonInput, string> = {
  name: 'name',
  avatar: 'avatar',
  color: 'color',
  birthYear: 'birth_year',
  sex: 'sex',
  weightKg: 'weight_kg',
  heightCm: 'height_cm',
  activityLevel: 'activity_level',
  sportNotes: 'sport_notes',
  goal: 'goal',
  allergens: 'allergens',
  diets: 'diets',
  dislikes: 'dislikes',
  likes: 'likes',
  notes: 'notes',
  isActive: 'is_active',
  sortOrder: 'sort_order',
};

export function mapPerson(r: PersonRow, today: IsoDate = todayParis()): PersonDto {
  const needs = computePersonNeeds(
    {
      birthYear: r.birth_year,
      sex: r.sex,
      weightKg: r.weight_kg,
      heightCm: r.height_cm,
      activityLevel: r.activity_level,
      goal: r.goal,
    },
    today,
  );
  return {
    id: r.id,
    name: r.name,
    avatar: r.avatar,
    color: r.color,
    birthYear: r.birth_year,
    sex: r.sex,
    weightKg: r.weight_kg,
    heightCm: r.height_cm,
    activityLevel: r.activity_level,
    sportNotes: r.sport_notes,
    goal: r.goal,
    allergens: r.allergens ?? [],
    diets: r.diets ?? [],
    dislikes: r.dislikes ?? [],
    likes: r.likes ?? [],
    notes: r.notes,
    isActive: r.is_active,
    sortOrder: r.sort_order,
    age: needs.age,
    kcalPerDay: needs.kcalPerDay,
    portionFactor: needs.portionFactor,
    bmi: needs.bmi,
  };
}

// -----------------------------------------------------------------------------
// Accès aux données
// -----------------------------------------------------------------------------

const NOT_FOUND = 'Personne introuvable.';

/** Personnes du foyer, triées par ordre d'affichage puis date de création. */
export async function listPersons(db: Queryable, householdId: Uuid, opts: { activeOnly?: boolean } = {}): Promise<PersonDto[]> {
  const rows = await db.many<PersonRow>(
    `SELECT * FROM persons
      WHERE household_id = $1 ${opts.activeOnly ? 'AND is_active' : ''}
      ORDER BY sort_order, created_at, id`,
    [householdId],
  );
  const today = todayParis();
  return rows.map((r) => mapPerson(r, today));
}

export async function getPerson(db: Queryable, householdId: Uuid, id: Uuid): Promise<PersonDto> {
  const row = await db.one<PersonRow>('SELECT * FROM persons WHERE id = $1 AND household_id = $2', [id, householdId], NOT_FOUND);
  return mapPerson(row);
}

export async function createPerson(db: Queryable, householdId: Uuid, input: ValidPersonInput): Promise<PersonDto> {
  const row = await db.one<PersonRow>(
    `INSERT INTO persons (household_id, name, avatar, color, birth_year, sex, weight_kg, height_cm, activity_level,
                          sport_notes, goal, allergens, diets, dislikes, likes, notes, is_active, sort_order)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17,
             COALESCE($18, (SELECT COALESCE(max(sort_order) + 1, 0) FROM persons WHERE household_id = $1)))
     RETURNING *`,
    [
      householdId,
      input.name,
      input.avatar ?? null,
      input.color ?? null,
      input.birthYear ?? null,
      input.sex ?? null,
      input.weightKg ?? null,
      input.heightCm ?? null,
      input.activityLevel ?? 'moderate',
      input.sportNotes ?? null,
      input.goal ?? 'maintain',
      input.allergens ?? [],
      input.diets ?? [],
      input.dislikes ?? [],
      input.likes ?? [],
      input.notes ?? null,
      input.isActive ?? true,
      input.sortOrder ?? null,
    ],
  );
  return mapPerson(row);
}

export async function updatePerson(db: Queryable, householdId: Uuid, id: Uuid, patch: ValidPersonPatch): Promise<PersonDto> {
  const sets: string[] = [];
  const params: unknown[] = [id, householdId];
  for (const [key, column] of Object.entries(COLUMNS) as [keyof PersonInput, string][]) {
    const value = patch[key];
    if (value === undefined) continue;
    params.push(value);
    sets.push(`${column} = $${params.length}`);
  }
  if (sets.length === 0) return getPerson(db, householdId, id);
  const row = await db.one<PersonRow>(
    `UPDATE persons SET ${sets.join(', ')}, updated_at = now()
      WHERE id = $1 AND household_id = $2
      RETURNING *`,
    params,
    NOT_FOUND,
  );
  return mapPerson(row);
}

/** Suppression définitive (absences et faits de mémoire liés supprimés, avis conservés sans personne). */
export async function deletePerson(db: Queryable, householdId: Uuid, id: Uuid): Promise<void> {
  const n = await db.exec('DELETE FROM persons WHERE id = $1 AND household_id = $2', [id, householdId]);
  if (n === 0) throw notFound(NOT_FOUND);
}

/** Facteurs de portion des personnes actives (pour le budget et le planning). */
export async function activePortionFactors(
  db: Queryable,
  householdId: Uuid,
): Promise<{ id: Uuid; name: string; portionFactor: number }[]> {
  const persons = await listPersons(db, householdId, { activeOnly: true });
  return persons.map((p) => ({ id: p.id, name: p.name, portionFactor: p.portionFactor }));
}
