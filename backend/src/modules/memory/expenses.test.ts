import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LightMyRequestResponse } from 'fastify';
import type { EventDto, ExpenseDto } from '@shared/api-types';
import { createTestContext, type TestClient, type TestContext } from '../../test/helpers';
import { addDays, mondayOf, todayParis } from '../../lib/dates';
import { createOtherHousehold, seedList, seedWeek, type OtherHousehold } from './testutil';

let ctx: TestContext;
let owner: TestClient;
let member: TestClient;
let other: OtherHousehold;
let hid: string;

const today = todayParis();
const M0 = mondayOf(today);
const W1 = addDays(M0, -7);

beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ctx.signupOwner({ displayName: 'Alex' });
  member = await ctx.signupMember(owner, { displayName: 'Sam' });
  other = await createOtherHousehold(ctx);
  hid = owner.me.household.id;
  await seedWeek(ctx.db, hid, W1);
});
afterAll(async () => {
  await ctx.close();
});

function expectValidation(res: LightMyRequestResponse, field: string) {
  expect(res.statusCode, res.body).toBe(400);
  expect(res.json().error.code).toBe('validation');
  expect(res.json().error.message).toContain(field);
}

describe('dépenses', () => {
  let first: ExpenseDto;

  it('enregistre un ticket (magasin par défaut, semaine du ticket) et journalise expense_added', async () => {
    const res = await owner.post('/api/expenses', { date: today, amountCents: 8740 });
    expect(res.statusCode, res.body).toBe(200);
    first = res.json();
    expect(first).toMatchObject({
      date: today,
      amountCents: 8740,
      store: 'Leclerc',
      note: null,
      weekStart: null,
      listId: null,
      countedWeekStart: M0,
      createdByName: 'Alex',
    });
    const [e]: EventDto[] = (await owner.get('/api/history?type=expense_added')).json();
    expect(e.payload).toMatchObject({ expenseId: first.id, amountCents: 8740, store: 'Leclerc', date: today });
    expect(e.summary).toBe('Dépense de 87,40\u00a0€ chez Leclerc');
  });

  it('rattache la dépense à une semaine de menu existante (date quelconque de la semaine)', async () => {
    const res = await member.post('/api/expenses', { date: addDays(W1, -1), amountCents: 4000, weekStart: addDays(W1, 3), store: '  Marché  ', note: '  Fromages  ' });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ weekStart: W1, countedWeekStart: W1, store: 'Marché', note: 'Fromages', createdByName: 'Sam' });
    const none = await owner.post('/api/expenses', { date: addDays(W1, -1), amountCents: 100, weekStart: addDays(M0, -70), note: '' });
    expect(none.json()).toMatchObject({ weekStart: null, countedWeekStart: mondayOf(addDays(W1, -1)), note: null });
  });

  it('rattache la dépense à une liste du foyer (semaine de la liste), une seule fois', async () => {
    const weekId = await seedWeek(ctx.db, hid, W1);
    const listId = await seedList(ctx.db, hid, { weekId, items: [] });
    const res = await owner.post('/api/expenses', { date: today, amountCents: 6120, listId });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ listId, weekStart: W1 });
    const again = await owner.post('/api/expenses', { date: today, amountCents: 100, listId });
    expect(again.statusCode).toBe(409);
    const theirList = await seedList(ctx.db, other.householdId, { items: [] });
    expectValidation(await owner.post('/api/expenses', { date: today, amountCents: 100, listId: theirList }), 'liste de courses inconnue');
  });

  it('valide les champs', async () => {
    expectValidation(await owner.post('/api/expenses', { amountCents: 100 }), 'date');
    expectValidation(await owner.post('/api/expenses', { date: '2026-02-30', amountCents: 100 }), 'date invalide');
    expectValidation(await owner.post('/api/expenses', { date: addDays(today, 1), amountCents: 100 }), 'futur');
    expectValidation(await owner.post('/api/expenses', { date: today, amountCents: 0 }), 'montant positif');
    expectValidation(await owner.post('/api/expenses', { date: today, amountCents: 12.5 }), 'entier');
    expectValidation(await owner.post('/api/expenses', { date: today, amountCents: '12' }), 'centimes');
    expectValidation(await owner.post('/api/expenses', { date: today, amountCents: 20_000_000 }), 'trop élevé');
    expectValidation(await owner.post('/api/expenses', { date: today, amountCents: 100, store: '' }), 'magasin');
    expectValidation(await owner.post('/api/expenses', { date: today, amountCents: 100, store: 'x'.repeat(61) }), '60 caractères');
    expectValidation(await owner.post('/api/expenses', { date: today, amountCents: 100, note: 'x'.repeat(301) }), '300 caractères');
    expectValidation(await owner.post('/api/expenses', { date: today, amountCents: 100, total: 3 }), 'champ inconnu');
    expectValidation(await owner.post('/api/expenses', { date: today, amountCents: 100, listId: 'abc' }), 'listId');
  });

  it('liste les dépenses (plus récentes d’abord) avec filtres de dates et limite', async () => {
    const all: ExpenseDto[] = (await owner.get('/api/expenses')).json();
    expect(all.length).toBe(4);
    expect(all.map((e) => e.date)).toEqual([...all.map((e) => e.date)].sort().reverse());
    const old: ExpenseDto[] = (await owner.get(`/api/expenses?to=${addDays(W1, -1)}`)).json();
    expect(old.every((e) => e.date <= addDays(W1, -1))).toBe(true);
    expect(old.length).toBe(2);
    const recent: ExpenseDto[] = (await owner.get(`/api/expenses?from=${today}&to=${today}`)).json();
    expect(recent.length).toBe(2);
    expect((await owner.get('/api/expenses?limit=1')).json()).toHaveLength(1);
    expect((await owner.get('/api/expenses?from=2026-12-10&to=2026-12-01')).statusCode).toBe(400);
    expect((await owner.get('/api/expenses?limit=0')).statusCode).toBe(400);
  });

  it('supprime une dépense (204 puis 404) et isole les foyers', async () => {
    const theirs = await other.post('/api/expenses', { date: today, amountCents: 999 });
    expect(theirs.statusCode).toBe(200);
    expect((await owner.get('/api/expenses')).json().some((e: ExpenseDto) => e.id === theirs.json().id)).toBe(false);
    expect((await owner.del(`/api/expenses/${theirs.json().id}`)).statusCode).toBe(404);
    expect((await other.get('/api/expenses')).json()).toHaveLength(1);

    expect((await owner.del(`/api/expenses/${first.id}`)).statusCode).toBe(204);
    expect((await owner.del(`/api/expenses/${first.id}`)).statusCode).toBe(404);
    expect((await owner.del('/api/expenses/pas-un-uuid')).statusCode).toBe(400);
    expect((await owner.get('/api/expenses')).json().some((e: ExpenseDto) => e.id === first.id)).toBe(false);
  });

  it('les dépenses alimentent le budget conseillé (historique réel)', async () => {
    const advice = (await owner.get('/api/household/budget-advice')).json();
    expect(advice.historySource).toBe('expenses');
  });
});
