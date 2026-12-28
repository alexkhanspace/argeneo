import { describe, expect, it } from 'vitest';
import type { PlannerRecipe, PlannerSlot } from './heuristic';
import { isRushed, reviewGeminiPlan } from './planner';
import { parseWeekResponse, type GeminiWeekPlan } from './prompts';

function recipe(id: string, over: Partial<PlannerRecipe> = {}): PlannerRecipe {
  return {
    id,
    title: `Recette ${id}`,
    course: 'main',
    mealSlots: ['lunch', 'dinner'],
    tags: [],
    allergens: [],
    dietFlags: [],
    totalMinutes: 30,
    costPerServingCents: 200,
    frequency: null,
    isFavorite: false,
    avgRating: null,
    lastCookedAt: null,
    timesCooked: 0,
    ingredientKeys: [],
    ...over,
  };
}

const slot = (mealId: string, date: string, s: PlannerSlot['slot'], over: Partial<PlannerSlot> = {}): PlannerSlot => ({
  mealId,
  date,
  slot: s,
  exclusions: { allergens: [], flags: [] },
  presentCount: 2,
  servings: 2,
  maxMinutes: 45,
  ...over,
});

const recipes = [
  recipe('r-pates', { title: 'Pâtes au pesto' }),
  recipe('r-satay', { title: 'Poulet satay', allergens: ['arachides'], dietFlags: ['volaille', 'viande'] }),
  recipe('r-roti', { title: 'Poulet rôti', totalMinutes: 90, dietFlags: ['volaille', 'viande'] }),
  recipe('r-tarte', { title: 'Tarte aux pommes', course: 'dessert' }),
];
const byId = new Map(recipes.map((r) => [r.id, r]));
const codes = new Map([
  ['R1', 'r-pates'],
  ['R2', 'r-satay'],
  ['R3', 'r-roti'],
  ['R4', 'r-tarte'],
]);

const draft = {
  title: 'Tajine de légumes',
  servings: 4,
  course: 'main',
  mealSlots: ['lunch', 'dinner'],
  ingredients: [
    { name: 'pois chiches', quantity: 400, unit: 'g' },
    { name: 'carottes', quantity: 4 },
  ],
  steps: [{ text: 'Mijoter.' }],
};

function plan(meals: GeminiWeekPlan['meals']): GeminiWeekPlan {
  return { meals, notes: 'ok' };
}

describe('validation des propositions Gemini', () => {
  it('accepte une recette du foyer par code, par identifiant ou par titre exact', () => {
    const slots = [slot('a', '2027-01-04', 'lunch'), slot('b', '2027-01-04', 'dinner'), slot('c', '2027-01-05', 'dinner')];
    const r = reviewGeminiPlan(
      plan([
        { date: '2027-01-04', slot: 'lunch', kind: 'recipe', recipeId: 'r1', newRecipe: null, note: 'Rapide.' },
        { date: '2027-01-04', slot: 'dinner', kind: 'recipe', recipeId: 'r-roti', newRecipe: null, note: null },
        { date: '2027-01-05', slot: 'dinner', kind: 'recipe', recipeId: 'Poulet satay', newRecipe: null, note: null },
      ]),
      { slots, fixed: [], recipesById: byId, codes, newRecipesMax: 0 },
    );
    expect(r.accepted.map((a) => [a.mealId, a.recipeId, a.note])).toEqual([
      ['a', 'r-pates', 'Rapide.'],
      ['b', 'r-roti', null],
      ['c', 'r-satay', null],
    ]);
    expect(r.rejectedMealIds).toEqual([]);
  });

  it('refuse allergène, doublon, plat inadapté, recette inconnue et repas oublié', () => {
    const slots = [
      slot('a', '2027-01-04', 'lunch', { exclusions: { allergens: ['arachides'], flags: [] } }),
      slot('b', '2027-01-04', 'dinner'),
      slot('c', '2027-01-05', 'lunch'),
      slot('d', '2027-01-05', 'dinner'),
      slot('e', '2027-01-06', 'dinner'),
    ];
    const r = reviewGeminiPlan(
      plan([
        { date: '2027-01-04', slot: 'lunch', kind: 'recipe', recipeId: 'R2', newRecipe: null, note: null },
        { date: '2027-01-04', slot: 'dinner', kind: 'recipe', recipeId: 'R1', newRecipe: null, note: null },
        { date: '2027-01-05', slot: 'lunch', kind: 'recipe', recipeId: 'R1', newRecipe: null, note: null },
        { date: '2027-01-05', slot: 'dinner', kind: 'recipe', recipeId: 'R4', newRecipe: null, note: null },
        { date: '2027-01-07', slot: 'dinner', kind: 'recipe', recipeId: 'R9', newRecipe: null, note: null },
      ]),
      { slots, fixed: [{ mealId: 'x', date: '2027-01-03', slot: 'dinner', kind: 'recipe', recipeId: 'r-roti' }], recipesById: byId, codes, newRecipesMax: 0 },
    );
    expect(r.accepted.map((a) => a.mealId)).toEqual(['b']);
    expect(r.rejectedMealIds).toEqual(['a', 'c', 'd', 'e']);
    expect(r.reasons).toEqual(['allergène ou régime d’un présent', 'recette en double', 'plat inadapté au repas', 'repas oublié']);
  });

  it('un repas conservé de la semaine compte pour les doublons', () => {
    const r = reviewGeminiPlan(plan([{ date: '2027-01-04', slot: 'lunch', kind: 'recipe', recipeId: 'R3', newRecipe: null, note: null }]), {
      slots: [slot('a', '2027-01-04', 'lunch')],
      fixed: [{ mealId: 'x', date: '2027-01-06', slot: 'dinner', kind: 'recipe', recipeId: 'r-roti' }],
      recipesById: byId,
      codes,
      newRecipesMax: 0,
    });
    expect(r.rejectedMealIds).toEqual(['a']);
  });

  it('nouvelles recettes : limite, compatibilité, titre déjà connu', () => {
    const slots = [slot('a', '2027-01-04', 'lunch'), slot('b', '2027-01-04', 'dinner'), slot('c', '2027-01-05', 'lunch', { exclusions: { allergens: [], flags: [] } })];
    const r = reviewGeminiPlan(
      plan([
        { date: '2027-01-04', slot: 'lunch', kind: 'recipe', recipeId: null, newRecipe: draft, note: null },
        { date: '2027-01-04', slot: 'dinner', kind: 'recipe', recipeId: null, newRecipe: { ...draft, title: 'Autre plat' }, note: null },
        { date: '2027-01-05', slot: 'lunch', kind: 'recipe', recipeId: null, newRecipe: { ...draft, title: 'pâtes au PESTO' }, note: null },
      ]),
      { slots, fixed: [], recipesById: byId, codes, newRecipesMax: 1 },
    );
    expect(r.newDrafts.map((d) => d.title)).toEqual(['Tajine de légumes']);
    expect(r.accepted.find((a) => a.mealId === 'a')).toMatchObject({ recipeId: null, newDraftIndex: 0 });
    expect(r.accepted.find((a) => a.mealId === 'c')).toMatchObject({ recipeId: 'r-pates', newDraftIndex: null });
    expect(r.rejectedMealIds).toEqual(['b']);
    expect(r.reasons).toEqual(['trop de nouvelles recettes']);

    // Allergène déduit des ingrédients (beurre de cacahuète -> arachides).
    const peanut = reviewGeminiPlan(
      plan([{ date: '2027-01-04', slot: 'lunch', kind: 'recipe', recipeId: null, newRecipe: { ...draft, title: 'Nouilles', ingredients: [...draft.ingredients, { name: 'beurre de cacahuète', quantity: 50, unit: 'g' }] }, note: null }]),
      { slots: [slot('a', '2027-01-04', 'lunch', { exclusions: { allergens: ['arachides'], flags: [] } })], fixed: [], recipesById: byId, codes, newRecipesMax: 2 },
    );
    expect(peanut.rejectedMealIds).toEqual(['a']);
    expect(peanut.newDrafts).toEqual([]);
  });

  it('personne présente : repas libre même si Gemini propose une recette', () => {
    const r = reviewGeminiPlan(plan([{ date: '2027-01-04', slot: 'dinner', kind: 'recipe', recipeId: 'R1', newRecipe: null, note: null }]), {
      slots: [slot('a', '2027-01-04', 'dinner', { presentCount: 0, servings: 0 })],
      fixed: [],
      recipesById: byId,
      codes,
      newRecipesMax: 0,
    });
    expect(r.accepted).toEqual([{ mealId: 'a', kind: 'free', recipeId: null, newDraftIndex: null, leftoversOfMealId: null, note: 'Personne à la maison.' }]);
  });

  it('restes : seulement après un dîner planifié la veille', () => {
    const slots = [slot('d', '2027-01-04', 'dinner'), slot('l', '2027-01-05', 'lunch'), slot('l2', '2027-01-07', 'lunch')];
    const r = reviewGeminiPlan(
      plan([
        { date: '2027-01-04', slot: 'dinner', kind: 'recipe', recipeId: 'R3', newRecipe: null, note: null },
        { date: '2027-01-05', slot: 'lunch', kind: 'leftovers', recipeId: null, newRecipe: null, note: 'Restes du poulet.' },
        { date: '2027-01-07', slot: 'lunch', kind: 'leftovers', recipeId: null, newRecipe: null, note: null },
      ]),
      { slots, fixed: [], recipesById: byId, codes, newRecipesMax: 0 },
    );
    expect(r.accepted.find((a) => a.mealId === 'l')).toMatchObject({ kind: 'leftovers', leftoversOfMealId: 'd' });
    expect(r.rejectedMealIds).toEqual(['l2']);
  });

  it('« à l’extérieur » ou « libre » : seulement avec des consignes (ou personne / petit-déjeuner)', () => {
    const slots = [slot('a', '2027-01-04', 'dinner'), slot('b', '2027-01-05', 'dinner', { presentCount: 0 }), slot('c', '2027-01-06', 'breakfast'), slot('d', '2027-01-06', 'dinner')];
    const meals: GeminiWeekPlan['meals'] = [
      { date: '2027-01-04', slot: 'dinner', kind: 'out', recipeId: null, newRecipe: null, note: 'Pizzeria' },
      { date: '2027-01-05', slot: 'dinner', kind: 'free', recipeId: null, newRecipe: null, note: null },
      { date: '2027-01-06', slot: 'breakfast', kind: 'free', recipeId: null, newRecipe: null, note: null },
      { date: '2027-01-06', slot: 'dinner', kind: 'free', recipeId: null, newRecipe: null, note: null },
    ];
    const strict = reviewGeminiPlan(plan(meals), { slots, fixed: [], recipesById: byId, codes, newRecipesMax: 0 });
    expect(strict.accepted.map((a) => a.mealId)).toEqual(['b', 'c']);
    expect(strict.accepted[0]).toMatchObject({ kind: 'free', note: 'Personne à la maison.' });
    expect(strict.rejectedMealIds).toEqual(['a', 'd']);
    const withInstructions = reviewGeminiPlan(plan(meals), { slots, fixed: [], recipesById: byId, codes, newRecipesMax: 0, allowOutOrFree: true });
    expect(withInstructions.rejectedMealIds).toEqual([]);
  });
});

describe('lecture de la réponse « week.generate »', () => {
  it('ignore les repas mal formés, garde les autres', () => {
    const p = parseWeekResponse({
      meals: [
        { date: '2027-01-04', slot: 'dinner', kind: 'recipe', recipeId: 'R1', note: '  Rapide  ' },
        { date: '04/01/2027', slot: 'dinner', kind: 'recipe', recipeId: 'R2' },
        { date: '2027-01-05', slot: 'goûter', kind: 'recipe', recipeId: 'R2' },
        { date: '2027-01-05', slot: 'lunch', recipeId: 'R3' },
        'n’importe quoi',
      ],
      notes: 'Bonne semaine',
    });
    expect(p.meals).toEqual([
      { date: '2027-01-04', slot: 'dinner', kind: 'recipe', recipeId: 'R1', newRecipe: null, note: 'Rapide' },
      { date: '2027-01-05', slot: 'lunch', kind: 'recipe', recipeId: 'R3', newRecipe: null, note: null },
    ]);
    expect(p.notes).toBe('Bonne semaine');
  });

  it('lève une erreur si la structure est inexploitable (réessai de Gemini)', () => {
    expect(() => parseWeekResponse(null)).toThrow();
    expect(() => parseWeekResponse({ notes: 'x' })).toThrow('meals');
    expect(() => parseWeekResponse({ meals: [{ date: 'x' }] })).toThrow('aucun repas');
  });
});

describe('jours souvent sautés', () => {
  it('au moins 3 repas prévus et 30 % non cuisinés', () => {
    const stats = [
      { isoWeekday: 3, slot: 'dinner' as const, planned: 5, skipped: 2 },
      { isoWeekday: 4, slot: 'dinner' as const, planned: 2, skipped: 2 },
    ];
    expect(isRushed(stats, '2027-01-06', 'dinner')).toBe(true); // mercredi
    expect(isRushed(stats, '2027-01-06', 'lunch')).toBe(false);
    expect(isRushed(stats, '2027-01-07', 'dinner')).toBe(false); // trop peu de repas
  });
});
