import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PantryItemDto, RecipeDetail, RecipeInput, ShoppingItemDto, ShoppingListDetail, WeekDetail } from '@shared/api-types';
import { createTestContext, seedProducts, type TestClient, type TestContext } from '../../test/helpers';
import { addDays, mondayOf, todayParis } from '../../lib/dates';
import { keyOf } from '../recipes/ingredients';
import { RecipeInputSchema } from '../recipes/schemas';
import { createRecipe } from '../recipes/service';
import { flushWeekBackgroundTasks } from '../weeks/planner';

/**
 * Prix de caisse réaliste (format le moins cher pour le besoin), restes au placard, promotions
 * équivalentes (alternative, adoption) et ajouts idempotents.
 */

let ctx: TestContext;
let owner: TestClient;
let hid: string;
const P: Record<string, number> = {};
let recipeId: string;

const TODAY = todayParis();
const W1 = addDays(mondayOf(TODAY), 7);
const plain = (s: string | null | undefined) => (s == null ? s : s.replace(/[\u00a0\u202f]/g, ' '));

async function generate(body: Record<string, unknown> = {}): Promise<ShoppingListDetail> {
  const res = await owner.post(`/api/shopping/lists/from-week/${W1}`, body);
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
}

async function current(): Promise<ShoppingListDetail> {
  const res = await owner.get('/api/shopping/lists/current');
  expect(res.statusCode).toBe(200);
  return res.json();
}

function line(list: ShoppingListDetail, label: string): ShoppingItemDto {
  const it = list.items.find((i) => i.label === label);
  if (!it) throw new Error(`ligne « ${label} » absente : ${list.items.map((i) => i.label).join(', ')}`);
  return it;
}

async function setPromo(productId: number, promo: { kind: string; type: string; regular: number | null; price: number | null; pct: number | null }) {
  await ctx.db.exec(
    `UPDATE product_offers SET promo_kind = $2, promo_type = $3, promo_start = $4::date, promo_end = $5::date,
            promo_regular_cents = $6, promo_price_cents = $7, promo_pct = $8
      WHERE product_id = $1`,
    [productId, promo.kind, promo.type, addDays(TODAY, -3), addDays(TODAY, 10), promo.regular, promo.price, promo.pct],
  );
}

beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ctx.signupOwner();
  hid = owner.me.household.id;
  const year = Number(TODAY.slice(0, 4));
  expect((await owner.post('/api/persons', { name: 'Léa', birthYear: year - 35, sex: 'f' })).statusCode).toBe(200);

  const ids = await seedProducts(ctx.db, [
    { label: 'POMMES DE TERRE 1KG', priceCents: 149, packQty: 1000, packUnit: 'g', rayon: 'fruits_legumes' },
    { label: 'POMMES DE TERRE 2,5KG', priceCents: 299, packQty: 2500, packUnit: 'g', rayon: 'fruits_legumes' },
    { label: 'POMMES DE TERRE FILET 5KG', priceCents: 399, packQty: 5000, packUnit: 'g', rayon: 'fruits_legumes' },
    { label: 'CREME FRAICHE EPAISSE 20CL', priceCents: 145, packQty: 200, packUnit: 'ml', rayon: 'cremerie' },
    { label: 'CREME FRAICHE EPAISSE 40CL', priceCents: 199, packQty: 400, packUnit: 'ml', rayon: 'cremerie' },
    { label: 'LARDONS FUMES 200G', priceCents: 249, packQty: 200, packUnit: 'g', rayon: 'charcuterie_traiteur' },
  ]);
  ['pdt1', 'pdt25', 'pdt5', 'creme20', 'creme40', 'lardons'].forEach((k, i) => (P[k] = ids[i]));
  // Crème 40 cl : baisse de prix (2,59 € -> 1,99 €).
  await setPromo(P.creme40, { kind: 'price_cut', type: 'BAISSE DE PRIX', regular: 259, price: null, pct: 23.2 });
  // Crème : produit choisi par le foyer (lien confirmé, 20 cl).
  await ctx.db.exec(
    `INSERT INTO ingredient_product_links (household_id, ingredient_key, product_id, confirmed, source) VALUES ($1, $2, $3, true, 'user')`,
    [hid, keyOf('crème fraîche'), P.creme20],
  );

  const input: RecipeInput = {
    title: 'Gratin de pommes de terre',
    servings: 4,
    prepMinutes: 15,
    cookMinutes: 45,
    ingredients: [
      { name: 'pommes de terre', quantity: 600, unit: 'g' },
      { name: 'crème fraîche', quantity: 40, unit: 'cl' },
      { name: 'lardons', quantity: 200, unit: 'g' },
    ],
    steps: [{ text: 'Trancher, napper, cuire.' }],
  };
  recipeId = await createRecipe(ctx.db, hid, owner.me.user.id, RecipeInputSchema.parse(input));
  const week: WeekDetail = (await owner.get(`/api/weeks/${W1}`)).json();
  const meal = week.days.find((d) => d.date === W1)!.meals.find((m) => m.slot === 'dinner')!;
  expect((await owner.patch(`/api/meals/${meal.id}`, { recipeId, servingsOverride: 4 })).statusCode).toBe(200);
});

afterAll(async () => {
  await flushWeekBackgroundTasks();
  await ctx?.close();
});

describe('prix de caisse réaliste', () => {
  it('achète le format le moins cher pour le besoin, sans changer le coût des recettes', async () => {
    const list = await generate();
    const pdt = line(list, 'Pommes de terre');
    // Lien automatique : le moins cher au kilo (5 kg) pour estimer une portion…
    const link = await ctx.db.one<{ product_id: number; confirmed: boolean }>(
      'SELECT product_id, confirmed FROM ingredient_product_links WHERE household_id = $1 AND ingredient_key = $2',
      [hid, keyOf('pommes de terre')],
    );
    expect(link).toEqual({ product_id: P.pdt5, confirmed: false });
    // … mais le sac de 1 kg en caisse pour 600 g.
    expect(pdt.product?.id).toBe(P.pdt1);
    expect(pdt).toMatchObject({ packages: 1, priceCents: 149, estimatedCents: 149, neededQty: 600, leftoverCents: 60 });
    expect(plain(pdt.leftoverText)).toBe('400 g resteront au placard');
    // Coût de la recette : proportionnel au produit lié (5 kg à 3,99 € : 600 g = 0,48 €).
    const recipe: RecipeDetail = (await owner.get(`/api/recipes/${recipeId}`)).json();
    expect(recipe.ingredients.find((i) => i.ingredientKey === keyOf('pommes de terre'))).toMatchObject({ costCents: 48, product: { id: P.pdt5 } });

    // Lien confirmé respecté (crème 20 cl), même si le 40 cl en promotion coûte moins cher.
    const creme = line(list, 'Crème fraîche');
    expect(creme.product?.id).toBe(P.creme20);
    expect(creme).toMatchObject({ packages: 2, estimatedCents: 290, leftoverCents: 0 });
    expect(line(list, 'Lardons')).toMatchObject({ packages: 1, estimatedCents: 249, leftoverCents: 0 });

    expect(list.estimatedCents).toBe(149 + 290 + 249);
    expect(list.leftoverEstimatedCents).toBe(60);
  });
});

describe('promotions équivalentes', () => {
  it('propose le produit équivalent en promotion moins cher en caisse, même pour un lien confirmé', async () => {
    const list = await current();
    const creme = line(list, 'Crème fraîche');
    expect(creme.promoAlternative).toMatchObject({ product: { id: P.creme40 }, savingCents: 91 });
    expect(plain(creme.promoAlternative?.reason)).toMatch(/^Prix baissé de 23,2 % jusqu’au .+ : 1 paquet pour 1,99 € au lieu de 2,90 €\.$/);
    expect(line(list, 'Pommes de terre').promoAlternative).toBeUndefined();
    expect(list.possibleSavingsCents).toBe(91);
    expect(list.promoSavingsCents).toBe(0);
  });

  it('adopte la promotion : ligne mise à jour, lien confirmé conservé', async () => {
    const creme = line(await current(), 'Crème fraîche');
    expect((await owner.post(`/api/shopping/items/${creme.id}/adopt-promo`, { productId: P.pdt1 })).statusCode).toBe(409);
    const res = await owner.post(`/api/shopping/items/${creme.id}/adopt-promo`, {});
    expect(res.statusCode, res.body).toBe(200);
    const item: ShoppingItemDto = res.json();
    expect(item.product?.id).toBe(P.creme40);
    expect(item).toMatchObject({ packages: 1, priceCents: 199, estimatedCents: 199, rayon: 'cremerie', leftoverCents: 0 });
    expect(item.promoAlternative).toBeUndefined();
    expect(plain(item.quantityText)).toBe('1 paquet · 40 cl nécessaires');
    const link = await ctx.db.one<{ product_id: number; confirmed: boolean }>(
      'SELECT product_id, confirmed FROM ingredient_product_links WHERE household_id = $1 AND ingredient_key = $2',
      [hid, keyOf('crème fraîche')],
    );
    expect(link).toEqual({ product_id: P.creme20, confirmed: true });
    const list = await current();
    expect(list.promoSavingsCents).toBe(60); // 2,59 € habituels − 1,99 €
    expect(list.possibleSavingsCents).toBe(0);
    // Plus d'alternative : 409.
    expect((await owner.post(`/api/shopping/items/${creme.id}/adopt-promo`, {})).statusCode).toBe(409);
  });

  it('promotion apparue après la génération : alternative, adoption mémorisée en lien non confirmé', async () => {
    // Remise immédiate sur le sac de 2,5 kg : 1,29 € au lieu de 2,99 €.
    await setPromo(P.pdt25, { kind: 'instant_discount', type: 'REMISE IMMEDIATE', regular: 299, price: 129, pct: 56.9 });
    const pdt = line(await current(), 'Pommes de terre');
    expect(pdt.promoAlternative).toMatchObject({ product: { id: P.pdt25 }, savingCents: 20 });
    const res = await owner.post(`/api/shopping/items/${pdt.id}/adopt-promo`, { productId: P.pdt25 });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ product: { id: P.pdt25 }, packages: 1, estimatedCents: 129, leftoverCents: 98 });
    const link = await ctx.db.one<{ product_id: number; confirmed: boolean; source: string }>(
      'SELECT product_id, confirmed, source FROM ingredient_product_links WHERE household_id = $1 AND ingredient_key = $2',
      [hid, keyOf('pommes de terre')],
    );
    expect(link).toEqual({ product_id: P.pdt25, confirmed: false, source: 'auto' });
    // Régénération : le sac en promotion reste le moins cher en caisse ; la crème revient au lien confirmé.
    const list = await generate();
    expect(line(list, 'Pommes de terre')).toMatchObject({ product: { id: P.pdt25 }, estimatedCents: 129 });
    expect(line(list, 'Crème fraîche').product?.id).toBe(P.creme20);
    expect(list.promoSavingsCents).toBe(170);
    expect(list.possibleSavingsCents).toBe(91);
  });

  it('refuse un article inconnu, une ligne cochée ou un corps invalide', async () => {
    const item = line(await current(), 'Crème fraîche');
    expect((await owner.post(`/api/shopping/items/${item.id}/adopt-promo`, { productId: 'x' })).statusCode).toBe(400);
    expect((await owner.post(`/api/shopping/items/${item.id}/adopt-promo`, { inconnu: 1 })).statusCode).toBe(400);
    expect((await owner.post('/api/shopping/items/00000000-0000-4000-8000-000000000000/adopt-promo', {})).statusCode).toBe(404);
    await owner.patch(`/api/shopping/items/${item.id}`, { checked: true });
    expect((await owner.post(`/api/shopping/items/${item.id}/adopt-promo`, {})).statusCode).toBe(409);
    await owner.patch(`/api/shopping/items/${item.id}`, { checked: false });
  });
});

describe('ajouts idempotents (file hors ligne)', () => {
  it('un même clientOpId n’ajoute qu’une fois', async () => {
    const list = await current();
    const first = await owner.post(`/api/shopping/lists/${list.id}/items`, { label: 'Piles AA', clientOpId: 'op-piles-1' });
    expect(first.statusCode).toBe(201);
    const again = await owner.post(`/api/shopping/lists/${list.id}/items`, { label: 'Piles AA', clientOpId: 'op-piles-1' });
    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({ id: first.json().id, packages: 1 });
    // Autre opération : fusion (2 paquets), puis rejouée : toujours 2.
    const second = await owner.post(`/api/shopping/lists/${list.id}/items`, { label: 'Piles AA', clientOpId: 'op-piles-2' });
    expect(second.json()).toMatchObject({ id: first.json().id, packages: 2 });
    const replay = await owner.post(`/api/shopping/lists/${list.id}/items`, { label: 'Piles AA', clientOpId: 'op-piles-2' });
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toMatchObject({ id: first.json().id, packages: 2 });
    // Sans clientOpId : comportement habituel.
    expect((await owner.post(`/api/shopping/lists/${list.id}/items`, { label: 'Piles AA' })).json().packages).toBe(3);
    expect((await owner.post(`/api/shopping/lists/${list.id}/items`, { label: 'Piles AA', clientOpId: '' })).statusCode).toBe(400);
    expect((await owner.post(`/api/shopping/lists/${list.id}/items`, { label: 'Piles AA', clientOpId: 'x'.repeat(101) })).statusCode).toBe(400);
    // Article supprimé depuis : l'ajout rejoué n'est pas ressuscité.
    await owner.del(`/api/shopping/items/${first.json().id}`);
    expect((await owner.post(`/api/shopping/lists/${list.id}/items`, { label: 'Piles AA', clientOpId: 'op-piles-1' })).statusCode).toBe(409);
  });
});

describe('fin des courses : restes au placard', () => {
  it('range au placard la quantité restante après les repas', async () => {
    let list = await current();
    const lessive = await owner.post(`/api/shopping/lists/${list.id}/items`, { label: 'Lessive', clientOpId: 'op-lessive' });
    expect(lessive.statusCode).toBe(201);
    list = await current();
    for (const it of list.items) await owner.patch(`/api/shopping/items/${it.id}`, { checked: true });
    const res = await owner.post(`/api/shopping/lists/${list.id}/complete`, { moveToPantry: true });
    expect(res.statusCode, res.body).toBe(200);
    const done: ShoppingListDetail = res.json();
    expect(done.leftoverEstimatedCents).toBe(98);
    expect(done.promoSavingsCents).toBeUndefined();
    expect(done.possibleSavingsCents).toBeUndefined();
    const pantry: PantryItemDto[] = (await owner.get('/api/pantry')).json();
    const pdt = pantry.find((p) => p.product?.id === P.pdt25);
    expect(pdt).toMatchObject({ quantity: 1.9, unit: 'kg', addedVia: 'shopping' });
    // Crème et lardons entièrement utilisés par le repas : rien au placard.
    expect(pantry.filter((p) => p.product?.id === P.creme20 || p.product?.id === P.lardons)).toEqual([]);
    // Rejouer un ajout de l'ancienne liste renvoie l'article sans rien ajouter.
    const replay = await owner.post(`/api/shopping/lists/${list.id}/items`, { label: 'Lessive', clientOpId: 'op-lessive' });
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toMatchObject({ id: lessive.json().id, packages: 1 });
    expect((await owner.post(`/api/shopping/lists/${list.id}/items`, { label: 'Lessive', clientOpId: 'op-autre' })).statusCode).toBe(409);
  });
});
