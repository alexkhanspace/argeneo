import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DealsResponse, PersonDto, ProductSummary } from '@shared/api-types';
import type { Db } from '../../db/pool';
import { addDays, todayParis } from '../../lib/dates';
import { createTestContext, seedProducts, type TestClient, type TestContext } from '../../test/helpers';
import { keyOf } from '../recipes/ingredients';
import { RecipeInputSchema } from '../recipes/schemas';
import { createRecipe } from '../recipes/service';
import { dealWords, keyWordSets, offerMatchesKey, recipeSavings, type PromoOffer } from './deals';
import { promoPrices } from './promo';

const TODAY = todayParis();

/** Pose une promotion sur l'offre drive d'un produit. */
async function setPromo(
  db: Db,
  productId: number,
  p: { kind: string; regular?: number | null; pct?: number | null; price?: number | null; minQty?: number | null; start?: string | null; end?: string | null },
) {
  await db.exec(
    `UPDATE product_offers SET promo_kind = $2, promo_type = $3, promo_start = $4, promo_end = $5, promo_regular_cents = $6,
            promo_pct = $7, promo_price_cents = $8, promo_min_qty = $9
      WHERE product_id = $1`,
    [productId, p.kind, p.kind.toUpperCase(), p.start ?? addDays(TODAY, -2), p.end === undefined ? addDays(TODAY, 5) : p.end, p.regular ?? null, p.pct ?? null, p.price ?? null, p.minQty ?? null],
  );
}

// =============================================================================
// Fonctions pures
// =============================================================================

function product(over: Partial<ProductSummary> = {}): ProductSummary {
  return {
    id: 1,
    ean: '1',
    label: 'PRODUIT',
    labelLong: null,
    rayon: 'cremerie',
    isFood: true,
    imageUrl: null,
    priceCents: 200,
    priceSource: 'drive',
    packQty: 200,
    packUnit: 'ml',
    packCount: null,
    unitPriceCents: null,
    unitPriceUnit: null,
    available: true,
    promo: null,
    effectivePriceCents: 200,
    ...over,
  };
}

function offer(label: string, rayon: ProductSummary['rayon'], over: Partial<PromoOffer> = {}): PromoOffer {
  const words = dealWords(label);
  return {
    product: product({ label, rayon }),
    regularCents: 200,
    dealCents: 140,
    pct: 30,
    words: new Set(words),
    head: words.find((w) => !/^\d/.test(w)) ?? '',
    text: words.join(' '),
    markers: { allergens: [], dietFlags: [] },
    staple: false,
    treat: false,
    ...over,
  };
}

const active = (kind: string, extra: Record<string, unknown> = {}) => ({
  kind,
  type: kind,
  label: null,
  startsOn: null,
  endsOn: null,
  regularPriceCents: null,
  discountPct: null,
  benefit: null,
  effectivePriceCents: null,
  active: true,
  ...extra,
}) as ProductSummary['promo'];

describe('promoPrices : prix habituel et prix payé', () => {
  it('baisse de prix, remise immédiate, ticket, mise en avant', () => {
    expect(promoPrices({ priceCents: 150, promo: active('price_cut', { regularPriceCents: 200 }) })).toEqual({ regularCents: 200, dealCents: 150, pct: 25 });
    expect(promoPrices({ priceCents: 150, promo: active('price_cut', { discountPct: 25 }) })).toEqual({ regularCents: 200, dealCents: 150, pct: 25 });
    expect(promoPrices({ priceCents: 200, promo: active('instant_discount', { effectivePriceCents: 132, regularPriceCents: 200 }) })).toEqual({
      regularCents: 200,
      dealCents: 132,
      pct: 34,
    });
    expect(promoPrices({ priceCents: 250, promo: active('loyalty', { discountPct: 20 }) })).toEqual({ regularCents: 250, dealCents: 200, pct: 20 });
    expect(promoPrices({ priceCents: 250, promo: active('loyalty', { ticketCents: 50 }) })?.dealCents).toBe(200);
    expect(promoPrices({ priceCents: 250, promo: active('highlight') })).toBeNull();
    expect(promoPrices({ priceCents: 250, promo: { ...(active('price_cut', { regularPriceCents: 300 }) as object), active: false } as ProductSummary['promo'] })).toBeNull();
  });
});

describe('équivalence produit en promotion ↔ ingrédient', () => {
  it('libellés Leclerc abrégés, nom du produit en tête', () => {
    expect(dealWords('CR FRAICHE ENT EP.PRESIDENT POT')).toEqual(['creme', 'fraiche', 'entier', 'epaisse', 'president', 'pot']);
    expect(offerMatchesKey(offer('CR FRAICHE EPAISSE PRESIDENT 20CL', 'cremerie'), { key: 'creme fraiche', linked: null })).toBe(true);
    expect(offerMatchesKey(offer('LARDONS FUMES HERTA 2X75G', 'charcuterie_traiteur'), { key: keyOf('lardons fumés'), linked: null })).toBe(true);
    expect(offerMatchesKey(offer('LAIT 1/2 ECREME UHT 1L', 'cremerie'), { key: keyOf('lait demi-écrémé'), linked: null })).toBe(true);
  });

  it('écarte les produits qui ne sont pas l’ingrédient', () => {
    expect(offerMatchesKey(offer('CHIPS SAVEUR POULET 150G', 'aperitif'), { key: 'poulet', linked: null })).toBe(false);
    expect(offerMatchesKey(offer('LAIT DE COCO 400ML', 'monde'), { key: 'lait', linked: null })).toBe(false);
    expect(offerMatchesKey(offer('18 OEUFS FRAIS CAILLE', 'cremerie'), { key: 'oeuf', linked: null })).toBe(false);
    expect(offerMatchesKey(offer('CHOCOLAT AU LAIT 100G', 'epicerie_sucree'), { key: 'lait', linked: null })).toBe(false);
    expect(offerMatchesKey(offer('CREME DESSERT VANILLE 4X125G', 'cremerie'), { key: 'creme fraiche', linked: null })).toBe(false);
    expect(offerMatchesKey(offer('BEURRE DOUX ALLEGE 250G', 'cremerie'), { key: 'beurre', linked: null })).toBe(false);
    // Famille de rayon du produit habituel : thon en conserve ≠ thon frais.
    const usual = product({ id: 9, label: 'THON AU NATUREL 3X112G', rayon: 'conserves' });
    expect(offerMatchesKey(offer('THON ALBACORE FRAIS', 'poissonnerie'), { key: 'thon', linked: usual })).toBe(false);
    expect(offerMatchesKey(offer('THON NATUREL MSC 140G', 'conserves'), { key: 'thon', linked: usual })).toBe(true);
    expect(keyWordSets('feuille de lasagne').map((s) => s.join(' '))).toContain('lasagne');
  });

  it('économie : prix habituel − prix promo, seulement à prix comparable au produit habituel', () => {
    const rows = [
      { id: 'i1', recipe_id: 'r', position: 0, name: 'crème fraîche', ingredient_key: 'creme fraiche', display: null, quantity: 20, unit: 'cl', quantity_base: 200, base_unit: 'ml', grams_per_piece: null, optional: false, pantry_staple: false, rayon_hint: null, note: null },
      { id: 'i2', recipe_id: 'r', position: 1, name: 'sel', ingredient_key: 'sel', display: null, quantity: 5, unit: 'g', quantity_base: 5, base_unit: 'g', grams_per_piece: null, optional: false, pantry_staple: true, rayon_hint: null, note: null },
    ] as const;
    const usual = product({ id: 5, label: 'CREME FRAICHE MR 20CL', priceCents: 120, effectivePriceCents: 120 });
    const links = new Map([['creme fraiche', { ingredientKey: 'creme fraiche', product: usual, confirmed: false, source: 'auto' as const, notPurchased: false }]]);
    const cheapPromo = offer('CR FRAICHE PRESIDENT 20CL', 'cremerie', { regularCents: 200, dealCents: 140 });
    cheapPromo.product = { ...cheapPromo.product, id: 6, packQty: 200, packUnit: 'ml' };
    const s = recipeSavings([...rows] as never, 4, 2, links, new Map([['creme fraiche', [cheapPromo]]]));
    // 100 ml : 1,00 € au prix habituel du produit en promotion, 0,70 € remisé (≤ 1,25 × 0,60 € du produit habituel ? non : 0,70 € ≤ 0,75 €).
    expect(s.savingsCents).toBe(30);
    expect(s.items.map((i) => [i.key, i.savingsCents])).toEqual([['creme fraiche', 30]]);
    expect(s.dealCostCents).toBe((s.normalCostCents ?? 0) - 30);
    expect(s.perServingCents).toBe(15);
    // Produit remisé nettement plus cher au litre que le produit habituel : aucune économie.
    const pricey = { ...cheapPromo, regularCents: 400, dealCents: 300 };
    expect(recipeSavings([...rows] as never, 4, 2, links, new Map([['creme fraiche', [pricey]]])).savingsCents).toBe(0);
  });
});

// =============================================================================
// GET /api/deals
// =============================================================================

describe('GET /api/deals', () => {
  let ctx: TestContext;
  let owner: TestClient;
  let otherGet: (url: string) => ReturnType<TestClient['get']>;
  let hid: string;
  let lea: PersonDto;
  let paul: PersonDto;
  const ids: Record<string, number> = {};
  const recipes: Record<string, string> = {};

  beforeAll(async () => {
    ctx = await createTestContext();
    owner = await ctx.signupOwner();
    const h = await ctx.db.one<{ id: string }>(`INSERT INTO households (name, invite_code) VALUES ('Les Voisins', 'VOISINS1') RETURNING id`);
    const u = await ctx.db.one<{ id: string }>(
      `INSERT INTO users (household_id, email, display_name, password_hash, role) VALUES ($1, 'voisin@test.local', 'Zoé', 'x', 'owner') RETURNING id`,
      [h.id],
    );
    const cookie = `kourses_session=${ctx.app.jwt.sign({ sub: u.id, hid: h.id, role: 'owner', tv: 0 })}`;
    otherGet = (url) => ctx.app.inject({ method: 'GET', url, headers: { cookie } });
    hid = owner.me.household.id;
    const year = Number(TODAY.slice(0, 4));
    lea = (await owner.post('/api/persons', { name: 'Léa', birthYear: year - 9, sex: 'f', allergens: ['arachides'] })).json();
    paul = (await owner.post('/api/persons', { name: 'Paul', birthYear: year - 40, sex: 'm' })).json();

    const labels = [
      { key: 'cremeMr', label: 'CREME FRAICHE EPAISSE MR 20CL', priceCents: 120, packQty: 200, packUnit: 'ml' as const, rayon: 'cremerie' },
      { key: 'cremePresident', label: 'CR FRAICHE EPAISSE PRESIDENT 20CL', priceCents: 140, packQty: 200, packUnit: 'ml' as const, rayon: 'cremerie' },
      { key: 'lardonsMr', label: 'LARDONS FUMES MR 2X100G', priceCents: 260, packQty: 200, packUnit: 'g' as const, rayon: 'charcuterie_traiteur' },
      { key: 'lardonsHerta', label: 'LARDONS FUMES HERTA 2X75G', priceCents: 150, packQty: 150, packUnit: 'g' as const, rayon: 'charcuterie_traiteur' },
      { key: 'spaghetti', label: 'SPAGHETTI N5 500G', priceCents: 99, packQty: 500, packUnit: 'g' as const, rayon: 'epicerie_salee' },
      { key: 'beurre', label: 'BEURRE DOUX 250G', priceCents: 200, packQty: 250, packUnit: 'g' as const, rayon: 'cremerie' },
      { key: 'chips', label: 'CHIPS SAVEUR POULET 150G', priceCents: 100, packQty: 150, packUnit: 'g' as const, rayon: 'aperitif' },
      { key: 'vin', label: 'VIN ROUGE BORDEAUX AOC 75CL', priceCents: 400, packQty: 750, packUnit: 'ml' as const, rayon: 'alcools' },
      { key: 'bonbons', label: 'BONBONS FRAISE TAGADA 200G', priceCents: 150, packQty: 200, packUnit: 'g' as const, rayon: 'epicerie_sucree' },
      { key: 'lessive', label: 'LESSIVE LIQUIDE 2L', priceCents: 900, packQty: 2000, packUnit: 'ml' as const, rayon: 'entretien', isFood: false },
      { key: 'cacahuete', label: 'BEURRE DE CACAHUETE 350G', priceCents: 300, packQty: 350, packUnit: 'g' as const, rayon: 'epicerie_sucree' },
      { key: 'poulet', label: 'FILET DE POULET X2 300G', priceCents: 450, packQty: 300, packUnit: 'g' as const, rayon: 'boucherie' },
    ];
    const seeded = await seedProducts(ctx.db, labels);
    labels.forEach((l, i) => (ids[l.key] = seeded[i]));
    await setPromo(ctx.db, ids.cremePresident, { kind: 'instant_discount', regular: 140, price: 98, pct: 30 });
    await setPromo(ctx.db, ids.lardonsHerta, { kind: 'price_cut', regular: 225 });
    await setPromo(ctx.db, ids.spaghetti, { kind: 'price_cut', regular: 150, end: addDays(TODAY, -1) }); // terminée
    await setPromo(ctx.db, ids.beurre, { kind: 'price_cut', regular: 260 });
    await setPromo(ctx.db, ids.chips, { kind: 'price_cut', regular: 200 });
    await setPromo(ctx.db, ids.vin, { kind: 'price_cut', regular: 800 });
    await setPromo(ctx.db, ids.bonbons, { kind: 'price_cut', regular: 300 });
    await setPromo(ctx.db, ids.lessive, { kind: 'price_cut', regular: 1500 });
    await setPromo(ctx.db, ids.cacahuete, { kind: 'price_cut', regular: 450 });
    await setPromo(ctx.db, ids.poulet, { kind: 'loyalty', pct: 20 });

    const add = async (key: string, input: Record<string, unknown>) => {
      recipes[key] = await createRecipe(ctx.db, hid, owner.me.user.id, RecipeInputSchema.parse({ servings: 4, steps: [{ text: 'Cuisiner.' }], ...input }));
    };
    await add('carbonara', {
      title: 'Pâtes carbonara',
      ingredients: [
        { name: 'spaghetti', quantity: 400, unit: 'g' },
        { name: 'lardons fumés', quantity: 150, unit: 'g' },
        { name: 'crème fraîche épaisse', quantity: 20, unit: 'cl' },
        { name: 'sel', quantity: 1, unit: 'pincee' },
      ],
    });
    await add('quiche', {
      title: 'Quiche lorraine',
      ingredients: [
        { name: 'lardons fumés', quantity: 200, unit: 'g' },
        { name: 'crème fraîche épaisse', quantity: 40, unit: 'cl' },
      ],
    });
    await add('satay', {
      title: 'Poulet satay',
      ingredients: [
        { name: 'filet de poulet', quantity: 600, unit: 'g' },
        { name: 'beurre de cacahuète', quantity: 100, unit: 'g' },
      ],
    });
    await add('soupe', { title: 'Soupe de légumes', ingredients: [{ name: 'eau', quantity: 1, unit: 'l' }] });
    const link = async (name: string, productId: number) =>
      ctx.db.exec(
        `INSERT INTO ingredient_product_links (household_id, ingredient_key, product_id, confirmed, source) VALUES ($1, $2, $3, true, 'user')`,
        [hid, keyOf(name), productId],
      );
    await link('crème fraîche épaisse', ids.cremeMr);
    await link('lardons fumés', ids.lardonsMr);
    await link('spaghetti', ids.spaghetti);
    await link('filet de poulet', ids.poulet);
    await link('beurre de cacahuète', ids.cacahuete);
  });
  afterAll(() => ctx?.close());

  it('promotions alimentaires utiles en cuisine, recettes qui en profitent, économies chiffrées', async () => {
    const res = await owner.get('/api/deals');
    expect(res.statusCode, res.body).toBe(200);
    const d: DealsResponse = res.json();
    expect(d.today).toBe(TODAY);
    const labels = d.promos.map((p) => p.product.label);
    expect(labels).toContain('CR FRAICHE EPAISSE PRESIDENT 20CL');
    expect(labels).toContain('LARDONS FUMES HERTA 2X75G');
    expect(labels).toContain('BEURRE DOUX 250G'); // ingrédient de base, même sans recette
    for (const excluded of ['CHIPS SAVEUR POULET 150G', 'VIN ROUGE BORDEAUX AOC 75CL', 'BONBONS FRAISE TAGADA 200G', 'LESSIVE LIQUIDE 2L', 'SPAGHETTI N5 500G']) {
      expect(labels).not.toContain(excluded);
    }
    // Allergie de Léa : ni la recette satay ni le beurre de cacahuète.
    expect(labels).not.toContain('BEURRE DE CACAHUETE 350G');
    expect(d.recipes.map((r) => r.recipe.title)).not.toContain('Poulet satay');

    const creme = d.promos.find((p) => p.product.id === ids.cremePresident)!;
    expect(creme).toMatchObject({ regularPriceCents: 140, dealPriceCents: 98, discountPct: 30, staple: true, ingredientKeys: ['creme fraiche epaisse'] });
    expect(creme.recipes.map((r) => r.title).sort()).toEqual(['Pâtes carbonara', 'Quiche lorraine']);
    expect(creme.recipes[0].title).toBe('Quiche lorraine'); // 40 cl : la plus grosse économie
    expect(creme.savingsCents).toBe(creme.recipes[0].savingsCents);
    expect(creme.reason).toMatch(/^−30\u00a0% jusqu’au .+ · pour Quiche lorraine et Pâtes carbonara \(jusqu’à .+ d’économie\)$/);
    // Promotions utilisées par des recettes avant le simple ingrédient de base.
    const beurre = d.promos.find((p) => p.product.id === ids.beurre)!;
    expect(beurre.recipes).toEqual([]);
    expect(beurre.reason).toContain('ingrédient de base');
    expect(d.promos.indexOf(creme)).toBeLessThan(d.promos.indexOf(beurre));

    // Recettes : économie décroissante, cohérente avec le détail des ingrédients.
    const [first, second] = d.recipes;
    expect([first.recipe.title, second.recipe.title]).toEqual(['Quiche lorraine', 'Pâtes carbonara']);
    for (const r of d.recipes) {
      expect(r.savingsCents).toBe(r.promoIngredients.reduce((s, i) => s + i.savingsCents, 0));
      if (r.normalCostCents != null) expect(r.dealCostCents).toBe(r.normalCostCents - r.savingsCents);
      expect(r.servings).toBe(d.servings);
    }
    expect(first.promoIngredients.map((i) => i.productLabel).sort()).toEqual(['CR FRAICHE EPAISSE PRESIDENT 20CL', 'LARDONS FUMES HERTA 2X75G']);
    expect(first.savingsCents).toBeGreaterThan(second.savingsCents);
    expect(d.recipes.at(-1)?.savingsCents).toBe(0); // la soupe n'utilise aucune promotion
  });

  it('forPersonIds : allergies et régimes des personnes choisies seulement', async () => {
    const d: DealsResponse = (await owner.get(`/api/deals?forPersonIds=${paul.id}`)).json();
    expect(d.recipes.map((r) => r.recipe.title)).toContain('Poulet satay');
    const cacahuete = d.promos.find((p) => p.product.id === ids.cacahuete);
    expect(cacahuete?.recipes.map((r) => r.title)).toEqual(['Poulet satay']);
    // Ticket E.Leclerc : prix payé net du montant crédité.
    const poulet = d.promos.find((p) => p.product.id === ids.poulet)!;
    expect(poulet).toMatchObject({ regularPriceCents: 450, dealPriceCents: 360, discountPct: 20 });
    expect(poulet.reason).toContain('crédités sur la carte E.Leclerc');
    const withLea: DealsResponse = (await owner.get(`/api/deals?forPersonIds=${lea.id},${paul.id}`)).json();
    expect(withLea.recipes.map((r) => r.recipe.title)).not.toContain('Poulet satay');
  });

  it('limit, validation, isolation entre foyers', async () => {
    const d: DealsResponse = (await owner.get('/api/deals?limit=1')).json();
    expect(d.promos).toHaveLength(1);
    expect(d.recipes).toHaveLength(1);
    expect(d.totalPromos).toBeGreaterThan(1);
    expect((await owner.get('/api/deals?limit=0')).statusCode).toBe(400);
    expect((await owner.get('/api/deals?forPersonIds=pas-un-id')).statusCode).toBe(400);
    expect((await ctx.anon.get('/api/deals')).statusCode).toBe(401);
    const theirs: DealsResponse = (await otherGet('/api/deals')).json();
    expect(theirs.recipes).toEqual([]);
    expect(theirs.promos.every((p) => p.recipes.length === 0 && p.ingredientKeys.length === 0)).toBe(true);
    expect(theirs.promos.map((p) => p.product.label)).toContain('BEURRE DOUX 250G');
  });
});
