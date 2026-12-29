import type { FastifyBaseLogger } from 'fastify';
import type { RecipeSummary, SwapMode, SwapProposal, Uuid } from '@shared/api-types';
import type { Queryable } from '../../db/pool';
import { formatEurosFr } from '../../domain/budget';
import { daysBetween, todayParis } from '../../lib/dates';
import { conflict } from '../../lib/errors';
import { getGemini, type GeminiClient } from '../../services/gemini';
import { loadRecipesNutrition } from '../nutrition/store';
import { buildHouseholdContext, contextToPrompt } from '../../services/gemini/context';
import { parseRecipeDraft } from '../recipes/draft';
import { isCompatible, normName } from '../recipes/ingredients';
import { formatMinutesFr, joinFr } from './attendance';
import { offerPromptLine, promptOffers } from '../catalog/deals';
import { effectiveCostPerServing, eligible, keysMatch, scoreRecipe, type ExpiringItem, type PlannerRecipe } from './heuristic';
import { loadPlanningData, parsePlanningInstructions, plannerSlotFor, presentOf, type PlanningData } from './planner';
import { applicableConstraints, constraintMatches, resolveSlotRules, rulesText, satisfiesRules, type PlanConstraint, type SlotRules } from './constraints';
import { buildSwapPrompt, mealLabelFr, shortDayFr, SWAP_SYSTEM, swapResponseSchema, type SwapIdea } from './prompts';
import { buildWeek, loadMealRow, loadWeekRow, slotOrderKey } from './service';
import { getHouseholdRow } from '../household/service';

/**
 * POST /meals/:id/swap — 2 à 3 propositions pour changer un plat :
 *   - recettes du foyer compatibles avec les présents (allergies, régimes), adaptées au
 *     créneau, absentes du reste de la semaine, classées selon le mode :
 *       other (score du planificateur), cheaper (coût par portion, promotions de la semaine
 *       déduites), faster (temps total),
 *       healthier (kcal, légumes, poisson…), use_expiring (produits du placard à DLC proche) ;
 *   - + 1 idée nouvelle de Gemini (brouillon, non enregistré) si l'IA est configurée.
 * Consignes : celles de la dernière génération de la semaine, les consignes permanentes du foyer
 * (settings.plannerInstructions) et `instructions` sont lues (constraints.ts) : les recettes
 * interdites ne sont jamais proposées, celles qui respectent les exigences du repas (« viande à
 * chaque repas », « poisson le vendredi » tenu par le plat actuel…) passent en premier ; l'idée de
 * Gemini est vérifiée de même.
 * Pour appliquer une recette existante : PATCH /meals/:id { recipeId } ; pour une idée :
 * POST /recipes (brouillon) puis PATCH /meals/:id.
 */

/** Consignes de la dernière génération complète de la semaine (journal des événements). */
export async function loadWeekInstructions(db: Queryable, householdId: Uuid, weekStart: string): Promise<string | null> {
  const row = await db.maybeOne<{ instructions: string | null }>(
    `SELECT payload->>'instructions' AS instructions FROM events
      WHERE household_id = $1 AND type = 'menu_generated' AND payload->>'weekStart' = $2
      ORDER BY (payload->'mealIds' IS NULL OR jsonb_typeof(payload->'mealIds') = 'null') DESC, id DESC
      LIMIT 1`,
    [householdId, weekStart],
  );
  return row?.instructions?.trim() || null;
}

const NBSP = '\u00a0';
const HEALTHY_TAGS = ['légumes', 'legumes', 'healthy', 'léger', 'leger', 'équilibré', 'equilibre', 'végétarien', 'vegetarien', 'salade', 'soupe', 'vapeur', 'poisson', 'protéiné'];
const HEAVY_TAGS = ['friture', 'frit', 'fromage', 'gratin', 'raclette', 'fondue', 'burger', 'pizza', 'charcuterie', 'crème'];

interface Candidate {
  r: PlannerRecipe;
  summary: RecipeSummary;
  base: number;
  expiring: ExpiringItem[];
}

function healthScore(c: Candidate): number {
  const tags = c.r.tags.map((t) => t.toLocaleLowerCase('fr-FR'));
  let s = 0;
  if (c.r.kcalPerServing != null) s += (700 - c.r.kcalPerServing) / 200;
  s += Math.min(2, tags.filter((t) => HEALTHY_TAGS.includes(t)).length);
  s -= Math.min(2, tags.filter((t) => HEAVY_TAGS.includes(t)).length);
  if (c.r.course === 'salad' || c.r.course === 'soup') s += 1;
  if (c.r.dietFlags.includes('poisson')) s += 0.5;
  if (!c.r.dietFlags.includes('viande') && !c.r.dietFlags.includes('poisson') && !c.r.dietFlags.includes('fruits_de_mer')) s += 0.5;
  if (c.r.dietFlags.includes('porc')) s -= 0.3;
  return s;
}

function otherReason(c: Candidate, today: string): string {
  const s = c.summary;
  const bits: string[] = [];
  if (c.expiring.length) bits.push(`utilise ${joinFr(c.expiring.map((e) => e.label.toLocaleLowerCase('fr-FR')))}`);
  if (s.isFavorite) bits.push('un de vos favoris');
  if (s.frequency === 'often') bits.push('souvent faite à la maison');
  if (s.avgRating != null && s.avgRating >= 3) bits.push(`bien notée (${String(s.avgRating).replace('.', ',')}/4)`);
  if (s.lastCookedAt) {
    const days = daysBetween(s.lastCookedAt, today);
    if (days >= 21) bits.push(`pas cuisinée depuis ${Math.floor(days / 7)} semaines`);
  } else if (s.timesCooked === 0) bits.push(`jamais cuisinée${NBSP}: à découvrir`);
  if (s.totalMinutes != null) bits.push(`prête en ${formatMinutesFr(s.totalMinutes)}`);
  if (!bits.length) return 'Une autre idée parmi vos recettes.';
  const text = bits.slice(0, 2).join(', ');
  return `${text.charAt(0).toLocaleUpperCase('fr-FR')}${text.slice(1)}.`;
}

function reasonFor(mode: SwapMode, c: Candidate, current: RecipeSummary | null, today: string, currentPlanner: PlannerRecipe | null = null): string {
  const s = c.summary;
  switch (mode) {
    case 'cheaper': {
      const eff = effectiveCostPerServing(c.r);
      if (eff != null) {
        const save = c.r.promoSavingsPerServingCents ?? 0;
        const promo = save > 0 && c.r.promoItems?.length ? `, grâce aux promos (${joinFr(c.r.promoItems.slice(0, 3).map((x) => x.toLocaleLowerCase('fr-FR')))})` : save > 0 ? ', grâce aux promos' : '';
        const cur = currentPlanner ? effectiveCostPerServing(currentPlanner) : (current?.costPerServingCents ?? null);
        return cur != null
          ? `${formatEurosFr(eff)} la portion au lieu de ${formatEurosFr(cur)}${promo}.`
          : `${formatEurosFr(eff)} la portion${promo}.`;
      }
      return otherReason(c, today);
    }
    case 'faster':
      if (s.totalMinutes != null) {
        return current?.totalMinutes != null
          ? `Prête en ${formatMinutesFr(s.totalMinutes)} (au lieu de ${formatMinutesFr(current.totalMinutes)}).`
          : `Prête en ${formatMinutesFr(s.totalMinutes)}.`;
      }
      return otherReason(c, today);
    case 'healthier': {
      const tags = c.r.tags.map((t) => t.toLocaleLowerCase('fr-FR'));
      if (c.r.kcalPerServing != null) return `Plus léger${NBSP}: ${Math.round(c.r.kcalPerServing)}${NBSP}kcal par portion.`;
      if (tags.some((t) => t.startsWith('légume') || t.startsWith('legume'))) return 'Riche en légumes.';
      if (c.r.course === 'soup') return 'Une soupe légère et réconfortante.';
      if (c.r.course === 'salad') return 'Une salade fraîche et équilibrée.';
      if (c.r.dietFlags.includes('poisson')) return 'Du poisson au menu.';
      if (!c.r.dietFlags.includes('viande')) return 'Un plat végétarien.';
      return otherReason(c, today);
    }
    case 'use_expiring':
      if (c.expiring.length) {
        return `Utilise ${joinFr(c.expiring.map((e) => `${e.label.toLocaleLowerCase('fr-FR')}${e.expiryDate ? ` (à consommer avant le ${shortDayFr(e.expiryDate)})` : ''}`))}.`;
      }
      return otherReason(c, today);
    default:
      return otherReason(c, today);
  }
}

/** Classe les candidats selon le mode ; ceux qui ne répondent pas au mode sont relégués après. */
export function rankCandidates(
  mode: SwapMode,
  cands: Candidate[],
  current: RecipeSummary | null,
  currentPlanner: PlannerRecipe | null = null,
): { matching: Candidate[]; others: Candidate[] } {
  const byBase = [...cands].sort((a, b) => b.base - a.base || a.r.title.localeCompare(b.r.title, 'fr'));
  let matching: Candidate[];
  switch (mode) {
    case 'cheaper': {
      // Coût par portion promotions de la semaine déduites (recette actuelle comprise).
      const cur = currentPlanner ? effectiveCostPerServing(currentPlanner) : (current?.costPerServingCents ?? null);
      matching = byBase
        .filter((c) => {
          const eff = effectiveCostPerServing(c.r);
          return eff != null && (cur == null || eff < cur);
        })
        .sort((a, b) => (effectiveCostPerServing(a.r) as number) - (effectiveCostPerServing(b.r) as number) || b.base - a.base);
      break;
    }
    case 'faster':
      matching = byBase
        .filter((c) => c.r.totalMinutes != null && (current?.totalMinutes == null || c.r.totalMinutes < current.totalMinutes))
        .sort((a, b) => (a.r.totalMinutes as number) - (b.r.totalMinutes as number) || b.base - a.base);
      break;
    case 'healthier':
      matching = byBase.map((c) => ({ c, h: healthScore(c) })).filter((x) => x.h > 0).sort((a, b) => b.h - a.h || b.c.base - a.c.base).map((x) => x.c);
      break;
    case 'use_expiring':
      matching = byBase.filter((c) => c.expiring.length > 0).sort((a, b) => b.expiring.length - a.expiring.length || b.base - a.base);
      break;
    default:
      matching = byBase;
  }
  const ids = new Set(matching.map((c) => c.r.id));
  return { matching, others: byBase.filter((c) => !ids.has(c.r.id)) };
}

export async function proposeSwaps(
  db: Queryable,
  householdId: Uuid,
  mealId: Uuid,
  body: { mode: SwapMode; instructions?: string; useAi?: boolean; excludeRecipeIds?: Uuid[] },
  opts: { gemini?: GeminiClient; log?: FastifyBaseLogger } = {},
): Promise<SwapProposal[]> {
  const today = todayParis();
  const row = await loadMealRow(db, householdId, mealId);
  if (row.status !== 'planned') throw conflict('Ce repas est déjà passé : il ne peut plus être changé.');
  const [week, household] = await Promise.all([loadWeekRow(db, householdId, row.week_id), getHouseholdRow(db, householdId)]);
  const build = await buildWeek(db, householdId, week, { ...household, meal_slots: [...new Set([...household.meal_slots, row.slot])] });
  const data: PlanningData = await loadPlanningData(db, householdId, build, today);
  const baseSlot = plannerSlotFor(data, row);
  // Consignes de la semaine (dernière génération), permanentes et de la demande.
  const weekInstructions = await loadWeekInstructions(db, householdId, week.start_date);
  // La consigne de la demande l'emporte : elle passe au niveau « ponctuel », les consignes de la semaine
  // rejoignent alors les consignes permanentes (moins prioritaires).
  const permanent = household.settings?.plannerInstructions ?? null;
  const parsed = body.instructions
    ? parsePlanningInstructions(data, body.instructions, [weekInstructions, permanent].filter(Boolean).join('. ') || null)
    : parsePlanningInstructions(data, weekInstructions, permanent);
  const excluded = new Set(body.excludeRecipeIds ?? []);
  const applicable = parsed.constraints.length ? applicableConstraints(parsed.constraints, { date: row.date, slot: row.slot, presentNames: baseSlot.presentNames }) : [];
  const currentForRules = row.recipe_id ? (data.plannerById.get(row.recipe_id) ?? null) : null;
  // Exigences de quantité tenues par le plat actuel (« poisson le vendredi ») : à conserver.
  const kept: PlanConstraint[] = applicable.filter(
    (c) => c.mode === 'require' && (c.quantity.type === 'atLeast' || c.quantity.type === 'perDay') && !!currentForRules && constraintMatches(c, currentForRules),
  );
  const rules: SlotRules | null = applicable.length ? resolveSlotRules(applicable, kept) : null;
  const slot = rules?.maxMinutes != null ? { ...baseSlot, maxMinutes: Math.min(rules.maxMinutes, baseSlot.maxMinutes ?? Infinity) } : baseSlot;
  const dto = build.mealsById.get(mealId);
  const current = row.recipe_id ? (build.recipes.get(row.recipe_id) ?? null) : null;
  const usedElsewhere = new Set(build.rows.filter((r) => r.id !== mealId && r.status !== 'skipped' && r.recipe_id).map((r) => r.recipe_id as Uuid));
  const summaries = new Map(data.recipes.map((r) => [r.id, r]));

  // Voisins (variété) : repas précédent et autres repas du même jour.
  const key = slotOrderKey(row.date, row.slot);
  const sorted = build.rows.filter((r) => r.recipe_id && r.id !== mealId && r.status !== 'skipped');
  const before = sorted.filter((r) => slotOrderKey(r.date, r.slot) < key);
  const neighbourIds = new Set<Uuid>([...(before.length ? [before[before.length - 1].recipe_id as Uuid] : []), ...sorted.filter((r) => r.date === row.date).map((r) => r.recipe_id as Uuid)]);
  const neighbours = [...neighbourIds].map((id) => data.plannerById.get(id)).filter((r): r is PlannerRecipe => !!r);
  const committed = build.meals.filter((m) => m.id !== mealId && m.estimatedCostCents != null).reduce((s, m) => s + (m.estimatedCostCents as number), 0);
  const toFill = build.rows.filter((r) => r.status === 'planned' && r.kind === 'recipe' && (!r.recipe_id || r.id === mealId)).length || 1;
  const target = data.budgetCents != null && slot.servings > 0 ? Math.max(1, data.budgetCents - committed) / (toFill * Math.max(1, slot.servings)) : null;

  // Recettes déjà au menu ailleurs dans la semaine : en dernier recours seulement (petit carnet de recettes).
  const elsewhere = new Map<Uuid, string>();
  for (const r of build.rows) {
    if (r.id !== mealId && r.status !== 'skipped' && r.recipe_id && !elsewhere.has(r.recipe_id)) elsewhere.set(r.recipe_id, mealLabelFr(r.date, r.slot));
  }
  const cands: Candidate[] = [];
  const reused: Candidate[] = [];
  /** Compatibles mais hors exigences des consignes : seulement s'il ne reste rien d'autre. */
  const offRule: Candidate[] = [];
  for (const r of data.plannerRecipes) {
    if (r.id === row.recipe_id || excluded.has(r.id) || !eligible(r, slot)) continue;
    if (rules?.forbid.some((c) => constraintMatches(c, r))) continue;
    const summary = summaries.get(r.id);
    if (!summary) continue;
    const d = scoreRecipe(r, slot, { neighbours, proteinCount: new Map(), targetPerServingCents: target, expiring: data.expiring, lastUse: (id) => data.recentUse[id] ?? data.plannerById.get(id)?.lastCookedAt ?? null });
    const expiring = data.expiring.filter((e) => (e.expiryDate == null || row.date <= e.expiryDate) && r.ingredientKeys.some((k) => keysMatch(k, e.key)));
    const conform = !rules || (satisfiesRules(r, rules) && (rules.maxMinutes == null || (r.totalMinutes != null && r.totalMinutes <= rules.maxMinutes)));
    (!conform ? offRule : usedElsewhere.has(r.id) ? reused : cands).push({ r, summary, base: d.score, expiring });
  }
  const currentPlanner = row.recipe_id ? (data.plannerById.get(row.recipe_id) ?? null) : null;
  const { matching, others } = rankCandidates(body.mode, cands, current, currentPlanner);
  const fallback = rankCandidates(body.mode, reused, current, currentPlanner);
  const outside = rankCandidates(body.mode, offRule, current, currentPlanner);

  // Idée Gemini (facultative, jamais bloquante).
  const gemini = opts.gemini ?? getGemini();
  let idea: SwapIdea | null = null;
  if (gemini.configured && body.useAi !== false) {
    try {
      const present = presentOf(data, mealId);
      const ex = slot.exclusions;
      const knownTitles = data.recipes.map((r) => r.title);
      const known = new Set(knownTitles.map((t) => normName(t)));
      const ctxText = contextToPrompt(await buildHouseholdContext(db, householdId));
      idea = await gemini.generateJson<SwapIdea>({
        label: 'week.swap',
        system: SWAP_SYSTEM,
        parts: buildSwapPrompt({
          householdText: ctxText,
          date: row.date,
          slot: row.slot,
          present: present.map((p) => ({ firstName: p.name.split(/\s+/)[0], allergens: p.allergens, diets: p.diets, dislikes: p.dislikes })),
          guests: row.guests,
          servings: dto?.servings ?? slot.servings,
          maxMinutes: slot.maxMinutes,
          current,
          mode: body.mode,
          instructions: body.instructions || null,
          expiring: data.expiring.map((e) => ({ label: e.label, expiryDate: e.expiryDate })),
          knownTitles,
          promos: body.mode === 'cheaper' ? promptOffers(data.promo, 20, ex).map((o) => offerPromptLine(o)) : [],
          rules: rules ? rulesText(rules) || null : null,
        }),
        schema: swapResponseSchema,
        temperature: 0.9,
        validate: (v) => {
          const o = (v ?? {}) as { recipe?: unknown; reason?: unknown };
          const draft = parseRecipeDraft(o.recipe ?? v, { origin: 'gemini', requireComplete: true });
          if (!isCompatible({ allergens: draft.allergens ?? [], dietFlags: draft.dietFlags ?? [] }, { allergens: ex.allergens, flags: ex.flags })) {
            throw new Error('recette incompatible avec les allergies ou régimes des présents');
          }
          if (known.has(normName(draft.title))) throw new Error('recette déjà connue du foyer');
          if (rules) {
            const subject = { title: draft.title, tags: draft.tags ?? [], course: draft.course ?? 'main', dietFlags: draft.dietFlags ?? [] };
            if (!satisfiesRules(subject, rules)) throw new Error('recette contraire aux consignes du foyer');
          }
          const reason = typeof o.reason === 'string' && o.reason.trim() ? o.reason.trim().slice(0, 300) : 'Une idée nouvelle de l’assistant.';
          return { draft, reason };
        },
      });
    } catch (err) {
      opts.log?.info({ err: (err as Error)?.message }, 'semaine : idée Gemini indisponible pour le changement de plat');
      idea = null;
    }
  }

  // Jusqu'à 3 propositions : les meilleures selon le mode (+ l'idée Gemini), complétées au besoin.
  const wanted = idea ? 2 : 3;
  const picked = matching.slice(0, wanted);
  // Filtre précis (moins cher, plus rapide…) : on ne complète par d'autres plats que s'il en manque
  // vraiment (moins de 2) ; « au hasard » : toujours 3.
  const minTotal = body.mode === 'other' ? 3 : 2;
  for (const c of [...others, ...fallback.matching, ...fallback.others, ...outside.matching, ...outside.others]) {
    if (picked.length + (idea ? 1 : 0) >= minTotal) break;
    if (!picked.includes(c)) picked.push(c);
  }
  const offRuleIds = new Set(offRule.map((c) => c.r.id));
  const ruleLabel = rules ? [...rules.require.map((c) => c.label), ...(rules.timeBy ? [rules.timeBy.label] : [])] : [];
  const proposals: SwapProposal[] = picked.map((c) => {
    const isMatching = matching.includes(c) || fallback.matching.includes(c);
    const reason = reasonFor(isMatching ? body.mode : 'other', c, current, today, currentPlanner);
    const already = elsewhere.get(c.r.id);
    const off = offRuleIds.has(c.r.id) && ruleLabel.length ? ` Ne respecte pas la consigne ${ruleLabel.map((l) => `«${NBSP}${l}${NBSP}»`).join(', ')}.` : '';
    return {
      recipe: c.summary,
      draft: null,
      reason: `${already ? `${reason} Déjà prévue ${already} cette semaine.` : reason}${off}`,
      estimatedCostCents: c.summary.costPerServingCents != null ? Math.round(c.summary.costPerServingCents * Math.max(1, slot.servings)) : null,
    };
  });
  const nutrition = await loadRecipesNutrition(db, householdId, picked.map((c) => c.r.id));
  for (const p of proposals) if (p.recipe) p.nutrition = nutrition.get(p.recipe.id) ?? null;
  if (idea && proposals.length < 3) {
    const n = idea.draft.nutritionPerServing;
    proposals.push({ recipe: null, draft: idea.draft, reason: idea.reason, estimatedCostCents: null, nutrition: n ? { perPortion: n, coverage: 1, source: 'recipe' } : null });
  }
  return proposals;
}
