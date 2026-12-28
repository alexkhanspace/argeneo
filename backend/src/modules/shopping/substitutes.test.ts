import { describe, expect, it } from 'vitest';
import { buildSubstitutePrompt, heuristicSubstitutes, parseSubstituteResponse, rankOtherRecipes, usageFor, type OtherRecipeCandidate } from './substitutes';

const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');
const NONE = { allergens: [], flags: [] };

describe('heuristicSubstitutes', () => {
  it('propose les remplacements courants de la crème fraîche', () => {
    const out = heuristicSubstitutes('creme fraiche', { label: 'crème fraîche' });
    expect(out).toHaveLength(3);
    expect(out[0]).toMatch(/^Yaourt grec, même quantité/);
    expect(out.some((s) => s.startsWith('¾ de lait et ¼ de beurre'))).toBe(true);
    expect(out.every((s) => s.endsWith('.'))).toBe(true);
  });

  it('écarte les remplacements incompatibles (sans lactose, sans porc)', () => {
    const lactose = heuristicSubstitutes('creme fraiche', { label: 'crème fraîche', exclusions: { allergens: ['lait'], flags: ['laitier'] } });
    expect(lactose).toHaveLength(1);
    expect(plain(lactose[0])).toBe('Pas de remplacement évident pour crème fraîche : faites sans si c’est un ingrédient secondaire, ou choisissez un autre plat ci-dessous.');
    const porc = heuristicSubstitutes('lardon', { exclusions: { allergens: [], flags: ['porc'] } });
    expect(porc).toEqual(['Champignons poêlés avec une pincée de paprika fumé (sans viande).']);
    const creme = heuristicSubstitutes('creme liquide', { exclusions: { allergens: [], flags: ['laitier'] } });
    expect(creme).toEqual(['Lait de coco, pour un plat épicé ou un curry.']);
  });

  it('adapte le remplacement des œufs à l’usage', () => {
    const baking = heuristicSubstitutes('oeuf', { usage: 'baking' });
    expect(baking[0]).toMatch(/compote de pommes/);
    expect(baking.every((s) => !/paner|lier/.test(s))).toBe(true);
    const cooking = heuristicSubstitutes('oeuf', { usage: 'cooking' });
    expect(cooking[0]).toMatch(/^Pour lier/);
    expect(heuristicSubstitutes('beurre', { usage: 'baking' }).some((s) => /compote/i.test(s))).toBe(true);
    expect(heuristicSubstitutes('beurre', { usage: 'cooking' }).some((s) => /compote/i.test(s))).toBe(false);
  });

  it('signale un ingrédient facultatif et gère l’inconnu', () => {
    const opt = heuristicSubstitutes('parmesan', { optionalInRecipe: true, label: 'Parmesan' });
    expect(plain(opt[0])).toBe('C’est un ingrédient facultatif : la recette se fait très bien sans parmesan.');
    expect(opt.length).toBeLessThanOrEqual(3);
    expect(plain(heuristicSubstitutes('fleur de sureau', { label: 'fleur de sureau' })[0])).toMatch(/^Pas de remplacement évident pour fleur de sureau :/);
  });

  it('usageFor : pâtisserie pour un dessert ou un gâteau', () => {
    expect(usageFor({ course: 'dessert', title: 'Mousse au chocolat' })).toBe('baking');
    expect(usageFor({ course: 'main', title: 'Cake salé jambon olives' })).toBe('baking');
    expect(usageFor({ course: 'main', title: 'Quiche lorraine' })).toBe('cooking');
    expect(usageFor(null)).toBe('cooking');
  });
});

describe('réponse et prompt Gemini', () => {
  it('nettoie les remplacements renvoyés', () => {
    expect(parseSubstituteResponse({ substitutes: ['- du yaourt grec', '  ', '1) lait de coco !', 'du yaourt grec', 'a', 'b', 'c'] })).toEqual([
      'Du yaourt grec.',
      'Lait de coco !',
      'A.',
    ]);
    expect(() => parseSubstituteResponse({ autre: [] })).toThrow();
    const long = parseSubstituteResponse({ substitutes: ['mot '.repeat(80)] })[0];
    expect(long.length).toBeLessThanOrEqual(200);
    expect(long.endsWith('…')).toBe(true);
  });

  it('construit un prompt français sans données personnelles superflues', () => {
    const p = plain(
      buildSubstitutePrompt({
        recipeTitle: 'Gratin dauphinois',
        servings: 4,
        ingredients: ['1 kg de pommes de terre', '50 cl de crème fraîche'],
        missing: 'crème fraîche',
        missingInRecipe: '50 cl de crème fraîche',
        persons: ['Léa (allergies : arachides)', 'Paul'],
        pantry: ['Lait', 'Yaourt grec'],
        household: '',
      }),
    );
    expect(p).toContain('Recette : « Gratin dauphinois » (4 portions).');
    expect(p).toContain('Ingrédient manquant : crème fraîche (dans la recette : 50 cl de crème fraîche).');
    expect(p).toContain('Personnes à table : Léa (allergies : arachides) ; Paul.');
    expect(p).toContain('Placard, frigo et congélateur : Lait, Yaourt grec.');
  });
});

describe('rankOtherRecipes', () => {
  const base = (p: Partial<OtherRecipeCandidate> & { id: string; title: string }): OtherRecipeCandidate => ({
    course: 'main',
    mealSlots: ['lunch', 'dinner'],
    allergens: [],
    dietFlags: [],
    totalMinutes: 30,
    isFavorite: false,
    frequency: null,
    keys: [],
    ...p,
  });
  const cands = [
    base({ id: 'r1', title: 'Gratin dauphinois', keys: ['pomme de terre', 'creme fraiche epaisse'] }),
    base({ id: 'r2', title: 'Omelette', keys: ['oeuf', 'ciboulette'], totalMinutes: 15 }),
    base({ id: 'r3', title: 'Poulet satay', keys: ['poulet', 'beurre de cacahuete'], allergens: ['arachides'], isFavorite: true }),
    base({ id: 'r4', title: 'Soupe de légumes', course: 'soup', keys: ['carotte', 'poireau'], totalMinutes: 50 }),
    base({ id: 'r5', title: 'Crêpes', course: 'dessert', mealSlots: [], keys: ['farine', 'oeuf', 'lait'] }),
    base({ id: 'r6', title: 'Pâtes au thon', keys: ['pate', 'thon', 'oeuf'], frequency: 'often', totalMinutes: 20 }),
  ];

  it('écarte l’ingrédient manquant, les incompatibles et les plats inadaptés ; classe par placard et préférences', () => {
    const out = rankOtherRecipes(cands, {
      missingKey: 'creme fraiche',
      missingLabel: 'Crème fraîche',
      slot: 'dinner',
      exclusions: { allergens: ['arachides'], flags: [] },
      pantryKeys: new Set(['oeuf', 'thon', 'pate']),
    });
    expect(out.map((s) => s.recipeId)).toEqual(['r6', 'r2', 'r4']);
    expect(out.every((s) => s.kind === 'other_recipe')).toBe(true);
    expect(plain(out[0].text)).toBe('Plutôt « Pâtes au thon » : sans crème fraîche, prête en 20 min, 3 ingrédients déjà à la maison.');
    expect(plain(out[2].text)).toBe('Plutôt « Soupe de légumes » : sans crème fraîche, prête en 50 min.');
  });

  it('respecte la limite et les recettes exclues', () => {
    const out = rankOtherRecipes(cands, { missingKey: 'oeuf', missingLabel: 'œufs', slot: 'lunch', exclusions: NONE, pantryKeys: new Set(), excludeIds: ['r3'], limit: 2 });
    expect(out.map((s) => s.recipeId)).toEqual(['r1', 'r4']);
  });
});
