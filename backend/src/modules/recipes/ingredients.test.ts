import { describe, expect, it } from 'vitest';
import {
  agreeName,
  exclusionsFor,
  formatIngredientDisplay,
  gramsPerPieceFor,
  guessCourse,
  guessEmoji,
  inferMarkers,
  isCompatible,
  isNotPurchasedKey,
  isPantryStapleKey,
  keyOf,
  normalizeMarkers,
  normalizeUnitLoose,
  parseIngredientText,
  startsWithQuantity,
} from './ingredients';
import { parseDurationFr, parseRecipeTextFallback } from './fallback';
import { parseRecipeDraft } from './draft';
import { frTypo } from './typo';
import { pickCandidate, searchTextForKey } from './matching';
import { pricePerThousand, quantityCost, soldByPiece } from './pricing';
import { RecipeInputSchema } from './schemas';
import { STARTER_RECIPES } from './starter';
import type { ProductSummary } from '@shared/api-types';

const NBSP = '\u00a0';

describe('keyOf', () => {
  it('normalise accents, ligatures, pluriels et articles', () => {
    expect(keyOf('Œufs')).toBe('oeuf');
    expect(keyOf('Pommes de terre')).toBe('pomme de terre');
    expect(keyOf('Crème fraîche')).toBe('creme fraiche');
    expect(keyOf('des lardons fumés')).toBe('lardon fume');
    expect(keyOf('Bœuf haché')).toBe('boeuf hache');
  });
});

describe('parseIngredientText', () => {
  const cases: [string, { name: string; quantity: number | null; unit: string | null; note?: string | null }][] = [
    ['200 g de penne', { name: 'penne', quantity: 200, unit: 'g' }],
    ['200g de lardons (fumés)', { name: 'lardons', quantity: 200, unit: 'g', note: 'fumés' }],
    ['2 oignons, émincés', { name: 'oignons', quantity: 2, unit: null, note: 'émincés' }],
    ["1 c. à soupe d'huile d'olive", { name: "huile d'olive", quantity: 1, unit: 'cas' }],
    ['1 cuillère à café de cumin', { name: 'cumin', quantity: 1, unit: 'cac' }],
    ['une pincée de sel', { name: 'sel', quantity: 1, unit: 'pincee' }],
    ['½ citron', { name: 'citron', quantity: 0.5, unit: null }],
    ['1½ l de lait', { name: 'lait', quantity: 1.5, unit: 'l' }],
    ['1/2 l de lait', { name: 'lait', quantity: 0.5, unit: 'l' }],
    ['1,5 kg de pommes de terre', { name: 'pommes de terre', quantity: 1.5, unit: 'kg' }],
    ['Penne : 200 g', { name: 'penne', quantity: 200, unit: 'g' }],
    ["3 gousses d'ail", { name: 'ail', quantity: 3, unit: 'gousse' }],
    ['2 filets de poulet', { name: 'filets de poulet', quantity: 2, unit: null }],
    ["un filet d'huile d'olive", { name: "huile d'olive", quantity: 1, unit: 'filet' }],
    ['3 noix', { name: 'noix', quantity: 3, unit: null }],
    ['1 noix de beurre', { name: 'beurre', quantity: 1, unit: 'noix' }],
    ['2 x 100 g de jambon', { name: 'jambon', quantity: 200, unit: 'g' }],
    ['2 à 3 tomates', { name: 'tomates', quantity: 3, unit: null }],
    ['deux oignons rouges', { name: 'oignons rouges', quantity: 2, unit: null }],
    ['1 brique de crème liquide', { name: 'crème liquide', quantity: 1, unit: 'boite' }],
    ['4 tranches de jambon', { name: 'jambon', quantity: 4, unit: 'tranche' }],
    ['un peu de persil', { name: 'persil', quantity: null, unit: null }],
    ['sel', { name: 'sel', quantity: null, unit: null }],
    ['- 3 œufs', { name: 'œufs', quantity: 3, unit: null }],
    ['10 grammes de beurre', { name: 'beurre', quantity: 10, unit: 'g' }],
  ];
  it.each(cases)('%s', (line, expected) => {
    const p = parseIngredientText(line);
    expect(p.name).toBe(expected.name);
    expect(p.quantity).toBe(expected.quantity);
    expect(p.unit).toBe(expected.unit);
    if (expected.note !== undefined) expect(p.note).toBe(expected.note);
  });

  it('reconnaît une ligne qui commence par une quantité', () => {
    expect(startsWithQuantity('200 g de penne')).toBe(true);
    expect(startsWithQuantity('trois carottes')).toBe(true);
    expect(startsWithQuantity('Faire cuire les pâtes')).toBe(false);
  });

  it('unités souples', () => {
    expect(normalizeUnitLoose('c. à soupe')).toBe('cas');
    expect(normalizeUnitLoose('grammes')).toBe('g');
    expect(normalizeUnitLoose('brique')).toBe('boite');
    expect(normalizeUnitLoose('paquet')).toBe('sachet');
    expect(normalizeUnitLoose('litre')).toBe('l');
    expect(normalizeUnitLoose('bidule')).toBeNull();
  });
});

describe('formatIngredientDisplay', () => {
  it('libellés français', () => {
    expect(formatIngredientDisplay('penne', 200, 'g')).toBe('200 g de penne');
    expect(formatIngredientDisplay('oignon', 2, null)).toBe('2 oignons');
    expect(formatIngredientDisplay('oignons', 1, null)).toBe('1 oignon');
    expect(formatIngredientDisplay('pomme de terre', 3, 'piece')).toBe('3 pommes de terre');
    expect(formatIngredientDisplay('oignon rouge', 2, null)).toBe('2 oignons rouges');
    expect(formatIngredientDisplay("huile d'olive", 1, 'cas')).toBe("1 c. à soupe d'huile d'olive");
    expect(formatIngredientDisplay('herbes de Provence', 1, 'cac')).toBe("1 c. à café d'herbes de Provence");
    expect(formatIngredientDisplay('haricots verts', 300, 'g')).toBe('300 g de haricots verts');
    expect(formatIngredientDisplay('ail', 3, 'gousse')).toBe("3 gousses d'ail");
    expect(formatIngredientDisplay('sel', 1, 'pincee')).toBe('1 pincée de sel');
    expect(formatIngredientDisplay('citron', 0.5, null)).toBe('½ citron');
    expect(formatIngredientDisplay('œufs', 1, null)).toBe('1 œuf');
    expect(formatIngredientDisplay('Penne', 1500, 'g')).toBe('1,5 kg de penne');
    expect(formatIngredientDisplay('lait', 1250, 'ml')).toBe('1,25 L de lait');
    expect(formatIngredientDisplay('poivre', null, null)).toBe('poivre');
    expect(formatIngredientDisplay('gâteau', 2, null)).toBe('2 gâteaux');
  });

  it('accord du groupe nominal de tête seulement', () => {
    expect(agreeName("jaune d'œuf", 2)).toBe("jaunes d'œuf");
    expect(agreeName('pavés de saumon', 1)).toBe('pavé de saumon');
    expect(agreeName('radis', 1)).toBe('radis');
  });
});

describe('produits de base, eau, poids à la pièce', () => {
  it('produits de base', () => {
    for (const n of ['sel', 'gros sel', 'poivre noir', "huile d'olive", 'cumin en poudre', 'vinaigre de vin', 'noix de muscade']) expect(isPantryStapleKey(keyOf(n))).toBe(true);
    for (const n of ['poivron rouge', 'sucre', 'farine', 'beurre', 'eau']) expect(isPantryStapleKey(keyOf(n))).toBe(false);
  });
  it("l'eau du robinet ne s'achète pas", () => {
    expect(isNotPurchasedKey(keyOf('eau'))).toBe(true);
    expect(isNotPurchasedKey(keyOf('eau froide'))).toBe(true);
    expect(isNotPurchasedKey(keyOf('eau gazeuse'))).toBe(false);
  });
  it('poids moyens', () => {
    expect(gramsPerPieceFor('oeuf')).toBe(60);
    expect(gramsPerPieceFor(keyOf('poulet fermier'))).toBe(1500);
    expect(gramsPerPieceFor(keyOf('cube de bouillon de légumes'))).toBe(10);
    expect(gramsPerPieceFor(keyOf('truc inconnu'))).toBeNull();
  });
});

describe('allergènes et régimes', () => {
  it('déduits des ingrédients', () => {
    expect(inferMarkers(['lardon fume', 'oeuf', 'parmesan rape', 'spaghetti'])).toEqual({
      allergens: ['gluten', 'oeufs', 'lait'],
      dietFlags: ['porc', 'viande', 'oeuf', 'laitier', 'gluten'],
    });
    expect(inferMarkers(['lait de coco', 'lentille corail', 'curry en poudre'])).toEqual({ allergens: [], dietFlags: [] });
    expect(inferMarkers(['noix de muscade', 'noix de coco'])).toEqual({ allergens: [], dietFlags: [] });
    expect(inferMarkers(['noix', 'amande'])).toEqual({ allergens: ['fruits_a_coque'], dietFlags: [] });
    expect(inferMarkers(['beurre de cacahuete']).allergens).toEqual(['arachides']);
    expect(inferMarkers(['jambon de dinde']).dietFlags).toEqual(['volaille', 'viande']);
    expect(inferMarkers(['vinaigre de vin']).dietFlags).toEqual([]);
    expect(inferMarkers(['vin blanc'])).toEqual({ allergens: ['sulfites'], dietFlags: ['alcool'] });
    expect(inferMarkers(['crevette', 'moule'])).toEqual({ allergens: ['crustaces', 'mollusques'], dietFlags: ['fruits_de_mer'] });
    expect(inferMarkers(['saumon'])).toEqual({ allergens: ['poissons'], dietFlags: ['poisson'] });
    expect(inferMarkers(['penne sans gluten']).allergens).toEqual([]);
    expect(inferMarkers(['steak vegetal']).dietFlags).toEqual([]);
    expect(inferMarkers(['tomate coeur de boeuf']).dietFlags).toEqual([]);
    // Sans lactose : allergène lait conservé, compatible avec le régime sans lactose
    expect(inferMarkers(['creme fraiche sans lactose', 'lardon'])).toEqual({ allergens: ['lait'], dietFlags: ['porc', 'viande'] });
  });

  it('cohérence allergènes <-> marqueurs', () => {
    expect(normalizeMarkers([], ['porc'])).toEqual({ allergens: [], dietFlags: ['porc', 'viande'] });
    expect(normalizeMarkers(['oeufs'], ['laitier'])).toEqual({ allergens: ['oeufs', 'lait'], dietFlags: ['oeuf', 'laitier'] });
    expect(normalizeMarkers(['crustaces'], []).dietFlags).toEqual(['fruits_de_mer']);
  });

  it('exclusions des personnes', () => {
    const ex = exclusionsFor([
      { allergens: ['lait'], diets: [] },
      { allergens: [], diets: ['vegetarien'] },
    ]);
    // Végétarien : le poisson est exclu (marqueur et allergène).
    expect(ex.allergens).toEqual(['poissons', 'lait']);
    expect(ex.flags).toEqual(expect.arrayContaining(['viande', 'porc', 'poisson', 'laitier']));
    expect(isCompatible({ allergens: [], dietFlags: [] }, ex)).toBe(true);
    expect(isCompatible({ allergens: ['lait'], dietFlags: ['laitier'] }, ex)).toBe(false);
    expect(isCompatible({ allergens: [], dietFlags: ['volaille', 'viande'] }, ex)).toBe(false);
    expect(exclusionsFor([{ allergens: [], diets: ['sans_gluten'] }]).allergens).toEqual(['gluten']);
  });
});

describe('typographie', () => {
  it('espaces insécables et apostrophes', () => {
    expect(frTypo("Préparer la vinaigrette : mélanger l'huile ; cuire à 180 °C pendant 1 h 15 !")).toBe(
      `Préparer la vinaigrette${NBSP}: mélanger l’huile\u202f; cuire à 180${NBSP}°C pendant 1${NBSP}h${NBSP}15\u202f!`,
    );
    expect(frTypo('« bon »')).toBe(`«${NBSP}bon${NBSP}»`);
  });
});

describe('analyse de repli (sans IA)', () => {
  it('durées', () => {
    expect(parseDurationFr('1 h 30')).toBe(90);
    expect(parseDurationFr('1h30')).toBe(90);
    expect(parseDurationFr('45 min')).toBe(45);
    expect(parseDurationFr('une heure et demie')).toBe(90);
    expect(parseDurationFr('une demi-heure')).toBe(30);
    expect(parseDurationFr('3 haricots')).toBeNull();
  });

  it('recette structurée avec sections', () => {
    const d = parseRecipeTextFallback(
      `Pâtes carbonara (4 personnes)
Préparation : 10 min
Cuisson : 15 min
Ingrédients
400 g de spaghetti
200 g de lardons
3 œufs
60 g de parmesan
Sel, poivre
Préparation
1. Cuire les pâtes 10 minutes.
2. Faire dorer les lardons.
3. Mélanger les œufs et le parmesan, puis tout mélanger.`,
      'Analyse simplifiée.',
    );
    expect(d.title).toBe('Pâtes carbonara');
    expect(d.servings).toBe(4);
    expect(d.prepMinutes).toBe(10);
    expect(d.cookMinutes).toBe(15);
    expect(d.ingredients.map((i) => i.name)).toEqual(['spaghetti', 'lardons', 'œufs', 'parmesan', 'sel', 'poivre']);
    expect(d.ingredients[0]).toMatchObject({ quantity: 400, unit: 'g', pantryStaple: false });
    expect(d.ingredients[4]).toMatchObject({ quantity: null, pantryStaple: true });
    expect(d.steps).toHaveLength(3);
    expect(d.steps?.[0]).toEqual({ text: 'Cuire les pâtes 10 minutes.', minutes: 10 });
    expect(d.allergens).toEqual(['gluten', 'oeufs', 'lait']);
    expect(d.dietFlags).toContain('porc');
    expect(d.emoji).toBe('🍝');
    expect(d.assumptions?.[0]).toBe('Analyse simplifiée.');
    expect(RecipeInputSchema.safeParse(d).success).toBe(true);
  });

  it('dictée en une phrase', () => {
    const d = parseRecipeTextFallback('Le gratin de la grand-mère : pommes de terre, crème, lardons, une heure au four', 'x');
    expect(d.title).toBe('Le gratin de la grand-mère');
    expect(d.ingredients.map((i) => i.name)).toEqual(['pommes de terre', 'crème', 'lardons']);
    expect(d.cookMinutes).toBe(60);
    expect(d.servings).toBe(4);
    expect(d.assumptions).toContain(`Nombre de portions non précisé${NBSP}: 4 par défaut.`);
  });

  it('lignes sans section', () => {
    const d = parseRecipeTextFallback('Omelette\n6 oeufs\nSel, poivre\nBattre les œufs.\nCuire 5 minutes à la poêle.', 'x');
    expect(d.ingredients.map((i) => i.name)).toEqual(['oeufs', 'sel', 'poivre']);
    expect(d.steps?.map((s) => s.text)).toEqual(['Battre les œufs.', 'Cuire 5 minutes à la poêle.']);
  });
});

describe('parseRecipeDraft', () => {
  it('normalise une sortie approximative', () => {
    const d = parseRecipeDraft({
      title: 'gratin de courgettes',
      emoji: 'gratin',
      servings: '6',
      prepMinutes: 15.4,
      cookMinutes: 9999,
      difficulty: 5,
      course: 'plat',
      tags: ['Four', 'four', 'Été'],
      steps: ['Préchauffer le four.', { text: 'Cuire 30 minutes.', minutes: 30 }, { text: '' }],
      allergens: ['lait', 'inconnu'],
      dietFlags: ['laitier', 'xxx'],
      ingredients: [
        { name: 'courgettes', quantity: '1,5', unit: 'kilo' },
        { name: 'crème fraîche', quantity: 20, unit: 'centilitres' },
        { name: '100 g de gruyère râpé', quantity: null, unit: null },
        { name: 'œufs', quantity: 2, unit: 'brouette' },
        { name: '' },
        '1 pincée de sel',
      ],
      assumptions: ['Quantité de crème estimée.'],
    });
    expect(d.title).toBe('Gratin de courgettes');
    expect(d.emoji).toBe('🥘');
    expect(d.servings).toBe(6);
    expect(d.prepMinutes).toBe(15);
    expect(d.cookMinutes).toBeNull();
    expect(d.difficulty).toBeNull();
    expect(d.course).toBe('main');
    expect(d.tags).toEqual(['four', 'été']);
    expect(d.steps).toEqual([{ text: 'Préchauffer le four.' }, { text: 'Cuire 30 minutes.', minutes: 30 }]);
    expect(d.ingredients.map((i) => [i.name, i.quantity, i.unit])).toEqual([
      ['courgettes', 1.5, 'kg'],
      ['crème fraîche', 20, 'cl'],
      ['gruyère râpé', 100, 'g'],
      ['œufs', 2, null],
      ['sel', 1, 'pincee'],
    ]);
    expect(d.ingredients[3].gramsPerPiece).toBe(60);
    expect(d.ingredients[4].pantryStaple).toBe(true);
    expect(d.allergens).toEqual(['oeufs', 'lait']);
    expect(d.dietFlags).toEqual(['oeuf', 'laitier']);
    expect(d.origin).toBe('family');
    expect(RecipeInputSchema.safeParse(d).success).toBe(true);
  });

  it('rejette une sortie inexploitable (déclenche le réessai Gemini)', () => {
    expect(() => parseRecipeDraft('texte')).toThrow();
    expect(() => parseRecipeDraft({ title: '', ingredients: [] })).toThrow(/titre/);
    expect(() => parseRecipeDraft({ title: 'Plat', ingredients: 'non' })).toThrow(/ingredients/);
    expect(() => parseRecipeDraft({ title: 'Plat', ingredients: [], steps: [] })).toThrow();
    expect(() => parseRecipeDraft({ title: 'Plat', ingredients: [{ name: 'riz' }], steps: [] }, { requireComplete: true })).toThrow(/incomplète/);
  });
});

describe('rapprochement : choix du candidat', () => {
  const product = (id: number, over: Partial<ProductSummary> = {}): ProductSummary => ({
    id,
    ean: String(id),
    label: `P${id}`,
    labelLong: null,
    rayon: 'epicerie_salee',
    isFood: true,
    imageUrl: null,
    priceCents: 100,
    priceSource: 'drive',
    packQty: 500,
    packUnit: 'g',
    packCount: null,
    unitPriceCents: 200,
    unitPriceUnit: 'kg',
    available: true,
    ...over,
  });
  it('préfère un produit chiffrable proche du meilleur score', () => {
    const cands = [
      { product: product(1, { packQty: null, packUnit: null }), score: 0.8 },
      { product: product(2), score: 0.7 },
    ];
    expect(pickCandidate(cands, { baseUnit: 'g' })?.product.id).toBe(2);
    expect(pickCandidate([{ product: product(1, { packQty: null, packUnit: null }), score: 0.8 }, { product: product(2), score: 0.5 }])?.product.id).toBe(1);
    expect(pickCandidate([{ product: product(3), score: 0.2 }])).toBeNull();
  });
  it('retient le moins cher au kilo parmi les candidats équivalents', () => {
    const cands = [
      { product: product(1, { label: 'PAVES DE SAUMON BIO 200G', priceCents: 869, packQty: 200 }), score: 0.56 },
      { product: product(2, { label: 'PAVE SAUMON PECHE OCEAN 300G', priceCents: 519, packQty: 300 }), score: 0.48 },
      { product: product(3, { label: 'SAUMON FUME 4 TRANCHES', priceCents: 300, packQty: 120 }), score: 0.3 },
    ];
    expect(pickCandidate(cands, { key: 'pave de saumon', baseUnit: 'piece', gramsPerPiece: 130 })?.product.id).toBe(2);
  });
  it('écarte les variantes non demandées et les produits incompatibles', () => {
    const beurres = [
      { product: product(1, { label: 'BEURRE ALLEGE 60%MG 250G', priceCents: 177, packQty: 250 }), score: 0.61 },
      { product: product(2, { label: 'BEURRE DOUX 500G', priceCents: 526, packQty: 500 }), score: 0.59 },
    ];
    expect(pickCandidate(beurres, { key: 'beurre', baseUnit: 'g' })?.product.id).toBe(2);
    expect(pickCandidate(beurres, { key: 'beurre allege', baseUnit: 'g' })?.product.id).toBe(1);
    const jambons = [
      { product: product(1, { label: 'JAMBON SEC SUPERIEUR 4T 100G', priceCents: 208, packQty: 100 }), score: 0.8 },
      { product: product(2, { label: 'JAMBON SUPERIEUR AC 4T 160G', priceCents: 199, packQty: 160 }), score: 0.75 },
    ];
    expect(pickCandidate(jambons, { key: 'jambon blanc', baseUnit: 'piece', gramsPerPiece: 45 })?.product.id).toBe(2);
    const offres = [
      { product: product(1, { label: 'JAMBON SUPERIEUR 4T 160G', priceCents: 199, packQty: 160 }), score: 0.75 },
      { product: product(2, { label: '#AGD JAMBON SUPERIEUR 4T 160G', priceCents: 120, packQty: 160 }), score: 0.7 },
    ];
    expect(pickCandidate(offres, { key: 'jambon blanc', baseUnit: 'g' })?.product.id).toBe(1);
    const tomates = [
      { product: product(1, { label: 'TOMATE CERISE 250 GR', priceCents: 99, packQty: 250 }), score: 0.66 },
      { product: product(2, { label: 'TOMATE RONDE GRAPPE 750G', priceCents: 449, packQty: 750 }), score: 0.58 },
    ];
    expect(pickCandidate(tomates, { key: 'tomate', baseUnit: 'piece', gramsPerPiece: 120 })?.product.id).toBe(2);
    expect(pickCandidate(tomates, { key: 'tomate cerise', baseUnit: 'g' })?.product.id).toBe(1);
  });
  it('ignore un prix au kilo aberrant (contenance mal lue)', () => {
    const carottes = [
      { product: product(1, { label: 'CAROTTE ECO+ 2KG', priceCents: 229, packQty: 2000 }), score: 0.83 },
      { product: product(2, { label: 'CAROTTE BIO VILLAGE', priceCents: 199, packQty: 12000 }), score: 0.75 },
    ];
    expect(pickCandidate(carottes, { key: 'carotte', baseUnit: 'piece', gramsPerPiece: 100 })?.product.id).toBe(1);
    const laits = [
      { product: product(1, { label: 'LAIT DEMI ECREME BTLE 1L ECO+', priceCents: 576, packQty: 1000, packUnit: 'ml' }), score: 0.81 },
      { product: product(2, { label: 'LAIT DEMI-ECREME UHT 10x1L', priceCents: 998, packQty: 10000, packUnit: 'ml' }), score: 0.78 },
      { product: product(3, { label: 'LAIT UHT DEMI ECREME BIO 6X50CL', priceCents: 510, packQty: 3000, packUnit: 'ml' }), score: 0.76 },
    ];
    expect(pickCandidate(laits, { key: 'lait demi-ecreme', baseUnit: 'ml' })?.product.id).toBe(2);
  });
  it('chiffre un légume vendu à la pièce sans contenance', () => {
    const poivron = product(9, { label: 'POIVRON VERT PIECE', rayon: 'fruits_legumes', priceCents: 95, packQty: null, packUnit: null });
    expect(soldByPiece(poivron)).toBe(true);
    expect(soldByPiece(product(11, { label: 'COURGETTE VERTE BIO', rayon: 'fruits_legumes', packQty: null, packUnit: null }))).toBe(false);
    expect(quantityCost(2, 'piece', null, poivron, 150)).toBe(190);
    expect(quantityCost(300, 'g', 'g', poivron, 150)).toBeNull();
    expect(quantityCost(4, 'piece', 'brin', product(10, { label: 'THYM', rayon: 'condiments_sauces', packQty: null, packUnit: null }), 1)).toBeNull();
  });
  it('herbes fraîches : une pièce du produit est un bouquet ou un pot, pas un brin', () => {
    const bouquet = product(20, { label: 'Persil frais (bouquet)', rayon: 'fruits_legumes', priceCents: 99, packQty: 1, packUnit: 'piece' });
    const pot = product(21, { label: 'Basilic frais (pot)', rayon: 'fruits_legumes', priceCents: 199, packQty: 1, packUnit: 'piece' });
    const barquette = product(22, { label: 'PERSIL PLAT LES CRUDETTES.11G', rayon: 'fruits_legumes', priceCents: 129, packQty: 11, packUnit: 'g' });
    // 3 c. à soupe (45 ml ≈ 9 g) : 9/30 du bouquet ; 6 feuilles (6 g) : 6/20 du pot ; 1 botte : 1 bouquet.
    expect(quantityCost(45, 'ml', 'cas', bouquet, 1, { key: 'persil plat', unit: 'cas' })).toBe(30);
    expect(quantityCost(6, 'piece', 'feuille', pot, 1, { key: 'basilic', unit: 'feuille' })).toBe(60);
    expect(quantityCost(1, 'piece', 'botte', bouquet, 1, { key: 'persil', unit: 'botte' })).toBe(99);
    expect(quantityCost(45, 'ml', 'cas', barquette, 1, { key: 'persil plat', unit: 'cas' })).toBe(106);
    // Sans clé (ancien comportement) : 45 « pièces ».
    expect(quantityCost(45, 'ml', 'cas', bouquet, 1)).toBe(4455);
  });
  it('pièces comptées : l’élément réel du lot prime sur le poids estimé, pas sur une valeur saisie', () => {
    const steaks = product(30, { label: 'Steaks hachés 5 % MG (4 × 100 g)', rayon: 'boucherie', priceCents: 499, packQty: 400, packUnit: 'g', packCount: 4 });
    expect(quantityCost(4, 'piece', null, steaks, 125, { key: 'steak hache', unit: null })).toBe(499);
    expect(quantityCost(4, 'piece', null, steaks, 180, { key: 'steak hache', unit: null })).toBe(898);
    const jambon = product(31, { label: 'JAMBON SUPERIEUR AC 4T VPF 160', rayon: 'charcuterie_traiteur', priceCents: 199, packQty: 160, packUnit: 'g', packCount: 4 });
    expect(quantityCost(4, 'piece', 'tranche', jambon, 45, { key: 'jambon blanc', unit: 'tranche' })).toBe(199);
    // Gousses d'une tête d'ail : l'élément du lot (une tête) n'est pas une gousse.
    const ail = product(32, { label: 'AIL BLANC 3X80G', rayon: 'fruits_legumes', priceCents: 199, packQty: 240, packUnit: 'g', packCount: 3 });
    expect(quantityCost(2, 'piece', 'gousse', ail, 5, { key: 'ail', unit: 'gousse' })).toBe(8);
  });
  it('coût au prix payé (remise immédiate), comparaison au prix en rayon', () => {
    const promo = product(40, { label: 'FARFALLE 500G', priceCents: 100, effectivePriceCents: 50, packQty: 500, packUnit: 'g' });
    expect(quantityCost(400, 'g', 'g', promo, null)).toBe(40);
    expect(quantityCost(400, 'g', 'g', promo, null, { shelfPrice: true })).toBe(80);
    expect(pricePerThousand(promo, 'g', 'g', null)).toBe(200);
  });
  it('termes de recherche', () => {
    expect(searchTextForKey(keyOf('tomates concassées'))).toBe('concasse tomate');
    expect(searchTextForKey(keyOf('parmesan râpé'))).toBe('parmigiano');
    expect(searchTextForKey(keyOf('penne'))).toBe('penne');
  });
});

describe('pack de démarrage', () => {
  it('16 recettes complètes, valides et cohérentes', () => {
    expect(STARTER_RECIPES).toHaveLength(16);
    expect(new Set(STARTER_RECIPES.map((r) => r.title)).size).toBe(16);
    for (const r of STARTER_RECIPES) {
      const parsed = RecipeInputSchema.safeParse(r);
      expect(parsed.success, r.title).toBe(true);
      expect(r.servings).toBe(4);
      expect(r.ingredients.length, r.title).toBeGreaterThanOrEqual(5);
      expect(r.steps?.length, r.title).toBeGreaterThanOrEqual(4);
      expect(r.prepMinutes, r.title).not.toBeNull();
      expect(r.cookMinutes, r.title).not.toBeNull();
      expect(r.emoji, r.title).toBeTruthy();
      // Les allergènes et marqueurs déclarés couvrent ceux déduits des ingrédients.
      const inferred = inferMarkers(r.ingredients.map((i) => keyOf(i.name)));
      for (const a of inferred.allergens) expect(r.allergens, `${r.title} : ${a}`).toContain(a);
      for (const f of inferred.dietFlags) expect(r.dietFlags, `${r.title} : ${f}`).toContain(f);
      // Typographie : pas d'espace ordinaire avant « : » dans les étapes.
      for (const s of r.steps ?? []) expect(s.text, r.title).not.toMatch(/ [:;!?]/);
    }
    const curry = STARTER_RECIPES.find((r) => r.title === 'Curry de lentilles corail')!;
    expect(curry.dietFlags).toEqual([]);
    expect(curry.allergens).toEqual([]);
  });
});

describe('devinettes', () => {
  it('type de plat et emoji', () => {
    expect(guessCourse('Tarte aux pommes')).toBe('dessert');
    expect(guessCourse('Soupe de légumes')).toBe('soup');
    expect(guessCourse('Salade niçoise')).toBe('salad');
    expect(guessCourse('Salade de fruits')).toBe('dessert');
    expect(guessCourse('Poulet basquaise')).toBe('main');
    expect(guessEmoji('Gratin dauphinois')).toBe('🥘');
    expect(guessEmoji('Plat mystère')).toBe('🍽️');
  });
});
