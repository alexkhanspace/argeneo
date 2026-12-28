import { describe, expect, it } from 'vitest';
import { keysMatch, planWeekHeuristic, scoreRecipe, suitsSlot, type PlannerRecipe, type PlannerSlot } from './heuristic';

function recipe(id: string, over: Partial<PlannerRecipe> = {}): PlannerRecipe {
  return {
    id,
    title: over.title ?? `Recette ${id}`,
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

function slot(mealId: string, date: string, s: PlannerSlot['slot'], over: Partial<PlannerSlot> = {}): PlannerSlot {
  return { mealId, date, slot: s, exclusions: { allergens: [], flags: [] }, presentCount: 2, servings: 2, maxMinutes: 45, ...over };
}

const WEEK = ['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08', '2027-01-09', '2027-01-10'];
const dinners = WEEK.map((d, i) => slot(`m${i}`, d, 'dinner'));

describe('heuristique — exclusions dures', () => {
  it('n’attribue jamais une recette contenant un allergène ou un marqueur exclu des présents', () => {
    const recipes = [
      recipe('satay', { title: 'Poulet satay', allergens: ['arachides'], dietFlags: ['volaille', 'viande'], frequency: 'often', isFavorite: true }),
      recipe('jambon', { title: 'Croque-monsieur', dietFlags: ['porc', 'viande', 'laitier'], allergens: ['gluten', 'lait'], frequency: 'often' }),
      recipe('veg', { title: 'Curry de légumes' }),
      recipe('soupe', { title: 'Soupe de potiron', course: 'soup' }),
    ];
    const s = [
      slot('a', '2027-01-04', 'dinner', { exclusions: { allergens: ['arachides'], flags: [] } }),
      slot('b', '2027-01-05', 'dinner', { exclusions: { allergens: [], flags: ['porc'] } }),
    ];
    const res = planWeekHeuristic({ today: '2027-01-01', recipes, slots: s });
    const a = res.assignments.find((x) => x.mealId === 'a');
    const b = res.assignments.find((x) => x.mealId === 'b');
    expect(a?.recipeId).not.toBe('satay');
    expect(b?.recipeId).not.toBe('jambon');
    expect(res.assignments.every((x) => x.recipeId)).toBe(true);
  });

  it('laisse le repas « à planifier » quand aucune recette n’est compatible', () => {
    const res = planWeekHeuristic({
      today: '2027-01-01',
      recipes: [recipe('poisson', { dietFlags: ['poisson'], allergens: ['poissons'] })],
      slots: [slot('a', '2027-01-04', 'dinner', { exclusions: { allergens: ['poissons'], flags: ['poisson'] } })],
    });
    expect(res.assignments[0]).toMatchObject({ mealId: 'a', kind: 'recipe', recipeId: null });
    expect(res.stats.unfilled).toBe(1);
    expect(res.notes).toContain('à planifier');
  });

  it('respecte le type de plat du créneau (pas de dessert au dîner, petit-déjeuner dédié)', () => {
    expect(suitsSlot({ course: 'dessert', mealSlots: ['lunch', 'dinner'] }, 'dinner')).toBe(false);
    expect(suitsSlot({ course: 'breakfast', mealSlots: ['breakfast'] }, 'breakfast')).toBe(true);
    expect(suitsSlot({ course: 'main', mealSlots: ['lunch'] }, 'dinner')).toBe(false);
    expect(suitsSlot({ course: 'soup', mealSlots: [] }, 'dinner')).toBe(true);
  });

  it('petit-déjeuner sans recette dédiée : repas libre', () => {
    const res = planWeekHeuristic({ today: '2027-01-01', recipes: [recipe('a')], slots: [slot('b1', '2027-01-04', 'breakfast')] });
    expect(res.assignments[0]).toMatchObject({ kind: 'free', recipeId: null });
  });

  it('personne présente : repas libre', () => {
    const res = planWeekHeuristic({ today: '2027-01-01', recipes: [recipe('a')], slots: [slot('x', '2027-01-04', 'dinner', { presentCount: 0, servings: 0 })] });
    expect(res.assignments[0]).toMatchObject({ kind: 'free', recipeId: null, note: 'Personne à la maison.' });
  });
});

describe('heuristique — variété et préférences', () => {
  const pool = Array.from({ length: 10 }, (_, i) => recipe(`r${i}`, { title: `Plat ${String.fromCharCode(65 + i)}` }));

  it('jamais deux fois la même recette dans la semaine (repas conservés compris)', () => {
    const res = planWeekHeuristic({
      today: '2027-01-01',
      recipes: pool,
      slots: dinners.slice(1),
      fixed: [{ mealId: 'm0', date: WEEK[0], slot: 'dinner', kind: 'recipe', recipeId: 'r0' }],
    });
    const ids = res.assignments.map((a) => a.recipeId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).not.toContain('r0');
  });

  it('privilégie les recettes souvent faites, favorites et bien notées', () => {
    const recipes = [
      recipe('rare', { title: 'A rare', frequency: 'rarely' }),
      recipe('fav', { title: 'B favori', frequency: 'often', isFavorite: true, avgRating: 3.8 }),
      recipe('moyen', { title: 'C parfois', frequency: 'sometimes' }),
    ];
    const res = planWeekHeuristic({ today: '2027-01-01', recipes, slots: [dinners[0]] });
    expect(res.assignments[0].recipeId).toBe('fav');
  });

  it('pénalise une recette cuisinée il y a moins de 10 jours', () => {
    const recipes = [
      recipe('recent', { title: 'A récente', frequency: 'often', lastCookedAt: '2027-01-01', timesCooked: 5 }),
      recipe('ancienne', { title: 'B ancienne', frequency: 'often', lastCookedAt: '2026-11-10', timesCooked: 5 }),
    ];
    const res = planWeekHeuristic({ today: '2027-01-02', recipes, slots: [dinners[0]] });
    expect(res.assignments[0].recipeId).toBe('ancienne');
    // Même chose avec l'historique des semaines précédentes (planifiée, jamais marquée cuisinée).
    const res2 = planWeekHeuristic({
      today: '2027-01-02',
      recipes: [recipe('x', { title: 'A', frequency: 'often' }), recipe('y', { title: 'B', frequency: 'often' })],
      slots: [dinners[0]],
      recentUse: { x: '2026-12-31' },
    });
    expect(res2.assignments[0].recipeId).toBe('y');
  });

  it('respecte le temps disponible : les plats longs vont le week-end', () => {
    const recipes = [recipe('long', { title: 'A long', totalMinutes: 120, frequency: 'often' }), recipe('court', { title: 'B court', totalMinutes: 25 })];
    const weekday = planWeekHeuristic({ today: '2027-01-01', recipes, slots: [slot('w', '2027-01-05', 'dinner', { maxMinutes: 40 })] });
    expect(weekday.assignments[0].recipeId).toBe('court');
    const weekend = planWeekHeuristic({ today: '2027-01-01', recipes, slots: [slot('s', '2027-01-09', 'dinner', { maxMinutes: 150 })] });
    expect(weekend.assignments[0].recipeId).toBe('long');
  });

  it('jour souvent sauté : préfère le plat le plus rapide', () => {
    const recipes = [recipe('a', { title: 'A 40 min', totalMinutes: 40 }), recipe('b', { title: 'B 15 min', totalMinutes: 15 })];
    const res = planWeekHeuristic({ today: '2027-01-01', recipes, slots: [slot('w', '2027-01-06', 'dinner', { maxMinutes: 45, rushed: true })] });
    expect(res.assignments[0].recipeId).toBe('b');
    expect(res.assignments[0].note).toContain('Plat rapide');
  });

  it('respecte le budget : préfère une recette dans le coût cible', () => {
    const recipes = [recipe('cher', { title: 'A cher', costPerServingCents: 900, frequency: 'often' }), recipe('eco', { title: 'B éco', costPerServingCents: 150, frequency: 'sometimes' })];
    const res = planWeekHeuristic({ today: '2027-01-01', recipes, slots: [dinners[0]], budgetRemainingCents: 600 });
    expect(res.assignments[0].recipeId).toBe('eco');
  });

  it('utilise d’abord les produits du placard à consommer vite', () => {
    const recipes = [
      recipe('a', { title: 'A sans crème', frequency: 'often' }),
      recipe('b', { title: 'B gratin', ingredientKeys: ['creme fraiche epaisse', 'pomme de terre'] }),
    ];
    const res = planWeekHeuristic({
      today: '2027-01-03',
      recipes,
      slots: [dinners[0], dinners[1]],
      expiring: [{ pantryItemId: 'pi1', label: 'Crème fraîche', key: 'creme fraiche', expiryDate: '2027-01-05' }],
    });
    expect(res.assignments[0].recipeId).toBe('b');
    expect(res.assignments[0].usesPantryItemIds).toEqual(['pi1']);
    expect(res.assignments[0].note).toContain('crème fraîche');
    expect(res.stats.expiringUsed).toBe(1);
  });

  it('évite ce que les présents n’aiment pas, favorise ce qu’ils adorent', () => {
    const recipes = [
      recipe('champi', { title: 'A risotto', frequency: 'sometimes', ingredientKeys: ['champignon de paris', 'riz'] }),
      recipe('courge', { title: 'B velouté', frequency: null, ingredientKeys: ['potiron'] }),
    ];
    const prefs = [{ dislikes: ['champignons'], likes: [] }];
    expect(planWeekHeuristic({ today: '2027-01-01', recipes, slots: [slot('a', '2027-01-04', 'dinner', { preferences: prefs })] }).assignments[0].recipeId).toBe('courge');
    expect(planWeekHeuristic({ today: '2027-01-01', recipes, slots: [slot('a', '2027-01-04', 'dinner')] }).assignments[0].recipeId).toBe('champi');
    const fans = [{ dislikes: [], likes: ['potiron'] }, { dislikes: [], likes: ['potiron'] }];
    expect(planWeekHeuristic({ today: '2027-01-01', recipes, slots: [slot('a', '2027-01-04', 'dinner', { preferences: fans })] }).assignments[0].recipeId).toBe('courge');
  });

  it('toutes les recettes adaptées déjà au menu : message dédié', () => {
    const res = planWeekHeuristic({ today: '2027-01-01', recipes: [recipe('a')], slots: [dinners[0], dinners[1]] });
    expect(res.assignments[1]).toMatchObject({ recipeId: null });
    expect(res.assignments[1].note).toContain('déjà au menu cette semaine');
  });

  it('alterne les protéines : évite deux volailles d’affilée', () => {
    const recipes = [
      recipe('p1', { title: 'A poulet', dietFlags: ['volaille', 'viande'], frequency: 'often' }),
      recipe('p2', { title: 'B dinde', dietFlags: ['volaille', 'viande'], frequency: 'often' }),
      recipe('f1', { title: 'C poisson', dietFlags: ['poisson'], frequency: 'sometimes' }),
    ];
    const res = planWeekHeuristic({ today: '2027-01-01', recipes, slots: [dinners[0], dinners[1]] });
    expect(res.assignments.map((a) => a.recipeId)).toEqual(['p1', 'f1']);
  });
});

describe('heuristique — restes', () => {
  const recipes = [
    recipe('roti', { title: 'Poulet rôti', totalMinutes: 90, tags: ['four'], frequency: 'often', dietFlags: ['volaille', 'viande'] }),
    recipe('salade', { title: 'Salade composée', course: 'salad', totalMinutes: 15, tags: ['rapide'] }),
    recipe('pates', { title: 'Pâtes au pesto', totalMinutes: 15, tags: ['rapide'] }),
  ];

  it('le midi du lendemain d’un dîner copieux devient « restes » quand le foyer le souhaite', () => {
    const slots = [slot('d1', '2027-01-09', 'dinner', { maxMinutes: 120 }), slot('l2', '2027-01-10', 'lunch', { maxMinutes: 120 })];
    const res = planWeekHeuristic({ today: '2027-01-01', recipes, slots, plannedLeftovers: true });
    expect(res.assignments[0].recipeId).toBe('roti');
    expect(res.assignments[1]).toMatchObject({ kind: 'leftovers', recipeId: null, leftoversOfMealId: 'd1' });
    expect(res.assignments[1].note).toContain('Poulet rôti');
    expect(res.stats.leftovers).toBe(1);
  });

  it('pas de restes sans le réglage, ni pour un plat rapide, ni si les présents du midi ne peuvent pas en manger', () => {
    const slots = [slot('d1', '2027-01-09', 'dinner', { maxMinutes: 120 }), slot('l2', '2027-01-10', 'lunch', { maxMinutes: 120 })];
    expect(planWeekHeuristic({ today: '2027-01-01', recipes, slots }).assignments[1].kind).toBe('recipe');
    const quick = planWeekHeuristic({
      today: '2027-01-01',
      recipes: recipes.filter((r) => r.id !== 'roti'),
      slots,
      plannedLeftovers: true,
    });
    expect(quick.assignments[1].kind).toBe('recipe');
    const vegLunch = [slots[0], { ...slots[1], exclusions: { allergens: [], flags: ['viande', 'volaille'] } }];
    expect(planWeekHeuristic({ today: '2027-01-01', recipes, slots: vegLunch, plannedLeftovers: true }).assignments[1].kind).toBe('recipe');
  });
});

describe('heuristique — déterminisme', () => {
  it('même entrée -> même menu, quel que soit l’ordre des recettes', () => {
    const recipes = Array.from({ length: 12 }, (_, i) =>
      recipe(`id${i}`, {
        title: `Plat ${i}`,
        frequency: (['often', 'sometimes', 'rarely', null] as const)[i % 4],
        totalMinutes: 15 + ((i * 7) % 60),
        costPerServingCents: 120 + ((i * 53) % 300),
        dietFlags: i % 3 === 0 ? ['volaille', 'viande'] : i % 3 === 1 ? ['poisson'] : [],
      }),
    );
    const input = { today: '2027-01-01', recipes, slots: dinners, budgetRemainingCents: 4000 };
    const a = planWeekHeuristic(input);
    const b = planWeekHeuristic({ ...input, recipes: [...recipes].reverse() });
    expect(b.assignments).toEqual(a.assignments);
    expect(b.notes).toBe(a.notes);
    expect(a.assignments.filter((x) => x.recipeId).length).toBe(7);
  });

  it('notes explicatives en français', () => {
    const res = planWeekHeuristic({ today: '2027-01-01', recipes: [recipe('a'), recipe('b')], slots: dinners.slice(0, 2), budgetRemainingCents: 5000 });
    expect(res.notes).toMatch(/^2 repas planifiés parmi vos 2 recettes/);
    expect(res.notes).toContain('Coût estimé');
    expect(planWeekHeuristic({ today: '2027-01-01', recipes: [], slots: dinners.slice(0, 1) }).notes).toContain('Aucune recette enregistrée');
  });
});

describe('outils', () => {
  it('correspondance de clés d’ingrédients', () => {
    expect(keysMatch('creme fraiche', 'creme fraiche')).toBe(true);
    expect(keysMatch('creme fraiche epaisse', 'creme fraiche')).toBe(true);
    expect(keysMatch('lardon fume', 'lardon')).toBe(true);
    expect(keysMatch('lait', 'lait de coco')).toBe(true);
    expect(keysMatch('sel', 'celeri')).toBe(false);
    expect(keysMatch('', 'x')).toBe(false);
  });

  it('score : favori > non favori, toutes choses égales', () => {
    const s = slot('x', '2027-01-04', 'dinner');
    const state = { neighbours: [], proteinCount: new Map(), targetPerServingCents: null, expiring: [], lastUse: () => null };
    expect(scoreRecipe(recipe('a', { isFavorite: true }), s, state).score).toBeGreaterThan(scoreRecipe(recipe('b'), s, state).score);
  });
});

describe('heuristique — promotions et mode économies', () => {
  // Quatre plats de protéines différentes (variété égale) : deux chers et appréciés, deux économes.
  const pool = () => [
    recipe('boeuf', { title: 'Bœuf bourguignon', costPerServingCents: 450, frequency: 'often', isFavorite: true, dietFlags: ['boeuf', 'viande'] }),
    recipe('saumon', { title: 'Saumon grillé', costPerServingCents: 420, frequency: 'often', dietFlags: ['poisson'], allergens: ['poissons'] }),
    recipe('lentilles', { title: 'Curry de lentilles', costPerServingCents: 110 }),
    recipe('quiche', {
      title: 'Quiche lorraine',
      costPerServingCents: 220,
      dietFlags: ['porc', 'viande'],
      promoSavingsPerServingCents: 80,
      promoItems: ['Lardons fumés', 'Crème fraîche'],
    }),
  ];
  const two = [slot('a', '2027-01-04', 'dinner'), slot('b', '2027-01-05', 'dinner')];
  const effective = (ids: (string | null)[], recipes: PlannerRecipe[]) =>
    ids.reduce((s, id) => {
      const r = recipes.find((x) => x.id === id);
      return s + (r ? (r.costPerServingCents ?? 0) - (r.promoSavingsPerServingCents ?? 0) : 0);
    }, 0);

  it('mode économies : recettes moins chères et en promotion, à variété égale', () => {
    const recipes = pool();
    const normal = planWeekHeuristic({ today: '2027-01-01', recipes, slots: two });
    const eco = planWeekHeuristic({ today: '2027-01-01', recipes, slots: two, economy: true });
    const normalIds = normal.assignments.map((a) => a.recipeId);
    const ecoIds = eco.assignments.map((a) => a.recipeId);
    expect(normalIds).toEqual(['boeuf', 'saumon']);
    expect([...ecoIds].sort()).toEqual(['lentilles', 'quiche']);
    expect(effective(ecoIds, recipes)).toBeLessThan(effective(normalIds, recipes));
    expect(eco.stats.promoRecipes).toBe(1);
    expect(eco.stats.promoSavingsCents).toBe(160); // 0,80 € × 2 portions
    expect(normal.stats.promoRecipes).toBe(0);
    expect(eco.notes).toMatch(/^Mode économies\u00a0: 2 repas planifiés/);
    const quiche = eco.assignments.find((a) => a.recipeId === 'quiche');
    expect(quiche?.note).toBe('En promotion cette semaine\u00a0: lardons fumés, crème fraîche (−1,60\u00a0€).');
    // Variété conservée : pas deux fois la même recette, protéines différentes.
    expect(new Set(ecoIds).size).toBe(2);
  });

  it('déterministe, et allergies toujours exclues en mode économies', () => {
    const recipes = pool();
    const input = { today: '2027-01-01', recipes, slots: two, economy: true } as const;
    expect(planWeekHeuristic(input)).toEqual(planWeekHeuristic({ ...input, recipes: [...recipes].reverse() }));
    const allergic = [slot('a', '2027-01-04', 'dinner', { exclusions: { allergens: ['poissons'], flags: ['porc'] } })];
    const res = planWeekHeuristic({ today: '2027-01-01', recipes, slots: allergic, economy: true });
    expect(res.assignments[0].recipeId).toBe('lentilles');
  });

  it('hors mode économies : léger bonus pour une recette en promotion', () => {
    const base = recipe('x', { title: 'Plat X' });
    const promo = recipe('y', { title: 'Plat Y', promoSavingsPerServingCents: 30 });
    const st = { neighbours: [], proteinCount: new Map(), targetPerServingCents: null, expiring: [], lastUse: () => null };
    const s = slot('a', '2027-01-04', 'dinner');
    const diff = scoreRecipe(promo, s, st).score - scoreRecipe(base, s, st).score;
    expect(diff).toBeCloseTo(0.6, 5);
    // Plafonné : jamais plus que le bonus d'une recette favorite.
    const big = recipe('z', { title: 'Plat Z', promoSavingsPerServingCents: 500 });
    expect(scoreRecipe(big, s, st).score - scoreRecipe(base, s, st).score).toBeLessThan(2);
    expect(planWeekHeuristic({ today: '2027-01-01', recipes: [base, promo], slots: [s] }).assignments[0].recipeId).toBe('y');
  });
});
