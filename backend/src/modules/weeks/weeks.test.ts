import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GenerateJsonOptions } from '../../services/gemini';
import type { AbsenceDto, MealDto, PersonDto, RecipeInput, SkipMealResponse, SwapProposal, WeekDetail, WeekSummary } from '@shared/api-types';
import { createTestContext, seedProducts, type TestClient, type TestContext } from '../../test/helpers';
import { createUnconfiguredGemini, FakeGemini, setGemini } from '../../services/gemini';
import { addDays, mondayOf, todayParis } from '../../lib/dates';
import { geminiUnavailable } from '../../lib/errors';
import { newInviteCode } from '../household/service';
import { keyOf } from '../recipes/ingredients';
import { RecipeInputSchema } from '../recipes/schemas';
import { createRecipe } from '../recipes/service';
import { createStarterPack } from '../recipes/starter';
import { roundToQuarter } from './attendance';
import { flushWeekBackgroundTasks } from './planner';

let ctx: TestContext;
let owner: TestClient;
let hid: string;
let userId: string;
let lea: PersonDto;
let paul: PersonDto;
let zoe: PersonDto;
let other: Awaited<ReturnType<typeof createOtherHousehold>>;
const recipes: Record<string, string> = {};

const TODAY = todayParis();
/** Semaines de test, toutes à venir (lundis). */
const W = (n: number) => addDays(mondayOf(TODAY), 7 * n);
const unconfigured = () => createUnconfiguredGemini('test-model', 'test-image');

async function createOtherHousehold(c: TestContext) {
  const h = await c.db.one<{ id: string }>('INSERT INTO households (name, invite_code) VALUES ($1, $2) RETURNING id', ['Les Voisins', newInviteCode()]);
  const u = await c.db.one<{ id: string }>(
    `INSERT INTO users (household_id, email, display_name, password_hash, role) VALUES ($1, 'voisin@test.local', 'Zoé', 'x', 'owner') RETURNING id`,
    [h.id],
  );
  const cookie = `kourses_session=${c.app.jwt.sign({ sub: u.id, hid: h.id, role: 'owner', tv: 0 })}`;
  const inject = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
    c.app.inject({ method, url, payload: payload as any, headers: { cookie } });
  return {
    householdId: h.id,
    get: (url: string) => inject('GET', url),
    post: (url: string, body: unknown) => inject('POST', url, body),
    patch: (url: string, body: unknown) => inject('PATCH', url, body),
    del: (url: string) => inject('DELETE', url),
  };
}

async function addRecipe(key: string, input: RecipeInput): Promise<string> {
  const id = await createRecipe(ctx.db, hid, userId, RecipeInputSchema.parse(input));
  recipes[key] = id;
  return id;
}

async function link(name: string, productId: number) {
  await ctx.db.exec(
    `INSERT INTO ingredient_product_links (household_id, ingredient_key, product_id, confirmed, source) VALUES ($1, $2, $3, true, 'user')
     ON CONFLICT (household_id, ingredient_key) DO UPDATE SET product_id = EXCLUDED.product_id, confirmed = true, source = 'user'`,
    [hid, keyOf(name), productId],
  );
}

/**
 * POST /weeks/:start/generate est limité à 5 appels par minute et par adresse IP : chaque appel de
 * test vient d'une adresse différente (X-Forwarded-For, l'app fait confiance au proxy).
 */
let generateIp = 0;
function generate(start: string, body: unknown, client: TestClient = owner) {
  generateIp++;
  return client.request('POST', `/api/weeks/${start}/generate`, body, { 'x-forwarded-for': `10.20.${Math.floor(generateIp / 250)}.${generateIp % 250}` });
}

async function week(start: string): Promise<WeekDetail> {
  const res = await owner.get(`/api/weeks/${start}`);
  expect(res.statusCode).toBe(200);
  return res.json();
}

function meal(w: WeekDetail, date: string, slot: 'lunch' | 'dinner' | 'breakfast'): MealDto {
  const m = w.days.find((d) => d.date === date)?.meals.find((x) => x.slot === slot);
  if (!m) throw new Error(`repas ${date} ${slot} absent`);
  return m;
}

function allMeals(w: WeekDetail): MealDto[] {
  return w.days.flatMap((d) => d.meals);
}

async function events(type: string): Promise<{ payload: any }[]> {
  return ctx.db.many('SELECT payload FROM events WHERE household_id = $1 AND type = $2 ORDER BY id', [hid, type]);
}

/** Réponse FakeGemini construite à partir du prompt (codes R… et repas à composer). */
function promptInfo(opts: GenerateJsonOptions<unknown>) {
  const prompt = String(opts.parts);
  const codes = new Map<string, string>();
  for (const m of prompt.matchAll(/^- (R\d+) · (.+?) · /gm)) codes.set(m[2], m[1]);
  const meals = [...prompt.matchAll(/^- (\d{4}-\d{2}-\d{2}) \([^)]*\) slot=(\w+)/gm)].map((m) => ({ date: m[1], slot: m[2] }));
  return { prompt, codes, meals };
}

const SUITABLE = [
  'Pâtes carbonara',
  'Soupe de légumes',
  'Omelette aux champignons',
  'Croque-monsieur',
  'Salade niçoise',
  'Curry de lentilles corail',
  'Saumon en papillote et riz',
  'Risotto aux champignons',
  'Chili con carne',
  'Quiche lorraine',
  'Hachis parmentier',
  'Gratin dauphinois',
  'Poulet rôti et pommes de terre',
  'Lasagnes bolognaise',
];

beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ctx.signupOwner();
  hid = owner.me.household.id;
  userId = owner.me.user.id;
  other = await createOtherHousehold(ctx);
  const year = Number(TODAY.slice(0, 4));
  lea = (await owner.post('/api/persons', { name: 'Léa', birthYear: year - 9, sex: 'f', allergens: ['arachides'] })).json();
  paul = (await owner.post('/api/persons', { name: 'Paul', birthYear: year - 40, sex: 'm', weightKg: 80, heightCm: 180, activityLevel: 'active' })).json();
  zoe = (await owner.post('/api/persons', { name: 'Zoé', birthYear: year - 38, sex: 'f', dislikes: ['champignons'] })).json();
  expect((await owner.patch('/api/household', { weeklyBudgetCents: 15000 })).statusCode).toBe(200);
  // Limites de temps explicites : les menus générés ne dépendent pas des valeurs par défaut.
  expect((await owner.patch('/api/household', { settings: { weekdayMaxMinutes: 45, weekendMaxMinutes: 120 } })).statusCode).toBe(200);

  const [spaghetti, pesto, creme, lardons, sel] = await seedProducts(ctx.db, [
    { label: 'SPAGHETTI N°5 500G', priceCents: 150, packQty: 500, packUnit: 'g', rayon: 'epicerie_salee' },
    { label: 'PESTO ALLA GENOVESE 190G', priceCents: 250, packQty: 190, packUnit: 'g', rayon: 'epicerie_salee' },
    { label: 'CREME FRAICHE EPAISSE 20CL', priceCents: 120, packQty: 200, packUnit: 'ml', rayon: 'cremerie' },
    { label: 'LARDONS FUMES 2X100G', priceCents: 260, packQty: 200, packUnit: 'g', rayon: 'charcuterie_traiteur' },
    { label: 'SEL FIN 1KG', priceCents: 60, packQty: 1000, packUnit: 'g', rayon: 'condiments_sauces' },
  ]);
  await addRecipe('pesto', {
    title: 'Pâtes au pesto',
    servings: 4,
    prepMinutes: 5,
    cookMinutes: 12,
    tags: ['rapide'],
    ingredients: [
      { name: 'spaghetti', quantity: 400, unit: 'g' },
      { name: 'pesto', quantity: 190, unit: 'g' },
    ],
    steps: [{ text: 'Cuire les pâtes, mélanger au pesto.' }],
  });
  await addRecipe('satay', {
    title: 'Poulet satay',
    servings: 4,
    prepMinutes: 15,
    cookMinutes: 15,
    frequency: 'often',
    isFavorite: true,
    allergens: ['arachides'],
    dietFlags: ['volaille', 'viande'],
    ingredients: [
      { name: 'blanc de poulet', quantity: 600, unit: 'g' },
      { name: 'beurre de cacahuète', quantity: 100, unit: 'g' },
    ],
    steps: [{ text: 'Saisir le poulet, napper de sauce.' }],
  });
  await addRecipe('fraiche', {
    title: 'Pâtes à la crème et aux lardons',
    servings: 4,
    prepMinutes: 10,
    cookMinutes: 15,
    ingredients: [
      { name: 'spaghetti', quantity: 400, unit: 'g' },
      { name: 'crème fraîche', quantity: 20, unit: 'cl' },
      { name: 'lardons', quantity: 200, unit: 'g' },
      { name: 'sel', quantity: 1, unit: 'cac' },
    ],
    steps: [{ text: 'Cuire les pâtes, ajouter crème et lardons.' }],
  });
  await link('spaghetti', spaghetti);
  await link('pesto', pesto);
  await link('crème fraîche', creme);
  await link('lardons', lardons);
  await link('sel', sel);
  const pack = await createStarterPack(ctx.db, hid, userId);
  for (const r of pack.recipes) recipes[r.title] = r.id;
});

afterAll(async () => {
  await flushWeekBackgroundTasks();
  await ctx?.close();
});

// =============================================================================

describe('semaine — création et lecture', () => {
  it('toute date est ramenée au lundi ; la semaine et ses repas sont créés', async () => {
    const res = await owner.get(`/api/weeks/${addDays(W(1), 2)}`);
    expect(res.statusCode).toBe(200);
    const w: WeekDetail = res.json();
    expect(w.startDate).toBe(W(1));
    expect(w.status).toBe('draft');
    expect(w.budgetCents).toBe(15000);
    expect(w.days.map((d) => d.date)).toEqual(Array.from({ length: 7 }, (_, i) => addDays(W(1), i)));
    expect(w.slots).toEqual(['lunch', 'dinner']);
    for (const d of w.days) expect(d.meals.map((m) => m.slot)).toEqual(['lunch', 'dinner']);
    const m = meal(w, W(1), 'dinner');
    expect(m).toMatchObject({ kind: 'recipe', recipe: null, status: 'planned', title: 'À planifier', guests: 0, servingsOverride: null, warnings: [] });
    expect(w.toPlanCount).toBe(14);
    expect(w.mealCount).toBe(0);
    expect(w.estimatedCostCents).toBeNull();
    expect(w.actualCostCents).toBeNull();
    // Idempotent : même semaine, mêmes repas.
    const again = await week(W(1));
    expect(again.id).toBe(w.id);
    expect(allMeals(again).map((x) => x.id)).toEqual(allMeals(w).map((x) => x.id));
  });

  it('400 pour une date invalide', async () => {
    expect((await owner.get('/api/weeks/2026-13-40')).statusCode).toBe(400);
    expect((await owner.get('/api/weeks/demain')).statusCode).toBe(400);
  });

  it('portions = Σ facteurs des présents, arrondi au quart', async () => {
    const w = await week(W(1));
    const m = meal(w, W(1), 'lunch');
    expect(m.presentPersonIds).toEqual([lea.id, paul.id, zoe.id]);
    expect(m.servings).toBe(roundToQuarter(lea.portionFactor + paul.portionFactor + zoe.portionFactor));
    expect(m.computedServings).toBe(m.servings);
  });

  it('PATCH /weeks/:start : budget, notes, statut', async () => {
    const res = await owner.patch(`/api/weeks/${W(1)}`, { budgetCents: 12000, notes: '  Anniversaire samedi  ', status: 'validated' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ budgetCents: 12000, notes: 'Anniversaire samedi', status: 'validated' });
    expect((await owner.patch(`/api/weeks/${W(1)}`, { status: 'fini' })).statusCode).toBe(400);
    expect((await owner.patch(`/api/weeks/${W(1)}`, { inconnu: 1 })).statusCode).toBe(400);
  });
});

describe('présence — absences, invités, forçage', () => {
  it('une absence retire la personne des repas concernés (calcul à la lecture)', async () => {
    const res = await owner.post('/api/absences', { personIds: [paul.id], startDate: addDays(W(1), 1), endDate: addDays(W(1), 2), slots: ['lunch'], note: 'Déplacement' });
    expect(res.statusCode).toBe(200);
    const created: AbsenceDto[] = res.json();
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ personId: paul.id, personName: 'Paul', slots: ['lunch'], note: 'Déplacement' });

    const w = await week(W(1));
    const tueLunch = meal(w, addDays(W(1), 1), 'lunch');
    const tueDinner = meal(w, addDays(W(1), 1), 'dinner');
    expect(tueLunch.presentPersonIds).toEqual([lea.id, zoe.id]);
    expect(tueLunch.servings).toBe(roundToQuarter(lea.portionFactor + zoe.portionFactor));
    expect(tueDinner.presentPersonIds).toContain(paul.id);
    expect(w.absences.map((a) => a.id)).toContain(created[0].id);

    // Suppression : les portions reviennent aussitôt.
    expect((await owner.del(`/api/absences/${created[0].id}`)).statusCode).toBe(204);
    const after = await week(W(1));
    expect(meal(after, addDays(W(1), 1), 'lunch').presentPersonIds).toContain(paul.id);
  });

  it('invités et forçage des portions', async () => {
    const w = await week(W(1));
    const m = meal(w, addDays(W(1), 3), 'dinner');
    const base = m.servings;
    let r = await owner.patch(`/api/meals/${m.id}`, { guests: 2 });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ guests: 2, servings: roundToQuarter(base + 2) });
    r = await owner.patch(`/api/meals/${m.id}`, { servingsOverride: 6.1 });
    expect(r.json()).toMatchObject({ servingsOverride: 6, servings: 6, computedServings: roundToQuarter(base + 2) });
    r = await owner.patch(`/api/meals/${m.id}`, { servingsOverride: null, guests: 0 });
    expect(r.json()).toMatchObject({ servingsOverride: null, servings: base });
    expect((await owner.patch(`/api/meals/${m.id}`, { guests: -1 })).statusCode).toBe(400);
  });

  it('personne absente et aucun invité : 0 portion', async () => {
    const date = addDays(W(1), 4);
    const res = await owner.post('/api/absences', { personIds: [lea.id, paul.id, zoe.id], startDate: date, endDate: date });
    expect(res.statusCode).toBe(200);
    const ids = (res.json() as AbsenceDto[]).map((a) => a.id);
    expect(ids).toHaveLength(3);
    const w = await week(W(1));
    const m = meal(w, date, 'dinner');
    expect(m.presentPersonIds).toEqual([]);
    expect(m.servings).toBe(0);
    for (const id of ids) await owner.del(`/api/absences/${id}`);
    const ev = await events('absence_added');
    expect(ev.at(-1)?.payload).toMatchObject({ personNames: ['Léa', 'Paul', 'Zoé'], startDate: date, endDate: date });
  });
});

describe('repas — recette, coût estimé, avertissements, restes', () => {
  it('coût estimé = coût de la recette à l’échelle des portions, mémorisé en base', async () => {
    const w = await week(W(1));
    const m = meal(w, W(1), 'dinner');
    const res = await owner.patch(`/api/meals/${m.id}`, { recipeId: recipes.pesto });
    expect(res.statusCode).toBe(200);
    const dto: MealDto = res.json();
    expect(dto.recipe?.id).toBe(recipes.pesto);
    expect(dto.recipe?.costCents).toBe(370); // 400 g / 500 g × 1,50 € + 190 g × 2,50 €
    expect(dto.estimatedCostCents).toBe(Math.round((370 * dto.servings) / 4));
    expect(dto.title).toBe('Pâtes au pesto');
    const row = await ctx.db.one<{ estimated_cost_cents: number; servings: number }>('SELECT estimated_cost_cents, servings FROM meals WHERE id = $1', [m.id]);
    expect(row.estimated_cost_cents).toBe(dto.estimatedCostCents);
    expect(Number(row.servings)).toBe(dto.servings);
    const wk = await week(W(1));
    expect(wk.estimatedCostCents).toBe(dto.estimatedCostCents);
    expect(wk.mealCount).toBe(1);
  });

  it('avertit quand un présent est allergique', async () => {
    const w = await week(W(1));
    const m = meal(w, W(1), 'lunch');
    const dto: MealDto = (await owner.patch(`/api/meals/${m.id}`, { recipeId: recipes.satay })).json();
    expect(dto.warnings).toContain('Léa est allergique aux arachides.');
  });

  it('avertit de ce que quelqu’un n’aime pas et du temps au-delà de la limite', async () => {
    await owner.patch('/api/household', { settings: { weekdayMaxMinutes: 30 } });
    const w = await week(W(1));
    const m = meal(w, addDays(W(1), 1), 'dinner');
    const dto: MealDto = (await owner.patch(`/api/meals/${m.id}`, { recipeId: recipes['Risotto aux champignons'] })).json();
    expect(dto.warnings).toContain('Zoé n’aime pas\u00a0: champignons.');
    expect(dto.warnings.some((x) => x.includes('au-delà de votre limite du soir en semaine (30\u00a0min)'))).toBe(true);
    await owner.patch('/api/household', { settings: { weekdayMaxMinutes: 45 } });
  });

  it('recette d’un autre foyer ou inconnue : 404 ; type incompatible : 400', async () => {
    const w = await week(W(1));
    const m = meal(w, addDays(W(1), 2), 'dinner');
    expect((await owner.patch(`/api/meals/${m.id}`, { recipeId: '00000000-0000-4000-8000-000000000000' })).statusCode).toBe(404);
    expect((await owner.patch(`/api/meals/${m.id}`, { kind: 'out', recipeId: recipes.pesto })).statusCode).toBe(400);
    const out: MealDto = (await owner.patch(`/api/meals/${m.id}`, { kind: 'out', note: 'Pizzeria' })).json();
    expect(out).toMatchObject({ kind: 'out', recipe: null, title: 'Repas à l’extérieur', estimatedCostCents: null });
    await owner.patch(`/api/meals/${m.id}`, { kind: 'recipe', note: null });
  });

  it('restes : rattachés au dîner de la veille, qui est cuisiné en plus grande quantité', async () => {
    const w = await week(W(1));
    const sat = meal(w, addDays(W(1), 5), 'dinner');
    const sun = meal(w, addDays(W(1), 6), 'lunch');
    await owner.patch(`/api/meals/${sat.id}`, { recipeId: recipes['Poulet rôti et pommes de terre'] });
    const left: MealDto = (await owner.patch(`/api/meals/${sun.id}`, { kind: 'leftovers' })).json();
    expect(left.kind).toBe('leftovers');
    expect(left.leftoversOf?.mealId).toBe(sat.id);
    expect(left.title).toBe('Restes\u00a0: Poulet rôti et pommes de terre');
    expect(left.estimatedCostCents).toBeNull();
    const w2 = await week(W(1));
    const sat2 = meal(w2, addDays(W(1), 5), 'dinner');
    expect(sat2.leftoverServings).toBe(left.servings);
    expect(sat2.servings).toBe(roundToQuarter((sat2.computedServings ?? 0) + left.servings));
    // Restes invalides (repas plus tard) : 400.
    const mon = meal(w2, W(1), 'lunch');
    expect((await owner.patch(`/api/meals/${mon.id}`, { kind: 'leftovers', leftoversOfMealId: sat.id })).statusCode).toBe(400);
  });

  it('GET /meals/:id', async () => {
    const w = await week(W(1));
    const m = meal(w, W(1), 'dinner');
    const res = await owner.get(`/api/meals/${m.id}`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: m.id, weekStart: W(1) });
  });
});

describe('génération heuristique (sans Gemini)', () => {
  it('remplit la semaine sans doublon, sans allergène des présents, avec des notes explicatives', async () => {
    setGemini(unconfigured());
    // Léa absente le vendredi soir : seul repas où le poulet satay (favori) est possible.
    const friday = addDays(W(2), 4);
    await owner.post('/api/absences', { personIds: [lea.id], startDate: friday, endDate: friday, slots: ['dinner'] });
    const res = await generate(W(2), {});
    expect(res.statusCode).toBe(200);
    const w: WeekDetail = res.json();
    expect(w.generatedBy).toBe('heuristic');
    expect(w.generationNotes).toContain('assistant IA non configuré');
    expect(w.generationNotes).toContain('repas planifiés');
    const meals = allMeals(w);
    const ids = meals.map((m) => m.recipe?.id).filter(Boolean);
    expect(ids.length).toBe(14);
    expect(new Set(ids).size).toBe(14);
    for (const m of meals) {
      if (m.recipe?.allergens.includes('arachides')) expect(m.presentPersonIds).not.toContain(lea.id);
      expect(m.warnings.filter((x) => x.includes('allergique'))).toEqual([]);
    }
    expect(meal(w, friday, 'dinner').recipe?.id).toBe(recipes.satay);
    expect(w.estimatedCostCents).not.toBeNull();
    const ev = await events('menu_generated');
    expect(ev.at(-1)?.payload).toMatchObject({ weekStart: W(2), generatedBy: 'heuristic', mealCount: 14 });
  });

  it('régénérer propose un autre menu ; les repas verrouillés sont conservés', async () => {
    const before = allMeals(await week(W(2)));
    const locked = before[3];
    await owner.patch(`/api/meals/${locked.id}`, { locked: true });
    const first = allMeals(((await generate(W(2), {})).json() as WeekDetail));
    const second = allMeals(((await generate(W(2), {})).json() as WeekDetail));
    expect(first.find((m) => m.id === locked.id)?.recipe?.id).toBe(locked.recipe?.id);
    expect(second.find((m) => m.id === locked.id)?.recipe?.id).toBe(locked.recipe?.id);
    // Un nouveau clic change le menu (variation), sans doublon dans la semaine.
    const changed = second.filter((m, i) => m.recipe?.id !== first[i].recipe?.id).length;
    expect(changed).toBeGreaterThan(0);
    expect(new Set(second.map((m) => m.recipe?.id)).size).toBe(14);
    // mealIds : seulement ce repas (même verrouillé) ; les autres ne bougent pas.
    const only: WeekDetail = (await generate(W(2), { mealIds: [locked.id], useAi: false })).json();
    expect(allMeals(only).filter((m) => m.id !== locked.id).map((m) => m.recipe?.id)).toEqual(second.filter((m) => m.id !== locked.id).map((m) => m.recipe?.id));
  });

  it('restes prévus quand le foyer le souhaite', async () => {
    await owner.patch('/api/household', { settings: { plannedLeftovers: true } });
    const w: WeekDetail = (await generate(W(3), { useAi: false })).json();
    const leftovers = allMeals(w).filter((m) => m.kind === 'leftovers');
    expect(leftovers.length).toBeGreaterThan(0);
    expect(leftovers.length).toBeLessThanOrEqual(3);
    for (const l of leftovers) {
      expect(l.slot).toBe('lunch');
      expect(l.leftoversOf?.date).toBe(addDays(l.date, -1));
      expect(l.leftoversOf?.slot).toBe('dinner');
      const src = allMeals(w).find((m) => m.id === l.leftoversOf?.mealId);
      expect(src?.leftoverServings).toBeGreaterThan(0);
    }
    await owner.patch('/api/household', { settings: { plannedLeftovers: null } });
  });

  it('409 quand il n’y a rien à planifier', async () => {
    const w = await week(W(2));
    for (const m of allMeals(w)) await owner.patch(`/api/meals/${m.id}`, { locked: true });
    const res = await generate(W(2), {});
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toContain('Aucun repas à planifier');
  });
});

describe('génération avec Gemini (FakeGemini)', () => {
  it('réponse valide : recettes du foyer appliquées, notes de Gemini, prompt riche', async () => {
    await ctx.db.exec(
      `INSERT INTO pantry_items (household_id, label, ingredient_key, location, expiry_date, expiry_kind) VALUES ($1, 'Crème fraîche entamée', 'creme fraiche', 'frigo', $2, 'dlc')`,
      [hid, addDays(TODAY, 2)],
    );
    const fake = new FakeGemini().on('week.generate', (opts) => {
      const { codes, meals } = promptInfo(opts);
      return {
        meals: meals.map((m, i) => ({ date: m.date, slot: m.slot, kind: 'recipe', recipeId: codes.get(SUITABLE[i]) ?? null, newRecipe: null, note: i === 0 ? 'Pour bien commencer la semaine.' : null })),
        notes: 'Une semaine variée et économique.',
      };
    });
    setGemini(fake);
    const res = await generate(W(4), { instructions: 'Plus de légumes', newRecipesMax: 0 });
    expect(res.statusCode).toBe(200);
    const w: WeekDetail = res.json();
    expect(w.generatedBy).toBe('gemini');
    // Notes de Gemini, puis les consignes comprises par Kourses.
    expect(w.generationNotes).toBe('Une semaine variée et économique. Consignes comprises\u00a0: plus de légumes.');
    expect(w.understoodInstructions).toEqual(['plus de légumes']);
    const titles = allMeals(w).map((m) => m.recipe?.title);
    expect(titles).toEqual(SUITABLE);
    expect(meal(w, W(4), 'lunch').note).toBe('Pour bien commencer la semaine.');

    const call = fake.calls.find((c) => c.label === 'week.generate');
    const opts = call?.opts as GenerateJsonOptions<unknown>;
    const prompt = String(opts.parts);
    expect(prompt).toContain('Plus de légumes');
    expect(prompt).toContain('ALLERGIES : Arachides');
    expect(prompt).toContain('Budget de la semaine');
    expect(prompt).toContain('Crème fraîche entamée');
    expect(prompt).toContain('Poulet satay');
    expect(prompt).toContain('Aucune nouvelle recette cette semaine');
    expect(prompt).not.toContain('@test.local');
    expect((opts.schema as any).properties.meals.items.properties.newRecipe).toBeUndefined();
  });

  it('recette avec un allergène d’un présent : corrigée par l’heuristique', async () => {
    setGemini(
      new FakeGemini().on('week.generate', (opts) => {
        const { codes, meals } = promptInfo(opts);
        return {
          meals: meals.map((m, i) => ({ date: m.date, slot: m.slot, kind: 'recipe', recipeId: i === 0 ? codes.get('Poulet satay') : codes.get(SUITABLE[(i + 3) % SUITABLE.length]), note: null })),
          notes: 'Menu de la semaine.',
        };
      }),
    );
    const w: WeekDetail = (await generate(W(5), { newRecipesMax: 0 })).json();
    expect(w.generatedBy).toBe('gemini');
    const first = meal(w, W(5), 'lunch');
    expect(first.presentPersonIds).toContain(lea.id);
    expect(first.recipe).not.toBeNull();
    expect(first.recipe?.id).not.toBe(recipes.satay);
    expect(first.recipe?.allergens).not.toContain('arachides');
    expect(w.generationNotes).toContain('a été remplacée automatiquement (allergène ou régime d’un présent)');
    const ids = allMeals(w).map((m) => m.recipe?.id).filter(Boolean);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('nouvelle recette proposée : créée (origine gemini) et planifiée', async () => {
    setGemini(
      new FakeGemini().on('week.generate', (opts) => {
        const { codes, meals } = promptInfo(opts);
        return {
          meals: meals.map((m, i) =>
            i === 1
              ? {
                  date: m.date,
                  slot: m.slot,
                  kind: 'recipe',
                  recipeId: null,
                  newRecipe: {
                    title: 'Tajine de légumes aux pois chiches',
                    emoji: '🍲',
                    description: 'Un tajine parfumé et économique.',
                    servings: 4,
                    prepMinutes: 15,
                    cookMinutes: 30,
                    difficulty: 1,
                    course: 'main',
                    mealSlots: ['lunch', 'dinner'],
                    tags: ['végétarien', 'économique'],
                    steps: [{ text: 'Couper les légumes.', minutes: 10 }, { text: 'Mijoter avec les épices.', minutes: 30 }],
                    allergens: [],
                    dietFlags: [],
                    ingredients: [
                      { name: 'pois chiches', quantity: 400, unit: 'g', gramsPerPiece: null, optional: false, pantryStaple: false, note: null },
                      { name: 'carottes', quantity: 4, unit: null, gramsPerPiece: 100, optional: false, pantryStaple: false, note: null },
                      { name: 'cumin', quantity: 1, unit: 'cac', gramsPerPiece: null, optional: false, pantryStaple: true, note: null },
                    ],
                    assumptions: [],
                  },
                  note: 'Nouveauté végétarienne.',
                }
              : i === 2
                ? { date: m.date, slot: m.slot, kind: 'recipe', recipeId: null, newRecipe: { title: 'Seconde nouveauté', servings: 4, ingredients: [{ name: 'riz', quantity: 300, unit: 'g' }, { name: 'oignon', quantity: 1 }], steps: [{ text: 'Cuire.' }] }, note: null }
                : { date: m.date, slot: m.slot, kind: 'recipe', recipeId: codes.get(SUITABLE[(i + 6) % SUITABLE.length]), note: null },
          ),
          notes: 'Avec une nouveauté.',
        };
      }),
    );
    const w: WeekDetail = (await generate(W(6), { newRecipesMax: 1 })).json();
    expect(w.generatedBy).toBe('gemini');
    const m = meal(w, W(6), 'dinner');
    expect(m.recipe?.title).toBe('Tajine de légumes aux pois chiches');
    expect(m.recipe?.origin).toBe('gemini');
    expect(m.note).toBe('Nouveauté végétarienne.');
    expect(w.generationNotes).toContain('Nouvelle recette\u00a0: «\u00a0Tajine de légumes aux pois chiches\u00a0»');
    expect(w.generationNotes).toContain('trop de nouvelles recettes');
    const created = await ctx.db.many<{ id: string; origin: string }>("SELECT id, origin FROM recipes WHERE household_id = $1 AND title IN ('Tajine de légumes aux pois chiches', 'Seconde nouveauté')", [hid]);
    expect(created).toHaveLength(1);
    const ing = await ctx.db.many('SELECT ingredient_key FROM recipe_ingredients WHERE recipe_id = $1', [created[0].id]);
    expect(ing.length).toBe(3);
    expect((await events('recipe_created')).some((e) => e.payload.title === 'Tajine de légumes aux pois chiches')).toBe(true);
    await flushWeekBackgroundTasks();
  });

  it('Gemini en échec : repli heuristique avec explication', async () => {
    setGemini(
      new FakeGemini().on('week.generate', () => {
        throw geminiUnavailable('Quota Gemini dépassé.');
      }),
    );
    const w: WeekDetail = (await generate(W(7), {})).json();
    expect(w.generatedBy).toBe('heuristic');
    expect(w.generationNotes).toContain('L’assistant IA n’a pas pu proposer de menu (Quota Gemini dépassé)');
    expect(allMeals(w).filter((m) => m.recipe).length).toBe(14);
  });

  it('useAi: false : pas d’appel à Gemini', async () => {
    const fake = new FakeGemini();
    setGemini(fake);
    const w: WeekDetail = (await generate(W(8), { useAi: false })).json();
    expect(w.generatedBy).toBe('heuristic');
    expect(fake.calls.filter((c) => c.label === 'week.generate')).toHaveLength(0);
    setGemini(unconfigured());
  });
});

describe('placard : usesExpiringItems', () => {
  it('liste les articles à DLC proche utilisés par un repas prévu avant leur date', async () => {
    // Repas après la DLC (crème à consommer dans 2 jours) : non compté.
    const w = await week(W(1));
    const m = meal(w, addDays(W(1), 2), 'lunch');
    await owner.patch(`/api/meals/${m.id}`, { recipeId: recipes.fraiche });
    expect((await week(W(1))).usesExpiringItems.map((i) => i.label)).not.toContain('Crème fraîche entamée');
    // Repas de ce soir : compté.
    const current = await week(TODAY);
    const tonight = meal(current, TODAY, 'dinner');
    await owner.patch(`/api/meals/${tonight.id}`, { recipeId: recipes.fraiche });
    const after = await week(TODAY);
    expect(after.usesExpiringItems).toEqual([expect.objectContaining({ label: 'Crème fraîche entamée', expiryDate: addDays(TODAY, 2) })]);
    await owner.patch(`/api/meals/${tonight.id}`, { recipeId: null });
    expect((await week(TODAY)).usesExpiringItems).toEqual([]);
  });
});

describe('changer un plat (swap)', () => {
  it('plus rapide : 2 à 3 recettes compatibles plus rapides', async () => {
    setGemini(unconfigured());
    const w = await week(W(2));
    // Le plat le plus long où Léa mange : plusieurs recettes compatibles sont plus rapides.
    const target = allMeals(w)
      .filter((m) => (m.recipe?.totalMinutes ?? 0) >= 50 && m.presentPersonIds.includes(lea.id))
      .sort((a, b) => (b.recipe?.totalMinutes ?? 0) - (a.recipe?.totalMinutes ?? 0))[0] as MealDto;
    expect(target).toBeTruthy();
    await owner.patch(`/api/meals/${target.id}`, { locked: false });
    const res = await owner.post(`/api/meals/${target.id}/swap`, { mode: 'faster' });
    expect(res.statusCode).toBe(200);
    const props: SwapProposal[] = res.json();
    expect(props.length).toBeGreaterThanOrEqual(2);
    expect(props.length).toBeLessThanOrEqual(3);
    for (const p of props) {
      expect(p.recipe).not.toBeNull();
      expect(p.recipe?.id).not.toBe(recipes.satay);
      expect(p.recipe?.totalMinutes ?? 999).toBeLessThan(target.recipe?.totalMinutes ?? 0);
      expect(p.reason).toMatch(/^Prête en /);
    }
  });

  it('moins cher, plus sain, autre : raisons en français ; + 1 idée Gemini si configuré', async () => {
    const w = await week(W(2));
    const target = allMeals(w).find((m) => m.recipe && m.presentPersonIds.includes(lea.id)) as MealDto;
    const fake = new FakeGemini().on('week.swap', () => ({
      recipe: {
        title: 'Galettes de sarrasin complètes',
        emoji: '🥞',
        servings: 4,
        prepMinutes: 10,
        cookMinutes: 15,
        course: 'main',
        mealSlots: ['lunch', 'dinner'],
        tags: ['rapide'],
        steps: [{ text: 'Garnir les galettes.' }],
        allergens: ['oeufs'],
        dietFlags: ['oeuf'],
        ingredients: [
          { name: 'galettes de sarrasin', quantity: 8 },
          { name: 'œufs', quantity: 4 },
        ],
        assumptions: [],
      },
      reason: 'Prête en 25 minutes, sans gluten de blé.',
    }));
    setGemini(fake);
    const props: SwapProposal[] = (await owner.post(`/api/meals/${target.id}/swap`, { mode: 'other' })).json();
    expect(props).toHaveLength(3);
    expect(props.filter((p) => p.recipe)).toHaveLength(2);
    const idea = props.find((p) => p.draft);
    expect(idea?.draft?.title).toBe('Galettes de sarrasin complètes');
    expect(idea?.reason).toBe('Prête en 25 minutes, sans gluten de blé.');
    setGemini(unconfigured());
    const cheaper: SwapProposal[] = (await owner.post(`/api/meals/${target.id}/swap`, { mode: 'cheaper' })).json();
    expect(cheaper.length).toBeGreaterThanOrEqual(2);
    expect(cheaper.every((p) => p.recipe && p.reason.length > 0)).toBe(true);
    const healthier: SwapProposal[] = (await owner.post(`/api/meals/${target.id}/swap`, { mode: 'healthier' })).json();
    expect(healthier.length).toBeGreaterThanOrEqual(2);
    expect((await owner.post(`/api/meals/${target.id}/swap`, { mode: 'magique' })).statusCode).toBe(400);
  });

  it('échange en un clic : sans IA au préchargement, autres idées, kcal fournis', async () => {
    const w = await week(W(2));
    const target = allMeals(w).find((m) => m.recipe && m.presentPersonIds.includes(lea.id)) as MealDto;
    const fake = new FakeGemini().on('week.swap', () => {
      throw new Error('ne doit pas être appelé');
    });
    setGemini(fake);
    const first: SwapProposal[] = (await owner.post(`/api/meals/${target.id}/swap`, { mode: 'other', useAi: false })).json();
    expect(fake.calls.filter((c) => c.label === 'week.swap')).toHaveLength(0);
    expect(first.length).toBeGreaterThanOrEqual(2);
    expect(first.every((p) => p.recipe && !p.draft)).toBe(true);
    expect(first.some((p) => p.nutrition?.perPortion.kcal)).toBe(true);
    const shown = first.map((p) => p.recipe?.id as string);
    const res = await owner.post(`/api/meals/${target.id}/swap`, { mode: 'other', useAi: false, excludeRecipeIds: shown });
    expect(res.statusCode).toBe(200);
    const next: SwapProposal[] = res.json();
    expect(next.every((p) => !shown.includes(p.recipe?.id as string))).toBe(true);
    expect((await owner.post(`/api/meals/${target.id}/swap`, { mode: 'other', excludeRecipeIds: ['pas-un-uuid'] })).statusCode).toBe(400);
    setGemini(unconfigured());
  });
});

describe('cuisiné / non cuisiné', () => {
  it('cooked : statut, horodatage, événement ; annulation', async () => {
    const w = await week(W(1));
    const m = meal(w, W(1), 'dinner');
    let dto: MealDto = (await owner.post(`/api/meals/${m.id}/cooked`, { cooked: true })).json();
    expect(dto.status).toBe('cooked');
    expect(dto.cookedAt).toBeTruthy();
    const ev = await events('meal_cooked');
    expect(ev.at(-1)?.payload).toMatchObject({ mealId: m.id, title: 'Pâtes au pesto', date: W(1), slot: 'dinner' });
    dto = (await owner.post(`/api/meals/${m.id}/cooked`, { cooked: false })).json();
    expect(dto).toMatchObject({ status: 'planned', cookedAt: null });
    const empty = meal(w, addDays(W(1), 4), 'lunch');
    expect((await owner.post(`/api/meals/${empty.id}/cooked`, { cooked: true })).statusCode).toBe(400);
    expect((await owner.post(`/api/meals/${m.id}/cooked`, {})).statusCode).toBe(400);
  });

  it('reporter vers un créneau occupé : échange (la recette déplacée va au premier créneau libre)', async () => {
    const w = await week(W(4));
    const mon = meal(w, W(4), 'dinner');
    const tue = meal(w, addDays(W(4), 1), 'dinner');
    const thu = meal(w, addDays(W(4), 3), 'lunch');
    await owner.patch(`/api/meals/${thu.id}`, { recipeId: null });
    const res = await owner.post(`/api/meals/${mon.id}/skip`, { action: 'postpone', reason: 'Rentrés trop tard', targetDate: addDays(W(4), 1), targetSlot: 'dinner' });
    expect(res.statusCode).toBe(200);
    const body: SkipMealResponse = res.json();
    expect(body.meal).toMatchObject({ id: mon.id, status: 'skipped', skippedAction: 'postponed', skippedReason: 'Rentrés trop tard', estimatedCostCents: null });
    expect(body.meal.recipe?.id).toBe(mon.recipe?.id);
    expect(body.movedTo?.id).toBe(tue.id);
    expect(body.movedTo?.recipe?.id).toBe(mon.recipe?.id);
    expect(body.movedTo?.note).toContain('Reporté du lundi soir');
    expect(body.displaced?.id).toBe(thu.id);
    expect(body.displaced?.recipe?.id).toBe(tue.recipe?.id);
    expect(body.pantryItemsCreated).toEqual([]);
    const ev = await events('meal_skipped');
    expect(ev.at(-1)?.payload).toMatchObject({ mealId: mon.id, action: 'postponed', reason: 'Rentrés trop tard', targetMealId: tue.id });
    // Déjà non cuisiné : 409
    expect((await owner.post(`/api/meals/${mon.id}/skip`, { action: 'cancel' })).statusCode).toBe(409);
    // Le repas reporté ne compte plus dans le coût de la semaine.
    const after = await week(W(4));
    expect(after.skippedCount).toBe(1);
  });

  it('reporter vers un créneau libre, par défaut le lendemain', async () => {
    const w = await week(W(4));
    const wed = meal(w, addDays(W(4), 2), 'dinner');
    const thuDinner = meal(w, addDays(W(4), 3), 'dinner');
    await owner.patch(`/api/meals/${thuDinner.id}`, { recipeId: null });
    const body: SkipMealResponse = (await owner.post(`/api/meals/${wed.id}/skip`, { action: 'postpone' })).json();
    expect(body.movedTo?.id).toBe(thuDinner.id);
    expect(body.movedTo?.recipe?.id).toBe(wed.recipe?.id);
    expect(body.displaced).toBeNull();
    // Cible avant l'origine : 400
    const fri = meal(w, addDays(W(4), 4), 'dinner');
    expect((await owner.post(`/api/meals/${fri.id}/skip`, { action: 'postpone', targetDate: W(4), targetSlot: 'lunch' })).statusCode).toBe(400);
  });

  it('annuler : les ingrédients frais vont au placard (DLC estimée), pas les produits de base', async () => {
    const w = await week(W(1));
    const m = meal(w, addDays(W(1), 2), 'lunch'); // pâtes crème lardons
    const res = await owner.post(`/api/meals/${m.id}/skip`, { action: 'cancel', reason: 'Invités chez des amis' });
    expect(res.statusCode).toBe(200);
    const body: SkipMealResponse = res.json();
    expect(body.meal).toMatchObject({ status: 'skipped', skippedAction: 'cancelled', skippedReason: 'Invités chez des amis' });
    expect(body.movedTo).toBeNull();
    const items = body.pantryItemsCreated;
    expect(items.map((i) => i.label).sort()).toEqual(['Crème fraîche', 'Lardons', 'Spaghetti']);
    const creme = items.find((i) => i.label === 'Crème fraîche');
    expect(creme).toMatchObject({ location: 'frigo', expiryDate: addDays(TODAY, 3), expiryKind: 'dlc', daysLeft: 3, addedVia: 'skipped_meal', status: 'available' });
    expect(creme?.product?.label).toBe('CREME FRAICHE EPAISSE 20CL');
    expect(items.find((i) => i.label === 'Lardons')).toMatchObject({ location: 'frigo', expiryDate: addDays(TODAY, 3) });
    expect(items.find((i) => i.label === 'Spaghetti')).toMatchObject({ location: 'placard', expiryDate: null });
    const spag = items.find((i) => i.label === 'Spaghetti');
    expect(spag?.quantity).toBe(Math.round((400 * m.servings) / 4));
    expect(spag?.unit).toBe('g');
    const rows = await ctx.db.many("SELECT id FROM pantry_items WHERE household_id = $1 AND added_via = 'skipped_meal'", [hid]);
    expect(rows).toHaveLength(3);
  });

  it('annuler sans mettre au placard', async () => {
    const w = await week(W(4));
    const m = allMeals(w).find((x) => x.status === 'planned' && x.recipe) as MealDto;
    const body: SkipMealResponse = (await owner.post(`/api/meals/${m.id}/skip`, { action: 'cancel', addToPantry: false })).json();
    expect(body.pantryItemsCreated).toEqual([]);
    expect(body.meal.status).toBe('skipped');
    // Replanifier un repas non cuisiné le remet à venir.
    const re: MealDto = (await owner.patch(`/api/meals/${m.id}`, { recipeId: recipes.pesto })).json();
    expect(re).toMatchObject({ status: 'planned', skippedAction: null, skippedReason: null });
  });

  it('reporter vers un plat saisi sans recette ou un repas libre : il est décalé, pas écrasé', async () => {
    const w = await week(W(8));
    const mon = meal(w, W(8), 'dinner');
    const tue = meal(w, addDays(W(8), 1), 'dinner');
    const wed = meal(w, addDays(W(8), 2), 'dinner');
    const thu = meal(w, addDays(W(8), 3), 'dinner');
    const fri = meal(w, addDays(W(8), 4), 'dinner');
    expect((await owner.patch(`/api/meals/${mon.id}`, { recipeId: recipes.pesto })).statusCode).toBe(200);
    expect((await owner.patch(`/api/meals/${tue.id}`, { recipeId: null, titleOverride: 'Raclette chez Mamie' })).statusCode).toBe(200);
    expect((await owner.patch(`/api/meals/${wed.id}`, { kind: 'free', titleOverride: 'Pizza maison' })).statusCode).toBe(200);
    for (const m of [thu, fri]) expect((await owner.patch(`/api/meals/${m.id}`, { recipeId: null, titleOverride: null })).statusCode).toBe(200);

    const res = await owner.post(`/api/meals/${mon.id}/skip`, { action: 'postpone', targetDate: addDays(W(8), 1), targetSlot: 'dinner' });
    expect(res.statusCode, res.body).toBe(200);
    const body: SkipMealResponse = res.json();
    expect(body.movedTo).toMatchObject({ id: tue.id, titleOverride: null });
    expect(body.movedTo?.recipe?.id).toBe(recipes.pesto);
    expect(body.displaced).toMatchObject({ id: thu.id, kind: 'recipe', titleOverride: 'Raclette chez Mamie', recipe: null });

    // Repas libre : même chose (décalé au prochain dîner « à planifier »).
    const again: SkipMealResponse = (await owner.post(`/api/meals/${tue.id}/skip`, { action: 'postpone', targetDate: addDays(W(8), 2), targetSlot: 'dinner' })).json();
    expect(again.movedTo).toMatchObject({ id: wed.id, kind: 'recipe', titleOverride: null });
    expect(again.displaced).toMatchObject({ id: fri.id, kind: 'free', titleOverride: 'Pizza maison' });
    const titles = allMeals(await week(W(8))).map((m) => m.titleOverride);
    expect(titles).toEqual(expect.arrayContaining(['Raclette chez Mamie', 'Pizza maison']));
  });

  it('deux demandes simultanées : une seule annulation, ingrédients mis au placard une fois', async () => {
    const w = await week(W(8));
    const sat = meal(w, addDays(W(8), 5), 'dinner');
    expect((await owner.patch(`/api/meals/${sat.id}`, { recipeId: recipes.fraiche })).statusCode).toBe(200);
    const countPantry = async () => (await ctx.db.one<{ n: number }>("SELECT count(*)::int AS n FROM pantry_items WHERE household_id = $1 AND added_via = 'skipped_meal'", [hid])).n;
    const countEvents = async () => (await events('meal_skipped')).filter((e) => e.payload.mealId === sat.id).length;
    const pantryBefore = await countPantry();
    const results = await Promise.all([
      owner.post(`/api/meals/${sat.id}/skip`, { action: 'cancel' }),
      owner.post(`/api/meals/${sat.id}/skip`, { action: 'cancel' }),
    ]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect((await countPantry()) - pantryBefore).toBe(3); // spaghetti, crème fraîche, lardons : une seule fois
    expect(await countEvents()).toBe(1);

    // Cuisiné deux fois en même temps : un seul événement.
    const sun = meal(w, addDays(W(8), 6), 'dinner');
    expect((await owner.patch(`/api/meals/${sun.id}`, { recipeId: recipes.pesto })).statusCode).toBe(200);
    const cooked = await Promise.all([owner.post(`/api/meals/${sun.id}/cooked`, { cooked: true }), owner.post(`/api/meals/${sun.id}/cooked`, { cooked: true })]);
    expect(cooked.map((r) => r.statusCode)).toEqual([200, 200]);
    expect((await events('meal_cooked')).filter((e) => e.payload.mealId === sun.id)).toHaveLength(1);
  });
});

describe('avis', () => {
  it('note 4 : la recette passe en « souvent » ; note 1 avec personne : fait de mémoire', async () => {
    const w = await week(W(1));
    const m = meal(w, addDays(W(1), 1), 'dinner'); // risotto
    await ctx.db.exec('UPDATE recipes SET frequency = NULL WHERE id = $1', [recipes['Risotto aux champignons']]);
    let dto: MealDto = (await owner.post(`/api/meals/${m.id}/feedback`, { rating: 4, comment: 'Les enfants ont adoré', personId: paul.id })).json();
    expect(dto.feedback).toHaveLength(1);
    expect(dto.feedback[0]).toMatchObject({ rating: 4, comment: 'Les enfants ont adoré', personId: paul.id });
    const r = await ctx.db.one<{ frequency: string }>('SELECT frequency FROM recipes WHERE id = $1', [recipes['Risotto aux champignons']]);
    expect(r.frequency).toBe('often');

    dto = (await owner.post(`/api/meals/${m.id}/feedback`, { rating: 1, comment: 'trop de champignons', personId: zoe.id })).json();
    expect(dto.feedback).toHaveLength(2);
    const facts = await ctx.db.many<{ text: string; person_id: string; source: string; category: string }>(
      "SELECT text, person_id, source, category FROM memory_facts WHERE household_id = $1 AND source = 'feedback'",
      [hid],
    );
    expect(facts).toEqual([{ text: 'Zoé n’a pas aimé «\u00a0Risotto aux champignons\u00a0» (trop de champignons).', person_id: zoe.id, source: 'feedback', category: 'preference' }]);

    // Un nouvel avis de la même personne remplace le précédent.
    dto = (await owner.post(`/api/meals/${m.id}/feedback`, { rating: 2, personId: zoe.id })).json();
    expect(dto.feedback).toHaveLength(2);
    expect(dto.feedback.find((f) => f.personId === zoe.id)?.rating).toBe(2);

    const ev = await events('meal_feedback');
    expect(ev.at(-1)?.payload).toMatchObject({ mealId: m.id, rating: 2, personName: 'Zoé', title: 'Risotto aux champignons' });
    expect((await owner.post(`/api/meals/${m.id}/feedback`, { rating: 5 })).statusCode).toBe(400);
    expect((await owner.post(`/api/meals/${m.id}/feedback`, { rating: 3, personId: '00000000-0000-4000-8000-000000000000' })).statusCode).toBe(404);
  });
});

describe('déplacer un repas', () => {
  it('vers un créneau occupé : échange ; vers un créneau libre : déplacement', async () => {
    const w = await week(W(3));
    const a = allMeals(w).find((m) => m.kind === 'recipe' && m.recipe && m.status === 'planned') as MealDto;
    const b = allMeals(w).find((m) => m.id !== a.id && m.kind === 'recipe' && m.recipe && m.status === 'planned' && m.date !== a.date) as MealDto;
    const res = await owner.post('/api/meals/move', { fromMealId: a.id, toDate: b.date, toSlot: b.slot });
    expect(res.statusCode).toBe(200);
    const after: WeekDetail = res.json();
    expect(meal(after, b.date, b.slot).recipe?.id).toBe(a.recipe?.id);
    expect(meal(after, a.date, a.slot).recipe?.id).toBe(b.recipe?.id);
    const ev = await events('meal_moved');
    expect(ev.at(-1)?.payload).toMatchObject({ fromMealId: a.id, toMealId: b.id, swappedWith: b.recipe?.title });

    // Vers un créneau libre (petit-déjeuner, créneau non planifié par le foyer) : créé à la demande.
    const res2 = await owner.post('/api/meals/move', { fromMealId: b.id, toDate: b.date, toSlot: 'breakfast' });
    expect(res2.statusCode).toBe(200);
    const moved = await ctx.db.one<{ recipe_id: string }>("SELECT recipe_id FROM meals WHERE household_id = $1 AND date = $2 AND slot = 'breakfast'", [hid, b.date]);
    expect(moved.recipe_id).toBe(a.recipe?.id);
    const after2: WeekDetail = res2.json();
    expect(meal(after2, b.date, b.slot)).toMatchObject({ recipe: null, title: 'À planifier' });
    expect(meal(after2, b.date, 'breakfast').recipe?.id).toBe(a.recipe?.id);
  });

  it('un repas cuisiné ne se déplace pas', async () => {
    const w = await week(W(3));
    const m = allMeals(w).find((x) => x.recipe && x.status === 'planned') as MealDto;
    await owner.post(`/api/meals/${m.id}/cooked`, { cooked: true });
    expect((await owner.post('/api/meals/move', { fromMealId: m.id, toDate: addDays(W(3), 6), toSlot: 'dinner' })).statusCode).toBe(409);
  });
});

describe('absences', () => {
  it('liste, validation, suppression', async () => {
    const start = addDays(W(9), 1);
    const res = await owner.post('/api/absences', { personIds: [lea.id, zoe.id], startDate: start, endDate: addDays(start, 3), slots: ['dinner', 'lunch', 'lunch'] });
    expect(res.statusCode).toBe(200);
    const created: AbsenceDto[] = res.json();
    expect(created.map((a) => a.personName)).toEqual(['Léa', 'Zoé']);
    expect(created[0].slots).toEqual(['lunch', 'dinner']);
    const list: AbsenceDto[] = (await owner.get(`/api/absences?from=${start}&to=${addDays(start, 1)}`)).json();
    expect(list.filter((a) => created.some((c) => c.id === a.id))).toHaveLength(2);
    const none: AbsenceDto[] = (await owner.get(`/api/absences?from=${addDays(start, 10)}&to=${addDays(start, 12)}`)).json();
    expect(none.filter((a) => created.some((c) => c.id === a.id))).toHaveLength(0);
    expect((await owner.post('/api/absences', { personIds: [lea.id], startDate: start, endDate: addDays(start, -1) })).statusCode).toBe(400);
    expect((await owner.post('/api/absences', { personIds: [], startDate: start, endDate: start })).statusCode).toBe(400);
    expect((await owner.post('/api/absences', { personIds: [lea.id], startDate: '2027-02-30', endDate: start })).statusCode).toBe(400);
    for (const a of created) expect((await owner.del(`/api/absences/${a.id}`)).statusCode).toBe(204);
    expect((await owner.del(`/api/absences/${created[0].id}`)).statusCode).toBe(404);
  });
});

describe('liste des semaines', () => {
  it('résumés des semaines existantes, plus récentes d’abord', async () => {
    const res = await owner.get(`/api/weeks?from=${W(1)}&to=${W(8)}`);
    expect(res.statusCode).toBe(200);
    const list: WeekSummary[] = res.json();
    expect(list.map((w) => w.startDate)).toEqual([W(8), W(7), W(6), W(5), W(4), W(3), W(2), W(1)]);
    const w4 = list.find((w) => w.startDate === W(4)) as WeekSummary;
    expect(w4.skippedCount).toBe(2); // deux reports ; le repas annulé a été replanifié
    expect(w4.mealCount).toBeGreaterThan(10);
    const detail = await week(W(4));
    expect(w4.estimatedCostCents).toBe(detail.estimatedCostCents);
    expect((await owner.get(`/api/weeks?from=${W(3)}&to=${W(1)}`)).statusCode).toBe(400);
  });

  it('coût réel : dépenses de la semaine', async () => {
    const w = await week(W(1));
    await ctx.db.exec('INSERT INTO expenses (household_id, week_id, date, amount_cents) VALUES ($1, $2, $3, 8450)', [hid, w.id, addDays(W(1), -2)]);
    await ctx.db.exec('INSERT INTO expenses (household_id, date, amount_cents) VALUES ($1, $2, 1200)', [hid, addDays(W(1), 3)]);
    expect((await week(W(1))).actualCostCents).toBe(9650);
  });
});

describe('isolation entre foyers', () => {
  it('un autre foyer ne voit ni ne modifie les repas, semaines ou absences', async () => {
    const w = await week(W(1));
    const m = meal(w, W(1), 'dinner');
    expect((await other.get(`/api/meals/${m.id}`)).statusCode).toBe(404);
    expect((await other.patch(`/api/meals/${m.id}`, { note: 'pirate' })).statusCode).toBe(404);
    expect((await other.post(`/api/meals/${m.id}/cooked`, { cooked: true })).statusCode).toBe(404);
    expect((await other.post(`/api/meals/${m.id}/skip`, { action: 'cancel' })).statusCode).toBe(404);
    expect((await other.post(`/api/meals/${m.id}/feedback`, { rating: 1 })).statusCode).toBe(404);
    expect((await other.post(`/api/meals/${m.id}/swap`, { mode: 'other' })).statusCode).toBe(404);
    expect((await other.post('/api/meals/move', { fromMealId: m.id, toDate: W(1), toSlot: 'lunch' })).statusCode).toBe(404);
    const theirs: WeekDetail = (await other.get(`/api/weeks/${W(1)}`)).json();
    expect(theirs.id).not.toBe(w.id);
    expect(allMeals(theirs).every((x) => x.recipe === null)).toBe(true);
    const theirMeal = allMeals(theirs)[0];
    expect((await other.patch(`/api/meals/${theirMeal.id}`, { recipeId: recipes.pesto })).statusCode).toBe(404);
    expect((await other.post('/api/absences', { personIds: [lea.id], startDate: W(1), endDate: W(1) })).statusCode).toBe(404);
    const abs: AbsenceDto[] = (await owner.post('/api/absences', { personIds: [lea.id], startDate: W(10), endDate: W(10) })).json();
    expect((await other.del(`/api/absences/${abs[0].id}`)).statusCode).toBe(404);
    expect(((await other.get('/api/absences')).json() as AbsenceDto[]).length).toBe(0);
    expect(((await other.get('/api/weeks')).json() as WeekSummary[]).map((x) => x.id)).not.toContain(w.id);
  });

  it('401 sans session', async () => {
    expect((await ctx.anon.get(`/api/weeks/${W(1)}`)).statusCode).toBe(401);
  });
});
