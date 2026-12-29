import { describe, expect, it } from 'vitest';
import type { IngredientDto, ProductSummary } from '@shared/api-types';
import { classifyQuality, DEFAULT_QUALITY_PREFS, tagQualityPrefs, type ResolvedQualityPrefs } from '../catalog/quality';
import { consolidateShopping } from './consolidate';
import { choosePurchase, promoAlternative, type PurchaseNeed } from './purchase';

/**
 * Préférences de qualité du foyer dans le choix du produit acheté (choosePurchase) : priorité prix,
 * équilibre, qualité ; bio, Label Rouge, premier prix évité, surcoût plafonné ; raison affichée ;
 * lien confirmé respecté par la consolidation.
 */

/** Produit de test (sans promotion : prix payé = prix en rayon ; gamme recalculée sur le libellé). */
function prod(p: Partial<ProductSummary> & { id: number; label: string }): ProductSummary {
  const priceCents = p.priceCents ?? 100;
  const base: ProductSummary = {
    ean: `300000${p.id}`,
    labelLong: null,
    rayon: 'epicerie_salee',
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
    ...p,
    promo: null,
    effectivePriceCents: priceCents,
  };
  return { ...base, quality: classifyQuality(base) };
}

const prefs = (over: Partial<ResolvedQualityPrefs> = {}): ResolvedQualityPrefs => ({ ...DEFAULT_QUALITY_PREFS, ...over });
const grams = (qty: number): PurchaseNeed => ({ qty, unit: 'g', gramsPerPiece: null });
const plain = (s: string | undefined) => s?.replace(/[\u00a0\u202f]/g, ' ');

// Pâtes : Eco+ (EAN 345097…), Marque Repère (EAN 35647…), marque nationale.
const PENNE_ECO = prod({ id: 1, ean: '3450970000101', label: 'PENNE RAYEES 500G ECO+', packQty: 500, packUnit: 'g', priceCents: 69 });
const PENNE_MR = prod({ id: 2, ean: '3564700000102', label: 'PENNE RIGATE 500G MR', packQty: 500, packUnit: 'g', priceCents: 79 });
const PENNE_MARQUE = prod({ id: 3, ean: '8076800000103', label: 'PENNE RIGATE N73 BARILLA 500G', packQty: 500, packUnit: 'g', priceCents: 139 });
const PENNE_BIO = prod({ id: 4, ean: '3564707000104', label: 'PENNE BIO 500G BIO VILLAGE', packQty: 500, packUnit: 'g', priceCents: 119 });
const PENNES = [PENNE_ECO, PENNE_MR, PENNE_MARQUE, PENNE_BIO];

// Carottes : vrac, bio.
const CAROTTES = prod({ id: 10, label: 'CAROTTES SACHET 1KG', rayon: 'fruits_legumes', packQty: 1000, packUnit: 'g', priceCents: 129 });
const CAROTTES_BIO = prod({ id: 11, ean: '3564707000111', label: 'CAROTTES BIO VILLAGE 1KG', rayon: 'fruits_legumes', packQty: 1000, packUnit: 'g', priceCents: 189 });

// Filets de poulet : standard, Label Rouge, fermier.
const FILETS = prod({ id: 20, label: 'FILETS DE POULET 600G', rayon: 'boucherie', packQty: 600, packUnit: 'g', priceCents: 599 });
const FILETS_LR = prod({ id: 21, label: 'FILETS POULET JAUNE LABEL ROUGE 600G', rayon: 'boucherie', packQty: 600, packUnit: 'g', priceCents: 949 });
const FILETS_FERMIER = prod({ id: 22, label: 'FILET DE POULET FERMIER 600G', rayon: 'boucherie', packQty: 600, packUnit: 'g', priceCents: 849 });

describe('choix du produit selon les préférences de qualité', () => {
  it('priorité prix : le moins cher en caisse (premier prix compris)', () => {
    const c = choosePurchase(grams(500), PENNE_MR, PENNES, prefs({ priority: 'prix' }));
    expect(c?.product.id).toBe(PENNE_ECO.id);
    expect(plain(c?.reason)).toBe('Le moins cher pour 500 g');
    // Sans préférences attachées (liste non marquée) : même choix, au prix seul.
    expect(choosePurchase(grams(500), PENNE_MR, PENNES)?.product.id).toBe(PENNE_ECO.id);
  });

  it('éviter les premiers prix : la Marque Repère plutôt que l’Eco+', () => {
    const c = choosePurchase(grams(500), PENNE_ECO, PENNES, prefs({ priority: 'prix', avoidPremierPrix: true }));
    expect(c?.product.id).toBe(PENNE_MR.id);
    expect(plain(c?.reason)).toBe('Premier prix écarté, comme vous le préférez (+0,10 €)');
    // Produit labellisé retenu à la place du premier prix : le label est nommé.
    const bio = choosePurchase(grams(500), PENNE_ECO, [PENNE_ECO, PENNE_BIO], prefs({ priority: 'prix', avoidPremierPrix: true }));
    expect(plain(bio?.reason)).toBe('Bio plutôt que le premier prix, comme vous le préférez (+0,50 €)');
    // Le premier prix reste acheté s'il est le seul produit équivalent.
    expect(choosePurchase(grams(500), PENNE_ECO, [PENNE_ECO], prefs({ avoidPremierPrix: true }))?.product.id).toBe(PENNE_ECO.id);
  });

  it('équilibre (défaut) : une meilleure gamme à peine plus chère l’emporte, pas au-delà', () => {
    const presque = prod({ id: 5, ean: '3564700000105', label: 'PENNE RIGATE 500G MR', packQty: 500, packUnit: 'g', priceCents: 72 });
    const c = choosePurchase(grams(500), PENNE_ECO, [PENNE_ECO, presque], prefs());
    expect(c?.product.id).toBe(presque.id);
    expect(plain(c?.reason)).toBe('Mieux que le premier prix pour 0,03 € de plus');
    // + 14 % : le premier prix reste le choix.
    expect(choosePurchase(grams(500), PENNE_ECO, PENNES, prefs())?.product.id).toBe(PENNE_ECO.id);
  });

  it('bio pour les fruits et légumes : carottes bio, mais pas les pâtes bio', () => {
    const p = prefs({ bio: 'fruits_legumes' });
    const c = choosePurchase(grams(1000), CAROTTES, [CAROTTES, CAROTTES_BIO], p);
    expect(c?.product.id).toBe(CAROTTES_BIO.id);
    expect(plain(c?.reason)).toBe('Bio, comme vous le préférez pour les fruits et légumes (+0,60 €)');
    expect(choosePurchase(grams(500), PENNE_MR, PENNES, p)?.product.id).toBe(PENNE_ECO.id);
    // Sans préférence bio : les carottes les moins chères.
    expect(choosePurchase(grams(1000), CAROTTES, [CAROTTES, CAROTTES_BIO], prefs())?.product.id).toBe(CAROTTES.id);
  });

  it('bio : au-delà du surcoût accepté, le moins cher et l’écart affiché', () => {
    const tresCher = prod({ ...CAROTTES_BIO, id: 12, priceCents: 399 });
    const c = choosePurchase(grams(1000), CAROTTES, [CAROTTES, tresCher], prefs({ bio: 'toujours' }));
    expect(c?.product.id).toBe(CAROTTES.id);
    expect(plain(c?.reason)).toBe('Le moins cher pour 1 kg (le bio coûtait 2,70 € de plus)');
    const seul = choosePurchase(grams(1000), CAROTTES, [CAROTTES], prefs({ bio: 'toujours' }));
    expect(plain(seul?.reason)).toBe('Seul produit équivalent trouvé (pas de version bio disponible)');
  });

  it('Label Rouge pour le poulet, à défaut fermier ; surcoût par ligne plafonné', () => {
    const p = prefs({ preferLabelRouge: true });
    const c = choosePurchase(grams(600), FILETS, [FILETS, FILETS_LR, FILETS_FERMIER], p);
    expect(c?.product.id).toBe(FILETS_LR.id);
    expect(plain(c?.reason)).toBe('Label Rouge, comme vous le préférez pour les viandes et volailles (+3,50 €)');
    const f = choosePurchase(grams(600), FILETS, [FILETS, FILETS_FERMIER], p);
    expect(f?.product.id).toBe(FILETS_FERMIER.id);
    expect(plain(f?.reason)).toBe('Fermier, à défaut de Label Rouge (+2,50 €)');
    // 3 kg de poulet Label Rouge à 22 € de plus : au-delà de la limite par ligne (15 €).
    const lrCher = prod({ ...FILETS_LR, id: 23, packQty: 3000, priceCents: 4999 });
    const std = prod({ ...FILETS, id: 24, packQty: 3000, priceCents: 2799 });
    expect(choosePurchase(grams(3000), std, [std, lrCher], p)?.product.id).toBe(std.id);
    // Sans la préférence : le poulet standard.
    expect(choosePurchase(grams(600), FILETS, [FILETS, FILETS_LR, FILETS_FERMIER], prefs())?.product.id).toBe(FILETS.id);
  });

  it('priorité qualité : labels et haut de gamme dans la limite d’un surcoût raisonnable', () => {
    const comteMr = prod({ id: 30, ean: '3564700000130', label: 'COMTE 6 MOIS 250G MR', rayon: 'fromage', packQty: 250, packUnit: 'g', priceCents: 329 });
    const comteNrt = prod({ id: 31, ean: '3564709000131', label: 'COMTE AOP 18 MOIS NRT 250G', rayon: 'fromage', packQty: 250, packUnit: 'g', priceCents: 449 });
    const c = choosePurchase(grams(250), comteMr, [comteMr, comteNrt], prefs({ priority: 'qualite' }));
    expect(c?.product.id).toBe(comteNrt.id);
    expect(plain(c?.reason)).toBe('Qualité privilégiée : AOP/IGP (+1,20 €)');
    // + 82 % : trop cher, même en priorité qualité.
    const tropCher = prod({ ...comteNrt, id: 32, priceCents: 599 });
    expect(choosePurchase(grams(250), comteMr, [comteMr, tropCher], prefs({ priority: 'qualite' }))?.product.id).toBe(comteMr.id);
    // Priorité prix : le Comté Marque Repère.
    expect(choosePurchase(grams(250), comteMr, [comteMr, comteNrt], prefs({ priority: 'prix' }))?.product.id).toBe(comteMr.id);
  });

  it('marque distributeur préférée à la marque nationale', () => {
    const marque = prod({ id: 40, label: 'COQUILLETTES PANZANI 500G', packQty: 500, packUnit: 'g', priceCents: 99 });
    const mr = prod({ id: 41, ean: '3564700000141', label: 'COQUILLETTES 500G', packQty: 500, packUnit: 'g', priceCents: 109 });
    const c = choosePurchase(grams(500), marque, [marque, mr], prefs({ priority: 'prix', preferMdd: true }));
    expect(c?.product.id).toBe(mr.id);
    expect(plain(c?.reason)).toBe('Marque Repère, comme vous le préférez (+0,10 €)');
  });

  it('préférences attachées à la liste d’équivalents (findEquivalentProducts)', () => {
    const list = tagQualityPrefs([CAROTTES, CAROTTES_BIO], prefs({ bio: 'fruits_legumes' }));
    expect(choosePurchase(grams(1000), CAROTTES, list)?.product.id).toBe(CAROTTES_BIO.id);
    // Un paramètre explicite l'emporte (null : prix seul).
    expect(choosePurchase(grams(1000), CAROTTES, list, null)?.product.id).toBe(CAROTTES.id);
  });
});

describe('promotion équivalente et préférences', () => {
  it('ne propose pas de perdre le bio demandé pour une promotion', () => {
    const enPromo = prod({ ...CAROTTES, id: 13 });
    const promo = { ...enPromo, priceCents: 89, effectivePriceCents: 89, promo: { kind: 'price_cut' as const, type: 'BAISSE DE PRIX', label: null, startsOn: null, endsOn: null, regularPriceCents: 129, discountPct: 31, benefit: null, effectivePriceCents: 89, active: true } };
    const p = prefs({ bio: 'fruits_legumes' });
    expect(promoAlternative(grams(1000), CAROTTES_BIO, [CAROTTES_BIO, promo], { prefs: p })).toBeNull();
    // Sans préférence : la promotion non bio est proposée.
    expect(promoAlternative(grams(1000), CAROTTES_BIO, [CAROTTES_BIO, promo], { prefs: null })?.option.product.id).toBe(promo.id);
  });
});

describe('consolidation avec préférences : lien confirmé respecté', () => {
  const ing = (extra: Partial<IngredientDto>): IngredientDto => ({
    id: 'i1',
    name: 'carottes',
    ingredientKey: 'carotte',
    display: 'carottes',
    quantity: 1000,
    unit: 'g',
    quantityBase: 1000,
    baseUnit: 'g',
    gramsPerPiece: 100,
    optional: false,
    pantryStaple: false,
    rayonHint: null,
    note: null,
    product: CAROTTES,
    productLinkConfirmed: false,
    costCents: 129,
    ...extra,
  });
  const meal = (ingredients: IngredientDto[]) => [{ mealId: 'm1', date: '2027-01-04', slot: 'dinner' as const, title: 'Potage', ingredients }];
  const equivalents = () => new Map([['carotte', tagQualityPrefs([CAROTTES, CAROTTES_BIO], prefs({ bio: 'toujours' }))]]);

  it('lien automatique : produit bio acheté selon la préférence', () => {
    const [line] = consolidateShopping(meal([ing({})]), { equivalents: equivalents() }).lines;
    expect(line.product?.id).toBe(CAROTTES_BIO.id);
    expect(line.portionProduct?.id).toBe(CAROTTES.id);
    expect(line.product?.quality).toMatchObject({ labels: ['bio'], brand: 'Bio Village' });
  });

  it('lien confirmé par le foyer : jamais remplacé, même par un produit préféré', () => {
    const [line] = consolidateShopping(meal([ing({ productLinkConfirmed: true })]), { equivalents: equivalents() }).lines;
    expect(line.product?.id).toBe(CAROTTES.id);
    expect(line).toMatchObject({ linkConfirmed: true, estimatedCents: 129 });
  });
});
