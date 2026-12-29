import type { IsoDate, MealKind, MealSlot, RecipeDraft, RecipeSummary, SwapMode } from '@shared/api-types';
import { formatEurosFr } from '../../domain/budget';
import { ALLERGENS, COURSES, DIET_FLAGS, DIETS } from '../../domain/reference';
import { addDays, dayNameFr, isIsoDate, SLOT_LABELS_FR } from '../../lib/dates';
import type { JsonSchema } from '../../services/gemini';
import { RECIPE_DRAFT_GUIDE, recipeDraftJsonSchema } from '../recipes/draft';
import { formatMinutesFr, joinFr } from './attendance';

/**
 * Prompts Gemini du module semaine (français) et schémas de réponse :
 *   - WEEK_SYSTEM + buildWeekPrompt(data) + weekResponseSchema(allowNew) + parseWeekResponse(value)
 *   - SWAP_SYSTEM + buildSwapPrompt(data) + swapResponseSchema
 * Prénoms uniquement (jamais de nom de famille, d'e-mail ni d'identifiant de compte).
 */

const NBSP = '\u00a0';
const SLOTS: MealSlot[] = ['breakfast', 'lunch', 'dinner'];
const KINDS: MealKind[] = ['recipe', 'leftovers', 'out', 'free'];

const allergenLabel = new Map(ALLERGENS.map((a) => [a.code as string, a.label.toLocaleLowerCase('fr-FR')]));
const flagLabel = new Map(DIET_FLAGS.map((f) => [f.code as string, f.label.toLocaleLowerCase('fr-FR')]));
const dietLabel = new Map(DIETS.map((d) => [d.code as string, d.label.toLocaleLowerCase('fr-FR')]));
const courseLabel = new Map(COURSES.map((c) => [c.code as string, c.label.toLocaleLowerCase('fr-FR')]));
const FREQ_LABEL: Record<string, string> = { often: 'souvent', sometimes: 'de temps en temps', rarely: 'rarement' };

/** « mardi 29 décembre ». */
export function longDayFr(date: IsoDate): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return date;
  return new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])));
}

/** « 29 décembre ». */
export function shortDayFr(date: IsoDate): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return date;
  return new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])));
}

export function mealLabelFr(date: IsoDate, slot: MealSlot): string {
  return `${dayNameFr(date)} ${SLOT_LABELS_FR[slot]}`;
}

// =============================================================================
// Génération de la semaine
// =============================================================================

export interface PromptRecipe {
  code: string;
  recipe: RecipeSummary;
  kcalPerServing?: number | null;
  /** Économie par portion grâce aux promotions de la semaine, et ingrédients concernés. */
  promo?: { perServingCents: number; items: string[] } | null;
}

export interface PromptPerson {
  firstName: string;
  allergens: string[];
  diets: string[];
  dislikes: string[];
}

export interface PromptMealToFill {
  date: IsoDate;
  slot: MealSlot;
  present: PromptPerson[];
  guests: number;
  servings: number;
  maxMinutes: number | null;
  rushed: boolean;
  /** Consignes qui s'appliquent à ce repas (« viande obligatoire ; interdit : porc »). */
  rules?: string | null;
}

export interface WeekPromptData {
  householdText: string;
  weekStart: IsoDate;
  budgetCents: number | null;
  committedCents: number;
  weekdayMaxMinutes: number | null;
  weekendMaxMinutes: number | null;
  instructions: string | null;
  permanentInstructions: string | null;
  /** Consignes comprises par Kourses (règles vérifiées après la réponse). */
  understoodInstructions?: string[];
  /** Morceaux de consignes que Kourses n'a pas su lire (à interpréter au mieux). */
  ignoredInstructions?: string[];
  newRecipesMax: number;
  plannedLeftovers: boolean;
  recipes: PromptRecipe[];
  fixed: { date: IsoDate; slot: MealSlot; title: string }[];
  toFill: PromptMealToFill[];
  expiring: { label: string; expiryDate: IsoDate | null }[];
  history: { date: IsoDate; slot: MealSlot; title: string; status: string; reason: string | null }[];
  skipStats: { isoWeekday: number; slot: MealSlot; planned: number; skipped: number }[];
  /** Mode économies : minimiser le coût de la semaine. */
  economy?: boolean;
  /** Promotions alimentaires de la semaine (lignes déjà rédigées), mode économies. */
  promos?: string[];
}

export const WEEK_SYSTEM = `Tu es le planificateur de menus de Kourses, une application familiale française de menus et de courses.
Tu composes les repas de la semaine d'un foyer à partir de SES recettes connues, de ses profils, de ses contraintes et de son budget.
Règles impératives :
1. Allergies : ne propose JAMAIS une recette contenant un allergène d'une personne présente à ce repas.
2. Régimes : respecte les régimes des présents (végétarien, sans porc, halal, sans gluten…), en t'appuyant sur les marqueurs « contient » des recettes.
3. Priorité aux recettes connues du foyer (code R…), surtout celles faites souvent, favorites ou bien notées ; évite celles cuisinées ces 10 derniers jours et ne mets jamais deux fois la même recette dans la semaine (sauf « restes »).
4. Respecte le temps disponible indiqué pour chaque repas et le budget restant ; les plats longs vont plutôt le week-end.
5. Varie les protéines (volaille, bœuf, porc, poisson, végétarien) et les styles (pâtes, gratin, soupe, salade…), sans deux plats semblables d'affilée.
6. Utilise en priorité les produits du placard à consommer rapidement, le plus tôt possible dans la semaine.
7. Les jours où le foyer saute souvent le repas, propose un plat très rapide.
8. Tiens compte de ce que chacun aime ou n'aime pas et de ce que l'on sait du foyer.
9. Les consignes du foyer sont des RÈGLES (« viande à chaque repas », « poisson le vendredi », « pas de porc »…) : chaque repas doit les respecter ; un repas non conforme sera refusé et remplacé. Les consignes de la semaine priment sur les consignes permanentes, et une consigne précise (un jour, un repas) prime sur une consigne générale.
Réponds uniquement avec le JSON demandé, en français soigné.`;

function personConstraints(p: PromptPerson): string {
  const bits = [
    p.allergens.length ? `allergies${NBSP}: ${p.allergens.map((a) => allergenLabel.get(a) ?? a).join(', ')}` : null,
    p.diets.length ? `régime${NBSP}: ${p.diets.map((d) => dietLabel.get(d) ?? d).join(', ')}` : null,
    p.dislikes.length ? `n'aime pas${NBSP}: ${p.dislikes.join(', ')}` : null,
  ].filter(Boolean);
  return bits.length ? `${p.firstName} (${bits.join(' ; ')})` : p.firstName;
}

export function recipeLine(r: PromptRecipe): string {
  const s = r.recipe;
  const bits: string[] = [`${r.code} · ${s.title}`, courseLabel.get(s.course) ?? s.course];
  if (s.totalMinutes != null) bits.push(formatMinutesFr(s.totalMinutes));
  if (s.costPerServingCents != null) bits.push(`${formatEurosFr(s.costPerServingCents)}/portion`);
  if (s.mealSlots.length && s.mealSlots.length < 3) bits.push(`pour ${s.mealSlots.map((x) => SLOT_LABELS_FR[x]).join('/')}`);
  if (s.tags.length) bits.push(`tags${NBSP}: ${s.tags.slice(0, 6).join(', ')}`);
  if (s.allergens.length) bits.push(`allergènes${NBSP}: ${s.allergens.map((a) => allergenLabel.get(a) ?? a).join(', ')}`);
  const flags = s.dietFlags.filter((f) => !(f === 'viande' && s.dietFlags.some((x) => ['porc', 'boeuf', 'volaille', 'agneau'].includes(x))));
  if (flags.length) bits.push(`contient${NBSP}: ${flags.map((f) => flagLabel.get(f) ?? f).join(', ')}`);
  if (r.kcalPerServing) bits.push(`${Math.round(r.kcalPerServing)}${NBSP}kcal/portion`);
  if (r.promo && r.promo.perServingCents > 0) {
    bits.push(`en promo cette semaine${NBSP}: −${formatEurosFr(r.promo.perServingCents)}/portion${r.promo.items.length ? ` (${r.promo.items.slice(0, 3).join(', ')})` : ''}`);
  }
  if (s.frequency) bits.push(`faite ${FREQ_LABEL[s.frequency]}`);
  if (s.isFavorite) bits.push('favori');
  if (s.avgRating != null) bits.push(`note ${String(s.avgRating).replace('.', ',')}/4`);
  if (s.timesCooked > 0) bits.push(`cuisinée ${s.timesCooked} fois${s.lastCookedAt ? `, dernière le ${shortDayFr(s.lastCookedAt)}` : ''}`);
  else bits.push('jamais cuisinée');
  return `- ${bits.join(' · ')}`;
}

const WEEKDAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];

export function buildWeekPrompt(d: WeekPromptData): string {
  const L: string[] = [];
  L.push('# Foyer');
  L.push(d.householdText);
  L.push('');
  L.push(`# Semaine du ${longDayFr(d.weekStart)} au ${longDayFr(addDays(d.weekStart, 6))}`);
  if (d.budgetCents != null) {
    const left = d.budgetCents - d.committedCents;
    L.push(
      `Budget de la semaine${NBSP}: ${formatEurosFr(d.budgetCents)} ; déjà engagé par les repas fixés${NBSP}: ${formatEurosFr(d.committedCents)} ; reste${NBSP}: ${formatEurosFr(Math.max(0, left))} pour ${d.toFill.length} repas.`,
    );
  } else {
    L.push('Pas de budget fixé : reste raisonnable et économique.');
  }
  const times = [
    d.weekdayMaxMinutes ? `en semaine ${formatMinutesFr(d.weekdayMaxMinutes)} maximum` : null,
    d.weekendMaxMinutes ? `le week-end ${formatMinutesFr(d.weekendMaxMinutes)} maximum` : null,
  ].filter(Boolean);
  if (times.length) L.push(`Temps de préparation + cuisson${NBSP}: ${times.join(', ')}.`);
  if (d.permanentInstructions) L.push(`Consignes permanentes du foyer${NBSP}: ${d.permanentInstructions}`);
  if (d.instructions) L.push(`Consignes pour cette semaine (prioritaires)${NBSP}: ${d.instructions}`);
  L.push('');
  if (d.understoodInstructions?.length) {
    L.push('# Consignes à respecter strictement (vérifiées après ta réponse)');
    for (const u of d.understoodInstructions) L.push(`- ${u}`);
    if (d.ignoredInstructions?.length) L.push(`À interpréter au mieux${NBSP}: ${d.ignoredInstructions.map((x) => `« ${x} »`).join(', ')}.`);
    L.push('');
  }

  if (d.economy) {
    L.push('# Mode économies (prioritaire)');
    L.push(
      'Le foyer veut dépenser le moins possible cette semaine : choisis en priorité les recettes les moins chères par portion et celles dont des ingrédients sont en promotion (indiqué « en promo cette semaine »), sans jamais répéter un plat, en gardant des repas variés et équilibrés et en respectant allergies, régimes et temps disponible.',
    );
    if (d.newRecipesMax > 0) L.push('Une nouvelle recette éventuelle doit être économique et utiliser les produits en promotion ci-dessous.');
    if (d.promos?.length) {
      L.push('');
      L.push(`# Promotions alimentaires de la semaine (${d.promos.length})`);
      L.push(...d.promos);
    }
    L.push('');
  }

  L.push(`# Recettes connues du foyer (${d.recipes.length})`);
  if (d.recipes.length) for (const r of d.recipes) L.push(recipeLine(r));
  else L.push('Aucune recette enregistrée.');
  L.push('');

  if (d.fixed.length) {
    L.push('# Repas déjà fixés (ne pas les proposer, ne pas les répéter)');
    for (const f of d.fixed) L.push(`- ${longDayFr(f.date)} ${SLOT_LABELS_FR[f.slot]}${NBSP}: ${f.title}`);
    L.push('');
  }

  L.push(`# Repas à composer (${d.toFill.length})`);
  for (const m of d.toFill) {
    const present = m.present.length ? m.present.map(personConstraints).join(', ') : 'personne du foyer';
    const bits = [
      `présents${NBSP}: ${present}${m.guests ? ` + ${m.guests} invité${m.guests > 1 ? 's' : ''}` : ''}`,
      `${String(m.servings).replace('.', ',')} portions`,
      m.maxMinutes ? `${formatMinutesFr(m.maxMinutes)} maximum` : null,
      m.rushed ? 'repas souvent sauté ce jour-là : plat très rapide' : null,
      m.rules ? `consignes${NBSP}: ${m.rules}` : null,
    ].filter(Boolean);
    L.push(`- ${m.date} (${longDayFr(m.date)}, ${SLOT_LABELS_FR[m.slot]}) slot=${m.slot}${NBSP}: ${bits.join(' ; ')}`);
  }
  L.push('');

  if (d.expiring.length) {
    L.push('# Produits du placard à consommer rapidement');
    for (const e of d.expiring) L.push(`- ${e.label}${e.expiryDate ? ` (avant le ${shortDayFr(e.expiryDate)})` : ''}`);
    L.push('');
  }

  if (d.history.length) {
    L.push('# Repas des 3 semaines précédentes (éviter de répéter les mêmes plats)');
    for (const h of d.history) {
      const st = h.status === 'cooked' ? 'cuisiné' : h.status === 'skipped' ? `pas cuisiné${h.reason ? ` (${h.reason})` : ''}` : 'prévu';
      L.push(`- ${h.date} ${SLOT_LABELS_FR[h.slot]}${NBSP}: ${h.title} — ${st}`);
    }
    L.push('');
  }

  const skipLines = d.skipStats
    .filter((s) => s.planned >= 2 && s.skipped > 0)
    .sort((a, b) => b.skipped / b.planned - a.skipped / a.planned)
    .map((s) => `- ${WEEKDAYS[s.isoWeekday - 1]} ${SLOT_LABELS_FR[s.slot]}${NBSP}: ${s.skipped} repas sur ${s.planned} non cuisinés (${Math.round((100 * s.skipped) / s.planned)}${NBSP}%)`);
  if (skipLines.length) {
    L.push('# Repas prévus mais non cuisinés ces 12 dernières semaines (proposer plus rapide ces jours-là)');
    L.push(...skipLines);
    L.push('');
  }

  L.push('# Format de réponse');
  L.push('- Un élément de « meals » par repas à composer, avec exactement la même date (AAAA-MM-JJ) et le même slot.');
  L.push('- kind "recipe" : recipeId = code R… d’une recette connue (choix privilégié).');
  if (d.newRecipesMax > 0) {
    L.push(
      `- Au plus ${d.newRecipesMax} nouvelle${d.newRecipesMax > 1 ? 's' : ''} recette${d.newRecipesMax > 1 ? 's' : ''} dans la semaine, seulement pour varier ou si aucune recette connue ne convient : recipeId null et newRecipe = fiche complète (servings 4).`,
    );
    L.push(RECIPE_DRAFT_GUIDE);
  } else {
    L.push('- Aucune nouvelle recette cette semaine : utilise uniquement les recettes connues.');
  }
  if (d.plannedLeftovers) {
    L.push('- Le foyer aime prévoir des restes : kind "leftovers" possible pour un déjeuner dont la veille au soir est un plat copieux (le dîner sera cuisiné en plus grande quantité). Au plus 3 par semaine.');
  }
  L.push('- kind "out" (repas à l’extérieur) uniquement si les consignes le demandent ; kind "free" si personne n’est présent ou si les consignes le demandent.');
  L.push('- note : courte justification facultative (« utilise la crème à consommer », « rapide pour le mercredi »…), sinon null.');
  L.push(
    d.economy
      ? '- notes : 2 à 4 phrases qui expliquent le menu au foyer (économies réalisées, promotions utilisées, équilibre, astuces).'
      : '- notes : 2 à 4 phrases qui expliquent le menu au foyer (équilibre, budget, astuces).',
  );
  return L.join('\n');
}

export function weekResponseSchema(allowNewRecipes: boolean): JsonSchema {
  const item: Record<string, unknown> = {
    type: 'object',
    properties: {
      date: { type: 'string', description: 'Date du repas au format AAAA-MM-JJ.' },
      slot: { type: 'string', enum: SLOTS },
      kind: { type: 'string', enum: KINDS },
      recipeId: { type: ['string', 'null'], description: 'Code R… d’une recette connue du foyer, sinon null.' },
      ...(allowNewRecipes ? { newRecipe: { ...recipeDraftJsonSchema, type: ['object', 'null'], description: 'Nouvelle recette (seulement si recipeId est null).' } } : {}),
      note: { type: ['string', 'null'], description: 'Courte justification, sinon null.' },
    },
    required: ['date', 'slot', 'kind', 'recipeId', ...(allowNewRecipes ? ['newRecipe'] : []), 'note'],
  };
  return {
    type: 'object',
    properties: {
      meals: { type: 'array', items: item },
      notes: { type: 'string', description: 'Explication du menu en 2 à 4 phrases, en français.' },
    },
    required: ['meals', 'notes'],
  };
}

export interface GeminiPlannedMeal {
  date: IsoDate;
  slot: MealSlot;
  kind: MealKind;
  recipeId: string | null;
  newRecipe: Record<string, unknown> | null;
  note: string | null;
}

export interface GeminiWeekPlan {
  meals: GeminiPlannedMeal[];
  notes: string;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

function str(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const s = v.replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
}

/**
 * Validation de la réponse « week.generate » : structure générale stricte (sinon
 * réessai), repas individuels tolérants (les repas inexploitables sont ignorés et
 * complétés par l'heuristique).
 */
export function parseWeekResponse(value: unknown): GeminiWeekPlan {
  const v = isObj(value) && !Array.isArray(value.meals) && isObj(value.plan) ? value.plan : value;
  if (!isObj(v)) throw new Error('objet JSON attendu');
  if (!Array.isArray(v.meals)) throw new Error('meals : tableau attendu');
  const meals: GeminiPlannedMeal[] = [];
  for (const m of v.meals) {
    if (!isObj(m)) continue;
    const date = typeof m.date === 'string' ? m.date.trim().slice(0, 10) : '';
    const slot = typeof m.slot === 'string' && (SLOTS as string[]).includes(m.slot) ? (m.slot as MealSlot) : null;
    if (!isIsoDate(date) || !slot) continue;
    const recipeId = str(m.recipeId, 64);
    const newRecipe = isObj(m.newRecipe) ? m.newRecipe : null;
    const kind = typeof m.kind === 'string' && (KINDS as string[]).includes(m.kind) ? (m.kind as MealKind) : recipeId || newRecipe ? 'recipe' : null;
    if (!kind) continue;
    meals.push({ date, slot, kind, recipeId, newRecipe, note: str(m.note, 500) });
  }
  if (!meals.length) throw new Error('meals : aucun repas exploitable');
  return { meals, notes: str(v.notes, 2000) ?? '' };
}

// =============================================================================
// Changer un plat (une idée Gemini)
// =============================================================================

export const SWAP_SYSTEM = `Tu es l'assistant culinaire de Kourses, une application familiale française de menus et de courses.
On te demande UNE idée de plat pour remplacer un repas prévu. Propose une recette familiale réaliste, de saison, adaptée aux présents
(aucun allergène des présents, régimes respectés), qui ne figure pas déjà parmi les recettes du foyer.
${RECIPE_DRAFT_GUIDE}
Réponds uniquement avec le JSON demandé.`;

export const SWAP_MODE_FR: Record<SwapMode, string> = {
  other: 'une autre idée, différente du plat actuel',
  cheaper: 'une idée moins chère que le plat actuel, qui profite si possible des promotions de la semaine',
  faster: 'une idée plus rapide à préparer que le plat actuel',
  healthier: 'une idée plus équilibrée et plus légère (légumes, protéines maigres)',
  use_expiring: 'une idée qui utilise les produits du placard à consommer rapidement',
};

export interface SwapPromptData {
  householdText: string;
  date: IsoDate;
  slot: MealSlot;
  present: PromptPerson[];
  guests: number;
  servings: number;
  maxMinutes: number | null;
  current: RecipeSummary | null;
  mode: SwapMode;
  instructions: string | null;
  expiring: { label: string; expiryDate: IsoDate | null }[];
  knownTitles: string[];
  /** Promotions alimentaires de la semaine (mode « moins cher »). */
  promos?: string[];
  /** Consignes du foyer qui valent pour ce repas (« viande obligatoire ; interdit : porc »). */
  rules?: string | null;
}

export function buildSwapPrompt(d: SwapPromptData): string {
  const L: string[] = [];
  L.push('# Foyer');
  L.push(d.householdText);
  L.push('');
  L.push(`# Repas à remplacer${NBSP}: ${longDayFr(d.date)}, ${SLOT_LABELS_FR[d.slot]}`);
  L.push(`Présents${NBSP}: ${d.present.length ? d.present.map(personConstraints).join(', ') : 'personne du foyer'}${d.guests ? ` + ${d.guests} invité(s)` : ''} ; ${String(d.servings).replace('.', ',')} portions.`);
  if (d.maxMinutes) L.push(`Temps disponible${NBSP}: ${formatMinutesFr(d.maxMinutes)} maximum.`);
  if (d.current) {
    const c = d.current;
    const bits = [c.totalMinutes != null ? formatMinutesFr(c.totalMinutes) : null, c.costPerServingCents != null ? `${formatEurosFr(c.costPerServingCents)}/portion` : null].filter(Boolean);
    L.push(`Plat actuel${NBSP}: ${c.title}${bits.length ? ` (${bits.join(', ')})` : ''}.`);
  }
  L.push(`Demande${NBSP}: ${SWAP_MODE_FR[d.mode]}.`);
  if (d.instructions) L.push(`Précisions${NBSP}: ${d.instructions}`);
  if (d.rules) L.push(`Consignes du foyer à respecter${NBSP}: ${d.rules}.`);
  if (d.expiring.length) L.push(`Produits du placard à consommer vite${NBSP}: ${joinFr(d.expiring.map((e) => e.label))}.`);
  if (d.knownTitles.length) L.push(`Recettes déjà connues du foyer (ne pas reproposer)${NBSP}: ${d.knownTitles.slice(0, 120).join(' ; ')}.`);
  if (d.promos?.length) {
    L.push(`Promotions alimentaires de la semaine (à utiliser de préférence)${NBSP}:`);
    L.push(...d.promos);
  }
  L.push('');
  L.push('Renvoie { recipe : fiche complète pour 4 portions, reason : une phrase courte qui explique pourquoi ce plat convient }.');
  return L.join('\n');
}

export const swapResponseSchema: JsonSchema = {
  type: 'object',
  properties: {
    recipe: recipeDraftJsonSchema,
    reason: { type: 'string', description: 'Une phrase courte, en français, expliquant pourquoi ce plat convient.' },
  },
  required: ['recipe', 'reason'],
};

export interface SwapIdea {
  draft: RecipeDraft;
  reason: string;
}
