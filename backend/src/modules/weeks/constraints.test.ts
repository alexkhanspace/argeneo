import { describe, expect, it } from 'vitest';
import type { MealSlot } from '@shared/api-types';
import { constraintMatches, instructionsSummary, parseInstructions, resolveSlotRules, applicableConstraints, type PlanConstraint, type ParseOptions } from './constraints';
import { planWeekHeuristic, type PlannerRecipe, type PlannerSlot } from './heuristic';

const OPTS: ParseOptions = { personNames: ['Margaux Martin', 'Léa', 'Paul'], vocabulary: ['champignon', 'lentille', 'pesto', 'courgette'] };

function parse(text: string, permanent?: string) {
  return parseInstructions({ week: text, permanent }, OPTS);
}

/** La consigne unique comprise dans `text`. */
function one(text: string): PlanConstraint {
  const p = parse(text);
  expect(p.ignored, `non compris dans « ${text} »`).toEqual([]);
  expect(p.constraints, `contraintes de « ${text} »`).toHaveLength(1);
  return p.constraints[0];
}

const days = (c: PlanConstraint) => [...new Set(c.combos.map((x) => x.day))].sort();
const slots = (c: PlanConstraint) => [...new Set(c.combos.map((x) => x.slot))].sort() as MealSlot[];
const target = (c: PlanConstraint) => c.targets.map((t) => (t.kind === 'protein' ? t.proteins.join('|') : t.kind === 'diet' ? t.diet : t.kind === 'dish' ? t.dish : t.kind === 'keyword' ? `mot:${t.word}` : t.kind === 'quick' ? `rapide:${t.maxMinutes}` : t.kind)).join(' ou ');
const ALL = [1, 2, 3, 4, 5, 6, 7];

describe('lecture des consignes — protéines et créneaux', () => {
  it.each([
    ['Viande à chaque repas'],
    ['viande a chaque repas'],
    ['VIANDE À CHAQUE REPAS !'],
    ['de la viande à tous les repas'],
    ['Je voudrais de la viande à chaque repas svp'],
    ['viande tous les repas'],
  ])('« %s » : viande exigée à chaque repas (midi et soir, 7 jours)', (text) => {
    const c = one(text);
    expect(c).toMatchObject({ mode: 'require', quantity: { type: 'each' }, negated: false, label: 'viande à chaque repas' });
    expect(target(c)).toBe('viande');
    expect(days(c)).toEqual(ALL);
    expect(slots(c)).toEqual(['dinner', 'lunch']);
  });

  it('« de la viande tous les soirs » : chaque dîner', () => {
    const c = one('de la viande tous les soirs');
    expect(c).toMatchObject({ mode: 'require', quantity: { type: 'each' }, label: 'viande tous les soirs' });
    expect(slots(c)).toEqual(['dinner']);
    expect(days(c)).toEqual(ALL);
  });

  it('« poisson le vendredi » (et la faute « poison ») : un repas de poisson le vendredi', () => {
    for (const text of ['poisson le vendredi', 'Poison le vendredi', 'du poisson vendredi']) {
      const c = one(text);
      expect(c).toMatchObject({ mode: 'require', quantity: { type: 'perDay' }, label: 'poisson le vendredi' });
      expect(target(c)).toBe('poisson');
      expect(days(c)).toEqual([5]);
    }
  });

  it('« poisson vendredi soir » : exactement ce repas', () => {
    const c = one('poisson vendredi soir');
    expect(c.combos).toEqual([{ day: 5, slot: 'dinner' }]);
    expect(c.quantity).toEqual({ type: 'each' });
  });

  it('« du poulet deux fois », « du poisson une fois », « poisson 1 fois par semaine »', () => {
    expect(one('du poulet deux fois')).toMatchObject({ mode: 'require', quantity: { type: 'atLeast', n: 2 }, label: 'poulet deux fois' });
    expect(target(one('du poulet deux fois'))).toBe('volaille');
    expect(one('du poisson une fois')).toMatchObject({ quantity: { type: 'atLeast', n: 1 }, label: 'poisson une fois' });
    expect(one('poisson 1 fois par semaine')).toMatchObject({ quantity: { type: 'atLeast', n: 1 } });
    expect(one('2 fois du boeuf').quantity).toEqual({ type: 'atLeast', n: 2 });
  });

  it('« un plat végétarien le lundi » : un repas ; « végétarien le lundi » : tout le lundi', () => {
    const a = one('un plat végétarien le lundi');
    expect(a).toMatchObject({ mode: 'require', quantity: { type: 'atLeast', n: 1 } });
    expect(target(a)).toBe('vegetarien');
    expect(days(a)).toEqual([1]);
    for (const text of ['Végétarien le lundi', 'vegetarien lundi', 'végé le lundi', 'vegeterien le lundi']) {
      const b = one(text);
      expect(b).toMatchObject({ mode: 'require', quantity: { type: 'each' }, label: 'végétarien le lundi' });
      expect(b.combos).toEqual([
        { day: 1, slot: 'lunch' },
        { day: 1, slot: 'dinner' },
      ]);
    }
  });

  it('« un soir végétarien », « deux soirs sans viande »', () => {
    expect(one('un soir végétarien')).toMatchObject({ quantity: { type: 'atLeast', n: 1 } });
    expect(slots(one('un soir végétarien'))).toEqual(['dinner']);
    const c = one('deux soirs sans viande');
    expect(c).toMatchObject({ mode: 'require', negated: true, quantity: { type: 'atLeast', n: 2 } });
    expect(slots(c)).toEqual(['dinner']);
  });

  it('« la viande tous les jours » : un repas avec viande par jour', () => {
    expect(one('de la viande tous les jours')).toMatchObject({ quantity: { type: 'perDay' }, label: 'viande tous les jours' });
  });

  it('« viande ou poisson à chaque repas » : une seule consigne à deux cibles', () => {
    const c = one('viande ou poisson à chaque repas');
    expect(target(c)).toBe('viande ou poisson');
    expect(c.label).toBe('viande ou poisson à chaque repas');
  });

  it('« lundi midi et soir du poisson », « poisson lundi et jeudi soir », « du lundi au jeudi »', () => {
    expect(one('lundi midi et soir du poisson').combos).toEqual([
      { day: 1, slot: 'lunch' },
      { day: 1, slot: 'dinner' },
    ]);
    expect(one('poisson lundi et jeudi soir').combos).toEqual([
      { day: 1, slot: 'dinner' },
      { day: 4, slot: 'dinner' },
    ]);
    expect(days(one('rapide du lundi au jeudi'))).toEqual([1, 2, 3, 4]);
  });

  it('« le week-end », « en semaine », « sauf le lundi »', () => {
    expect(days(one('poisson le week-end'))).toEqual([6, 7]);
    expect(days(one('rapide en semaine'))).toEqual([1, 2, 3, 4, 5]);
    const c = one('viande à chaque repas sauf le lundi');
    expect(days(c)).toEqual([2, 3, 4, 5, 6, 7]);
    expect(c.label).toBe('viande à chaque repas sauf le lundi');
  });
});

describe('lecture des consignes — négations, limites, espacement', () => {
  it.each([
    ['pas de viande le midi', 'viande', ['lunch']],
    ['sans porc cette semaine', 'porc', ['breakfast', 'dinner', 'lunch']],
    ['jamais de porc', 'porc', ['breakfast', 'dinner', 'lunch']],
    ['On ne mange plus de porc', 'porc', ['breakfast', 'dinner', 'lunch']],
    ['pas de poisson le midi', 'poisson', ['lunch']],
    ['aucun fruit de mer', 'fruits_de_mer', ['breakfast', 'dinner', 'lunch']],
    ['pas de four cette semaine', 'four', ['breakfast', 'dinner', 'lunch']],
    ['pas de champignons', 'mot:champignon', ['breakfast', 'dinner', 'lunch']],
  ])('« %s » : interdiction', (text, tgt, sl) => {
    const c = one(text);
    expect(c.mode).toBe('forbid');
    expect(target(c)).toBe(tgt);
    expect(slots(c)).toEqual(sl);
  });

  it('« pas de porc ni de poisson », « pas de porc et poisson » : deux interdictions', () => {
    for (const text of ['pas de porc ni de poisson', 'pas de porc et poisson']) {
      const p = parse(text);
      expect(p.constraints.map((c) => [c.mode, target(c)])).toEqual([
        ['forbid', 'porc'],
        ['forbid', 'poisson'],
      ]);
    }
  });

  it('personne nommée : « pas de poisson pour Margaux », « Margaux n’aime pas le poisson »', () => {
    const a = one('pas de poisson pour Margaux');
    expect(a).toMatchObject({ mode: 'forbid', persons: ['margaux'], label: 'pas de poisson (quand Margaux est là)' });
    expect(one('Margaux ne mange pas de poisson')).toMatchObject({ mode: 'forbid', persons: ['margaux'] });
    expect(one('margaux n’aime pas le poisson')).toMatchObject({ mode: 'avoid', persons: ['margaux'] });
  });

  it('limites, à éviter, préférences', () => {
    expect(one('pas plus de deux fois du porc')).toMatchObject({ mode: 'limit', quantity: { type: 'atMost', n: 2 } });
    expect(one('pas trop de friture')).toMatchObject({ mode: 'avoid', label: 'moins de friture' });
    expect(one('éviter les pâtes')).toMatchObject({ mode: 'avoid' });
    expect(one('Plus de légumes')).toMatchObject({ mode: 'prefer', label: 'plus de légumes' });
    expect(one('beaucoup de legumes')).toMatchObject({ mode: 'prefer' });
    expect(one('les enfants adorent les pâtes')).toMatchObject({ mode: 'prefer' });
    expect(one('plutôt du poisson le vendredi')).toMatchObject({ mode: 'prefer' });
    // Une cible seule, sans créneau ni quantité : simple préférence.
    expect(one('du poisson')).toMatchObject({ mode: 'prefer' });
  });

  it('« pas de pâtes deux jours de suite » (et « d’affilée ») : espacement', () => {
    for (const text of ['pas de pâtes deux jours de suite', 'pas de pates 2 jours d’affilée']) {
      expect(one(text)).toMatchObject({ mode: 'spacing', label: 'pas de pâtes deux jours de suite' });
    }
  });
});

describe('lecture des consignes — temps, plats, budget, repas particuliers', () => {
  it('temps : « rien de long mercredi », « rapide le soir », « max 30 min en semaine », « 20 minutes max le midi »', () => {
    const a = one('rien de long mercredi');
    expect(target(a)).toBe('rapide:30');
    expect(days(a)).toEqual([3]);
    expect(a.label).toBe('rapide le mercredi');
    expect(slots(one('rapide le soir'))).toEqual(['dinner']);
    const b = one('max 30 min en semaine');
    expect(target(b)).toBe('rapide:30');
    expect(days(b)).toEqual([1, 2, 3, 4, 5]);
    expect(target(one('20 minutes max le midi'))).toBe('rapide:20');
    expect(target(one('mercredi soir en 1h max'))).toBe('rapide:60');
    expect(one('Plats longs le week-end')).toMatchObject({ mode: 'prefer' });
  });

  it('plats : « soupe le soir », « pizza samedi soir », « vendredi soir pizza », « raclette samedi soir »', () => {
    const a = one('soupe le soir');
    expect(a).toMatchObject({ mode: 'require', quantity: { type: 'each' } });
    expect(target(a)).toBe('soupe');
    expect(slots(a)).toEqual(['dinner']);
    for (const text of ['pizza samedi soir', 'Pizza le samedi soir']) expect(one(text).combos).toEqual([{ day: 6, slot: 'dinner' }]);
    expect(one('vendredi soir pizza').combos).toEqual([{ day: 5, slot: 'dinner' }]);
    expect(target(one('raclette samedi soir'))).toBe('raclette');
  });

  it('budget, restes, repas dehors ou libres', () => {
    for (const text of ['petit budget', 'pas cher cette semaine', 'on fait des économies', 'Budget serré']) {
      const p = parse(text);
      expect(p.economy, text).toBe(true);
      expect(p.ignored).toEqual([]);
    }
    expect(parse('un plat à base de restes').leftovers).toEqual({ wanted: true, max: 1 });
    expect(parse('pas de restes').leftovers).toEqual({ wanted: false, max: null });
    expect(target(one('resto samedi soir'))).toBe('out');
    expect(one('on mange chez mamie dimanche midi').combos).toEqual([{ day: 7, slot: 'lunch' }]);
    expect(target(one('repas libre dimanche soir'))).toBe('free');
  });

  it('plusieurs consignes dans une phrase ; ce qui n’est pas compris est rendu', () => {
    const p = parse('Viande à chaque repas et rapide le soir. Pizza samedi soir, blabla machin truc ; pas de porc');
    expect(p.understood).toEqual(['viande à chaque repas', 'rapide le soir', 'pizza samedi soir', 'pas de porc']);
    expect(p.ignored).toEqual(['blabla machin truc']);
    expect(parse('on est 6 samedi soir').ignored).toEqual(['on est 6 samedi soir']);
  });

  it('phrases des notes : comprises, non comprises (sans IA) ou transmises telles quelles (avec IA)', () => {
    const p = parse('viande à chaque repas, rapide mercredi soir, blabla');
    expect(instructionsSummary(p)).toEqual([
      'Consignes comprises\u00a0: viande à chaque repas ; rapide mercredi soir.',
      'Consigne non comprise\u00a0: «\u00a0blabla\u00a0» (essayez par exemple «\u00a0poisson le vendredi\u00a0» ou «\u00a0rapide le soir\u00a0»).',
    ]);
    expect(instructionsSummary(p, { ai: true })[1]).toBe('Transmis tel quel à l’assistant (sans vérification automatique)\u00a0: «\u00a0blabla\u00a0».');
    expect(instructionsSummary(parse(''))).toEqual([]);
  });

  it('consignes permanentes : lues aussi, après celles de la semaine', () => {
    const p = parse('poisson le vendredi', 'On ne mange pas de porc. Les enfants adorent les pâtes.');
    expect(p.constraints.map((c) => [c.source, c.mode])).toEqual([
      ['week', 'require'],
      ['permanent', 'forbid'],
      ['permanent', 'prefer'],
    ]);
    expect(p.understood).toEqual(['poisson le vendredi', 'pas de porc', 'plus de pâtes']);
  });
});

// =============================================================================
// Correspondance et application
// =============================================================================

function recipe(id: string, title: string, flags: string[], over: Partial<PlannerRecipe> = {}): PlannerRecipe {
  return {
    id,
    title,
    course: 'main',
    mealSlots: ['lunch', 'dinner'],
    tags: [],
    allergens: [],
    dietFlags: flags as PlannerRecipe['dietFlags'],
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

/** Le pack de démarrage (marqueurs, temps, types de plat). */
const STARTER: PlannerRecipe[] = [
  recipe('carbo', 'Pâtes carbonara', ['porc', 'viande', 'oeuf', 'laitier', 'gluten'], { tags: ['rapide', 'pâtes'], totalMinutes: 25 }),
  recipe('roti', 'Poulet rôti et pommes de terre', ['volaille', 'viande', 'laitier'], { tags: ['four'], totalMinutes: 95 }),
  recipe('quiche', 'Quiche lorraine', ['porc', 'viande', 'oeuf', 'laitier', 'gluten'], { tags: ['four'], totalMinutes: 55 }),
  recipe('chili', 'Chili con carne', ['boeuf', 'viande'], { totalMinutes: 60 }),
  recipe('croque', 'Croque-monsieur', ['porc', 'viande', 'laitier', 'gluten'], { tags: ['rapide'], totalMinutes: 22 }),
  recipe('hachis', 'Hachis parmentier', ['boeuf', 'viande', 'laitier'], { totalMinutes: 70 }),
  recipe('lasagnes', 'Lasagnes bolognaise', ['boeuf', 'viande', 'laitier', 'gluten'], { totalMinutes: 105 }),
  recipe('soupe', 'Soupe de légumes', [], { course: 'soup', tags: ['végétarien'], totalMinutes: 55 }),
  recipe('omelette', 'Omelette aux champignons', ['oeuf', 'laitier'], { tags: ['rapide', 'végétarien'], totalMinutes: 22, ingredientKeys: ['champignon de paris'] }),
  recipe('nicoise', 'Salade niçoise', ['oeuf', 'poisson'], { course: 'salad', totalMinutes: 30 }),
  recipe('curry', 'Curry de lentilles corail', [], { tags: ['végétarien'], totalMinutes: 40 }),
  recipe('saumon', 'Saumon en papillote et riz', ['poisson'], { tags: ['rapide'], totalMinutes: 35 }),
  recipe('gratin', 'Gratin dauphinois', ['laitier'], { tags: ['four', 'végétarien'], totalMinutes: 95 }),
  recipe('risotto', 'Risotto aux champignons', ['laitier'], { tags: ['végétarien'], totalMinutes: 40, ingredientKeys: ['champignon de paris'] }),
  recipe('crepes', 'Crêpes', ['oeuf', 'laitier', 'gluten'], { course: 'dessert', mealSlots: ['breakfast', 'dinner'], totalMinutes: 35 }),
  recipe('tarte', 'Tarte aux pommes', ['gluten', 'laitier'], { course: 'dessert', totalMinutes: 55 }),
];
const byId = new Map(STARTER.map((r) => [r.id, r]));
const MEAT = new Set(['viande', 'porc', 'boeuf', 'volaille', 'agneau']);
const WEEK = ['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08', '2027-01-09', '2027-01-10'];

function weekSlots(over: Partial<PlannerSlot> = {}): PlannerSlot[] {
  return WEEK.flatMap((d, i) =>
    (['lunch', 'dinner'] as const).map((sl) => ({
      mealId: `${d}-${sl}`,
      date: d,
      slot: sl,
      exclusions: { allergens: [], flags: [] },
      presentCount: 4,
      servings: 4,
      maxMinutes: i >= 5 ? 60 : 30,
      ...over,
    })),
  );
}

function plan(text: string, over: { slots?: PlannerSlot[]; recipes?: PlannerRecipe[]; permanent?: string; plannedLeftovers?: boolean } = {}) {
  const p = parseInstructions({ week: text, permanent: over.permanent }, OPTS);
  const res = planWeekHeuristic({ today: '2027-01-01', recipes: over.recipes ?? STARTER, slots: over.slots ?? weekSlots(), constraints: p.constraints, plannedLeftovers: over.plannedLeftovers });
  const at = (date: string, sl: MealSlot) => res.assignments.find((a) => a.mealId === `${date}-${sl}`);
  const r = (date: string, sl: MealSlot) => {
    const id = at(date, sl)?.recipeId;
    return id ? byId.get(id) : undefined;
  };
  return { p, res, at, r };
}

describe('correspondance recette ↔ consigne', () => {
  it('viande : marqueur viande ou protéine animale terrestre, ou titre explicite', () => {
    const viande = one('viande à chaque repas');
    expect(constraintMatches(viande, byId.get('chili') as PlannerRecipe)).toBe(true);
    expect(constraintMatches(viande, byId.get('saumon') as PlannerRecipe)).toBe(false);
    expect(constraintMatches(viande, recipe('x', 'Poulet basquaise', []))).toBe(true);
    expect(constraintMatches(one('végétarien le lundi'), byId.get('nicoise') as PlannerRecipe)).toBe(false);
    expect(constraintMatches(one('végétarien le lundi'), byId.get('omelette') as PlannerRecipe)).toBe(true);
    expect(constraintMatches(one('soupe le soir'), byId.get('soupe') as PlannerRecipe)).toBe(true);
    expect(constraintMatches(one('pas de champignons'), byId.get('risotto') as PlannerRecipe)).toBe(true);
  });

  it('conflits : la consigne la plus précise l’emporte (végétarien le lundi > viande à chaque repas)', () => {
    const p = parse('viande à chaque repas, végétarien le lundi');
    const rules = resolveSlotRules(applicableConstraints(p.constraints, { date: '2027-01-04', slot: 'dinner' }));
    expect(rules.require.map((c) => c.label)).toEqual(['végétarien le lundi']);
    expect(rules.dropped.map((d) => d.c.label)).toEqual(['viande à chaque repas']);
    // Consigne de la semaine > consigne permanente.
    const q = parse('du poisson vendredi soir', 'pas de poisson');
    const fri = resolveSlotRules(applicableConstraints(q.constraints, { date: '2027-01-08', slot: 'dinner' }));
    expect(fri.require.map((c) => c.label)).toEqual(['poisson vendredi soir']);
    expect(fri.forbid).toEqual([]);
  });
});

describe('application par le planificateur heuristique', () => {
  it('« viande à chaque repas » : 14 repas sur 14 avec viande, répétitions expliquées (jamais deux jours de suite)', () => {
    const { res } = plan('Viande à chaque repas');
    const meals = res.assignments.filter((a) => a.kind === 'recipe');
    expect(meals).toHaveLength(14);
    for (const a of meals) {
      const r = byId.get(a.recipeId as string) as PlannerRecipe;
      expect(r.dietFlags.some((f) => MEAT.has(f)), r.title).toBe(true);
    }
    // 7 recettes avec viande pour 14 repas : chacune revient une fois, jamais la veille ou le lendemain.
    const dates = new Map<string, string[]>();
    for (const a of meals) dates.set(a.recipeId as string, [...(dates.get(a.recipeId as string) ?? []), a.mealId.slice(0, 10)]);
    expect(dates.size).toBe(7);
    for (const [, ds] of dates) {
      expect(ds).toHaveLength(2);
      expect(Math.abs((Date.parse(ds[1]) - Date.parse(ds[0])) / 86_400_000)).toBeGreaterThan(1);
    }
    expect(res.stats.repeated).toBe(7);
    expect(res.notes).toContain('«\u00a0viande à chaque repas\u00a0»\u00a0: 7 recettes avec viande pour 14 repas, 7 plats reviennent une deuxième fois (jamais deux jours de suite) — ajoutez des recettes avec viande pour plus de variété.');
    expect(res.notes).not.toContain('sans répéter une recette');
    expect(meals.filter((a) => a.note?.includes('plat servi une deuxième fois pour respecter «\u00a0viande à chaque repas\u00a0»'))).toHaveLength(7);
  });

  it('« viande à chaque repas » avec les restes prévus : restes de la veille plutôt que des trous', () => {
    const { res } = plan('Viande à chaque repas', { plannedLeftovers: true });
    for (const a of res.assignments) {
      expect(a.kind === 'recipe' || a.kind === 'leftovers').toBe(true);
      if (a.kind === 'recipe') expect((byId.get(a.recipeId as string) as PlannerRecipe).dietFlags).toContain('viande');
    }
    expect(res.stats.leftovers).toBeGreaterThan(0);
    expect(res.stats.unfilled).toBe(0);
  });

  it('« poisson le vendredi » : le vendredi a son poisson, réservé pour ce jour-là', () => {
    const { r, res } = plan('poisson le vendredi');
    const fri = [r(WEEK[4], 'lunch'), r(WEEK[4], 'dinner')];
    expect(fri.some((x) => x?.dietFlags.includes('poisson'))).toBe(true);
    expect(r(WEEK[4], 'dinner')?.dietFlags).toContain('poisson');
    expect(res.stats.repeated).toBe(0);
  });

  it('« végétarien le lundi » et « rapide mercredi » ; une recette jamais deux fois sans nécessité', () => {
    const { r, res } = plan('végétarien le lundi, rapide mercredi');
    for (const sl of ['lunch', 'dinner'] as const) {
      const x = r(WEEK[0], sl) as PlannerRecipe;
      expect(x.dietFlags.some((f) => MEAT.has(f) || f === 'poisson' || f === 'fruits_de_mer'), x.title).toBe(false);
      expect((r(WEEK[2], sl) as PlannerRecipe).totalMinutes).toBeLessThanOrEqual(30);
    }
    const ids = res.assignments.map((a) => a.recipeId);
    expect(new Set(ids).size).toBe(14);
  });

  it('« viande à chaque repas » + « végétarien le lundi » : le lundi reste végétarien, expliqué', () => {
    const { r, res } = plan('viande à chaque repas, végétarien le lundi');
    expect(r(WEEK[0], 'lunch')?.dietFlags.includes('viande')).toBe(false);
    expect(r(WEEK[1], 'lunch')?.dietFlags).toContain('viande');
    expect(res.notes).toContain('«\u00a0végétarien le lundi\u00a0» l’emporte sur «\u00a0viande à chaque repas\u00a0» pour 2 repas.');
  });

  it('interdictions : jamais violées ; « pas de viande le midi » ; consigne pour une personne présente', () => {
    const { res } = plan('sans porc cette semaine, pas de viande le midi');
    for (const a of res.assignments) {
      const x = byId.get(a.recipeId as string) as PlannerRecipe;
      expect(x.dietFlags).not.toContain('porc');
      if (a.mealId.endsWith('lunch')) expect(x.dietFlags).not.toContain('viande');
    }
    // Margaux présente le mardi soir seulement.
    const s = weekSlots().map((x) => ({ ...x, presentNames: x.date === WEEK[1] && x.slot === 'dinner' ? ['Margaux', 'Paul'] : ['Paul'] }));
    const fish = STARTER.filter((x) => x.dietFlags.includes('poisson') || x.id === 'omelette' || x.id === 'soupe');
    const withFish = plan('pas de poisson pour Margaux', { slots: s, recipes: fish });
    const tue = withFish.at(WEEK[1], 'dinner');
    expect(tue?.recipeId === 'nicoise' || tue?.recipeId === 'saumon').toBe(false);
  });

  it('exigence de quantité, espacement, limite', () => {
    const two = plan('du poulet deux fois');
    expect(two.res.assignments.filter((a) => byId.get(a.recipeId as string)?.dietFlags.includes('volaille'))).toHaveLength(2);
    // Les pâtes sont les favorites : sans consigne, elles s'enchaînent ; avec, jamais la veille ni le jour même.
    const pasta = [
      ...['Spaghetti bolognaise', 'Pâtes au pesto', 'Tagliatelles au saumon', 'Penne arrabbiata'].map((t, i) => recipe(`p${i}`, t, [], { tags: ['pâtes'], frequency: 'often', isFavorite: true })),
      ...['Curry de légumes', 'Soupe de potiron', 'Poulet basquaise', 'Tajine de légumes', 'Riz cantonais', 'Gratin de courgettes', 'Omelette', 'Chili', 'Hachis', 'Quiche'].map((t, i) => recipe(`o${i}`, t, [])),
    ];
    const isPasta = (id: string | null) => !!id && id.startsWith('p');
    const free = planWeekHeuristic({ today: '2027-01-01', recipes: pasta, slots: weekSlots() });
    const days0 = free.assignments.filter((a) => isPasta(a.recipeId)).map((a) => a.mealId.slice(0, 10));
    expect(days0.some((d, i) => i > 0 && Math.abs(Date.parse(d) - Date.parse(days0[i - 1])) <= 86_400_000)).toBe(true);
    const sp = plan('pas de pâtes deux jours de suite', { recipes: pasta });
    const pastaDays = sp.res.assignments.filter((a) => isPasta(a.recipeId)).map((a) => a.mealId.slice(0, 10));
    expect(pastaDays.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < pastaDays.length; i++) expect(Date.parse(pastaDays[i]) - Date.parse(pastaDays[i - 1])).toBeGreaterThan(86_400_000);
    // 4 recettes au porc parmi 14, 10 repas : la limite tient ; avec 14 repas pour 14 recettes,
    // la dernière n'a plus d'alternative (limite dépassée une fois, expliquée).
    const ten = weekSlots().slice(0, 10);
    const lim = plan('pas plus de deux fois du porc', { slots: ten });
    expect(lim.res.assignments.filter((a) => byId.get(a.recipeId as string)?.dietFlags.includes('porc')).length).toBe(2);
    expect(lim.res.stats.filled).toBe(10);
    const full = plan('pas plus de deux fois du porc');
    expect(full.res.assignments.filter((a) => byId.get(a.recipeId as string)?.dietFlags.includes('porc')).length).toBe(3);
    expect(full.res.notes).toContain('limite dépassée pour 1 repas faute d’autres recettes compatibles');
  });

  it('« soupe le soir » avec une seule soupe : répétée un jour sur deux, consigne non tenue expliquée', () => {
    const { res, r } = plan('soupe le soir');
    const soups = WEEK.filter((d) => r(d, 'dinner')?.course === 'soup');
    expect(soups.length).toBe(4);
    expect(res.notes).toContain('n’a pas pu être respectée pour 3 repas');
    expect(res.assignments.every((a) => a.recipeId)).toBe(true);
  });

  it('plat absent des recettes (« raclette samedi soir ») : noté tel quel ; « resto vendredi soir » : à l’extérieur', () => {
    const { at, res } = plan('raclette samedi soir, resto vendredi soir');
    expect(at(WEEK[5], 'dinner')).toMatchObject({ kind: 'recipe', recipeId: null, titleOverride: 'Raclette' });
    expect(at(WEEK[5], 'dinner')?.note).toContain('ajoutez la recette');
    expect(at(WEEK[4], 'dinner')).toMatchObject({ kind: 'out', recipeId: null });
    expect(res.stats.unfilled).toBe(0);
    expect(res.notes).toContain('1 plat noté tel quel d’après vos consignes (raclette)');
  });

  it('jamais un allergène des présents, même pour tenir une consigne', () => {
    const s = weekSlots({ exclusions: { allergens: ['gluten'], flags: ['gluten'] } });
    const { res } = plan('viande à chaque repas', { slots: s });
    for (const a of res.assignments) {
      if (!a.recipeId) continue;
      expect((byId.get(a.recipeId) as PlannerRecipe).dietFlags).not.toContain('gluten');
    }
    // Sans gluten : roti, chili, hachis → répétitions, puis consigne relâchée, tout est expliqué.
    expect(res.assignments.every((a) => a.recipeId || a.note)).toBe(true);
    expect(res.notes).toContain('ajoutez des recettes avec viande');
  });
});
