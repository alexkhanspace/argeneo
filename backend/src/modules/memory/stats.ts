import type { IsoDate, RayonCode, StatsResponse, Uuid } from '@shared/api-types';
import type { Queryable } from '../../db/pool';
import { RAYON_BY_CODE } from '../../domain/reference';
import { addDays, mondayOf, todayParis } from '../../lib/dates';
import { getRecipeSummaries } from '../recipes/service';

/**
 * Statistiques du foyer (GET /api/stats?weeks=12), sur les `weeks` dernières semaines
 * (semaine en cours comprise), sans remonter avant le début d'activité du foyer.
 *
 * Définitions (voir API.md) :
 *  - repas comptés : `kind` « recipe » ou « leftovers » (hors repas à l'extérieur / libres), hors créneaux
 *    « à planifier » restés vides (créés en affichant une semaine) ;
 *  - estimé : Σ `meals.estimated_cost_cents` de la semaine, hors repas reportés (comptés à leur
 *    nouvelle date) — même règle que le budget conseillé ; null si aucun coût connu (somme nulle) ;
 *  - réel : Σ `expenses`, rattachées à leur semaine de menu, sinon à la semaine du ticket ;
 *  - coût moyen par repas / par portion : repas non annulés ayant un coût estimé (> 0 : un coût nul
 *    signifie des prix inconnus) ;
 *  - taux de « non cuisiné » par jour : repas passés (jusqu'à aujourd'hui) ;
 *  - dépenses par rayon : Σ `estimated_cents` des articles cochés des listes terminées sur la période ;
 *  - placard : produits utilisés / jetés sur la période.
 */

export const TOP_RECIPES_LIMIT = 5;
// Créneau « à planifier » vide (isToPlan de weeks/service.ts) : créé dès qu'on affiche la semaine, ce n'est pas un repas prévu.
const MEAL_KINDS =
  "(m.kind IN ('recipe', 'leftovers') AND NOT (m.kind = 'recipe' AND m.recipe_id IS NULL AND m.title_override IS NULL AND m.status = 'planned'))";
// Repas renseigné (hasContent de weeks/service.ts).
const HAS_CONTENT =
  "(m.recipe_id IS NOT NULL OR m.kind IN ('leftovers', 'out') OR m.status <> 'planned' OR m.title_override IS NOT NULL)";
const NOT_POSTPONED = "NOT (m.status = 'skipped' AND coalesce(m.skipped_action, '') = 'postponed')";

function n(v: unknown): number {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
}

function nOrNull(v: unknown): number | null {
  if (v == null) return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
}

function round3(x: number): number {
  return Math.round(x * 1000) / 1000;
}

/**
 * Période couverte : lundi de début (borné au début d'activité du foyer) → dimanche de la semaine en cours.
 * Début d'activité : création du foyer, premier repas renseigné ou première dépense. Une semaine affichée
 * (ensureWeek crée la semaine et ses créneaux vides) ne compte pas : la consulter ne change pas les stats.
 */
export async function statsPeriod(db: Queryable, householdId: Uuid, weeks: number, today: IsoDate): Promise<{ from: IsoDate; to: IsoDate; mondays: IsoDate[] }> {
  const current = mondayOf(today);
  const requested = addDays(current, -7 * (weeks - 1));
  const first = await db.one<{ first_day: IsoDate | null }>(
    `SELECT LEAST(
        (h.created_at AT TIME ZONE 'Europe/Paris')::date,
        (SELECT min(m.date) FROM meals m WHERE m.household_id = h.id AND ${HAS_CONTENT}),
        (SELECT min(date) FROM expenses WHERE household_id = h.id)
      ) AS first_day
       FROM households h WHERE h.id = $1`,
    [householdId],
    'Foyer introuvable.',
  );
  const activityStart = first.first_day ? mondayOf(first.first_day) : current;
  let from = activityStart > requested ? activityStart : requested;
  if (from > current) from = current;
  const mondays: IsoDate[] = [];
  for (let d = from; d <= current; d = addDays(d, 7)) mondays.push(d);
  return { from, to: addDays(current, 6), mondays };
}

export async function getStats(db: Queryable, householdId: Uuid, weeks: number, today: IsoDate = todayParis()): Promise<StatsResponse> {
  const { from, to, mondays } = await statsPeriod(db, householdId, weeks, today);
  const pastEnd = today < to ? today : to;

  const [household, weekRows, expenseRows, top, costs, weekdayRows, reasonRows, rayonRows, pantry] = await Promise.all([
    db.one<{ weekly_budget_cents: number | null }>('SELECT weekly_budget_cents FROM households WHERE id = $1', [householdId], 'Foyer introuvable.'),
    db.many<{ week_start: IsoDate; budget_cents: number | null; estimated: string | null; planned: number; cooked: number; skipped: number }>(
      `SELECT w.start_date AS week_start, w.budget_cents,
              nullif(sum(m.estimated_cost_cents) FILTER (WHERE m.estimated_cost_cents IS NOT NULL AND ${NOT_POSTPONED}), 0) AS estimated,
              count(m.id) FILTER (WHERE ${MEAL_KINDS})::int AS planned,
              count(m.id) FILTER (WHERE ${MEAL_KINDS} AND m.status = 'cooked')::int AS cooked,
              count(m.id) FILTER (WHERE ${MEAL_KINDS} AND m.status = 'skipped')::int AS skipped
         FROM weeks w
         LEFT JOIN meals m ON m.week_id = w.id AND m.household_id = w.household_id
        WHERE w.household_id = $1 AND w.start_date BETWEEN $2::date AND $3::date
        GROUP BY w.start_date, w.budget_cents`,
      [householdId, from, to],
    ),
    db.many<{ week_start: IsoDate; total: string }>(
      `SELECT week_start, total FROM (
         SELECT coalesce(w.start_date, e.date - (extract(isodow FROM e.date)::int - 1)) AS week_start,
                sum(e.amount_cents)::bigint AS total
           FROM expenses e
           LEFT JOIN weeks w ON w.id = e.week_id AND w.household_id = e.household_id
          WHERE e.household_id = $1
          GROUP BY 1
       ) t
       WHERE week_start BETWEEN $2::date AND $3::date`,
      [householdId, from, to],
    ),
    db.many<{ recipe_id: Uuid; count: number; last_date: IsoDate }>(
      `SELECT m.recipe_id, count(*)::int AS count, max(m.date) AS last_date
         FROM meals m
         JOIN recipes r ON r.id = m.recipe_id AND r.household_id = m.household_id
        WHERE m.household_id = $1 AND m.status = 'cooked' AND m.date BETWEEN $2::date AND $3::date
        GROUP BY m.recipe_id
        ORDER BY count DESC, last_date DESC, m.recipe_id
        LIMIT ${TOP_RECIPES_LIMIT}`,
      [householdId, from, to],
    ),
    db.one<{ meals: number; total: string | null; portion_total: string | null; servings: string | null }>(
      `SELECT count(*)::int AS meals,
              sum(m.estimated_cost_cents) AS total,
              sum(m.estimated_cost_cents) FILTER (WHERE coalesce(m.servings_override, m.servings) > 0) AS portion_total,
              sum(coalesce(m.servings_override, m.servings)) FILTER (WHERE coalesce(m.servings_override, m.servings) > 0) AS servings
         FROM meals m
        WHERE m.household_id = $1 AND ${MEAL_KINDS} AND m.status <> 'skipped'
          AND m.estimated_cost_cents > 0 AND m.date BETWEEN $2::date AND $3::date`,
      [householdId, from, to],
    ),
    db.many<{ wd: number; planned: number; skipped: number }>(
      `SELECT extract(isodow FROM m.date)::int AS wd, count(*)::int AS planned,
              count(*) FILTER (WHERE m.status = 'skipped')::int AS skipped
         FROM meals m
        WHERE m.household_id = $1 AND ${MEAL_KINDS} AND m.date BETWEEN $2::date AND $3::date
        GROUP BY 1`,
      [householdId, from, pastEnd],
    ),
    db.many<{ reason: string; count: number }>(
      `SELECT mode() WITHIN GROUP (ORDER BY btrim(m.skipped_reason)) AS reason, count(*)::int AS count
         FROM meals m
        WHERE m.household_id = $1 AND m.status = 'skipped' AND m.date BETWEEN $2::date AND $3::date
          AND m.skipped_reason IS NOT NULL AND btrim(m.skipped_reason) <> ''
        GROUP BY f_norm(btrim(m.skipped_reason))
        ORDER BY count DESC, reason
        LIMIT 5`,
      [householdId, from, to],
    ),
    db.many<{ rayon: string; cents: string }>(
      `SELECT i.rayon, sum(i.estimated_cents)::bigint AS cents
         FROM shopping_items i
         JOIN shopping_lists l ON l.id = i.list_id AND l.household_id = i.household_id
        WHERE i.household_id = $1 AND i.checked AND i.estimated_cents IS NOT NULL
          AND l.status IN ('done', 'archived') AND l.completed_at IS NOT NULL
          AND l.completed_at >= ($2::date)::timestamp AT TIME ZONE 'Europe/Paris'
          AND l.completed_at < ($3::date + 1)::timestamp AT TIME ZONE 'Europe/Paris'
        GROUP BY i.rayon`,
      [householdId, from, to],
    ),
    db.one<{ thrown: number; used: number }>(
      `SELECT count(*) FILTER (WHERE status = 'thrown')::int AS thrown,
              count(*) FILTER (WHERE status = 'used')::int AS used
         FROM pantry_items
        WHERE household_id = $1 AND status IN ('used', 'thrown')
          AND coalesce(consumed_at, updated_at) >= ($2::date)::timestamp AT TIME ZONE 'Europe/Paris'
          AND coalesce(consumed_at, updated_at) < ($3::date + 1)::timestamp AT TIME ZONE 'Europe/Paris'`,
      [householdId, from, to],
    ),
  ]);

  // --- Semaines ---------------------------------------------------------------
  const byWeek = new Map(weekRows.map((w) => [w.week_start, w]));
  const actualByWeek = new Map(expenseRows.map((e) => [e.week_start, n(e.total)]));
  const weekStats: StatsResponse['weeks'] = mondays.map((monday) => {
    const w = byWeek.get(monday);
    return {
      weekStart: monday,
      budgetCents: w?.budget_cents ?? household.weekly_budget_cents ?? null,
      estimatedCents: nOrNull(w?.estimated),
      actualCents: actualByWeek.has(monday) ? (actualByWeek.get(monday) as number) : null,
      mealsPlanned: w?.planned ?? 0,
      mealsCooked: w?.cooked ?? 0,
      mealsSkipped: w?.skipped ?? 0,
    };
  });

  // --- Recettes les plus cuisinées ------------------------------------------------
  const summaries = top.length ? await getRecipeSummaries(db, householdId, top.map((t) => t.recipe_id)) : new Map();
  const topRecipes = top.flatMap((t) => {
    const recipe = summaries.get(t.recipe_id);
    return recipe ? [{ recipe, count: t.count }] : [];
  });

  // --- Coûts moyens --------------------------------------------------------------
  const avgCostPerMealCents = costs.meals > 0 && costs.total != null ? Math.round(n(costs.total) / costs.meals) : null;
  const servings = n(costs.servings);
  const avgCostPerPortionCents = servings > 0 && costs.portion_total != null ? Math.round(n(costs.portion_total) / servings) : null;

  // --- Non cuisinés par jour ------------------------------------------------------
  const byWd = new Map(weekdayRows.map((r) => [r.wd, r]));
  const skipRateByWeekday = [1, 2, 3, 4, 5, 6, 7].map((isoWeekday) => {
    const r = byWd.get(isoWeekday);
    const planned = r?.planned ?? 0;
    return { isoWeekday, planned, rate: planned > 0 ? round3((r?.skipped ?? 0) / planned) : 0 };
  });

  // --- Dépenses par rayon ---------------------------------------------------------
  const rayonTotals = new Map<RayonCode, number>();
  for (const r of rayonRows) {
    const code = (RAYON_BY_CODE.has(r.rayon as RayonCode) ? r.rayon : 'autre') as RayonCode;
    rayonTotals.set(code, (rayonTotals.get(code) ?? 0) + n(r.cents));
  }
  const spendByRayon = [...rayonTotals.entries()]
    .filter(([, cents]) => cents > 0)
    .map(([rayon, cents]) => ({ rayon, cents }))
    .sort((a, b) => b.cents - a.cents || (RAYON_BY_CODE.get(a.rayon)?.order ?? 99) - (RAYON_BY_CODE.get(b.rayon)?.order ?? 99));

  // --- Totaux ---------------------------------------------------------------------
  const sumOrNull = (xs: (number | null)[]) => (xs.some((x) => x != null) ? xs.reduce<number>((s, x) => s + (x ?? 0), 0) : null);
  const actuals = weekStats.map((w) => w.actualCents).filter((x): x is number => x != null);

  return {
    weeks: weekStats,
    topRecipes,
    avgCostPerMealCents,
    avgCostPerPortionCents,
    skipRateByWeekday,
    spendByRayon,
    pantryThrownCount: pantry.thrown,
    pantryUsedCount: pantry.used,
    period: { from, to, weeks: mondays.length },
    totals: {
      budgetCents: sumOrNull(weekStats.map((w) => w.budgetCents)),
      estimatedCents: sumOrNull(weekStats.map((w) => w.estimatedCents)),
      actualCents: sumOrNull(weekStats.map((w) => w.actualCents)),
      mealsPlanned: weekStats.reduce((s, w) => s + w.mealsPlanned, 0),
      mealsCooked: weekStats.reduce((s, w) => s + w.mealsCooked, 0),
      mealsSkipped: weekStats.reduce((s, w) => s + w.mealsSkipped, 0),
      avgWeeklyActualCents: actuals.length ? Math.round(actuals.reduce((s, x) => s + x, 0) / actuals.length) : null,
    },
    skipReasons: reasonRows.map((r) => ({ reason: r.reason, count: r.count })),
  };
}
