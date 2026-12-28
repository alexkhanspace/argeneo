import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RecipeDetail, RecipeDraft, RecipeSummary } from '@shared/api-types';
import { createTestContext, seedProducts, type TestClient, type TestContext } from '../../test/helpers';
import { FakeGemini, createUnconfiguredGemini, setGemini, type GeminiPart, type GenerateJsonOptions } from '../../services/gemini';
import { geminiUnavailable } from '../../lib/errors';
import { flushRecipeBackgroundTasks } from './routes';
import { matchIngredientsWithGemini } from './matching';

let ctx: TestContext;
let owner: TestClient;
let hid: string;
const fake = new FakeGemini();
const P: Record<string, number> = {};

const gemDraft = {
  title: 'gratin de la grand-mère',
  emoji: '🥘',
  description: 'Pommes de terre, crème et lardons gratinés.',
  servings: 6,
  prepMinutes: 20,
  cookMinutes: 60,
  difficulty: 2,
  course: 'main',
  mealSlots: ['dinner'],
  tags: ['Four', 'hiver'],
  cuisine: 'française',
  steps: [
    { text: 'Préchauffer le four à 180 °C.', minutes: null },
    { text: 'Cuire une heure au four.', minutes: 60 },
  ],
  allergens: ['lait', 'pas-un-code'],
  dietFlags: ['porc'],
  nutritionPerServing: { kcal: 520, proteins: 18, carbs: 45, fat: 28 },
  ingredients: [
    { name: 'pommes de terre', quantity: 1.5, unit: 'kg', gramsPerPiece: null, optional: false, pantryStaple: false, note: null },
    { name: 'crème fraîche', quantity: '30', unit: 'centilitres', gramsPerPiece: null, optional: false, pantryStaple: false, note: null },
    { name: 'lardons', quantity: 200, unit: 'g', gramsPerPiece: null, optional: false, pantryStaple: false, note: null },
    { name: 'sel', quantity: null, unit: null, gramsPerPiece: null, optional: false, pantryStaple: true, note: null },
  ],
  assumptions: ['Quantité de crème estimée à 30 cl.'],
};

function textOf(parts: string | GeminiPart[]): string {
  return typeof parts === 'string' ? parts : parts.map((p) => p.text ?? '').join('\n');
}

beforeAll(async () => {
  ctx = await createTestContext({ gemini: fake });
  owner = await ctx.signupOwner();
  hid = owner.me.household.id;
  const ids = await seedProducts(ctx.db, [
    { label: 'PENNE RIGATE 500G', rayon: 'epicerie_salee', priceCents: 90, packQty: 500, packUnit: 'g' },
    { label: 'PENNE COMPLETES BIO 500G', rayon: 'epicerie_salee', priceCents: 160, packQty: 500, packUnit: 'g' },
    { label: 'LARDONS FUMES 200G', rayon: 'charcuterie_traiteur', priceCents: 200, packQty: 200, packUnit: 'g' },
  ]);
  ['penne', 'penneBio', 'lardons'].forEach((k, i) => (P[k] = ids[i]));
  await owner.post('/api/persons', { name: 'Léa Dupont', allergens: ['arachides'], diets: ['vegetarien'] });
  await owner.post('/api/persons', { name: 'Hugo', diets: ['vegetarien'] });
});

afterAll(async () => {
  await flushRecipeBackgroundTasks();
  await ctx?.close();
});

describe('POST /recipes/parse avec Gemini', () => {
  it('texte : brouillon normalisé, prompt précis', async () => {
    fake.on('recipe.parse', () => gemDraft);
    const res = await owner.post('/api/recipes/parse', { text: 'Le gratin de la grand-mère : pommes de terre, crème, lardons, une heure au four' });
    expect(res.statusCode, res.body).toBe(200);
    const d = res.json() as RecipeDraft;
    expect(d.title).toBe('Gratin de la grand-mère');
    expect(d.servings).toBe(6);
    expect(d.mealSlots).toEqual(['dinner']);
    expect(d.tags).toEqual(['four', 'hiver']);
    expect(d.ingredients.map((i) => [i.name, i.quantity, i.unit])).toEqual([
      ['pommes de terre', 1.5, 'kg'],
      ['crème fraîche', 30, 'cl'],
      ['lardons', 200, 'g'],
      ['sel', null, null],
    ]);
    expect(d.allergens).toEqual(['lait']);
    expect(d.dietFlags).toEqual(['porc', 'viande', 'laitier']);
    expect(d.nutritionPerServing).toEqual({ kcal: 520, proteins: 18, carbs: 45, fat: 28 });
    expect(d.assumptions).toEqual(['Quantité de crème estimée à 30 cl.']);
    expect(d.origin).toBe('family');

    const call = fake.calls.filter((c) => c.label === 'recipe.parse').at(-1)!.opts as GenerateJsonOptions<unknown>;
    expect(call.system).toMatch(/Si la quantité n'est pas dite, propose une quantité raisonnable/);
    expect(call.system).toMatch(/assumptions/);
    expect(textOf(call.parts)).toContain('grand-mère');
    expect((call.schema as { required: string[] }).required).toEqual(expect.arrayContaining(['title', 'ingredients', 'steps', 'allergens']));
  });

  it('audio multipart : transcription + dictée', async () => {
    let seenAudio: GeminiPart | undefined;
    fake.on('recipe.parse', (opts) => {
      seenAudio = (opts.parts as GeminiPart[]).find((p) => p.inlineData);
      return { ...gemDraft, transcript: 'Le gratin de la grand-mère…' };
    });
    const audio = Buffer.alloc(4000, 7);
    const res = await owner.upload('/api/recipes/parse', { files: [{ field: 'audio', filename: 'dictee.wav', mime: 'audio/x-wav', data: audio }] });
    expect(res.statusCode, res.body).toBe(200);
    const d = res.json() as RecipeDraft;
    expect(d.transcript).toBe('Le gratin de la grand-mère…');
    expect(d.sourceNote).toBe('Dictée au micro');
    expect(seenAudio?.inlineData?.mimeType).toBe('audio/wav');
    expect(Buffer.from(seenAudio!.inlineData!.data, 'base64').equals(audio)).toBe(true);
  });

  it('sortie inexploitable : la validation échoue (réessai côté client Gemini)', async () => {
    fake.on('recipe.parse', () => ({ title: '', ingredients: [] }));
    const res = await owner.upload('/api/recipes/parse', { files: [{ field: 'audio', filename: 'd.wav', mime: 'audio/wav', data: Buffer.alloc(100, 1) }] });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
  });

  it('texte : repli heuristique si Gemini échoue', async () => {
    fake.on('recipe.parse', () => {
      throw geminiUnavailable('Gemini est momentanément indisponible.');
    });
    const res = await owner.post('/api/recipes/parse', { text: 'Omelette\n6 œufs\nBattre et cuire 5 minutes.' });
    expect(res.statusCode).toBe(200);
    const d = res.json() as RecipeDraft;
    expect(d.title).toBe('Omelette');
    expect(d.assumptions?.[0]).toMatch(/n'a pas répondu/);
  });
});

describe('POST /recipes/suggest', () => {
  it('propose des idées adaptées, filtre allergènes et doublons', async () => {
    await owner.post('/api/recipes', { title: 'Risotto aux champignons', servings: 4, ingredients: [{ name: 'riz', quantity: 300, unit: 'g' }] });
    let prompt = '';
    fake.on('recipe.suggest', (opts) => {
      prompt = textOf(opts.parts);
      return {
        recipes: [
          { ...gemDraft, title: 'Curry de pois chiches', dietFlags: [], allergens: [], ingredients: [{ name: 'pois chiches', quantity: 400, unit: 'g' }, { name: 'lait de coco', quantity: 40, unit: 'cl' }] },
          { ...gemDraft, title: 'Poulet satay', ingredients: [{ name: 'poulet', quantity: 600, unit: 'g' }, { name: 'beurre de cacahuète', quantity: 3, unit: 'cas' }] },
          { ...gemDraft, title: 'Risotto aux champignons' },
          { ...gemDraft, title: 'Gratin de chou-fleur', dietFlags: [], allergens: [], ingredients: [{ name: 'chou-fleur', quantity: 1 }, { name: 'gruyère râpé', quantity: 100, unit: 'g' }] },
          { title: 'Sans étapes', ingredients: [{ name: 'riz' }] },
        ],
      };
    });
    const res = await owner.post('/api/recipes/suggest', { count: 4, instructions: 'plutôt végétarien' });
    expect(res.statusCode, res.body).toBe(200);
    const drafts = res.json() as RecipeDraft[];
    // satay : arachides (allergie de Léa) ; poulet : tout le foyer est végétarien ; risotto : déjà connu
    expect(drafts.map((d) => d.title)).toEqual(['Curry de pois chiches', 'Gratin de chou-fleur']);
    expect(drafts.every((d) => d.origin === 'gemini')).toBe(true);
    expect(drafts[1].allergens).toEqual(['lait']);
    expect(prompt).toContain('Léa');
    expect(prompt).not.toContain('Dupont');
    expect(prompt).not.toContain('@');
    expect(prompt).toContain('Risotto aux champignons');
    expect(prompt).toContain('plutôt végétarien');
    expect(prompt).toMatch(/exactement 4 recette/);
  });
});

describe('photos générées', () => {
  it('POST /recipes/:id/image/generate : prompt sans texte ni personne, 4:3, remplace l’ancienne', async () => {
    const r = (await owner.post('/api/recipes', { title: 'Tarte aux pommes', servings: 4, ingredients: [{ name: 'pommes', quantity: 5 }, { name: 'pâte brisée', quantity: 1 }] })).json() as RecipeDetail;
    const res = await owner.post(`/api/recipes/${r.id}/image/generate`, {});
    expect(res.statusCode, res.body).toBe(200);
    const s = res.json() as RecipeSummary;
    expect(s.imageUrl).toMatch(/^\/api\/media\/recipes\/.+\.png$/);
    expect(s.imageSource).toBe('generated');
    const file = path.join(ctx.config.mediaDir, s.imageUrl!.replace('/api/media/', ''));
    expect(fs.existsSync(file)).toBe(true);
    const call = fake.calls.filter((c) => c.label === 'recipe.image').at(-1)!.opts as { prompt: string; aspectRatio: string };
    expect(call.aspectRatio).toBe('4:3');
    expect(call.prompt).toContain('Photo culinaire appétissante de « Tarte aux pommes »');
    expect(call.prompt).toMatch(/lumière naturelle/);
    expect(call.prompt).toMatch(/style magazine/);
    expect(call.prompt).toMatch(/Sans texte, sans logo, sans personne/);
    expect(call.prompt).toContain('pommes');

    const again = (await owner.post(`/api/recipes/${r.id}/image/generate`, {})).json() as RecipeSummary;
    expect(again.imageUrl).not.toBe(s.imageUrl);
    expect(fs.existsSync(file)).toBe(false);
  });

  it('photo automatique des nouvelles recettes si le réglage est actif', async () => {
    const patch = await owner.patch('/api/household', { settings: { autoRecipeImages: true } });
    expect(patch.statusCode, patch.body).toBe(200);
    const r = (await owner.post('/api/recipes', { title: 'Soupe à l’oignon', servings: 4, ingredients: [{ name: 'oignons', quantity: 6 }] })).json() as RecipeDetail;
    await flushRecipeBackgroundTasks();
    const s = (await owner.get(`/api/recipes/${r.id}`)).json() as RecipeDetail;
    expect(s.imageSource).toBe('generated');
    expect(s.imageUrl).not.toBeNull();
    await owner.patch('/api/household', { settings: { autoRecipeImages: null } });
  });
});

describe('rapprochements par Gemini', () => {
  it('choisit parmi les candidats (lien « gemini »), ou aucun', async () => {
    let prompt = '';
    fake.on('ingredients.match', (opts) => {
      prompt = textOf(opts.parts);
      return {
        matches: [
          { ingredientKey: 'penne', productId: P.penneBio },
          { ingredientKey: 'lardon', productId: null },
          { ingredientKey: 'inconnu', productId: 1 },
        ],
      };
    });
    const r = (await owner.post('/api/recipes', { title: 'Penne aux lardons', servings: 4, ingredients: [{ name: 'penne', quantity: 400, unit: 'g' }, { name: 'lardons', quantity: 200, unit: 'g' }] })).json() as RecipeDetail;
    expect(r.ingredients.find((i) => i.ingredientKey === 'lardon')?.product?.id).toBe(P.lardons); // lien auto immédiat
    await flushRecipeBackgroundTasks();
    expect(prompt).toContain('Ingrédient « penne »');
    expect(prompt).toContain(`id ${P.penneBio}`);
    const links = await ctx.db.many<{ ingredient_key: string; product_id: number; source: string; confirmed: boolean }>(
      'SELECT ingredient_key, product_id, source, confirmed FROM ingredient_product_links WHERE household_id = $1 ORDER BY ingredient_key',
      [hid],
    );
    expect(links.find((l) => l.ingredient_key === 'penne')).toMatchObject({ product_id: P.penneBio, source: 'gemini', confirmed: false });
    expect(links.find((l) => l.ingredient_key === 'lardon')).toBeUndefined();
    const miss = await ctx.db.maybeOne("SELECT 1 FROM ingredient_match_misses WHERE household_id = $1 AND ingredient_key = 'lardon'", [hid]);
    expect(miss).not.toBeNull();
    const d = (await owner.get(`/api/recipes/${r.id}`)).json() as RecipeDetail;
    expect(d.ingredients.find((i) => i.ingredientKey === 'penne')?.product?.id).toBe(P.penneBio);
    expect(d.ingredients.find((i) => i.ingredientKey === 'lardon')?.product).toBeNull();

    // Un lien confirmé par le foyer n'est jamais soumis à Gemini
    await owner.put('/api/ingredients/links/penne', { productId: P.penne });
    const before = fake.calls.filter((c) => c.label === 'ingredients.match').length;
    const res = await matchIngredientsWithGemini(ctx.db, hid, ['penne']);
    expect(res).toEqual({ matched: 0, cleared: 0, asked: 0 });
    expect(fake.calls.filter((c) => c.label === 'ingredients.match').length).toBe(before);
  });

  it('sans Gemini configuré : aucun appel, aucune erreur', async () => {
    setGemini(createUnconfiguredGemini('m', 'i'));
    try {
      expect(await matchIngredientsWithGemini(ctx.db, hid, ['penne', 'lardon'])).toEqual({ matched: 0, cleared: 0, asked: 0 });
      const res = await owner.post('/api/recipes/suggest', {});
      expect(res.statusCode).toBe(503);
    } finally {
      setGemini(fake);
    }
  });
});
