import { describe, expect, it } from 'vitest';
import type { MealNutrition, Nutrition, ProductSummary } from '@shared/api-types';
import { keyOf } from '../recipes/ingredients';
import { RecipeInputSchema } from '../recipes/schemas';
import { prepareRecipe } from '../recipes/service';
import { STARTER_RECIPES } from '../recipes/starter';
import {
  aliasIndex,
  completeNutrition,
  computeNutritionFromRows,
  dayNutritionPerPerson,
  effectiveNutrition,
  findNutritionEntry,
  ingredientGrams,
  isProvidedNutrition,
  NUTRITION_MIN_COVERAGE,
  nutritionEntryById,
  plausibleProductNutrition,
  productIdsNeedingNutrition,
  SLOT_SHARE,
  type NutritionRow,
  type ProductNutrition,
} from './compute';
import { NUTRITION_ENTRIES } from './data';

/** Ligne d'ingrédient comme en base, à partir d'une saisie (prepareRecipe). */
function rowsOf(input: Parameters<typeof RecipeInputSchema.parse>[0]): { rows: NutritionRow[]; servings: number } {
  const p = prepareRecipe(RecipeInputSchema.parse(input));
  return {
    servings: p.servings,
    rows: p.ingredients.map((i) => ({
      ingredient_key: i.ingredientKey,
      quantity_base: i.quantityBase,
      base_unit: i.baseUnit,
      unit: i.unit,
      grams_per_piece: i.gramsPerPiece,
      optional: i.optional,
      pantry_staple: i.pantryStaple,
      note: i.note,
    })),
  };
}

function row(key: string, qty: number | null, base: NutritionRow['base_unit'], extra: Partial<NutritionRow> = {}): NutritionRow {
  return { ingredient_key: key, quantity_base: qty, base_unit: base, unit: null, grams_per_piece: null, optional: false, pantry_staple: false, note: null, ...extra };
}

function product(id: number, over: Partial<ProductSummary> = {}): ProductSummary {
  return {
    id,
    ean: `30000000${id}`,
    label: 'PRODUIT',
    labelLong: null,
    rayon: 'epicerie_salee',
    isFood: true,
    imageUrl: null,
    priceCents: 200,
    priceSource: 'drive',
    packQty: 500,
    packUnit: 'g',
    packCount: 1,
    unitPriceCents: 400,
    unitPriceUnit: 'kg',
    available: true,
    ...over,
  };
}

const starter = (title: string) => {
  const r = STARTER_RECIPES.find((x) => x.title === title);
  if (!r) throw new Error(title);
  return rowsOf({ ...r, origin: 'import' });
};

describe('table de référence', () => {
  it('compte ≈ 200 ingrédients courants aux identifiants uniques', () => {
    expect(NUTRITION_ENTRIES.length).toBeGreaterThanOrEqual(200);
    expect(new Set(NUTRITION_ENTRIES.map((e) => e.id)).size).toBe(NUTRITION_ENTRIES.length);
  });

  it('a des valeurs cohérentes (sucres ≤ glucides, saturés ≤ lipides, énergie ≈ 4P + 4G + 9L + 2F)', () => {
    for (const e of NUTRITION_ENTRIES) {
      const [kcal, p, c, sugars, f, sat, fiber, salt] = e.n;
      for (const v of e.n) expect(v, e.id).toBeGreaterThanOrEqual(0);
      expect(sugars, e.id).toBeLessThanOrEqual(c);
      expect(sat, e.id).toBeLessThanOrEqual(f);
      expect(p + c + f + fiber + salt, e.id).toBeLessThanOrEqual(100.5);
      if (!e.noEnergyCheck) {
        const est = 4 * p + 4 * c + 9 * f + 2 * fiber;
        expect(Math.abs(est - kcal), `${e.id} : ${kcal} kcal annoncées, ${est} d'après les macronutriments`).toBeLessThanOrEqual(Math.max(15, 0.12 * kcal));
      }
      for (const [, id] of e.variants ?? []) expect(nutritionEntryById(id), `${e.id} → ${id}`).not.toBeNull();
      if (e.density != null) expect(e.density, e.id).toBeGreaterThan(0.1);
      if (e.edible != null) expect(e.edible, e.id).toBeLessThanOrEqual(1);
    }
  });

  it('chaque alias désigne sa propre entrée (pas de collision ni de variante qui le détourne)', () => {
    const problems: string[] = [];
    for (const e of NUTRITION_ENTRIES) {
      for (const alias of [...e.aliases, ...(e.exact ?? [])]) {
        const found = findNutritionEntry(keyOf(alias));
        if (found?.id !== e.id) problems.push(`${alias} (${e.id}) → ${found?.id ?? 'rien'}`);
      }
    }
    expect(problems).toEqual([]);
    expect(aliasIndex().size).toBeGreaterThan(900);
  });

  it.each([
    ['spaghetti', 'pates_seches'],
    ['pate', 'pates_seches'],
    ['tagliatelle fraiche', 'pates_fraiches'],
    ['pate brisee', 'pate_brisee'],
    ['pate de campagne', 'pate_campagne'],
    ['pate de curry', null],
    ['riz basmati', 'riz'],
    ['riz complet', 'riz_complet'],
    ['pomme de terre', 'pomme_de_terre'],
    ['pomme golden', 'pomme'],
    ['gros oignon', 'oignon'],
    ['oignon rouge', 'oignon'],
    ['carotte', 'carotte'],
    ['tomate', 'tomate'],
    ['tomate concassee', 'tomates_conserve'],
    ['courgette', 'courgette'],
    ['champignon de paris', 'champignon'],
    ['lentille corail', 'lentilles'],
    ['lentille cuite', 'lentilles_cuites'],
    ['pois chiche', 'pois_chiches'],
    ['pois chiche sec', 'pois_chiches_secs'],
    ['blanc de poulet', 'blanc_poulet'],
    ['poulet emince', 'blanc_poulet'],
    ['poulet fermier', 'poulet_entier'],
    ['cuisse de poulet', 'cuisse_poulet'],
    ['boeuf hache', 'boeuf_hache_15'],
    ['boeuf hache 5', 'boeuf_hache_5'],
    ['steak hache 15', 'boeuf_hache_15'],
    ['viande hachee 20', 'boeuf_hache_20'],
    ['echine de porc', 'echine'],
    ['lardon fume', 'lardons'],
    ['jambon blanc', 'jambon_blanc'],
    ['jambon de bayonne', 'jambon_cru'],
    ['jambon cru', 'jambon_cru'],
    ['pave de saumon', 'saumon'],
    ['saumon fume', 'saumon_fume'],
    ['thon au naturel', 'thon_naturel'],
    ["thon a l'huile", 'thon_huile'],
    ['filet de cabillaud', 'poisson_blanc'],
    ['dos de colin', 'poisson_blanc'],
    ['oeuf', 'oeuf'],
    ["jaune d'oeuf", 'jaune_oeuf'],
    ['lait', 'lait_demi'],
    ['lait entier', 'lait_entier'],
    ['lait demi-ecreme', 'lait_demi'],
    ['lait ecreme', 'lait_ecreme'],
    ['lait de coco', 'lait_coco'],
    ["lait d'avoine", 'boisson_vegetale'],
    ['creme fraiche epaisse', 'creme_30'],
    ['creme liquide entiere', 'creme_30'],
    ['creme fraiche legere', 'creme_15'],
    ['creme liquide 15', 'creme_15'],
    ['beurre', 'beurre'],
    ['beurre demi-sel', 'beurre_demi_sel'],
    ["huile d'olive", 'huile_olive'],
    ['huile de tournesol', 'huile'],
    ['huile pour friture', 'huile_friture'],
    ['emmental rape', 'emmental'],
    ['parmesan rape', 'parmesan'],
    ['mozzarella', 'mozzarella'],
    ['chevre frais', 'chevre_frais'],
    ['farine', 'farine'],
    ['sucre en poudre', 'sucre'],
    ['sucre glace', 'sucre_glace'],
    ['pain', 'pain'],
    ['pain de mie', 'pain_mie'],
    ['noix de muscade', 'epices'],
    ['noix', 'noix'],
    ['gousse d\'ail', 'ail'],
    ['jus de citron', 'citron'],
    ['gingembre en poudre', 'epices'],
    ['persil seche', 'herbes_sechees'],
    ['gros sel', 'gros_sel'],
    ['eau', 'eau'],
    ['cube de bouillon de legume', 'bouillon'],
    ['feuille de brick', 'feuille_brick'],
    ['nems au porc', null],
  ])('« %s » → %s', (key, id) => {
    expect(findNutritionEntry(keyOf(key))?.id ?? null).toBe(id);
  });
});

describe('poids consommé', () => {
  it('convertit volumes (densité), pièces (poids, part comestible) et poids', () => {
    expect(ingredientGrams(row("huile d'olive", 30, 'ml', { unit: 'cas' }), findNutritionEntry("huile d'olive")).grams).toBeCloseTo(27.6, 5);
    expect(ingredientGrams(row('farine', 15, 'ml', { unit: 'cas' }), findNutritionEntry('farine')).grams).toBeCloseTo(8.25, 5);
    expect(ingredientGrams(row('oeuf', 3, 'piece', { grams_per_piece: 60 }), findNutritionEntry('oeuf')).grams).toBeCloseTo(158.4, 5);
    // Os du poulet entier : part comestible appliquée au poids.
    expect(ingredientGrams(row('poulet', 1500, 'g'), findNutritionEntry('poulet')).grams).toBeCloseTo(975, 5);
    expect(ingredientGrams(row('pomme de terre', 1000, 'g'), findNutritionEntry('pomme de terre')).grams).toBe(1000);
  });

  it('retient le poids réel d’un conditionnement ou d’une tranche', () => {
    expect(ingredientGrams(row('thon au naturel', 1, 'piece', { unit: 'boite' }), findNutritionEntry('thon au naturel')).grams).toBe(110);
    // « pain » : estimation générique 400 g la pièce, mais une tranche pèse 35 g.
    expect(ingredientGrams(row('pain', 4, 'piece', { unit: 'tranche', grams_per_piece: 400 }), findNutritionEntry('pain')).grams).toBe(140);
    expect(ingredientGrams(row('sucre vanille', 1, 'piece', { unit: 'sachet' }), findNutritionEntry('sucre vanille')).grams).toBe(7.5);
    // Taille d'un élément du produit (« 4 × 100 g ») à défaut de poids connu.
    const p = product(7, { packQty: 400, packCount: 4 });
    expect(ingredientGrams(row('steak de soja', 2, 'piece'), findNutritionEntry('steak de soja'), p).grams).toBe(200);
  });

  it('ne compte que le sel absorbé de l’eau de cuisson et l’huile absorbée en friture', () => {
    expect(ingredientGrams(row('gros sel', 15, 'ml', { unit: 'cas' }), findNutritionEntry('gros sel')).grams).toBeCloseTo(3.3, 5);
    expect(ingredientGrams(row('sel', 10, 'g', { note: "pour l'eau de cuisson" }), findNutritionEntry('sel')).grams).toBeCloseTo(2, 5);
    expect(ingredientGrams(row('sel', 5, 'ml', { unit: 'cac' }), findNutritionEntry('sel')).grams).toBeCloseTo(6, 5);
    expect(ingredientGrams(row('huile de friture', 1000, 'ml'), findNutritionEntry('huile de friture')).grams).toBeCloseTo(110.4, 5);
  });

  it('distingue le bouillon prêt (volume) du cube ou de la poudre', () => {
    const { rows } = rowsOf({ title: 'Bouillon', servings: 1, ingredients: [{ name: 'bouillon de volaille', quantity: 50, unit: 'cl' }] });
    const liquid = computeNutritionFromRows(rows, 1);
    expect(liquid.perServing?.kcal).toBe(25);
    expect(liquid.perServing?.salt).toBeCloseTo(4.5, 2);
    const cube = computeNutritionFromRows(rowsOf({ title: 'Cube', servings: 1, ingredients: [{ name: 'cube de bouillon', quantity: 1 }] }).rows, 1);
    expect(cube.perServing?.salt).toBeCloseTo(5.5, 2);
  });
});

describe('apports d’une recette', () => {
  it('pâtes carbonara ≈ 600–800 kcal par portion, ~30 g de protéines, tout chiffré', () => {
    const { rows, servings } = starter('Pâtes carbonara');
    const c = computeNutritionFromRows(rows, servings);
    expect(c.coverage).toBe(1);
    expect(c.perServing?.kcal).toBeGreaterThanOrEqual(600);
    expect(c.perServing?.kcal).toBeLessThanOrEqual(800);
    expect(c.perServing?.proteins).toBeGreaterThan(25);
    expect(c.perServing?.proteins).toBeLessThan(35);
    expect(c.perServing?.carbs).toBeGreaterThan(60);
    // 1 c. à soupe de gros sel dans l'eau de cuisson : seule une petite part est absorbée.
    expect(c.perServing?.salt).toBeLessThan(3);
    expect(Object.keys(c.perServing ?? {}).sort()).toEqual(['carbs', 'fat', 'fiber', 'kcal', 'proteins', 'salt', 'saturatedFat', 'sugars']);
  });

  it('chiffre les 16 recettes du pack de démarrage avec des valeurs plausibles', () => {
    const ranges: Record<string, [number, number, number]> = {
      // [kcal min, kcal max, protéines min]
      'Pâtes carbonara': [600, 800, 25],
      'Gratin dauphinois': [400, 650, 8],
      'Poulet rôti et pommes de terre': [600, 850, 40],
      'Quiche lorraine': [500, 700, 15],
      'Chili con carne': [600, 850, 30],
      'Soupe de légumes': [100, 250, 3],
      'Omelette aux champignons': [150, 300, 12],
      'Croque-monsieur': [330, 500, 18],
      'Hachis parmentier': [600, 800, 28],
      'Salade niçoise': [250, 450, 15],
      'Lasagnes bolognaise': [800, 1050, 40],
      'Crêpes': [380, 550, 12],
      'Curry de lentilles corail': [600, 800, 18],
      'Saumon en papillote et riz': [450, 650, 25],
      'Tarte aux pommes': [350, 520, 2],
      'Risotto aux champignons': [400, 600, 10],
    };
    expect(Object.keys(ranges).sort()).toEqual(STARTER_RECIPES.map((r) => r.title).sort());
    for (const r of STARTER_RECIPES) {
      const { rows, servings } = starter(r.title);
      const c = computeNutritionFromRows(rows, servings);
      const [min, max, prot] = ranges[r.title];
      expect(c.coverage, r.title).toBeGreaterThanOrEqual(0.95);
      expect(c.perServing?.kcal, r.title).toBeGreaterThanOrEqual(min);
      expect(c.perServing?.kcal, r.title).toBeLessThanOrEqual(max);
      expect(c.perServing?.proteins, r.title).toBeGreaterThanOrEqual(prot);
      expect(c.perServing?.salt, r.title).toBeLessThan(4);
    }
  });

  it('ignore les facultatifs et l’eau, et met les portions à l’échelle', () => {
    const base = rowsOf({ title: 'Riz', servings: 2, ingredients: [{ name: 'riz', quantity: 200, unit: 'g' }, { name: 'eau', quantity: 1, unit: 'l' }] });
    const withOptional = rowsOf({
      title: 'Riz',
      servings: 2,
      ingredients: [{ name: 'riz', quantity: 200, unit: 'g' }, { name: 'eau', quantity: 1, unit: 'l' }, { name: 'parmesan', quantity: 50, unit: 'g', optional: true }],
    });
    const a = computeNutritionFromRows(base.rows, 2);
    expect(a.perServing?.kcal).toBe(355);
    expect(a.coverage).toBe(1);
    expect(computeNutritionFromRows(withOptional.rows, 2).perServing).toEqual(a.perServing);
    expect(computeNutritionFromRows(base.rows, 4).perServing?.kcal).toBe(178);
  });

  it('couverture partielle : un ingrédient inconnu fait baisser la couverture sans compter', () => {
    const rows = [row('spaghetti', 200, 'g'), row('ingredient mystere', 200, 'g')];
    const c = computeNutritionFromRows(rows, 2);
    expect(c.coverage).toBe(0.5);
    expect(c.perServing?.kcal).toBe(357);
    expect(c.ingredients.find((i) => i.key === 'ingredient mystere')).toMatchObject({ source: null, kcal: null, counted: true });
    // Sous 70 % : aucune valeur affichée.
    expect(effectiveNutrition(null, null, c)).toEqual({ perServing: null, coverage: 0.5, source: null });
    // Quantité inconnue d'un ingrédient principal : 50 g non chiffrés ; sel sans quantité : ignoré.
    const d = computeNutritionFromRows([row('spaghetti', 200, 'g'), row('ingredient mystere', null, null), row('sel', null, null, { pantry_staple: true })], 2);
    expect(d.coverage).toBe(0.8);
    expect(NUTRITION_MIN_COVERAGE).toBe(0.7);
  });

  it('se replie sur les valeurs du produit Leclerc associé (pour 100 g ou 100 ml)', () => {
    const rows = [row('nems au porc', 300, 'g'), row('sauce speciale', 100, 'ml', { unit: 'ml' }), row('riz', 100, 'g')];
    const links = new Map([
      ['nems au porc', { product: product(1) }],
      ['sauce speciale', { product: product(2, { packUnit: 'ml', packQty: 250 }) }],
      ['riz', { product: product(3) }],
    ]);
    expect(productIdsNeedingNutrition(rows, links).sort()).toEqual([1, 2]);
    const pn = new Map<number, ProductNutrition>([
      [1, { nutrition: { kcal: 220, proteins: 9, carbs: 25, fat: 9 }, per: 'g' }],
      [2, { nutrition: { kcal: 80, proteins: 1, carbs: 18, fat: 0.2, salt: 2 }, per: 'ml' }],
    ]);
    const c = computeNutritionFromRows(rows, 1, links, pn);
    expect(c.coverage).toBe(1);
    expect(c.perServing?.kcal).toBe(660 + 80 + 355);
    expect(c.perServing?.salt).toBeCloseTo(2.01, 2);
    expect(c.ingredients.map((i) => i.source)).toEqual(['product', 'product', 'table']);
    // Sans valeurs du produit : inconnu.
    expect(computeNutritionFromRows(rows, 1, links, new Map()).coverage).toBe(0.2);
  });

  it('écarte les valeurs de produit invraisemblables', () => {
    expect(plausibleProductNutrition({ kcal: 359, proteins: 12.5, carbs: 71, fat: 1.5, fiber: 3, salt: 0.01 })).toMatchObject({ kcal: 359 });
    expect(plausibleProductNutrition({ kcal: 120 })).toEqual({ kcal: 120 });
    expect(plausibleProductNutrition({ kcal: 1500 })).toBeNull();
    expect(plausibleProductNutrition({ proteins: 10 })).toBeNull();
    // Énergie « par portion » incohérente avec des macronutriments pour 100 g.
    expect(plausibleProductNutrition({ kcal: 45, proteins: 12, carbs: 70, fat: 2 })).toBeNull();
    expect(plausibleProductNutrition({ kcal: 300, proteins: 80, carbs: 80, fat: 2 })).toBeNull();
  });
});

describe('valeur affichée', () => {
  const calc: { perServing: Nutrition; coverage: number } = {
    perServing: { kcal: 600, proteins: 30, carbs: 70, sugars: 3, fat: 21, saturatedFat: 9, fiber: 3, salt: 2.4 },
    coverage: 0.9,
  };

  it('garde une valeur saisie (différente du dernier calcul) et la complète', () => {
    const typed: Nutrition = { kcal: 520, proteins: 18, carbs: 45, fat: 28 };
    expect(isProvidedNutrition(typed, null)).toBe(true);
    expect(effectiveNutrition(typed, null, calc)).toEqual({
      perServing: { kcal: 520, proteins: 18, carbs: 45, sugars: 3, fat: 28, saturatedFat: 9, fiber: 3, salt: 2.4 },
      coverage: 1,
      source: 'recipe',
    });
    expect(completeNutrition(typed, null)).toEqual(typed);
  });

  it('recalcule une valeur qui n’est que le calcul précédent renvoyé par le formulaire', () => {
    const previous: Nutrition = { kcal: 580, proteins: 29, carbs: 70, sugars: 3, fat: 20, saturatedFat: 9, fiber: 3, salt: 2.4 };
    expect(isProvidedNutrition(previous, { ...previous })).toBe(false);
    expect(effectiveNutrition(previous, previous, calc)).toEqual({ perServing: calc.perServing, coverage: 0.9, source: 'computed' });
    expect(effectiveNutrition(null, null, calc).source).toBe('computed');
  });
});

describe('journée par personne', () => {
  const lunch: MealNutrition = { perPortion: { kcal: 600, proteins: 30, carbs: 70, sugars: 3, fat: 20, saturatedFat: 8, fiber: 3, salt: 2.4 }, coverage: 1, source: 'computed' };
  const dinner: MealNutrition = { perPortion: { kcal: 500, proteins: 20, carbs: 60, sugars: 5, fat: 18, saturatedFat: 6, fiber: 5, salt: 1.6 }, coverage: 0.9, source: 'computed' };
  const persons = [
    { id: 'adulte', name: 'Paul', portionFactor: 1.2, kcalPerDay: 2600 },
    { id: 'enfant', name: 'Léa', portionFactor: 0.85, kcalPerDay: 1800 },
    { id: 'absent', name: 'Zoé', portionFactor: 1, kcalPerDay: 2000 },
  ];

  it('midi + soir ≈ 65 % des besoins', () => {
    expect(SLOT_SHARE.lunch + SLOT_SHARE.dinner).toBeCloseTo(0.65, 5);
    expect(SLOT_SHARE.breakfast + SLOT_SHARE.lunch + SLOT_SHARE.dinner).toBeCloseTo(0.9, 5);
  });

  it('additionne les portions × facteur des repas où chacun est présent (enfant < adulte)', () => {
    const res = dayNutritionPerPerson(persons, [
      { slot: 'lunch', kind: 'recipe', status: 'planned', presentPersonIds: ['adulte', 'enfant'], nutrition: lunch },
      { slot: 'dinner', kind: 'recipe', status: 'cooked', presentPersonIds: ['adulte', 'enfant'], nutrition: dinner },
    ]);
    expect(res.map((p) => p.personId)).toEqual(['adulte', 'enfant']);
    const [paul, lea] = res;
    expect(paul).toMatchObject({ kcal: 1320, kcalTarget: 1690, proteins: 60, targetShare: 0.65, mealCount: 2, missingMeals: 0, kcalPerDay: 2600 });
    expect(lea).toMatchObject({ kcal: 935, kcalTarget: 1170, mealCount: 2 });
    expect(lea.kcal).toBeLessThan(paul.kcal);
    expect(lea.salt).toBeCloseTo(3.4, 2);
  });

  it('ne compte ni les repas sautés ni les repas sans valeurs dans la cible', () => {
    const res = dayNutritionPerPerson(persons, [
      { slot: 'breakfast', kind: 'recipe', status: 'planned', presentPersonIds: ['adulte'], nutrition: null },
      { slot: 'lunch', kind: 'out', status: 'planned', presentPersonIds: ['adulte', 'enfant'], nutrition: null },
      { slot: 'dinner', kind: 'recipe', status: 'planned', presentPersonIds: ['adulte', 'enfant'], nutrition: dinner },
      { slot: 'lunch', kind: 'recipe', status: 'skipped', presentPersonIds: ['absent'], nutrition: lunch },
    ]);
    expect(res.map((p) => p.personId)).toEqual(['adulte', 'enfant']);
    expect(res[0]).toMatchObject({ kcal: 600, kcalTarget: 780, targetShare: 0.3, mealCount: 1, missingMeals: 2 });
    expect(res[1]).toMatchObject({ kcal: 425, kcalTarget: 540, missingMeals: 1 });
  });

  it('se rabat sur un repère adulte × facteur sans besoins connus', () => {
    const [p] = dayNutritionPerPerson([{ id: 'x', name: 'Invité', portionFactor: 1 }], [
      { slot: 'lunch', kind: 'recipe', status: 'planned', presentPersonIds: ['x'], nutrition: lunch },
    ]);
    expect(p).toMatchObject({ kcal: 600, kcalPerDay: 2100, kcalTarget: 740 });
  });
});
