import { describe, expect, it } from 'vitest';
import type { BaseUnit, IngredientDto, ProductSummary, RayonCode, UnitCode } from '@shared/api-types';
import { buildNeedText, consolidateShopping, finalizeLine, formatNeed, linePrice, packagesText, type ConsolidateMeal, type PantryStock } from './consolidate';

/** Texte sans espaces insécables (comparaisons lisibles). */
const plain = (s: string | null | undefined) => (s == null ? s : s.replace(/\u00a0/g, ' '));

let seq = 0;
function prod(p: Partial<ProductSummary> & { id: number; label: string }): ProductSummary {
  return {
    ean: `300${p.id}`,
    labelLong: null,
    rayon: 'epicerie_salee',
    isFood: true,
    imageUrl: null,
    priceCents: 100,
    priceSource: 'drive',
    packQty: null,
    packUnit: null,
    packCount: null,
    unitPriceCents: null,
    unitPriceUnit: null,
    available: true,
    effectivePriceCents: p.priceCents ?? 100,
    promo: null,
    ...p,
  };
}

const TO_BASE: Partial<Record<UnitCode, [BaseUnit, number]>> = {
  g: ['g', 1],
  kg: ['g', 1000],
  ml: ['ml', 1],
  cl: ['ml', 10],
  l: ['ml', 1000],
  piece: ['piece', 1],
  gousse: ['piece', 1],
  tranche: ['piece', 1],
  brin: ['piece', 1],
  feuille: ['piece', 1],
  botte: ['piece', 1],
  cas: ['ml', 15],
  cac: ['ml', 5],
  pincee: ['g', 0.5],
};

function ing(name: string, quantity: number | null, unit: UnitCode | null, extra: Partial<IngredientDto> = {}): IngredientDto {
  const key =
    extra.ingredientKey ??
    name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/œ/g, 'oe')
      .toLowerCase()
      .replace(/s\b/g, '');
  const base = TO_BASE[unit ?? 'piece'];
  return {
    id: `i${++seq}`,
    name,
    ingredientKey: key,
    display: name,
    quantity,
    unit,
    quantityBase: quantity == null || !base ? null : quantity * base[1],
    baseUnit: quantity == null || !base ? null : base[0],
    gramsPerPiece: null,
    optional: false,
    pantryStaple: false,
    rayonHint: null,
    note: null,
    product: null,
    productLinkConfirmed: false,
    costCents: null,
    ...extra,
  };
}

function meal(id: string, ingredients: IngredientDto[], date = '2027-01-04'): ConsolidateMeal {
  return { mealId: id, date, slot: 'dinner', title: `Repas ${id}`, ingredients };
}

const PENNE = prod({ id: 1, label: 'PENNE RIGATE 500G', packQty: 500, packUnit: 'g', priceCents: 129, effectivePriceCents: 129 });
const CREME = prod({ id: 2, label: 'CREME FRAICHE EPAISSE 20CL', rayon: 'cremerie', packQty: 200, packUnit: 'ml', priceCents: 145, effectivePriceCents: 145 });
const OEUFS = prod({ id: 3, label: 'OEUFS FRAIS X6', rayon: 'cremerie', packQty: 6, packUnit: 'piece', packCount: 6, priceCents: 199, effectivePriceCents: 199 });
const COURGETTES = prod({ id: 4, label: 'COURGETTES 1KG', rayon: 'fruits_legumes', packQty: 1000, packUnit: 'g', priceCents: 249, effectivePriceCents: 249 });
const POIVRON = prod({ id: 5, label: 'POIVRON ROUGE PIECE', rayon: 'fruits_legumes', packQty: null, packUnit: null, priceCents: 79, effectivePriceCents: 79 });

describe('consolidateShopping — cumul et conversions', () => {
  it('additionne g et kg du même produit et compte les paquets', () => {
    const r = consolidateShopping([
      meal('m1', [ing('penne', 200, 'g', { product: PENNE })]),
      meal('m2', [ing('penne', 0.3, 'kg', { product: PENNE })]),
    ]);
    expect(r.lines).toHaveLength(1);
    const l = r.lines[0];
    expect(l.neededQty).toBe(500);
    expect(l.baseUnit).toBe('g');
    expect(l.packages).toBe(1);
    expect(l.priceCents).toBe(129);
    expect(l.estimatedCents).toBe(129);
    expect(plain(l.needText)).toBe('500 g nécessaires');
    expect(l.mealIds).toEqual(['m1', 'm2']);
    expect(l.lineKey).toBe('p:1|g');
    expect(l.needText).toBe('500\u00a0g nécessaires');
    expect(l.label).toBe('Penne');
  });

  it('arrondit au conditionnement réel avec une tolérance de 8 %', () => {
    const r1 = consolidateShopping([meal('m1', [ing('penne', 520, 'g', { product: PENNE })])]);
    expect(r1.lines[0].packages).toBe(1);
    const r2 = consolidateShopping([meal('m1', [ing('penne', 1100, 'g', { product: PENNE })])]);
    expect(r2.lines[0].packages).toBe(3);
    expect(r2.lines[0].estimatedCents).toBe(387);
    expect(plain(r2.lines[0].needText)).toBe('1,1 kg nécessaire');
  });

  it('3 recettes avec de la crème = le bon nombre de briques, pas 3', () => {
    const r = consolidateShopping([
      meal('m1', [ing('crème fraîche', 10, 'cl', { product: CREME })]),
      meal('m2', [ing('crème fraîche', 5, 'cl', { product: CREME })]),
      meal('m3', [ing('crème fraîche', 2, 'cas', { product: CREME })]),
    ]);
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0].neededQty).toBe(180);
    expect(r.lines[0].packages).toBe(1);
    expect(plain(r.lines[0].needText)).toBe('18 cl nécessaires');
  });

  it('convertit les pièces en grammes avec le poids d’une pièce', () => {
    const r = consolidateShopping([
      meal('m1', [ing('courgettes', 2, 'piece', { product: COURGETTES, ingredientKey: 'courgette' })]),
      meal('m2', [ing('courgette', 300, 'g', { product: COURGETTES, ingredientKey: 'courgette' })]),
    ]);
    expect(r.lines).toHaveLength(1);
    // 2 × 250 g (poids moyen d'une courgette) + 300 g
    expect(r.lines[0].neededQty).toBe(800);
    expect(r.lines[0].baseUnit).toBe('g');
    expect(r.lines[0].packages).toBe(1);
  });

  it('sépare les unités incompatibles en lignes distinctes', () => {
    const vrac = prod({ id: 9, label: 'TRUC VRAC', packQty: null, packUnit: null, priceCents: 300, effectivePriceCents: 300 });
    const r = consolidateShopping([
      meal('m1', [ing('truc', 3, 'piece', { product: vrac, ingredientKey: 'truc' })]),
      meal('m2', [ing('truc', 200, 'g', { product: vrac, ingredientKey: 'truc' })]),
    ]);
    expect(r.lines).toHaveLength(2);
    expect(r.lines.map((l) => l.lineKey).sort()).toEqual(['p:9|g', 'p:9|piece']);
    const pieces = r.lines.find((l) => l.baseUnit === 'piece')!;
    expect(pieces.packages).toBe(1); // contenance inconnue : 1 par défaut
    expect(pieces.estimatedCents).toBe(300);
    expect(plain(pieces.needText)).toBe('3 trucs nécessaires');
  });

  it('regroupe par produit associé, sinon par clé d’ingrédient', () => {
    const r = consolidateShopping([
      meal('m1', [ing('crème fraîche', 20, 'cl', { product: CREME, ingredientKey: 'creme fraiche' })]),
      meal('m2', [ing('crème épaisse', 20, 'cl', { product: CREME, ingredientKey: 'creme epaisse' }), ing('persil', 1, 'piece', { ingredientKey: 'persil' })]),
      meal('m3', [ing('persil', 2, 'piece', { ingredientKey: 'persil' })]),
    ]);
    const creme = r.lines.find((l) => l.product?.id === 2)!;
    expect(creme.neededQty).toBe(400);
    expect(creme.packages).toBe(2);
    expect(creme.ingredientKeys).toEqual(['creme fraiche', 'creme epaisse']);
    expect(creme.label).toBe('Crème fraîche');
    const persil = r.lines.find((l) => l.ingredientKey === 'persil')!;
    expect(persil.product).toBeNull();
    // Herbe fraîche : comptée en grammes (1 pièce = 1 brin ≈ 1 g).
    expect(persil.lineKey).toBe('k:persil|g');
    expect(persil.neededQty).toBe(3);
    expect(persil.packages).toBe(1);
    expect(persil.priceCents).toBeNull();
    expect(persil.mealIds).toEqual(['m2', 'm3']);
  });

  it('affiche l’unité saisie commune (gousses) et accorde les pièces', () => {
    const r = consolidateShopping([
      meal('m1', [ing('ail', 2, 'gousse', { ingredientKey: 'ail' }), ing('œufs', 3, null, { product: OEUFS, ingredientKey: 'oeuf' })]),
      meal('m2', [ing('ail', 1, 'gousse', { ingredientKey: 'ail' }), ing('œuf', 1, null, { product: OEUFS, ingredientKey: 'oeuf' })]),
    ]);
    const ail = r.lines.find((l) => l.ingredientKey === 'ail')!;
    expect(plain(ail.needText)).toBe('3 gousses nécessaires');
    const oeufs = r.lines.find((l) => l.ingredientKey === 'oeuf')!;
    expect(oeufs.neededQty).toBe(4);
    expect(oeufs.packages).toBe(1);
    expect(plain(oeufs.needText)).toBe('4 œufs nécessaires');
    expect(plain(packagesText(oeufs.packages, OEUFS, { priceCents: 199, packQty: 6, packUnit: 'piece' }))).toBe('1 paquet');
  });

  it('affiche le besoin dans l’unité de la recette quand le produit est vendu au poids', () => {
    const ail = prod({ id: 11, label: 'AIL 3 TETES 150G', rayon: 'fruits_legumes', packQty: 150, packUnit: 'g', priceCents: 199, effectivePriceCents: 199 });
    const coco = prod({ id: 12, label: 'LAIT DE COCO 200ML,,200G', rayon: 'monde', packQty: 200, packUnit: 'g', priceCents: 62, effectivePriceCents: 62 });
    const moutarde = prod({ id: 13, label: 'MOUTARDE DIJON 440G', rayon: 'condiments_sauces', packQty: 440, packUnit: 'g', priceCents: 114, effectivePriceCents: 114 });
    const r = consolidateShopping([
      meal('m1', [
        ing('ail', 2, 'gousse', { product: ail, ingredientKey: 'ail' }),
        ing('lait de coco', 20, 'cl', { product: coco, ingredientKey: 'lait de coco' }),
        ing('moutarde', 0.8, 'cac', { product: moutarde, ingredientKey: 'moutarde' }),
        ing('œufs', 14.5, null, { product: OEUFS, ingredientKey: 'oeuf' }),
      ]),
      meal('m2', [ing('ail', 1, 'gousse', { product: ail, ingredientKey: 'ail' }), ing('lait de coco', 12.5, 'cl', { product: coco, ingredientKey: 'lait de coco' })]),
    ]);
    const by = (k: string) => r.lines.find((l) => l.ingredientKey === k)!;
    expect(by('ail').baseUnit).toBe('g');
    expect(by('ail').neededQty).toBe(15);
    expect(plain(by('ail').needText)).toBe('3 gousses nécessaires');
    expect(plain(by('lait de coco').needText)).toBe('325 ml nécessaires');
    expect(by('lait de coco').packages).toBe(2);
    expect(plain(by('moutarde').needText)).toBe('1 c. à café nécessaire');
    expect(plain(by('oeuf').needText)).toBe('15 œufs nécessaires');
    expect(by('oeuf').packages).toBe(3);
  });

  it('compte à la pièce un produit vendu à l’unité', () => {
    const r = consolidateShopping([meal('m1', [ing('poivrons', 3, null, { product: POIVRON, ingredientKey: 'poivron' })])]);
    const l = r.lines[0];
    expect(l.packages).toBe(3);
    expect(l.estimatedCents).toBe(237);
    expect(plain(finalizeLine(l).quantityText)).toBe('3 pièces · 3 poivrons nécessaires');
  });

  it('garde une ligne sans quantité, rattachée à la ligne chiffrée du même ingrédient', () => {
    const r = consolidateShopping([
      meal('m1', [ing('parmesan', null, null, { ingredientKey: 'parmesan' })]),
      meal('m2', [ing('parmesan', 50, 'g', { ingredientKey: 'parmesan' })]),
      meal('m3', [ing('ciboulette', null, null, { ingredientKey: 'ciboulette' })]),
    ]);
    const parmesan = r.lines.find((l) => l.ingredientKey === 'parmesan')!;
    expect(parmesan.neededQty).toBe(50);
    expect(parmesan.mealIds.sort()).toEqual(['m1', 'm2']);
    const cib = r.lines.find((l) => l.ingredientKey === 'ciboulette')!;
    expect(cib.neededQty).toBeNull();
    expect(cib.needText).toBeNull();
    expect(cib.lineKey).toBe('k:ciboulette|-');
  });
});

describe('consolidateShopping — exclusions, rayons, ordre', () => {
  it('exclut produits de base, facultatifs et eau par défaut', () => {
    const meals = [
      meal('m1', [
        ing('sel', 1, 'pincee', { pantryStaple: true, ingredientKey: 'sel' }),
        ing('huile d’olive', 2, 'cas', { pantryStaple: true, ingredientKey: "huile d'olive" }),
        ing('parmesan', 30, 'g', { optional: true, ingredientKey: 'parmesan' }),
        ing('eau', 50, 'cl', { notPurchased: true, ingredientKey: 'eau' }),
        ing('penne', 400, 'g', { product: PENNE }),
      ]),
    ];
    const r = consolidateShopping(meals);
    expect(r.lines.map((l) => l.label)).toEqual(['Penne']);
    expect(r.skippedStaples).toEqual(['Huile d’olive', 'Sel']);
    expect(r.skippedOptional).toEqual(['Parmesan']);

    const all = consolidateShopping(meals, { includeStaples: true, includeOptional: true });
    expect(all.lines.map((l) => l.label).sort()).toEqual(['Huile d’olive', 'Parmesan', 'Penne', 'Sel']);
    expect(plain(all.lines.find((l) => l.label === 'Huile d’olive')!.needText)).toBe('2 c. à soupe nécessaires');
  });

  it('rayon : produit, sinon indication de la recette, sinon mots-clés, sinon « autre » ; tri par parcours', () => {
    const r = consolidateShopping([
      meal('m1', [
        ing('penne', 400, 'g', { product: PENNE }),
        ing('carottes', 3, null, { ingredientKey: 'carotte' }),
        ing('poudre magique', 10, 'g', { ingredientKey: 'poudre magique' }),
        ing('pâte à sucre', 100, 'g', { ingredientKey: 'pate a sucre', rayonHint: 'epicerie_sucree' as RayonCode }),
        ing('crème fraîche', 20, 'cl', { product: CREME }),
      ]),
    ]);
    expect(r.lines.map((l) => [l.label, l.rayon, l.isFood])).toEqual([
      ['Carottes', 'fruits_legumes', true],
      ['Crème fraîche', 'cremerie', true],
      ['Penne', 'epicerie_salee', true],
      ['Pâte à sucre', 'epicerie_sucree', true],
      ['Poudre magique', 'autre', true],
    ]);
  });
});

describe('consolidateShopping — placard', () => {
  const stock = (p: Partial<PantryStock> & { id: string; label: string }): PantryStock => ({
    ingredientKey: null,
    productId: null,
    quantityBase: null,
    baseUnit: null,
    ...p,
  });

  it('déduit la quantité du placard (même clé ou même produit)', () => {
    const r = consolidateShopping([meal('m1', [ing('penne', 750, 'g', { product: PENNE })])], {
      pantry: [stock({ id: 'p1', label: 'Pâtes penne', productId: 1, quantityBase: 250, baseUnit: 'g' })],
    });
    const l = r.lines[0];
    expect(l.totalQty).toBe(750);
    expect(l.neededQty).toBe(500);
    expect(l.pantryQty).toBe(250);
    expect(l.packages).toBe(1);
    expect(plain(l.needText)).toBe('500 g nécessaires (250 g au placard)');
    expect(r.pantry).toEqual([{ label: 'Penne', pantryLabel: 'Pâtes penne', pantryItemId: 'p1', fully: false }]);
  });

  it('retire la ligne quand le placard couvre tout le besoin (avec conversion)', () => {
    const r = consolidateShopping(
      [meal('m1', [ing('crème fraîche', 20, 'cl', { product: CREME, ingredientKey: 'creme fraiche' }), ing('œufs', 2, null, { ingredientKey: 'oeuf' })])],
      {
        pantry: [
          stock({ id: 'p1', label: 'Crème fraîche', ingredientKey: 'creme fraiche', quantityBase: 0.25, baseUnit: 'ml' }),
          stock({ id: 'p2', label: 'Crème entière', ingredientKey: 'creme fraiche', quantityBase: 250, baseUnit: 'g' }),
          stock({ id: 'p3', label: 'Œufs', ingredientKey: 'oeuf', quantityBase: 6, baseUnit: 'piece' }),
        ],
      },
    );
    expect(r.lines).toHaveLength(0);
    expect(r.pantry.filter((p) => p.fully).map((p) => p.pantryItemId)).toEqual(['p2', 'p3']);
  });

  it('un article du placard sans quantité couvre la ligne', () => {
    const r = consolidateShopping([meal('m1', [ing('moutarde', 1, 'cas', { ingredientKey: 'moutarde' }), ing('penne', 400, 'g', { product: PENNE })])], {
      pantry: [stock({ id: 'p1', label: 'Moutarde de Dijon', ingredientKey: 'moutarde' })],
    });
    expect(r.lines.map((l) => l.label)).toEqual(['Penne']);
    expect(r.pantry).toEqual([{ label: 'Moutarde', pantryLabel: 'Moutarde de Dijon', pantryItemId: 'p1', fully: true }]);
  });

  it('déduit le placard de la seule ligne concernée', () => {
    const truc = prod({ id: 9, label: 'TRUC 400G', packQty: 400, packUnit: 'g', priceCents: 300, effectivePriceCents: 300 });
    const r = consolidateShopping(
      [meal('m1', [ing('truc', 300, 'g', { product: truc, ingredientKey: 'truc' })]), meal('m2', [ing('farine', 300, 'g', { ingredientKey: 'farine' })])],
      { pantry: [stock({ id: 'p1', label: 'Truc', ingredientKey: 'truc', productId: 9, quantityBase: 200, baseUnit: 'g' })] },
    );
    expect(r.lines.find((l) => l.ingredientKey === 'truc')!.neededQty).toBe(100);
  });

  it('ignore un article du placard dont l’unité n’est pas convertible', () => {
    const r = consolidateShopping([meal('m1', [ing('truc', 300, 'g', { ingredientKey: 'truc' })])], {
      pantry: [stock({ id: 'p1', label: 'Truc', ingredientKey: 'truc', quantityBase: 2, baseUnit: 'piece' })],
    });
    expect(r.lines[0].neededQty).toBe(300);
    expect(r.pantry).toEqual([]);
  });
});

describe('herbes fraîches et lots à la pièce', () => {
  const BOUQUET = prod({ id: 20, label: 'Persil frais (bouquet)', rayon: 'fruits_legumes', packQty: 1, packUnit: 'piece', priceCents: 99, effectivePriceCents: 99 });
  const POT = prod({ id: 21, label: 'Basilic frais (pot)', rayon: 'fruits_legumes', packQty: 1, packUnit: 'piece', priceCents: 199, effectivePriceCents: 199 });
  const BARQUETTE = prod({ id: 22, label: 'PERSIL PLAT LES CRUDETTES.11G', rayon: 'fruits_legumes', packQty: 11, packUnit: 'g', priceCents: 129, effectivePriceCents: 129 });

  it('un brin, une feuille ou une cuillère ne sont pas un bouquet ni un pot', () => {
    const r = consolidateShopping([
      meal('m1', [
        ing('persil plat', 3, 'cas', { product: BOUQUET, ingredientKey: 'persil plat', gramsPerPiece: 1 }),
        ing('basilic', 6, 'feuille', { product: POT, ingredientKey: 'basilic', gramsPerPiece: 1 }),
      ]),
    ]);
    const persil = r.lines.find((l) => l.ingredientKey === 'persil plat')!;
    expect(persil).toMatchObject({ packages: 1, estimatedCents: 99, baseUnit: 'g', neededQty: 9 });
    expect(plain(persil.needText)).toBe('3 c. à soupe nécessaires');
    const basilic = r.lines.find((l) => l.ingredientKey === 'basilic')!;
    expect(basilic).toMatchObject({ packages: 1, estimatedCents: 199 });
    expect(plain(basilic.needText)).toBe('6 feuilles nécessaires');
    expect(plain(packagesText(persil.packages, BOUQUET, { priceCents: 99, packQty: 1, packUnit: 'piece' }))).toBe('1 pièce');
  });

  it('herbes : botte = bouquet, grandes quantités, produit au poids, placard', () => {
    const r = consolidateShopping([
      meal('m1', [ing('persil', 2, 'botte', { product: BOUQUET, ingredientKey: 'persil' })]),
      meal('m2', [ing('persil', 10, 'cas', { product: BOUQUET, ingredientKey: 'persil' })]),
    ]);
    // 2 bottes (60 g) + 10 c. à soupe (30 g) = 90 g -> 3 bouquets.
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]).toMatchObject({ neededQty: 90, packages: 3 });
    expect(plain(r.lines[0].needText)).toBe('90 g nécessaires');
    const w = consolidateShopping([meal('m1', [ing('persil plat', 3, 'cas', { product: BARQUETTE, ingredientKey: 'persil plat' })])]);
    expect(w.lines[0]).toMatchObject({ neededQty: 9, packages: 1 });
    const left = consolidateShopping([meal('m1', [ing('persil plat', 3, 'cas', { product: BOUQUET, ingredientKey: 'persil plat' })])], {
      // Reste d'un repas annulé (3 c. à soupe = 45 ml) : couvre le même besoin.
      pantry: [{ id: 'p1', label: 'Persil plat', ingredientKey: 'persil plat', productId: null, quantityBase: 45, baseUnit: 'ml' }],
    });
    expect(left.lines).toEqual([]);
    expect(left.pantry[0]).toMatchObject({ fully: true });
    // Herbe séchée : pas concernée (cuillère = 15 ml, poids de l'eau).
    const dried = prod({ id: 23, label: 'PERSIL LYOPHILISE 15G', packQty: 15, packUnit: 'g', priceCents: 199, effectivePriceCents: 199 });
    const d = consolidateShopping([meal('m1', [ing('persil séché', 1, 'cas', { product: dried, ingredientKey: 'persil seche' })])]);
    expect(d.lines[0]).toMatchObject({ baseUnit: 'g', neededQty: 15, packages: 1 });
  });

  it('pièces comptées : l’élément réel du lot prime sur le poids estimé', () => {
    const steaks = prod({ id: 30, label: 'Steaks hachés 5 % MG (4 × 100 g)', rayon: 'boucherie', packQty: 400, packUnit: 'g', packCount: 4, priceCents: 499, effectivePriceCents: 499 });
    const jambon = prod({ id: 31, label: 'JAMBON SUPERIEUR AC 4T VPF 160', rayon: 'charcuterie_traiteur', packQty: 160, packUnit: 'g', packCount: 4, priceCents: 199, effectivePriceCents: 199 });
    const painDeMie = prod({ id: 32, label: 'PAIN DE MIE 2X12 TRANCHES 550G', rayon: 'boulangerie', packQty: 550, packUnit: 'g', packCount: 2, priceCents: 189, effectivePriceCents: 189 });
    const r = consolidateShopping([
      meal('m1', [
        ing('steaks hachés', 4, null, { product: steaks, ingredientKey: 'steak hache', gramsPerPiece: 125 }),
        ing('jambon blanc', 4, 'tranche', { product: jambon, ingredientKey: 'jambon blanc', gramsPerPiece: 45 }),
        ing('pain de mie', 8, 'tranche', { product: painDeMie, ingredientKey: 'pain de mie', gramsPerPiece: 25 }),
      ]),
    ]);
    const by = (k: string) => r.lines.find((l) => l.ingredientKey === k)!;
    expect(by('steak hache')).toMatchObject({ packages: 1, estimatedCents: 499 });
    expect(plain(by('steak hache').needText)).toBe('4 steaks hachés nécessaires');
    expect(by('jambon blanc')).toMatchObject({ packages: 1, estimatedCents: 199 });
    // « 2X12 » : deux sachets de 12 tranches, pas deux tranches de 275 g -> estimation conservée.
    expect(by('pain de mie')).toMatchObject({ packages: 1 });
    // 5 steaks : 2 boîtes de 4 ; une valeur saisie (différente de l'estimation) reste prioritaire.
    const five = consolidateShopping([meal('m1', [ing('steaks hachés', 5, null, { product: steaks, ingredientKey: 'steak hache', gramsPerPiece: 125 })])]);
    expect(five.lines[0].packages).toBe(2);
    const typed = consolidateShopping([meal('m1', [ing('steaks hachés', 3, null, { product: steaks, ingredientKey: 'steak hache', gramsPerPiece: 180 })])]);
    expect(typed.lines[0].packages).toBe(2);
  });
});

describe('prix et textes', () => {
  it('applique une remise immédiate active et une remise par lot', () => {
    const promo = {
      kind: 'instant_discount' as const,
      type: 'REMISE IMMEDIATE',
      label: null,
      startsOn: null,
      endsOn: null,
      regularPriceCents: 300,
      discountPct: 33.3,
      benefit: null,
      effectivePriceCents: 200,
      active: true,
      minQuantity: 2,
    };
    const p = prod({ id: 7, label: 'LOT', priceCents: 300, effectivePriceCents: 300, promo });
    expect(linePrice(p, 1)).toEqual({ priceCents: 300, estimatedCents: 300 });
    expect(linePrice(p, 3)).toEqual({ priceCents: 300, estimatedCents: 700 });
    expect(linePrice(p, 4)).toEqual({ priceCents: 300, estimatedCents: 800 });
    const once = prod({ id: 8, label: 'REMISE', priceCents: 300, effectivePriceCents: 210 });
    expect(linePrice(once, 2)).toEqual({ priceCents: 210, estimatedCents: 420 });
    expect(linePrice(prod({ id: 10, label: 'INDISPONIBLE', priceCents: null, effectivePriceCents: null }), 2)).toEqual({ priceCents: null, estimatedCents: null });
    expect(linePrice(null, 2)).toEqual({ priceCents: null, estimatedCents: null });
  });

  it('formate les besoins en français', () => {
    expect(plain(formatNeed(1500, 'g', null, 'farine'))).toBe('1,5 kg');
    expect(plain(formatNeed(333.33, 'g', 'g', 'farine'))).toBe('335 g');
    expect(plain(formatNeed(250, 'ml', 'cl', 'lait'))).toBe('25 cl');
    expect(plain(formatNeed(0.5, 'piece', null, 'chou-fleur'))).toBe('½ chou-fleur');
    expect(plain(formatNeed(2, 'piece', null, 'citron'))).toBe('2 citrons');
    expect(plain(formatNeed(45, 'ml', 'cas', 'huile'))).toBe('3 c. à soupe');
    expect(plain(buildNeedText({ neededQty: 1, baseUnit: 'piece', displayUnit: null, pantryQty: null, label: 'Brocoli' }))).toBe('1 brocoli nécessaire');
    expect(buildNeedText({ neededQty: null, baseUnit: null, displayUnit: null, pantryQty: null, label: 'Sel' })).toBeNull();
  });
});
