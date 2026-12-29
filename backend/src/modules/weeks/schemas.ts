import { z } from 'zod';
import { isIsoDate } from '../../lib/dates';
import { zMealSlot, zUuid } from '../../lib/validate';

/**
 * Schémas zod du module semaine (corps stricts : clé inconnue -> 400, messages en français).
 */

const MAX_BUDGET_CENTS = 1_000_000;

/** Messages français des erreurs portées par l'objet (clé inconnue, corps non JSON). */
const objectErrorMap: z.ZodErrorMap = (issue, ctx) => {
  if (issue.code === z.ZodIssueCode.unrecognized_keys) {
    return { message: `champ${issue.keys.length > 1 ? 's' : ''} inconnu${issue.keys.length > 1 ? 's' : ''} (${issue.keys.join(', ')})` };
  }
  if (issue.code === z.ZodIssueCode.invalid_type && issue.expected === 'object') return { message: 'objet JSON attendu' };
  return { message: ctx.defaultError };
};

const obj = <T extends z.ZodRawShape>(shape: T) => z.object(shape, { errorMap: objectErrorMap }).strict();

export const zDay = z
  .string({ required_error: 'date obligatoire', invalid_type_error: 'date attendue au format AAAA-MM-JJ' })
  .refine(isIsoDate, { message: 'date attendue au format AAAA-MM-JJ' });

const zSlot = z.enum(['breakfast', 'lunch', 'dinner'], { errorMap: () => ({ message: 'créneau attendu : breakfast, lunch ou dinner' }) });

/** Texte facultatif : espaces de bord retirés, vide -> null. */
const optText = (max: number, label: string) =>
  z
    .string({ invalid_type_error: `${label} : texte attendu` })
    .max(max * 2, `${label} : ${max} caractères au maximum`)
    .transform((v) => v.trim().replace(/\s+/g, ' '))
    .refine((v) => v.length <= max, { message: `${label} : ${max} caractères au maximum` })
    .transform((v) => (v ? v : null))
    .nullable();

const zBudget = z
  .number({ invalid_type_error: 'budget en centimes attendu' })
  .int('budget en centimes attendu')
  .min(0, 'le budget ne peut pas être négatif')
  .max(MAX_BUDGET_CENTS, 'budget trop élevé (10\u202f000\u00a0€ maximum)')
  .nullable();

export const WeekStartParamSchema = z.object({ start: zDay });

export const WeekListQuerySchema = z.object({
  from: zDay.optional(),
  to: zDay.optional(),
});

export const UpdateWeekSchema = obj({
  budgetCents: zBudget.optional(),
  notes: optText(2000, 'notes').optional(),
  status: z.enum(['draft', 'validated', 'archived'], { errorMap: () => ({ message: 'statut attendu : draft, validated ou archived' }) }).optional(),
});
export type UpdateWeekParsed = z.infer<typeof UpdateWeekSchema>;

export const GenerateWeekSchema = obj({
  budgetCents: zBudget.optional(),
  instructions: z
    .string({ invalid_type_error: 'consignes : texte attendu' })
    .max(1000, 'consignes : 1000 caractères au maximum')
    .transform((v) => v.trim())
    .optional(),
  keepLocked: z.boolean({ invalid_type_error: 'keepLocked : vrai ou faux attendu' }).optional(),
  mealIds: z.array(zUuid).max(50, '50 repas au maximum').optional(),
  newRecipesMax: z.number({ invalid_type_error: 'nombre attendu' }).int('nombre entier attendu').min(0, 'au moins 0').max(7, '7 au maximum').optional(),
  useAi: z.boolean({ invalid_type_error: 'useAi : vrai ou faux attendu' }).optional(),
  economy: z.boolean({ invalid_type_error: 'economy : vrai ou faux attendu' }).optional(),
});
export type GenerateWeekParsed = z.infer<typeof GenerateWeekSchema>;

const zServingsOverride = z
  .number({ invalid_type_error: 'nombre de portions attendu' })
  .min(0.25, 'au moins 0,25 portion')
  .max(100, '100 portions au maximum')
  .transform((n) => Math.round(n * 4) / 4)
  .nullable();

export const UpdateMealSchema = obj({
  kind: z.enum(['recipe', 'leftovers', 'out', 'free'], { errorMap: () => ({ message: 'type de repas attendu : recipe, leftovers, out ou free' }) }).optional(),
  recipeId: zUuid.nullable().optional(),
  titleOverride: optText(120, 'titre').optional(),
  guests: z.number({ invalid_type_error: "nombre d'invités attendu" }).int("nombre entier d'invités attendu").min(0, 'au moins 0 invité').max(50, '50 invités au maximum').optional(),
  servingsOverride: zServingsOverride.optional(),
  locked: z.boolean({ invalid_type_error: 'locked : vrai ou faux attendu' }).optional(),
  note: optText(500, 'note').optional(),
  leftoversOfMealId: zUuid.nullable().optional(),
  /** « Replanifier ce repas » : rouvre un repas cuisiné ou non cuisiné. */
  status: z.literal('planned', { errorMap: () => ({ message: 'statut attendu : planned (replanifier le repas)' }) }).optional(),
});
export type UpdateMealParsed = z.infer<typeof UpdateMealSchema>;

export const SwapMealSchema = obj({
  mode: z.enum(['other', 'cheaper', 'faster', 'healthier', 'use_expiring'], {
    errorMap: () => ({ message: 'mode attendu : other, cheaper, faster, healthier ou use_expiring' }),
  }),
  instructions: z
    .string({ invalid_type_error: 'consignes : texte attendu' })
    .max(500, 'consignes : 500 caractères au maximum')
    .transform((v) => v.trim())
    .optional(),
  useAi: z.boolean({ invalid_type_error: 'useAi : booléen attendu' }).optional(),
  excludeRecipeIds: z
    .array(z.string().uuid('excludeRecipeIds : identifiants de recettes attendus'), { invalid_type_error: 'excludeRecipeIds : liste attendue' })
    .max(50, 'excludeRecipeIds : 50 recettes au maximum')
    .optional(),
});
export type SwapMealParsed = z.infer<typeof SwapMealSchema>;

export const CookedSchema = obj({
  cooked: z.boolean({ required_error: 'cooked obligatoire (vrai ou faux)', invalid_type_error: 'cooked : vrai ou faux attendu' }),
});

export const SkipMealSchema = obj({
  reason: optText(300, 'raison').optional(),
  action: z.enum(['postpone', 'cancel'], { errorMap: () => ({ message: 'action attendue : postpone ou cancel' }) }),
  targetDate: zDay.optional(),
  targetSlot: zSlot.optional(),
  addToPantry: z.boolean({ invalid_type_error: 'addToPantry : vrai ou faux attendu' }).optional(),
});
export type SkipMealParsed = z.infer<typeof SkipMealSchema>;

export const FeedbackSchema = obj({
  rating: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)], {
    errorMap: () => ({ message: 'note attendue : 1, 2, 3 ou 4' }),
  }),
  comment: optText(500, 'commentaire').optional(),
  personId: zUuid.nullable().optional(),
});
export type FeedbackParsed = z.infer<typeof FeedbackSchema>;

export const MoveMealSchema = obj({
  fromMealId: zUuid,
  toDate: zDay,
  toSlot: zSlot,
});
export type MoveMealParsed = z.infer<typeof MoveMealSchema>;

export const AbsenceListQuerySchema = z.object({
  from: zDay.optional(),
  to: zDay.optional(),
});

export const AbsenceInputSchema = obj({
  personIds: z
    .array(zUuid, { required_error: 'personnes obligatoires', invalid_type_error: 'liste de personnes attendue' })
    .min(1, 'choisissez au moins une personne')
    .max(50, '50 personnes au maximum')
    .transform((ids) => [...new Set(ids)]),
  startDate: zDay,
  endDate: zDay,
  slots: z
    .array(zMealSlot, { invalid_type_error: 'liste de créneaux attendue' })
    .min(1, 'choisissez au moins un repas')
    .max(3)
    .transform((s) => [...new Set(s)])
    .optional(),
  note: optText(200, 'note').optional(),
})
  .refine((a) => a.endDate >= a.startDate, { message: 'la date de fin doit être postérieure ou égale à la date de début', path: ['endDate'] })
  .refine((a) => daysSpan(a.startDate, a.endDate) <= 366, { message: 'absence limitée à un an', path: ['endDate'] });
export type AbsenceInputParsed = z.infer<typeof AbsenceInputSchema>;

function daysSpan(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}
