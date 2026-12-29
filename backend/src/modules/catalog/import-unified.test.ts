import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CatalogImportDto, CatalogStats, Paged, ProductDetail, ProductSummary } from '@shared/api-types';
import { addDays, todayParis } from '../../lib/dates';
import { createTestContext, type TestClient, type TestContext } from '../../test/helpers';
import { importCatalogFile, inspectCatalogFile, MISSING_SOURCE_MESSAGE } from './import';
import { readCatalogRecords } from './reader';
import { getProductSummaries, listPromos, searchProducts } from './service';

/**
 * Export unifié Leclerc (colonne « site », promotions), en Excel et en CSV : données
 * SYNTHÉTIQUES (EAN 3999991…), écrites dans un dossier temporaire par le test.
 */

const HEADER = [
  'site', 'noart', 'ean', 'codelec', 'libelle', 'libelle_long', 'prix_vente_ttc', 'prix_caisse_ttc', 'nivactif', 'statut',
  'en_promo', 'type_promo', 'remise_pct', 'prix_hors_promo_ttc', 'operation', 'libelle_operation', 'promo_du', 'promo_au',
  'avantage', 'image', 'Val. Energétique en kCal', 'Val. Energétique en kJ', 'Matières Grasses', 'Dont acides gras saturés',
  'Glucides', 'Dont sucres', 'Polyols', 'Fibres alimentaires', 'Protéines', 'Sel', 'Alcool', 'Acides organiques', 'Erythritol',
  'Salatrim', 'Humidité',
];

type Cell = string | number | Date | null;
interface Row {
  site: string;
  ean: string;
  codelec: string;
  libelle: string;
  vente: number | null;
  caisse: number | null;
  niv?: number;
  statut?: number;
  promo?: { type: string; pct?: number; hors: number; op?: string; label?: string; du: string | Date; au: string | Date; avantage?: string };
  kcal?: string;
}

const today = todayParis();
/** IsoDate -> « JJ/MM/AAAA » (format de l'export). */
const fr = (iso: string) => iso.split('-').reverse().join('/');
const day = (n: number) => fr(addDays(today, n));

const E = {
  cassoulet: '3999991000011',
  raclette: '3999991000028',
  amandes: '3999991000035',
  pintade: '3999991000042',
  buche: '3999991000059',
  cafe: '3999991000066',
  pandoro: '3999991000073',
  lessive: '3999991000080',
  chocolat: '3999991000097',
  biscuit: '3999991000103',
  pates: '3999991000110',
  sansPrix: '3999991000127',
  saumon: '3999991000134',
  oeufs: '3999991000141',
  riz: '3999991000158',
  entrepot: '3999991000165',
};

const OP1 = { op: '26G211G', label: 'TRAFIC POUVOIR ACHAT 11 - MIXT' };
const OP2 = { op: '26G129G', label: 'DEPENSER MOINS 29 REVEILLON -' };

function v1Rows(): Row[] {
  return [
    // --- Magasin
    { site: 'Magasin', ean: E.cassoulet, codelec: '240501010', libelle: 'CASSOULET TESTOU.1.68KG', vente: 11.99, caisse: 11.99, promo: { type: 'REMISE IMMEDIATE', hors: 11.99, ...OP1, du: day(-1), au: day(10), avantage: 'BRI: 34 % / 1 UVC' } },
    { site: 'Magasin', ean: E.raclette, codelec: '451319410', libelle: 'RACLETTE TESTMEULE 1KG', vente: 11.97, caisse: 11.97, niv: 2, promo: { type: 'BAISSE DE PRIX', pct: 15.7, hors: 14.2, ...OP1, du: day(-1), au: day(10) } },
    { site: 'Magasin', ean: E.amandes, codelec: '083106010', libelle: 'AMANDES POUDRE TEST 125G', vente: 1.53, caisse: 1.53, promo: { type: 'BAISSE DE PRIX + TICKET E.LECLERC', pct: 1.3, hors: 1.55, ...OP2, du: day(-7), au: day(5), avantage: 'TEL: 20 %' } },
    { site: 'Magasin', ean: E.pintade, codelec: '469607010', libelle: 'PINTADE TEST FERMIERE 1.2KG', vente: 7.99, caisse: 7.99, promo: { type: 'BAISSE DE PRIX + TICKET E.LECLERC', pct: 66.8, hors: 24.08, ...OP2, du: day(-7), au: day(5), avantage: 'TEL: 1 Eur.' } },
    // promo_au en vraie date Excel (lue comme numéro de série, styles ignorés)
    { site: 'Magasin', ean: E.buche, codelec: '413202010', libelle: 'BUCHE TEST VANILLE 500G', vente: 9.97, caisse: 9.97, promo: { type: 'BAISSE DE PRIX + REMISE IMMEDIATE', pct: 10.4, hors: 11.13, ...OP2, du: day(-7), au: new Date(`${addDays(today, 5)}T00:00:00Z`), avantage: 'BRI: 30 % / 1 UVC' } },
    { site: 'Magasin', ean: E.cafe, codelec: '030751050', libelle: 'CAFE TEST MOULU 2X250G', vente: 10.7, caisse: 10.7, promo: { type: 'BAISSE DE PRIX + REMISE IMMEDIATE', pct: 1.7, hors: 10.88, ...OP1, du: day(0), au: day(10), avantage: 'BRI: 6.42 E / 2 UVC' } },
    { site: 'Magasin', ean: E.pandoro, codelec: '022209910', libelle: 'PANDORO TEST 750G', vente: 8.95, caisse: 8.95, promo: { type: 'MISE EN AVANT', hors: 8.95, ...OP2, du: day(-7), au: day(5), avantage: '3614700000001 1 ACHETE = 1 OFFERT' } },
    { site: 'Magasin', ean: E.lessive, codelec: '527106010', libelle: 'LESSIVE TEST LIQUIDE 1.5L', vente: 4.85, caisse: 4.85, promo: { type: 'BAISSE DE PRIX', pct: 8.1, hors: 5.28, op: '26G050G', label: 'BLANC', du: day(-7), au: day(10) } },
    { site: 'Magasin', ean: E.chocolat, codelec: '041101010', libelle: 'CHOCOLAT POUDRE TEST 500G', vente: 2, caisse: 2, promo: { type: 'BAISSE DE PRIX', pct: 20, hors: 2.5, ...OP2, du: day(-30), au: day(-5) } },
    { site: 'Magasin', ean: E.biscuit, codelec: '260301010', libelle: 'BISCUIT TEST CEREALES 300G', vente: 1.89, caisse: 1.89, promo: { type: 'REMISE IMMEDIATE', hors: 1.89, ...OP1, du: day(3), au: day(10), avantage: 'BRI: 50 % / 1 UVC' } },
    { site: 'Magasin', ean: E.pates, codelec: '110501010', libelle: 'PATES TEST 500G', vente: 1.15, caisse: 0, kcal: '359 kcal' },
    { site: 'Magasin', ean: E.sansPrix, codelec: '110501010', libelle: 'PATES SANS PRIX 500G', vente: null, caisse: 0 },
    { site: 'Magasin', ean: E.saumon, codelec: '410201010', libelle: 'SAUMON TEST FUME 4T', vente: 6.5, caisse: 6.5, niv: 0, promo: { type: 'REMISE IMMEDIATE', hors: 6.5, ...OP1, du: day(-1), au: day(10), avantage: 'BRI: 34 % / 1 UVC' } },
    { site: 'Magasin', ean: E.oeufs, codelec: '450101010', libelle: 'OEUFS TEST X6 SSA', vente: 2.49, caisse: 2.49 },
    // --- Drive
    { site: 'Drive', ean: E.oeufs, codelec: '450101010', libelle: 'OEUFS TEST PLEIN AIR X6', vente: 2.59, caisse: 2.59 },
    { site: 'Drive', ean: E.cassoulet, codelec: '240501010', libelle: 'CASSOULET TESTOU.1.68KG', vente: 11.99, caisse: 11.99 },
    { site: 'Drive', ean: E.riz, codelec: '110301010', libelle: 'RIZ TEST LONG 1KG', vente: 1.99, caisse: 1.99, statut: 2, promo: { type: 'BAISSE DE PRIX', pct: 20.1, hors: 2.49, ...OP1, du: day(-1), au: day(10) } },
    { site: 'Entrepot', ean: E.entrepot, codelec: '110501010', libelle: 'PATES ENTREPOT 500G', vente: 1, caisse: 1 },
  ];
}

function toCells(r: Row, i: number): Cell[] {
  const p = r.promo;
  const cells: Cell[] = [
    r.site, 100 + i, r.ean, r.codelec, r.libelle, r.libelle, r.vente, r.caisse, r.niv ?? 1, r.statut ?? 1,
    p ? 'OUI' : null, p?.type ?? null, p?.pct ?? null, p?.hors ?? null, p?.op ?? null, p?.label ?? null, p?.du ?? null, p?.au ?? null,
    p?.avantage ?? null, `https://images.example.test/${r.ean}.jpg`, r.kcal ?? null,
  ];
  while (cells.length < HEADER.length) cells.push(null);
  return cells;
}

let tmpDir: string;

async function writeXlsx(name: string, rows: Row[], header = HEADER): Promise<string> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Belfort');
  ws.addRow(header);
  rows.forEach((r, i) => ws.addRow(toCells(r, i).slice(0, header.length)));
  const file = path.join(tmpDir, name);
  await wb.xlsx.writeFile(file);
  return file;
}

function writeCsv(name: string, rows: Row[]): string {
  const fmt = (c: Cell) => (c == null ? '' : c instanceof Date ? fr(c.toISOString().slice(0, 10)) : typeof c === 'number' ? String(c).replace('.', ',') : c);
  const lines = [HEADER.join(';'), ...rows.map((r, i) => toCells(r, i).map(fmt).join(';'))];
  const file = path.join(tmpDir, name);
  fs.writeFileSync(file, '\uFEFF' + lines.join('\r\n') + '\r\n');
  return file;
}

let ctx: TestContext;
let owner: TestClient;
let householdId: string;
let xlsxV1: string;

async function idOf(ean: string): Promise<number> {
  return Number((await ctx.db.one<{ id: number }>('SELECT id FROM products WHERE ean = $1', [ean])).id);
}

async function offer(ean: string, source: string) {
  return ctx.db.maybeOne(
    `SELECT o.* FROM product_offers o JOIN products p ON p.id = o.product_id WHERE p.ean = $1 AND o.source = $2`,
    [ean, source],
  );
}

async function summary(ean: string): Promise<ProductSummary> {
  const id = await idOf(ean);
  return (await getProductSummaries(ctx.db, householdId, [id])).get(id)!;
}

async function setPref(source: 'drive' | 'magasin') {
  await ctx.db.exec('UPDATE households SET price_source = $2 WHERE id = $1', [householdId, source]);
}

async function promoLabels(qs = ''): Promise<string[]> {
  const res = await owner.get(`/api/catalog/promos${qs}`);
  expect(res.statusCode).toBe(200);
  return (res.json() as Paged<ProductSummary>).items.map((p) => p.label);
}

async function waitImport(id: string): Promise<CatalogImportDto> {
  for (let i = 0; i < 1200; i++) {
    const dto = (await owner.get(`/api/catalog/imports/${id}`)).json() as CatalogImportDto;
    if (dto.status !== 'running') return dto;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('import trop long');
}

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kourses-unified-'));
  ctx = await createTestContext();
  owner = await ctx.signupOwner();
  householdId = owner.me.household.id;
  xlsxV1 = await writeXlsx('belfort_v1.xlsx', v1Rows());
});

afterAll(async () => {
  await ctx?.close();
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('export unifié Excel', () => {
  it('importe les deux sources d’un fichier .xlsx (source automatique)', async () => {
    const res = await importCatalogFile(ctx.db, { filePath: xlsxV1, filename: 'belfort_v1.xlsx', batchSize: 5 });
    expect(res).toMatchObject({ status: 'done', error: null, source: 'unified', sources: ['drive', 'magasin'] });
    expect(res.rowsTotal).toBe(18);
    expect(res.rowsSkipped).toBe(2); // sans prix + site inconnu
    expect(res.rowsImported).toBe(16);
    expect(res.unavailableRows).toBe(1); // nivactif 0
    expect(res.newProducts).toBe(14);
    expect(res.retiredOffers).toBe(0);

    const counts = await ctx.db.many<{ source: string; n: number }>(`SELECT source, count(*)::int AS n FROM product_offers GROUP BY source ORDER BY source`);
    expect(counts).toEqual([
      { source: 'drive', n: 3 },
      { source: 'magasin', n: 13 },
    ]);
    // prix caisse à 0 : prix de vente ; EAN commun aux deux sources : données produit de la ligne drive
    expect(await offer(E.pates, 'magasin')).toMatchObject({ price_cents: 115, available: true, statut: 1, promo_kind: null });
    const oeufs = await ctx.db.one(`SELECT label FROM products WHERE ean = $1`, [E.oeufs]);
    expect(oeufs.label).toBe('OEUFS TEST PLEIN AIR X6');
    expect(await offer(E.oeufs, 'magasin')).toMatchObject({ price_cents: 249 });
    expect(await offer(E.oeufs, 'drive')).toMatchObject({ price_cents: 259 });
    expect(await offer(E.riz, 'drive')).toMatchObject({ statut: 2, promo_kind: 'price_cut', promo_pct: 20.1, promo_regular_cents: 249 });
    expect(await ctx.db.maybeOne(`SELECT id FROM products WHERE ean = ANY($1)`, [[E.sansPrix, E.entrepot]])).toBeNull();
    const pates = await ctx.db.one(`SELECT nutrition, pack_qty, rayon FROM products WHERE ean = $1`, [E.pates]);
    expect(pates).toMatchObject({ nutrition: { kcal: 359 }, pack_qty: 500, rayon: 'epicerie_salee' });

    // promotions stockées (dont la date Excel de la bûche)
    expect(await offer(E.cassoulet, 'magasin')).toMatchObject({
      promo_kind: 'instant_discount',
      promo_type: 'REMISE IMMEDIATE',
      promo_label: 'TRAFIC POUVOIR ACHAT 11 - MIXT',
      promo_code: '26G211G',
      promo_start: addDays(today, -1),
      promo_end: addDays(today, 10),
      promo_regular_cents: 1199,
      promo_pct: 34,
      promo_price_cents: 791,
      promo_benefit: 'BRI: 34 % / 1 UVC',
    });
    expect(await offer(E.cassoulet, 'drive')).toMatchObject({ promo_kind: null });
    expect(await offer(E.buche, 'magasin')).toMatchObject({ promo_kind: 'instant_discount', promo_price_cents: 698, promo_end: addDays(today, 5) });
    expect(await offer(E.amandes, 'magasin')).toMatchObject({ promo_kind: 'loyalty', promo_pct: 20, promo_label: 'DEPENSER MOINS 29 REVEILLON' });
    expect(await offer(E.pintade, 'magasin')).toMatchObject({ promo_kind: 'price_cut', promo_pct: 66.8, promo_ticket_cents: 100 });
    expect(await offer(E.cafe, 'magasin')).toMatchObject({ promo_kind: 'instant_discount', promo_min_qty: 2, promo_price_cents: 749 });
    expect(await offer(E.pandoro, 'magasin')).toMatchObject({ promo_kind: 'highlight', promo_pct: null });
  });

  it('résumé produit : promotion de l’offre retenue et prix effectif', async () => {
    // Drive préféré : l'offre drive du cassoulet n'est pas en promotion
    expect(await summary(E.cassoulet)).toMatchObject({ priceSource: 'drive', priceCents: 1199, promo: null, effectivePriceCents: 1199 });
    await setPref('magasin');
    const cassoulet = await summary(E.cassoulet);
    expect(cassoulet).toMatchObject({ priceSource: 'magasin', priceCents: 1199, effectivePriceCents: 791 });
    expect(cassoulet.promo).toEqual({
      kind: 'instant_discount',
      type: 'REMISE IMMEDIATE',
      label: 'TRAFIC POUVOIR ACHAT 11 - MIXT',
      startsOn: addDays(today, -1),
      endsOn: addDays(today, 10),
      regularPriceCents: 1199,
      discountPct: 34,
      benefit: 'Remise immédiate de 34\u00A0% en caisse',
      effectivePriceCents: 791,
      active: true,
      minQuantity: null,
      ticketCents: null,
    });
    expect(cassoulet.unitPriceCents).toBe(714); // prix au kg calculé sur le prix en rayon
    await setPref('drive');

    expect(await summary(E.cafe)).toMatchObject({ priceCents: 1070, effectivePriceCents: 1070, promo: { minQuantity: 2, effectivePriceCents: 749, active: true } });
    expect(await summary(E.amandes)).toMatchObject({ effectivePriceCents: 153, promo: { kind: 'loyalty', discountPct: 20, effectivePriceCents: 153 } });
    expect(await summary(E.pintade)).toMatchObject({ promo: { kind: 'price_cut', regularPriceCents: 2408, ticketCents: 100, benefit: '1\u00A0€ crédités sur la carte E.Leclerc' } });
    expect(await summary(E.pandoro)).toMatchObject({ promo: { kind: 'highlight', benefit: '1 ACHETE = 1 OFFERT', effectivePriceCents: null } });
    // expirée, à venir : présentes mais inactives, sans effet sur le prix
    expect(await summary(E.chocolat)).toMatchObject({ effectivePriceCents: 200, promo: { active: false, endsOn: addDays(today, -5) } });
    expect(await summary(E.biscuit)).toMatchObject({ effectivePriceCents: 189, promo: { active: false, kind: 'instant_discount' } });
    expect(await summary(E.pates)).toMatchObject({ promo: null, effectivePriceCents: 115 });
    // indisponible : pas de prix, pas de promotion
    expect(await summary(E.saumon)).toMatchObject({ available: false, priceCents: null, promo: null, effectivePriceCents: null });
  });

  it('GET /catalog/promos : promotions actives, alimentaire d’abord, remise décroissante', async () => {
    const food = ['PINTADE TEST FERMIERE 1.2KG', 'BUCHE TEST VANILLE 500G', 'CAFE TEST MOULU 2X250G', 'RIZ TEST LONG 1KG', 'AMANDES POUDRE TEST 125G', 'RACLETTE TESTMEULE 1KG', 'PANDORO TEST 750G'];
    expect(await promoLabels()).toEqual([...food, 'LESSIVE TEST LIQUIDE 1.5L']);
    const page = (await owner.get('/api/catalog/promos?pageSize=3&page=2')).json() as Paged<ProductSummary>;
    expect(page).toMatchObject({ total: 8, page: 2, pageSize: 3 });
    expect(page.items.map((p) => p.label)).toEqual(food.slice(3, 6));
    expect(page.items.every((p) => p.promo?.active)).toBe(true);
    expect(await promoLabels('?food=false')).toEqual(['LESSIVE TEST LIQUIDE 1.5L']);
    expect(await promoLabels('?food=true&rayon=fromage')).toEqual(['RACLETTE TESTMEULE 1KG']);
    const far = (await owner.get('/api/catalog/promos?page=9')).json() as Paged<ProductSummary>;
    expect(far).toMatchObject({ items: [], total: 8 });
    expect((await owner.get('/api/catalog/promos?pageSize=500')).statusCode).toBe(400);
    expect((await owner.get('/api/catalog/promos?rayon=lune')).statusCode).toBe(400);

    // magasin préféré : le cassoulet (promo magasin) entre dans la liste
    await setPref('magasin');
    const mag = await listPromos(ctx.db, householdId, { food: true });
    expect(mag.items.map((p) => p.label).slice(0, 3)).toEqual(['PINTADE TEST FERMIERE 1.2KG', 'BUCHE TEST VANILLE 500G', 'CASSOULET TESTOU.1.68KG']);
    await setPref('drive');
  });

  it('filtre promo=true de la recherche', async () => {
    const res = (await owner.get('/api/catalog/products?promo=true')).json() as Paged<ProductSummary>;
    expect(res.total).toBe(8);
    expect(res.items.map((p) => p.label)).toEqual([...res.items.map((p) => p.label)].sort((a, b) => a.localeCompare(b)));
    const q = await searchProducts(ctx.db, householdId, { q: 'test', promo: true, food: true });
    expect(q.items.map((p) => p.label).sort()).toEqual(
      ['AMANDES POUDRE TEST 125G', 'BUCHE TEST VANILLE 500G', 'CAFE TEST MOULU 2X250G', 'PANDORO TEST 750G', 'PINTADE TEST FERMIERE 1.2KG', 'RACLETTE TESTMEULE 1KG', 'RIZ TEST LONG 1KG'],
    );
    expect((await searchProducts(ctx.db, householdId, { q: 'test' })).total).toBe(13); // sans filtre : tous les produits disponibles
  });

  it('détail produit : promotion et statut par offre ; statistiques', async () => {
    const d = (await owner.get(`/api/catalog/products/${await idOf(E.cassoulet)}`)).json() as ProductDetail;
    expect(d.offers.map((o) => [o.source, o.statut, o.promo?.kind ?? null, o.promo?.effectivePriceCents ?? null])).toEqual([
      ['drive', 1, null, null],
      ['magasin', 1, 'instant_discount', 791],
    ]);
    const stats = (await owner.get('/api/catalog/stats')).json() as CatalogStats;
    expect(stats.activePromos).toBe(9); // 8 + cassoulet (offre magasin)
    expect(stats.bySource.map((s) => [s.source, s.offers, s.lastImportAt != null])).toEqual([
      ['drive', 3, true],
      ['magasin', 13, true],
    ]);
  });
});

describe('réimport, source forcée, ancien format', () => {
  it('réimport CSV unifié : promotions absentes effacées, offres absentes retirées par source', async () => {
    const rows = v1Rows()
      .filter((r) => r.ean !== E.raclette)
      .map((r) => {
        if (r.ean === E.cassoulet) return { ...r, promo: undefined };
        if (r.ean === E.amandes) return { ...r, vente: 1.49, caisse: 1.49 };
        return r;
      });
    // lignes drive en premier, petits lots : la ligne magasin d'un EAN commun arrive dans un lot ultérieur
    const file = writeCsv('belfort_v2.csv', rows.reverse());
    const res = await importCatalogFile(ctx.db, { filePath: file, filename: 'belfort_v2.csv', batchSize: 2 });
    expect(res).toMatchObject({ status: 'done', source: 'unified', sources: ['drive', 'magasin'], retiredOffers: 1, priceChanges: 1, newProducts: 0 });
    expect(await offer(E.cassoulet, 'magasin')).toMatchObject({ promo_kind: null, promo_pct: null, promo_benefit: null, available: true });
    expect(await offer(E.raclette, 'magasin')).toMatchObject({ available: false, promo_kind: null });
    expect(await offer(E.amandes, 'magasin')).toMatchObject({ price_cents: 149, promo_kind: 'loyalty' });
    expect(await promoLabels('?food=true')).not.toContain('RACLETTE TESTMEULE 1KG');
    expect((await ctx.db.one(`SELECT label FROM products WHERE ean = $1`, [E.oeufs])).label).toBe('OEUFS TEST PLEIN AIR X6');
    await setPref('magasin');
    expect(await summary(E.cassoulet)).toMatchObject({ promo: null, effectivePriceCents: 1199 });
    await setPref('drive');
  });

  it('source forcée : seules les lignes de cette source, l’autre source n’est pas touchée', async () => {
    const res = await importCatalogFile(ctx.db, { source: 'drive', filePath: xlsxV1, filename: 'belfort_v1.xlsx' });
    expect(res).toMatchObject({ status: 'done', source: 'drive', sources: ['drive'], rowsTotal: 4, rowsImported: 3, rowsSkipped: 1, retiredOffers: 0 });
    // magasin inchangé depuis le réimport v2
    expect(await offer(E.raclette, 'magasin')).toMatchObject({ available: false, promo_kind: null });
    expect(await offer(E.cassoulet, 'magasin')).toMatchObject({ promo_kind: null });

    const mag = await importCatalogFile(ctx.db, { source: 'magasin', filePath: xlsxV1, filename: 'belfort_v1.xlsx' });
    // la ligne au site inconnu reste comptée comme ignorée
    expect(mag).toMatchObject({ status: 'done', source: 'magasin', sources: ['magasin'], rowsTotal: 15, rowsImported: 13, rowsSkipped: 2 });
    expect(await offer(E.raclette, 'magasin')).toMatchObject({ available: true, promo_kind: 'price_cut' });
    expect(await offer(E.cassoulet, 'magasin')).toMatchObject({ promo_kind: 'instant_discount' });

    // aucune ligne de la source demandée
    const onlyDrive = await writeXlsx('drive_only.xlsx', v1Rows().filter((r) => r.site === 'Drive'));
    const none = await importCatalogFile(ctx.db, { source: 'magasin', filePath: onlyDrive });
    expect(none).toMatchObject({ status: 'failed', error: 'Aucun produit magasin importable dans ce fichier.' });
  });

  it('ancien format (sans « site ») : source obligatoire, promotions conservées, Excel accepté', async () => {
    const legacyHeader = ['noart', 'ean', 'codelec', 'libelle', 'libelle_long', 'prix_ttc', 'nivactif', 'image'];
    const magRows = v1Rows().filter((r) => r.site === 'Magasin' && r.caisse);
    const legacyCsv = path.join(tmpDir, 'legacy_magasin.csv');
    fs.writeFileSync(
      legacyCsv,
      [legacyHeader.join(';'), ...magRows.map((r, i) => [800 + i, r.ean, r.codelec, r.libelle, r.libelle, String(r.caisse).replace('.', ','), r.niv ?? 1, ''].join(';'))].join('\n'),
    );
    await expect(importCatalogFile(ctx.db, { filePath: legacyCsv })).rejects.toMatchObject({ status: 400, message: MISSING_SOURCE_MESSAGE });
    await expect(importCatalogFile(ctx.db, { source: 'auto', filePath: legacyCsv })).rejects.toMatchObject({ status: 400 });

    const res = await importCatalogFile(ctx.db, { source: 'magasin', filePath: legacyCsv });
    expect(res).toMatchObject({ status: 'done', source: 'magasin', sources: ['magasin'], rowsImported: 12 });
    // pas de colonnes de promotion : promotions et statut conservés
    expect(await offer(E.cassoulet, 'magasin')).toMatchObject({ promo_kind: 'instant_discount', promo_price_cents: 791, statut: 1 });
    expect(await offer(E.pates, 'magasin')).toMatchObject({ available: false }); // absent du fichier (prix caisse 0 exclu)

    // ancien format en Excel
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Drive');
    ws.addRow(legacyHeader);
    ws.addRow([900, E.riz, '110301010', 'RIZ TEST LONG 1KG', null, 2.09, 1, null]);
    const legacyXlsx = path.join(tmpDir, 'legacy_drive.xlsx');
    await wb.xlsx.writeFile(legacyXlsx);
    const x = await importCatalogFile(ctx.db, { source: 'drive', filePath: legacyXlsx });
    expect(x).toMatchObject({ status: 'done', source: 'drive', rowsImported: 1, priceChanges: 1, retiredOffers: 2 });
    expect(await offer(E.riz, 'drive')).toMatchObject({ price_cents: 209, promo_kind: 'price_cut' });
  });
});

describe('import par l’API (Excel, CSV, source facultative)', () => {
  const upload = (data: Buffer, filename: string, fields: Record<string, string> = {}) =>
    owner.upload('/api/catalog/import', { fields, files: [{ field: 'file', filename, mime: 'application/octet-stream', data }] });

  it('Excel sans source : import unifié en tâche de fond', async () => {
    const res = await upload(fs.readFileSync(xlsxV1), 'belfort.xlsx');
    expect(res.statusCode).toBe(202);
    const created = res.json() as CatalogImportDto;
    expect(created).toMatchObject({ source: 'unified', status: 'running', filename: 'belfort.xlsx' });
    const done = await waitImport(created.id);
    expect(done).toMatchObject({ status: 'done', source: 'unified', sources: ['drive', 'magasin'], rowsImported: 16 });
    const ev = await ctx.db.one(`SELECT payload FROM events WHERE household_id = $1 AND type = 'catalog_imported' ORDER BY created_at DESC LIMIT 1`, [householdId]);
    expect(ev.payload).toMatchObject({ source: 'unified', sources: ['drive', 'magasin'], importId: created.id });
  });

  it('source « auto » ou forcée, ancien format sans source refusé, fichiers invalides', async () => {
    const forced = await upload(fs.readFileSync(xlsxV1), 'belfort.xlsx', { source: 'drive' });
    expect(forced.statusCode).toBe(202);
    expect(await waitImport((forced.json() as CatalogImportDto).id)).toMatchObject({ status: 'done', source: 'drive', sources: ['drive'] });

    const legacy = fs.readFileSync(path.join(tmpDir, 'legacy_magasin.csv'));
    for (const fields of [{}, { source: 'auto' }] as Record<string, string>[]) {
      const r = await upload(legacy, 'magasin.csv', fields);
      expect(r.statusCode).toBe(400);
      expect(r.json().error.message).toMatch(/colonne « site »/);
    }
    const ok = await upload(legacy, 'magasin.csv', { source: 'magasin' });
    expect(ok.statusCode).toBe(202);
    expect(await waitImport((ok.json() as CatalogImportDto).id)).toMatchObject({ status: 'done', source: 'magasin' });

    const xls = await upload(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]), 'vieux.xls');
    expect(xls.statusCode).toBe(400);
    expect(xls.json().error.message).toMatch(/Excel 97-2003/);
    const fake = await upload(Buffer.from('pas un classeur'), 'faux.xlsx');
    expect(fake.statusCode).toBe(400);
    expect(fake.json().error.message).toMatch(/Excel \(\.xlsx\) illisible/);
    const broken = await upload(Buffer.concat([Buffer.from('PK\u0003\u0004'), Buffer.alloc(200)]), 'casse.xlsx');
    expect(broken.statusCode).toBe(400);
    expect(broken.json().error.message).toMatch(/Excel illisible|non reconnu|vide/);
    const bad = await upload(Buffer.from('nom;prix\nPommes;2,5\n'), 'x.csv', { source: 'auto' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.message).toMatch(/Fichier non reconnu/);
    expect((await upload(legacy, 'm.csv', { source: 'picard' })).statusCode).toBe(400);
  });
});

describe('fichiers temporaires d’exceljs', () => {
  it('une feuille placée avant sharedStrings.xml (ordre d’Excel) ne laisse ni copie ni descripteur ouvert', async () => {
    // Écrit AVANT de rediriger TMPDIR : l'écriture exceljs a ses propres fichiers temporaires.
    const xlsx = await writeXlsx('belfort_tmp.xlsx', v1Rows());
    const zip = fs.readFileSync(xlsx).toString('latin1');
    expect(zip.indexOf('xl/worksheets/sheet1.xml')).toBeLessThan(zip.indexOf('xl/sharedStrings.xml'));
    const dedicated = fs.mkdtempSync(path.join(tmpDir, 'exceljs-'));
    const openFds = () =>
      fs.existsSync('/proc/self/fd')
        ? fs.readdirSync('/proc/self/fd').filter((fd) => {
            try {
              return fs.readlinkSync(`/proc/self/fd/${fd}`).startsWith(dedicated);
            } catch {
              return false;
            }
          })
        : [];
    const prev = process.env.TMPDIR;
    process.env.TMPDIR = dedicated;
    try {
      expect(os.tmpdir()).toBe(dedicated);
      // En-tête seul (contrôle avant la réponse 202).
      expect((await inspectCatalogFile(xlsx, 'belfort_tmp.xlsx')).format).toBe('xlsx');
      expect(fs.readdirSync(dedicated)).toEqual([]);
      // Lecture interrompue au milieu de la feuille.
      let n = 0;
      for await (const _rec of readCatalogRecords(xlsx, 'xlsx')) if (++n === 3) break;
      expect(fs.readdirSync(dedicated)).toEqual([]);
      // Import complet (en-tête puis toutes les lignes).
      const res = await importCatalogFile(ctx.db, { filePath: xlsx, filename: 'belfort_tmp.xlsx' });
      expect(res).toMatchObject({ status: 'done', rowsTotal: 18 });
      expect(fs.readdirSync(dedicated)).toEqual([]);
      // Les descripteurs des copies sont fermés par exceljs (de façon asynchrone).
      await vi.waitFor(() => expect(openFds()).toEqual([]), { timeout: 2000, interval: 20 });
    } finally {
      if (prev === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = prev;
    }
  });
});
