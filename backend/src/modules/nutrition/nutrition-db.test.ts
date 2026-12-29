import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MealDto, Nutrition, PersonDto, RecipeDetail, RecipeSummary, StarterPackResponse, WeekDetail } from '@shared/api-types';
import { createTestContext, seedProducts, type TestClient, type TestContext } from '../../test/helpers';
import { addDays, mondayOf, todayParis } from '../../lib/dates';
import { computeRecipeCost } from '../recipes/cost';
import { computeRecipeNutrition, loadRecipesNutrition } from './service';

let ctx: TestContext;
let owner: TestClient;
let hid: string;
let pack: StarterPackResponse;
let paul: PersonDto;
let lea: PersonDto;

const TODAY = todayParis();
/** Semaine à venir (lundi). */
const NEXT = addDays(mondayOf(TODAY), 7);
const byTitle = (title: string): RecipeSummary => {
  const r = pack.recipes.find((x) => x.title === title);
  if (!r) throw new Error(title);
  return r;
};

async function cache(id: string) {
  return ctx.db.one<{ nutrition_per_serving: Nutrition | null; nutrition_computed: Nutrition | null; nutrition_coverage: number | null }>(
    'SELECT nutrition_per_serving, nutrition_computed, nutrition_coverage FROM recipes WHERE id = $1',
    [id],
  );
}

beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ctx.signupOwner();
  hid = owner.me.household.id;
  const year = Number(TODAY.slice(0, 4));
  paul = (await owner.post('/api/persons', { name: 'Paul', birthYear: year - 40, sex: 'm', weightKg: 80, heightCm: 180, activityLevel: 'active' })).json();
  lea = (await owner.post('/api/persons', { name: 'Léa', birthYear: year - 6, sex: 'f' })).json();
  const res = await owner.post('/api/recipes/starter-pack');
  expect(res.statusCode).toBe(200);
  pack = res.json();
}, 60_000);

afterAll(() => ctx?.close());

describe('cache des recettes', () => {
  it('mémorise les apports des 16 recettes du pack dès leur création', async () => {
    expect(pack.recipes).toHaveLength(16);
    for (const r of pack.recipes) {
      const c = await cache(r.id);
      expect(c.nutrition_per_serving?.kcal, r.title).toBeGreaterThan(100);
      expect(Number(c.nutrition_coverage), r.title).toBeGreaterThanOrEqual(0.95);
      expect(c.nutrition_per_serving).toEqual(c.nutrition_computed);
    }
  });

  it('expose les apports dans le détail de la recette (carbonara ≈ 600–800 kcal)', async () => {
    const d: RecipeDetail = (await owner.get(`/api/recipes/${byTitle('Pâtes carbonara').id}`)).json();
    expect(d.nutritionPerServing?.kcal).toBeGreaterThanOrEqual(600);
    expect(d.nutritionPerServing?.kcal).toBeLessThanOrEqual(800);
    expect(d.nutritionPerServing).toMatchObject({ proteins: expect.any(Number), carbs: expect.any(Number), fat: expect.any(Number), fiber: expect.any(Number), salt: expect.any(Number) });
    const cost = await computeRecipeCost(ctx.db, hid, d.id);
    expect(cost.nutrition).toMatchObject({ source: 'computed', coverage: 1, perServing: d.nutritionPerServing });
  });

  it('computeRecipeNutrition : par portion, pour N portions, détail des ingrédients', async () => {
    const id = byTitle('Pâtes carbonara').id;
    const n = await computeRecipeNutrition(ctx.db, hid, id, 2);
    expect(n.baseServings).toBe(4);
    expect(n.coverage).toBe(1);
    expect(n.total?.kcal).toBe(Math.round((n.perServing?.kcal as number) * 2));
    expect(n.shown).toEqual(n.perServing);
    expect(n.source).toBe('computed');
    expect(n.ingredients.find((i) => i.key === 'spaghetti')).toMatchObject({ entryId: 'pates_seches', source: 'table', grams: 400 });
    expect(n.gramsPerServing).toBeGreaterThan(150);
    await expect(computeRecipeNutrition(ctx.db, hid, '00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({ status: 404 });
  });

  it('ne remplace jamais une valeur saisie, mais la complète pour l’affichage', async () => {
    const typed = { kcal: 999, proteins: 11, carbs: 22, fat: 33 };
    const res = await owner.post('/api/recipes', {
      title: 'Pâtes au beurre de mamie',
      servings: 2,
      nutritionPerServing: typed,
      ingredients: [
        { name: 'coquillettes', quantity: 200, unit: 'g' },
        { name: 'beurre', quantity: 20, unit: 'g' },
      ],
    });
    expect(res.statusCode).toBe(201);
    const id = res.json().id as string;
    await owner.get('/api/recipes');
    const d: RecipeDetail = (await owner.get(`/api/recipes/${id}`)).json();
    expect(d.nutritionPerServing).toEqual(typed);
    const c = await cache(id);
    expect(c.nutrition_per_serving).toEqual(typed);
    expect(c.nutrition_computed?.kcal).toBe(Math.round((200 * 357 + 20 * 745) / 100 / 2));
    const shown = (await loadRecipesNutrition(ctx.db, hid, [id])).get(id);
    expect(shown).toMatchObject({ source: 'recipe', coverage: 1, perPortion: { kcal: 999, proteins: 11, fiber: 3, salt: expect.any(Number) } });
    expect((await computeRecipeCost(ctx.db, hid, id)).nutrition).toMatchObject({ source: 'recipe', perServing: { kcal: 999, fiber: 3 } });
  });

  it('recalcule après modification quand le formulaire renvoie l’ancien calcul', async () => {
    const id = byTitle('Omelette aux champignons').id;
    const before: RecipeDetail = (await owner.get(`/api/recipes/${id}`)).json();
    const kcal = before.nutritionPerServing?.kcal as number;
    const res = await owner.put(`/api/recipes/${id}`, {
      ...before,
      ingredients: [...before.ingredients, { name: 'emmental râpé', quantity: 100, unit: 'g' }],
    });
    expect(res.statusCode).toBe(200);
    const after: RecipeDetail = (await owner.get(`/api/recipes/${id}`)).json();
    expect(after.nutritionPerServing?.kcal).toBe(kcal + Math.round((100 * 380) / 100 / 4));
    const c = await cache(id);
    expect(c.nutrition_per_serving).toEqual(c.nutrition_computed);
  });

  it('se replie sur les valeurs du produit associé et oublie un calcul devenu insuffisant', async () => {
    const [nems] = await seedProducts(ctx.db, [{ label: 'NEMS AU PORC X8 400G', priceCents: 450, packQty: 400, packUnit: 'g', rayon: 'surgeles' }]);
    await ctx.db.exec(`UPDATE products SET nutrition = $2::jsonb, nutrition_source = 'catalog' WHERE id = $1`, [nems, JSON.stringify({ kcal: 230, proteins: 8, carbs: 26, fat: 10, salt: 1.2 })]);
    expect((await owner.put('/api/ingredients/links/nems', { productId: nems })).statusCode).toBe(200);
    const res = await owner.post('/api/recipes', {
      title: 'Nems et salade',
      servings: 2,
      ingredients: [
        { name: 'nems', quantity: 400, unit: 'g' },
        { name: 'salade verte', quantity: 1 },
      ],
    });
    const id = res.json().id as string;
    const n = await computeRecipeNutrition(ctx.db, hid, id);
    expect(n.ingredients.find((i) => i.key === 'nem')).toMatchObject({ source: 'product', kcal: 920 });
    expect(n.coverage).toBe(1);
    expect(n.perServing?.kcal).toBe(Math.round((920 + 225 * 0.15) / 2));

    // Sans valeurs du produit : couverture insuffisante, plus de valeur affichée.
    await ctx.db.exec('UPDATE products SET nutrition = NULL WHERE id = $1', [nems]);
    const m = await computeRecipeNutrition(ctx.db, hid, id);
    expect(m.coverage).toBeLessThan(0.7);
    expect(m.shown).toBeNull();
    expect((await cache(id)).nutrition_per_serving).toBeNull();
    expect((await owner.get(`/api/recipes/${id}`)).json().nutritionPerServing).toBeNull();
  });
});

describe('semaine', () => {
  async function week(): Promise<WeekDetail> {
    const res = await owner.get(`/api/weeks/${NEXT}`);
    expect(res.statusCode).toBe(200);
    return res.json();
  }
  const meal = (w: WeekDetail, date: string, slot: 'lunch' | 'dinner'): MealDto => {
    const m = w.days.find((d) => d.date === date)?.meals.find((x) => x.slot === slot);
    if (!m) throw new Error(`${date} ${slot}`);
    return m;
  };

  it('donne les apports de chaque repas et du jour par personne (enfant < adulte)', async () => {
    const w0 = await week();
    expect(w0.days.every((d) => d.nutrition === null)).toBe(true);
    const lunch = meal(w0, NEXT, 'lunch');
    const dinner = meal(w0, NEXT, 'dinner');
    const carbo = byTitle('Pâtes carbonara').id;
    const soupe = byTitle('Soupe de légumes').id;
    expect((await owner.patch(`/api/meals/${lunch.id}`, { recipeId: carbo })).statusCode).toBe(200);
    const patched = await owner.patch(`/api/meals/${dinner.id}`, { recipeId: soupe });
    expect(patched.json().nutrition).toMatchObject({ source: 'computed', perPortion: { kcal: expect.any(Number) } });

    const w = await week();
    const l = meal(w, NEXT, 'lunch');
    const d = meal(w, NEXT, 'dinner');
    const carboKcal = (await cache(carbo)).nutrition_per_serving?.kcal as number;
    const soupeKcal = (await cache(soupe)).nutrition_per_serving?.kcal as number;
    expect(l.nutrition).toMatchObject({ coverage: 1, source: 'computed', perPortion: { kcal: carboKcal } });
    expect(d.nutrition?.perPortion.kcal).toBe(soupeKcal);
    // Repas à planifier : pas de valeurs.
    expect(meal(w, addDays(NEXT, 1), 'lunch').nutrition).toBeNull();

    const day = w.days.find((x) => x.date === NEXT);
    expect(day?.nutrition?.perPerson.map((p) => p.name)).toEqual(['Paul', 'Léa']);
    const [p, c] = day?.nutrition?.perPerson ?? [];
    expect(p.kcal).toBe(Math.round((carboKcal + soupeKcal) * paul.portionFactor));
    expect(c.kcal).toBe(Math.round((carboKcal + soupeKcal) * lea.portionFactor));
    expect(c.kcal).toBeLessThan(p.kcal);
    // Midi + soir, pas de petit-déjeuner planifié : 65 % des besoins.
    expect(p).toMatchObject({ kcalPerDay: paul.kcalPerDay, targetShare: 0.65, kcalTarget: Math.round((paul.kcalPerDay * 0.65) / 10) * 10, mealCount: 2, missingMeals: 0 });
    expect(c).toMatchObject({ kcalPerDay: lea.kcalPerDay, kcalTarget: Math.round((lea.kcalPerDay * 0.65) / 10) * 10 });
    expect(w.days.find((x) => x.date === addDays(NEXT, 1))?.nutrition).toBeNull();
  });

  it('compte les restes avec la recette d’origine et ignore les absents', async () => {
    const w0 = await week();
    const tue = addDays(NEXT, 1);
    const lunch = meal(w0, tue, 'lunch');
    const dinner = meal(w0, tue, 'dinner');
    const chili = byTitle('Chili con carne').id;
    expect((await owner.patch(`/api/meals/${lunch.id}`, { recipeId: chili })).statusCode).toBe(200);
    expect((await owner.patch(`/api/meals/${dinner.id}`, { kind: 'leftovers', leftoversOfMealId: lunch.id })).statusCode).toBe(200);
    expect((await owner.post('/api/absences', { personIds: [lea.id], startDate: tue, endDate: tue, slots: ['lunch'] })).statusCode).toBeLessThan(300);

    const w = await week();
    const chiliKcal = (await cache(chili)).nutrition_per_serving?.kcal as number;
    expect(meal(w, tue, 'dinner').nutrition?.perPortion.kcal).toBe(chiliKcal);
    const day = w.days.find((x) => x.date === tue)?.nutrition?.perPerson ?? [];
    const p = day.find((x) => x.personId === paul.id);
    const c = day.find((x) => x.personId === lea.id);
    expect(p).toMatchObject({ kcal: Math.round(chiliKcal * 2 * paul.portionFactor), mealCount: 2 });
    expect(c).toMatchObject({ kcal: Math.round(chiliKcal * lea.portionFactor), mealCount: 1, targetShare: 0.3 });
  });
});
