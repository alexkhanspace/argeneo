import crypto from 'node:crypto';
import { z } from 'zod';
import type {
  BioPreference,
  BudgetAdvice,
  HouseholdDto,
  HouseholdSettings,
  IsoDate,
  MealSlot,
  PriceSource,
  QualityPreferences,
  QualityPriority,
  UserDto,
  Uuid,
} from '@shared/api-types';
import type { Queryable } from '../../db/pool';
import { MEAL_SLOT_ORDER } from '../../domain/reference';
import { BUDGET_LEVELS, computeBudgetAdvice, type BudgetLevel } from '../../domain/budget';
import { addDays, mondayOf, todayParis } from '../../lib/dates';
import { notFound } from '../../lib/errors';
import { BIO_PREFERENCES, QUALITY_PRIORITIES, qualitySignature } from '../catalog/quality';
import { activePortionFactors } from '../persons/service';
import { resetAutomaticLinks } from '../recipes/matching';

/** Code d'invitation lisible (sans 0/O/1/I). */
export function newInviteCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

export interface HouseholdRow {
  id: Uuid;
  name: string;
  invite_code: string;
  weekly_budget_cents: number | null;
  price_source: PriceSource;
  meal_slots: MealSlot[];
  settings: HouseholdSettings;
}

export function mapUser(r: { id: Uuid; email: string; display_name: string; role: 'owner' | 'member' }): UserDto {
  return { id: r.id, email: r.email, displayName: r.display_name, role: r.role };
}

/** HouseholdDto complet (membres inclus). Le code d'invitation n'est visible que du owner. */
export async function getHouseholdDto(db: Queryable, householdId: Uuid, viewerRole: 'owner' | 'member'): Promise<HouseholdDto> {
  const h = await db.one<HouseholdRow>('SELECT * FROM households WHERE id = $1', [householdId], 'Foyer introuvable.');
  const members = await db.many<{ id: Uuid; email: string; display_name: string; role: 'owner' | 'member' }>(
    'SELECT id, email, display_name, role FROM users WHERE household_id = $1 ORDER BY created_at',
    [householdId],
  );
  return {
    id: h.id,
    name: h.name,
    inviteCode: viewerRole === 'owner' ? h.invite_code : null,
    weeklyBudgetCents: h.weekly_budget_cents,
    priceSource: h.price_source,
    mealSlots: sortSlots(h.meal_slots),
    settings: h.settings ?? {},
    members: members.map(mapUser),
  };
}

/** Ligne brute du foyer (réglages pour les services : planificateur, budget…). */
export async function getHouseholdRow(db: Queryable, householdId: Uuid): Promise<HouseholdRow> {
  return db.one<HouseholdRow>('SELECT * FROM households WHERE id = $1', [householdId], 'Foyer introuvable.');
}

// -----------------------------------------------------------------------------
// Mise à jour du foyer et des réglages
// -----------------------------------------------------------------------------

export const MAX_WEEKLY_BUDGET_CENTS = 1_000_000; // 10 000 € par semaine
export const MAX_PLANNER_INSTRUCTIONS = 1000;

function sortSlots(slots: MealSlot[]): MealSlot[] {
  return [...new Set(slots)].sort((a, b) => MEAL_SLOT_ORDER[a] - MEAL_SLOT_ORDER[b]);
}

const intIn = (min: number, max: number, unit = '') =>
  z
    .number({ invalid_type_error: 'nombre attendu' })
    .int('nombre entier attendu')
    .min(min, `valeur entre ${min} et ${max}${unit} attendue`)
    .max(max, `valeur entre ${min} et ${max}${unit} attendue`);

const bool = () => z.boolean({ invalid_type_error: 'vrai ou faux attendu' });

/** Messages français des erreurs portées par l'objet lui-même (clé inconnue, corps non JSON). */
const objectErrorMap =
  (singular: string, plural: string): z.ZodErrorMap =>
  (issue, ctx) => {
    if (issue.code === z.ZodIssueCode.unrecognized_keys) {
      const label = issue.keys.length > 1 ? `${plural} inconnus` : `${singular} inconnu`;
      return { message: `${label} (${issue.keys.join(', ')})` };
    }
    if (issue.code === z.ZodIssueCode.invalid_type) return { message: 'objet JSON attendu' };
    return { message: ctx.defaultError };
  };

/**
 * Préférences de qualité des produits (fusionnées avec les préférences existantes ; null supprime
 * une clé, `quality: null` revient aux valeurs par défaut).
 */
const QualityPatchSchema = z
  .object(
    {
      priority: z.enum(QUALITY_PRIORITIES as [QualityPriority, ...QualityPriority[]], {
        errorMap: () => ({ message: 'prix, equilibre ou qualite attendu' }),
      }),
      bio: z
        .enum(BIO_PREFERENCES as [BioPreference, ...BioPreference[]], {
          errorMap: () => ({ message: 'jamais, fruits_legumes, quand_possible ou toujours attendu' }),
        })
        .nullable(),
      avoidPremierPrix: bool().nullable(),
      preferLabelRouge: bool().nullable(),
      preferMdd: bool().nullable(),
    },
    { errorMap: objectErrorMap('réglage de qualité', 'réglages de qualité') },
  )
  .partial()
  .strict();

const settingsShape = {
  weekdayMaxMinutes: intIn(5, 600, ' min').nullable(),
  weekendMaxMinutes: intIn(5, 600, ' min').nullable(),
  newRecipesPerWeek: intIn(0, 7).nullable(),
  shoppingDay: intIn(1, 7).nullable(),
  plannedLeftovers: bool().nullable(),
  budgetLevel: z
    .enum(BUDGET_LEVELS as [BudgetLevel, ...BudgetLevel[]], {
      errorMap: () => ({ message: 'economique, equilibre ou confort attendu' }),
    })
    .nullable(),
  autoRecipeImages: bool().nullable(),
  economyMode: bool().nullable(),
  plannerInstructions: z
    .string({ invalid_type_error: 'texte attendu' })
    .trim()
    .max(MAX_PLANNER_INSTRUCTIONS, `${MAX_PLANNER_INSTRUCTIONS} caractères maximum`)
    .nullable()
    .transform((v) => (v ? v : null)),
  quality: QualityPatchSchema.nullable(),
};

/**
 * Réglages partiels, fusionnés avec les réglages existants.
 * Une valeur `null` (ou des consignes vides) supprime le réglage (retour à la valeur par défaut).
 */
export const HouseholdSettingsPatchSchema = z.object(settingsShape, { errorMap: objectErrorMap('réglage', 'réglages') }).partial().strict();

const householdShape = {
  name: z
    .string({ invalid_type_error: 'texte attendu' })
    .trim()
    .min(1, 'le nom du foyer est obligatoire')
    .max(80, '80 caractères maximum'),
  weeklyBudgetCents: z
    .number({ invalid_type_error: 'montant en centimes attendu' })
    .int('montant en centimes attendu')
    .min(0, 'le budget ne peut pas être négatif')
    .max(MAX_WEEKLY_BUDGET_CENTS, 'budget trop élevé (10\u202f000\u00a0€ maximum)')
    .nullable(),
  priceSource: z.enum(['drive', 'magasin'], { errorMap: () => ({ message: 'drive ou magasin attendu' }) }),
  mealSlots: z
    .array(z.enum(['breakfast', 'lunch', 'dinner'], { errorMap: () => ({ message: 'breakfast, lunch ou dinner attendu' }) }), {
      invalid_type_error: 'liste attendue',
    })
    .min(1, 'choisissez au moins un repas à planifier')
    .transform(sortSlots),
  settings: HouseholdSettingsPatchSchema,
};

/** Mise à jour partielle du foyer : les clés inconnues sont ignorées, les réglages sont stricts. */
export const UpdateHouseholdSchema = z.object(householdShape, { errorMap: objectErrorMap('champ', 'champs') }).partial();

export type ValidHouseholdUpdate = z.infer<typeof UpdateHouseholdSchema>;

/** Applique une mise à jour partielle ; les réglages sont fusionnés (null = suppression). */
export async function updateHousehold(db: Queryable, householdId: Uuid, patch: ValidHouseholdUpdate): Promise<void> {
  const sets: string[] = [];
  const params: unknown[] = [householdId];
  const set = (column: string, value: unknown, cast = '') => {
    params.push(value);
    sets.push(`${column} = ${cast ? `$${params.length}::${cast}` : `$${params.length}`}`);
  };
  if (patch.name !== undefined) set('name', patch.name);
  if (patch.weeklyBudgetCents !== undefined) set('weekly_budget_cents', patch.weeklyBudgetCents);
  if (patch.priceSource !== undefined) set('price_source', patch.priceSource);
  if (patch.mealSlots !== undefined) set('meal_slots', patch.mealSlots, 'text[]');
  let qualityBefore: string | null = null;
  let settingsPatch = patch.settings;
  if (settingsPatch?.quality !== undefined) {
    const row = await db.maybeOne<{ quality: Partial<QualityPreferences> | null }>(`SELECT settings->'quality' AS quality FROM households WHERE id = $1`, [householdId]);
    if (!row) throw notFound('Foyer introuvable.');
    qualityBefore = qualitySignature(row.quality);
    settingsPatch = { ...settingsPatch, quality: mergeQuality(row.quality, settingsPatch.quality) };
  }
  if (settingsPatch !== undefined && Object.keys(settingsPatch).length > 0) {
    params.push(JSON.stringify(settingsPatch));
    sets.push(`settings = jsonb_strip_nulls(settings || $${params.length}::jsonb)`);
  }
  if (sets.length === 0) return;
  const n = await db.exec(`UPDATE households SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`, params);
  if (n === 0) throw notFound('Foyer introuvable.');
  // Préférences de qualité modifiées : les liens ingrédient → produit automatiques (non confirmés)
  // sont recalculés à la prochaine recherche, selon les nouvelles préférences.
  if (qualityBefore != null && qualityBefore !== qualitySignature(settingsPatch?.quality ?? null)) {
    await resetAutomaticLinks(db, householdId);
  }
}

type QualityPatch = z.infer<typeof QualityPatchSchema>;

/** Préférences de qualité fusionnées (null = valeurs par défaut) ; la priorité est toujours renseignée. */
export function mergeQuality(existing: Partial<QualityPreferences> | null | undefined, patch: QualityPatch | null | undefined): QualityPreferences | null {
  if (patch === null) return null;
  const merged: Record<string, unknown> = { priority: 'equilibre', ...(existing && typeof existing === 'object' ? existing : {}), ...(patch ?? {}) };
  for (const [k, v] of Object.entries(merged)) if (v === null || v === undefined) delete merged[k];
  return merged as unknown as QualityPreferences;
}

/** Génère un nouveau code d'invitation (l'ancien ne fonctionne plus). */
export async function regenerateInviteCode(db: Queryable, householdId: Uuid): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newInviteCode();
    try {
      await db.one('UPDATE households SET invite_code = $2, updated_at = now() WHERE id = $1 RETURNING id', [householdId, code], 'Foyer introuvable.');
      return code;
    } catch (err) {
      // Collision (très improbable) avec le code d'un autre foyer : on retente.
      if ((err as { code?: string }).code !== '23505') throw err;
    }
  }
  throw new Error("Impossible de générer un code d'invitation unique.");
}

// -----------------------------------------------------------------------------
// Historique des dépenses et budget conseillé
// -----------------------------------------------------------------------------

export const HISTORY_WEEKS = 8;

export interface BudgetHistory {
  /** Moyenne hebdomadaire (centimes), null si aucun historique. */
  avgCents: number | null;
  source: 'expenses' | 'estimated' | null;
  /** Nombre de semaines prises en compte. */
  weeks: number;
}

/**
 * Moyenne hebdomadaire des 8 dernières semaines renseignées (fenêtre : les 7 semaines
 * précédentes, la semaine en cours et la suivante — courses faites à l'avance) :
 *  1. dépenses réelles (table expenses), rattachées à leur semaine de menu si connue,
 *     sinon à la semaine de la date du ticket ;
 *  2. à défaut, somme des coûts estimés des repas planifiés (meals.estimated_cost_cents),
 *     hors repas reportés (comptés à leur nouvelle date) ;
 *  3. à défaut, null.
 */
export async function getBudgetHistory(db: Queryable, householdId: Uuid, today: IsoDate = todayParis()): Promise<BudgetHistory> {
  const monday = mondayOf(today);
  const from = addDays(monday, -7 * (HISTORY_WEEKS - 1));
  const to = addDays(monday, 7);

  const expenses = await db.many<{ week_start: IsoDate; total: number }>(
    `SELECT week_start, total FROM (
       SELECT COALESCE(w.start_date, e.date - (extract(isodow FROM e.date)::int - 1)) AS week_start,
              sum(e.amount_cents)::bigint AS total
         FROM expenses e
         LEFT JOIN weeks w ON w.id = e.week_id AND w.household_id = e.household_id
        WHERE e.household_id = $1
          AND e.date BETWEEN $2::date - 28 AND $3::date + 13
        GROUP BY 1
     ) t
     WHERE week_start BETWEEN $2::date AND $3::date AND total > 0
     ORDER BY week_start DESC
     LIMIT ${HISTORY_WEEKS}`,
    [householdId, from, to],
  );
  if (expenses.length > 0) return { avgCents: average(expenses.map((r) => r.total)), source: 'expenses', weeks: expenses.length };

  const estimated = await db.many<{ week_start: IsoDate; total: number }>(
    `SELECT w.start_date AS week_start, sum(m.estimated_cost_cents)::bigint AS total
       FROM weeks w
       JOIN meals m ON m.week_id = w.id AND m.household_id = w.household_id
      WHERE w.household_id = $1
        AND w.start_date BETWEEN $2::date AND $3::date
        AND m.estimated_cost_cents IS NOT NULL
        AND NOT (m.status = 'skipped' AND COALESCE(m.skipped_action, '') = 'postponed')
      GROUP BY w.start_date
     HAVING sum(m.estimated_cost_cents) > 0
      ORDER BY w.start_date DESC
      LIMIT ${HISTORY_WEEKS}`,
    [householdId, from, to],
  );
  if (estimated.length > 0) return { avgCents: average(estimated.map((r) => r.total)), source: 'estimated', weeks: estimated.length };

  return { avgCents: null, source: null, weeks: 0 };
}

function average(values: number[]): number {
  return Math.round(values.reduce((s, v) => s + Number(v), 0) / values.length);
}

/** Budget conseillé du foyer : personnes actives, créneaux planifiés, niveau visé, historique. */
export async function getBudgetAdvice(db: Queryable, householdId: Uuid, today: IsoDate = todayParis()): Promise<BudgetAdvice> {
  const [household, persons, history] = await Promise.all([
    getHouseholdRow(db, householdId),
    activePortionFactors(db, householdId),
    getBudgetHistory(db, householdId, today),
  ]);
  return computeBudgetAdvice({
    persons,
    mealSlots: household.meal_slots,
    level: household.settings?.budgetLevel,
    historyAvgCents: history.avgCents,
    historySource: history.source,
    historyWeeks: history.weeks,
  });
}
