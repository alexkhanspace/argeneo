import type { FastifyBaseLogger } from 'fastify';
import type { IsoDate, MealKind, MealSlot, RecipeDraft, RecipeSummary, Uuid, WeekDetail } from '@shared/api-types';
import type { Db, Queryable } from '../../db/pool';
import { addDays, daysBetween, isoWeekday, todayParis } from '../../lib/dates';
import { conflict, HttpError, notFound } from '../../lib/errors';
import { logEvent } from '../../lib/events';
import { formatEurosFr } from '../../domain/budget';
import { getGemini, type GeminiClient } from '../../services/gemini';
import { buildHouseholdContext, contextToPrompt } from '../../services/gemini/context';
import { computeRecipePromoSavings, offerPromptLine, promptOffers, type PromoAnalysis } from '../catalog/deals';
import { parseRecipeDraft } from '../recipes/draft';
import { generateRecipeImage } from '../recipes/images';
import { exclusionsFor, isCompatible, normName } from '../recipes/ingredients';
import { matchIngredientsWithGemini } from '../recipes/matching';
import { RecipeInputSchema } from '../recipes/schemas';
import { insertRecipe, listRecipes, prepareRecipe } from '../recipes/service';
import { maxMinutesFor, type AttendancePerson } from './attendance';
import {
  keysMatch,
  planWeekHeuristic,
  suitsSlot,
  type ExpiringItem,
  type HeuristicAssignment,
  type PlannerFixedMeal,
  type PlannerRecipe,
  type PlannerSlot,
} from './heuristic';
import { buildWeekPrompt, parseWeekResponse, WEEK_SYSTEM, weekResponseSchema, type GeminiWeekPlan, type PromptRecipe } from './prompts';
import {
  applicableConstraints,
  constraintMatches,
  inScope,
  instructionsSummary,
  isTimeConstraint,
  parseInstructions,
  recipeVocabulary,
  resolveSlotRules,
  rulesText,
  satisfiesRules,
  type ConstraintSubject,
  type ParsedInstructions,
  type PlanConstraint,
} from './constraints';
import {
  buildWeek,
  buildWeekDetail,
  ensureWeek,
  loadExpiringItems,
  loadIngredientKeys,
  slotOrderKey,
  SLOT_ORDER_SQL,
  WEEK_COLUMNS,
  type ExpiringPantryRow,
  type MealRow,
  type WeekBuild,
  type WeekRow,
} from './service';
import type { GenerateWeekParsed } from './schemas';

/**
 * Génération du menu de la semaine — POST /weeks/:start/generate.
 *
 * 1. Repas à remplir : non verrouillés (sauf keepLocked: false), à venir, statut planned
 *    — ou exactement `mealIds` (verrouillés compris).
 * 2. Gemini (label « week.generate ») si configuré : prompt riche (prompts.ts), réponse JSON
 *    stricte, puis validation repas par repas (recette du foyer non archivée, aucun allergène
 *    ni régime enfreint chez les présents, pas de doublon, type de plat adapté, nouvelles
 *    recettes limitées). Les repas refusés ou absents sont complétés par l'heuristique.
 * 3. Sans Gemini ou en cas d'échec : heuristique déterministe (heuristic.ts).
 * Consignes (ponctuelles `instructions` + permanentes `settings.plannerInstructions`) : lues par
 * constraints.ts (parseur déterministe) → règles de l'heuristique, ajoutées au prompt Gemini, et
 * la réponse de Gemini est vérifiée contre elles (repas non conformes recalculés). Les notes de
 * génération listent les consignes comprises et non comprises (aussi renvoyées dans
 * `understoodInstructions` / `ignoredInstructions`).
 * Mode économies (`economy`, défaut `settings.economyMode`) : l'heuristique privilégie le coût par
 * portion et les recettes dont des ingrédients sont en promotion ; le prompt Gemini reçoit les
 * promotions de la semaine et la consigne de minimiser le coût. Échéance Gemini : 60 s (repli
 * heuristique avant le délai de nginx).
 */

const NBSP = '\u00a0';
/** Seuils « jour souvent sauté » : au moins 3 repas prévus et 30 % non cuisinés. */
export const RUSHED_MIN_PLANNED = 3;
export const RUSHED_RATE = 0.3;
/** Réduction du temps disponible les jours souvent sautés. */
export const RUSHED_TIME_FACTOR = 0.7;
const MAX_PROMPT_RECIPES = 150;
/**
 * Échéance de l'appel Gemini de la génération (réessais compris) : le repli répond bien avant nginx
 * (300 s). Réflexion « low » : un menu complet arrive en général en moins d'une minute.
 */
export const WEEK_GEMINI_DEADLINE_MS = 120_000;
/** Planning d'une semaine à venir : une promotion compte si elle court encore N jours avant le lundi (courses). */
export const PROMO_SHOPPING_LEAD_DAYS = 2;
/** Promotions listées dans le prompt du mode économies. */
const MAX_PROMPT_PROMOS = 40;

// =============================================================================
// Tâches de fond (photos et rapprochements des nouvelles recettes)
// =============================================================================

const pending = new Set<Promise<void>>();

function runInBackground(log: FastifyBaseLogger | undefined, label: string, task: () => Promise<unknown>): void {
  const p: Promise<void> = task()
    .then(() => undefined)
    .catch((err: unknown) => {
      log?.warn({ err: (err as Error)?.message ?? String(err), task: label }, 'semaine : tâche de fond en échec');
    })
    .finally(() => {
      pending.delete(p);
    });
  pending.add(p);
}

/** Attend la fin des tâches de fond (tests, arrêt du serveur). */
export async function flushWeekBackgroundTasks(): Promise<void> {
  while (pending.size) await Promise.allSettled([...pending]);
}

// =============================================================================
// Données de planification
// =============================================================================

export interface SkipStat {
  isoWeekday: number;
  slot: MealSlot;
  planned: number;
  skipped: number;
}

export interface HistoryMeal {
  date: IsoDate;
  slot: MealSlot;
  recipeId: Uuid | null;
  title: string;
  status: string;
  reason: string | null;
}

export interface PlanningData {
  today: IsoDate;
  build: WeekBuild;
  /** Recettes non archivées du foyer (coûts à jour). */
  recipes: RecipeSummary[];
  plannerRecipes: PlannerRecipe[];
  plannerById: Map<Uuid, PlannerRecipe>;
  kcal: Map<Uuid, number>;
  recentUse: Record<Uuid, IsoDate>;
  history: HistoryMeal[];
  skipStats: SkipStat[];
  expiring: ExpiringPantryRow[];
  budgetCents: number | null;
  /** Promotions de la semaine et économies par recette (portions de la recette). */
  promo: PromoAnalysis;
}

export function isRushed(stats: readonly SkipStat[], date: IsoDate, slot: MealSlot): boolean {
  const s = stats.find((x) => x.isoWeekday === isoWeekday(date) && x.slot === slot);
  return !!s && s.planned >= RUSHED_MIN_PLANNED && s.skipped / s.planned >= RUSHED_RATE;
}

export function toPlannerRecipe(
  r: RecipeSummary,
  keys: string[],
  kcal?: number | null,
  promo?: { perServingCents: number; items: { name: string }[] } | null,
): PlannerRecipe {
  return {
    id: r.id,
    title: r.title,
    course: r.course,
    mealSlots: r.mealSlots,
    tags: r.tags,
    allergens: r.allergens,
    dietFlags: r.dietFlags,
    totalMinutes: r.totalMinutes,
    costPerServingCents: r.costPerServingCents,
    frequency: r.frequency,
    isFavorite: r.isFavorite,
    avgRating: r.avgRating,
    lastCookedAt: r.lastCookedAt,
    timesCooked: r.timesCooked,
    ingredientKeys: keys,
    kcalPerServing: kcal ?? null,
    promoSavingsPerServingCents: promo?.perServingCents ?? 0,
    promoItems: promo?.items.map((i) => i.name) ?? [],
  };
}

/** Charge tout ce qu'il faut au planificateur (recettes, historique, placard, taux de repas sautés). */
export async function loadPlanningData(db: Queryable, householdId: Uuid, build: WeekBuild, today: IsoDate = todayParis()): Promise<PlanningData> {
  const start = build.week.start_date;
  const recipes = await listRecipes(db, householdId, {});
  const ids = recipes.map((r) => r.id);
  const [keys, kcalRows, near, skipRows, expiring, promo] = await Promise.all([
    loadIngredientKeys(db, ids),
    ids.length
      ? db.many<{ id: Uuid; kcal: number | null }>(
          `SELECT id, (nutrition_per_serving->>'kcal')::numeric AS kcal FROM recipes
            WHERE household_id = $1 AND id = ANY($2::uuid[]) AND nutrition_per_serving ? 'kcal'`,
          [householdId, ids],
        )
      : Promise.resolve([]),
    db.many<{ date: IsoDate; slot: MealSlot; recipe_id: Uuid | null; kind: MealKind; status: string; skipped_reason: string | null; title: string | null }>(
      `SELECT m.date, m.slot, m.recipe_id, m.kind, m.status, m.skipped_reason, coalesce(m.title_override, r.title) AS title
         FROM meals m LEFT JOIN recipes r ON r.id = m.recipe_id AND r.household_id = m.household_id
        WHERE m.household_id = $1 AND m.week_id <> $2
          AND m.date >= $3::date - 21 AND m.date < $3::date + 21
          AND (m.recipe_id IS NOT NULL OR m.kind IN ('leftovers', 'out'))
        ORDER BY m.date, ${SLOT_ORDER_SQL('m.slot')}`,
      [householdId, build.week.id, start],
    ),
    db.many<{ wd: number; slot: MealSlot; planned: number; skipped: number }>(
      `SELECT extract(isodow FROM date)::int AS wd, slot, count(*)::int AS planned,
              count(*) FILTER (WHERE status = 'skipped')::int AS skipped
         FROM meals
        WHERE household_id = $1 AND kind = 'recipe' AND recipe_id IS NOT NULL
          AND date < $2::date AND date >= $2::date - 84
        GROUP BY 1, 2`,
      [householdId, today],
    ),
    loadExpiringItems(db, householdId, today),
    // Promotions actives aujourd'hui et qui courent encore à l'approche de la semaine (courses la veille ou l'avant-veille).
    computeRecipePromoSavings(
      db,
      householdId,
      recipes.map((r) => ({ id: r.id, servings: r.servings })),
      { validUntil: start > today ? addDays(start, -PROMO_SHOPPING_LEAD_DAYS) : undefined },
    ),
  ]);
  const kcal = new Map(kcalRows.filter((r) => r.kcal != null).map((r) => [r.id, Number(r.kcal)]));
  const plannerRecipes = recipes.map((r) => toPlannerRecipe(r, keys.get(r.id) ?? [], kcal.get(r.id), promo.savings.get(r.id)));

  // Dernière utilisation la plus proche de la semaine (avant ou après), repas non sautés.
  const recentUse: Record<Uuid, IsoDate> = {};
  const distance = (d: IsoDate) => (d < start ? daysBetween(d, start) : daysBetween(addDays(start, 6), d));
  for (const n of near) {
    if (!n.recipe_id || n.kind !== 'recipe' || n.status === 'skipped') continue;
    const cur = recentUse[n.recipe_id];
    if (!cur || distance(n.date) < distance(cur)) recentUse[n.recipe_id] = n.date;
  }
  const history: HistoryMeal[] = near
    .filter((n) => n.date < start)
    .map((n) => ({
      date: n.date,
      slot: n.slot,
      recipeId: n.recipe_id,
      title: n.title ?? (n.kind === 'leftovers' ? 'Restes' : n.kind === 'out' ? 'Repas à l’extérieur' : 'Repas'),
      status: n.status,
      reason: n.skipped_reason,
    }));
  return {
    today,
    build,
    recipes,
    plannerRecipes,
    plannerById: new Map(plannerRecipes.map((r) => [r.id, r])),
    kcal,
    recentUse,
    history,
    skipStats: skipRows.map((s) => ({ isoWeekday: s.wd, slot: s.slot, planned: s.planned, skipped: s.skipped })),
    expiring,
    budgetCents: build.week.budget_cents ?? build.household.weekly_budget_cents ?? null,
    promo,
  };
}

/** Créneau du planificateur pour un repas : présents, exclusions, portions, temps disponible. */
export function plannerSlotFor(data: PlanningData, row: MealRow): PlannerSlot {
  const dto = data.build.mealsById.get(row.id);
  const presentIds = new Set(dto?.presentPersonIds ?? []);
  const present = data.build.attendance.persons.filter((p) => presentIds.has(p.id));
  const settings = data.build.household.settings ?? {};
  const rushed = isRushed(data.skipStats, row.date, row.slot);
  const base = maxMinutesFor(row.date, settings);
  const maxMinutes = base == null ? null : rushed ? Math.max(15, Math.round(base * RUSHED_TIME_FACTOR)) : base;
  const ownServings = dto ? (dto.servingsOverride ?? dto.computedServings ?? dto.servings) : 0;
  return {
    mealId: row.id,
    date: row.date,
    slot: row.slot,
    exclusions: exclusionsFor(present),
    presentCount: present.length + row.guests,
    servings: ownServings,
    maxMinutes,
    rushed,
    preferences: present.map((p) => ({ dislikes: p.dislikes, likes: p.likes ?? [] })),
    presentNames: present.map((p) => p.name.split(/\s+/)[0] ?? p.name),
  };
}

/** Consignes du foyer lues pour ce planning (prénoms et vocabulaire des recettes). */
export function parsePlanningInstructions(data: PlanningData, week: string | null | undefined, permanent: string | null | undefined): ParsedInstructions {
  return parseInstructions(
    { week: week ?? null, permanent: permanent ?? null },
    { personNames: data.build.attendance.persons.map((p) => p.name), vocabulary: recipeVocabulary(data.plannerRecipes) },
  );
}

export function presentOf(data: PlanningData, mealId: Uuid): AttendancePerson[] {
  const ids = new Set(data.build.mealsById.get(mealId)?.presentPersonIds ?? []);
  return data.build.attendance.persons.filter((p) => ids.has(p.id));
}

// =============================================================================
// Validation des propositions Gemini
// =============================================================================

export interface PlannedAssignment {
  mealId: Uuid;
  kind: MealKind;
  recipeId: Uuid | null;
  /** Index dans `newDrafts` quand la recette est à créer. */
  newDraftIndex: number | null;
  leftoversOfMealId: Uuid | null;
  note: string | null;
}

export interface GeminiReview {
  accepted: PlannedAssignment[];
  rejectedMealIds: Uuid[];
  reasons: string[];
  newDrafts: RecipeDraft[];
}

type RejectReason = 'unknown' | 'allergy' | 'duplicate' | 'slot' | 'too_many_new' | 'incomplete' | 'leftovers' | 'missing' | 'unplanned' | 'instructions';

const REASON_FR: Record<RejectReason, string> = {
  unknown: 'recette inconnue',
  allergy: 'allergène ou régime d’un présent',
  duplicate: 'recette en double',
  slot: 'plat inadapté au repas',
  too_many_new: 'trop de nouvelles recettes',
  incomplete: 'fiche de recette incomplète',
  leftovers: 'restes sans plat la veille',
  missing: 'repas oublié',
  unplanned: 'repas laissé libre sans consigne',
  instructions: 'consigne non respectée',
};

function draftSubject(d: RecipeDraft): ConstraintSubject {
  const minutes = d.prepMinutes != null || d.cookMinutes != null ? (d.prepMinutes ?? 0) + (d.cookMinutes ?? 0) : null;
  return { title: d.title, tags: d.tags ?? [], course: d.course ?? 'main', dietFlags: d.dietFlags ?? [], ingredientKeys: [], totalMinutes: minutes };
}

/** Répartit `k` éléments régulièrement dans `list`. */
function spreadPick<T>(list: readonly T[], k: number): T[] {
  if (k <= 0) return [];
  if (k >= list.length) return [...list];
  const out: T[] = [];
  for (let i = 0; i < k; i++) {
    const x = list[Math.min(list.length - 1, Math.max(0, Math.round(((i + 0.5) * list.length) / k - 0.5)))];
    if (!out.includes(x)) out.push(x);
  }
  for (const x of list) if (out.length < k && !out.includes(x)) out.push(x);
  return out;
}

/**
 * Vérifie les repas proposés par Gemini (ordre chronologique) contre les règles dures.
 * Pure : aucune écriture. Les repas refusés sont listés dans `rejectedMealIds`.
 */
export function reviewGeminiPlan(
  plan: GeminiWeekPlan,
  ctx: {
    slots: PlannerSlot[];
    fixed: PlannerFixedMeal[];
    recipesById: Map<Uuid, PlannerRecipe>;
    codes: Map<string, Uuid>;
    newRecipesMax: number;
    /** Des consignes existent : « repas à l'extérieur » ou « libre » acceptés. */
    allowOutOrFree?: boolean;
    /** Consignes structurées : repas non conformes refusés (recalculés par l'heuristique). */
    constraints?: readonly PlanConstraint[];
  },
): GeminiReview {
  const cons = ctx.constraints ?? [];
  const byKey = new Map<string, GeminiWeekPlan['meals'][number]>();
  for (const m of plan.meals) {
    const k = `${m.date}|${m.slot}`;
    if (!byKey.has(k)) byKey.set(k, m);
  }
  const titleIndex = new Map<string, Uuid>();
  for (const r of ctx.recipesById.values()) titleIndex.set(normName(r.title), r.id);

  const used = new Set<Uuid>(ctx.fixed.filter((f) => f.kind === 'recipe' && f.recipeId).map((f) => f.recipeId as Uuid));
  const usedNewTitles = new Set<string>();
  type PlacedRecipe = ConstraintSubject & { allergens: string[]; dietFlags: string[]; course: string };
  const placed: { mealId: Uuid; date: IsoDate; slot: MealSlot; kind: MealKind; recipe: PlacedRecipe | null }[] = ctx.fixed.map((f) => {
    const r = f.recipeId ? ctx.recipesById.get(f.recipeId) : undefined;
    return { mealId: f.mealId, date: f.date, slot: f.slot, kind: f.kind, recipe: r ?? null };
  });
  const rulesOf = (s: PlannerSlot) => (cons.length ? resolveSlotRules(applicableConstraints(cons, { date: s.date, slot: s.slot, presentNames: s.presentNames })) : null);
  /** Une recette du foyer encore libre respecte-t-elle le temps demandé ? (sinon on garde la proposition) */
  const quickAlternative = (s: PlannerSlot, max: number, rules: NonNullable<ReturnType<typeof rulesOf>>) =>
    [...ctx.recipesById.values()].some((r) => !used.has(r.id) && suitsSlot(r, s.slot) && isCompatible(r, { allergens: s.exclusions.allergens, flags: s.exclusions.flags }) && satisfiesRules(r, rules) && r.totalMinutes != null && r.totalMinutes <= max);
  const review: GeminiReview = { accepted: [], rejectedMealIds: [], reasons: [], newDrafts: [] };
  const reject = (mealId: Uuid, reason: RejectReason) => {
    review.rejectedMealIds.push(mealId);
    review.reasons.push(REASON_FR[reason]);
  };
  const resolve = (code: string | null): Uuid | null => {
    if (!code) return null;
    const c = code.trim();
    return ctx.codes.get(c.toUpperCase()) ?? (ctx.recipesById.has(c) ? c : (titleIndex.get(normName(c)) ?? null));
  };

  const ordered = [...ctx.slots].sort((a, b) => slotOrderKey(a.date, a.slot).localeCompare(slotOrderKey(b.date, b.slot)));
  for (const s of ordered) {
    const g = byKey.get(`${s.date}|${s.slot}`);
    const ex = { allergens: s.exclusions.allergens, flags: s.exclusions.flags };
    if (s.presentCount <= 0) {
      // Personne à la maison : repas libre, quelle que soit la proposition.
      review.accepted.push({ mealId: s.mealId, kind: 'free', recipeId: null, newDraftIndex: null, leftoversOfMealId: null, note: 'Personne à la maison.' });
      placed.push({ mealId: s.mealId, date: s.date, slot: s.slot, kind: 'free', recipe: null });
      continue;
    }
    if (!g) {
      reject(s.mealId, 'missing');
      continue;
    }
    const rules = rulesOf(s);
    if (rules?.kind && g.kind !== rules.kind.kind) {
      reject(s.mealId, 'instructions');
      continue;
    }
    if (g.kind === 'free' || g.kind === 'out') {
      const allowed = g.kind === 'out' ? !!ctx.allowOutOrFree : s.presentCount <= 0 || s.slot === 'breakfast' || !!ctx.allowOutOrFree;
      if (!allowed) {
        reject(s.mealId, 'unplanned');
        continue;
      }
      review.accepted.push({ mealId: s.mealId, kind: g.kind, recipeId: null, newDraftIndex: null, leftoversOfMealId: null, note: g.note });
      placed.push({ mealId: s.mealId, date: s.date, slot: s.slot, kind: g.kind, recipe: null });
      continue;
    }
    if (g.kind === 'leftovers') {
      const prev = addDays(s.date, -1);
      const sameDayLunch = s.slot === 'dinner' ? placed.find((p) => p.date === s.date && p.slot === 'lunch') : undefined;
      const src = s.slot === 'lunch' ? placed.find((p) => p.date === prev && p.slot === 'dinner') : sameDayLunch;
      if (!src || src.kind !== 'recipe' || !src.recipe || !isCompatible(src.recipe, ex) || s.presentCount <= 0) {
        reject(s.mealId, 'leftovers');
        continue;
      }
      if (rules && !satisfiesRules(src.recipe, rules)) {
        reject(s.mealId, 'instructions');
        continue;
      }
      review.accepted.push({ mealId: s.mealId, kind: 'leftovers', recipeId: null, newDraftIndex: null, leftoversOfMealId: src.mealId, note: g.note });
      placed.push({ mealId: s.mealId, date: s.date, slot: s.slot, kind: 'leftovers', recipe: null });
      continue;
    }
    // kind = recipe
    let recipeId = resolve(g.recipeId);
    let draft: RecipeDraft | null = null;
    if (!recipeId && g.newRecipe) {
      try {
        draft = parseRecipeDraft(g.newRecipe, { origin: 'gemini', requireComplete: true });
      } catch {
        reject(s.mealId, 'incomplete');
        continue;
      }
      const existing = titleIndex.get(normName(draft.title));
      if (existing) {
        recipeId = existing;
        draft = null;
      }
    }
    if (recipeId) {
      const r = ctx.recipesById.get(recipeId);
      if (!r) {
        reject(s.mealId, 'unknown');
        continue;
      }
      if (!isCompatible(r, ex)) {
        reject(s.mealId, 'allergy');
        continue;
      }
      if (!suitsSlot(r, s.slot)) {
        reject(s.mealId, 'slot');
        continue;
      }
      if (used.has(r.id)) {
        reject(s.mealId, 'duplicate');
        continue;
      }
      if (rules && (!satisfiesRules(r, rules) || (rules.maxMinutes != null && r.totalMinutes != null && r.totalMinutes > rules.maxMinutes + 5 && quickAlternative(s, rules.maxMinutes, rules)))) {
        reject(s.mealId, 'instructions');
        continue;
      }
      used.add(r.id);
      review.accepted.push({ mealId: s.mealId, kind: 'recipe', recipeId: r.id, newDraftIndex: null, leftoversOfMealId: null, note: g.note });
      placed.push({ mealId: s.mealId, date: s.date, slot: s.slot, kind: 'recipe', recipe: r });
      continue;
    }
    if (draft) {
      const markers = { allergens: draft.allergens ?? [], dietFlags: draft.dietFlags ?? [] };
      const titleKey = normName(draft.title);
      if (review.newDrafts.length >= ctx.newRecipesMax) {
        reject(s.mealId, 'too_many_new');
        continue;
      }
      if (!isCompatible(markers, ex)) {
        reject(s.mealId, 'allergy');
        continue;
      }
      if (!suitsSlot({ course: draft.course ?? 'main', mealSlots: draft.mealSlots ?? [] }, s.slot)) {
        reject(s.mealId, 'slot');
        continue;
      }
      if (usedNewTitles.has(titleKey)) {
        reject(s.mealId, 'duplicate');
        continue;
      }
      const subject = { ...draftSubject(draft), allergens: markers.allergens, dietFlags: markers.dietFlags, course: draft.course ?? 'main' };
      if (rules && (!satisfiesRules(subject, rules) || (rules.maxMinutes != null && subject.totalMinutes != null && subject.totalMinutes > rules.maxMinutes + 5))) {
        reject(s.mealId, 'instructions');
        continue;
      }
      usedNewTitles.add(titleKey);
      review.newDrafts.push(draft);
      review.accepted.push({ mealId: s.mealId, kind: 'recipe', recipeId: null, newDraftIndex: review.newDrafts.length - 1, leftoversOfMealId: null, note: g.note });
      placed.push({ mealId: s.mealId, date: s.date, slot: s.slot, kind: 'recipe', recipe: subject });
      continue;
    }
    reject(s.mealId, g.recipeId ? 'unknown' : 'incomplete');
  }
  if (cons.length) enforceWeekConstraints(review, cons, ctx.slots, placed);
  return review;
}

/**
 * Consignes qui portent sur la semaine (au moins N fois, une fois par jour cité, au plus N fois,
 * jamais deux jours de suite) : les repas acceptés de Gemini qui empêchent de les tenir sont
 * refusés (l'heuristique les recalcule), restes dépendants et nouvelles recettes orphelines compris.
 */
function enforceWeekConstraints(
  review: GeminiReview,
  cons: readonly PlanConstraint[],
  slots: readonly PlannerSlot[],
  placed: { mealId: Uuid; date: IsoDate; slot: MealSlot; kind: MealKind; recipe: ConstraintSubject | null }[],
): void {
  const slotById = new Map(slots.map((s) => [s.mealId, s]));
  const order = (p: { date: IsoDate; slot: MealSlot }) => slotOrderKey(p.date, p.slot);
  const rejected = new Set<Uuid>();
  const acceptedIds = new Set(review.accepted.map((a) => a.mealId));
  const meals = [...placed].sort((a, b) => order(a).localeCompare(order(b)));
  const sc = (p: { mealId: Uuid; date: IsoDate; slot: MealSlot }) => ({ date: p.date, slot: p.slot, presentNames: slotById.get(p.mealId)?.presentNames });
  const live = () => meals.filter((p) => !rejected.has(p.mealId));
  const matches = (c: PlanConstraint, p: (typeof meals)[number]) => !!p.recipe && p.kind === 'recipe' && constraintMatches(c, p.recipe);
  const rejectable = (p: (typeof meals)[number]) => acceptedIds.has(p.mealId) && p.kind === 'recipe' && !rejected.has(p.mealId);

  for (const c of cons) {
    if (c.mode !== 'require' || isTimeConstraint(c) || c.targets.some((t) => t.kind === 'out' || t.kind === 'free' || t.kind === 'leftovers')) continue;
    const scope = live().filter((p) => inScope(c, sc(p)) && (slotById.get(p.mealId)?.presentCount ?? 1) > 0);
    if (c.quantity.type === 'atLeast') {
      const short = c.quantity.n - scope.filter((p) => matches(c, p)).length;
      // Repas à libérer : les repas acceptés non conformes, répartis ; les repas manquants (déjà
      // refusés) seront aussi remplis par l'heuristique, qui tient compte des repas conformes.
      const free = slots.filter((s) => inScope(c, sc(s)) && s.presentCount > 0 && !acceptedIds.has(s.mealId)).length;
      const need = short - free;
      if (need > 0) for (const p of spreadPick(scope.filter((p) => rejectable(p) && !matches(c, p)), need)) rejected.add(p.mealId);
    } else if (c.quantity.type === 'perDay') {
      for (const date of [...new Set(scope.map((p) => p.date))]) {
        const day = scope.filter((p) => p.date === date);
        if (day.some((p) => matches(c, p))) continue;
        if (slots.some((s) => s.date === date && inScope(c, sc(s)) && s.presentCount > 0 && !acceptedIds.has(s.mealId))) continue;
        const pick = day.filter(rejectable).sort((a, b) => (a.slot === 'dinner' ? -1 : 0) - (b.slot === 'dinner' ? -1 : 0))[0];
        if (pick) rejected.add(pick.mealId);
      }
    }
  }
  for (const c of cons) {
    if (c.mode === 'limit' && c.quantity.type === 'atMost') {
      const hits = live().filter((p) => inScope(c, sc(p)) && matches(c, p));
      for (const p of hits.slice(c.quantity.n).filter(rejectable)) rejected.add(p.mealId);
    } else if (c.mode === 'spacing') {
      let prevDates: IsoDate[] = [];
      for (const p of live()) {
        if (!inScope(c, sc(p)) || !matches(c, p)) continue;
        if (prevDates.some((d) => Math.abs(daysBetween(d, p.date)) <= 1) && rejectable(p)) {
          rejected.add(p.mealId);
          continue;
        }
        prevDates = [...prevDates, p.date];
      }
    }
  }
  if (!rejected.size) return;
  // Restes dont le plat d'origine est refusé.
  for (const a of review.accepted) if (a.kind === 'leftovers' && a.leftoversOfMealId && rejected.has(a.leftoversOfMealId)) rejected.add(a.mealId);
  const kept = review.accepted.filter((a) => !rejected.has(a.mealId));
  for (const a of review.accepted) {
    if (!rejected.has(a.mealId)) continue;
    review.rejectedMealIds.push(a.mealId);
    review.reasons.push(REASON_FR[a.kind === 'leftovers' ? 'leftovers' : 'instructions']);
  }
  // Nouvelles recettes encore utilisées (indices renumérotés).
  const drafts: RecipeDraft[] = [];
  const remap = new Map<number, number>();
  for (const a of kept) {
    if (a.newDraftIndex == null) continue;
    if (!remap.has(a.newDraftIndex)) {
      remap.set(a.newDraftIndex, drafts.length);
      drafts.push(review.newDrafts[a.newDraftIndex]);
    }
    a.newDraftIndex = remap.get(a.newDraftIndex) as number;
  }
  review.accepted = kept;
  review.newDrafts = drafts;
}

// =============================================================================
// Génération
// =============================================================================

function countBy(items: string[]): string {
  const counts = new Map<string, number>();
  for (const i of items) counts.set(i, (counts.get(i) ?? 0) + 1);
  return [...counts.entries()].map(([k, n]) => (n > 1 ? `${k} ×${n}` : k)).join(', ');
}

function geminiFailureMessage(err: unknown): string {
  if (err instanceof HttpError) return err.message.replace(/\s*\.$/, '');
  return 'réponse inexploitable';
}

/** Graine non nulle dérivée d'un menu (repas → recette). */
function menuSeed(menu: Record<string, string>): number {
  let h = 2166136261;
  for (const k of Object.keys(menu).sort()) {
    for (const c of `${k}=${menu[k]};`) {
      h ^= c.charCodeAt(0);
      h = Math.imul(h, 16777619);
    }
  }
  return ((h >>> 0) % 1_000_000) + 1;
}

export interface GenerateOptions {
  gemini?: GeminiClient;
  log?: FastifyBaseLogger;
  mediaDir?: string;
  today?: IsoDate;
  /** Échéance de l'appel Gemini (défaut WEEK_GEMINI_DEADLINE_MS). */
  geminiDeadlineMs?: number;
}

/**
 * Phrase des économies du menu : « 3 recettes profitent des promos : −4,20 €. » (mode économies : une
 * phrase même sans promotion utilisée, préfixée « Mode économies » si `prefix` — notes de Gemini).
 */
export function promoSavingsNote(
  meals: { recipeId: Uuid | null; servings: number }[],
  byId: Map<Uuid, PlannerRecipe>,
  economy: boolean,
  prefix = economy,
): string {
  let total = 0;
  const ids = new Set<Uuid>();
  for (const m of meals) {
    const r = m.recipeId ? byId.get(m.recipeId) : undefined;
    const save = Math.max(0, r?.promoSavingsPerServingCents ?? 0) * Math.max(1, m.servings);
    if (!r || save < 1) continue;
    total += save;
    ids.add(r.id);
  }
  const lead = prefix ? `Mode économies${NBSP}: ` : '';
  if (!ids.size) {
    if (!economy) return '';
    const text = 'aucune de vos recettes ne profite des promotions de cette semaine, les plats les moins chers par portion ont été privilégiés.';
    return prefix ? `${lead}${text}` : `${text.charAt(0).toLocaleUpperCase('fr-FR')}${text.slice(1)}`;
  }
  const n = ids.size;
  return `${lead}${n} recette${n > 1 ? 's profitent' : ' profite'} des promos${NBSP}: −${formatEurosFr(Math.round(total))}.`;
}

export async function generateWeek(db: Db, householdId: Uuid, userId: Uuid | null, date: IsoDate, body: GenerateWeekParsed, opts: GenerateOptions = {}): Promise<WeekDetail> {
  const today = opts.today ?? todayParis();
  const gemini = opts.gemini ?? getGemini();
  const ensured = await ensureWeek(db, householdId, date, { today });
  const household = ensured.household;
  let week = ensured.week;
  if (body.budgetCents !== undefined) {
    week = await db.one<WeekRow>(
      `UPDATE weeks SET budget_cents = $3, updated_at = now() WHERE id = $1 AND household_id = $2 RETURNING ${WEEK_COLUMNS}`,
      [week.id, householdId, body.budgetCents],
    );
  }
  const build = await buildWeek(db, householdId, week, household);
  const keepLocked = body.keepLocked ?? true;

  let targets: MealRow[];
  if (body.mealIds?.length) {
    const wanted = new Set(body.mealIds);
    const rowsById = new Map(build.rows.map((r) => [r.id, r]));
    if (body.mealIds.some((id) => !rowsById.has(id))) throw notFound('Repas introuvable dans cette semaine.');
    targets = build.rows.filter((r) => wanted.has(r.id) && r.status === 'planned');
  } else {
    targets = build.rows.filter((r) => r.status === 'planned' && (!keepLocked || !r.locked) && r.date >= today && household.meal_slots.includes(r.slot));
  }
  if (!targets.length) {
    throw conflict('Aucun repas à planifier : les repas de cette semaine sont verrouillés, passés ou déjà cuisinés.');
  }

  const data = await loadPlanningData(db, householdId, build, today);
  const targetIds = new Set(targets.map((t) => t.id));
  const slots = targets.map((t) => plannerSlotFor(data, t));
  const fixed: PlannerFixedMeal[] = build.rows
    .filter((r) => !targetIds.has(r.id) && r.status !== 'skipped')
    .map((r) => ({ mealId: r.id, date: r.date, slot: r.slot, kind: r.kind, recipeId: r.recipe_id }));
  const committed = build.meals.filter((m) => !targetIds.has(m.id) && m.estimatedCostCents != null).reduce((s, m) => s + (m.estimatedCostCents as number), 0);
  const budgetRemaining = data.budgetCents != null ? data.budgetCents - committed : null;
  const settings = household.settings ?? {};
  const newRecipesMax = Math.max(0, Math.min(7, body.newRecipesMax ?? settings.newRecipesPerWeek ?? 1));
  // Consignes de la semaine et permanentes → règles (constraints.ts).
  const parsed = parsePlanningInstructions(data, body.instructions, settings.plannerInstructions);
  const cons = parsed.constraints;
  const plannedLeftovers = parsed.leftovers ? parsed.leftovers.wanted : settings.plannedLeftovers === true;
  const economy = (body.economy ?? settings.economyMode === true) || parsed.economy;
  const rulesFor = (s: PlannerSlot) => resolveSlotRules(applicableConstraints(cons, { date: s.date, slot: s.slot, presentNames: s.presentNames }));

  let generatedBy: 'gemini' | 'heuristic' = 'heuristic';
  let geminiNotes = '';
  let review: GeminiReview | null = null;
  let fallbackNote: string;
  if (body.useAi === false) fallbackNote = 'Menu proposé automatiquement.';
  else if (!gemini.configured) fallbackNote = 'Menu proposé automatiquement (assistant IA non configuré).';
  else fallbackNote = '';

  if (body.useAi !== false && gemini.configured) {
    try {
      const promptRecipes = buildPromptRecipes(data);
      const codes = new Map(promptRecipes.map((p) => [p.code, p.recipe.id]));
      const ctxText = contextToPrompt(await buildHouseholdContext(db, householdId));
      const prompt = buildWeekPrompt({
        householdText: ctxText,
        weekStart: week.start_date,
        budgetCents: data.budgetCents,
        committedCents: committed,
        weekdayMaxMinutes: maxMinutesFor(week.start_date, settings),
        weekendMaxMinutes: maxMinutesFor(addDays(week.start_date, 5), settings),
        instructions: body.instructions || null,
        permanentInstructions: settings.plannerInstructions ?? null,
        understoodInstructions: parsed.understood,
        ignoredInstructions: parsed.ignored,
        newRecipesMax,
        plannedLeftovers,
        recipes: promptRecipes,
        fixed: build.meals
          .filter((m) => !targetIds.has(m.id) && m.status !== 'skipped' && (m.recipe || m.kind !== 'recipe'))
          .map((m) => ({ date: m.date, slot: m.slot, title: m.title ?? m.recipe?.title ?? 'Repas' })),
        toFill: slots.map((s) => {
          const present = presentOf(data, s.mealId);
          const row = targets.find((t) => t.id === s.mealId) as MealRow;
          const rules = cons.length ? rulesFor(s) : null;
          const maxMinutes = rules?.maxMinutes != null ? Math.min(rules.maxMinutes, s.maxMinutes ?? Infinity) : s.maxMinutes;
          return {
            date: s.date,
            slot: s.slot,
            present: present.map((p) => ({ firstName: p.name.split(/\s+/)[0], allergens: p.allergens, diets: p.diets, dislikes: p.dislikes })),
            guests: row.guests,
            servings: s.servings,
            maxMinutes,
            rushed: !!s.rushed,
            rules: rules ? rulesText(rules) || null : null,
          };
        }),
        expiring: data.expiring.map((e) => ({ label: e.label, expiryDate: e.expiryDate })),
        history: data.history.map((h) => ({ date: h.date, slot: h.slot, title: h.title, status: h.status, reason: h.reason })),
        skipStats: data.skipStats,
        economy,
        promos: economy ? promoLinesFor(data, promptRecipes) : [],
      });
      const plan = await gemini.generateJson<GeminiWeekPlan>({
        label: 'week.generate',
        system: WEEK_SYSTEM,
        parts: prompt,
        schema: weekResponseSchema(newRecipesMax > 0),
        validate: parseWeekResponse,
        temperature: 0.8,
        thinking: 'low',
        timeoutMs: opts.geminiDeadlineMs ?? WEEK_GEMINI_DEADLINE_MS,
        deadlineMs: opts.geminiDeadlineMs ?? WEEK_GEMINI_DEADLINE_MS,
      });
      review = reviewGeminiPlan(plan, {
        slots,
        fixed,
        recipesById: data.plannerById,
        codes,
        newRecipesMax,
        allowOutOrFree: !!(body.instructions || settings.plannerInstructions),
        constraints: cons,
      });
      geminiNotes = plan.notes;
      generatedBy = 'gemini';
    } catch (err) {
      opts.log?.warn({ err: (err as Error)?.message }, 'semaine : génération Gemini en échec, repli heuristique');
      fallbackNote = `L’assistant IA n’a pas pu proposer de menu (${geminiFailureMessage(err)})${NBSP}: menu proposé automatiquement.`;
      review = null;
      generatedBy = 'heuristic';
    }
  }

  // Heuristique : repas non couverts par Gemini (ou tous).
  const accepted = review?.accepted ?? [];
  const acceptedIds = new Set(accepted.map((a) => a.mealId));
  const remaining = slots.filter((s) => !acceptedIds.has(s.mealId));
  const acceptedAsFixed: PlannerFixedMeal[] = accepted.map((a) => {
    const s = slots.find((x) => x.mealId === a.mealId) as PlannerSlot;
    return { mealId: a.mealId, date: s.date, slot: s.slot, kind: a.kind, recipeId: a.recipeId };
  });
  const acceptedCost = accepted.reduce((sum, a) => {
    const r = a.recipeId ? data.plannerById.get(a.recipeId) : undefined;
    const s = slots.find((x) => x.mealId === a.mealId) as PlannerSlot;
    return sum + (r?.costPerServingCents != null ? r.costPerServingCents * Math.max(1, s.servings) : 0);
  }, 0);
  const acceptedRecipeKeys = accepted.flatMap((a) => (a.recipeId ? (data.plannerById.get(a.recipeId)?.ingredientKeys ?? []) : []));
  const expiringLeft: ExpiringItem[] = data.expiring.filter((e) => !acceptedRecipeKeys.some((k) => keysMatch(k, e.key)));
  let heuristicAssignments: HeuristicAssignment[] = [];
  let heuristicNotes = '';
  let heuristicConstraintNotes: string[] = [];
  if (remaining.length) {
    // Régénération : les recettes actuellement prévues sur ces repas comptent comme « utilisées
    // cette semaine » pour que le nouveau menu soit différent (sans les interdire : si les recettes
    // manquent, elles peuvent revenir plutôt que de laisser des repas vides).
    const previousRecipeByMeal: Record<Uuid, Uuid> = {};
    for (const t of targets) if (t.recipe_id) previousRecipeByMeal[t.id] = t.recipe_id;
    const regenerating = Object.keys(previousRecipeByMeal).length > 0;
    const h = planWeekHeuristic({
      today,
      recipes: data.plannerRecipes,
      slots: remaining,
      fixed: [...fixed, ...acceptedAsFixed],
      recentUse: data.recentUse,
      // Graine tirée du menu actuel : chaque régénération part du menu affiché et en propose un
      // autre, de façon reproductible (mêmes données → même proposition).
      variationSeed: regenerating ? menuSeed(previousRecipeByMeal) : 0,
      previousRecipeByMeal,
      budgetRemainingCents: budgetRemaining == null ? null : budgetRemaining - acceptedCost,
      expiring: expiringLeft,
      plannedLeftovers,
      maxLeftovers: parsed.leftovers?.wanted && parsed.leftovers.max ? parsed.leftovers.max : undefined,
      economy,
      constraints: cons,
    });
    heuristicAssignments = h.assignments;
    heuristicNotes = h.notes;
    heuristicConstraintNotes = h.constraintNotes ?? [];
  }

  // Notes de génération.
  let notes: string;
  if (generatedBy === 'gemini' && review) {
    const parts = [geminiNotes.trim()];
    if (review.rejectedMealIds.length) {
      const n = review.rejectedMealIds.length;
      parts.push(
        `${n} proposition${n > 1 ? 's' : ''} de l’assistant ${n > 1 ? 'ont été remplacées' : 'a été remplacée'} automatiquement (${countBy(review.reasons)}).`,
      );
    }
    if (review.newDrafts.length) {
      parts.push(`Nouvelle${review.newDrafts.length > 1 ? 's' : ''} recette${review.newDrafts.length > 1 ? 's' : ''}${NBSP}: ${review.newDrafts.map((d) => `«${NBSP}${d.title}${NBSP}»`).join(', ')}.`);
    }
    // Explications des consignes pour les repas recalculés (répétitions, consignes non tenues…).
    parts.push(...heuristicConstraintNotes);
    notes = parts.filter(Boolean).join(' ');
  } else {
    notes = [fallbackNote, heuristicNotes].filter(Boolean).join(' ');
  }
  const summary = instructionsSummary(parsed, { ai: generatedBy === 'gemini' });
  if (summary.length) notes = [notes, ...summary].filter(Boolean).join(' ');
  const servingsOf = (mealId: Uuid) => slots.find((x) => x.mealId === mealId)?.servings ?? 1;
  const savingsNote = promoSavingsNote(
    [
      ...accepted.filter((a) => a.kind === 'recipe' && a.recipeId).map((a) => ({ recipeId: a.recipeId, servings: servingsOf(a.mealId) })),
      ...heuristicAssignments.filter((a) => a.kind === 'recipe' && a.recipeId).map((a) => ({ recipeId: a.recipeId, servings: servingsOf(a.mealId) })),
    ],
    data.plannerById,
    economy,
    // Notes de l'heuristique : elles annoncent déjà le mode économies.
    economy && generatedBy === 'gemini',
  );
  if (savingsNote) notes = [notes, savingsNote].filter(Boolean).join(' ');

  // Écriture : nouvelles recettes puis repas, en une transaction.
  const newDrafts = review?.newDrafts ?? [];
  const createdRecipes: { id: Uuid; title: string; ingredientCount: number }[] = [];
  await db.tx(async (tx) => {
    const draftIds: Uuid[] = [];
    for (const d of newDrafts) {
      const prepared = prepareRecipe(RecipeInputSchema.parse({ ...d, origin: 'gemini' }));
      const id = await insertRecipe(tx, householdId, userId, prepared);
      draftIds.push(id);
      createdRecipes.push({ id, title: prepared.title, ingredientCount: prepared.ingredients.length });
    }
    const all: { mealId: Uuid; kind: MealKind; recipeId: Uuid | null; leftovers: Uuid | null; note: string | null; title?: string | null }[] = [
      ...accepted.map((a) => ({
        mealId: a.mealId,
        kind: a.kind,
        recipeId: a.newDraftIndex != null ? draftIds[a.newDraftIndex] : a.recipeId,
        leftovers: a.leftoversOfMealId,
        note: a.note,
      })),
      ...heuristicAssignments.map((a) => ({ mealId: a.mealId, kind: a.kind, recipeId: a.recipeId, leftovers: a.leftoversOfMealId, note: a.note, title: a.titleOverride ?? null })),
    ];
    if (all.length) {
      await tx.exec(
        `UPDATE meals m SET kind = v.kind, recipe_id = v.recipe_id, leftovers_of_meal_id = v.leftovers, note = v.note,
                title_override = v.title, status = 'planned', skipped_reason = NULL, skipped_action = NULL, cooked_at = NULL,
                updated_at = now()
           FROM unnest($2::uuid[], $3::text[], $4::uuid[], $5::uuid[], $6::text[], $7::text[]) AS v(id, kind, recipe_id, leftovers, note, title)
          WHERE m.id = v.id AND m.household_id = $1`,
        [
          householdId,
          all.map((a) => a.mealId),
          all.map((a) => a.kind),
          all.map((a) => a.recipeId),
          all.map((a) => a.leftovers),
          all.map((a) => a.note),
          all.map((a) => a.title ?? null),
        ],
      );
    }
    await tx.exec(`UPDATE weeks SET generated_by = $3, generation_notes = $4, updated_at = now() WHERE id = $1 AND household_id = $2`, [
      week.id,
      householdId,
      generatedBy,
      notes || null,
    ]);
  });

  for (const r of createdRecipes) {
    await logEvent(db, { householdId, userId, type: 'recipe_created', payload: { recipeId: r.id, title: r.title, origin: 'gemini', ingredientCount: r.ingredientCount, via: 'week.generate' } });
  }
  await logEvent(db, {
    householdId,
    userId,
    type: 'menu_generated',
    payload: {
      weekStart: week.start_date,
      generatedBy,
      mealCount: targets.length,
      mealIds: body.mealIds ?? null,
      corrected: review?.rejectedMealIds.length ?? 0,
      newRecipes: createdRecipes.map((r) => r.title),
      instructions: body.instructions || null,
      economy,
      understoodInstructions: parsed.understood,
      ignoredInstructions: parsed.ignored,
    },
  });

  if (createdRecipes.length && gemini.configured) {
    const ids = createdRecipes.map((r) => r.id);
    runInBackground(opts.log, 'week.new-recipes', async () => {
      const keys = await db.many<{ ingredient_key: string }>('SELECT DISTINCT ingredient_key FROM recipe_ingredients WHERE recipe_id = ANY($1::uuid[])', [ids]);
      if (keys.length) await matchIngredientsWithGemini(db, householdId, keys.map((k) => k.ingredient_key), { gemini });
      if (settings.autoRecipeImages && opts.mediaDir) {
        for (const id of ids) await generateRecipeImage(db, opts.mediaDir, householdId, id, { gemini }).catch(() => undefined);
      }
    });
  }

  const fresh = await db.one<WeekRow>(`SELECT ${WEEK_COLUMNS} FROM weeks WHERE id = $1 AND household_id = $2`, [week.id, householdId]);
  const detail = await buildWeekDetail(db, householdId, fresh, household, today);
  return { ...detail, understoodInstructions: parsed.understood, ignoredInstructions: parsed.ignored };
}

/** Recettes présentées à Gemini (codes R1…), les plus pertinentes d'abord. */
export function buildPromptRecipes(data: PlanningData): PromptRecipe[] {
  const freq = { often: 0, sometimes: 1, rarely: 3 } as Record<string, number>;
  const sorted = [...data.recipes].sort(
    (a, b) =>
      Number(b.isFavorite) - Number(a.isFavorite) ||
      (freq[a.frequency ?? ''] ?? 2) - (freq[b.frequency ?? ''] ?? 2) ||
      b.timesCooked - a.timesCooked ||
      a.title.localeCompare(b.title, 'fr'),
  );
  return sorted.slice(0, MAX_PROMPT_RECIPES).map((r, i) => {
    const promo = data.plannerById.get(r.id);
    const perServing = promo?.promoSavingsPerServingCents ?? 0;
    return {
      code: `R${i + 1}`,
      recipe: r,
      kcalPerServing: data.kcal.get(r.id) ?? null,
      promo: perServing > 0 ? { perServingCents: perServing, items: promo?.promoItems ?? [] } : null,
    };
  });
}

/** Promotions de la semaine pour le prompt (mode économies) : libellé, prix, remise, fin, recettes concernées (codes R…). */
export function promoLinesFor(data: PlanningData, promptRecipes: PromptRecipe[]): string[] {
  const codeById = new Map(promptRecipes.map((p) => [p.recipe.id, p.code]));
  const codesByOffer = new Map<number, string[]>();
  for (const [recipeId, s] of data.promo.savings) {
    const code = codeById.get(recipeId);
    if (!code) continue;
    for (const item of s.items) codesByOffer.set(item.offer.product.id, [...(codesByOffer.get(item.offer.product.id) ?? []), code]);
  }
  return promptOffers(data.promo, MAX_PROMPT_PROMOS).map((o) => {
    const codes = codesByOffer.get(o.product.id);
    return offerPromptLine(o, codes?.length ? `recettes ${codes.slice(0, 6).join(', ')}` : undefined);
  });
}
