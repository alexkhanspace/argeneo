import { z } from 'zod';
import type { RecipeCourse, RecipeFrequency, RecipeOrigin, UnitCode } from '@shared/api-types';
import { ALLERGEN_CODES, COURSE_CODES, DIET_FLAG_CODES, RAYON_CODES, UNITS } from '../../domain/reference';
import { zCsvList, zMealSlot, zQueryBool, zUuid } from '../../lib/validate';
import { normalizeUnitLoose } from './ingredients';

/**
 * Schémas zod du module recettes (validation stricte : clé inconnue -> 400).
 * Les champs calculés d'un RecipeDetail / IngredientDto renvoyés tels quels par le
 * front (id, coût, produit…) sont ignorés pour permettre l'aller-retour d'un formulaire.
 */

export const RECIPE_LIMITS = {
  titleMax: 120,
  servingsMax: 50,
  ingredientsMax: 60,
  stepsMax: 40,
  tagsMax: 20,
  tagMax: 40,
  minutesMax: 1440,
} as const;

export const ORIGINS = ['family', 'gemini', 'import'] as const satisfies readonly RecipeOrigin[];
export const FREQUENCIES = ['often', 'sometimes', 'rarely'] as const satisfies readonly RecipeFrequency[];
export const SORTS = ['title', 'recent', 'cooked', 'cost', 'time', 'rating'] as const;

const UNIT_CODE_LIST = UNITS.map((u) => u.code).join(', ');

/** Champs calculés (lecture seule) tolérés et ignorés en entrée. */
const READ_ONLY_RECIPE_KEYS = [
  'id',
  'imageUrl',
  'imageSource',
  'totalMinutes',
  'costCents',
  'costPerServingCents',
  'costCoverage',
  'timesCooked',
  'lastCookedAt',
  'avgRating',
  'ingredientCount',
  'updatedAt',
  'createdAt',
  'scaledServings',
  'scaledCostCents',
  'archived',
  'assumptions',
  'transcript',
  'nutritionCoverage',
  'nutritionSource',
];
const READ_ONLY_INGREDIENT_KEYS = ['id', 'ingredientKey', 'quantityBase', 'baseUnit', 'product', 'productLinkConfirmed', 'costCents', 'notPurchased'];

function stripKeys(keys: string[]) {
  return (v: unknown) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
    const out: Record<string, unknown> = { ...(v as Record<string, unknown>) };
    for (const k of keys) delete out[k];
    return out;
  };
}

/** Texte facultatif : espaces de bord retirés, chaîne vide -> null. */
function optText(max: number, label: string) {
  return z
    .string({ invalid_type_error: `${label}\u00a0: texte attendu` })
    .max(max * 2)
    .nullable()
    .optional()
    .transform((v) => (v == null ? v : v.trim() || null))
    .refine((v) => v == null || v.length <= max, { message: `${label}\u00a0: ${max} caractères au maximum` });
}

const zMinutes = z.number().int('nombre entier de minutes attendu').min(0).max(RECIPE_LIMITS.minutesMax).nullable().optional();

/** Unité libre (« c. à soupe », « grammes », « brique »…) normalisée en UnitCode. */
export const zUnit = z
  .string()
  .max(40)
  .nullable()
  .optional()
  .transform((v, ctx): UnitCode | null | undefined => {
    if (v === undefined) return undefined;
    if (v === null || !v.trim()) return null;
    const u = normalizeUnitLoose(v);
    if (!u) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `unité inconnue «\u00a0${v.trim()}\u00a0» (unités acceptées\u00a0: ${UNIT_CODE_LIST})` });
      return z.NEVER;
    }
    return u;
  });

export const zNutrition = z
  .object({
    kcal: z.number().min(0).max(10_000).optional(),
    fat: z.number().min(0).max(1000).optional(),
    saturatedFat: z.number().min(0).max(1000).optional(),
    carbs: z.number().min(0).max(1000).optional(),
    sugars: z.number().min(0).max(1000).optional(),
    fiber: z.number().min(0).max(1000).optional(),
    proteins: z.number().min(0).max(1000).optional(),
    salt: z.number().min(0).max(100).optional(),
  })
  .strict();

export const IngredientInputSchema = z.preprocess(
  stripKeys(READ_ONLY_INGREDIENT_KEYS),
  z
    .object({
      name: z.string({ required_error: "nom de l'ingrédient obligatoire" }).trim().min(1, "nom de l'ingrédient obligatoire").max(120, '120 caractères au maximum'),
      display: optText(200, 'libellé'),
      quantity: z.number({ invalid_type_error: 'quantité\u00a0: nombre attendu' }).positive('la quantité doit être positive').max(100_000).nullable().optional(),
      unit: zUnit,
      gramsPerPiece: z.number().positive('poids à la pièce\u00a0: nombre positif attendu').max(10_000).nullable().optional(),
      optional: z.boolean().optional(),
      pantryStaple: z.boolean().optional(),
      rayonHint: z.enum(RAYON_CODES, { errorMap: () => ({ message: 'rayon inconnu' }) }).nullable().optional(),
      note: optText(200, 'remarque'),
    })
    .strict(),
);
export type IngredientInputParsed = z.infer<typeof IngredientInputSchema>;

const zStep = z.union([
  z.string().trim().min(1, 'étape vide').max(2000, 'étape\u00a0: 2000 caractères au maximum').transform((text) => ({ text, minutes: undefined as number | undefined })),
  z
    .object({
      text: z.string().trim().min(1, 'étape vide').max(2000, 'étape\u00a0: 2000 caractères au maximum'),
      minutes: z.number().int().min(0).max(RECIPE_LIMITS.minutesMax).nullable().optional(),
    })
    .strict()
    .transform((s) => ({ text: s.text, minutes: s.minutes ?? undefined })),
]);

const zTags = z
  .array(z.string().trim().min(1, 'mot-clé vide').max(RECIPE_LIMITS.tagMax, `mot-clé\u00a0: ${RECIPE_LIMITS.tagMax} caractères au maximum`))
  .max(RECIPE_LIMITS.tagsMax, `${RECIPE_LIMITS.tagsMax} mots-clés au maximum`)
  .transform((tags) => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const t of tags) {
      const tag = t.replace(/\s+/g, ' ').toLocaleLowerCase('fr-FR');
      if (seen.has(tag)) continue;
      seen.add(tag);
      out.push(tag);
    }
    return out;
  });

function uniq<T>(arr: T[]): T[] {
  return [...new Set(arr)];
}

export const RecipeInputSchema = z.preprocess(
  stripKeys(READ_ONLY_RECIPE_KEYS),
  z
    .object({
      title: z
        .string({ required_error: 'titre obligatoire' })
        .trim()
        .min(1, 'titre obligatoire')
        .max(RECIPE_LIMITS.titleMax, `titre\u00a0: ${RECIPE_LIMITS.titleMax} caractères au maximum`),
      description: optText(2000, 'description'),
      emoji: optText(16, 'emoji'),
      servings: z
        .number({ required_error: 'nombre de portions obligatoire', invalid_type_error: 'nombre de portions attendu' })
        .int('nombre entier de portions attendu')
        .min(1, 'au moins 1 portion')
        .max(RECIPE_LIMITS.servingsMax, `${RECIPE_LIMITS.servingsMax} portions au maximum`),
      prepMinutes: zMinutes,
      cookMinutes: zMinutes,
      difficulty: z.union([z.literal(1), z.literal(2), z.literal(3)], { errorMap: () => ({ message: 'difficulté attendue\u00a0: 1, 2 ou 3' }) }).nullable().optional(),
      course: z.enum(COURSE_CODES, { errorMap: () => ({ message: 'type de plat inconnu' }) }).optional(),
      mealSlots: z.array(zMealSlot).min(1, 'au moins un créneau').max(3).transform(uniq).optional(),
      tags: zTags.optional(),
      cuisine: optText(60, 'cuisine'),
      steps: z.array(zStep).max(RECIPE_LIMITS.stepsMax, `${RECIPE_LIMITS.stepsMax} étapes au maximum`).optional(),
      allergens: z.array(z.enum(ALLERGEN_CODES, { errorMap: () => ({ message: 'allergène inconnu' }) })).max(14).transform(uniq).optional(),
      dietFlags: z.array(z.enum(DIET_FLAG_CODES, { errorMap: () => ({ message: 'marqueur de régime inconnu' }) })).max(DIET_FLAG_CODES.length).transform(uniq).optional(),
      origin: z.enum(ORIGINS, { errorMap: () => ({ message: 'origine attendue\u00a0: family, gemini ou import' }) }).optional(),
      sourceNote: optText(500, 'source'),
      frequency: z.enum(FREQUENCIES, { errorMap: () => ({ message: 'fréquence attendue\u00a0: often, sometimes ou rarely' }) }).nullable().optional(),
      isFavorite: z.boolean().optional(),
      nutritionPerServing: zNutrition.nullable().optional(),
      ingredients: z
        .array(IngredientInputSchema, { required_error: 'liste des ingrédients obligatoire' })
        .max(RECIPE_LIMITS.ingredientsMax, `${RECIPE_LIMITS.ingredientsMax} ingrédients au maximum`),
    })
    .strict(),
);
export type RecipeInputParsed = z.infer<typeof RecipeInputSchema>;

export const RecipePatchSchema = z
  .object({
    isFavorite: z.boolean().optional(),
    frequency: z.enum(FREQUENCIES, { errorMap: () => ({ message: 'fréquence attendue\u00a0: often, sometimes ou rarely' }) }).nullable().optional(),
    archived: z.boolean().optional(),
  })
  .strict();
export type RecipePatchParsed = z.infer<typeof RecipePatchSchema>;

export const RecipeListQuerySchema = z.object({
  q: z
    .string()
    .max(200)
    .optional()
    .transform((v) => (v && v.trim() ? v.trim() : undefined)),
  tag: z
    .string()
    .max(RECIPE_LIMITS.tagMax)
    .optional()
    .transform((v) => (v && v.trim() ? v.trim() : undefined)),
  course: z.enum(COURSE_CODES, { errorMap: () => ({ message: 'type de plat inconnu' }) }).optional(),
  maxMinutes: z.coerce.number().int().min(1).max(RECIPE_LIMITS.minutesMax).optional(),
  favorite: zQueryBool.optional(),
  origin: z.enum(ORIGINS).optional(),
  forPersonIds: zCsvList.pipe(z.array(zUuid).max(50)).optional(),
  sort: z.enum(SORTS, { errorMap: () => ({ message: `tri attendu\u00a0: ${SORTS.join(', ')}` }) }).optional(),
});
export type RecipeListQueryParsed = z.infer<typeof RecipeListQuerySchema>;

export const ServingsQuerySchema = z.object({
  servings: z.coerce
    .number({ invalid_type_error: 'nombre de portions attendu' })
    .min(0.25, 'au moins 0,25 portion')
    .max(200, '200 portions au maximum')
    .transform((n) => Math.round(n * 100) / 100)
    .optional(),
});

export const ParseRecipeSchema = z
  .object({
    text: z.string({ required_error: 'texte de la recette obligatoire' }).trim().min(3, 'texte trop court').max(20_000, 'texte trop long (20 000 caractères au maximum)'),
  })
  .strict();

export const SuggestRecipesSchema = z
  .object({
    count: z.number().int().min(1, 'au moins 1 idée').max(6, '6 idées au maximum').optional(),
    instructions: z.string().trim().max(1000, 'consignes\u00a0: 1000 caractères au maximum').optional(),
    usePromos: z.boolean({ invalid_type_error: 'usePromos\u00a0: vrai ou faux attendu' }).optional(),
  })
  .strict();

export const IngredientMatchQuerySchema = z.object({
  name: z.string({ required_error: "nom de l'ingrédient obligatoire" }).trim().min(1, "nom de l'ingrédient obligatoire").max(120),
});

export const SetLinkSchema = z
  .object({
    productId: z.number({ required_error: 'productId obligatoire (null pour oublier le lien)', invalid_type_error: 'productId\u00a0: identifiant de produit ou null' }).int().positive().nullable(),
  })
  .strict();

export const IngredientKeyParamSchema = z.object({
  ingredientKey: z.string().min(1, 'ingrédient manquant').max(200),
});

