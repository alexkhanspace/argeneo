import { describe, expect, it } from 'vitest';
import type { IngredientDto, ProductPromo, ProductSummary } from '@shared/api-types';
import { consolidateShopping } from './consolidate';
import {
  choosePurchase,
  leftoverBase,
  leftoverCents,
  promoAlternative,
  promoSavingCents,
  purchaseOption,
  readPurchaseInfo,
  type PurchaseNeed,
} from './purchase';

function prod(p: Partial<ProductSummary> & { id: number; label: string }): ProductSummary {
  const priceCents = p.priceCents ?? 100;
  return {
    ean: `300${p.id}`,
    labelLong: null,
    rayon: 'fruits_legumes',
    isFood: true,
    imageUrl: null,
    priceCents,
    priceSource: 'drive',
    packQty: null,
    packUnit: null,
    packCount: null,
    unitPriceCents: null,
    unitPriceUnit: null,
    available: true,
    promo: null,
    effectivePriceCents: priceCents,
    ...p,
  };
}

function promo(over: Partial<ProductPromo>): ProductPromo {
  return {
    kind: 'instant_discount',
    type: 'REMISE IMMEDIATE',
    label: null,
    startsOn: '2026-12-20',
    endsOn: '2027-01-03',
    regularPriceCents: null,
    discountPct: null,
    benefit: null,
    effectivePriceCents: null,
    active: true,
    minQuantity: 1,
    ...over,
  };
}

const grams = (qty: number): PurchaseNeed => ({ qty, unit: 'g', gramsPerPiece: null });

const PDT_1KG = prod({ id: 1, label: 'POMMES DE TERRE 1KG', packQty: 1000, packUnit: 'g', priceCents: 149 });
const PDT_2K5 = prod({ id: 2, label: 'POMMES DE TERRE 2,5KG', packQty: 2500, packUnit: 'g', priceCents: 299 });
const PDT_5KG = prod({ id: 3, label: 'POMMES DE TERRE 5KG', packQty: 5000, packUnit: 'g', priceCents: 399 });

describe('choix du produit à acheter (prix de caisse)', () => {
  it('besoin de 600 g : le sac de 1 kg plutôt que 2,5 kg, même plus cher au kilo', () => {
    const choice = choosePurchase(grams(600), PDT_2K5, [PDT_2K5, PDT_1KG, PDT_5KG]);
    expect(choice?.product.id).toBe(PDT_1KG.id);
    expect(choice).toMatchObject({ packages: 1, estimatedCents: 149, purchasedQty: 1000 });
  });

  it('à ±5 % en caisse, le moins cher au kilo l’emporte', () => {
    // 1,2 kg : 2 × 1 kg = 2,98 € contre 2,5 kg = 2,99 € (+0,3 %) -> le grand sac, moins cher au kilo.
    expect(choosePurchase(grams(1200), PDT_1KG, [PDT_1KG, PDT_2K5])?.product.id).toBe(PDT_2K5.id);
    // Stricte égalité : 1 kg et 2 kg au même prix -> 2 kg.
    const a = prod({ id: 10, label: 'RIZ 1KG', packQty: 1000, packUnit: 'g', priceCents: 200 });
    const b = prod({ id: 11, label: 'RIZ 2KG', packQty: 2000, packUnit: 'g', priceCents: 200 });
    expect(choosePurchase(grams(900), a, [a, b])?.product.id).toBe(b.id);
    // Au-delà de 5 % : le moins cher en caisse.
    const c = prod({ id: 12, label: 'RIZ 2KG', packQty: 2000, packUnit: 'g', priceCents: 215 });
    expect(choosePurchase(grams(900), a, [a, c])?.product.id).toBe(a.id);
  });

  it('compte la remise immédiate active, pas une remise par lot inaccessible', () => {
    const plain = prod({ id: 20, label: 'BEURRE DOUX 250G', rayon: 'cremerie', packQty: 250, packUnit: 'g', priceCents: 249 });
    const instant = prod({
      id: 21,
      label: 'BEURRE DOUX MR 250G',
      rayon: 'cremerie',
      packQty: 250,
      packUnit: 'g',
      priceCents: 279,
      effectivePriceCents: 184,
      promo: promo({ effectivePriceCents: 184, discountPct: 34 }),
    });
    expect(choosePurchase(grams(200), plain, [plain, instant])).toMatchObject({ product: { id: 21 }, estimatedCents: 184 });
    // « 2 achetés » : sans effet pour un seul paquet.
    const lot = prod({ id: 22, label: 'BEURRE LOT', rayon: 'cremerie', packQty: 250, packUnit: 'g', priceCents: 279, promo: promo({ effectivePriceCents: 140, minQuantity: 2 }) });
    expect(choosePurchase(grams(200), plain, [plain, lot])?.product.id).toBe(plain.id);
    expect(purchaseOption(grams(400), lot)).toMatchObject({ packages: 2, estimatedCents: 280 });
  });

  it('besoin compté en pièces : chaque produit fixe le poids d’une pièce', () => {
    const vrac = prod({ id: 30, label: 'POULET 12/13 10KG VRAC', rayon: 'boucherie', packQty: 10000, packUnit: 'g', packCount: 1, priceCents: 4779 });
    const entier = prod({ id: 31, label: 'POULET ENTIER PRET A CUIRE 1,3KG', rayon: 'boucherie', packQty: 1300, packUnit: 'g', packCount: 1, priceCents: 799 });
    const need: PurchaseNeed = { qty: 1500, unit: 'g', gramsPerPiece: 1500, pieces: { count: 1, gramsPerPiece: 1500, key: 'poulet fermier' } };
    const choice = choosePurchase(need, vrac, [vrac, entier]);
    expect(choice).toMatchObject({ product: { id: 31 }, packages: 1, estimatedCents: 799, lineQty: 1300, gramsPerPiece: 1300 });
    // Deux poulets : deux paquets.
    expect(purchaseOption({ ...need, qty: 3000, pieces: { count: 2, gramsPerPiece: 1500, key: 'poulet fermier' } }, entier)).toMatchObject({ packages: 2 });
  });

  it('garde le produit lié s’il n’est pas chiffrable', () => {
    const loose = prod({ id: 40, label: 'ANCHOIS', priceCents: 995 });
    const jar = prod({ id: 41, label: 'FILETS ANCHOIS 50G', packQty: 50, packUnit: 'g', priceCents: 179 });
    expect(purchaseOption(grams(50), loose)).toBeNull();
    expect(choosePurchase(grams(50), loose, [loose, jar])).toBeNull();
  });
});

describe('promotions équivalentes', () => {
  const current = prod({ id: 50, label: 'CREME FRAICHE 20CL', rayon: 'cremerie', packQty: 200, packUnit: 'ml', priceCents: 145 });
  const need: PurchaseNeed = { qty: 400, unit: 'ml', gramsPerPiece: null };

  it('propose le produit en promotion moins cher en caisse pour le besoin', () => {
    const cut = prod({
      id: 51,
      label: 'CREME FRAICHE MR 40CL',
      rayon: 'cremerie',
      packQty: 400,
      packUnit: 'ml',
      priceCents: 199,
      promo: promo({ kind: 'price_cut', type: 'BAISSE DE PRIX', regularPriceCents: 259, effectivePriceCents: 199, discountPct: 23.2 }),
    });
    const cheaperNoPromo = prod({ id: 52, label: 'CREME FRAICHE ECO 40CL', rayon: 'cremerie', packQty: 400, packUnit: 'ml', priceCents: 180 });
    const alt = promoAlternative(need, current, [current, cut, cheaperNoPromo]);
    expect(alt).toMatchObject({ option: { product: { id: 51 }, packages: 1, estimatedCents: 199 }, current: { packages: 2, estimatedCents: 290 }, savingCents: 91 });
    // Seulement un produit en promotion (le moins cher sans promotion n'est pas une « bonne affaire »).
    expect(promoAlternative(need, current, [current, cheaperNoPromo])).toBeNull();
    // Promotion terminée, ou économie infime : rien.
    expect(promoAlternative(need, current, [{ ...cut, promo: { ...cut.promo!, active: false } }])).toBeNull();
    const tiny = prod({ ...cut, id: 53, priceCents: 285, effectivePriceCents: 285, promo: promo({ kind: 'price_cut', regularPriceCents: 300, effectivePriceCents: 285 }) });
    expect(promoAlternative(need, current, [tiny])).toBeNull();
    // `only` : un produit précis.
    expect(promoAlternative(need, current, [cut], { only: 99 })).toBeNull();
  });

  it('économies dues aux promotions : baisse de prix et remise immédiate, pas le ticket carte', () => {
    const cut = prod({ id: 60, label: 'A', priceCents: 199, promo: promo({ kind: 'price_cut', regularPriceCents: 259 }) });
    expect(promoSavingCents(cut, 2, 398)).toBe(120);
    const instant = prod({ id: 61, label: 'B', priceCents: 300, effectivePriceCents: 200, promo: promo({ effectivePriceCents: 200 }) });
    expect(promoSavingCents(instant, 3, 600)).toBe(300);
    const loyalty = prod({ id: 62, label: 'C', priceCents: 300, promo: promo({ kind: 'loyalty', regularPriceCents: 300 }) });
    expect(promoSavingCents(loyalty, 1, 300)).toBe(0);
    expect(promoSavingCents(prod({ id: 63, label: 'D' }), 1, 100)).toBe(0);
  });
});

describe('restes après les repas', () => {
  it('valorise ce qui reste au prix payé', () => {
    const rest = leftoverBase(1, 600, 'g', PDT_2K5, null);
    expect(rest).toEqual({ left: 1900, onePack: 2500 });
    expect(leftoverCents(299, 1, rest)).toBe(227);
    // Reste dans la tolérance d'un paquet : rien.
    expect(leftoverBase(1, 960, 'g', PDT_1KG, null)?.left).toBe(0);
    expect(leftoverCents(149, 1, leftoverBase(1, 960, 'g', PDT_1KG, null))).toBe(0);
    // Pièces converties avec le poids d'une pièce ; non chiffrable sans contenance.
    const oeufs = prod({ id: 70, label: 'OEUFS X12', packQty: 12, packUnit: 'piece', priceCents: 329 });
    expect(leftoverCents(329, 1, leftoverBase(1, 8, 'piece', oeufs, null))).toBe(110);
    expect(leftoverBase(1, 2, 'piece', prod({ id: 71, label: 'POIVRON PIECE' }), null)).toBeNull();
  });
});

describe('consolidation : produit lié (portion) et produit acheté', () => {
  const ing = (extra: Partial<IngredientDto>): IngredientDto => ({
    id: 'i1',
    name: 'pommes de terre',
    ingredientKey: 'pomme de terre',
    display: 'pommes de terre',
    quantity: 600,
    unit: 'g',
    quantityBase: 600,
    baseUnit: 'g',
    gramsPerPiece: 150,
    optional: false,
    pantryStaple: false,
    rayonHint: null,
    note: null,
    product: PDT_5KG,
    productLinkConfirmed: false,
    costCents: 48,
    ...extra,
  });
  const meal = (ingredients: IngredientDto[]) => [{ mealId: 'm1', date: '2027-01-04', slot: 'dinner' as const, title: 'Gratin', ingredients }];
  const equivalents = new Map([['pomme de terre', [PDT_5KG, PDT_2K5, PDT_1KG]]]);

  it('lien automatique : achète le format le moins cher en caisse, garde le produit lié', () => {
    const [line] = consolidateShopping(meal([ing({})]), { equivalents }).lines;
    expect(line.product?.id).toBe(PDT_1KG.id);
    expect(line.portionProduct?.id).toBe(PDT_5KG.id);
    expect(line).toMatchObject({ packages: 1, estimatedCents: 149, neededQty: 600, lineKey: `p:${PDT_5KG.id}|g`, linkConfirmed: false });
    expect(line.purchase).toMatchObject({ productId: PDT_1KG.id, portionProductId: PDT_5KG.id, linkConfirmed: false });
    expect(new Set(line.purchase.candidateIds)).toEqual(new Set([1, 2, 3]));
    expect(readPurchaseInfo(JSON.parse(JSON.stringify(line.purchase)))).toEqual(line.purchase);
  });

  it('lien confirmé par le foyer : toujours respecté', () => {
    const [line] = consolidateShopping(meal([ing({ productLinkConfirmed: true })]), { equivalents }).lines;
    expect(line.product?.id).toBe(PDT_5KG.id);
    expect(line).toMatchObject({ packages: 1, estimatedCents: 399, linkConfirmed: true });
  });

  it('sans équivalents, ou si le produit lié n’en fait pas partie : produit lié acheté', () => {
    expect(consolidateShopping(meal([ing({})])).lines[0].product?.id).toBe(PDT_5KG.id);
    const others = new Map([['pomme de terre', [PDT_1KG]]]);
    const [line] = consolidateShopping(meal([ing({})]), { equivalents: others }).lines;
    expect(line.product?.id).toBe(PDT_5KG.id);
    expect(line.purchase.candidateIds).toEqual([]);
  });

  it('un poulet compté à la pièce : poulet entier plutôt que le carton de 10 kg', () => {
    const vrac = prod({ id: 30, label: 'POULET 12/13 10KG VRAC', rayon: 'boucherie', packQty: 10000, packUnit: 'g', packCount: 1, priceCents: 4779 });
    const entier = prod({ id: 31, label: 'POULET ENTIER PRET A CUIRE 1,3KG', rayon: 'boucherie', packQty: 1300, packUnit: 'g', packCount: 1, priceCents: 799 });
    const poulet = ing({
      name: 'poulet fermier',
      ingredientKey: 'poulet fermier',
      quantity: 1,
      unit: null,
      quantityBase: 1,
      baseUnit: 'piece',
      gramsPerPiece: 1500,
      product: vrac,
    });
    const [line] = consolidateShopping(meal([poulet]), { equivalents: new Map([['poulet fermier', [vrac, entier]]]) }).lines;
    expect(line.product?.id).toBe(entier.id);
    expect(line).toMatchObject({ packages: 1, estimatedCents: 799, neededQty: 1300, baseUnit: 'g' });
    expect(line.needText?.replace(/\u00a0/g, ' ')).toBe('1 poulet fermier nécessaire');
    expect(line.purchase.pieces).toEqual({ count: 1, gramsPerPiece: 1500 });
  });
});
