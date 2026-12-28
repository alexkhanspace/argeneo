import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  CatalogImportDto,
  CatalogStats,
  FreshPackResponse,
  Paged,
  ProductDetail,
  ProductSummary,
} from '@shared/api-types';
import { createTestContext, type TestClient, type TestContext } from '../../test/helpers';
import { createCatalogImport, importCatalogCsv } from './import';
import { enrichProduct } from './off';
import { setOffFetch } from './routes';
import { createCustomProduct, findProductCandidates, getPriceSource, getProductSummaries, searchProducts } from './service';
import { FRESH_PACK } from './fresh-pack';
import fs from 'node:fs';

const FIXTURES = fileURLToPath(new URL('../../../test/fixtures/', import.meta.url));
const fixture = (name: string) => path.join(FIXTURES, name);

let ctx: TestContext;
let owner: TestClient;
let householdId: string;
let otherHouseholdId: string;

async function productIdByEan(ean: string): Promise<number> {
  const r = await ctx.db.one<{ id: number }>('SELECT id FROM products WHERE ean = $1', [ean]);
  return Number(r.id);
}

async function waitImport(client: TestClient, id: string): Promise<CatalogImportDto> {
  for (let i = 0; i < 400; i++) {
    const res = await client.get(`/api/catalog/imports/${id}`);
    const dto = res.json() as CatalogImportDto;
    if (dto.status !== 'running') return dto;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('import trop long');
}

function search(client: TestClient, qs: string): Promise<Paged<ProductSummary>> {
  return client.get(`/api/catalog/products?${qs}`).then((r) => {
    expect(r.statusCode).toBe(200);
    return r.json() as Paged<ProductSummary>;
  });
}

beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ctx.signupOwner();
  householdId = owner.me.household.id;
  const other = await ctx.db.one<{ id: string }>(`INSERT INTO households (name, invite_code) VALUES ('Autre foyer', 'ZZZZ2222') RETURNING id`);
  otherHouseholdId = other.id;
});

afterAll(async () => {
  setOffFetch(null);
  await ctx?.close();
});

describe('import CSV', () => {
  it('importe une fixture (lignes ignorées, disponibilité, contenance, rayon, nutrition)', async () => {
    const progress: CatalogImportDto[] = [];
    const res = await importCatalogCsv(ctx.db, {
      source: 'drive',
      filePath: fixture('leclerc_drive_v1.csv'),
      filename: 'leclerc_drive_v1.csv',
      batchSize: 7,
      onProgress: (p) => progress.push(p),
    });
    expect(res.status).toBe('done');
    expect(res.error).toBeNull();
    expect(res.rowsTotal).toBe(20);
    expect(res.rowsImported).toBe(18);
    expect(res.rowsSkipped).toBe(2); // prix 0 + sans EAN
    expect(res.unavailableRows).toBe(2); // nivactif 5 et 0
    expect(res.newProducts).toBe(18);
    expect(res.priceChanges).toBe(0);
    expect(res.finishedAt).not.toBeNull();
    expect(progress.length).toBeGreaterThanOrEqual(3); // un appel par lot + fin

    const penne = await ctx.db.one(
      `SELECT p.*, o.price_cents, o.available, o.nivactif FROM products p JOIN product_offers o ON o.product_id = p.id AND o.source = 'drive'
       WHERE p.ean = '3999990000017'`,
    );
    expect(penne).toMatchObject({ rayon: 'epicerie_salee', is_food: true, pack_qty: 500, pack_unit: 'g', pack_count: 1, pack_source: 'parsed' });
    expect(penne).toMatchObject({ price_cents: 115, available: true, nivactif: 1, family_code: '11' });

    const farine = await ctx.db.one(`SELECT nutrition, nutrition_source FROM products WHERE ean = '3999990000116'`);
    expect(farine.nutrition_source).toBe('catalog');
    expect(farine.nutrition).toMatchObject({ kcal: 352, fat: 1.2, saturatedFat: 0.2, carbs: 72, sugars: 1.5, fiber: 3.1, proteins: 11, salt: 0.01 });

    const choco = await ctx.db.one(
      `SELECT o.available, o.nivactif FROM products p JOIN product_offers o ON o.product_id = p.id WHERE p.ean = '3999990000147'`,
    );
    expect(choco).toEqual({ available: false, nivactif: 5 });
    const carottes = await ctx.db.one(
      `SELECT o.available FROM products p JOIN product_offers o ON o.product_id = p.id WHERE p.ean = '3999990000185'`,
    );
    expect(carottes.available).toBe(true); // nivactif 3 = nouveau référencé

    const lessive = await ctx.db.one(`SELECT rayon, is_food, pack_qty, pack_unit, label_long FROM products WHERE ean = '3999990000123'`);
    expect(lessive).toMatchObject({ rayon: 'entretien', is_food: false, pack_qty: 1500, pack_unit: 'ml', label_long: 'LESSIVE LIQUIDE FRAICHEUR 30 LAVAGES' });

    const missing = await ctx.db.maybeOne(`SELECT id FROM products WHERE ean = '3999990000161'`);
    expect(missing).toBeNull();
    const history = await ctx.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM price_history WHERE source = 'drive'`);
    expect(history.n).toBe(18);
  });

  it('ré-import : prix changé historisé, produit retiré indisponible, nivactif 5 non disponible, nouveau produit', async () => {
    const res = await importCatalogCsv(ctx.db, { source: 'drive', filePath: fixture('leclerc_drive_v2.csv') });
    expect(res.status).toBe('done');
    expect(res.priceChanges).toBe(1);
    expect(res.newProducts).toBe(1);
    expect(res.retiredOffers).toBe(1);
    expect(res.rowsImported).toBe(18);

    const penneId = await productIdByEan('3999990000017');
    const detail = (await owner.get(`/api/catalog/products/${penneId}`)).json() as ProductDetail;
    expect(detail.priceCents).toBe(125);
    expect(detail.priceHistory.map((h) => h.priceCents)).toEqual([115, 125]);
    expect(detail.offers).toEqual([expect.objectContaining({ source: 'drive', priceCents: 125, available: true, nivactif: 1 })]);

    const chips = await ctx.db.one(
      `SELECT o.available FROM products p JOIN product_offers o ON o.product_id = p.id WHERE p.ean = '3999990000093'`,
    );
    expect(chips.available).toBe(false);
    const lait = await ctx.db.one(
      `SELECT o.available, o.nivactif FROM products p JOIN product_offers o ON o.product_id = p.id WHERE p.ean = '3999990000055'`,
    );
    expect(lait).toEqual({ available: false, nivactif: 5 });
    const history = await ctx.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM price_history WHERE source = 'drive'`);
    expect(history.n).toBe(20); // 18 + penne (nouveau prix) + riz (premier prix)
  });

  it('ne remplace pas une contenance ou un rayon corrigés à la main', async () => {
    const id = await productIdByEan('3999990000024');
    const res = await owner.patch(`/api/catalog/products/${id}`, { packQty: 600, packUnit: 'g', rayon: 'monde' });
    expect(res.statusCode).toBe(200);
    const d = res.json() as ProductDetail;
    expect(d).toMatchObject({ packQty: 600, packUnit: 'g', packCount: 1, packSource: 'manual', rayon: 'monde', unitPriceCents: 148, unitPriceUnit: 'kg' });

    await importCatalogCsv(ctx.db, { source: 'drive', filePath: fixture('leclerc_drive_v2.csv') });
    const after = (await owner.get(`/api/catalog/products/${id}`)).json() as ProductDetail;
    expect(after).toMatchObject({ packQty: 600, packSource: 'manual', rayon: 'monde' });
    // remise en ordre pour la suite
    await owner.patch(`/api/catalog/products/${id}`, { rayon: 'epicerie_salee' });
  });

  it('valide les corrections', async () => {
    const id = await productIdByEan('3999990000024');
    expect((await owner.patch(`/api/catalog/products/${id}`, { packQty: -2 })).statusCode).toBe(400);
    expect((await owner.patch(`/api/catalog/products/${id}`, { packUnit: 'litre' })).statusCode).toBe(400);
    const r = await owner.patch(`/api/catalog/products/${id}`, { priceCents: 100 });
    expect(r.statusCode).toBe(403);
    expect(r.json().error.message).toMatch(/catalogue Leclerc/);
    expect((await owner.patch('/api/catalog/products/99999999', { isFood: true })).statusCode).toBe(404);
    const both = await owner.patch(`/api/catalog/products/${id}`, { rayon: 'monde', isFood: false });
    expect(both.statusCode).toBe(200);
    expect(both.json()).toMatchObject({ rayon: 'monde', isFood: false });
    expect((await owner.patch(`/api/catalog/products/${id}`, { rayon: 'epicerie_salee', isFood: true })).json()).toMatchObject({
      rayon: 'epicerie_salee',
      isFood: true,
    });
    expect((await owner.patch(`/api/catalog/products/${id}`, { unknownField: 1 })).statusCode).toBe(400);
    expect((await owner.get('/api/catalog/products/abc')).statusCode).toBe(400);
  });

  it('un produit Leclerc (partagé par tous les foyers) ne se corrige que par l’administrateur', async () => {
    const member = await ctx.signupMember(owner);
    expect(member.me.user.isAdmin).not.toBe(true);
    const id = await productIdByEan('3999990000024');
    const before = await ctx.db.one('SELECT pack_qty, pack_unit, pack_source, rayon, rayon_manual, is_food FROM products WHERE id = $1', [id]);
    for (const body of [{ packQty: 5, packUnit: 'g' }, { rayon: 'animaux' }, { isFood: false }, { packQty: null }, {}]) {
      const res = await member.patch(`/api/catalog/products/${id}`, body);
      expect(res.statusCode).toBe(403);
      expect(res.json().error.message).toMatch(/administrateur/);
    }
    const after = await ctx.db.one('SELECT pack_qty, pack_unit, pack_source, rayon, rayon_manual, is_food FROM products WHERE id = $1', [id]);
    expect(after).toEqual(before);
    // Un produit perso du foyer reste modifiable par tout membre.
    const perso = (await member.post('/api/catalog/products', { label: 'Confiture maison 350 g', rayon: 'petit_dejeuner', priceCents: 250 })).json() as ProductDetail;
    const upd = await member.patch(`/api/catalog/products/${perso.id}`, { packQty: 400, packUnit: 'g', rayon: 'epicerie_sucree' });
    expect(upd.statusCode).toBe(200);
    expect(upd.json()).toMatchObject({ packQty: 400, rayon: 'epicerie_sucree' });
    expect((await member.del(`/api/catalog/products/${perso.id}`)).statusCode).toBe(204);
  });
});

describe('import par l’API', () => {
  it('réservé au responsable du foyer', async () => {
    const member = await ctx.signupMember(owner);
    const data = fs.readFileSync(fixture('leclerc_magasin_v1.csv'));
    const res = await member.upload('/api/catalog/import', { fields: { source: 'magasin' }, files: [{ field: 'file', filename: 'm.csv', mime: 'text/csv', data }] });
    expect(res.statusCode).toBe(403);
    expect((await ctx.anon.upload('/api/catalog/import', { files: [{ field: 'file', filename: 'm.csv', mime: 'text/csv', data }] })).statusCode).toBe(401);
    // Un membre peut consulter les imports
    expect((await member.get('/api/catalog/imports')).statusCode).toBe(200);
  });

  it('refuse un fichier qui n’est pas un export Leclerc, une source inconnue ou une requête sans fichier', async () => {
    const bad = await owner.upload('/api/catalog/import', {
      fields: { source: 'drive' },
      files: [{ field: 'file', filename: 'x.csv', mime: 'text/csv', data: fs.readFileSync(fixture('not_a_catalog.csv')) }],
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.message).toMatch(/Fichier non reconnu/);
    const src = await owner.upload('/api/catalog/import', {
      fields: { source: 'picard' },
      files: [{ field: 'file', filename: 'm.csv', mime: 'text/csv', data: fs.readFileSync(fixture('leclerc_magasin_v1.csv')) }],
    });
    expect(src.statusCode).toBe(400);
    expect((await owner.upload('/api/catalog/import', { fields: { source: 'drive' } })).statusCode).toBe(400);
    expect((await owner.post('/api/catalog/import', { source: 'drive' })).statusCode).toBe(400);
  });

  it('un seul import à la fois (409)', async () => {
    const running = await createCatalogImport(ctx.db, { source: 'drive', filename: 'en-cours.csv' });
    const res = await owner.upload('/api/catalog/import', {
      fields: { source: 'magasin' },
      files: [{ field: 'file', filename: 'm.csv', mime: 'text/csv', data: fs.readFileSync(fixture('leclerc_magasin_v1.csv')) }],
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toMatch(/déjà en cours/);
    await ctx.db.exec(`UPDATE catalog_imports SET status = 'failed', finished_at = now() WHERE id = $1`, [running.id]);
  });

  it('un import interrompu (battement de cœur figé) passe en échec', async () => {
    const stuck = await createCatalogImport(ctx.db, { source: 'magasin', filename: 'coupure.csv' });
    await ctx.db.exec(`UPDATE catalog_imports SET heartbeat_at = now() - interval '20 minutes' WHERE id = $1`, [stuck.id]);
    const dto = (await owner.get(`/api/catalog/imports/${stuck.id}`)).json() as CatalogImportDto;
    expect(dto).toMatchObject({ status: 'failed' });
    expect(dto.error).toMatch(/Import interrompu/);
    expect(dto.finishedAt).not.toBeNull();
  });

  it('importe en tâche de fond (202) puis expose la progression', async () => {
    const res = await owner.upload('/api/catalog/import', {
      fields: { source: 'magasin' },
      files: [{ field: 'file', filename: 'leclerc_magasin_v1.csv', mime: 'text/csv', data: fs.readFileSync(fixture('leclerc_magasin_v1.csv')) }],
    });
    expect(res.statusCode).toBe(202);
    const created = res.json() as CatalogImportDto;
    expect(created).toMatchObject({ source: 'magasin', status: 'running', filename: 'leclerc_magasin_v1.csv' });
    const done = await waitImport(owner, created.id);
    expect(done).toMatchObject({ status: 'done', rowsTotal: 3, rowsImported: 3, rowsSkipped: 0, newProducts: 1 });
    const list = (await owner.get('/api/catalog/imports')).json() as CatalogImportDto[];
    expect(list[0].id).toBe(created.id);
    const events = await ctx.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM events WHERE household_id = $1 AND type = 'catalog_imported'`, [householdId]);
    expect(events.n).toBe(1);
  });
});

describe('prix : source préférée et repli', () => {
  it('drive par défaut, repli sur le magasin', async () => {
    expect(await getPriceSource(ctx.db, householdId)).toBe('drive');
    const penne = (await search(owner, 'q=penne rigate testini 500g')).items[0];
    expect(penne).toMatchObject({ label: 'PENNE RIGATE TESTINI 500G', priceCents: 125, priceSource: 'drive', unitPriceCents: 250, unitPriceUnit: 'kg' });
    const camembert = (await search(owner, 'q=camembert')).items[0];
    expect(camembert).toMatchObject({ priceCents: 189, priceSource: 'magasin', rayon: 'fromage', available: true });
  });

  it('magasin préféré, repli sur le drive', async () => {
    await ctx.db.exec(`UPDATE households SET price_source = 'magasin' WHERE id = $1`, [householdId]);
    const map = await getProductSummaries(ctx.db, householdId, [await productIdByEan('3999990000017'), await productIdByEan('3999990000079')]);
    const [oeufs, penne] = [...map.values()].sort((a, b) => a.label.localeCompare(b.label));
    expect(oeufs).toMatchObject({ priceCents: 349, priceSource: 'drive', packQty: 12, packUnit: 'piece', unitPriceCents: 29, unitPriceUnit: 'piece' });
    expect(penne).toMatchObject({ priceCents: 99, priceSource: 'magasin' });
    await ctx.db.exec(`UPDATE households SET price_source = 'drive' WHERE id = $1`, [householdId]);
  });

  it('un produit sans offre disponible n’a pas de prix et est masqué par défaut', async () => {
    expect((await search(owner, 'q=chocolat')).items.find((p) => p.label.includes('TESTCAO'))).toBeUndefined();
    const all = await search(owner, 'q=chocolat&availableOnly=false');
    expect(all.items.find((p) => p.label.includes('TESTCAO'))).toMatchObject({ available: false, priceCents: null, packQty: 200, packCount: 2 });
  });
});

describe('recherche', () => {
  it('« penne » : les penne avant la salade de penne', async () => {
    const r = await search(owner, 'q=penne');
    const labels = r.items.map((p) => p.label);
    expect(labels.length).toBe(4);
    expect(labels[labels.length - 1]).toBe('SALADE DE PENNE AU THON 250G');
    expect(labels[0]).toMatch(/^>?PENNE RIGATE TESTINI/);
    expect(r.total).toBe(4);
  });

  it('chaque mot doit apparaître, accents et pluriels tolérés', async () => {
    expect((await search(owner, 'q=penne thon')).items.map((p) => p.label)).toEqual(['SALADE DE PENNE AU THON 250G']);
    expect((await search(owner, 'q=%C5%93ufs')).items[0].label).toBe('OEUFS FRAIS PLEIN AIR X12');
    expect((await search(owner, 'q=papier toilette')).items[0].label).toBe('PAPIER TOILETTE DOUX X12');
    expect((await search(owner, 'q=introuvablexyz')).items).toEqual([]);
  });

  it('filtres rayon, alimentaire, pagination', async () => {
    const food = await search(owner, 'food=false');
    expect(food.items.every((p) => !p.isFood)).toBe(true);
    expect(food.items.map((p) => p.label).sort()).toEqual(['CROQUETTES CHAT POULET 2KG', 'LESSIVE LIQUIDE FRAICHEUR,,1.5L', 'PAPIER TOILETTE DOUX X12']);
    const rayon = await search(owner, 'rayon=fromage');
    expect(rayon.items.map((p) => p.label)).toEqual(['CAMEMBERT TESTFROMAGE 250G']);
    const page1 = await search(owner, 'pageSize=5&page=1');
    const page2 = await search(owner, 'pageSize=5&page=2');
    expect(page1.items).toHaveLength(5);
    expect(page1.total).toBe(page2.total);
    expect(page1.items.map((p) => p.id)).not.toContain(page2.items[0].id);
    const far = await search(owner, 'pageSize=5&page=50');
    expect(far.items).toEqual([]);
    expect(far.total).toBe(page1.total);
    expect((await owner.get('/api/catalog/products?pageSize=500')).statusCode).toBe(400);
    expect((await owner.get('/api/catalog/products?rayon=lune')).statusCode).toBe(400);
  });

  it('rapprochement ingrédient : produits bruts privilégiés', async () => {
    const penne = await findProductCandidates(ctx.db, householdId, 'penne', { food: true });
    expect(penne[0].product.label).toMatch(/PENNE RIGATE TESTINI/);
    expect(penne.at(-1)!.product.label).toBe('SALADE DE PENNE AU THON 250G');
    expect(penne.every((c) => c.score >= 0 && c.score <= 1)).toBe(true);

    const poulet = await findProductCandidates(ctx.db, householdId, 'poulet', { food: true });
    expect(poulet[0].product.label).toBe('FILET POULET BLANC X2 300G');
    expect(poulet.map((c) => c.product.label)).not.toContain('CROQUETTES CHAT POULET 2KG');

    const oeufs = await findProductCandidates(ctx.db, householdId, 'Œufs');
    expect(oeufs[0].product.label).toBe('OEUFS FRAIS PLEIN AIR X12');
    expect(await findProductCandidates(ctx.db, householdId, '   ')).toEqual([]);
  });
});

describe('produits personnels du foyer', () => {
  it('création, isolation entre foyers, modification du prix, suppression', async () => {
    const res = await owner.post('/api/catalog/products', { label: 'Courgettes du marché 1 kg', rayon: 'fruits_legumes', priceCents: 280 });
    expect(res.statusCode).toBe(201);
    const p = res.json() as ProductDetail;
    expect(p).toMatchObject({
      custom: true,
      isFood: true,
      rayon: 'fruits_legumes',
      priceCents: 280,
      priceSource: null,
      priceIsEstimate: false,
      packQty: 1000,
      packUnit: 'g',
      unitPriceCents: 280,
      available: true,
      offEligible: false,
    });
    expect(p.ean).toMatch(/^perso-[0-9a-f-]{36}$/);
    expect((await search(owner, 'q=courgette')).items[0].id).toBe(p.id);
    expect((await search(owner, 'custom=true')).items.map((x) => x.id)).toEqual([p.id]);

    // Invisible pour un autre foyer
    expect((await searchProducts(ctx.db, otherHouseholdId, { q: 'courgette' })).items).toEqual([]);
    expect((await getProductSummaries(ctx.db, otherHouseholdId, [p.id])).size).toBe(0);
    expect((await findProductCandidates(ctx.db, otherHouseholdId, 'courgette')).length).toBe(0);
    expect((await findProductCandidates(ctx.db, householdId, 'courgette'))[0].product.id).toBe(p.id);

    // Produit perso d'un autre foyer : 404 pour nous
    const foreign = await createCustomProduct(ctx.db, otherHouseholdId, { label: 'Miel du voisin 500 g', rayon: 'petit_dejeuner', priceCents: 900 });
    expect((await owner.get(`/api/catalog/products/${foreign.id}`)).statusCode).toBe(404);
    expect((await owner.patch(`/api/catalog/products/${foreign.id}`, { priceCents: 1 })).statusCode).toBe(404);
    expect((await owner.del(`/api/catalog/products/${foreign.id}`)).statusCode).toBe(404);

    const upd = (await owner.patch(`/api/catalog/products/${p.id}`, { priceCents: 310, label: 'Courgettes bio 1 kg' })).json() as ProductDetail;
    expect(upd).toMatchObject({ priceCents: 310, label: 'Courgettes bio 1 kg', priceIsEstimate: false });
    const hist = await ctx.db.many(`SELECT price_cents FROM price_history WHERE product_id = $1 AND source = 'manual' ORDER BY id`, [p.id]);
    expect(hist.map((h) => h.price_cents)).toEqual([280, 310]);

    expect((await owner.del(`/api/catalog/products/${p.id}`)).statusCode).toBe(204);
    expect((await owner.get(`/api/catalog/products/${p.id}`)).statusCode).toBe(404);
    const penneId = await productIdByEan('3999990000017');
    expect((await owner.del(`/api/catalog/products/${penneId}`)).statusCode).toBe(403);
    expect((await owner.post('/api/catalog/products', { label: '  ' })).statusCode).toBe(400);
  });

  it('pack de produits frais : prix indicatifs, idempotent', async () => {
    const res = await owner.post('/api/catalog/fresh-pack');
    expect(res.statusCode).toBe(200);
    const body = res.json() as FreshPackResponse;
    expect(body.created).toBe(FRESH_PACK.length);
    expect(body.created).toBeGreaterThanOrEqual(45);
    expect(body.products).toHaveLength(FRESH_PACK.length);
    expect(body.products.every((p) => p.custom && p.priceIsEstimate && p.priceCents! > 0 && p.packQty! > 0 && p.available)).toBe(true);
    const oignons = body.products.find((p) => p.label === 'Oignons jaunes (filet 1 kg)')!;
    expect(oignons).toMatchObject({ rayon: 'fruits_legumes', packQty: 1000, packUnit: 'g', unitPriceUnit: 'kg' });
    const oeufs12 = body.products.find((p) => p.label === 'Œufs frais (boîte de 12)')!;
    expect(oeufs12).toMatchObject({ packQty: 12, packUnit: 'piece', rayon: 'cremerie' });

    const again = (await owner.post('/api/catalog/fresh-pack')).json() as FreshPackResponse;
    expect(again).toMatchObject({ created: 0, skipped: FRESH_PACK.length });

    // Recherche et rapprochement incluent les produits perso (favorisés)
    expect((await search(owner, 'q=oignon jaune')).items[0].label).toBe('Oignons jaunes (filet 1 kg)');
    const cand = await findProductCandidates(ctx.db, householdId, 'oignon', { food: true });
    expect(cand.slice(0, 2).every((c) => c.product.custom)).toBe(true);
    expect((await findProductCandidates(ctx.db, householdId, 'oignons jaunes', { food: true }))[0].product.label).toBe('Oignons jaunes (filet 1 kg)');
    const creme = await findProductCandidates(ctx.db, householdId, 'crème fraîche', { food: true });
    expect(creme[0].product.label).toBe('Crème fraîche épaisse (20 cl)');

    // Ajuster un prix indicatif lève le marqueur
    const fixed = (await owner.patch(`/api/catalog/products/${oignons.id}`, { priceCents: 219 })).json() as ProductDetail;
    expect(fixed).toMatchObject({ priceCents: 219, priceIsEstimate: false });

    // Jamais visibles par un autre foyer
    const seenByOther = (await searchProducts(ctx.db, otherHouseholdId, { q: 'oignons jaunes' })).items;
    expect(seenByOther.map((p) => p.label)).toEqual(['OIGNON JAUNE VRAC TEST']); // catalogue Leclerc uniquement
    expect(seenByOther.some((p) => p.custom)).toBe(false);
  });

  it('statistiques', async () => {
    const stats = (await owner.get('/api/catalog/stats')).json() as CatalogStats;
    expect(stats.customProducts).toBe(FRESH_PACK.length);
    expect(stats.totalProducts).toBe(20 + FRESH_PACK.length); // 19 drive + 1 magasin seul + perso
    expect(stats.bySource.find((s) => s.source === 'drive')).toMatchObject({ offers: 19 });
    expect(stats.bySource.find((s) => s.source === 'magasin')).toMatchObject({ offers: 3, available: 3 });
    expect(stats.bySource.every((s) => s.lastImportAt)).toBe(true);
    expect(stats.withNutrition).toBe(1);
    expect(stats.byRayon.find((r) => r.rayon === 'fruits_legumes')!.count).toBeGreaterThan(20);
  });
});

describe('Open Food Facts (simulé)', () => {
  const offProduct = {
    status: 1,
    product: {
      product_name: 'Penne rigate Testini',
      nutriments: { 'energy-kcal_100g': 359, fat_100g: 1.5, 'saturated-fat_100g': 0.3, carbohydrates_100g: 71, sugars_100g: 3.5, fiber_100g: 3, proteins_100g: 12.5, salt_100g: 0.01 },
      allergens_tags: ['en:gluten', 'en:eggs', 'en:inconnu'],
      image_front_small_url: 'https://images.example.test/off/small.jpg',
      image_front_url: 'https://images.example.test/off/front.jpg',
      nutriscore_grade: 'A',
      product_quantity: '500',
      product_quantity_unit: 'g',
    },
  };

  function fakeFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
    const calls: { url: string; headers: Record<string, string> }[] = [];
    const impl = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
      return handler(url, init);
    }) as typeof fetch;
    return { impl, calls };
  }

  it('enrichit nutrition, allergènes, Nutri-Score, photo et contenance manquante', async () => {
    const id = await productIdByEan('3999990000017');
    await ctx.db.exec(`UPDATE products SET pack_qty = NULL, pack_unit = NULL, pack_count = NULL, pack_source = NULL WHERE id = $1`, [id]);
    const { impl, calls } = fakeFetch(() => Response.json(offProduct));
    expect(await enrichProduct(ctx.db, id, { fetchImpl: impl, userAgent: 'KoursesTest/1.0' })).toBe('enriched');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      'https://world.openfoodfacts.org/api/v2/product/3999990000017.json?fields=product_name,nutriments,allergens_tags,image_front_small_url,image_front_url,nutriscore_grade,product_quantity,product_quantity_unit',
    );
    expect(calls[0].headers['User-Agent']).toBe('KoursesTest/1.0');
    const p = await ctx.db.one(`SELECT * FROM products WHERE id = $1`, [id]);
    expect(p).toMatchObject({
      nutrition_source: 'off',
      nutriscore: 'a',
      off_image_url: 'https://images.example.test/off/front.jpg',
      pack_qty: 500,
      pack_unit: 'g',
      pack_source: 'off',
    });
    expect(p.allergens).toEqual(['gluten', 'oeufs']);
    expect(p.nutrition).toEqual({ kcal: 359, fat: 1.5, saturatedFat: 0.3, carbs: 71, sugars: 3.5, fiber: 3, proteins: 12.5, salt: 0.01 });
    expect(p.off_checked_at).not.toBeNull();
    const summary = (await getProductSummaries(ctx.db, householdId, [id])).get(id)!;
    expect(summary.imageUrl).toBe('https://images.example.test/off/front.jpg');
  });

  it('les valeurs nutritionnelles du catalogue priment', async () => {
    const id = await productIdByEan('3999990000116');
    const { impl } = fakeFetch(() => Response.json(offProduct));
    await enrichProduct(ctx.db, id, { fetchImpl: impl, userAgent: 'KoursesTest/1.0' });
    const p = await ctx.db.one(`SELECT nutrition, nutrition_source, allergens, pack_qty, pack_source FROM products WHERE id = $1`, [id]);
    expect(p.nutrition_source).toBe('catalog');
    expect(p.nutrition.kcal).toBe(352);
    expect(p.allergens).toEqual(['gluten', 'oeufs']);
    expect(p).toMatchObject({ pack_qty: 1000, pack_source: 'parsed' });
  });

  it('ignore les EAN internes et les produits perso, gère « inconnu » et les pannes', async () => {
    const { impl, calls } = fakeFetch(() => new Response('{}', { status: 404 }));
    const internal = await productIdByEan('2000009999995');
    expect(await enrichProduct(ctx.db, internal, { fetchImpl: impl, userAgent: 'x' })).toBe('skipped');
    const perso = await ctx.db.one<{ id: number }>(`SELECT id FROM products WHERE household_id = $1 LIMIT 1`, [householdId]);
    expect(await enrichProduct(ctx.db, Number(perso.id), { fetchImpl: impl, userAgent: 'x' })).toBe('skipped');
    expect(calls).toHaveLength(0);

    const beurre = await productIdByEan('3999990000178');
    expect(await enrichProduct(ctx.db, beurre, { fetchImpl: impl, userAgent: 'x' })).toBe('not_found');
    const checked = await ctx.db.one(`SELECT off_checked_at, nutrition FROM products WHERE id = $1`, [beurre]);
    expect(checked.off_checked_at).not.toBeNull();
    expect(checked.nutrition).toBeNull();

    const status0 = fakeFetch(() => Response.json({ status: 0, status_verbose: 'product not found' }));
    expect(await enrichProduct(ctx.db, beurre, { fetchImpl: status0.impl, userAgent: 'x' })).toBe('not_found');

    const down = fakeFetch(() => {
      throw new TypeError('fetch failed');
    });
    await expect(enrichProduct(ctx.db, beurre, { fetchImpl: down.impl, userAgent: 'x' })).rejects.toMatchObject({ status: 502, code: 'off_unavailable' });
    const err500 = fakeFetch(() => new Response('oops', { status: 500 }));
    await expect(enrichProduct(ctx.db, beurre, { fetchImpl: err500.impl, userAgent: 'x' })).rejects.toMatchObject({ status: 502 });
  });

  it('route POST /catalog/products/:id/enrich', async () => {
    const { impl, calls } = fakeFetch(() => Response.json({ status: 1, product: { ...offProduct.product, nutriscore_grade: 'c', allergens_tags: ['en:milk'] } }));
    setOffFetch(impl);
    const beurre = await productIdByEan('3999990000178');
    const res = await owner.post(`/api/catalog/products/${beurre}/enrich`);
    expect(res.statusCode).toBe(200);
    const d = res.json() as ProductDetail;
    expect(d).toMatchObject({ nutritionSource: 'off', nutriscore: 'c', allergens: ['lait'], offEligible: true });
    expect(d.offCheckedAt).toBeTruthy();
    expect(calls[0].headers['User-Agent']).toBe(ctx.config.offUserAgent);

    const internal = await productIdByEan('2000009999995');
    const r400 = await owner.post(`/api/catalog/products/${internal}/enrich`);
    expect(r400.statusCode).toBe(400);
    expect(r400.json().error.message).toMatch(/code interne/);
    setOffFetch(null);
  });
});
