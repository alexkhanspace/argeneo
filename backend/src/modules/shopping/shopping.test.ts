import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  ExpenseDto,
  PantryItemDto,
  RecipeInput,
  RecurringItemDto,
  ReportMissingResponse,
  ShoppingItemDto,
  ShoppingListDetail,
  ShoppingListSummary,
  WeekDetail,
} from '@shared/api-types';
import { createTestContext, seedProducts, type TestClient, type TestContext } from '../../test/helpers';
import { createUnconfiguredGemini, FakeGemini, setGemini } from '../../services/gemini';
import { addDays, mondayOf, todayParis } from '../../lib/dates';
import { geminiUnavailable } from '../../lib/errors';
import { newInviteCode } from '../household/service';
import { keyOf } from '../recipes/ingredients';
import { RecipeInputSchema } from '../recipes/schemas';
import { createRecipe } from '../recipes/service';
import { flushWeekBackgroundTasks } from '../weeks/planner';
import { shortDateFr } from './service';

let ctx: TestContext;
let owner: TestClient;
let hid: string;
let userId: string;
let other: Awaited<ReturnType<typeof createOtherHousehold>>;
const P: Record<string, number> = {};
const R: Record<string, string> = {};
const M: Record<string, string> = {};

const TODAY = todayParis();
const W = (n: number) => addDays(mondayOf(TODAY), 7 * n);
const plain = (s: string | null | undefined) => (s == null ? s : s.replace(/[\u00a0\u202f]/g, ' '));
const unconfigured = () => createUnconfiguredGemini('test-model', 'test-image');

async function createOtherHousehold(c: TestContext) {
  const h = await c.db.one<{ id: string }>('INSERT INTO households (name, invite_code) VALUES ($1, $2) RETURNING id', ['Les Voisins', newInviteCode()]);
  const u = await c.db.one<{ id: string }>(
    `INSERT INTO users (household_id, email, display_name, password_hash, role) VALUES ($1, 'voisin-courses@test.local', 'Zoé', 'x', 'owner') RETURNING id`,
    [h.id],
  );
  const cookie = `kourses_session=${c.app.jwt.sign({ sub: u.id, hid: h.id, role: 'owner', tv: 0 })}`;
  const inject = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
    c.app.inject({ method, url, payload: payload as any, headers: { cookie } });
  return {
    householdId: h.id,
    get: (url: string) => inject('GET', url),
    post: (url: string, body: unknown = {}) => inject('POST', url, body),
    patch: (url: string, body: unknown) => inject('PATCH', url, body),
    del: (url: string) => inject('DELETE', url),
  };
}

async function addRecipe(key: string, input: RecipeInput): Promise<string> {
  const id = await createRecipe(ctx.db, hid, userId, RecipeInputSchema.parse(input));
  R[key] = id;
  return id;
}

async function link(name: string, productId: number) {
  await ctx.db.exec(
    `INSERT INTO ingredient_product_links (household_id, ingredient_key, product_id, confirmed, source) VALUES ($1, $2, $3, true, 'user')
     ON CONFLICT (household_id, ingredient_key) DO UPDATE SET product_id = EXCLUDED.product_id, confirmed = true, source = 'user'`,
    [hid, keyOf(name), productId],
  );
}

async function planMeal(date: string, slot: 'lunch' | 'dinner', recipeId: string | null): Promise<string> {
  const res = await owner.get(`/api/weeks/${date}`);
  expect(res.statusCode).toBe(200);
  const w: WeekDetail = res.json();
  const m = w.days.find((d) => d.date === date)!.meals.find((x) => x.slot === slot)!;
  const patch = await owner.patch(`/api/meals/${m.id}`, recipeId ? { recipeId, servingsOverride: 4 } : { recipeId: null, servingsOverride: null });
  expect(patch.statusCode).toBe(200);
  return m.id;
}

async function generate(start: string, body: Record<string, unknown> = {}): Promise<ShoppingListDetail> {
  const res = await owner.post(`/api/shopping/lists/from-week/${start}`, body);
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
}

async function current(): Promise<ShoppingListDetail> {
  const res = await owner.get('/api/shopping/lists/current');
  expect(res.statusCode).toBe(200);
  return res.json();
}

function line(list: ShoppingListDetail, label: string): ShoppingItemDto {
  const it = list.items.find((i) => i.label === label);
  if (!it) throw new Error(`ligne « ${label} » absente : ${list.items.map((i) => i.label).join(', ')}`);
  return it;
}

async function events(type: string): Promise<{ payload: any }[]> {
  return ctx.db.many('SELECT payload FROM events WHERE household_id = $1 AND type = $2 ORDER BY id', [hid, type]);
}

beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ctx.signupOwner();
  hid = owner.me.household.id;
  userId = owner.me.user.id;
  other = await createOtherHousehold(ctx);
  const year = Number(TODAY.slice(0, 4));
  expect((await owner.post('/api/persons', { name: 'Léa', birthYear: year - 35, sex: 'f' })).statusCode).toBe(200);
  expect((await owner.post('/api/persons', { name: 'Paul', birthYear: year - 37, sex: 'm', diets: ['sans_lactose'] })).statusCode).toBe(200);
  expect((await owner.patch('/api/household', { weeklyBudgetCents: 15000 })).statusCode).toBe(200);

  const ids = await seedProducts(ctx.db, [
    { label: 'PENNE RIGATE 500G', priceCents: 129, packQty: 500, packUnit: 'g', rayon: 'epicerie_salee' },
    { label: 'CREME FRAICHE EPAISSE 20CL', priceCents: 145, packQty: 200, packUnit: 'ml', rayon: 'cremerie' },
    { label: 'LARDONS FUMES 200G', priceCents: 249, packQty: 200, packUnit: 'g', rayon: 'charcuterie_traiteur' },
    { label: 'OEUFS FRAIS X6', priceCents: 199, packQty: 6, packUnit: 'piece', packCount: 6, rayon: 'cremerie' },
    { label: 'PARMIGIANO REGGIANO 100G', priceCents: 299, packQty: 100, packUnit: 'g', rayon: 'fromage' },
    { label: 'SEL FIN 1KG', priceCents: 60, packQty: 1000, packUnit: 'g', rayon: 'condiments_sauces' },
    { label: 'PATE BRISEE 230G', priceCents: 119, packQty: 230, packUnit: 'g', rayon: 'charcuterie_traiteur' },
    { label: 'LESSIVE LIQUIDE 2L', priceCents: 899, packQty: 2000, packUnit: 'ml', rayon: 'entretien', isFood: false },
    { label: 'PAPIER TOILETTE X12', priceCents: 450, packQty: 12, packUnit: 'piece', rayon: 'hygiene_beaute', isFood: false },
    { label: 'BEURRE DOUX 250G', priceCents: 230, packQty: 250, packUnit: 'g', rayon: 'cremerie' },
  ]);
  ['penne', 'creme', 'lardons', 'oeufs', 'parmesan', 'sel', 'brisee', 'lessive', 'papier', 'beurre'].forEach((k, i) => (P[k] = ids[i]));

  await addRecipe('carbonara', {
    title: 'Pâtes carbonara',
    servings: 4,
    prepMinutes: 10,
    cookMinutes: 12,
    ingredients: [
      { name: 'penne', quantity: 400, unit: 'g' },
      { name: 'crème fraîche', quantity: 20, unit: 'cl' },
      { name: 'lardons', quantity: 200, unit: 'g' },
      { name: 'œufs', quantity: 2 },
      { name: 'sel', quantity: 1, unit: 'cac' },
    ],
    steps: [{ text: 'Cuire les pâtes, mélanger le reste.' }],
  });
  await addRecipe('quiche', {
    title: 'Quiche lorraine',
    servings: 4,
    prepMinutes: 15,
    cookMinutes: 35,
    ingredients: [
      { name: 'pâte brisée', quantity: 1 },
      { name: 'crème fraîche', quantity: 20, unit: 'cl' },
      { name: 'lardons', quantity: 200, unit: 'g' },
      { name: 'œufs', quantity: 3 },
      { name: 'parmesan', quantity: 30, unit: 'g', optional: true },
    ],
    steps: [{ text: 'Garnir la pâte, cuire 35 minutes.' }],
  });
  await addRecipe('omelette', {
    title: 'Omelette aux fines herbes',
    servings: 4,
    prepMinutes: 5,
    cookMinutes: 10,
    isFavorite: true,
    ingredients: [
      { name: 'œufs', quantity: 8 },
      { name: 'ciboulette', quantity: 1, unit: 'botte' },
    ],
    steps: [{ text: 'Battre les œufs, cuire.' }],
  });
  await link('penne', P.penne);
  await link('crème fraîche', P.creme);
  await link('lardons', P.lardons);
  await link('œufs', P.oeufs);
  await link('parmesan', P.parmesan);
  await link('sel', P.sel);
  await link('pâte brisée', P.brisee);

  M.carbo = await planMeal(W(1), 'dinner', R.carbonara);
  M.quiche = await planMeal(addDays(W(1), 1), 'dinner', R.quiche);
});

afterAll(async () => {
  setGemini(unconfigured());
  await flushWeekBackgroundTasks();
  await ctx?.close();
});

// =============================================================================

describe('liste active', () => {
  it('GET current crée une liste unique « Courses du … » et la renvoie ensuite', async () => {
    const a = await current();
    expect(a.status).toBe('active');
    expect(plain(a.title)).toBe(plain(`Courses du ${shortDateFr(TODAY)}`));
    expect(a.items).toEqual([]);
    expect(a.byRayon).toEqual([]);
    expect(a.estimatedCents).toBe(0);
    expect(a.budgetCents).toBe(15000);
    expect(a.lastGeneration).toBeNull();
    const b = await current();
    expect(b.id).toBe(a.id);
    const n = await ctx.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM shopping_lists WHERE household_id = $1 AND status = 'active'`, [hid]);
    expect(n.n).toBe(1);
  });

  it('valide les paramètres', async () => {
    expect((await owner.get('/api/shopping/lists/pas-un-uuid')).statusCode).toBe(400);
    expect((await owner.post('/api/shopping/lists/from-week/2027-02-30', {})).statusCode).toBe(400);
    expect((await owner.post(`/api/shopping/lists/from-week/${W(1)}`, { inconnu: true })).statusCode).toBe(400);
    expect((await owner.get('/api/shopping/lists?limit=0')).statusCode).toBe(400);
  });
});

describe('génération depuis le menu', () => {
  it('consolide les ingrédients des repas prévus, à l’échelle des portions', async () => {
    const list = await generate(addDays(W(1), 3));
    expect(list.weekStartDate).toBe(W(1));
    expect(plain(list.title)).toBe(plain(`Courses de la semaine du ${shortDateFr(W(1))}`));
    expect(list.items.map((i) => [i.label, i.rayon])).toEqual([
      ['Crème fraîche', 'cremerie'],
      ['Œufs', 'cremerie'],
      ['Lardons', 'charcuterie_traiteur'],
      ['Pâte brisée', 'charcuterie_traiteur'],
      ['Penne', 'epicerie_salee'],
    ]);
    const creme = line(list, 'Crème fraîche');
    expect(creme).toMatchObject({ source: 'menu', neededQty: 400, baseUnit: 'ml', packages: 2, priceCents: 145, estimatedCents: 290, isFood: true, checked: false });
    expect(plain(creme.quantityText)).toBe('2 paquets · 40 cl nécessaires');
    expect(creme.product?.id).toBe(P.creme);
    expect(creme.usedFor.map((u) => [u.mealId, u.title])).toEqual([
      [M.carbo, 'Pâtes carbonara'],
      [M.quiche, 'Quiche lorraine'],
    ]);
    expect(line(list, 'Lardons')).toMatchObject({ neededQty: 400, packages: 2, estimatedCents: 498 });
    expect(line(list, 'Œufs')).toMatchObject({ neededQty: 5, baseUnit: 'piece', packages: 1, estimatedCents: 199 });
    expect(plain(line(list, 'Œufs').quantityText)).toBe('1 paquet · 5 œufs nécessaires');
    expect(line(list, 'Pâte brisée')).toMatchObject({ baseUnit: 'g', packages: 1, estimatedCents: 119 });
    expect(line(list, 'Penne')).toMatchObject({ neededQty: 400, packages: 1, estimatedCents: 129 });

    expect(list.estimatedCents).toBe(1235);
    expect(list.foodEstimatedCents).toBe(1235);
    expect(list.nonFoodEstimatedCents).toBe(0);
    expect(list.unpricedCount).toBe(0);
    expect(list.byRayon).toEqual([
      { rayon: 'cremerie', count: 2, estimatedCents: 489, checkedCount: 0 },
      { rayon: 'charcuterie_traiteur', count: 2, estimatedCents: 617, checkedCount: 0 },
      { rayon: 'epicerie_salee', count: 1, estimatedCents: 129, checkedCount: 0 },
    ]);
    expect(list.budgetCents).toBe(15000);
    expect(list.weekEstimatedCostCents).toBeGreaterThan(0);
    expect(list.generatedAt).toBeTruthy();
    expect(list.lastGeneration).toMatchObject({ weekStart: W(1), mealCount: 2, menuItemCount: 5, skippedStaples: ['Sel'], skippedOptional: ['Parmesan'], recurringAdded: [] });

    const ev = await events('list_generated');
    expect(ev.at(-1)!.payload).toMatchObject({ listId: list.id, weekStart: W(1), itemCount: 5, menuItemCount: 5, mealCount: 2, estimatedCents: 1235 });
  });

  it('ajoute produits de base et facultatifs sur demande', async () => {
    const list = await generate(W(1), { includeStaples: true, includeOptional: true });
    expect(list.items.map((i) => i.label)).toEqual(expect.arrayContaining(['Sel', 'Parmesan']));
    expect(line(list, 'Parmesan')).toMatchObject({ neededQty: 30, packages: 1, estimatedCents: 299, rayon: 'fromage' });
    expect(list.lastGeneration?.skippedStaples).toEqual([]);
    const again = await generate(W(1));
    expect(again.items.map((i) => i.label)).not.toContain('Sel');
    expect(again.items).toHaveLength(5);
  });

  it('retire ce qui est au placard (quantité, conversion, DLC dépassée ignorée)', async () => {
    const penne = await owner.post('/api/pantry', { label: 'Penne', productId: P.penne, quantity: 250, unit: 'g', location: 'placard' });
    expect(penne.statusCode).toBe(200);
    const oeufs = await owner.post('/api/pantry', { label: 'Œufs', quantity: 6, location: 'frigo' });
    expect(oeufs.statusCode).toBe(200);
    const vieux = await owner.post('/api/pantry', { label: 'Lardons', quantity: 400, unit: 'g', expiryDate: addDays(TODAY, -2), expiryKind: 'dlc' });
    expect(vieux.statusCode).toBe(200);

    const list = await generate(W(1));
    const p = line(list, 'Penne');
    expect(p.neededQty).toBe(150);
    expect(p.packages).toBe(1);
    expect(plain(p.quantityText)).toBe('1 paquet · 150 g nécessaires (250 g au placard)');
    expect(list.items.map((i) => i.label)).not.toContain('Œufs');
    expect(line(list, 'Lardons').packages).toBe(2);
    expect(list.lastGeneration?.pantry).toEqual(
      expect.arrayContaining([
        { label: 'Penne', pantryLabel: 'Penne', fully: false },
        { label: 'Œufs', pantryLabel: 'Œufs', fully: true },
      ]),
    );

    const without = await generate(W(1), { subtractPantry: false });
    expect(line(without, 'Œufs').neededQty).toBe(5);
    expect(line(without, 'Penne').neededQty).toBe(400);

    for (const r of [penne, oeufs, vieux]) expect((await owner.del(`/api/pantry/${(r.json() as PantryItemDto).id}`)).statusCode).toBe(204);
  });

  it('régénère en conservant les coches de même clé et les articles manuels', async () => {
    const first = await generate(W(1));
    const creme = line(first, 'Crème fraîche');
    const brisee = line(first, 'Pâte brisée');
    expect((await owner.patch(`/api/shopping/items/${creme.id}`, { checked: true })).statusCode).toBe(200);
    expect((await owner.patch(`/api/shopping/items/${brisee.id}`, { checked: true })).statusCode).toBe(200);
    const manual = await owner.post(`/api/shopping/lists/${first.id}/items`, { label: 'Ampoules' });
    expect(manual.statusCode).toBe(201);

    // Même menu : mêmes lignes, coches conservées.
    const same = await generate(W(1));
    expect(same.id).toBe(first.id);
    expect(line(same, 'Crème fraîche')).toMatchObject({ id: creme.id, checked: true, packages: 2 });
    expect(line(same, 'Ampoules')).toMatchObject({ source: 'manual', rayon: 'maison_bazar', isFood: false });

    // La quiche est retirée du menu : quantités revues, coche gardée, ligne cochée disparue du menu conservée.
    await planMeal(addDays(W(1), 1), 'dinner', null);
    const less = await generate(W(1));
    expect(line(less, 'Crème fraîche')).toMatchObject({ id: creme.id, checked: true, packages: 1, neededQty: 200 });
    expect(line(less, 'Crème fraîche').usedFor.map((u) => u.mealId)).toEqual([M.carbo]);
    expect(line(less, 'Pâte brisée')).toMatchObject({ id: brisee.id, checked: true });
    expect(line(less, 'Lardons').packages).toBe(1);
    expect(line(less, 'Œufs').neededQty).toBe(2);
    expect(less.lastGeneration).toMatchObject({ mealCount: 1, keptCheckedCount: 2 });

    // Retour de la quiche ; une ligne non cochée disparue du menu est supprimée.
    M.quiche = await planMeal(addDays(W(1), 1), 'dinner', R.quiche);
    expect((await owner.patch(`/api/shopping/items/${brisee.id}`, { checked: false })).statusCode).toBe(200);
    await planMeal(addDays(W(1), 1), 'dinner', null);
    const gone = await generate(W(1));
    expect(gone.items.map((i) => i.label)).not.toContain('Pâte brisée');
    M.quiche = await planMeal(addDays(W(1), 1), 'dinner', R.quiche);
    const back = await generate(W(1));
    // Le besoin dépasse ce qui est déjà dans le caddie : la ligne cochée reste telle quelle,
    // le complément est ajouté non coché (sinon le second paquet ne serait jamais pris).
    const cremes = back.items.filter((i) => i.label === 'Crème fraîche');
    expect(cremes).toHaveLength(2);
    expect(cremes.find((i) => i.checked)).toMatchObject({ id: creme.id, packages: 1, neededQty: 200 });
    const complement = cremes.find((i) => !i.checked)!;
    expect(complement).toMatchObject({ source: 'menu', packages: 1, neededQty: 200, estimatedCents: 145, note: 'Complément de la ligne déjà cochée.' });
    expect(plain(complement.quantityText)).toBe('1 paquet · 20 cl nécessaires');
    expect(back.lastGeneration?.keptCheckedCount).toBe(1);
    expect(line(back, 'Pâte brisée').checked).toBe(false);
    // Régénérer à l'identique : le complément est réutilisé, pas dupliqué.
    const again = await generate(W(1));
    expect(again.items.filter((i) => i.label === 'Crème fraîche').map((i) => [i.id, i.checked, i.packages]).sort()).toEqual(
      [[creme.id, true, 1], [complement.id, false, 1]].sort(),
    );
    // Complément coché à son tour : plus rien à ajouter.
    expect((await owner.patch(`/api/shopping/items/${complement.id}`, { checked: true })).statusCode).toBe(200);
    const both = await generate(W(1));
    expect(both.items.filter((i) => i.label === 'Crème fraîche').map((i) => i.checked)).toEqual([true, true]);
    expect((await owner.patch(`/api/shopping/items/${complement.id}`, { checked: false })).statusCode).toBe(200);
  });

  it('sans remplacement, additionne les besoins aux lignes « menu » existantes', async () => {
    const merged = await generate(W(1), { replaceMenuItems: false });
    expect(line(merged, 'Penne')).toMatchObject({ neededQty: 800, packages: 2 });
    expect(line(merged, 'Lardons')).toMatchObject({ neededQty: 800, packages: 4 });
    // La crème cochée n'est pas fusionnée : une nouvelle ligne est ajoutée.
    expect(merged.items.filter((i) => i.label === 'Crème fraîche')).toHaveLength(2);
    const reset = await generate(W(1));
    expect(line(reset, 'Penne')).toMatchObject({ neededQty: 400, packages: 1 });
    // Crème cochée (1 paquet) + complément non coché (1 paquet).
    expect(reset.items.filter((i) => i.label === 'Crème fraîche').map((i) => [i.checked, i.packages, i.neededQty])).toEqual([
      [true, 1, 200],
      [false, 1, 200],
    ]);
    expect(reset.items.filter((i) => i.source === 'menu')).toHaveLength(6);
  });

  it('ne compte pas les repas passés, sauf includePastMeals', async () => {
    const past = W(-1);
    await planMeal(addDays(past, 2), 'dinner', R.omelette);
    const list = await generate(past);
    expect(list.lastGeneration?.mealCount).toBe(0);
    // Seule la ligne cochée (déjà achetée) reste.
    expect(list.items.filter((i) => i.source === 'menu').map((i) => [i.label, i.checked])).toEqual([['Crème fraîche', true]]);
    const withPast = await generate(past, { includePastMeals: true });
    expect(withPast.lastGeneration?.mealCount).toBe(1);
    expect(withPast.items.map((i) => i.label)).toEqual(expect.arrayContaining(['Œufs', 'Ciboulette']));
    const restored = await generate(W(1));
    expect(restored.weekStartDate).toBe(W(1));
    expect(restored.items.filter((i) => i.source === 'menu')).toHaveLength(6); // dont le complément de crème
  });
});

describe('articles', () => {
  it('ajoute un produit non alimentaire du catalogue et un libellé libre', async () => {
    const list = await current();
    const res = await owner.post(`/api/shopping/lists/${list.id}/items`, { productId: P.lessive });
    expect(res.statusCode).toBe(201);
    const lessive: ShoppingItemDto = res.json();
    expect(lessive).toMatchObject({ label: 'LESSIVE LIQUIDE 2L', rayon: 'entretien', isFood: false, packages: 1, priceCents: 899, estimatedCents: 899, source: 'manual' });
    expect(lessive.product?.id).toBe(P.lessive);

    const free = await owner.post(`/api/shopping/lists/${list.id}/items`, { label: '  liquide   vaisselle ', quantityText: 'le grand modèle', note: 'parfum citron' });
    expect(free.statusCode).toBe(201);
    expect(free.json()).toMatchObject({ label: 'Liquide vaisselle', rayon: 'entretien', isFood: false, product: null, priceCents: null, quantityText: 'le grand modèle', note: 'parfum citron' });

    const voice = await owner.post(`/api/shopping/lists/${list.id}/items`, { label: 'Yaourts nature', packages: 2, source: 'voice', rayon: 'cremerie' });
    expect(voice.json()).toMatchObject({ source: 'voice', rayon: 'cremerie', isFood: true, packages: 2 });

    const detail = await current();
    expect(detail.nonFoodEstimatedCents).toBe(899);
    expect(detail.unpricedCount).toBeGreaterThanOrEqual(2);
    expect(detail.byRayon.map((r) => r.rayon)).toEqual(['cremerie', 'charcuterie_traiteur', 'epicerie_salee', 'entretien', 'maison_bazar']);
  });

  it('fusionne un ajout identique au lieu de dupliquer', async () => {
    const list = await current();
    const res = await owner.post(`/api/shopping/lists/${list.id}/items`, { productId: P.lessive, packages: 2 });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ packages: 3, estimatedCents: 2697 });
    const after = await current();
    expect(after.items.filter((i) => i.product?.id === P.lessive)).toHaveLength(1);
    const amp = await owner.post(`/api/shopping/lists/${list.id}/items`, { label: 'ampoules' });
    expect(amp.statusCode).toBe(200);
    expect(amp.json()).toMatchObject({ label: 'Ampoules', packages: 2 });
  });

  it('modifie : coche, paquets, produit remplacé (mémorisé pour l’ingrédient), suppression', async () => {
    let list = await current();
    const lessive = list.items.find((i) => i.product?.id === P.lessive)!;
    const checked = await owner.patch(`/api/shopping/items/${lessive.id}`, { checked: true });
    expect(checked.json()).toMatchObject({ checked: true });
    expect(checked.json().checkedAt).toBeTruthy();
    const unchecked = await owner.patch(`/api/shopping/items/${lessive.id}`, { checked: false, packages: 1, note: null });
    expect(unchecked.json()).toMatchObject({ checked: false, checkedAt: null, packages: 1, estimatedCents: 899 });

    const penne = line(list, 'Penne');
    const [spaghetti] = await seedProducts(ctx.db, [{ label: 'SPAGHETTI 1KG', priceCents: 199, packQty: 1000, packUnit: 'g', rayon: 'epicerie_salee' }]);
    const swapped = await owner.patch(`/api/shopping/items/${penne.id}`, { productId: spaghetti });
    expect(swapped.statusCode).toBe(200);
    expect(swapped.json()).toMatchObject({ label: 'Penne', packages: 1, priceCents: 199, estimatedCents: 199 });
    expect(plain(swapped.json().quantityText)).toBe('1 paquet · 400 g nécessaires');
    const linkRow = await ctx.db.one<{ product_id: number; source: string }>('SELECT product_id, source FROM ingredient_product_links WHERE household_id = $1 AND ingredient_key = $2', [hid, 'penne']);
    expect(linkRow).toMatchObject({ product_id: spaghetti, source: 'user' });
    list = await generate(W(1));
    expect(line(list, 'Penne').product?.id).toBe(spaghetti);
    await link('penne', P.penne);
    list = await generate(W(1));
    expect(line(list, 'Penne').product?.id).toBe(P.penne);

    const more = await owner.patch(`/api/shopping/items/${line(list, 'Lardons').id}`, { packages: 3 });
    expect(more.json()).toMatchObject({ packages: 3, estimatedCents: 747 });
    expect(plain(more.json().quantityText)).toBe('3 paquets · 400 g nécessaires');

    const yaourts = list.items.find((i) => i.label === 'Yaourts nature')!;
    expect((await owner.del(`/api/shopping/items/${yaourts.id}`)).statusCode).toBe(204);
    expect((await owner.del(`/api/shopping/items/${yaourts.id}`)).statusCode).toBe(404);
  });

  it('refuse les corps invalides', async () => {
    const list = await current();
    const url = `/api/shopping/lists/${list.id}/items`;
    expect((await owner.post(url, {})).statusCode).toBe(400);
    expect((await owner.post(url, { label: 'Pain', foo: 1 })).statusCode).toBe(400);
    const menu = await owner.post(url, { label: 'Pain', source: 'menu' });
    expect(menu.statusCode).toBe(400);
    expect(menu.json().error.message).toContain('réservée');
    expect((await owner.post(url, { label: 'Pain', packages: 0 })).statusCode).toBe(400);
    expect((await owner.post(url, { productId: 999999999 })).statusCode).toBe(404);
    const item = list.items[0];
    expect((await owner.patch(`/api/shopping/items/${item.id}`, { packages: 100 })).statusCode).toBe(400);
    expect((await owner.patch(`/api/shopping/items/${item.id}`, { label: '' })).statusCode).toBe(400);
  });
});

describe('articles récurrents', () => {
  let rec: RecurringItemDto;

  it('crée, liste et ajoute un récurrent dû (toutes les 2 semaines)', async () => {
    const res = await owner.post('/api/shopping/recurring', { productId: P.papier, everyNWeeks: 2, packages: 1 });
    expect(res.statusCode).toBe(201);
    rec = res.json();
    expect(rec).toMatchObject({ label: 'PAPIER TOILETTE X12', rayon: 'hygiene_beaute', isFood: false, everyNWeeks: 2, active: true, lastAddedWeek: null, nextDueWeek: mondayOf(TODAY) });
    const free = await owner.post('/api/shopping/recurring', { label: 'croquettes pour le chat', everyNWeeks: 4 });
    expect(free.json()).toMatchObject({ label: 'Croquettes pour le chat', rayon: 'animaux', isFood: false });
    expect((await owner.post('/api/shopping/recurring', { everyNWeeks: 2 })).statusCode).toBe(400);
    expect((await owner.post('/api/shopping/recurring', { label: 'X', everyNWeeks: 0 })).statusCode).toBe(400);

    const list = await generate(W(1));
    const papier = list.items.filter((i) => i.source === 'recurring');
    expect(papier.map((i) => i.label).sort()).toEqual(['Croquettes pour le chat', 'PAPIER TOILETTE X12']);
    expect(papier.find((i) => i.recurringItemId === rec.id)).toMatchObject({ estimatedCents: 450, rayon: 'hygiene_beaute' });
    expect(list.lastGeneration?.recurringAdded.sort()).toEqual(['Croquettes pour le chat', 'PAPIER TOILETTE X12']);

    const all: RecurringItemDto[] = (await owner.get('/api/shopping/recurring')).json();
    expect(all.find((r) => r.id === rec.id)).toMatchObject({ lastAddedWeek: W(1), nextDueWeek: W(3) });
  });

  it('ne duplique pas, et respecte la fréquence', async () => {
    const again = await generate(W(1));
    expect(again.items.filter((i) => i.recurringItemId === rec.id)).toHaveLength(1);
    expect(again.lastGeneration?.recurringAdded).toEqual([]);
    const w2 = await generate(W(2));
    expect(w2.items.filter((i) => i.recurringItemId === rec.id)).toHaveLength(1);
    const w3 = await generate(W(3));
    expect(w3.items.filter((i) => i.recurringItemId === rec.id)).toHaveLength(1);
    const all: RecurringItemDto[] = (await owner.get('/api/shopping/recurring')).json();
    expect(all.find((r) => r.id === rec.id)).toMatchObject({ lastAddedWeek: W(3), nextDueWeek: W(5) });
    await generate(W(1));
  });

  it('modifie, désactive et supprime', async () => {
    const patched = await owner.patch(`/api/shopping/recurring/${rec.id}`, { packages: 2, everyNWeeks: 3, active: false });
    expect(patched.json()).toMatchObject({ packages: 2, everyNWeeks: 3, active: false, nextDueWeek: null });
    const relabel = await owner.patch(`/api/shopping/recurring/${rec.id}`, { label: 'papier toilette', productId: null, rayon: 'hygiene_beaute' });
    expect(relabel.json()).toMatchObject({ label: 'Papier toilette', product: null });
    expect((await owner.patch(`/api/shopping/recurring/${rec.id}`, { inconnu: 1 })).statusCode).toBe(400);
    expect((await owner.del(`/api/shopping/recurring/${rec.id}`)).statusCode).toBe(204);
    expect((await owner.del(`/api/shopping/recurring/${rec.id}`)).statusCode).toBe(404);
    const list = await current();
    expect(list.items.find((i) => i.label === 'PAPIER TOILETTE X12')?.recurringItemId).toBeNull();
  });
});

describe('export', () => {
  it('texte lisible groupé par rayon, avec cases, quantités, prix et total', async () => {
    const list = await current();
    await owner.patch(`/api/shopping/items/${line(list, 'Crème fraîche').id}`, { checked: true });
    await owner.post(`/api/shopping/lists/${list.id}/items`, { label: 'Piles "AA"; et AAA' });
    const res = await owner.get(`/api/shopping/lists/${list.id}/export?format=txt`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/plain; charset=utf-8');
    expect(res.headers['content-disposition']).toBe(`attachment; filename="kourses-courses-${W(1)}.txt"`);
    const text = plain(res.body)!;
    expect(text).toContain(`🛒 ${plain(list.title)}`);
    expect(text).toContain('🥛 Crèmerie & œufs');
    expect(text).toContain('☑ Crème fraîche [CREME FRAICHE EPAISSE 20CL] — 1 paquet · 20 cl nécessaires — 1,45 €');
    expect(text).toContain('☐ Crème fraîche [CREME FRAICHE EPAISSE 20CL] — 1 paquet · 20 cl nécessaires — 1,45 € · Complément de la ligne déjà cochée.');
    expect(text).toContain('☐ Penne [PENNE RIGATE 500G] — 1 paquet · 400 g nécessaires — 1,29 €');
    expect(text).toContain('☐ Liquide vaisselle — le grand modèle · parfum citron');
    expect(text).toMatch(/Total estimé : [\d ]+,\d\d € \(alimentaire : .* · non alimentaire : .*\)/);
    expect(text).toContain('Budget de la semaine : 150 €');
    expect(text.indexOf('🥛 Crèmerie')).toBeLessThan(text.indexOf('🍝 Épicerie salée'));
    expect(text.indexOf('🍝 Épicerie salée')).toBeLessThan(text.indexOf('🧽 Entretien'));
    expect((await owner.get(`/api/shopping/lists/${list.id}/export`)).headers['content-type']).toBe('text/plain; charset=utf-8');
  });

  it('CSV « ; » UTF-8 avec BOM', async () => {
    const list = await current();
    const res = await owner.get(`/api/shopping/lists/${list.id}/export?format=csv`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toBe(`attachment; filename="kourses-courses-${W(1)}.csv"`);
    expect(res.body.charCodeAt(0)).toBe(0xfeff);
    const rows = res.body.slice(1).split('\r\n');
    expect(rows[0]).toBe('rayon;article;quantité;paquets;prix unitaire;total;coché');
    expect(rows).toContain('Crèmerie & œufs;Crème fraîche [CREME FRAICHE EPAISSE 20CL];1 paquet · 20 cl nécessaires;1;1,45;1,45;oui');
    expect(rows).toContain('Crèmerie & œufs;Crème fraîche [CREME FRAICHE EPAISSE 20CL];1 paquet · 20 cl nécessaires;1;1,45;1,45;non');
    expect(rows).toContain('Maison & bazar;"Piles ""AA""; et AAA";;1;;;non');
    expect(rows.at(-1)).toBe('');
    expect(rows).toHaveLength(list.items.length + 2); // en-tête + articles + fin de ligne finale
    expect((await owner.get(`/api/shopping/lists/${list.id}/export?format=pdf`)).statusCode).toBe(400);
  });
});

describe('« il manque… »', () => {
  it('ajoute à la liste active, rapproche le produit et vide le placard', async () => {
    const butter = await owner.post('/api/pantry', { label: 'Beurre doux', productId: P.beurre, location: 'frigo' });
    expect(butter.statusCode).toBe(200);
    const res = await owner.post('/api/shopping/missing', { label: 'beurre' });
    expect(res.statusCode).toBe(200);
    const body: ReportMissingResponse = res.json();
    expect(body.item).toMatchObject({ label: 'Beurre', source: 'missing', rayon: 'cremerie', isFood: true, packages: 1 });
    expect(body.item.product?.id).toBe(P.beurre);
    expect(body.item.estimatedCents).toBe(230);
    expect(body.alreadyListed).toBe(false);
    expect(body.suggestions).toEqual([]);
    expect(body.suggestionsSource).toBeNull();
    expect(body.pantryItemsUsed?.map((p) => [p.id, p.status])).toEqual([[(butter.json() as PantryItemDto).id, 'used']]);

    const twice = await owner.post('/api/shopping/missing', { label: 'Beurre', note: 'demi-sel si possible' });
    expect(twice.json()).toMatchObject({ alreadyListed: true });
    expect(twice.json().item.id).toBe(body.item.id);
    expect(twice.json().item.note).toBe('demi-sel si possible');
    const list = await current();
    expect(list.items.filter((i) => i.source === 'missing')).toHaveLength(1);
    const ev = await events('item_missing');
    expect(ev.at(-1)!.payload).toMatchObject({ label: 'Beurre', itemId: body.item.id, listId: list.id, alreadyListed: true });
    expect(ev[0].payload.pantryItemIds).toEqual([(butter.json() as PantryItemDto).id]);

    const lessive = await owner.post('/api/shopping/missing', { label: 'lessive', mealId: M.carbo });
    expect(lessive.json()).toMatchObject({ suggestions: [], suggestionsSource: null });
    expect(lessive.json().item).toMatchObject({ rayon: 'entretien', isFood: false });
    const unknown = await owner.post('/api/shopping/missing', { label: 'zygomatique bleu' });
    expect(unknown.json().item).toMatchObject({ label: 'Zygomatique bleu', product: null, rayon: 'autre' });
    expect((await owner.post('/api/shopping/missing', {})).statusCode).toBe(400);
  });

  it('propose des remplacements (table) et d’autres recettes sans l’ingrédient', async () => {
    setGemini(unconfigured());
    const res = await owner.post('/api/shopping/missing', { label: 'crème fraîche', mealId: M.carbo });
    expect(res.statusCode).toBe(200);
    const body: ReportMissingResponse = res.json();
    expect(body.suggestionsSource).toBe('heuristic');
    // Paul est sans lactose : les remplacements laitiers sont écartés.
    const subs = body.suggestions.filter((s) => s.kind === 'substitute');
    expect(subs.length).toBeGreaterThan(0);
    expect(subs.every((s) => !/yaourt|lait|beurre|fromage/i.test(s.text))).toBe(true);
    const others = body.suggestions.filter((s) => s.kind === 'other_recipe');
    expect(others.map((s) => s.recipeId)).toEqual([R.omelette]);
    expect(plain(others[0].text)).toContain('Plutôt « Omelette aux fines herbes » : sans crème fraîche, prête en 15 min');
    expect(body.item.label).toBe('Crème fraîche');
    expect(body.alreadyListed).toBe(false);
  });

  it('utilise Gemini quand il est configuré, avec repli sur la table en cas d’échec', async () => {
    const fake = new FakeGemini({ 'shopping.substitute': () => ({ substitutes: ['- du yaourt grec, même quantité', '', 'Lait de coco'] }) });
    setGemini(fake);
    const res = await owner.post('/api/shopping/missing', { label: 'lardons', mealId: M.quiche });
    expect(res.statusCode).toBe(200);
    const body: ReportMissingResponse = res.json();
    expect(body.suggestionsSource).toBe('gemini');
    expect(body.suggestions.filter((s) => s.kind === 'substitute').map((s) => s.text)).toEqual(['Du yaourt grec, même quantité.', 'Lait de coco.']);
    const call = fake.calls.find((c) => c.label === 'shopping.substitute')!;
    const prompt = plain(String((call.opts as { parts: string }).parts))!;
    expect(prompt).toContain('Recette : « Quiche lorraine »');
    expect(prompt).toContain('Ingrédient manquant : lardons (dans la recette : 200 g de lardons)');
    expect(prompt).toContain('Paul (régime : sans lactose)');
    expect(prompt).not.toContain('@');

    setGemini(new FakeGemini({ 'shopping.substitute': () => Promise.reject(geminiUnavailable('Quota dépassé.')) }));
    const fallback: ReportMissingResponse = (await owner.post('/api/shopping/missing', { label: 'lardons', mealId: M.quiche })).json();
    expect(fallback.suggestionsSource).toBe('heuristic');
    expect(fallback.alreadyListed).toBe(true);
    expect(fallback.suggestions.some((s) => s.kind === 'substitute' && /jambon|bacon|champignons/i.test(s.text))).toBe(true);
    setGemini(unconfigured());
  });
});

describe('fin des courses', () => {
  it('termine la liste : dépense, placard, événement, nouvelle liste ensuite', async () => {
    const list = await current();
    const penne = line(list, 'Penne');
    const lessive = list.items.find((i) => i.product?.id === P.lessive)!;
    await owner.patch(`/api/shopping/items/${penne.id}`, { checked: true });
    await owner.patch(`/api/shopping/items/${lessive.id}`, { checked: true });
    const res = await owner.post(`/api/shopping/lists/${list.id}/complete`, { actualTotalCents: 4590, moveToPantry: true });
    expect(res.statusCode, res.body).toBe(200);
    const done: ShoppingListDetail = res.json();
    expect(done.status).toBe('done');
    expect(done.completedAt).toBeTruthy();
    expect(done.actualCents).toBe(4590);
    expect(done.completion?.expenseId).toBeTruthy();
    // Lignes « menu » : seul le reste après les repas prévus va au placard (penne : 500 g achetés,
    // 400 g prévus ; crème : 1 paquet pour 20 cl prévus, rien ne reste).
    expect(done.completion?.pantryItemsCreated).toBe(1);

    const expenses: ExpenseDto[] = (await owner.get('/api/expenses')).json();
    expect(expenses.find((e) => e.id === done.completion?.expenseId)).toMatchObject({ amountCents: 4590, listId: list.id, weekStart: W(1), date: TODAY });

    const pantry: PantryItemDto[] = (await owner.get('/api/pantry')).json();
    const fromShop = pantry.filter((p) => p.addedVia === 'shopping');
    expect(fromShop.map((p) => [p.label, p.quantity, p.unit, p.location, p.expiryDate])).toEqual([['Penne', 100, 'g', 'placard', null]]);
    expect(pantry.some((p) => /lessive/i.test(p.label))).toBe(false);

    const ev = await events('list_completed');
    expect(ev.at(-1)!.payload).toMatchObject({ listId: list.id, actualTotalCents: 4590, checkedCount: 3, pantryCount: 1, expenseId: done.completion?.expenseId });

    expect((await owner.post(`/api/shopping/lists/${list.id}/complete`, {})).statusCode).toBe(409);
    expect((await owner.post(`/api/shopping/lists/${list.id}/items`, { label: 'Pain' })).statusCode).toBe(409);

    const next = await current();
    expect(next.id).not.toBe(list.id);
    expect(next.items).toEqual([]);
    expect(next.weekStartDate).toBeNull();
    const again = await owner.get(`/api/shopping/lists/${list.id}`);
    expect(again.json()).toMatchObject({ status: 'done', itemCount: list.items.length });
  });

  it('reporte les articles non cochés sur la nouvelle liste si demandé', async () => {
    const list = await current();
    const a: ShoppingItemDto = (await owner.post(`/api/shopping/lists/${list.id}/items`, { label: 'Pain de mie' })).json();
    await owner.post(`/api/shopping/lists/${list.id}/items`, { label: 'Éponges', packages: 2 });
    await owner.patch(`/api/shopping/items/${a.id}`, { checked: true });
    const res = await owner.post(`/api/shopping/lists/${list.id}/complete`, { carryOverUnchecked: true, actualTotalCents: null });
    expect(res.statusCode).toBe(200);
    expect(res.json().completion).toEqual({ expenseId: null, pantryItemsCreated: 0, carriedOver: 1 });
    const next = await current();
    expect(next.items.map((i) => [i.label, i.packages, i.checked])).toEqual([['Éponges', 2, false]]);
  });

  it('historique : liste active d’abord, puis listes terminées', async () => {
    const res = await owner.get('/api/shopping/lists');
    expect(res.statusCode).toBe(200);
    const lists: ShoppingListSummary[] = res.json();
    expect(lists[0].status).toBe('active');
    expect(lists.slice(1).every((l) => l.status === 'done')).toBe(true);
    expect(lists.find((l) => l.actualCents === 4590)).toMatchObject({ weekStartDate: W(1) });
    const done: ShoppingListSummary[] = (await owner.get('/api/shopping/lists?status=done&limit=1')).json();
    expect(done).toHaveLength(1);
    expect(done[0].status).toBe('done');
  });

  it('valide le corps', async () => {
    const list = await current();
    expect((await owner.post(`/api/shopping/lists/${list.id}/complete`, { actualTotalCents: -5 })).statusCode).toBe(400);
    expect((await owner.post(`/api/shopping/lists/${list.id}/complete`, { actualTotalCents: 12.5 })).statusCode).toBe(400);
    expect((await owner.post(`/api/shopping/lists/${list.id}/complete`, { moveToPantry: 'oui' })).statusCode).toBe(400);
  });
});

describe('isolation entre foyers', () => {
  it('un autre foyer ne voit ni ne modifie rien', async () => {
    const mine = await current();
    const item = mine.items[0];
    const recurring: RecurringItemDto = (await owner.post('/api/shopping/recurring', { label: 'Sel' })).json();

    expect((await other.get(`/api/shopping/lists/${mine.id}`)).statusCode).toBe(404);
    expect((await other.get(`/api/shopping/lists/${mine.id}/export`)).statusCode).toBe(404);
    expect((await other.post(`/api/shopping/lists/${mine.id}/items`, { label: 'Intrus' })).statusCode).toBe(404);
    expect((await other.post(`/api/shopping/lists/${mine.id}/complete`, {})).statusCode).toBe(404);
    expect((await other.patch(`/api/shopping/items/${item.id}`, { checked: true })).statusCode).toBe(404);
    expect((await other.del(`/api/shopping/items/${item.id}`)).statusCode).toBe(404);
    expect((await other.patch(`/api/shopping/recurring/${recurring.id}`, { packages: 3 })).statusCode).toBe(404);
    expect((await other.del(`/api/shopping/recurring/${recurring.id}`)).statusCode).toBe(404);
    expect((await other.post('/api/shopping/missing', { label: 'beurre', mealId: M.carbo })).statusCode).toBe(404);

    const theirs = await other.get('/api/shopping/lists/current');
    expect(theirs.statusCode).toBe(200);
    expect(theirs.json().id).not.toBe(mine.id);
    expect(theirs.json().items).toEqual([]);
    const gen = await other.post(`/api/shopping/lists/from-week/${W(1)}`, {});
    expect(gen.json()).toMatchObject({ itemCount: 0 });
    expect(gen.json().lastGeneration.mealCount).toBe(0);
    expect((await other.get('/api/shopping/lists')).json()).toHaveLength(1);
    expect((await other.get('/api/shopping/recurring')).json()).toEqual([]);
    expect((await other.post('/api/shopping/lists/' + theirs.json().id + '/items', { productId: P.lessive })).statusCode).toBe(201);

    const after = await current();
    expect(after.items.map((i) => i.id)).toEqual(mine.items.map((i) => i.id));
    expect(after.items[0].checked).toBe(item.checked);
  });
});

describe('placard tenu à jour par les courses', () => {
  it('ce qui est prévu pour les repas est réputé mangé : listes suivantes complètes, repas annulé compté une fois', async () => {
    const [farfalle, poulet] = await seedProducts(ctx.db, [
      { label: 'FARFALLE 500G', priceCents: 99, packQty: 500, packUnit: 'g', rayon: 'epicerie_salee' },
      { label: 'FILET DE POULET 600G', priceCents: 899, packQty: 600, packUnit: 'g', rayon: 'boucherie' },
    ]);
    await addRecipe('farfallePoulet', {
      title: 'Farfalle au poulet',
      servings: 4,
      prepMinutes: 10,
      cookMinutes: 15,
      ingredients: [
        { name: 'farfalle', quantity: 400, unit: 'g' },
        { name: 'filet de poulet', quantity: 600, unit: 'g' },
        { name: 'parmesan', quantity: 60, unit: 'g' },
      ],
      steps: [{ text: 'Cuire, mélanger.' }],
    });
    await link('farfalle', farfalle);
    await link('filet de poulet', poulet);
    const parmesan = (await owner.post('/api/pantry', { label: 'Parmesan', productId: P.parmesan, quantity: 100, unit: 'g', location: 'frigo' })).json() as PantryItemDto;
    const m1 = await planMeal(W(3), 'dinner', R.farfallePoulet);
    const m2 = await planMeal(addDays(W(3), 1), 'dinner', R.farfallePoulet);
    const m3 = await planMeal(addDays(W(3), 2), 'dinner', R.farfallePoulet);
    const available = async (key: string) => {
      const rows: PantryItemDto[] = (await owner.get('/api/pantry')).json();
      return rows.filter((p) => p.ingredientKey === key).reduce((s, p) => s + (p.quantityBase ?? 0), 0);
    };

    // 1. Courses de la semaine : tout est pris, le placard est tenu à jour.
    const list = await generate(W(3));
    const menu = list.items.filter((i) => i.source === 'menu');
    expect(menu.map((i) => [i.label, i.neededQty, i.packages]).sort()).toEqual([
      ['Farfalle', 1200, 3],
      ['Filet de poulet', 1800, 3],
      ['Parmesan', 80, 1],
    ]);
    for (const i of menu) expect((await owner.patch(`/api/shopping/items/${i.id}`, { checked: true })).statusCode).toBe(200);
    const done: ShoppingListDetail = (await owner.post(`/api/shopping/lists/${list.id}/complete`, { moveToPantry: true })).json();
    expect(done.completion?.pantryItemsCreated).toBe(2);
    const fromShop = ((await owner.get('/api/pantry')).json() as PantryItemDto[]).filter((p) => p.addedVia === 'shopping' && ['farfalle', 'parmesan', 'filet de poulet'].includes(p.ingredientKey ?? ''));
    // Restes après les 3 repas prévus : 1500 − 1200 g de farfalle, 100 − 80 g de parmesan ; pas de poulet.
    expect(fromShop.map((p) => [p.label, p.quantity, p.unit, p.location]).sort()).toEqual([
      ['Farfalle', 300, 'g', 'placard'],
      ['Parmesan', 20, 'g', 'frigo'],
    ]);
    // Le parmesan du placard a servi à ces repas : consommé.
    expect(((await owner.get(`/api/pantry?status=all`)).json() as PantryItemDto[]).find((p) => p.id === parmesan.id)?.status).toBe('used');
    expect((await events('list_completed')).at(-1)!.payload).toMatchObject({ listId: list.id, pantryCount: 2, pantryUsedCount: 1 });

    // 2. Repas cuisiné. Nouvelle liste pour la même semaine : les repas restants sont déjà pourvus.
    expect((await owner.post(`/api/meals/${m1}/cooked`, { cooked: true })).statusCode).toBe(200);
    const same = await generate(W(3));
    expect(same.lastGeneration?.mealCount).toBe(2);
    expect(same.items.filter((i) => i.source === 'menu')).toEqual([]);
    expect(same.lastGeneration).not.toHaveProperty('pantryUse');

    // 3. La semaine suivante, la liste contient bien ce qui a été acheté puis mangé.
    await planMeal(W(4), 'dinner', R.farfallePoulet);
    const next = await generate(W(4));
    expect(next.items.filter((i) => i.source === 'menu').map((i) => [i.label, i.neededQty]).sort()).toEqual([
      ['Farfalle', 100],
      ['Filet de poulet', 600],
      ['Parmesan', 40],
    ]);

    // 4. Repas annulé : ses ingrédients vont au placard, une seule fois.
    expect((await owner.post(`/api/meals/${m2}/skip`, { action: 'cancel' })).statusCode).toBe(200);
    expect(await available('farfalle')).toBe(700);
    expect(await available('filet de poulet')).toBe(600);
    expect(await available('parmesan')).toBe(80);
    expect(m3).toBeTruthy();
  });
});
