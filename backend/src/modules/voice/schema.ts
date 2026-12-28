import { z } from 'zod';
import type { MealSlot, MemoryCategory, PantryLocation, SwapMode, VoiceActionType } from '@shared/api-types';
import { UNIT_CODES } from '../../domain/reference';
import { isIsoDate } from '../../lib/dates';
import type { JsonSchema } from '../../services/gemini';
import { recipeDraftJsonSchema } from '../recipes/draft';

/**
 * Schémas du module « voice » :
 *   - voiceInterpretationJsonSchema : sortie structurée demandée à Gemini (actions « à plat ») ;
 *   - schémas zod des actions normalisées (VoiceAction de shared/api-types.ts) ;
 *   - schémas des requêtes /voice/interpret et /voice/confirm.
 */

export const VOICE_ACTION_TYPES = [
  'add_shopping_items',
  'report_missing',
  'set_absence',
  'add_recipe',
  'add_memory_fact',
  'add_pantry_items',
  'skip_meal',
  'mark_cooked',
  'swap_meal',
  'set_budget',
  'generate_week',
  'feedback',
  'answer',
] as const satisfies readonly VoiceActionType[];

export const SLOTS = ['breakfast', 'lunch', 'dinner'] as const satisfies readonly MealSlot[];
export const SWAP_MODES = ['other', 'cheaper', 'faster', 'healthier', 'use_expiring'] as const satisfies readonly SwapMode[];
export const MEMORY_CATEGORIES = ['preference', 'habit', 'constraint', 'health', 'kitchen', 'other'] as const satisfies readonly MemoryCategory[];
export const PANTRY_LOCATIONS = ['frigo', 'congelateur', 'placard'] as const satisfies readonly PantryLocation[];

export const LIMITS = {
  textMax: 2000,
  labelMax: 120,
  quantityTextMax: 60,
  packagesMax: 50,
  itemsMax: 30,
  actionsMax: 12,
  noteMax: 300,
  factMax: 500,
  answerMax: 1500,
  instructionsMax: 500,
  commentMax: 1000,
  budgetCentsMax: 1_000_000,
} as const;

// =============================================================================
// Sortie Gemini (JSON Schema « à plat » : un objet par action, champs selon le type)
// =============================================================================

const nullable = (type: string, extra: Record<string, unknown> = {}) => ({ type: [type, 'null'], ...extra });
const dateField = (description: string) => nullable('string', { format: 'date', description: `${description} Format AAAA-MM-JJ.` });

const voiceItemJsonSchema: JsonSchema = {
  type: 'object',
  properties: {
    label: { type: 'string', description: 'Nom simple du produit, sans article ni quantité (« lait », « papier toilette », « yaourts nature »).' },
    quantityText: nullable('string', { description: 'Quantité dite, en clair (« 2 litres », « 6 », « 500 g »), sinon null. Courses et manques.' }),
    packages: nullable('integer', { minimum: 1, maximum: LIMITS.packagesMax, description: 'Nombre de paquets ou d’unités à acheter (défaut 1). Courses.' }),
    quantity: nullable('number', { minimum: 0, description: 'Quantité au placard (nombre), sinon null. Placard.' }),
    unit: nullable('string', { enum: [...UNIT_CODES, null], description: 'Unité de la quantité au placard (piece, g, kg, ml, l…), sinon null. Placard.' }),
    location: nullable('string', { enum: [...PANTRY_LOCATIONS, null], description: 'Où le produit est rangé : frigo, congelateur ou placard. Placard.' }),
    expiryDate: dateField('Date limite (DLC ou DDM) du produit, sinon null. Placard.'),
    expiryKind: nullable('string', { enum: ['dlc', 'ddm', null], description: 'dlc (« à consommer jusqu’au ») ou ddm (« de préférence avant »). Placard.' }),
  },
  required: ['label'],
};

const voiceActionJsonSchema: JsonSchema = {
  type: 'object',
  properties: {
    type: { type: 'string', enum: [...VOICE_ACTION_TYPES], description: "Type d'action." },
    items: { type: 'array', maxItems: LIMITS.itemsMax, items: voiceItemJsonSchema, description: 'Articles : add_shopping_items, report_missing, add_pantry_items.' },
    personIds: { type: 'array', items: { type: 'string' }, description: 'Identifiants des personnes concernées, pris dans la liste du foyer : set_absence.' },
    personNames: { type: 'array', items: { type: 'string' }, description: 'Prénoms des personnes concernées : set_absence.' },
    personId: nullable('string', { description: 'Identifiant de la personne concernée par le fait retenu : add_memory_fact.' }),
    personName: nullable('string', { description: 'Prénom de la personne concernée par le fait retenu : add_memory_fact.' }),
    startDate: dateField('Premier jour de l’absence : set_absence.'),
    endDate: dateField('Dernier jour de l’absence (égal à startDate pour un seul jour) : set_absence.'),
    slots: { type: 'array', items: { type: 'string', enum: [...SLOTS] }, description: 'Créneaux concernés par l’absence (tous pour une journée entière) : set_absence.' },
    note: nullable('string', { description: 'Précision courte sur l’absence (« cantine », « chez mamie »), sinon null.' }),
    draft: { ...recipeDraftJsonSchema, description: 'Fiche recette complète : add_recipe uniquement.' },
    text: nullable('string', { description: 'add_memory_fact : fait à retenir (phrase autonome) ; answer : réponse à la question.' }),
    category: nullable('string', { enum: [...MEMORY_CATEGORIES, null], description: 'Catégorie du fait retenu : add_memory_fact.' }),
    date: dateField('Jour du repas concerné : skip_meal, mark_cooked, swap_meal, feedback.'),
    slot: nullable('string', { enum: [...SLOTS, null], description: 'Créneau du repas concerné : skip_meal, mark_cooked, swap_meal, feedback.' }),
    mealId: nullable('string', { description: 'Identifiant du repas, pris dans la liste des repas planifiés, sinon null.' }),
    reason: nullable('string', { description: 'Raison donnée pour le repas non cuisiné : skip_meal.' }),
    skipAction: nullable('string', { enum: ['postpone', 'cancel', null], description: 'skip_meal : postpone si le repas est décalé, cancel sinon.' }),
    targetDate: dateField('Nouveau jour du repas décalé : skip_meal (postpone).'),
    targetSlot: nullable('string', { enum: [...SLOTS, null], description: 'Nouveau créneau du repas décalé (même créneau si non précisé) : skip_meal (postpone).' }),
    mode: nullable('string', { enum: [...SWAP_MODES, null], description: 'swap_meal : other, cheaper (moins cher), faster (plus rapide), healthier (plus sain), use_expiring (utiliser ce qui périme).' }),
    instructions: nullable('string', { description: 'Consignes : swap_meal, generate_week.' }),
    weeklyBudgetEuros: nullable('number', { minimum: 0, maximum: LIMITS.budgetCentsMax / 100, description: 'Budget courses hebdomadaire en euros : set_budget.' }),
    weekStart: dateField('Lundi de la semaine à générer : generate_week.'),
    rating: nullable('integer', { minimum: 1, maximum: 4, description: 'feedback : 1 pas aimé, 2 moyen, 3 bien aimé, 4 adoré / à refaire souvent.' }),
    comment: nullable('string', { description: 'Commentaire de l’avis : feedback.' }),
  },
  required: ['type'],
};

/** Sortie structurée demandée à Gemini pour /voice/interpret. */
export const voiceInterpretationJsonSchema: JsonSchema = {
  type: 'object',
  properties: {
    transcript: { type: 'string', description: 'Transcription fidèle de la commande (texte tapé recopié tel quel).' },
    reply: { type: 'string', description: 'Phrase courte en français résumant ce qui a été compris (ou la réponse à la question).' },
    actions: { type: 'array', maxItems: LIMITS.actionsMax, items: voiceActionJsonSchema },
  },
  required: ['transcript', 'reply', 'actions'],
};

// =============================================================================
// Actions normalisées (zod)
// =============================================================================

export const zIsoDay = z.string().refine((s) => isIsoDate(s), 'date attendue au format AAAA-MM-JJ');
const zUuidLike = z.string().uuid();
const zSlot = z.enum(SLOTS);
const zText = (max: number) => z.string().trim().min(1).max(max);
const zOptText = (max: number) => z.string().trim().max(max).nullable().optional();

const zShoppingItem = z.object({
  label: zText(LIMITS.labelMax),
  quantityText: zOptText(LIMITS.quantityTextMax),
  packages: z.number().int().min(1).max(LIMITS.packagesMax).optional(),
  productId: z.number().int().positive().nullable().optional(),
  product: z.unknown().optional(),
});

const zPantryItem = z.object({
  label: zText(LIMITS.labelMax),
  productId: z.number().int().positive().nullable().optional(),
  quantity: z.number().positive().max(100_000).nullable().optional(),
  unit: z.enum(UNIT_CODES).nullable().optional(),
  location: z.enum(PANTRY_LOCATIONS).optional(),
  expiryDate: zIsoDay.nullable().optional(),
  expiryKind: z.enum(['dlc', 'ddm']).nullable().optional(),
  addedVia: z.enum(['manual', 'voice', 'skipped_meal', 'shopping']).optional(),
});

const zMealRef = z.unknown().optional();

export const VoiceActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('add_shopping_items'), items: z.array(zShoppingItem).min(1).max(LIMITS.itemsMax) }),
  z.object({ type: z.literal('report_missing'), items: z.array(zShoppingItem).min(1).max(LIMITS.itemsMax), mealId: zUuidLike.nullable().optional(), meal: zMealRef }),
  z.object({
    type: z.literal('set_absence'),
    personIds: z.array(zUuidLike).max(30),
    personNames: z.array(z.string().max(60)).max(30),
    startDate: zIsoDay,
    endDate: zIsoDay,
    slots: z.array(zSlot).min(1).max(3),
    note: zOptText(LIMITS.noteMax),
  }),
  z.object({ type: z.literal('add_recipe'), draft: z.object({ title: z.string().min(1) }).passthrough() }),
  z.object({
    type: z.literal('add_memory_fact'),
    text: zText(LIMITS.factMax),
    personId: zUuidLike.nullable().optional(),
    personName: zOptText(60),
    category: z.enum(MEMORY_CATEGORIES),
  }),
  z.object({ type: z.literal('add_pantry_items'), items: z.array(zPantryItem).min(1).max(LIMITS.itemsMax) }),
  z.object({
    type: z.literal('skip_meal'),
    date: zIsoDay,
    slot: zSlot,
    mealId: zUuidLike.nullable().optional(),
    reason: zOptText(LIMITS.noteMax),
    action: z.enum(['postpone', 'cancel']),
    targetDate: zIsoDay.nullable().optional(),
    targetSlot: zSlot.nullable().optional(),
    meal: zMealRef,
    targetMeal: zMealRef,
  }),
  z.object({ type: z.literal('mark_cooked'), date: zIsoDay, slot: zSlot, mealId: zUuidLike.nullable().optional(), meal: zMealRef }),
  z.object({
    type: z.literal('swap_meal'),
    date: zIsoDay,
    slot: zSlot,
    mealId: zUuidLike.nullable().optional(),
    mode: z.enum(SWAP_MODES),
    instructions: zOptText(LIMITS.instructionsMax),
    meal: zMealRef,
  }),
  z.object({ type: z.literal('set_budget'), weeklyBudgetCents: z.number().int().min(0).max(LIMITS.budgetCentsMax) }),
  z.object({ type: z.literal('generate_week'), weekStart: zIsoDay, instructions: zOptText(LIMITS.instructionsMax) }),
  z.object({
    type: z.literal('feedback'),
    date: zIsoDay,
    slot: zSlot,
    mealId: zUuidLike.nullable().optional(),
    rating: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
    comment: zOptText(LIMITS.commentMax),
    meal: zMealRef,
  }),
  z.object({ type: z.literal('answer'), text: zText(LIMITS.answerMax) }),
]);

// =============================================================================
// Requêtes
// =============================================================================

/** Contexte client : champs invalides ignorés (jamais d'erreur pour un contexte mal formé). */
export const VoiceContextSchema = z
  .object({
    page: z.string().trim().max(40).optional().catch(undefined),
    weekStart: zIsoDay.optional().catch(undefined),
    mealId: zUuidLike.optional().catch(undefined),
    recipeId: zUuidLike.optional().catch(undefined),
    today: zIsoDay.optional().catch(undefined),
  })
  .partial()
  .catch({});

export const InterpretBodySchema = z.object({
  text: z
    .string({ required_error: 'texte de la commande attendu', invalid_type_error: 'texte attendu' })
    .trim()
    .min(1, 'texte de la commande attendu')
    .max(LIMITS.textMax, `texte trop long (${LIMITS.textMax} caractères au maximum)`),
  context: z.unknown().optional(),
});

export const ConfirmBodySchema = z.object({
  voiceLogId: zUuidLike,
  status: z.enum(['confirmed', 'rejected']),
  actions: z
    .array(z.object({ type: z.enum(VOICE_ACTION_TYPES) }).passthrough())
    .max(LIMITS.actionsMax * 2)
    .optional(),
});
