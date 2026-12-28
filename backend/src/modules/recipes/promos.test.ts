import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RecipeDraft } from '@shared/api-types';
import { addDays, todayParis } from '../../lib/dates';
import { createUnconfiguredGemini, FakeGemini, setGemini, type GenerateJsonOptions } from '../../services/gemini';
import { createTestContext, seedProducts, type TestClient, type TestContext } from '../../test/helpers';

/** Idées de recettes « avec les promos » (POST /recipes/suggest { usePromos }) et limites de débit des recettes. */

let ctx: TestContext;
let owner: TestClient;
const TODAY = todayParis();
const fake = new FakeGemini();

const draft = (title: string, ingredients: { name: string; quantity: number; unit?: string }[], assumptions?: string[]) => ({
  title,
  servings: 4,
  prepMinutes: 10,
  cookMinutes: 20,
  course: 'main',
  mealSlots: ['lunch', 'dinner'],
  ingredients,
  steps: [{ text: 'Cuisiner.' }],
  ...(assumptions ? { assumptions } : {}),
});

beforeAll(async () => {
  ctx = await createTestContext({ gemini: fake });
  owner = await ctx.signupOwner();
  const year = Number(TODAY.slice(0, 4));
  await owner.post('/api/persons', { name: 'Léa', birthYear: year - 9, sex: 'f', allergens: ['arachides'] });
  const [lardons, creme, cacahuete, chips] = await seedProducts(ctx.db, [
    { label: 'LARDONS FUMES HERTA 2X75G', priceCents: 150, packQty: 150, packUnit: 'g', rayon: 'charcuterie_traiteur' },
    { label: 'CR FRAICHE EPAISSE PRESIDENT 20CL', priceCents: 140, packQty: 200, packUnit: 'ml', rayon: 'cremerie' },
    { label: 'BEURRE DE CACAHUETE 350G', priceCents: 300, packQty: 350, packUnit: 'g', rayon: 'epicerie_salee' },
    { label: 'CHIPS NATURE 150G', priceCents: 100, packQty: 150, packUnit: 'g', rayon: 'aperitif' },
  ]);
  const promo = (id: number, kind: string, regular: number, price: number | null = null) =>
    ctx.db.exec(
      `UPDATE product_offers SET promo_kind = $2, promo_type = 'PROMO', promo_regular_cents = $3, promo_price_cents = $4,
              promo_start = $5, promo_end = $6 WHERE product_id = $1`,
      [id, kind, regular, price, addDays(TODAY, -1), addDays(TODAY, 6)],
    );
  await promo(lardons, 'price_cut', 225);
  await promo(creme, 'instant_discount', 140, 98);
  await promo(cacahuete, 'price_cut', 450);
  await promo(chips, 'price_cut', 200);
});
afterAll(() => ctx?.close());

describe('POST /recipes/suggest { usePromos }', () => {
  it('le prompt reçoit les promotions alimentaires actives (sans allergène du foyer) ; assumptions les cite', async () => {
    let prompt = '';
    fake.on('recipe.suggest', (opts: GenerateJsonOptions<unknown>) => {
      prompt = String(opts.parts);
      return {
        recipes: [
          draft('Pâtes aux lardons et à la crème', [
            { name: 'pâtes', quantity: 400, unit: 'g' },
            { name: 'lardons fumés', quantity: 150, unit: 'g' },
            { name: 'crème fraîche épaisse', quantity: 20, unit: 'cl' },
          ]),
          draft('Velouté de potiron', [{ name: 'potiron', quantity: 1000, unit: 'g' }, { name: 'oignon', quantity: 1 }], ['Promo sur les lardons en option.']),
        ],
      };
    });
    const res = await owner.post('/api/recipes/suggest', { count: 2, usePromos: true });
    expect(res.statusCode, res.body).toBe(200);
    expect(prompt).toContain('# Promotions alimentaires de la semaine (Leclerc)');
    expect(prompt).toMatch(/- LARDONS FUMES HERTA 2X75G\u00a0: 1,50\u00a0€ au lieu de 2,25\u00a0€ \(−33\u00a0%\), jusqu’au /);
    expect(prompt).toMatch(/- CR FRAICHE EPAISSE PRESIDENT 20CL\u00a0: 0,98\u00a0€ au lieu de 1,40\u00a0€ \(−30\u00a0%\)/);
    expect(prompt).not.toContain('CACAHUETE'); // allergie de Léa
    expect(prompt).not.toContain('CHIPS'); // apéritif : pas un ingrédient de cuisine
    expect(prompt).toContain('Chaque idée doit utiliser au moins un de ces produits en promotion');
    const drafts = res.json() as RecipeDraft[];
    expect(drafts[0].assumptions?.[0]).toBe(
      'Profite des promotions de la semaine\u00a0: lardons fumes herta 2x75g (−33\u00a0%), cr fraiche epaisse president 20cl (−30\u00a0%).',
    );
    // Gemini a déjà parlé des promotions : rien d'ajouté.
    expect(drafts[1].assumptions).toEqual(['Promo sur les lardons en option.']);
  });

  it('sans usePromos : pas de promotions dans le prompt ; usePromos invalide : 400', async () => {
    let prompt = '';
    fake.on('recipe.suggest', (opts: GenerateJsonOptions<unknown>) => {
      prompt = String(opts.parts);
      return { recipes: [draft('Gratin de chou-fleur', [{ name: 'chou-fleur', quantity: 1 }, { name: 'gruyère râpé', quantity: 100, unit: 'g' }])] };
    });
    expect((await owner.post('/api/recipes/suggest', { count: 1 })).statusCode).toBe(200);
    expect(prompt).not.toContain('Promotions alimentaires');
    expect((await owner.post('/api/recipes/suggest', { usePromos: 'oui' })).statusCode).toBe(400);
  });

  it('sans Gemini : 503 inchangé', async () => {
    setGemini(createUnconfiguredGemini('m', 'i'));
    try {
      const res = await owner.post('/api/recipes/suggest', { usePromos: true });
      expect(res.statusCode).toBe(503);
      expect(res.json().error.code).toBe('gemini_unavailable');
    } finally {
      setGemini(fake);
    }
  });
});

// En dernier : épuise les quotas de la minute en cours pour une adresse.
describe('limites de débit des recettes', () => {
  it('POST et PUT /recipes : 30 par minute ; suggest : 10 par minute', async () => {
    const headers = { 'x-forwarded-for': '10.98.0.1' };
    const codes: number[] = [];
    for (let i = 0; i < 31; i++) codes.push((await owner.request('POST', '/api/recipes', { title: '' }, headers)).statusCode);
    expect(codes.slice(0, 30).every((c) => c === 400)).toBe(true);
    expect(codes[30]).toBe(429);
    const unknown = '00000000-0000-4000-8000-000000000000';
    const put: number[] = [];
    for (let i = 0; i < 31; i++) put.push((await owner.request('PUT', `/api/recipes/${unknown}`, { title: '' }, headers)).statusCode);
    expect(put[29]).not.toBe(429);
    expect(put[30]).toBe(429);
    const suggest: number[] = [];
    for (let i = 0; i < 11; i++) suggest.push((await owner.request('POST', '/api/recipes/suggest', { count: 99 }, headers)).statusCode);
    expect(suggest.slice(0, 10).every((c) => c === 400)).toBe(true);
    expect(suggest[10]).toBe(429);
    // Lecture non limitée ; autre adresse non concernée.
    expect((await owner.request('GET', '/api/recipes', undefined, headers)).statusCode).toBe(200);
    expect((await owner.request('POST', '/api/recipes', { title: '' }, { 'x-forwarded-for': '10.98.0.2' })).statusCode).toBe(400);
  });
});
