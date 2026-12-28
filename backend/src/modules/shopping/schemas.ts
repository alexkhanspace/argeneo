import { z } from 'zod';
import { RAYON_CODES } from '../../domain/reference';
import { isIsoDate } from '../../lib/dates';

/**
 * Schémas zod du module courses (corps stricts : clé inconnue -> 400, messages en français).
 */

export const LABEL_MAX = 120;
export const QUANTITY_TEXT_MAX = 80;
export const NOTE_MAX = 300;
export const PACKAGES_MAX = 99;
export const EVERY_N_WEEKS_MAX = 52;
export const ACTUAL_TOTAL_MAX_CENTS = 10_000_000;
export const CLIENT_OP_ID_MAX = 100;

/** Messages français des erreurs portées par l'objet (clé inconnue, corps non JSON). */
const objectErrorMap: z.ZodErrorMap = (issue, ctx) => {
  if (issue.code === z.ZodIssueCode.unrecognized_keys) {
    return { message: `champ${issue.keys.length > 1 ? 's' : ''} inconnu${issue.keys.length > 1 ? 's' : ''} (${issue.keys.join(', ')})` };
  }
  if (issue.code === z.ZodIssueCode.invalid_type && issue.expected === 'object') return { message: 'objet JSON attendu' };
  return { message: ctx.defaultError };
};

const obj = <T extends z.ZodRawShape>(shape: T) => z.object(shape, { errorMap: objectErrorMap }).strict();

const zBool = (label: string) => z.boolean({ invalid_type_error: `${label} : vrai ou faux attendu` });

/** Texte obligatoire : espaces normalisés, 1 à `max` caractères. */
const reqText = (max: number, label: string) =>
  z
    .string({ invalid_type_error: `${label} : texte attendu`, required_error: `${label} obligatoire` })
    .max(max * 4, `${label} : ${max} caractères au maximum`)
    .transform((v) => v.replace(/\s+/g, ' ').trim())
    .pipe(z.string().min(1, `${label} vide`).max(max, `${label} : ${max} caractères au maximum`));

/** Texte facultatif : espaces normalisés, vide -> null. */
const optText = (max: number, label: string) =>
  z
    .string({ invalid_type_error: `${label} : texte attendu` })
    .max(max * 4, `${label} : ${max} caractères au maximum`)
    .transform((v) => v.replace(/\s+/g, ' ').trim())
    .refine((v) => v.length <= max, { message: `${label} : ${max} caractères au maximum` })
    .transform((v) => (v ? v : null))
    .nullable();

const zProductId = z
  .number({ invalid_type_error: 'productId : identifiant numérique attendu' })
  .int('productId : identifiant numérique attendu')
  .positive('productId : identifiant numérique attendu')
  .nullable();

const zPackages = z
  .number({ invalid_type_error: 'packages : nombre entier attendu' })
  .int('packages : nombre entier attendu')
  .min(1, 'packages : 1 minimum')
  .max(PACKAGES_MAX, `packages : ${PACKAGES_MAX} maximum`);

const zRayon = z.enum(RAYON_CODES, { errorMap: () => ({ message: 'rayon inconnu' }) });

const zUuidField = (label: string) => z.string({ invalid_type_error: `${label} : identifiant attendu` }).uuid(`${label} : identifiant invalide`);

export const zDay = z
  .string({ required_error: 'date obligatoire', invalid_type_error: 'date attendue au format AAAA-MM-JJ' })
  .refine(isIsoDate, { message: 'date attendue au format AAAA-MM-JJ' });

export const WeekStartParamSchema = z.object({ start: zDay });

export const ListsQuerySchema = z.object({
  status: z.enum(['active', 'done', 'archived'], { errorMap: () => ({ message: 'statut attendu : active, done ou archived' }) }).optional(),
  limit: z.coerce.number({ invalid_type_error: 'limit : nombre attendu' }).int('limit : entier attendu').min(1, 'limit : 1 minimum').max(100, 'limit : 100 maximum').optional(),
});

export const ExportQuerySchema = z.object({
  format: z.enum(['txt', 'csv'], { errorMap: () => ({ message: 'format attendu : txt ou csv' }) }).optional(),
});

export const GenerateListSchema = obj({
  replaceMenuItems: zBool('replaceMenuItems').optional(),
  subtractPantry: zBool('subtractPantry').optional(),
  includeRecurring: zBool('includeRecurring').optional(),
  includeStaples: zBool('includeStaples').optional(),
  includeOptional: zBool('includeOptional').optional(),
  includePastMeals: zBool('includePastMeals').optional(),
});
export type GenerateListParsed = z.infer<typeof GenerateListSchema>;

export const AddItemSchema = obj({
  productId: zProductId.optional(),
  label: reqText(LABEL_MAX, 'label').optional(),
  quantityText: optText(QUANTITY_TEXT_MAX, 'quantityText').optional(),
  packages: zPackages.optional(),
  note: optText(NOTE_MAX, 'note').optional(),
  source: z
    .enum(['manual', 'voice', 'missing', 'recurring', 'menu'], { errorMap: () => ({ message: 'source attendue : manual, voice, missing ou recurring' }) })
    .refine((s) => s !== 'menu', { message: 'source « menu » réservée à la génération depuis le menu' })
    .optional(),
  rayon: zRayon.optional(),
  isFood: zBool('isFood').optional(),
  clientOpId: z
    .string({ invalid_type_error: 'clientOpId : texte attendu' })
    .trim()
    .min(1, 'clientOpId vide')
    .max(CLIENT_OP_ID_MAX, `clientOpId : ${CLIENT_OP_ID_MAX} caractères au maximum`)
    .optional(),
}).refine((b) => b.productId != null || !!b.label, { message: 'label obligatoire sans produit du catalogue', path: ['label'] });
export type AddItemParsed = z.infer<typeof AddItemSchema>;

export const AdoptPromoSchema = obj({
  productId: z
    .number({ invalid_type_error: 'productId : identifiant numérique attendu' })
    .int('productId : identifiant numérique attendu')
    .positive('productId : identifiant numérique attendu')
    .optional(),
});
export type AdoptPromoParsed = z.infer<typeof AdoptPromoSchema>;

export const UpdateItemSchema = obj({
  checked: zBool('checked').optional(),
  packages: zPackages.optional(),
  label: reqText(LABEL_MAX, 'label').optional(),
  quantityText: optText(QUANTITY_TEXT_MAX, 'quantityText').optional(),
  note: optText(NOTE_MAX, 'note').optional(),
  productId: zProductId.optional(),
  rayon: zRayon.optional(),
  isFood: zBool('isFood').optional(),
  rememberProduct: zBool('rememberProduct').optional(),
});
export type UpdateItemParsed = z.infer<typeof UpdateItemSchema>;

export const CompleteListSchema = obj({
  actualTotalCents: z
    .number({ invalid_type_error: 'actualTotalCents : montant en centimes attendu' })
    .int('actualTotalCents : montant en centimes entier attendu')
    .min(1, 'actualTotalCents : montant positif attendu')
    .max(ACTUAL_TOTAL_MAX_CENTS, 'actualTotalCents : montant trop élevé (100\u202f000\u00a0€ maximum)')
    .nullable()
    .optional(),
  moveToPantry: zBool('moveToPantry').optional(),
  carryOverUnchecked: zBool('carryOverUnchecked').optional(),
});
export type CompleteListParsed = z.infer<typeof CompleteListSchema>;

export const ReportMissingSchema = obj({
  label: reqText(LABEL_MAX, 'label').optional(),
  productId: zProductId.optional(),
  mealId: zUuidField('mealId').nullable().optional(),
  note: optText(NOTE_MAX, 'note').optional(),
}).refine((b) => b.productId != null || !!b.label, { message: 'label ou productId obligatoire', path: ['label'] });
export type ReportMissingParsed = z.infer<typeof ReportMissingSchema>;

const recurringShape = {
  productId: zProductId.optional(),
  label: reqText(LABEL_MAX, 'label'),
  packages: zPackages.optional(),
  everyNWeeks: z
    .number({ invalid_type_error: 'everyNWeeks : nombre entier de semaines attendu' })
    .int('everyNWeeks : nombre entier de semaines attendu')
    .min(1, 'everyNWeeks : 1 minimum')
    .max(EVERY_N_WEEKS_MAX, `everyNWeeks : ${EVERY_N_WEEKS_MAX} maximum`)
    .optional(),
  rayon: zRayon.optional(),
  isFood: zBool('isFood').optional(),
  active: zBool('active').optional(),
};

export const RecurringInputSchema = z
  .object({ ...recurringShape, label: recurringShape.label.optional() }, { errorMap: objectErrorMap })
  .strict()
  .refine((b) => b.productId != null || !!b.label, { message: 'label obligatoire sans produit du catalogue', path: ['label'] });
export type RecurringInputParsed = z.infer<typeof RecurringInputSchema>;

export const RecurringPatchSchema = obj({ ...recurringShape, label: recurringShape.label.optional() });
export type RecurringPatchParsed = z.infer<typeof RecurringPatchSchema>;
