import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LightMyRequestResponse } from 'fastify';
import type { BudgetAdvice, HouseholdDto, PersonDto } from '@shared/api-types';
import { createTestContext, type TestClient, type TestContext } from '../../test/helpers';
import { computeBudgetAdvice } from '../../domain/budget';
import { addDays, mondayOf, todayParis } from '../../lib/dates';
import { getBudgetHistory, newInviteCode } from './service';

let ctx: TestContext;
let owner: TestClient;
let member: TestClient;
let other: Awaited<ReturnType<typeof createOtherHousehold>>;

const YEAR = Number(todayParis().slice(0, 4));
const MONDAY = mondayOf(todayParis());

/** Second foyer indépendant (l'inscription publique exige une invitation : création directe en base). */
async function createOtherHousehold(c: TestContext) {
  const h = await c.db.one<{ id: string }>('INSERT INTO households (name, invite_code) VALUES ($1, $2) RETURNING id', ['Les Voisins', newInviteCode()]);
  const u = await c.db.one<{ id: string }>(
    `INSERT INTO users (household_id, email, display_name, password_hash, role) VALUES ($1, 'voisin@test.local', 'Zoé', 'x', 'owner') RETURNING id`,
    [h.id],
  );
  const cookie = `kourses_session=${c.app.jwt.sign({ sub: u.id, hid: h.id, role: 'owner', tv: 0 })}`;
  const inject = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) =>
    c.app.inject({ method, url, payload: payload as any, headers: { cookie } });
  return {
    householdId: h.id,
    get: (url: string) => inject('GET', url),
    post: (url: string, body: unknown = {}) => inject('POST', url, body),
    patch: (url: string, body: unknown) => inject('PATCH', url, body),
  };
}

beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ctx.signupOwner({ householdName: 'Famille Martin' });
  member = await ctx.signupMember(owner);
  other = await createOtherHousehold(ctx);
});
afterAll(async () => {
  await ctx.close();
});

function expectValidation(res: LightMyRequestResponse, text: string) {
  expect(res.statusCode).toBe(400);
  expect(res.json().error.code).toBe('validation');
  expect(res.json().error.message).toContain(text);
}

describe('GET /household', () => {
  it('renvoie le foyer avec ses membres', async () => {
    const res = await owner.get('/api/household');
    expect(res.statusCode).toBe(200);
    const h = res.json<HouseholdDto>();
    expect(h).toMatchObject({
      id: owner.me.household.id,
      name: 'Famille Martin',
      weeklyBudgetCents: null,
      priceSource: 'drive',
      mealSlots: ['lunch', 'dinner'],
      settings: {},
    });
    expect(h.inviteCode).toMatch(/^[A-Z2-9]{8}$/);
    expect(h.members.map((m) => m.role)).toEqual(['owner', 'member']);
  });

  it('cache le code d’invitation aux membres', async () => {
    const h = (await member.get('/api/household')).json<HouseholdDto>();
    expect(h.inviteCode).toBeNull();
    expect(h.id).toBe(owner.me.household.id);
  });

  it('exige une session', async () => {
    expect((await ctx.anon.get('/api/household')).statusCode).toBe(401);
    expect((await ctx.anon.get('/api/household/budget-advice')).statusCode).toBe(401);
  });
});

describe('PATCH /household', () => {
  it('met à jour les champs principaux', async () => {
    const res = await owner.patch('/api/household', {
      name: '  Les Martin  ',
      weeklyBudgetCents: 15000,
      priceSource: 'magasin',
      mealSlots: ['dinner', 'breakfast', 'dinner'],
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<HouseholdDto>()).toMatchObject({
      name: 'Les Martin',
      weeklyBudgetCents: 15000,
      priceSource: 'magasin',
      mealSlots: ['breakfast', 'dinner'],
    });
    expect(res.json<HouseholdDto>().inviteCode).not.toBeNull();
  });

  it('un membre peut modifier le foyer (sans voir le code)', async () => {
    const res = await member.patch('/api/household', { weeklyBudgetCents: null, mealSlots: ['lunch', 'dinner'] });
    expect(res.statusCode).toBe(200);
    const h = res.json<HouseholdDto>();
    expect(h.weeklyBudgetCents).toBeNull();
    expect(h.mealSlots).toEqual(['lunch', 'dinner']);
    expect(h.inviteCode).toBeNull();
  });

  it('fusionne les réglages', async () => {
    let res = await owner.patch('/api/household', { settings: { weekdayMaxMinutes: 30, budgetLevel: 'economique', plannedLeftovers: true } });
    expect(res.statusCode).toBe(200);
    expect(res.json<HouseholdDto>().settings).toEqual({ weekdayMaxMinutes: 30, budgetLevel: 'economique', plannedLeftovers: true });

    res = await owner.patch('/api/household', {
      settings: { shoppingDay: 6, newRecipesPerWeek: 2, plannerInstructions: '  Pizza maison le vendredi.  ', autoRecipeImages: false },
    });
    expect(res.json<HouseholdDto>().settings).toEqual({
      weekdayMaxMinutes: 30,
      budgetLevel: 'economique',
      plannedLeftovers: true,
      shoppingDay: 6,
      newRecipesPerWeek: 2,
      plannerInstructions: 'Pizza maison le vendredi.',
      autoRecipeImages: false,
    });

    // null (ou consignes vides) supprime le réglage ; les autres sont conservés
    res = await member.patch('/api/household', { settings: { weekdayMaxMinutes: null, plannerInstructions: '   ', weekendMaxMinutes: 90 } });
    expect(res.statusCode).toBe(200);
    expect(res.json<HouseholdDto>().settings).toEqual({
      budgetLevel: 'economique',
      plannedLeftovers: true,
      shoppingDay: 6,
      newRecipesPerWeek: 2,
      autoRecipeImages: false,
      weekendMaxMinutes: 90,
    });

    // Réglages persistés et visibles via /auth/me
    const me = await owner.get('/api/auth/me');
    expect(me.json().household.settings.weekendMaxMinutes).toBe(90);
  });

  it('un corps vide ne change rien', async () => {
    const before = (await owner.get('/api/household')).json<HouseholdDto>();
    const res = await owner.patch('/api/household', {});
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(before);
    const res2 = await owner.patch('/api/household', { settings: {} });
    expect(res2.json()).toEqual(before);
  });

  it('ignore les champs inconnus au premier niveau', async () => {
    const res = await owner.patch('/api/household', { id: other.householdId, members: [], name: 'Les Martin' });
    expect(res.statusCode).toBe(200);
    expect(res.json<HouseholdDto>().id).toBe(owner.me.household.id);
  });

  it('valide les champs', async () => {
    expectValidation(await owner.patch('/api/household', { name: '  ' }), 'name');
    expectValidation(await owner.patch('/api/household', { name: 'x'.repeat(81) }), 'name');
    expectValidation(await owner.patch('/api/household', { weeklyBudgetCents: -1 }), 'weeklyBudgetCents');
    expectValidation(await owner.patch('/api/household', { weeklyBudgetCents: 12.5 }), 'weeklyBudgetCents');
    expectValidation(await owner.patch('/api/household', { weeklyBudgetCents: 20_000_000 }), 'budget trop élevé');
    expectValidation(await owner.patch('/api/household', { priceSource: 'carrefour' }), 'priceSource');
    expectValidation(await owner.patch('/api/household', { mealSlots: [] }), 'choisissez au moins un repas');
    expectValidation(await owner.patch('/api/household', { mealSlots: ['brunch'] }), 'mealSlots.0');
    expectValidation(await owner.patch('/api/household', { settings: null }), 'settings');
  });

  it('valide les réglages', async () => {
    expectValidation(await owner.patch('/api/household', { settings: { newRecipesPerWeek: 8 } }), 'settings.newRecipesPerWeek');
    expectValidation(await owner.patch('/api/household', { settings: { newRecipesPerWeek: -1 } }), 'settings.newRecipesPerWeek');
    expectValidation(await owner.patch('/api/household', { settings: { shoppingDay: 0 } }), 'settings.shoppingDay');
    expectValidation(await owner.patch('/api/household', { settings: { shoppingDay: 8 } }), 'settings.shoppingDay');
    expectValidation(await owner.patch('/api/household', { settings: { weekdayMaxMinutes: 2 } }), 'settings.weekdayMaxMinutes');
    expectValidation(await owner.patch('/api/household', { settings: { weekendMaxMinutes: '60' } }), 'settings.weekendMaxMinutes');
    expectValidation(await owner.patch('/api/household', { settings: { budgetLevel: 'luxe' } }), 'settings.budgetLevel');
    expectValidation(await owner.patch('/api/household', { settings: { plannedLeftovers: 'oui' } }), 'settings.plannedLeftovers');
    expectValidation(await owner.patch('/api/household', { settings: { plannerInstructions: 'x'.repeat(1001) } }), '1000 caractères maximum');
    expectValidation(await owner.patch('/api/household', { settings: { theme: 'dark' } }), 'réglage inconnu (theme)');
    // Rien n'a été modifié par les requêtes refusées
    const h = (await owner.get('/api/household')).json<HouseholdDto>();
    expect(h.settings.newRecipesPerWeek).toBe(2);
    expect(h.name).toBe('Les Martin');
    // 1000 caractères : accepté
    const ok = await owner.patch('/api/household', { settings: { plannerInstructions: 'x'.repeat(1000) } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json<HouseholdDto>().settings.plannerInstructions).toHaveLength(1000);
  });

  it('isolation : un autre foyer ne modifie que le sien', async () => {
    const res = await other.patch('/api/household', { name: 'Voisins modifiés', weeklyBudgetCents: 9900 });
    expect(res.statusCode).toBe(200);
    expect(res.json<HouseholdDto>().id).toBe(other.householdId);
    const ours = (await owner.get('/api/household')).json<HouseholdDto>();
    expect(ours.name).toBe('Les Martin');
    expect(ours.weeklyBudgetCents).toBeNull();
    const theirs = (await other.get('/api/household')).json<HouseholdDto>();
    expect(theirs.name).toBe('Voisins modifiés');
    expect(theirs.members.map((m) => m.displayName)).toEqual(['Zoé']);
  });
});

describe('POST /household/invite/regenerate', () => {
  it('refusé aux membres', async () => {
    const res = await member.post('/api/household/invite/regenerate');
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('forbidden');
  });

  it('le owner obtient un nouveau code, l’ancien ne fonctionne plus', async () => {
    const oldCode = (await owner.get('/api/household')).json<HouseholdDto>().inviteCode!;
    const res = await owner.post('/api/household/invite/regenerate');
    expect(res.statusCode).toBe(200);
    const { inviteCode } = res.json<{ inviteCode: string }>();
    expect(inviteCode).toMatch(/^[A-Z2-9]{8}$/);
    expect(inviteCode).not.toBe(oldCode);
    expect((await owner.get('/api/household')).json<HouseholdDto>().inviteCode).toBe(inviteCode);

    const refused = await ctx.anon.post('/api/auth/register', {
      email: 'ancien-code@test.local',
      password: 'motdepasse123',
      displayName: 'Hugo',
      inviteCode: oldCode,
    });
    expect(refused.statusCode).toBe(403);

    const accepted = await ctx.anon.post('/api/auth/register', {
      email: 'nouveau-code@test.local',
      password: 'motdepasse123',
      displayName: 'Hugo',
      inviteCode,
    });
    expect(accepted.statusCode).toBe(201);
    expect(accepted.json().household.id).toBe(owner.me.household.id);
  });

  it('ne touche pas au code d’un autre foyer', async () => {
    const before = await ctx.db.one<{ invite_code: string }>('SELECT invite_code FROM households WHERE id = $1', [other.householdId]);
    await owner.post('/api/household/invite/regenerate');
    const after = await ctx.db.one<{ invite_code: string }>('SELECT invite_code FROM households WHERE id = $1', [other.householdId]);
    expect(after.invite_code).toBe(before.invite_code);
  });
});

describe('GET /household/budget-advice', () => {
  async function advice(client: TestClient = owner): Promise<BudgetAdvice> {
    const res = await client.get('/api/household/budget-advice');
    expect(res.statusCode).toBe(200);
    return res.json<BudgetAdvice>();
  }

  async function insertWeek(householdId: string, startDate: string): Promise<string> {
    const w = await ctx.db.one<{ id: string }>('INSERT INTO weeks (household_id, start_date) VALUES ($1, $2) RETURNING id', [householdId, startDate]);
    return w.id;
  }

  async function insertMeal(
    householdId: string,
    weekId: string,
    m: { date: string; slot: string; cost: number | null; status?: string; skippedAction?: string | null },
  ) {
    await ctx.db.exec(
      `INSERT INTO meals (week_id, household_id, date, slot, estimated_cost_cents, status, skipped_action)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [weekId, householdId, m.date, m.slot, m.cost, m.status ?? 'planned', m.skippedAction ?? null],
    );
  }

  async function insertExpense(householdId: string, date: string, amountCents: number, weekId: string | null = null) {
    await ctx.db.exec('INSERT INTO expenses (household_id, date, amount_cents, week_id) VALUES ($1, $2, $3, $4)', [
      householdId,
      date,
      amountCents,
      weekId,
    ]);
  }

  it('foyer sans personne : budget nul et invitation à compléter', async () => {
    const a = await advice();
    expect(a.levels).toEqual({ economique: 0, equilibre: 0, confort: 0 });
    expect(a.recommendedCents).toBe(0);
    expect(a.perPerson).toEqual([]);
    expect(a.historyAvgCents).toBeNull();
    expect(a.explanation).toContain('Ajoutez les personnes du foyer');
  });

  it('calcule le budget conseillé des personnes actives, au niveau réglé', async () => {
    await owner.post('/api/persons', { name: 'Alex', birthYear: YEAR - 40, sex: 'm', weightKg: 80, heightCm: 180 });
    await owner.post('/api/persons', { name: 'Camille', birthYear: YEAR - 37, sex: 'f' });
    await owner.post('/api/persons', { name: 'Léa', birthYear: YEAR - 8 });
    const tom = (await owner.post('/api/persons', { name: 'Tom', birthYear: YEAR - 5 })).json<PersonDto>();
    await owner.patch(`/api/persons/${tom.id}`, { isActive: false });

    const persons = (await owner.get('/api/persons')).json<PersonDto[]>().filter((p) => p.isActive);
    const a = await advice();
    // Le foyer est réglé sur « économique » (voir PATCH plus haut), créneaux midi + soir
    const expected = computeBudgetAdvice({
      persons: persons.map((p) => ({ id: p.id, name: p.name, portionFactor: p.portionFactor })),
      mealSlots: ['lunch', 'dinner'],
      level: 'economique',
      historyAvgCents: null,
    });
    expect(a).toEqual(expected);
    expect(a.recommendedLevel).toBe('economique');
    expect(a.perPerson.map((p) => p.name)).toEqual(['Alex', 'Camille', 'Léa']);
    expect(a.recommendedCents).toBeGreaterThan(0);
    expect(a.levels.economique).toBeLessThan(a.levels.equilibre);
    expect(a.historyAvgCents).toBeNull();
    expect(a.historySource).toBeNull();
    expect(a.explanation).toContain('Repère indicatif');
    expect(a.explanation).toContain("Pas encore d'historique");

    // Accessible aux membres
    expect(await advice(member)).toEqual(a);
  });

  it('suit le niveau et les créneaux du foyer', async () => {
    await owner.patch('/api/household', { settings: { budgetLevel: null }, mealSlots: ['breakfast', 'lunch', 'dinner'] });
    const a = await advice();
    expect(a.recommendedLevel).toBe('equilibre');
    expect(a.recommendedCents).toBe(a.levels.equilibre);
    expect(a.method?.mealsPerWeek).toBe(21);
    expect(a.explanation).toContain('pour un petit-déjeuner');

    await owner.patch('/api/household', { settings: { budgetLevel: 'confort' }, mealSlots: ['lunch', 'dinner'] });
    const b = await advice();
    expect(b.recommendedLevel).toBe('confort');
    expect(b.levels.equilibre).toBeLessThan(a.levels.equilibre);
  });

  it('historique estimé : somme des coûts estimés des repas par semaine', async () => {
    const hid = owner.me.household.id;
    const weekA = addDays(MONDAY, -7);
    const weekB = addDays(MONDAY, -14);
    const wa = await insertWeek(hid, weekA);
    const wb = await insertWeek(hid, weekB);
    await insertMeal(hid, wa, { date: weekA, slot: 'lunch', cost: 1500 });
    await insertMeal(hid, wa, { date: weekA, slot: 'dinner', cost: 2500, status: 'cooked' });
    await insertMeal(hid, wa, { date: addDays(weekA, 1), slot: 'dinner', cost: 3000, status: 'skipped', skippedAction: 'postponed' });
    await insertMeal(hid, wa, { date: addDays(weekA, 2), slot: 'dinner', cost: 1000, status: 'skipped', skippedAction: 'cancelled' });
    await insertMeal(hid, wa, { date: addDays(weekA, 3), slot: 'dinner', cost: null });
    await insertMeal(hid, wb, { date: weekB, slot: 'dinner', cost: 3000 });
    // Semaine trop ancienne : ignorée
    const old = addDays(MONDAY, -7 * 12);
    const wo = await insertWeek(hid, old);
    await insertMeal(hid, wo, { date: old, slot: 'dinner', cost: 99900 });
    // Semaine d'un autre foyer : ignorée
    const wx = await insertWeek(other.householdId, weekA);
    await insertMeal(other.householdId, wx, { date: weekA, slot: 'dinner', cost: 77700 });

    const a = await advice();
    // Semaine A : 1500 + 2500 + 1000 (le repas reporté est exclu) = 5000 ; semaine B : 3000
    expect(a.historyAvgCents).toBe(4000);
    expect(a.historySource).toBe('estimated');
    expect(a.historyWeeks).toBe(2);
    expect(a.explanation).toContain('Coût estimé de vos derniers menus');
  });

  it('historique réel : les dépenses priment sur les estimations', async () => {
    const hid = owner.me.household.id;
    const weekA = addDays(MONDAY, -7);
    const weekB = addDays(MONDAY, -14);
    await insertExpense(hid, addDays(weekA, 2), 8000);
    await insertExpense(hid, addDays(weekA, 5), 4000);
    await insertExpense(hid, addDays(weekB, 1), 10000);
    // Ticket trop ancien : ignoré
    await insertExpense(hid, addDays(MONDAY, -7 * 10), 50000);
    // Ticket d'un autre foyer : ignoré
    await insertExpense(other.householdId, addDays(weekA, 2), 66600);

    let a = await advice();
    expect(a.historyAvgCents).toBe(11000); // (12 000 + 10 000) / 2
    expect(a.historySource).toBe('expenses');
    expect(a.historyWeeks).toBe(2);
    expect(a.explanation).toContain('Vos dépenses réelles des dernières semaines');
    expect(a.explanation).toContain('(sur 2 semaines)');

    // Courses du samedi rattachées à la semaine de menu en cours (week_id) : comptées pour celle-ci
    const current = await insertWeek(hid, MONDAY);
    await insertExpense(hid, addDays(MONDAY, -2), 9000, current);
    a = await advice();
    expect(a.historyWeeks).toBe(3);
    expect(a.historyAvgCents).toBe(Math.round((12000 + 10000 + 9000) / 3));
  });

  it('limite la moyenne aux 8 dernières semaines renseignées', async () => {
    const hid = owner.me.household.id;
    const before = await getBudgetHistory(ctx.db, hid);
    expect(before.weeks).toBe(3);
    // 6 semaines supplémentaires dans la fenêtre (de -3 à -7) et la semaine suivante
    for (const w of [-3, -4, -5, -6, -7, 1]) await insertExpense(hid, addDays(MONDAY, 7 * w + 1), 7000);
    // Juste hors fenêtre (8 semaines avant la semaine en cours)
    await insertExpense(hid, addDays(MONDAY, -7 * 8 + 1), 1);
    const h = await getBudgetHistory(ctx.db, hid);
    expect(h.weeks).toBe(8);
    expect(h.source).toBe('expenses');
    // Les 8 plus récentes : +1, 0, -1, -2, -3, -4, -5, -6 (la semaine -7 est la 9e)
    expect(h.avgCents).toBe(Math.round((7000 + 9000 + 12000 + 10000 + 7000 * 4) / 8));
  });

  it('isolation : l’autre foyer a son propre budget conseillé', async () => {
    const res = await other.get('/api/household/budget-advice');
    expect(res.statusCode).toBe(200);
    const a = res.json<BudgetAdvice>();
    expect(a.perPerson).toEqual([]);
    expect(a.recommendedCents).toBe(0);
    expect(a.historySource).toBe('expenses');
    expect(a.historyAvgCents).toBe(66600);
  });
});
