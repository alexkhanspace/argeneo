import type { IngredientInput, MealSlot, Nutrition, RecipeCourse, RecipeDraft, RecipeOrigin, RecipeStep, UnitCode, Uuid } from '@shared/api-types';
import type { Queryable } from '../../db/pool';
import { ALLERGEN_CODES, COURSE_CODES, DIET_FLAG_CODES, DIETS, UNITS } from '../../domain/reference';
import { parseFrNumber } from '../../domain/units';
import { HttpError, geminiUnavailable } from '../../lib/errors';
import { audioPart, getGemini, type GeminiClient, type GeminiPart, type JsonSchema } from '../../services/gemini';
import { buildHouseholdContext, contextToPrompt } from '../../services/gemini/context';
import { loadPromoOffers, offerMatchesKey, offerPromptLine, promptOffers, type PromoOffer } from '../catalog/deals';
import { parseRecipeTextFallback } from './fallback';
import {
  exclusionsFor,
  gramsPerPieceFor,
  guessCourse,
  guessEmoji,
  inferMarkers,
  isCompatible,
  isPackagingUnit,
  isPantryStapleKey,
  keyOf,
  normalizeMarkers,
  normalizeUnitLoose,
  normName,
  parseIngredientText,
  tidyName,
} from './ingredients';
import { RECIPE_LIMITS, RecipeInputSchema } from './schemas';

/**
 * Brouillons de recettes produits par Gemini (dictée, texte libre, suggestions).
 * EXPORTS réutilisables (assistant vocal…) :
 *   - recipeDraftJsonSchema : JSON Schema d'un RecipeDraft (sortie structurée Gemini) ;
 *   - parseRecipeDraft(value, opts?) : validation/normalisation tolérante -> RecipeDraft
 *     (lève si la sortie est inexploitable, ce qui déclenche le réessai de generateJson) ;
 *   - RECIPE_DRAFT_GUIDE : consignes de remplissage à insérer dans un prompt.
 */

const UNIT_CODES = UNITS.map((u) => u.code);
const MEAL_SLOTS: MealSlot[] = ['breakfast', 'lunch', 'dinner'];

// =============================================================================
// JSON Schema
// =============================================================================

const nullable = (type: string, extra: Record<string, unknown> = {}) => ({ type: [type, 'null'], ...extra });

const ingredientJsonSchema: JsonSchema = {
  type: 'object',
  properties: {
    name: { type: 'string', description: "Nom simple de l'ingrédient, sans quantité ni unité (« pommes de terre », « crème fraîche épaisse »)." },
    quantity: nullable('number', { description: 'Quantité pour le nombre de portions de la recette (nombre décimal).', minimum: 0 }),
    unit: nullable('string', { enum: [...UNIT_CODES, null], description: 'Code d’unité ; null pour un ingrédient compté sans unité (2 oignons -> piece).' }),
    gramsPerPiece: nullable('number', { description: 'Poids moyen d’une pièce en grammes pour les ingrédients comptés (œuf 60, oignon 100…), sinon null.', minimum: 0 }),
    optional: { type: 'boolean', description: 'Ingrédient facultatif.' },
    pantryStaple: { type: 'boolean', description: 'Produit de base toujours présent (sel, poivre, huile, vinaigre, épices, herbes sèches).' },
    note: nullable('string', { description: 'Précision courte (« émincé », « à température ambiante »), sinon null.' }),
  },
  required: ['name', 'quantity', 'unit', 'gramsPerPiece', 'optional', 'pantryStaple', 'note'],
};

/** JSON Schema d'un RecipeDraft (sortie structurée de Gemini). */
export const recipeDraftJsonSchema: JsonSchema = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'Titre court du plat, majuscule initiale uniquement.', maxLength: RECIPE_LIMITS.titleMax },
    emoji: { type: 'string', description: 'Un seul emoji représentant le plat.' },
    description: nullable('string', { description: 'Une phrase appétissante décrivant le plat, sinon null.' }),
    servings: { type: 'integer', minimum: 1, maximum: RECIPE_LIMITS.servingsMax, description: 'Nombre de portions.' },
    prepMinutes: nullable('integer', { minimum: 0, maximum: RECIPE_LIMITS.minutesMax, description: 'Temps de préparation active (minutes).' }),
    cookMinutes: nullable('integer', { minimum: 0, maximum: RECIPE_LIMITS.minutesMax, description: 'Temps de cuisson (minutes).' }),
    difficulty: nullable('integer', { minimum: 1, maximum: 3, description: '1 facile, 2 moyen, 3 difficile.' }),
    course: { type: 'string', enum: COURSE_CODES, description: 'Type de plat.' },
    mealSlots: { type: 'array', items: { type: 'string', enum: MEAL_SLOTS }, description: 'Repas où le plat convient.' },
    tags: { type: 'array', items: { type: 'string' }, maxItems: 8, description: 'Mots-clés en minuscules.' },
    cuisine: nullable('string', { description: 'Cuisine (française, italienne…), sinon null.' }),
    steps: {
      type: 'array',
      maxItems: RECIPE_LIMITS.stepsMax,
      items: {
        type: 'object',
        properties: {
          text: { type: 'string', description: "Étape à l'impératif." },
          minutes: nullable('integer', { minimum: 0, description: "Durée de l'étape si elle est connue." }),
        },
        required: ['text', 'minutes'],
      },
    },
    allergens: { type: 'array', items: { type: 'string', enum: ALLERGEN_CODES }, description: 'Allergènes UE présents.' },
    dietFlags: { type: 'array', items: { type: 'string', enum: DIET_FLAG_CODES }, description: 'Marqueurs de régime.' },
    nutritionPerServing: nullable('object', {
      properties: {
        kcal: { type: 'number' },
        proteins: { type: 'number' },
        carbs: { type: 'number' },
        fat: { type: 'number' },
      },
      description: 'Apports estimés par portion (kcal, grammes de protéines, glucides, lipides).',
    }),
    ingredients: { type: 'array', maxItems: RECIPE_LIMITS.ingredientsMax, items: ingredientJsonSchema },
    assumptions: { type: 'array', items: { type: 'string' }, description: 'Hypothèses faites et points à vérifier.' },
    transcript: { type: 'string', description: 'Transcription fidèle de la dictée (uniquement pour un enregistrement audio).' },
  },
  required: ['title', 'emoji', 'servings', 'prepMinutes', 'cookMinutes', 'difficulty', 'course', 'tags', 'steps', 'allergens', 'dietFlags', 'ingredients', 'assumptions'],
};

const UNIT_HELP = 'g, kg, ml, cl, l, piece (pièce), cas (cuillère à soupe), cac (cuillère à café), pincee, gousse, tranche, botte, sachet, boite, pot, verre, bol, brin, feuille, filet, noix (de beurre), poignee';

/** Consignes de remplissage d'un RecipeDraft (à insérer dans un prompt). */
export const RECIPE_DRAFT_GUIDE = `Règles pour la fiche recette (en français) :
- title : nom court et naturel du plat (sans « recette de »), majuscule initiale seulement ; emoji : un seul emoji représentatif.
- servings : nombre de portions annoncé ; à défaut 4 (signale-le dans assumptions).
- ingredients : un élément par ingrédient. name = nom simple sans quantité (« pommes de terre », « crème fraîche épaisse », « lardons fumés ») ; quantity = nombre pour le nombre de portions ; unit = un code parmi : ${UNIT_HELP}. Solides pesés en g ou kg, liquides en ml, cl ou l, ce qui se compte en piece (œufs, oignons, citrons…).
- Si la quantité n'est pas dite, propose une quantité raisonnable pour le nombre de portions et note-le dans assumptions (« Quantité de crème estimée à 20 cl »).
- gramsPerPiece : pour un ingrédient compté (piece, gousse, tranche…), poids moyen d'une pièce en grammes (œuf 60, oignon 100, gousse d'ail 5, tranche de jambon 45) ; sinon null.
- pantryStaple : true pour les produits de base qu'on a toujours (sel, poivre, huile, vinaigre, épices, herbes sèches, levure chimique), sinon false. optional : true si l'ingrédient est facultatif.
- steps : étapes courtes à l'impératif, dans l'ordre, une action principale par étape, minutes si une durée est indiquée.
- prepMinutes (préparation active) et cookMinutes (cuisson) : estime-les s'ils ne sont pas dits et note-le dans assumptions. difficulty : 1 facile, 2 moyen, 3 difficile.
- course : main (plat), starter (entrée), soup (soupe), salad (salade), side (accompagnement), dessert, breakfast (petit-déjeuner), snack (goûter). mealSlots : breakfast, lunch, dinner selon le moment où l'on mange ce plat.
- tags : 2 à 5 mots-clés en minuscules (rapide, enfants, batch cooking, hiver, été, végétarien, économique, four, plat unique…).
- allergens : codes des allergènes UE réellement présents : gluten, crustaces, oeufs, poissons, arachides, soja, lait, fruits_a_coque, celeri, moutarde, sesame, sulfites, lupin, mollusques.
- dietFlags : porc, boeuf (bœuf et veau), volaille, agneau, viande (dès qu'il y a de la viande), poisson, fruits_de_mer, oeuf, laitier, gluten, alcool, miel.
- nutritionPerServing : estimation par portion (kcal, protéines, glucides, lipides en grammes).
- assumptions : hypothèses faites et points à vérifier, en phrases courtes ; liste vide si tout a été dit.
- N'invente pas d'ingrédients qui n'ont pas été évoqués, sauf l'évidence (eau, sel, poivre), et signale-le.`;

// =============================================================================
// Validation tolérante
// =============================================================================

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

function str(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const s = v.replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
}

function num(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const n = parseFrNumber(v);
    return n != null && Number.isFinite(n) ? n : null;
  }
  return null;
}

function intIn(v: unknown, min: number, max: number): number | null {
  const n = num(v);
  if (n == null) return null;
  const r = Math.round(n);
  return r < min || r > max ? null : r;
}

function bool(v: unknown): boolean {
  return v === true || v === 'true' || v === 1;
}

function cleanIngredient(v: unknown): IngredientInput | null {
  if (typeof v === 'string') {
    const p = parseIngredientText(v);
    if (!p.name || !keyOf(p.name)) return null;
    const key = keyOf(p.name);
    return {
      name: p.name.slice(0, 120),
      quantity: p.quantity,
      unit: p.unit,
      gramsPerPiece: isPackagingUnit(p.unit) ? null : gramsPerPieceFor(key),
      optional: false,
      pantryStaple: isPantryStapleKey(key),
      note: p.note,
    };
  }
  if (!isObj(v)) return null;
  let name = str(v.name, 120);
  if (!name) return null;
  let quantity = num(v.quantity);
  if (quantity != null && (quantity <= 0 || quantity > 100_000)) quantity = null;
  let unit: UnitCode | null = typeof v.unit === 'string' ? normalizeUnitLoose(v.unit) : null;
  let note = str(v.note, 200);
  // Nom contenant encore la quantité (« 200 g de penne »)
  if (quantity == null && unit == null) {
    const p = parseIngredientText(name);
    if (p.quantity != null && p.name) {
      name = p.name.slice(0, 120);
      quantity = p.quantity;
      unit = p.unit;
      note = note ?? p.note;
    }
  }
  name = tidyName(name);
  const key = keyOf(name);
  if (!key) return null;
  let gramsPerPiece = num(v.gramsPerPiece);
  if (gramsPerPiece != null && (gramsPerPiece <= 0 || gramsPerPiece > 10_000)) gramsPerPiece = null;
  return {
    name,
    quantity: quantity == null ? null : Math.round(quantity * 1000) / 1000,
    unit,
    gramsPerPiece: gramsPerPiece ?? (isPackagingUnit(unit) ? null : gramsPerPieceFor(key)),
    optional: bool(v.optional),
    pantryStaple: typeof v.pantryStaple === 'boolean' ? v.pantryStaple : isPantryStapleKey(key),
    note,
  };
}

function cleanSteps(v: unknown): RecipeStep[] {
  if (!Array.isArray(v)) return [];
  const out: RecipeStep[] = [];
  for (const s of v) {
    const text = typeof s === 'string' ? str(s, 2000) : isObj(s) ? str(s.text, 2000) : null;
    if (!text) continue;
    const minutes = isObj(s) ? intIn(s.minutes, 0, RECIPE_LIMITS.minutesMax) : null;
    out.push(minutes != null ? { text, minutes } : { text });
    if (out.length >= RECIPE_LIMITS.stepsMax) break;
  }
  return out;
}

function cleanNutrition(v: unknown): Nutrition | null {
  if (!isObj(v)) return null;
  const out: Nutrition = {};
  for (const k of ['kcal', 'fat', 'saturatedFat', 'carbs', 'sugars', 'fiber', 'proteins', 'salt'] as const) {
    const n = num(v[k]);
    if (n != null && n >= 0 && n <= (k === 'kcal' ? 10_000 : 1000)) out[k] = Math.round(n * 10) / 10;
  }
  return Object.keys(out).length ? out : null;
}

function cleanStrings(v: unknown, maxItems: number, maxLen: number, lower = false): string[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of v) {
    let s = str(x, maxLen);
    if (!s) continue;
    if (lower) s = s.toLocaleLowerCase('fr-FR');
    const k = normName(s);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
    if (out.length >= maxItems) break;
  }
  return out;
}

/**
 * Valide et normalise un brouillon de recette (sortie Gemini ou autre) : unités
 * normalisées, quantités et durées bornées, codes inconnus retirés, allergènes et
 * marqueurs complétés d'après les ingrédients. Lève une erreur si le brouillon est
 * inexploitable (pas de titre, ni ingrédient ni étape).
 */
export function parseRecipeDraft(value: unknown, opts: { origin?: RecipeOrigin; requireComplete?: boolean } = {}): RecipeDraft {
  const v = isObj(value) && isObj(value.recipe) && !value.title ? value.recipe : value;
  if (!isObj(v)) throw new Error('brouillon de recette attendu (objet JSON)');
  const title = str(v.title, RECIPE_LIMITS.titleMax);
  if (!title) throw new Error('title : titre de la recette manquant');
  if (!Array.isArray(v.ingredients)) throw new Error('ingredients : tableau attendu');
  const ingredients = v.ingredients
    .map(cleanIngredient)
    .filter((i): i is IngredientInput => i != null)
    .slice(0, RECIPE_LIMITS.ingredientsMax);
  const steps = cleanSteps(v.steps);
  if (!ingredients.length && !steps.length) throw new Error('ingredients/steps : aucun ingrédient ni étape exploitable');
  if (opts.requireComplete && (ingredients.length < 2 || !steps.length)) throw new Error('recette incomplète : au moins 2 ingrédients et 1 étape attendus');

  const keys = ingredients.map((i) => keyOf(i.name));
  const inferred = inferMarkers(keys);
  const declaredAllergens = Array.isArray(v.allergens) ? v.allergens.filter((a): a is string => typeof a === 'string' && (ALLERGEN_CODES as string[]).includes(a)) : [];
  const declaredFlags = Array.isArray(v.dietFlags) ? v.dietFlags.filter((f): f is string => typeof f === 'string' && (DIET_FLAG_CODES as string[]).includes(f)) : [];
  const markers = normalizeMarkers([...declaredAllergens, ...inferred.allergens], [...declaredFlags, ...inferred.dietFlags]);

  const course = typeof v.course === 'string' && (COURSE_CODES as string[]).includes(v.course) ? (v.course as RecipeCourse) : guessCourse(title);
  const slots = Array.isArray(v.mealSlots) ? [...new Set(v.mealSlots.filter((s): s is MealSlot => MEAL_SLOTS.includes(s as MealSlot)))] : [];
  const emojiRaw = str(v.emoji, 16);
  const draft: RecipeDraft = {
    title: title.charAt(0).toLocaleUpperCase('fr-FR') + title.slice(1),
    description: str(v.description, 2000),
    emoji: emojiRaw && !/[a-z0-9]/i.test(emojiRaw) ? emojiRaw : guessEmoji(title, keys),
    servings: intIn(v.servings, 1, RECIPE_LIMITS.servingsMax) ?? 4,
    prepMinutes: intIn(v.prepMinutes, 0, RECIPE_LIMITS.minutesMax),
    cookMinutes: intIn(v.cookMinutes, 0, RECIPE_LIMITS.minutesMax),
    difficulty: (intIn(v.difficulty, 1, 3) as 1 | 2 | 3 | null) ?? null,
    course,
    mealSlots: slots.length ? slots : course === 'breakfast' ? ['breakfast'] : ['lunch', 'dinner'],
    tags: cleanStrings(v.tags, 8, RECIPE_LIMITS.tagMax, true),
    cuisine: str(v.cuisine, 60),
    steps,
    allergens: markers.allergens,
    dietFlags: markers.dietFlags,
    origin: opts.origin ?? 'family',
    sourceNote: str(v.sourceNote, 500),
    nutritionPerServing: cleanNutrition(v.nutritionPerServing),
    ingredients,
    assumptions: cleanStrings(v.assumptions, 20, 300),
  };
  const transcript = str(v.transcript, 20_000);
  if (transcript) draft.transcript = transcript;
  // Garantie : le brouillon est enregistrable tel quel (POST /recipes).
  const check = RecipeInputSchema.safeParse(draft);
  if (!check.success) {
    const issue = check.error.issues[0];
    throw new Error(`brouillon invalide (${issue.path.join('.') || 'recette'} : ${issue.message})`);
  }
  return draft;
}

// =============================================================================
// POST /recipes/parse
// =============================================================================

const PARSE_SYSTEM = `Tu es l'assistant culinaire de Kourses, une application familiale française de menus et de courses.
On te donne une recette écrite ou dictée (souvent orale, approximative, avec des hésitations). Transforme-la en fiche recette structurée, fidèle à ce qui a été dit, en français soigné.
${RECIPE_DRAFT_GUIDE}`;

export interface ParseInput {
  text?: string | null;
  audio?: { data: Buffer; mimeType: string } | null;
}

/**
 * Structure une recette (texte ou dictée audio) avec Gemini. Sans Gemini (ou en cas
 * d'échec) : analyse de repli pour du texte, 503 `gemini_unavailable` pour de l'audio.
 */
export async function parseRecipeInput(input: ParseInput, opts: { gemini?: GeminiClient } = {}): Promise<RecipeDraft> {
  const gemini = opts.gemini ?? getGemini();
  const text = input.text?.trim() || null;
  if (input.audio) {
    if (!gemini.configured) throw geminiUnavailable("L'assistant IA n'est pas configuré (clé GEMINI_API_KEY absente)\u00a0: la dictée n'est pas disponible, saisissez la recette au clavier.");
    const parts: GeminiPart[] = [
      {
        text: `Voici l'enregistrement audio d'une recette dictée par un membre du foyer. Transcris-la fidèlement dans « transcript », puis remplis la fiche.${text ? `\nPrécisions écrites : ${text}` : ''}`,
      },
      audioPart(input.audio.data, input.audio.mimeType),
    ];
    const draft = await gemini.generateJson({
      label: 'recipe.parse',
      system: PARSE_SYSTEM,
      parts,
      schema: recipeDraftJsonSchema,
      validate: (v) => parseRecipeDraft(v, { origin: 'family' }),
    });
    return { ...draft, sourceNote: draft.sourceNote ?? 'Dictée au micro' };
  }
  if (!text) throw new HttpError(400, 'validation', 'Texte ou enregistrement audio de la recette attendu.');
  if (!gemini.configured) {
    return parseRecipeTextFallback(text, "Assistant IA non configuré\u00a0: analyse simplifiée du texte, vérifiez chaque champ.");
  }
  try {
    return await gemini.generateJson({
      label: 'recipe.parse',
      system: PARSE_SYSTEM,
      parts: `Recette à structurer :\n"""\n${text}\n"""`,
      schema: recipeDraftJsonSchema,
      validate: (v) => parseRecipeDraft(v, { origin: 'family' }),
    });
  } catch (err) {
    if (err instanceof HttpError && err.code === 'gemini_unavailable') {
      return parseRecipeTextFallback(text, "L'assistant IA n'a pas répondu\u00a0: analyse simplifiée du texte, vérifiez chaque champ.");
    }
    throw err;
  }
}

// =============================================================================
// POST /recipes/suggest
// =============================================================================

function seasonFr(isoDate: string): string {
  const month = Number(isoDate.slice(5, 7));
  if (month === 12 || month <= 2) return 'hiver';
  if (month <= 5) return 'printemps';
  if (month <= 8) return 'été';
  return 'automne';
}

const BUDGET_HINT: Record<string, string> = {
  economique: 'budget serré : ingrédients simples et peu chers',
  equilibre: 'budget équilibré',
  confort: 'budget confortable',
};

const SUGGEST_SYSTEM = `Tu es le cuisinier de Kourses, une application familiale française. Tu proposes de nouvelles idées de recettes adaptées au foyer : réalistes, faites maison, avec des ingrédients qu'on trouve dans un supermarché Leclerc, des quantités justes et des étapes claires.
Les allergies sont des exclusions strictes : aucune recette proposée ne doit contenir un allergène d'une personne du foyer. Respecte les régimes déclarés et évite ce que les personnes n'aiment pas.
${RECIPE_DRAFT_GUIDE}`;

/** Promotions listées dans le prompt des idées « avec les promos ». */
const MAX_SUGGEST_PROMOS = 30;

/** Produits en promotion utilisés par un brouillon (ingrédients équivalents), les plus remisés d'abord. */
export function promosUsedBy(draft: RecipeDraft, offers: readonly PromoOffer[]): PromoOffer[] {
  const used = new Set<PromoOffer>();
  for (const ing of draft.ingredients ?? []) {
    const key = keyOf(ing.name ?? '');
    if (!key) continue;
    for (const o of offers) if (offerMatchesKey(o, { key, linked: null })) used.add(o);
  }
  return [...used].sort((a, b) => b.pct - a.pct || a.product.id - b.product.id);
}

/**
 * Nouvelles idées de recettes adaptées au foyer (Gemini) ; évite les recettes déjà
 * connues et exclut toute idée contenant un allergène d'une personne active. 503 sans Gemini.
 * `usePromos` : le prompt reçoit les promotions alimentaires actives (libellé, prix, remise, fin) et
 * les idées doivent les utiliser ; `assumptions` dit lesquelles (complété d'après les ingrédients).
 */
export async function suggestRecipes(
  db: Queryable,
  householdId: Uuid,
  req: { count?: number; instructions?: string; usePromos?: boolean },
  opts: { gemini?: GeminiClient } = {},
): Promise<RecipeDraft[]> {
  const gemini = opts.gemini ?? getGemini();
  if (!gemini.configured) throw geminiUnavailable("L'assistant IA n'est pas configuré (clé GEMINI_API_KEY absente)\u00a0: les suggestions de recettes ne sont pas disponibles.");
  const count = Math.min(6, Math.max(1, req.count ?? 3));
  const ctx = await buildHouseholdContext(db, householdId);
  const known = await db.many<{ title: string }>(
    'SELECT title FROM recipes WHERE household_id = $1 AND NOT archived ORDER BY updated_at DESC LIMIT 150',
    [householdId],
  );
  const persons = await db.many<{ allergens: string[]; diets: string[] }>('SELECT allergens, diets FROM persons WHERE household_id = $1 AND is_active', [
    householdId,
  ]);
  // Allergies : exclusion stricte. Régimes : seulement les marqueurs exclus pour TOUT le foyer.
  const allergyEx = exclusionsFor(persons.map((p) => ({ allergens: p.allergens, diets: [] })));
  const dietMap = new Map(DIETS.map((d) => [d.code as string, new Set<string>(d.excludes)]));
  const sharedFlags = persons.length
    ? DIET_FLAG_CODES.filter((f) => persons.every((p) => p.diets.some((d) => dietMap.get(d)?.has(f))))
    : [];
  const exclusions = { allergens: allergyEx.allergens, flags: [...new Set([...allergyEx.flags, ...sharedFlags])] };
  const promos = req.usePromos ? promptOffers({ offers: await loadPromoOffers(db, householdId), matches: new Map() }, MAX_SUGGEST_PROMOS, exclusions) : [];
  const promoLines = req.usePromos
    ? promos.length
      ? [
          '# Promotions alimentaires de la semaine (Leclerc)',
          ...promos.map((o) => offerPromptLine(o)),
          'Chaque idée doit utiliser au moins un de ces produits en promotion (plusieurs si possible) pour faire des économies ; la première hypothèse (assumptions) dit quels produits en promotion sont utilisés et ce que cela fait gagner.',
        ]
      : ['Aucune promotion alimentaire en cours cette semaine : propose des recettes particulièrement économiques et dis-le dans assumptions.']
    : [];

  const lines = [
    contextToPrompt(ctx),
    `Saison : ${seasonFr(ctx.today)}.`,
    ctx.settings.budgetLevel ? `Niveau de budget : ${BUDGET_HINT[ctx.settings.budgetLevel] ?? ctx.settings.budgetLevel}.` : null,
    known.length ? `Recettes déjà connues du foyer (ne pas les reproposer, ni de variante trop proche) : ${known.map((k) => k.title).join(' ; ')}.` : null,
    req.instructions ? `Demande du foyer : ${req.instructions}` : null,
    ...promoLines,
    `Propose exactement ${count} recette(s) nouvelle(s) et variée(s), pour ${Math.max(2, ctx.persons.length || 4)} portions chacune sauf demande contraire.`,
    'Renseigne assumptions avec une phrase expliquant pourquoi cette idée convient au foyer.',
  ].filter(Boolean);

  const knownNorm = new Set(known.map((k) => normName(k.title)));
  const result = await gemini.generateJson({
    label: 'recipe.suggest',
    system: SUGGEST_SYSTEM,
    parts: lines.join('\n'),
    schema: {
      type: 'object',
      properties: { recipes: { type: 'array', minItems: 1, maxItems: count, items: recipeDraftJsonSchema } },
      required: ['recipes'],
    },
    validate: (v) => {
      const list = isObj(v) && Array.isArray(v.recipes) ? v.recipes : Array.isArray(v) ? v : null;
      if (!list) throw new Error('recipes : tableau de recettes attendu');
      const drafts: RecipeDraft[] = [];
      for (const item of list) {
        try {
          drafts.push(parseRecipeDraft(item, { origin: 'gemini', requireComplete: true }));
        } catch {
          // recette inexploitable ignorée
        }
      }
      if (!drafts.length) throw new Error('recipes : aucune recette complète (au moins 2 ingrédients et 1 étape)');
      return drafts;
    },
  });
  return result
    .filter((d) => !knownNorm.has(normName(d.title)))
    .filter((d) => isCompatible({ allergens: d.allergens ?? [], dietFlags: d.dietFlags ?? [] }, exclusions))
    .slice(0, count)
    .map((d) => {
      if (!promos.length) return d;
      // Hypothèse « promotions » garantie, d'après les ingrédients de l'idée.
      const assumptions = d.assumptions ?? [];
      if (assumptions.some((a) => /promo/i.test(a))) return d;
      const used = promosUsedBy(d, promos);
      if (!used.length) return d;
      const list = used.slice(0, 3).map((o) => `${o.product.label.toLocaleLowerCase('fr-FR')} (−${Math.round(o.pct)}\u00a0%)`);
      return { ...d, assumptions: [`Profite des promotions de la semaine\u00a0: ${list.join(', ')}.`, ...assumptions] };
    });
}
