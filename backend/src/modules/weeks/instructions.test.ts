import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MealDto, PersonDto, RecipeSummary, SwapProposal, WeekDetail } from '@shared/api-types';
import type { GenerateJsonOptions } from '../../services/gemini';
import { createUnconfiguredGemini, FakeGemini, setGemini } from '../../services/gemini';
import { createTestContext, type TestClient, type TestContext } from '../../test/helpers';
import { addDays, mondayOf, todayParis } from '../../lib/dates';
import { createStarterPack } from '../recipes/starter';
import { flushWeekBackgroundTasks } from './planner';

/**
 * Consignes de planning de bout en bout (HTTP + base) : pack de démarrage (16 recettes, dont 7
 * avec viande), 4 personnes, génération sans IA puis avec un FakeGemini qui ignore les consignes,
 * changement de plat avec des consignes permanentes.
 */

let ctx: TestContext;
let owner: TestClient;
let margaux: PersonDto;
let recipes: RecipeSummary[] = [];

const TODAY = todayParis();
const W = (n: number) => addDays(mondayOf(TODAY), 7 * n);
const MEAT = ['viande', 'porc', 'boeuf', 'volaille', 'agneau'];
const hasMeat = (r: { dietFlags: string[] } | null | undefined) => !!r && r.dietFlags.some((f) => MEAT.includes(f));

let ip = 0;
function generate(start: string, body: unknown) {
  ip++;
  return owner.request('POST', `/api/weeks/${start}/generate`, body, { 'x-forwarded-for': `10.90.${Math.floor(ip / 250)}.${ip % 250}` });
}
const meals = (w: WeekDetail): MealDto[] => w.days.flatMap((d) => d.meals);
const mealAt = (w: WeekDetail, date: string, slot: 'lunch' | 'dinner') => meals(w).find((m) => m.date === date && m.slot === slot) as MealDto;

function promptInfo(opts: GenerateJsonOptions<unknown>) {
  const prompt = String(opts.parts);
  const codes = new Map<string, string>();
  for (const m of prompt.matchAll(/^- (R\d+) · (.+?) · /gm)) codes.set(m[2], m[1]);
  const toFill = [...prompt.matchAll(/^- (\d{4}-\d{2}-\d{2}) \([^)]*\) slot=(\w+)/gm)].map((m) => ({ date: m[1], slot: m[2] }));
  return { prompt, codes, toFill };
}

beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ctx.signupOwner();
  const year = Number(TODAY.slice(0, 4));
  for (const p of [
    { name: 'Alex', birthYear: year - 38, sex: 'm' },
    { name: 'Margaux', birthYear: year - 36, sex: 'f' },
    { name: 'Léo', birthYear: year - 10, sex: 'm' },
    { name: 'Jade', birthYear: year - 7, sex: 'f' },
  ]) {
    const res = await owner.post('/api/persons', p);
    expect(res.statusCode).toBe(200);
    if (p.name === 'Margaux') margaux = res.json();
  }
  const pack = await createStarterPack(ctx.db, owner.me.household.id, owner.me.user.id);
  recipes = pack.recipes;
  expect(recipes.filter(hasMeat)).toHaveLength(7);
  setGemini(createUnconfiguredGemini('test-model', 'test-image'));
});

afterAll(async () => {
  await flushWeekBackgroundTasks();
  setGemini(createUnconfiguredGemini('test-model', 'test-image'));
  await ctx.close();
});

describe('consignes — planificateur sans IA', () => {
  it('« Viande à chaque repas » : 14 repas sur 14 avec viande, répétitions expliquées', async () => {
    const res = await generate(W(1), { instructions: 'Viande à chaque repas', useAi: false });
    expect(res.statusCode).toBe(200);
    const w: WeekDetail = res.json();
    const all = meals(w);
    expect(all).toHaveLength(14);
    for (const m of all) expect(hasMeat(m.recipe), `${m.date} ${m.slot} : ${m.recipe?.title}`).toBe(true);
    expect(w.understoodInstructions).toEqual(['viande à chaque repas']);
    expect(w.ignoredInstructions).toEqual([]);
    expect(w.generationNotes).toContain('Consignes comprises\u00a0: viande à chaque repas.');
    expect(w.generationNotes).toContain('7 recettes avec viande pour 14 repas');
    expect(w.generationNotes).toContain('ajoutez des recettes avec viande pour plus de variété');
    // Jamais la même recette deux jours de suite.
    const byRecipe = new Map<string, string[]>();
    for (const m of all) byRecipe.set(m.recipe?.id as string, [...(byRecipe.get(m.recipe?.id as string) ?? []), m.date]);
    for (const ds of byRecipe.values()) for (let i = 1; i < ds.length; i++) expect(Math.abs(Date.parse(ds[i]) - Date.parse(ds[i - 1]))).toBeGreaterThan(86_400_000);
    // Les notes de repas expliquent les plats répétés.
    expect(all.filter((m) => m.note?.includes('plat servi une deuxième fois'))).toHaveLength(7);
    // Relue depuis la base : les notes restent.
    const again: WeekDetail = (await owner.get(`/api/weeks/${W(1)}`)).json();
    expect(again.generationNotes).toBe(w.generationNotes);
  });

  it('« poisson le vendredi, végétarien le lundi, rien de long mercredi » ; non compris rendu', async () => {
    const res = await generate(W(2), { instructions: 'Poisson le vendredi, végétarien le lundi, rien de long mercredi, blabla truc', useAi: false });
    expect(res.statusCode).toBe(200);
    const w: WeekDetail = res.json();
    const mon = W(2);
    const wed = addDays(mon, 2);
    const fri = addDays(mon, 4);
    for (const slot of ['lunch', 'dinner'] as const) {
      const m = mealAt(w, mon, slot);
      expect(m.recipe?.dietFlags.some((f) => [...MEAT, 'poisson', 'fruits_de_mer'].includes(f)), m.recipe?.title).toBe(false);
      expect(mealAt(w, wed, slot).recipe?.totalMinutes ?? 999).toBeLessThanOrEqual(30);
    }
    expect([mealAt(w, fri, 'lunch'), mealAt(w, fri, 'dinner')].some((m) => m.recipe?.dietFlags.includes('poisson'))).toBe(true);
    expect(w.understoodInstructions).toEqual(['poisson le vendredi', 'végétarien le lundi', 'rapide le mercredi']);
    expect(w.ignoredInstructions).toEqual(['blabla truc']);
    expect(w.generationNotes).toContain('Consigne non comprise\u00a0: «\u00a0blabla truc\u00a0»');
  });

  it('« raclette samedi soir » sans recette : plat noté tel quel ; « petit budget » : mode économies', async () => {
    const res = await generate(W(3), { instructions: 'raclette samedi soir, petit budget', useAi: false });
    const w: WeekDetail = res.json();
    const sat = mealAt(w, addDays(W(3), 5), 'dinner');
    expect(sat).toMatchObject({ kind: 'recipe', recipe: null, titleOverride: 'Raclette', title: 'Raclette' });
    expect(w.generationNotes).toContain('Mode économies');
    expect(w.understoodInstructions).toEqual(['raclette samedi soir', 'petit budget (mode économies)']);
  });

  it('consigne permanente pour une personne : « pas de poisson pour Margaux » (quand elle est là)', async () => {
    await owner.patch('/api/household', { settings: { plannerInstructions: 'Pas de poisson pour Margaux.' } });
    // Margaux absente le mardi soir : c'est le seul repas où le poisson reste possible.
    const tue = addDays(W(4), 1);
    await owner.post('/api/absences', { personIds: [margaux.id], startDate: tue, endDate: tue, slots: ['dinner'] });
    const w: WeekDetail = (await generate(W(4), { instructions: 'poisson une fois', useAi: false })).json();
    for (const m of meals(w)) {
      if (m.presentPersonIds.includes(margaux.id)) expect(m.recipe?.dietFlags.includes('poisson'), `${m.date} ${m.slot}`).toBe(false);
    }
    expect(mealAt(w, tue, 'dinner').recipe?.dietFlags).toContain('poisson');
    expect(w.understoodInstructions).toEqual(['poisson une fois', 'pas de poisson (quand Margaux est là)']);
    await owner.patch('/api/household', { settings: { plannerInstructions: '' } });
  });
});

describe('consignes — avec Gemini (FakeGemini)', () => {
  it('Gemini ignore « viande à chaque repas » : repas non conformes recalculés, prompt enrichi', async () => {
    const veg = recipes.filter((r) => !hasMeat(r) && ['main', 'soup', 'salad'].includes(r.course)).map((r) => r.title);
    const fake = new FakeGemini().on('week.generate', (opts) => {
      const { codes, toFill } = promptInfo(opts);
      // Propose des plats sans viande (consigne ignorée), puis des recettes avec viande.
      const meat = recipes.filter(hasMeat).map((r) => r.title);
      const order = [...veg, ...meat];
      return {
        meals: toFill.map((m, i) => ({ date: m.date, slot: m.slot, kind: 'recipe', recipeId: codes.get(order[i % order.length]) ?? null, newRecipe: null, note: null })),
        notes: 'Une semaine variée.',
      };
    });
    setGemini(fake);
    const res = await generate(W(5), { instructions: 'Viande à chaque repas', newRecipesMax: 0 });
    expect(res.statusCode).toBe(200);
    const w: WeekDetail = res.json();
    expect(w.generatedBy).toBe('gemini');
    for (const m of meals(w)) expect(hasMeat(m.recipe), `${m.date} ${m.slot} : ${m.recipe?.title}`).toBe(true);
    expect(w.generationNotes).toMatch(/^Une semaine variée\. \d+ propositions de l’assistant ont été remplacées automatiquement \(consigne non respectée ×\d+\)\./);
    expect(w.generationNotes).toContain('Consignes comprises\u00a0: viande à chaque repas.');
    const call = fake.calls.find((c) => c.label === 'week.generate');
    const prompt = String((call?.opts as GenerateJsonOptions<unknown>).parts);
    expect(prompt).toContain('# Consignes à respecter strictement');
    expect(prompt).toContain('- viande à chaque repas');
    expect(prompt).toMatch(/slot=dinner\u00a0: .*consignes\u00a0: viande obligatoire/);
    setGemini(createUnconfiguredGemini('test-model', 'test-image'));
  });

  it('Gemini oublie « poisson le vendredi » : un repas du vendredi est recalculé avec du poisson', async () => {
    const fake = new FakeGemini().on('week.generate', (opts) => {
      const { codes, toFill } = promptInfo(opts);
      const noFish = recipes.filter((r) => !r.dietFlags.includes('poisson') && ['main', 'soup', 'salad'].includes(r.course)).map((r) => r.title);
      return {
        meals: toFill.map((m, i) => ({ date: m.date, slot: m.slot, kind: 'recipe', recipeId: codes.get(noFish[i % noFish.length]) ?? null, newRecipe: null, note: null })),
        notes: 'Menu équilibré.',
      };
    });
    setGemini(fake);
    const w: WeekDetail = (await generate(W(6), { instructions: 'poisson le vendredi', newRecipesMax: 0 })).json();
    const fri = addDays(W(6), 4);
    expect([mealAt(w, fri, 'lunch'), mealAt(w, fri, 'dinner')].some((m) => m.recipe?.dietFlags.includes('poisson'))).toBe(true);
    expect(w.generationNotes).toContain('consigne non respectée');
    setGemini(createUnconfiguredGemini('test-model', 'test-image'));
  });
});

describe('consignes — changer un plat', () => {
  it('le changement de plat respecte les consignes permanentes et celles de la semaine', async () => {
    await owner.patch('/api/household', { settings: { plannerInstructions: 'Pas de porc.' } });
    const w: WeekDetail = (await generate(W(7), { instructions: 'Viande à chaque repas', useAi: false })).json();
    for (const m of meals(w)) {
      expect(m.recipe?.dietFlags.includes('porc')).toBe(false);
      expect(hasMeat(m.recipe)).toBe(true);
    }
    const target = meals(w)[3];
    for (const mode of ['other', 'faster', 'cheaper', 'healthier'] as const) {
      const res = await owner.post(`/api/meals/${target.id}/swap`, { mode });
      expect(res.statusCode).toBe(200);
      const props: SwapProposal[] = res.json();
      expect(props.length).toBeGreaterThanOrEqual(2);
      for (const p of props) expect(p.recipe?.dietFlags.includes('porc'), `${mode} : ${p.recipe?.title}`).toBe(false);
      // Recettes avec viande d'abord (consigne de la semaine).
      expect(hasMeat(props[0].recipe), `${mode} : ${props[0].recipe?.title}`).toBe(true);
    }
    await owner.patch('/api/household', { settings: { plannerInstructions: '' } });
  });
});
