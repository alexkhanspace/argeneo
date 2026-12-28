import { z } from 'zod';
import type { EventType, MemoryCategory, MemoryFactSource } from '@shared/api-types';
import { zUuid } from '../../lib/validate';
import { isIsoDate } from '../../lib/dates';
import { cleanTextFr } from './format';

/** Schémas de validation (zod) du module mémoire, messages en français. */

export const MEMORY_CATEGORIES = ['preference', 'habit', 'constraint', 'health', 'kitchen', 'other'] as const satisfies readonly MemoryCategory[];
export const MEMORY_SOURCES = ['user', 'voice', 'feedback', 'gemini', 'system'] as const satisfies readonly MemoryFactSource[];
export const EVENT_TYPES = [
  'menu_generated',
  'meal_cooked',
  'meal_skipped',
  'meal_moved',
  'meal_feedback',
  'recipe_created',
  'recipe_updated',
  'list_generated',
  'list_completed',
  'item_missing',
  'pantry_added',
  'pantry_used',
  'pantry_thrown',
  'absence_added',
  'voice_command',
  'memory_added',
  'expense_added',
  'catalog_imported',
  'invite_created',
  'invite_used',
] as const satisfies readonly EventType[];

export const FACT_TEXT_MIN = 3;
export const FACT_TEXT_MAX = 300;
export const HISTORY_LIMIT_DEFAULT = 50;
export const HISTORY_LIMIT_MAX = 200;
export const STATS_WEEKS_DEFAULT = 12;
export const STATS_WEEKS_MAX = 52;
export const EXPENSE_MAX_CENTS = 10_000_000; // 100 000 €
export const EXPENSE_STORE_MAX = 60;
export const EXPENSE_NOTE_MAX = 300;
export const EXPENSES_LIMIT_DEFAULT = 200;
export const EXPENSES_LIMIT_MAX = 500;

/** Messages français pour les objets stricts (clé inconnue, type invalide). */
const objectErrorMap: z.ZodErrorMap = (issue, ctx) => {
  if (issue.code === z.ZodIssueCode.unrecognized_keys) {
    return { message: issue.keys.length > 1 ? `champs inconnus (${issue.keys.join(', ')})` : `champ inconnu (${issue.keys.join(', ')})` };
  }
  if (issue.code === z.ZodIssueCode.invalid_type && issue.path.length === 0) return { message: 'objet JSON attendu' };
  return { message: ctx.defaultError };
};

/** Date AAAA-MM-JJ réellement valide (pas de 31 février). */
export const zValidDate = z
  .string({ required_error: 'obligatoire', invalid_type_error: 'date attendue au format AAAA-MM-JJ' })
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'date attendue au format AAAA-MM-JJ')
  .refine((s) => isIsoDate(s), 'date invalide');

/** Booléen de query string (« true »/« false »/« 1 »/« 0 »). */
const zQueryFlag = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0'])], { errorMap: () => ({ message: 'true ou false attendu' }) })
  .transform((v) => v === true || v === 'true' || v === '1');

const zFactText = z
  .string({ required_error: 'obligatoire', invalid_type_error: 'texte attendu' })
  .transform(cleanTextFr)
  .pipe(
    z
      .string()
      .min(FACT_TEXT_MIN, `${FACT_TEXT_MIN} caractères minimum`)
      .max(FACT_TEXT_MAX, `${FACT_TEXT_MAX} caractères maximum`),
  );

export const zMemoryCategory = z.enum(MEMORY_CATEGORIES, { errorMap: () => ({ message: 'catégorie inconnue' }) });
const zMemorySource = z.enum(MEMORY_SOURCES, { errorMap: () => ({ message: 'origine inconnue' }) });

const factShape = {
  text: zFactText,
  personId: zUuid.nullable(),
  category: zMemoryCategory,
  active: z.boolean({ invalid_type_error: 'vrai ou faux attendu' }),
  source: zMemorySource,
};

export const FactInputSchema = z
  .object(factShape, { errorMap: objectErrorMap })
  .partial()
  .required({ text: true })
  .strict();
export type FactInputParsed = z.infer<typeof FactInputSchema>;

export const FactPatchSchema = z.object(factShape, { errorMap: objectErrorMap }).partial().strict();
export type FactPatchParsed = z.infer<typeof FactPatchSchema>;

export const FactsQuerySchema = z.object({
  active: zQueryFlag.optional(),
  personId: zUuid.optional(),
  category: zMemoryCategory.optional(),
});

export const DismissSchema = z
  .object(
    {
      texts: z
        .array(z.string({ invalid_type_error: 'texte attendu' }).transform(cleanTextFr), { invalid_type_error: 'liste attendue', required_error: 'obligatoire' })
        .transform((xs) => xs.filter((t) => t.length >= FACT_TEXT_MIN).map((t) => t.slice(0, FACT_TEXT_MAX)))
        .pipe(z.array(z.string()).min(1, 'au moins un texte attendu').max(20, '20 textes maximum')),
    },
    { errorMap: objectErrorMap },
  )
  .strict();

const zEventTypeList = z
  .union([z.string(), z.array(z.string())])
  .transform((v) => (Array.isArray(v) ? v : v.split(',')).map((s) => s.trim()).filter(Boolean))
  .pipe(z.array(z.enum(EVENT_TYPES, { errorMap: () => ({ message: "type d'événement inconnu" }) })).max(EVENT_TYPES.length));

export const HistoryQuerySchema = z
  .object({
    from: zValidDate.optional(),
    to: zValidDate.optional(),
    type: zEventTypeList.optional(),
    limit: z.coerce
      .number({ invalid_type_error: 'nombre attendu' })
      .int('entier attendu')
      .min(1, 'au moins 1')
      .max(HISTORY_LIMIT_MAX, `${HISTORY_LIMIT_MAX} maximum`)
      .default(HISTORY_LIMIT_DEFAULT),
    before: z.coerce.number({ invalid_type_error: 'nombre attendu' }).int('entier attendu').positive('identifiant positif attendu').optional(),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, { message: 'la date de début doit précéder la date de fin', path: ['from'] });
export type HistoryQueryParsed = z.infer<typeof HistoryQuerySchema>;

export const StatsQuerySchema = z.object({
  weeks: z.coerce
    .number({ invalid_type_error: 'nombre attendu' })
    .int('entier attendu')
    .min(1, 'au moins 1 semaine')
    .max(STATS_WEEKS_MAX, `${STATS_WEEKS_MAX} semaines maximum`)
    .default(STATS_WEEKS_DEFAULT),
});

const optionalText = (max: number) =>
  z
    .string({ invalid_type_error: 'texte attendu' })
    .transform(cleanTextFr)
    .pipe(z.string().max(max, `${max} caractères maximum`))
    .nullable()
    .transform((v) => (v ? v : null));

export const ExpenseInputSchema = z
  .object(
    {
      date: zValidDate,
      amountCents: z
        .number({ required_error: 'obligatoire', invalid_type_error: 'montant en centimes attendu' })
        .int('montant en centimes entier attendu')
        .min(1, 'montant positif attendu')
        .max(EXPENSE_MAX_CENTS, 'montant trop élevé (100 000 € maximum)'),
      store: z
        .string({ invalid_type_error: 'texte attendu' })
        .transform(cleanTextFr)
        .pipe(z.string().min(1, 'nom du magasin vide').max(EXPENSE_STORE_MAX, `${EXPENSE_STORE_MAX} caractères maximum`))
        .optional(),
      note: optionalText(EXPENSE_NOTE_MAX).optional(),
      weekStart: zValidDate.nullable().optional(),
      listId: zUuid.nullable().optional(),
    },
    { errorMap: objectErrorMap },
  )
  .strict();
export type ExpenseInputParsed = z.infer<typeof ExpenseInputSchema>;

export const ExpensesQuerySchema = z
  .object({
    from: zValidDate.optional(),
    to: zValidDate.optional(),
    limit: z.coerce
      .number({ invalid_type_error: 'nombre attendu' })
      .int('entier attendu')
      .min(1, 'au moins 1')
      .max(EXPENSES_LIMIT_MAX, `${EXPENSES_LIMIT_MAX} maximum`)
      .default(EXPENSES_LIMIT_DEFAULT),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, { message: 'la date de début doit précéder la date de fin', path: ['from'] });
