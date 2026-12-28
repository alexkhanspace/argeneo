import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { StatsResponse } from '@shared/api-types';
import { createTestContext, type TestClient, type TestContext } from '../../test/helpers';
import { addDays, mondayOf, todayParis } from '../../lib/dates';
import { createOtherHousehold, seedList, seedMeal, seedPantry, seedRecipe, seedWeek, type OtherHousehold } from './testutil';

let ctx: TestContext;
let owner: TestClient;
let other: OtherHousehold;
let hid: string;

const today = todayParis();
const M0 = mondayOf(today);
const W1 = addDays(M0, -7);
const W2 = addDays(M0, -14);
const LONG_AGO = new Date(Date.now() - 400 * 86_400_000).toISOString();

beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ctx.signupOwner();
  other = await createOtherHousehold(ctx);
  hid = owner.me.household.id;
  expect((await owner.patch('/api/household', { weeklyBudgetCents: 15000 })).statusCode).toBe(200);

  const lasagnes = await seedRecipe(ctx.db, hid, 'Lasagnes', { emoji: '🍝' });
  const quiche = await seedRecipe(ctx.db, hid, 'Quiche lorraine');

  // Semaine W2 (budget propre 120 €).
  await seedWeek(ctx.db, hid, W2, 12000);
  await seedMeal(ctx.db, hid, { date: W2, slot: 'lunch', recipeId: lasagnes, status: 'cooked', estimatedCents: 1000, servings: 4 });
  await seedMeal(ctx.db, hid, { date: W2, slot: 'dinner', recipeId: quiche, status: 'skipped', skippedReason: 'Pas eu le temps', skippedAction: 'cancelled', estimatedCents: 800 });
  await seedMeal(ctx.db, hid, {
    date: addDays(W2, 1),
    slot: 'dinner',
    recipeId: lasagnes,
    status: 'skipped',
    skippedReason: ' pas eu le temps ',
    skippedAction: 'postponed',
    estimatedCents: 900,
  });
  await seedMeal(ctx.db, hid, { date: addDays(W2, 2), slot: 'dinner', recipeId: quiche, status: 'cooked', estimatedCents: 1200, servings: 3 });
  await seedMeal(ctx.db, hid, { date: addDays(W2, 3), slot: 'dinner', kind: 'out', titleOverride: 'Restaurant', status: 'cooked' });

  // Semaine W1 (budget du foyer).
  await seedMeal(ctx.db, hid, { date: W1, slot: 'lunch', recipeId: lasagnes, status: 'cooked', estimatedCents: 1100, servings: 4 });
  await seedMeal(ctx.db, hid, { date: addDays(W1, 1), slot: 'dinner', recipeId: quiche, status: 'skipped', skippedReason: 'Restaurant', skippedAction: 'cancelled', estimatedCents: 700 });
  await seedMeal(ctx.db, hid, { date: addDays(W1, 2), slot: 'dinner', recipeId: lasagnes, status: 'cooked', estimatedCents: 1000, servings: 4 });

  // Dépenses : W2 (ticket non rattaché), ticket du dimanche de W2 rattaché à W1, ticket de W1.
  for (const body of [
    { date: addDays(W2, 5), amountCents: 5000 },
    { date: addDays(W1, -1), amountCents: 4000, weekStart: W1 },
    { date: addDays(W1, 2), amountCents: 1500, store: 'Marché' },
  ]) {
    expect((await owner.post('/api/expenses', body)).statusCode).toBe(200);
  }

  // Listes : une terminée sur la période, une active, une terminée il y a longtemps.
  await seedList(ctx.db, hid, {
    status: 'done',
    items: [
      { label: 'Tomates', rayon: 'fruits_legumes', estimatedCents: 1200, checked: true },
      { label: 'Pommes', rayon: 'fruits_legumes', estimatedCents: 300, checked: true },
      { label: 'Yaourts', rayon: 'cremerie', estimatedCents: 450, checked: true },
      { label: 'Lessive', rayon: 'entretien', estimatedCents: 999, checked: false },
      { label: 'Poulet', rayon: 'boucherie', estimatedCents: null, checked: true },
      { label: 'Ampoules', rayon: 'rayon_disparu', estimatedCents: 100, checked: true },
    ],
  });
  await seedList(ctx.db, hid, { status: 'active', items: [{ label: 'Beurre', rayon: 'cremerie', estimatedCents: 250, checked: true }] });
  await seedList(ctx.db, hid, { status: 'done', completedAt: LONG_AGO, items: [{ label: 'Vin', rayon: 'alcools', estimatedCents: 900, checked: true }] });

  // Placard.
  await seedPantry(ctx.db, hid, 'Jambon', 'thrown');
  await seedPantry(ctx.db, hid, 'Salade', 'thrown');
  await seedPantry(ctx.db, hid, 'Yaourts', 'used');
  await seedPantry(ctx.db, hid, 'Crème', 'thrown', LONG_AGO);
  await seedPantry(ctx.db, hid, 'Riz', 'available');

  // Données d'un autre foyer (ne doivent jamais apparaître).
  const theirRecipe = await seedRecipe(ctx.db, other.householdId, 'Plat des voisins');
  await seedMeal(ctx.db, other.householdId, { date: W1, slot: 'dinner', recipeId: theirRecipe, status: 'cooked', estimatedCents: 99999 });
});
afterAll(async () => {
  await ctx.close();
});

async function stats(query = '', client: Pick<TestClient, 'get'> | OtherHousehold = owner): Promise<StatsResponse> {
  const res = await client.get(`/api/stats${query}`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
}

describe('statistiques', () => {
  it('semaines : budget, estimé, réel, repas planifiés / cuisinés / annulés', async () => {
    const s = await stats();
    expect(s.period).toEqual({ from: W2, to: addDays(M0, 6), weeks: 3 });
    expect(s.weeks).toEqual([
      { weekStart: W2, budgetCents: 12000, estimatedCents: 3000, actualCents: 5000, mealsPlanned: 4, mealsCooked: 2, mealsSkipped: 2 },
      { weekStart: W1, budgetCents: 15000, estimatedCents: 2800, actualCents: 5500, mealsPlanned: 3, mealsCooked: 2, mealsSkipped: 1 },
      { weekStart: M0, budgetCents: 15000, estimatedCents: null, actualCents: null, mealsPlanned: 0, mealsCooked: 0, mealsSkipped: 0 },
    ]);
    expect(s.totals).toEqual({
      budgetCents: 42000,
      estimatedCents: 5800,
      actualCents: 10500,
      mealsPlanned: 7,
      mealsCooked: 4,
      mealsSkipped: 3,
      avgWeeklyActualCents: 5250,
    });
  });

  it('recettes les plus cuisinées, coûts moyens', async () => {
    const s = await stats();
    expect(s.topRecipes.map((t) => [t.recipe.title, t.count])).toEqual([
      ['Lasagnes', 3],
      ['Quiche lorraine', 1],
    ]);
    expect(s.topRecipes[0].recipe).toMatchObject({ emoji: '🍝', timesCooked: 3 });
    // Repas non annulés avec coût : 1000 + 1200 + 1100 + 1000 = 4300 € pour 4 repas et 15 portions.
    expect(s.avgCostPerMealCents).toBe(1075);
    expect(s.avgCostPerPortionCents).toBe(287);
  });

  it('taux de « non cuisiné » par jour ISO et raisons', async () => {
    const s = await stats();
    expect(s.skipRateByWeekday).toHaveLength(7);
    const byDay = new Map(s.skipRateByWeekday.map((d) => [d.isoWeekday, d]));
    expect(byDay.get(1)).toEqual({ isoWeekday: 1, planned: 3, rate: 0.333 });
    expect(byDay.get(2)).toEqual({ isoWeekday: 2, planned: 2, rate: 1 });
    expect(byDay.get(3)).toEqual({ isoWeekday: 3, planned: 2, rate: 0 });
    expect(byDay.get(4)).toEqual({ isoWeekday: 4, planned: 0, rate: 0 });
    expect(s.skipReasons).toHaveLength(2);
    expect(s.skipReasons![0].count).toBe(2);
    expect(s.skipReasons![0].reason.toLowerCase()).toBe('pas eu le temps');
    expect(s.skipReasons![1]).toEqual({ reason: 'Restaurant', count: 1 });
  });

  it('dépenses par rayon (articles cochés des listes terminées) et placard', async () => {
    const s = await stats();
    expect(s.spendByRayon).toEqual([
      { rayon: 'fruits_legumes', cents: 1500 },
      { rayon: 'cremerie', cents: 450 },
      { rayon: 'autre', cents: 100 },
    ]);
    expect(s.pantryThrownCount).toBe(2);
    expect(s.pantryUsedCount).toBe(1);
  });

  it('borne la période au paramètre weeks et le valide', async () => {
    const one = await stats('?weeks=1');
    expect(one.weeks.map((w) => w.weekStart)).toEqual([M0]);
    expect(one.topRecipes).toEqual([]);
    expect(one.avgCostPerMealCents).toBeNull();
    const two = await stats('?weeks=2');
    expect(two.weeks.map((w) => w.weekStart)).toEqual([W1, M0]);
    expect(two.topRecipes.map((t) => t.count)).toEqual([2]);
    for (const q of ['?weeks=0', '?weeks=53', '?weeks=abc', '?weeks=2.5']) {
      expect((await owner.get(`/api/stats${q}`)).statusCode, q).toBe(400);
    }
  });

  it('isole les foyers et gère un foyer sans données', async () => {
    const s = await stats('', other);
    expect(s.weeks.map((w) => [w.weekStart, w.budgetCents, w.estimatedCents, w.mealsCooked])).toEqual([
      [W1, null, 99999, 1],
      [M0, null, null, 0],
    ]);
    expect(s.topRecipes.map((t) => t.recipe.title)).toEqual(['Plat des voisins']);
    expect(s.spendByRayon).toEqual([]);
    expect(s.pantryThrownCount).toBe(0);

    const empty = await createOtherHousehold(ctx, 'vide@test.local');
    const e = await stats('', empty);
    expect(e.weeks).toEqual([{ weekStart: M0, budgetCents: null, estimatedCents: null, actualCents: null, mealsPlanned: 0, mealsCooked: 0, mealsSkipped: 0 }]);
    expect(e).toMatchObject({ topRecipes: [], avgCostPerMealCents: null, avgCostPerPortionCents: null, spendByRayon: [], pantryThrownCount: 0, pantryUsedCount: 0, skipReasons: [] });
    expect(e.skipRateByWeekday.every((d) => d.planned === 0 && d.rate === 0)).toBe(true);
  });

  it('afficher une semaine (créneaux vides) ne change pas les statistiques', async () => {
    const h = await createOtherHousehold(ctx, 'consulte@test.local');
    await ctx.db.exec('UPDATE households SET weekly_budget_cents = 15000 WHERE id = $1', [h.householdId]);
    const r = await seedRecipe(ctx.db, h.householdId, 'Omelette');
    await seedMeal(ctx.db, h.householdId, { date: today, slot: 'lunch', recipeId: r, status: 'cooked', estimatedCents: 500 });
    // Semaine en cours affichée : ses autres créneaux « à planifier » restent vides et ne sont pas « prévus ».
    expect((await h.get(`/api/weeks/${M0}`)).statusCode).toBe(200);
    const before = await stats('', h);
    expect(before.period?.weeks).toBe(1);
    expect(before.totals).toMatchObject({ budgetCents: 15000, mealsPlanned: 1, mealsCooked: 1 });
    expect(before.skipRateByWeekday.reduce((sum, d) => sum + d.planned, 0)).toBe(1);
    // Semaines passées (antérieures à la création du foyer) affichées : ni période allongée, ni budget doublé.
    for (const start of [W1, W2]) expect((await h.get(`/api/weeks/${start}`)).statusCode).toBe(200);
    const slots = await ctx.db.one<{ n: number }>('SELECT count(*)::int AS n FROM meals WHERE household_id = $1', [h.householdId]);
    expect(slots.n).toBeGreaterThan(20);
    expect(await stats('', h)).toEqual(before);
  });

  it('un coût estimé nul (prix inconnus) ne fausse ni l’estimé ni les moyennes', async () => {
    const h = await createOtherHousehold(ctx, 'sans-prix@test.local');
    const r = await seedRecipe(ctx.db, h.householdId, 'Omelette');
    await seedMeal(ctx.db, h.householdId, { date: today, slot: 'lunch', recipeId: r, status: 'cooked', estimatedCents: 0 });
    const s = await stats('', h);
    expect(s.weeks).toEqual([{ weekStart: M0, budgetCents: null, estimatedCents: null, actualCents: null, mealsPlanned: 1, mealsCooked: 1, mealsSkipped: 0 }]);
    expect(s.avgCostPerMealCents).toBeNull();
    expect(s.avgCostPerPortionCents).toBeNull();
    expect(s.topRecipes.map((t) => t.recipe.title)).toEqual(['Omelette']);
  });
});
