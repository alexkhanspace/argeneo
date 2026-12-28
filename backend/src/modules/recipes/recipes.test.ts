import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  IngredientMatchResponse,
  PersonDto,
  RecipeDetail,
  RecipeDraft,
  RecipeInput,
  RecipeSummary,
  StarterPackResponse,
} from '@shared/api-types';
import { createTestContext, seedProducts, type TestClient, type TestContext } from '../../test/helpers';
import { newInviteCode } from '../household/service';
import { computeRecipeCost, getScaledIngredients, getScaledIngredientsBatch } from './cost';
import { getRecipeSummaries } from './service';

let ctx: TestContext;
let owner: TestClient;
let member: TestClient;
let other: Awaited<ReturnType<typeof createOtherHousehold>>;
let hid: string;
const P: Record<string, number> = {};

/** Second foyer indépendant (l'inscription publique exige une invitation : création directe en base). */
async function createOtherHousehold(c: TestContext) {
  const h = await c.db.one<{ id: string }>('INSERT INTO households (name, invite_code) VALUES ($1, $2) RETURNING id', ['Les Voisins', newInviteCode()]);
  const u = await c.db.one<{ id: string }>(
    `INSERT INTO users (household_id, email, display_name, password_hash, role) VALUES ($1, 'voisin@test.local', 'Zoé', 'x', 'owner') RETURNING id`,
    [h.id],
  );
  const cookie = `kourses_session=${c.app.jwt.sign({ sub: u.id, hid: h.id, role: 'owner', tv: 0 })}`;
  const inject = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
    c.app.inject({ method, url, payload: payload as any, headers: { cookie } });
  return {
    householdId: h.id,
    cookie,
    get: (url: string) => inject('GET', url),
    post: (url: string, body: unknown) => inject('POST', url, body),
    put: (url: string, body: unknown) => inject('PUT', url, body),
    patch: (url: string, body: unknown) => inject('PATCH', url, body),
    del: (url: string) => inject('DELETE', url),
  };
}

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);

const pasta: RecipeInput = {
  title: 'Pâtes à la crème et aux lardons',
  emoji: '🍝',
  servings: 4,
  prepMinutes: 10,
  cookMinutes: 15,
  difficulty: 1,
  course: 'main',
  tags: ['Rapide', 'enfants', 'rapide'],
  steps: [{ text: 'Cuire les pâtes.', minutes: 10 }, { text: 'Ajouter la crème et les lardons.' }],
  ingredients: [
    { name: 'penne', quantity: 400, unit: 'g' },
    { name: 'lardons fumés', quantity: 150, unit: 'g' },
    { name: 'Œufs', quantity: 3 },
    { name: 'crème fraîche', quantity: 20, unit: 'cl' },
    { name: 'oignon', quantity: 1, unit: 'piece' },
    { name: 'sel', quantity: 1, unit: 'pincée' as never },
    { name: 'poivre' },
    { name: 'eau', quantity: 50, unit: 'cl' },
  ],
};

async function create(client: { post: (u: string, b: unknown) => Promise<any> }, body: RecipeInput): Promise<RecipeDetail> {
  const res = await client.post('/api/recipes', body);
  expect(res.statusCode, res.body).toBe(201);
  return res.json() as RecipeDetail;
}

async function list(qs = ''): Promise<RecipeSummary[]> {
  const res = await owner.get(`/api/recipes${qs ? `?${qs}` : ''}`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json() as RecipeSummary[];
}

beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ctx.signupOwner();
  member = await ctx.signupMember(owner);
  other = await createOtherHousehold(ctx);
  hid = owner.me.household.id;
  const ids = await seedProducts(ctx.db, [
    { label: 'PENNE RIGATE 500G', rayon: 'epicerie_salee', priceCents: 90, packQty: 500, packUnit: 'g' },
    { label: 'LARDONS FUMES 200G', rayon: 'charcuterie_traiteur', priceCents: 200, packQty: 200, packUnit: 'g' },
    { label: 'OEUFS FRAIS X12', rayon: 'cremerie', priceCents: 360, packQty: 12, packUnit: 'piece', packCount: 12 },
    { label: 'CREME FRAICHE EPAISSE 50CL', rayon: 'cremerie', priceCents: 200, packQty: 500, packUnit: 'ml' },
    { label: 'OIGNON JAUNE 1KG', rayon: 'fruits_legumes', priceCents: 200, packQty: 1000, packUnit: 'g' },
    { label: 'SEL FIN 1KG', rayon: 'condiments_sauces', priceCents: 100, packQty: 1000, packUnit: 'g' },
    { label: 'THON NATUREL 140G', rayon: 'conserves', priceCents: 280, packQty: 140, packUnit: 'g' },
    { label: 'EAU MINERALE 6X1.5L', rayon: 'boissons', priceCents: 300, packQty: 9000, packUnit: 'ml', packCount: 6 },
    { label: 'LENTILLES VERTES 500G', rayon: 'epicerie_salee', priceCents: 150, packQty: 500, packUnit: 'g' },
    { label: 'CABILLAUD DOS 400G', rayon: 'poissonnerie', priceCents: 1200, packQty: 400, packUnit: 'g' },
  ]);
  ['penne', 'lardons', 'oeufs', 'creme', 'oignon', 'sel', 'thon', 'eau', 'lentilles', 'cabillaud'].forEach((k, i) => (P[k] = ids[i]));
});

afterAll(async () => {
  await ctx?.close();
});

describe('création et lecture', () => {
  let recipe: RecipeDetail;

  it('crée une recette normalisée et chiffrée (201)', async () => {
    recipe = await create(owner, pasta);
    expect(recipe.title).toBe('Pâtes à la crème et aux lardons');
    expect(recipe.tags).toEqual(['rapide', 'enfants']);
    expect(recipe.origin).toBe('family');
    expect(recipe.mealSlots).toEqual(['lunch', 'dinner']);
    expect(recipe.totalMinutes).toBe(25);
    expect(recipe.ingredientCount).toBe(8);
    // Allergènes et marqueurs déduits des ingrédients (déclarés vides)
    expect(recipe.allergens).toEqual(['gluten', 'oeufs', 'lait']);
    expect(recipe.dietFlags).toEqual(['porc', 'viande', 'oeuf', 'laitier', 'gluten']);

    const byName = new Map(recipe.ingredients.map((i) => [i.ingredientKey, i]));
    expect(byName.get('penne')).toMatchObject({ display: '400 g de penne', quantityBase: 400, baseUnit: 'g', costCents: 72, productLinkConfirmed: false });
    expect(byName.get('penne')?.product?.id).toBe(P.penne);
    expect(byName.get('oeuf')).toMatchObject({ name: 'œufs', display: '3 œufs', quantityBase: 3, baseUnit: 'piece', gramsPerPiece: 60, costCents: 90 });
    expect(byName.get('creme fraiche')).toMatchObject({ unit: 'cl', quantityBase: 200, baseUnit: 'ml', costCents: 80 });
    expect(byName.get('oignon')).toMatchObject({ gramsPerPiece: 100, costCents: 20 });
    expect(byName.get('sel')).toMatchObject({ unit: 'pincee', pantryStaple: true, costCents: 0 });
    expect(byName.get('poivre')).toMatchObject({ pantryStaple: true, quantity: null, costCents: null, display: 'poivre' });
    expect(byName.get('eau')).toMatchObject({ notPurchased: true, product: null, costCents: 0 });
    // 72 + 150 + 90 + 80 + 20 + 0 + 0 ; poivre (produit de base sans quantité) hors couverture
    expect(recipe.costCents).toBe(412);
    expect(recipe.costPerServingCents).toBe(103);
    expect(recipe.scaledCostCents).toBe(412);
    expect(recipe.costCoverage).toBe(1);
    expect(recipe.scaledServings).toBe(4);
    const cache = await ctx.db.one<{ cost_cents: number; cost_computed_at: string | null }>('SELECT cost_cents, cost_computed_at FROM recipes WHERE id = $1', [recipe.id]);
    expect(cache.cost_cents).toBe(412);
    expect(cache.cost_computed_at).not.toBeNull();
  });

  it('met les quantités et le coût à l’échelle (?servings=)', async () => {
    const res = await owner.get(`/api/recipes/${recipe.id}?servings=8`);
    expect(res.statusCode).toBe(200);
    const d = res.json() as RecipeDetail;
    expect(d.scaledServings).toBe(8);
    expect(d.servings).toBe(4);
    const penne = d.ingredients.find((i) => i.ingredientKey === 'penne')!;
    expect(penne).toMatchObject({ quantity: 800, quantityBase: 800, display: '800 g de penne', costCents: 144 });
    expect(d.ingredients.find((i) => i.ingredientKey === 'oeuf')?.display).toBe('6 œufs');
    expect(d.scaledCostCents).toBe(824);
    expect(d.costCents).toBe(412);
    expect((await owner.get(`/api/recipes/${recipe.id}?servings=0`)).statusCode).toBe(400);
  });

  it('est visible des membres du foyer, invisible des autres foyers (404)', async () => {
    expect((await member.get(`/api/recipes/${recipe.id}`)).statusCode).toBe(200);
    expect((await other.get(`/api/recipes/${recipe.id}`)).statusCode).toBe(404);
    expect((await other.put(`/api/recipes/${recipe.id}`, pasta)).statusCode).toBe(404);
    expect((await other.patch(`/api/recipes/${recipe.id}`, { isFavorite: true })).statusCode).toBe(404);
    expect((await other.del(`/api/recipes/${recipe.id}`)).statusCode).toBe(404);
    const otherList = (await other.get('/api/recipes')).json() as RecipeSummary[];
    expect(otherList.find((r) => r.id === recipe.id)).toBeUndefined();
    expect((await ctx.anon.get('/api/recipes')).statusCode).toBe(401);
    expect((await owner.get('/api/recipes/pas-un-uuid')).statusCode).toBe(400);
  });

  it('journalise la création', async () => {
    const ev = await ctx.db.many<{ payload: { recipeId: string; title: string } }>("SELECT payload FROM events WHERE household_id = $1 AND type = 'recipe_created'", [hid]);
    expect(ev.some((e) => e.payload.recipeId === recipe.id && e.payload.title === pasta.title)).toBe(true);
  });

  it('lit « 200 g de penne » saisi dans le nom et normalise les unités libres', async () => {
    const d = await create(owner, {
      title: 'Test saisie libre',
      servings: 2,
      ingredients: [
        { name: '200 g de penne' },
        { name: 'huile', quantity: 1, unit: 'c. à soupe' as never },
        { name: 'thon', quantity: 1, unit: 'boîte' as never },
      ],
    });
    expect(d.ingredients[0]).toMatchObject({ name: 'penne', quantity: 200, unit: 'g', display: '200 g de penne' });
    expect(d.ingredients[1]).toMatchObject({ unit: 'cas', quantityBase: 15, baseUnit: 'ml', pantryStaple: true });
    // 1 boîte = 1 conditionnement du produit (140 g) -> prix entier
    expect(d.ingredients[2]).toMatchObject({ unit: 'boite', baseUnit: 'piece', gramsPerPiece: 140, costCents: 280 });
    expect(d.allergens).toEqual(['gluten', 'poissons']);
    await owner.del(`/api/recipes/${d.id}`);
  });
});

describe('validation', () => {
  const base: RecipeInput = { title: 'Valide', servings: 4, ingredients: [{ name: 'riz', quantity: 100, unit: 'g' }] };
  const bad: [string, unknown, RegExp?][] = [
    ['titre vide', { ...base, title: '  ' }, /titre/],
    ['titre trop long', { ...base, title: 'x'.repeat(121) }],
    ['0 portion', { ...base, servings: 0 }],
    ['51 portions', { ...base, servings: 51 }],
    ['portions décimales', { ...base, servings: 2.5 }],
    ['61 ingrédients', { ...base, ingredients: Array.from({ length: 61 }, (_, i) => ({ name: `ingrédient ${i}` })) }],
    ['41 étapes', { ...base, steps: Array.from({ length: 41 }, (_, i) => ({ text: `étape ${i}` })) }],
    ['allergène inconnu', { ...base, allergens: ['plomb'] }, /allergène inconnu/],
    ['marqueur inconnu', { ...base, dietFlags: ['licorne'] }],
    ['unité inconnue', { ...base, ingredients: [{ name: 'riz', quantity: 1, unit: 'brouette' }] }, /unité inconnue/],
    ['quantité négative', { ...base, ingredients: [{ name: 'riz', quantity: -1, unit: 'g' }] }],
    ['clé inconnue', { ...base, couleur: 'bleu' }],
    ['clé inconnue dans un ingrédient', { ...base, ingredients: [{ name: 'riz', prix: 3 }] }],
    ['difficulté 4', { ...base, difficulty: 4 }],
    ['créneau inconnu', { ...base, mealSlots: ['goûter'] }],
    ['sans ingrédients', { title: 'x', servings: 2 }],
    ['nom vide', { ...base, ingredients: [{ name: '' }] }],
  ];
  it.each(bad)('%s -> 400', async (_label, body, msg) => {
    const res = await owner.post('/api/recipes', body);
    expect(res.statusCode, res.body).toBe(400);
    expect(res.json().error.code).toBe('validation');
    if (msg) expect(res.json().error.message).toMatch(msg);
  });

  it('tolère les champs calculés renvoyés par le front (aller-retour du détail)', async () => {
    const d = await create(owner, { ...base, title: 'Aller-retour' });
    const res = await owner.put(`/api/recipes/${d.id}`, { ...d, ingredients: d.ingredients });
    expect(res.statusCode, res.body).toBe(200);
    await owner.del(`/api/recipes/${d.id}`);
  });
});

describe('modification, favori, archivage', () => {
  let r: RecipeDetail;
  beforeAll(async () => {
    r = await create(owner, { ...pasta, title: 'Recette à modifier' });
  });

  it('PATCH favori et fréquence -> RecipeSummary', async () => {
    const res = await owner.patch(`/api/recipes/${r.id}`, { isFavorite: true, frequency: 'often' });
    expect(res.statusCode).toBe(200);
    const s = res.json() as RecipeSummary;
    expect(s).toMatchObject({ id: r.id, isFavorite: true, frequency: 'often' });
    expect((s as unknown as RecipeDetail).ingredients).toBeUndefined();
    expect((await owner.patch(`/api/recipes/${r.id}`, { isFavorite: 'oui' })).statusCode).toBe(400);
    expect((await owner.patch(`/api/recipes/${r.id}`, { title: 'non' })).statusCode).toBe(400);
  });

  it('PUT remplace tout, ingrédients compris, et garde favori/fréquence/origine absents', async () => {
    const before = r.ingredients.map((i) => i.id);
    const res = await owner.put(`/api/recipes/${r.id}`, {
      title: 'Recette modifiée',
      servings: 2,
      ingredients: [
        { name: 'penne', quantity: 250, unit: 'g' },
        { name: 'thon', quantity: 140, unit: 'g' },
      ],
    });
    expect(res.statusCode, res.body).toBe(200);
    const d = res.json() as RecipeDetail;
    expect(d.title).toBe('Recette modifiée');
    expect(d.ingredientCount).toBe(2);
    expect(d.ingredients.map((i) => i.ingredientKey)).toEqual(['penne', 'thon']);
    expect(d.ingredients.some((i) => before.includes(i.id))).toBe(false);
    expect(d.isFavorite).toBe(true);
    expect(d.frequency).toBe('often');
    expect(d.tags).toEqual([]);
    expect(d.steps).toEqual([]);
    expect(d.allergens).toEqual(['gluten', 'poissons']);
    expect(d.costCents).toBe(45 + 280);
    const n = await ctx.db.one<{ n: number }>('SELECT count(*)::int AS n FROM recipe_ingredients WHERE recipe_id = $1', [r.id]);
    expect(n.n).toBe(2);
    const ev = await ctx.db.many("SELECT 1 FROM events WHERE household_id = $1 AND type = 'recipe_updated' AND payload->>'recipeId' = $2", [hid, r.id]);
    expect(ev.length).toBeGreaterThan(0);
  });

  it('une erreur de validation en PUT ne modifie rien (transaction)', async () => {
    const res = await owner.put(`/api/recipes/${r.id}`, { title: 'X', servings: 2, ingredients: [{ name: 'riz', unit: 'brouette' }] });
    expect(res.statusCode).toBe(400);
    const d = (await owner.get(`/api/recipes/${r.id}`)).json() as RecipeDetail;
    expect(d.title).toBe('Recette modifiée');
    expect(d.ingredientCount).toBe(2);
  });

  it('DELETE archive : hors de la liste, encore lisible, restaurable', async () => {
    expect((await owner.del(`/api/recipes/${r.id}`)).statusCode).toBe(204);
    expect((await owner.del(`/api/recipes/${r.id}`)).statusCode).toBe(204); // idempotent
    expect((await list()).some((x) => x.id === r.id)).toBe(false);
    const d = (await owner.get(`/api/recipes/${r.id}`)).json() as RecipeDetail;
    expect(d.archived).toBe(true);
    expect((await owner.put(`/api/recipes/${r.id}`, pasta)).statusCode).toBe(404);
    const map = await getRecipeSummaries(ctx.db, hid, [r.id]);
    expect(map.get(r.id)?.archived).toBe(true);
    const restored = await owner.patch(`/api/recipes/${r.id}`, { archived: false });
    expect(restored.json().archived).toBe(false);
    expect((await list()).some((x) => x.id === r.id)).toBe(true);
    await owner.del(`/api/recipes/${r.id}`);
  });
});

describe('liste, filtres et statistiques', () => {
  let carbo: RecipeDetail;
  let lentils: RecipeDetail;
  let fish: RecipeDetail;
  let soup: RecipeDetail;
  let lea: PersonDto;
  let tom: PersonDto;

  beforeAll(async () => {
    carbo = await create(owner, { ...pasta, title: 'Pâtes carbonara', tags: ['rapide'], prepMinutes: 10, cookMinutes: 15 });
    lentils = await create(owner, {
      title: 'Salade de lentilles',
      servings: 4,
      prepMinutes: 20,
      course: 'salad',
      tags: ['été'],
      ingredients: [
        { name: 'lentilles vertes', quantity: 300, unit: 'g' },
        { name: 'oignon rouge', quantity: 1 },
      ],
    });
    fish = await create(owner, {
      title: 'Cabillaud vapeur',
      servings: 2,
      origin: 'gemini',
      ingredients: [{ name: 'dos de cabillaud', quantity: 300, unit: 'g' }],
    });
    soup = await create(owner, {
      title: 'Velouté de légumes',
      servings: 4,
      course: 'soup',
      prepMinutes: 15,
      cookMinutes: 30,
      ingredients: [{ name: 'safran', quantity: 1, unit: 'pincee' }, { name: 'oignon', quantity: 2 }],
    });
    lea = (await owner.post('/api/persons', { name: 'Léa', allergens: ['lait'] })).json() as PersonDto;
    tom = (await owner.post('/api/persons', { name: 'Tom', diets: ['vegetarien'] })).json() as PersonDto;

    // Historique : lentilles cuisinées deux fois, avis 4 et 3
    const week = await ctx.db.one<{ id: string }>("INSERT INTO weeks (household_id, start_date) VALUES ($1, '2026-12-21') RETURNING id", [hid]);
    const m1 = await ctx.db.one<{ id: string }>(
      "INSERT INTO meals (week_id, household_id, date, slot, recipe_id, status) VALUES ($1, $2, '2026-12-22', 'lunch', $3, 'cooked') RETURNING id",
      [week.id, hid, lentils.id],
    );
    await ctx.db.exec("INSERT INTO meals (week_id, household_id, date, slot, recipe_id, status) VALUES ($1, $2, '2026-12-24', 'dinner', $3, 'cooked')", [week.id, hid, lentils.id]);
    await ctx.db.exec("INSERT INTO meals (week_id, household_id, date, slot, recipe_id, status) VALUES ($1, $2, '2026-12-25', 'dinner', $3, 'planned')", [week.id, hid, lentils.id]);
    await ctx.db.exec('INSERT INTO feedback (household_id, meal_id, recipe_id, rating) VALUES ($1, $2, $3, 4), ($1, $2, $3, 3)', [hid, m1.id, lentils.id]);
    await owner.patch(`/api/recipes/${carbo.id}`, { isFavorite: true });
  });

  it('statistiques : repas cuisinés, dernier repas, note moyenne', async () => {
    const s = (await list()).find((r) => r.id === lentils.id)!;
    expect(s.timesCooked).toBe(2);
    expect(s.lastCookedAt).toBe('2026-12-24');
    expect(s.avgRating).toBe(3.5);
    const c = (await list()).find((r) => r.id === carbo.id)!;
    expect(c).toMatchObject({ timesCooked: 0, lastCookedAt: null, avgRating: null });
    expect((await list('sort=cooked'))[0].id).toBe(lentils.id);
    expect((await list('sort=rating'))[0].id).toBe(lentils.id);
  });

  it('recherche par titre, ingrédient, mot-clé (accents et pluriels tolérés)', async () => {
    expect((await list('q=carbonara')).map((r) => r.id)).toEqual([carbo.id]);
    expect((await list('q=LENTILLES')).map((r) => r.id)).toEqual([lentils.id]);
    expect((await list('q=cabillaud')).map((r) => r.id)).toEqual([fish.id]);
    expect((await list('q=veloute')).map((r) => r.id)).toEqual([soup.id]);
    const byIngredient = (await list('q=lardons')).map((r) => r.id);
    expect(byIngredient).toContain(carbo.id);
    expect(byIngredient).not.toContain(lentils.id);
    expect((await list('q=safran')).map((r) => r.id)).toEqual([soup.id]);
    expect((await list('q=carbonnara')).map((r) => r.id)).toEqual([carbo.id]);
    expect(await list('q=introuvable')).toEqual([]);
  });

  it('filtres type, mot-clé, temps, favori, origine', async () => {
    expect((await list('course=soup')).map((r) => r.id)).toEqual([soup.id]);
    expect((await list('tag=Rapide')).map((r) => r.id)).toContain(carbo.id);
    expect((await list('tag=été')).map((r) => r.id)).toEqual([lentils.id]);
    const quick = (await list('maxMinutes=22')).map((r) => r.id);
    expect(quick).toContain(lentils.id);
    expect(quick).not.toContain(carbo.id);
    expect(quick).not.toContain(fish.id); // temps inconnu
    expect((await list('favorite=true')).map((r) => r.id)).toEqual([carbo.id]);
    expect((await list('origin=gemini')).map((r) => r.id)).toEqual([fish.id]);
    expect((await owner.get('/api/recipes?course=apero')).statusCode).toBe(400);
    expect((await owner.get('/api/recipes?sort=hasard')).statusCode).toBe(400);
  });

  it('tris par titre, coût et temps', async () => {
    const titles = (await list('sort=title')).map((r) => r.title);
    expect(titles).toEqual([...titles].sort((a, b) => a.localeCompare(b, 'fr', { sensitivity: 'base' })));
    const byCost = (await list('sort=cost')).map((r) => r.costPerServingCents);
    const known = byCost.filter((c): c is number => c != null);
    expect(known).toEqual([...known].sort((a, b) => a - b));
    expect(byCost.indexOf(null)).toBe(byCost.includes(null) ? known.length : -1);
    const byTime = (await list('sort=time')).map((r) => r.totalMinutes);
    expect(byTime[0]).toBe(20);
  });

  it('forPersonIds : exclut allergies (Léa : lait) et régimes (Tom : végétarien)', async () => {
    const forLea = (await list(`forPersonIds=${lea.id}`)).map((r) => r.id);
    expect(forLea).not.toContain(carbo.id);
    expect(forLea).toEqual(expect.arrayContaining([lentils.id, fish.id, soup.id]));
    const forTom = (await list(`forPersonIds=${tom.id}`)).map((r) => r.id);
    expect(forTom).not.toContain(carbo.id);
    expect(forTom).not.toContain(fish.id);
    expect(forTom).toEqual(expect.arrayContaining([lentils.id, soup.id]));
    const both = (await list(`forPersonIds=${lea.id},${tom.id}`)).map((r) => r.id);
    expect(both).toEqual(expect.arrayContaining([lentils.id, soup.id]));
    expect(both).not.toContain(fish.id);
    // Personne inconnue (ou d'un autre foyer) ignorée ; identifiant invalide -> 400
    expect((await list('forPersonIds=00000000-0000-4000-8000-000000000000')).length).toBe((await list()).length);
    expect((await owner.get('/api/recipes?forPersonIds=abc')).statusCode).toBe(400);
  });

  it('couverture partielle du coût (ingrédient sans produit)', async () => {
    const s = (await list()).find((r) => r.id === soup.id)!;
    expect(s.costCoverage).toBe(0.5);
    expect(s.costCents).toBe(40); // 2 oignons = 200 g
  });

  it('un produit personnel ajouté après coup est rapproché (recherche infructueuse invalidée)', async () => {
    const miss = await ctx.db.maybeOne("SELECT 1 FROM ingredient_match_misses WHERE household_id = $1 AND ingredient_key = 'safran'", [hid]);
    expect(miss).not.toBeNull();
    await new Promise((r) => setTimeout(r, 20));
    const created = await owner.post('/api/catalog/products', { label: 'Safran en filaments 1 g', rayon: 'condiments_sauces', priceCents: 500, packQty: 1, packUnit: 'g' });
    expect(created.statusCode, created.body).toBe(201);
    const d = (await owner.get(`/api/recipes/${soup.id}`)).json() as RecipeDetail;
    const safran = d.ingredients.find((i) => i.ingredientKey === 'safran')!;
    expect(safran.product?.label).toBe('Safran en filaments 1 g');
    expect(safran.costCents).toBe(250); // 1 pincée = 0,5 g
    expect(d.costCoverage).toBe(1);
  });
});

describe('fonctions exportées (planning, courses)', () => {
  let r: RecipeDetail;
  let otherRecipeId: string;
  beforeAll(async () => {
    r = await create(owner, { ...pasta, title: 'Pour le planning' });
    otherRecipeId = ((await other.post('/api/recipes', { title: 'Chez les voisins', servings: 2, ingredients: [] })).json() as RecipeDetail).id;
  });

  it('computeRecipeCost et getScaledIngredients', async () => {
    const half = await computeRecipeCost(ctx.db, hid, r.id, 2);
    expect(half.servings).toBe(2);
    expect(half.costCents).toBe(206);
    expect(half.perServingCents).toBe(103);
    expect(half.baseCostCents).toBe(412);
    expect(half.coverage).toBe(1);
    const scaled = await getScaledIngredients(ctx.db, hid, r.id, 6);
    expect(scaled.find((i) => i.ingredientKey === 'penne')?.quantityBase).toBe(600);
    await expect(computeRecipeCost(ctx.db, hid, otherRecipeId)).rejects.toMatchObject({ status: 404 });
  });

  it('getScaledIngredientsBatch : un résultat par demande, [] pour un autre foyer', async () => {
    const res = await getScaledIngredientsBatch(ctx.db, hid, [
      { recipeId: r.id, servings: 4 },
      { recipeId: otherRecipeId, servings: 4 },
      { recipeId: r.id, servings: 1 },
    ]);
    expect(res).toHaveLength(3);
    expect(res[0].find((i) => i.ingredientKey === 'lardon fume')?.quantityBase).toBe(150);
    expect(res[1]).toEqual([]);
    expect(res[2].find((i) => i.ingredientKey === 'lardon fume')?.quantityBase).toBe(37.5);
  });

  it('getRecipeSummaries : lot, isolation entre foyers', async () => {
    const map = await getRecipeSummaries(ctx.db, hid, [r.id, otherRecipeId]);
    expect(map.size).toBe(1);
    expect(map.get(r.id)?.costCents).toBe(412);
  });
});

describe('liens ingrédient -> produit', () => {
  let r: RecipeDetail;
  let pennePremium: number;
  beforeAll(async () => {
    r = await create(owner, { title: 'Penne nature', servings: 4, ingredients: [{ name: 'penne', quantity: 400, unit: 'g' }, { name: 'lardons', quantity: 200, unit: 'g' }] });
    [pennePremium] = await seedProducts(ctx.db, [{ label: 'PENNE RIGATE BIO 1KG', rayon: 'epicerie_salee', priceCents: 300, packQty: 1000, packUnit: 'g', ean: '3000000099991' }]);
  });

  it('GET /ingredients/match : lien automatique mémorisé + candidats', async () => {
    const res = await owner.get('/api/ingredients/match?name=Penne');
    expect(res.statusCode).toBe(200);
    const m = res.json() as IngredientMatchResponse;
    expect(m.ingredientKey).toBe('penne');
    expect(m.linked?.id).toBe(P.penne);
    expect(m.confirmed).toBe(false);
    expect(m.source).toBe('auto');
    expect(m.candidates.map((c) => c.product.id)).toEqual(expect.arrayContaining([P.penne, pennePremium]));
    expect(m.candidates.every((c) => c.score >= 0 && c.score <= 1)).toBe(true);
    const none = (await owner.get('/api/ingredients/match?name=topinambour')).json() as IngredientMatchResponse;
    expect(none).toMatchObject({ ingredientKey: 'topinambour', linked: null, confirmed: false, candidates: [] });
    const water = (await owner.get('/api/ingredients/match?name=eau')).json() as IngredientMatchResponse;
    expect(water).toMatchObject({ linked: null, notPurchased: true });
    expect((await owner.get('/api/ingredients/match')).statusCode).toBe(400);
  });

  it('PUT lien choisi par le foyer (confirmé) puis oubli (null)', async () => {
    const res = await owner.put('/api/ingredients/links/Pennes', { productId: pennePremium });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ ingredientKey: 'penne', confirmed: true, source: 'user' });
    expect(res.json().linked.id).toBe(pennePremium);
    let d = (await owner.get(`/api/recipes/${r.id}`)).json() as RecipeDetail;
    let penne = d.ingredients.find((i) => i.ingredientKey === 'penne')!;
    expect(penne.product?.id).toBe(pennePremium);
    expect(penne.productLinkConfirmed).toBe(true);
    expect(penne.costCents).toBe(120);

    // Le lien d'un autre foyer n'a aucun effet chez nous
    expect((await other.put('/api/ingredients/links/penne', { productId: P.penne })).statusCode).toBe(200);
    d = (await owner.get(`/api/recipes/${r.id}`)).json() as RecipeDetail;
    expect(d.ingredients.find((i) => i.ingredientKey === 'penne')?.product?.id).toBe(pennePremium);

    const forget = await owner.put('/api/ingredients/links/penne', { productId: null });
    expect(forget.statusCode).toBe(200);
    expect(forget.json()).toMatchObject({ linked: null, confirmed: false, source: null });
    const row = await ctx.db.maybeOne("SELECT 1 FROM ingredient_product_links WHERE household_id = $1 AND ingredient_key = 'penne'", [hid]);
    expect(row).toBeNull();
    d = (await owner.get(`/api/recipes/${r.id}`)).json() as RecipeDetail;
    penne = d.ingredients.find((i) => i.ingredientKey === 'penne')!;
    expect(penne.productLinkConfirmed).toBe(false);
    expect([P.penne, pennePremium]).toContain(penne.product?.id);
  });

  it('refuse un produit invisible (autre foyer, inexistant) ou un corps invalide', async () => {
    const theirs = await ctx.db.one<{ id: number }>("INSERT INTO products (ean, label, household_id) VALUES ('perso-voisin-1', 'Penne maison', $1) RETURNING id", [other.householdId]);
    expect((await owner.put('/api/ingredients/links/penne', { productId: Number(theirs.id) })).statusCode).toBe(404);
    expect((await owner.put('/api/ingredients/links/penne', { productId: 999999999 })).statusCode).toBe(404);
    expect((await owner.put('/api/ingredients/links/penne', { productId: 'abc' })).statusCode).toBe(400);
    expect((await owner.put('/api/ingredients/links/penne', {})).statusCode).toBe(400);
  });

  it('un lien automatique vers un produit devenu indisponible est remplacé', async () => {
    let d = (await owner.get(`/api/recipes/${r.id}`)).json() as RecipeDetail;
    expect(d.ingredients.find((i) => i.ingredientKey === 'lardon')?.product?.id).toBe(P.lardons);
    await ctx.db.exec('UPDATE product_offers SET available = false WHERE product_id = $1', [P.lardons]);
    const [nature] = await seedProducts(ctx.db, [{ label: 'LARDONS NATURE 200G', rayon: 'charcuterie_traiteur', priceCents: 180, packQty: 200, packUnit: 'g', ean: '3000000099992' }]);
    d = (await owner.get(`/api/recipes/${r.id}`)).json() as RecipeDetail;
    const lardons = d.ingredients.find((i) => i.ingredientKey === 'lardon')!;
    expect(lardons.product?.id).toBe(nature);
    expect(lardons.costCents).toBe(180);
    await ctx.db.exec('UPDATE product_offers SET available = true WHERE product_id = $1', [P.lardons]);
  });
});

describe('brouillons sans Gemini', () => {
  it('POST /recipes/parse (texte) : analyse de repli', async () => {
    const res = await owner.post('/api/recipes/parse', {
      text: 'Quiche express\nPour 6 personnes\n1 pâte brisée\n3 œufs\n20 cl de crème\n150 g de lardons\nMélanger les œufs et la crème.\nCuire 30 minutes à 180 °C.',
    });
    expect(res.statusCode, res.body).toBe(200);
    const d = res.json() as RecipeDraft;
    expect(d.title).toBe('Quiche express');
    expect(d.servings).toBe(6);
    expect(d.ingredients.map((i) => i.name)).toEqual(['pâte brisée', 'œufs', 'crème', 'lardons']);
    expect(d.steps).toHaveLength(2);
    expect(d.cookMinutes).toBe(30);
    expect(d.allergens).toEqual(['gluten', 'oeufs', 'lait']);
    expect(d.assumptions?.[0]).toMatch(/Assistant IA non configuré/);
    // Le brouillon s'enregistre tel quel
    expect((await owner.post('/api/recipes', d)).statusCode).toBe(201);
  });

  it('POST /recipes/parse : validation et audio sans Gemini (503)', async () => {
    expect((await owner.post('/api/recipes/parse', {})).statusCode).toBe(400);
    expect((await owner.post('/api/recipes/parse', { text: 'ab' })).statusCode).toBe(400);
    const audio = await owner.upload('/api/recipes/parse', { files: [{ field: 'audio', filename: 'dictee.wav', mime: 'audio/wav', data: Buffer.alloc(2000, 1) }] });
    expect(audio.statusCode).toBe(503);
    expect(audio.json().error.code).toBe('gemini_unavailable');
    expect(audio.json().error.message).toMatch(/clavier/);
    const empty = await owner.upload('/api/recipes/parse', { fields: { autre: 'x' } });
    expect(empty.statusCode).toBe(400);
    const textOnly = await owner.upload('/api/recipes/parse', { fields: { text: 'Riz au lait\n1 l de lait\n150 g de riz rond\nCuire doucement.' } });
    expect(textOnly.statusCode).toBe(200);
    expect(textOnly.json().title).toBe('Riz au lait');
  });

  it('POST /recipes/suggest sans Gemini -> 503', async () => {
    const res = await owner.post('/api/recipes/suggest', { count: 2 });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('gemini_unavailable');
    expect((await owner.post('/api/recipes/suggest', { count: 99 })).statusCode).toBe(400);
  });
});

describe('photos', () => {
  let r: RecipeDetail;
  const fileOf = (url: string | null) => path.join(ctx.config.mediaDir, (url ?? '').replace(/^\/api\/media\//, ''));
  beforeAll(async () => {
    r = await create(owner, { title: 'Recette photogénique', servings: 2, ingredients: [{ name: 'penne', quantity: 200, unit: 'g' }] });
  });

  it('génération sans Gemini -> 503', async () => {
    const res = await owner.post(`/api/recipes/${r.id}/image/generate`, {});
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('gemini_unavailable');
  });

  it('envoi, remplacement (ancien fichier supprimé) et suppression', async () => {
    const up = await owner.upload(`/api/recipes/${r.id}/image`, { files: [{ field: 'image', filename: 'plat.png', mime: 'image/png', data: PNG }] });
    expect(up.statusCode, up.body).toBe(200);
    const s1 = up.json() as RecipeSummary;
    expect(s1.imageUrl).toMatch(/^\/api\/media\/recipes\/[0-9a-f-]+\.png$/);
    expect(s1.imageSource).toBe('upload');
    expect(fs.existsSync(fileOf(s1.imageUrl))).toBe(true);
    const served = await ctx.app.inject({ method: 'GET', url: s1.imageUrl! });
    expect(served.statusCode).toBe(200);

    // Type annoncé trompeur : c'est le contenu qui compte (JPEG)
    const up2 = await owner.upload(`/api/recipes/${r.id}/image`, { files: [{ field: 'image', filename: 'plat.bin', mime: 'application/octet-stream', data: JPEG }] });
    expect(up2.statusCode, up2.body).toBe(200);
    const s2 = up2.json() as RecipeSummary;
    expect(s2.imageUrl).toMatch(/\.jpg$/);
    expect(fs.existsSync(fileOf(s1.imageUrl))).toBe(false);
    expect(fs.existsSync(fileOf(s2.imageUrl))).toBe(true);

    const del = await owner.del(`/api/recipes/${r.id}/image`);
    expect(del.statusCode).toBe(200);
    expect(del.json()).toMatchObject({ imageUrl: null, imageSource: null });
    expect(fs.existsSync(fileOf(s2.imageUrl))).toBe(false);
  });

  it('refuse un fichier qui n’est pas une image, trop gros, ou sans champ « image »', async () => {
    const txt = await owner.upload(`/api/recipes/${r.id}/image`, { files: [{ field: 'image', filename: 'notes.txt', mime: 'image/png', data: Buffer.from('bonjour') }] });
    expect(txt.statusCode).toBe(400);
    expect(txt.json().error.message).toMatch(/JPEG, PNG ou WebP/);
    const big = await owner.upload(`/api/recipes/${r.id}/image`, {
      files: [{ field: 'image', filename: 'gros.png', mime: 'image/png', data: Buffer.concat([PNG, Buffer.alloc(8 * 1024 * 1024 + 10)]) }],
    });
    expect(big.statusCode).toBe(413);
    const noField = await owner.upload(`/api/recipes/${r.id}/image`, { files: [{ field: 'photo', filename: 'p.png', mime: 'image/png', data: PNG }] });
    expect(noField.statusCode).toBe(400);
    expect((await owner.post(`/api/recipes/${r.id}/image`, { image: 'x' })).statusCode).toBe(400);
    const foreign = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/recipes/${r.id}/image`,
      headers: { cookie: other.cookie },
    });
    expect(foreign.statusCode).toBe(404);
  });
});

describe('pack de démarrage', () => {
  it('crée 16 classiques une seule fois (idempotent)', async () => {
    const res = await owner.post('/api/recipes/starter-pack', {});
    expect(res.statusCode, res.body).toBe(200);
    const pack = res.json() as StarterPackResponse;
    // « Pâtes carbonara » existe déjà dans le foyer (test des filtres) : non recréée
    expect(pack.created).toBe(15);
    expect(pack.skipped).toBe(1);
    expect(pack.recipes).toHaveLength(15);
    expect(pack.recipes.every((r) => r.origin === 'import' && r.servings === 4 && r.ingredientCount >= 5)).toBe(true);
    const quiche = pack.recipes.find((r) => r.title === 'Quiche lorraine')!;
    expect(quiche.allergens).toEqual(['gluten', 'oeufs', 'lait']);
    expect(quiche.costCents).not.toBeNull(); // lardons, œufs, crème… du catalogue de test
    expect(quiche.costCoverage).toBeGreaterThan(0);
    const detail = (await owner.get(`/api/recipes/${quiche.id}`)).json() as RecipeDetail;
    expect(detail.steps[0].text).toContain('200\u00a0°C'); // typographie appliquée
    expect(detail.sourceNote).toBe('Pack de démarrage Kourses');

    const again = (await owner.post('/api/recipes/starter-pack', {})).json() as StarterPackResponse;
    expect(again).toMatchObject({ created: 0, skipped: 16, recipes: [] });
    const titles = (await list()).map((r) => r.title);
    expect(titles.filter((t) => t === 'Pâtes carbonara')).toHaveLength(1);
    const ev = await ctx.db.many("SELECT payload FROM events WHERE household_id = $1 AND type = 'recipe_created' AND payload->>'starterPack' = 'true'", [hid]);
    expect(ev).toHaveLength(1);
  });

  it('végétarien : le curry de lentilles corail reste proposé', async () => {
    const tom = ((await owner.get('/api/persons')).json() as PersonDto[]).find((p) => p.name === 'Tom')!;
    const titles = (await list(`forPersonIds=${tom.id}`)).map((r) => r.title);
    expect(titles).toContain('Curry de lentilles corail');
    expect(titles).not.toContain('Chili con carne');
    expect(titles).not.toContain('Saumon en papillote et riz');
  });
});
