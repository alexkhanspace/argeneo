import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MealDto, SwapProposal, WeekDetail } from '@shared/api-types';
import { addDays, mondayOf, todayParis } from '../../lib/dates';
import { createUnconfiguredGemini, FakeGemini, setGemini, type GenerateJsonOptions } from '../../services/gemini';
import { createRestGemini } from '../../services/gemini/rest';
import { createTestContext, seedProducts, type TestClient, type TestContext } from '../../test/helpers';
import { keyOf } from '../recipes/ingredients';
import { RecipeInputSchema } from '../recipes/schemas';
import { createRecipe } from '../recipes/service';
import { generateWeek, WEEK_GEMINI_DEADLINE_MS } from './planner';

/**
 * Mode économies, promotions dans le planning, échéance Gemini, « Replanifier ce repas »
 * et limites de débit des routes du planning.
 */

let ctx: TestContext;
let owner: TestClient;
let hid: string;
const recipes: Record<string, string> = {};
const products: Record<string, number> = {};
const TODAY = todayParis();
const W = (n: number) => addDays(mondayOf(TODAY), 7 * n);

let ip = 0;
/** Une adresse IP par appel (limite de 5 générations par minute et par adresse). */
function generate(start: string, body: unknown) {
  ip++;
  return owner.request('POST', `/api/weeks/${start}/generate`, body, { 'x-forwarded-for': `10.30.${Math.floor(ip / 250)}.${ip % 250}` });
}

async function week(start: string): Promise<WeekDetail> {
  return (await owner.get(`/api/weeks/${start}`)).json();
}

function meal(w: WeekDetail, date: string, slot: 'lunch' | 'dinner'): MealDto {
  const m = w.days.find((d) => d.date === date)?.meals.find((x) => x.slot === slot);
  if (!m) throw new Error(`repas ${date} ${slot} absent`);
  return m;
}

beforeAll(async () => {
  ctx = await createTestContext();
  setGemini(createUnconfiguredGemini('test-model', 'test-image'));
  owner = await ctx.signupOwner();
  hid = owner.me.household.id;
  const year = Number(TODAY.slice(0, 4));
  await owner.post('/api/persons', { name: 'Paul', birthYear: year - 40, sex: 'm' });
  await owner.post('/api/persons', { name: 'Zoé', birthYear: year - 38, sex: 'f' });

  const list = [
    { key: 'steak', label: 'STEAK HACHE 1KG', priceCents: 1500, packQty: 1000, packUnit: 'g' as const, rayon: 'boucherie' },
    { key: 'poulet', label: 'BLANC DE POULET 1KG', priceCents: 1000, packQty: 1000, packUnit: 'g' as const, rayon: 'boucherie' },
    { key: 'lardonsMr', label: 'LARDONS FUMES MR 200G', priceCents: 280, packQty: 200, packUnit: 'g' as const, rayon: 'charcuterie_traiteur' },
    { key: 'lardonsHerta', label: 'LARDONS FUMES HERTA 200G', priceCents: 210, packQty: 200, packUnit: 'g' as const, rayon: 'charcuterie_traiteur' },
  ];
  const ids = await seedProducts(ctx.db, list);
  list.forEach((p, i) => (products[p.key] = ids[i]));
  await ctx.db.exec(
    `UPDATE product_offers SET promo_kind = 'price_cut', promo_type = 'BAISSE DE PRIX', promo_regular_cents = 300,
            promo_start = $2::date - 1, promo_end = $2::date + 200
      WHERE product_id = $1`,
    [products.lardonsHerta, TODAY],
  );

  const add = async (key: string, title: string, ingredient: { name: string; quantity: number }, extra: Record<string, unknown> = {}) => {
    recipes[key] = await createRecipe(
      ctx.db,
      hid,
      owner.me.user.id,
      RecipeInputSchema.parse({ title, servings: 4, prepMinutes: 10, cookMinutes: 15, ingredients: [{ ...ingredient, unit: 'g' }], steps: [{ text: 'Cuisiner.' }], ...extra }),
    );
  };
  // Steak : 4,50 €/portion, favori souvent fait ; poulet : 2,50 € ; quiche : 2,80 €, dont 0,90 € d'économie promo.
  await add('steak', 'Steak frites', { name: 'steak haché', quantity: 1200 }, { isFavorite: true, frequency: 'often' });
  await add('poulet', 'Poulet au riz', { name: 'blanc de poulet', quantity: 1000 });
  await add('quiche', 'Quiche aux lardons', { name: 'lardons fumés', quantity: 800 });
  const link = (name: string, productId: number) =>
    ctx.db.exec(`INSERT INTO ingredient_product_links (household_id, ingredient_key, product_id, confirmed, source) VALUES ($1, $2, $3, true, 'user')`, [
      hid,
      keyOf(name),
      productId,
    ]);
  await link('steak haché', products.steak);
  await link('blanc de poulet', products.poulet);
  await link('lardons fumés', products.lardonsMr);
});
afterAll(() => ctx?.close());

describe('réglage du foyer economyMode', () => {
  it('validé, fusionné, effacé par null', async () => {
    expect((await owner.patch('/api/household', { settings: { economyMode: 'oui' } })).statusCode).toBe(400);
    const res = await owner.patch('/api/household', { settings: { economyMode: true } });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().settings.economyMode).toBe(true);
    await owner.patch('/api/household', { settings: { economyMode: null } });
    expect((await owner.get('/api/household')).json().settings.economyMode).toBeUndefined();
  });
});

describe('génération : mode économies', () => {
  it('choisit les recettes moins chères et en promotion ; notes chiffrées ; déterministe', async () => {
    // Semaines distinctes et éloignées : ni régénération du même repas, ni recette « récente ».
    const dinners = async (start: string) => {
      const w = await week(start);
      return [meal(w, start, 'dinner').id, meal(w, addDays(start, 1), 'dinner').id];
    };
    const recipeIdsOf = (w: WeekDetail, ids: string[]) => ids.map((id) => w.days.flatMap((d) => d.meals).find((m) => m.id === id)?.recipe?.id);
    const normalTargets = await dinners(W(1));
    const normal: WeekDetail = (await generate(W(1), { mealIds: normalTargets, useAi: false })).json();
    expect(recipeIdsOf(normal, normalTargets)).toContain(recipes.steak);
    expect(normal.generationNotes).not.toContain('Mode économies');

    const targets = await dinners(W(9));
    const res = await generate(W(9), { mealIds: targets, useAi: false, economy: true });
    expect(res.statusCode, res.body).toBe(200);
    const eco: WeekDetail = res.json();
    const ecoMeals = targets.map((id) => eco.days.flatMap((d) => d.meals).find((m) => m.id === id) as MealDto);
    expect(ecoMeals.map((m) => m.recipe?.id).sort()).toEqual([recipes.poulet, recipes.quiche].sort());
    expect(eco.estimatedCostCents).toBeLessThan(normal.estimatedCostCents as number);
    expect(eco.generationNotes).toMatch(/^Menu proposé automatiquement\. Mode économies\u00a0: 2 repas planifiés/);
    expect(eco.generationNotes).toMatch(/ 1 recette profite des promos\u00a0: −\d+,\d{2}\u00a0€\.$/);
    expect(eco.generationNotes?.match(/Mode économies/g)).toHaveLength(1);
    const quiche = ecoMeals.find((m) => m.recipe?.id === recipes.quiche) as MealDto;
    expect(quiche.note).toMatch(/^En promotion cette semaine\u00a0: lardons fumés \(−\d+,\d{2}\u00a0€\)\.$/);
    const ev = await ctx.db.many<{ payload: { economy: boolean } }>(`SELECT payload FROM events WHERE household_id = $1 AND type = 'menu_generated' ORDER BY id`, [hid]);
    expect(ev.map((e) => e.payload.economy)).toEqual([false, true]);

    // Même demande sur une autre semaine (vierge) : même menu.
    const otherTargets = await dinners(W(14));
    const again: WeekDetail = (await generate(W(14), { mealIds: otherTargets, useAi: false, economy: true })).json();
    expect(recipeIdsOf(again, otherTargets)).toEqual(recipeIdsOf(eco, targets));
  });

  it('réglage du foyer utilisé par défaut, `economy: false` le désactive', async () => {
    await owner.patch('/api/household', { settings: { economyMode: true } });
    try {
      const w0 = await week(W(2));
      const target = meal(w0, W(2), 'dinner').id;
      const byDefault: WeekDetail = (await generate(W(2), { mealIds: [target], useAi: false })).json();
      expect(byDefault.generationNotes).toContain('Mode économies');
      const off: WeekDetail = (await generate(W(2), { mealIds: [target], useAi: false, economy: false })).json();
      expect(off.generationNotes).not.toContain('Mode économies');
      expect((await generate(W(2), { economy: 'oui' })).statusCode).toBe(400);
    } finally {
      await owner.patch('/api/household', { settings: { economyMode: null } });
    }
  });

  it('Gemini reçoit les promotions et la consigne de minimiser le coût', async () => {
    const prompts: string[] = [];
    const fake = new FakeGemini().on('week.generate', (opts: GenerateJsonOptions<unknown>) => {
      const prompt = String(opts.parts);
      prompts.push(prompt);
      expect(opts.deadlineMs).toBe(WEEK_GEMINI_DEADLINE_MS);
      const code = /^- (R\d+) · Quiche aux lardons · /m.exec(prompt)?.[1];
      const meals = [...prompt.matchAll(/^- (\d{4}-\d{2}-\d{2}) \([^)]*\) slot=(\w+)/gm)].map((m) => ({
        date: m[1],
        slot: m[2],
        kind: 'recipe',
        recipeId: code,
        newRecipe: null,
        note: 'Profite de la promo sur les lardons.',
      }));
      return { meals, notes: 'Menu économique : les lardons sont en promotion.' };
    });
    setGemini(fake);
    try {
      const w0 = await week(W(3));
      const target = meal(w0, W(3), 'dinner').id;
      const eco: WeekDetail = (await generate(W(3), { mealIds: [target], economy: true, newRecipesMax: 0 })).json();
      expect(eco.generatedBy).toBe('gemini');
      expect(prompts[0]).toContain('# Mode économies (prioritaire)');
      expect(prompts[0]).toContain('# Promotions alimentaires de la semaine (1)');
      expect(prompts[0]).toMatch(/- LARDONS FUMES HERTA 200G\u00a0: 2,10\u00a0€ au lieu de 3\u00a0€ \(−30\u00a0%\), jusqu’au .+ — recettes R\d+/);
      expect(prompts[0]).toMatch(/Quiche aux lardons · .*en promo cette semaine\u00a0: −0,\d{2}\u00a0€\/portion \(lardons fumés\)/);
      expect(eco.generationNotes).toMatch(/^Menu économique : les lardons sont en promotion\. Mode économies\u00a0: 1 recette profite des promos/);

      await generate(W(3), { mealIds: [target], newRecipesMax: 0 });
      expect(prompts[1]).not.toContain('# Mode économies');
      expect(prompts[1]).not.toContain('# Promotions alimentaires');
      // Indication par recette même hors mode économies.
      expect(prompts[1]).toContain('en promo cette semaine');
    } finally {
      setGemini(createUnconfiguredGemini('test-model', 'test-image'));
    }
  });

  it('une promotion terminée avant la semaine planifiée ne compte pas', async () => {
    const setEnd = (days: number) =>
      ctx.db.exec(`UPDATE product_offers SET promo_end = $2::date + $3::int WHERE product_id = $1`, [products.lardonsHerta, TODAY, days]);
    await setEnd(3);
    try {
      const w0 = await week(W(16));
      const target = meal(w0, W(16), 'dinner').id;
      const eco: WeekDetail = (await generate(W(16), { mealIds: [target], useAi: false, economy: true })).json();
      expect(eco.generationNotes).toContain('Aucune de vos recettes ne profite des promotions de cette semaine');
    } finally {
      await setEnd(200);
    }
  });

  it('échéance Gemini dépassée (réponse trop lente) : repli heuristique dans les temps', async () => {
    let aborted = 0;
    const slowFetch = ((_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          aborted++;
          reject(new DOMException('Opération interrompue', 'AbortError'));
        });
      })) as typeof fetch;
    const slow = createRestGemini({ apiKey: 'cle-de-test', model: 'gemini-test', imageModel: 'gemini-image-test', fetchImpl: slowFetch, sleep: async () => undefined });
    const w0 = await week(W(4));
    const target = meal(w0, W(4), 'dinner').id;
    const started = Date.now();
    const res = await generateWeek(ctx.db, hid, owner.me.user.id, W(4), { mealIds: [target] }, { gemini: slow, geminiDeadlineMs: 250 });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(aborted).toBe(1);
    expect(res.generatedBy).toBe('heuristic');
    expect(res.generationNotes).toMatch(/^L’assistant IA n’a pas pu proposer de menu \(L'assistant IA met trop de temps à répondre\. Réessayez dans un instant\)/);
    expect(res.days.flatMap((d) => d.meals).find((m) => m.id === target)?.recipe).not.toBeNull();
  });
});

describe('changer un plat : « moins cher » tient compte des promotions', () => {
  it('la quiche (promotion déduite) passe devant le poulet', async () => {
    const w0 = await week(W(5));
    const m = meal(w0, W(5), 'dinner');
    await owner.patch(`/api/meals/${m.id}`, { recipeId: recipes.steak });
    const res = await owner.post(`/api/meals/${m.id}/swap`, { mode: 'cheaper' });
    expect(res.statusCode, res.body).toBe(200);
    const props: SwapProposal[] = res.json();
    expect(props.map((p) => p.recipe?.title)).toEqual(['Quiche aux lardons', 'Poulet au riz']);
    expect(props[0].reason).toMatch(/^1,\d{2}\u00a0€ la portion au lieu de 4,50\u00a0€, grâce aux promos \(lardons fumés\)\.$/);
    expect(props[1].reason).toBe('2,50\u00a0€ la portion au lieu de 4,50\u00a0€.');
  });
});

describe('« Replanifier ce repas » (PATCH /meals/:id { status: planned })', () => {
  it('rouvre un repas cuisiné ou non cuisiné ; tout autre statut est refusé', async () => {
    const w0 = await week(W(6));
    const m = meal(w0, W(6), 'dinner');
    await owner.patch(`/api/meals/${m.id}`, { recipeId: recipes.poulet });
    expect((await owner.post(`/api/meals/${m.id}/cooked`, { cooked: true })).json().status).toBe('cooked');
    const reopened: MealDto = (await owner.patch(`/api/meals/${m.id}`, { status: 'planned' })).json();
    expect(reopened).toMatchObject({ status: 'planned', cookedAt: null, recipe: { id: recipes.poulet } });

    const skip = await owner.post(`/api/meals/${m.id}/skip`, { action: 'cancel', reason: 'Pas faim', addToPantry: false });
    expect(skip.statusCode, skip.body).toBe(200);
    expect(skip.json().meal.status).toBe('skipped');
    // À planifier de nouveau, sans recette.
    const again: MealDto = (await owner.patch(`/api/meals/${m.id}`, { status: 'planned', recipeId: null })).json();
    expect(again).toMatchObject({ status: 'planned', skippedReason: null, skippedAction: null, recipe: null, title: 'À planifier' });

    // Un repas déjà prévu reste tel quel.
    const same = await owner.patch(`/api/meals/${m.id}`, { status: 'planned' });
    expect(same.statusCode).toBe(200);
    const bad = await owner.patch(`/api/meals/${m.id}`, { status: 'cooked' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.message).toContain('statut attendu : planned');
  });
});

// En dernier : épuise les quotas de la minute en cours pour une adresse.
describe('limites de débit', () => {
  it('génération : 5 par minute ; changement de plat : 20 par minute', async () => {
    const headers = { 'x-forwarded-for': '10.99.0.1' };
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await owner.request('POST', `/api/weeks/${W(7)}/generate`, { useAi: false }, headers)).statusCode);
    expect(codes.slice(0, 5).every((c) => c !== 429)).toBe(true);
    expect(codes[5]).toBe(429);
    const limited = await owner.request('POST', `/api/weeks/${W(7)}/generate`, { useAi: false }, headers);
    expect(limited.json().error).toMatchObject({ code: 'rate_limited' });
    // Autre adresse : non concernée.
    expect((await owner.request('POST', `/api/weeks/${W(7)}/generate`, { useAi: false }, { 'x-forwarded-for': '10.99.0.2' })).statusCode).not.toBe(429);

    const swap: number[] = [];
    const unknown = '00000000-0000-4000-8000-000000000000';
    for (let i = 0; i < 21; i++) swap.push((await owner.request('POST', `/api/meals/${unknown}/swap`, { mode: 'other' }, headers)).statusCode);
    expect(swap.slice(0, 20).every((c) => c === 404)).toBe(true);
    expect(swap[20]).toBe(429);
  });
});
