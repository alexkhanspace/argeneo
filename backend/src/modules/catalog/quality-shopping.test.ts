import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { HouseholdDto, Paged, ProductSummary, RecipeInput, ShoppingItemDto, ShoppingListDetail, WeekDetail } from '@shared/api-types';
import { createTestContext, seedProducts, type TestClient, type TestContext } from '../../test/helpers';
import { addDays, mondayOf, todayParis } from '../../lib/dates';
import { keyOf } from '../recipes/ingredients';
import { RecipeInputSchema } from '../recipes/schemas';
import { createRecipe } from '../recipes/service';
import { flushWeekBackgroundTasks } from '../weeks/planner';

/**
 * Qualité des produits de bout en bout : gamme exposée par la recherche, réglage `quality` du foyer
 * (validation, fusion), liens automatiques recalculés, produits achetés selon les préférences, lien
 * confirmé par le foyer respecté.
 */

let ctx: TestContext;
let owner: TestClient;
let hid: string;
const P: Record<string, number> = {};

const TODAY = todayParis();
const W1 = addDays(mondayOf(TODAY), 7);

function line(list: ShoppingListDetail, label: string): ShoppingItemDto {
  const it = list.items.find((i) => i.label === label);
  if (!it) throw new Error(`ligne « ${label} » absente : ${list.items.map((i) => i.label).join(', ')}`);
  return it;
}

async function generate(): Promise<ShoppingListDetail> {
  const res = await owner.post(`/api/shopping/lists/from-week/${W1}`, {});
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
}

async function setQuality(quality: unknown): Promise<HouseholdDto> {
  const res = await owner.patch('/api/household', { settings: { quality } });
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
}

beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ctx.signupOwner();
  hid = owner.me.household.id;
  const year = Number(TODAY.slice(0, 4));
  expect((await owner.post('/api/persons', { name: 'Léa', birthYear: year - 35, sex: 'f' })).statusCode).toBe(200);

  const ids = await seedProducts(ctx.db, [
    { label: 'CAROTTES SACHET 1KG', priceCents: 129, packQty: 1000, packUnit: 'g', rayon: 'fruits_legumes' },
    { label: 'CAROTTES BIO VILLAGE 1KG', priceCents: 189, packQty: 1000, packUnit: 'g', rayon: 'fruits_legumes', ean: '3564707990001' },
    { label: 'FILETS DE POULET 600G', priceCents: 599, packQty: 600, packUnit: 'g', rayon: 'boucherie' },
    { label: 'FILETS DE POULET LABEL ROUGE 600G', priceCents: 949, packQty: 600, packUnit: 'g', rayon: 'boucherie' },
    { label: 'PENNE RIGATE 500G ECO+', priceCents: 69, packQty: 500, packUnit: 'g', rayon: 'epicerie_salee', ean: '3450970990003' },
    { label: 'PENNE RIGATE 500G MR', priceCents: 79, packQty: 500, packUnit: 'g', rayon: 'epicerie_salee', ean: '3564700990004' },
    { label: 'CREME FRAICHE EPAISSE 20CL', priceCents: 145, packQty: 200, packUnit: 'ml', rayon: 'cremerie' },
    { label: 'CREME FRAICHE EPAISSE BIO 20CL', priceCents: 165, packQty: 200, packUnit: 'ml', rayon: 'cremerie' },
  ]);
  ['carottes', 'carottesBio', 'poulet', 'pouletLr', 'penneEco', 'penneMr', 'creme', 'cremeBio'].forEach((k, i) => (P[k] = ids[i]));
  // Crème : produit choisi par le foyer (lien confirmé, non bio).
  await ctx.db.exec(
    `INSERT INTO ingredient_product_links (household_id, ingredient_key, product_id, confirmed, source) VALUES ($1, $2, $3, true, 'user')`,
    [hid, keyOf('crème fraîche'), P.creme],
  );

  const input: RecipeInput = {
    title: 'Poulet aux carottes et penne',
    servings: 4,
    prepMinutes: 15,
    cookMinutes: 30,
    ingredients: [
      { name: 'carottes', quantity: 1, unit: 'kg' },
      { name: 'filets de poulet', quantity: 600, unit: 'g' },
      { name: 'penne', quantity: 500, unit: 'g' },
      { name: 'crème fraîche', quantity: 20, unit: 'cl' },
    ],
    steps: [{ text: 'Cuire.' }],
  };
  const recipeId = await createRecipe(ctx.db, hid, owner.me.user.id, RecipeInputSchema.parse(input));
  const week: WeekDetail = (await owner.get(`/api/weeks/${W1}`)).json();
  const meal = week.days.find((d) => d.date === W1)!.meals.find((m) => m.slot === 'dinner')!;
  expect((await owner.patch(`/api/meals/${meal.id}`, { recipeId, servingsOverride: 4 })).statusCode).toBe(200);
});

afterAll(async () => {
  await flushWeekBackgroundTasks();
  await ctx?.close();
});

describe('gamme des produits', () => {
  it('la recherche expose la gamme et les labels', async () => {
    const res = await owner.get('/api/catalog/products?q=carottes');
    expect(res.statusCode).toBe(200);
    const items = res.json<Paged<ProductSummary>>().items;
    expect(items.find((p) => p.id === P.carottesBio)?.quality).toEqual({ tier: 'mdd', labels: ['bio'], brand: 'Bio Village', storeBrand: true });
    expect(items.find((p) => p.id === P.carottes)?.quality).toEqual({ tier: 'marque', labels: [] });
    const fiche = await owner.get(`/api/catalog/products/${P.penneEco}`);
    expect(fiche.json<ProductSummary>().quality).toMatchObject({ tier: 'premier_prix', brand: 'Eco+' });
  });
});

describe('réglage quality du foyer', () => {
  it('refuse les valeurs invalides avec un message clair', async () => {
    const bad = async (quality: unknown, message: string) => {
      const res = await owner.patch('/api/household', { settings: { quality } });
      expect(res.statusCode, JSON.stringify(quality)).toBe(400);
      expect(res.body).toContain(message);
    };
    await bad({ priority: 'luxe' }, 'prix, equilibre ou qualite attendu');
    await bad({ bio: 'parfois' }, 'jamais, fruits_legumes, quand_possible ou toujours attendu');
    await bad({ avoidPremierPrix: 'oui' }, 'vrai ou faux attendu');
    await bad({ priority: 'prix', couleur: 'bleu' }, 'réglage de qualité inconnu (couleur)');
    await bad('prix', 'objet JSON attendu');
  });

  it('fusionne une mise à jour partielle, null supprime une clé ou tout le réglage', async () => {
    expect((await setQuality({ bio: 'fruits_legumes' })).settings.quality).toEqual({ priority: 'equilibre', bio: 'fruits_legumes' });
    expect((await setQuality({ priority: 'qualite', preferMdd: true })).settings.quality).toEqual({ priority: 'qualite', bio: 'fruits_legumes', preferMdd: true });
    expect((await setQuality({ bio: null, preferMdd: false })).settings.quality).toEqual({ priority: 'qualite', preferMdd: false });
    const cleared = await setQuality(null);
    expect(cleared.settings.quality).toBeUndefined();
  });
});

describe('produits achetés selon les préférences', () => {
  it('priorité prix : le moins cher en caisse ; lien confirmé respecté', async () => {
    await setQuality({ priority: 'prix' });
    const list = await generate();
    expect(line(list, 'Carottes').product?.id).toBe(P.carottes);
    expect(line(list, 'Filets de poulet').product?.id).toBe(P.poulet);
    expect(line(list, 'Penne').product?.id).toBe(P.penneEco);
    expect(line(list, 'Crème fraîche').product?.id).toBe(P.creme);
    // La ligne de courses porte la gamme du produit.
    expect(line(list, 'Penne').product?.quality).toMatchObject({ tier: 'premier_prix' });
  });

  it('nouvelles préférences : liens automatiques recalculés, bio, Label Rouge, sans premier prix', async () => {
    const auto = await ctx.db.one<{ n: number }>('SELECT count(*)::int AS n FROM ingredient_product_links WHERE household_id = $1 AND NOT confirmed', [hid]);
    expect(auto.n).toBeGreaterThan(0);
    await setQuality({ bio: 'fruits_legumes', preferLabelRouge: true, avoidPremierPrix: true });
    const links = await ctx.db.many<{ ingredient_key: string; confirmed: boolean }>(
      'SELECT ingredient_key, confirmed FROM ingredient_product_links WHERE household_id = $1',
      [hid],
    );
    expect(links).toEqual([{ ingredient_key: keyOf('crème fraîche'), confirmed: true }]);

    const list = await generate();
    expect(line(list, 'Carottes').product?.id).toBe(P.carottesBio);
    expect(line(list, 'Filets de poulet').product?.id).toBe(P.pouletLr);
    expect(line(list, 'Penne').product?.id).toBe(P.penneMr);
    expect(line(list, 'Crème fraîche').product?.id).toBe(P.creme);
    // Le lien automatique (portion des recettes) suit aussi les préférences.
    const carotte = await ctx.db.one<{ product_id: number }>(
      'SELECT product_id FROM ingredient_product_links WHERE household_id = $1 AND ingredient_key = $2',
      [hid, keyOf('carottes')],
    );
    expect(Number(carotte.product_id)).toBe(P.carottesBio);
  });

  it('bio toujours : le lien confirmé (crème non bio) n’est jamais remplacé', async () => {
    await setQuality({ bio: 'toujours' });
    const list = await generate();
    expect(line(list, 'Crème fraîche').product?.id).toBe(P.creme);
    expect(line(list, 'Carottes').product?.id).toBe(P.carottesBio);
  });
});
