import { describe, expect, it } from 'vitest';
import { mapColumns, parseRow, schemaOf } from './import';
import {
  buildOfferPromo,
  cleanOperationLabel,
  describeAdvantage,
  effectivePrice,
  isPromoActive,
  parseAdvantage,
  parsePromoDate,
  type PromoCells,
  toProductPromo,
} from './promo';
import { cellText } from './reader';

const NB = '\u00A0';

function cells(p: Partial<PromoCells>): PromoCells {
  return { enPromo: 'OUI', type: '', remisePct: '', regular: '', code: '26G211G', label: '', start: '', end: '', benefit: '', ...p };
}

describe('avantage', () => {
  it('décode BRI, TEL et offres de lot', () => {
    expect(parseAdvantage('BRI: 34 % / 1 UVC')).toMatchObject({ mechanic: 'instant', pct: 34, cents: null, units: 1 });
    expect(parseAdvantage('BRI: 6.42 E / 2 UVC')).toMatchObject({ mechanic: 'instant', pct: null, cents: 642, units: 2 });
    expect(parseAdvantage('BRI: 30 E / 1 UVC')).toMatchObject({ mechanic: 'instant', cents: 3000, units: 1 });
    expect(parseAdvantage('TEL: 20 %')).toMatchObject({ mechanic: 'ticket', pct: 20, cents: null });
    expect(parseAdvantage('TEL: 1.20 Eur.')).toMatchObject({ mechanic: 'ticket', pct: null, cents: 120 });
    expect(parseAdvantage('TEL: 1 Eur.')).toMatchObject({ mechanic: 'ticket', cents: 100 });
    expect(parseAdvantage('3614708342125 LOT BRII 2M68PCT TARTE EN OR HERTA')).toMatchObject({
      mechanic: 'offer',
      text: 'LOT BRII 2M68PCT TARTE EN OR HERTA',
    });
    expect(parseAdvantage('   ')).toBeNull();
    expect(parseAdvantage(null)).toBeNull();
  });

  it('texte lisible', () => {
    expect(describeAdvantage('BRI: 34 % / 1 UVC')).toBe(`Remise immédiate de 34${NB}% en caisse`);
    expect(describeAdvantage('BRI: 6.42 E / 2 UVC')).toBe(`Remise immédiate de 6,42${NB}€ pour 2 achetés`);
    expect(describeAdvantage('TEL: 20 %')).toBe(`20${NB}% crédités sur la carte E.Leclerc`);
    expect(describeAdvantage('TEL: 1.20 Eur.')).toBe(`1,20${NB}€ crédités sur la carte E.Leclerc`);
    expect(describeAdvantage('3614708205574 1 ACHETE = 1 OFFERT')).toBe('1 ACHETE = 1 OFFERT');
    expect(describeAdvantage('3614708342125 LOT BRII 2M68PCT TARTE EN OR HERTA')).toBe(`LOT BRI 2E À -68${NB}% TARTE EN OR HERTA`);
    expect(describeAdvantage('')).toBeNull();
  });
});

describe('dates et libellés', () => {
  it('dates de promotion', () => {
    expect(parsePromoDate('28/12/2026')).toBe('2026-12-28');
    expect(parsePromoDate('1/2/2027')).toBe('2027-02-01');
    expect(parsePromoDate('10/01/27')).toBe('2027-01-10');
    expect(parsePromoDate('2027-01-10')).toBe('2027-01-10');
    expect(parsePromoDate('2027-01-10T00:00:00.000Z')).toBe('2027-01-10');
    expect(parsePromoDate('46384')).toBe('2026-12-28'); // numéro de série Excel
    expect(parsePromoDate('31/02/2026')).toBeNull();
    expect(parsePromoDate('demain')).toBeNull();
    expect(parsePromoDate('')).toBeNull();
  });

  it('libellé d’opération nettoyé', () => {
    expect(cleanOperationLabel('DEPENSER MOINS 29 REVEILLON -')).toBe('DEPENSER MOINS 29 REVEILLON');
    expect(cleanOperationLabel('  TRAFIC POUVOIR ACHAT 11 - MIXT ')).toBe('TRAFIC POUVOIR ACHAT 11 - MIXT');
    expect(cleanOperationLabel(' - ')).toBeNull();
  });
});

describe('promotion d’une ligne', () => {
  it('remise immédiate (BRI %) : prix effectif', () => {
    // CASSOULET CASTELNAUDARY 1,68 kg à 11,99 €, BRI 34 % du 28/12/2026 au 10/01/2027
    const p = buildOfferPromo(
      cells({ type: 'REMISE IMMEDIATE', regular: '11.99', label: 'TRAFIC POUVOIR ACHAT 11 - MIXT', start: '28/12/2026', end: '10/01/2027', benefit: 'BRI: 34 % / 1 UVC' }),
      1199,
    );
    expect(p).toEqual({
      kind: 'instant_discount',
      type: 'REMISE IMMEDIATE',
      label: 'TRAFIC POUVOIR ACHAT 11 - MIXT',
      code: '26G211G',
      start: '2026-12-28',
      end: '2027-01-10',
      regularCents: 1199,
      pct: 34,
      priceCents: 791,
      minQty: null,
      ticketCents: null,
      benefit: 'BRI: 34 % / 1 UVC',
    });
  });

  it('baisse de prix + remise immédiate : remise totale depuis le prix habituel', () => {
    const p = buildOfferPromo(cells({ type: 'BAISSE DE PRIX + REMISE IMMEDIATE', remisePct: '10.4', regular: '11.13', benefit: 'BRI: 30 % / 1 UVC' }), 997);
    expect(p).toMatchObject({ kind: 'instant_discount', regularCents: 1113, priceCents: 698, pct: 37.3, minQty: null });
  });

  it('remise immédiate en euros sur un lot (« / 2 UVC »)', () => {
    const p = buildOfferPromo(cells({ type: 'BAISSE DE PRIX + REMISE IMMEDIATE', remisePct: '1.7', regular: '10.88', benefit: 'BRI: 6.42 E / 2 UVC' }), 1070);
    expect(p).toMatchObject({ kind: 'instant_discount', priceCents: 749, minQty: 2, pct: 31.2 });
    const eau = buildOfferPromo(cells({ type: 'REMISE IMMEDIATE', regular: '2.49', benefit: 'BRI: 2.70 E / 3 UVC' }), 270);
    expect(eau).toMatchObject({ kind: 'instant_discount', priceCents: 180, minQty: 3, regularCents: null, pct: 33.3 });
  });

  it('baisse de prix', () => {
    const p = buildOfferPromo(cells({ type: 'BAISSE DE PRIX', remisePct: '15.7', regular: '14.2' }), 1197);
    expect(p).toMatchObject({ kind: 'price_cut', regularCents: 1420, pct: 15.7, priceCents: null, benefit: null });
    // prix habituel absent : remise de la colonne remise_pct
    expect(buildOfferPromo(cells({ type: 'BAISSE DE PRIX', remisePct: '12' }), 500)).toMatchObject({ kind: 'price_cut', pct: 12, regularCents: null });
    // offre de lot dans « avantage » : reste une baisse de prix
    expect(buildOfferPromo(cells({ type: 'BAISSE DE PRIX', remisePct: '11.7', regular: '2.57', benefit: '3614708342125 LOT BRII 2M68PCT TARTE EN OR' }), 227)).toMatchObject({
      kind: 'price_cut',
      pct: 11.7,
    });
  });

  it('ticket E.Leclerc, seul ou avec une baisse de prix (avantage le plus fort)', () => {
    expect(buildOfferPromo(cells({ type: 'TICKET E.LECLERC', regular: '3.2', benefit: 'TEL: 10 %' }), 320)).toMatchObject({ kind: 'loyalty', pct: 10, ticketCents: null });
    expect(buildOfferPromo(cells({ type: 'BAISSE DE PRIX + TICKET E.LECLERC', remisePct: '1.3', regular: '1.55', benefit: 'TEL: 20 %' }), 153)).toMatchObject({
      kind: 'loyalty',
      pct: 20,
      regularCents: 155,
    });
    expect(buildOfferPromo(cells({ type: 'BAISSE DE PRIX + TICKET E.LECLERC', remisePct: '66.8', regular: '24.08', benefit: 'TEL: 1 Eur.' }), 799)).toMatchObject({
      kind: 'price_cut',
      pct: 66.8,
      ticketCents: 100,
    });
    // ticket en euros : équivalent en % du prix
    expect(buildOfferPromo(cells({ type: 'BAISSE DE PRIX + TICKET E.LECLERC', remisePct: '2.3', regular: '15.14', benefit: 'TEL: 1.20 Eur.' }), 1479)).toMatchObject({
      kind: 'loyalty',
      pct: 8.1,
      ticketCents: 120,
    });
  });

  it('mise en avant, type inconnu, pas de promotion', () => {
    expect(buildOfferPromo(cells({ type: 'MISE EN AVANT', regular: '8.95' }), 895)).toMatchObject({ kind: 'highlight', pct: null, regularCents: 895, priceCents: null });
    expect(buildOfferPromo(cells({ type: 'MISE EN AVANT', regular: '1.69' }), 129)).toMatchObject({ kind: 'highlight', pct: null });
    expect(buildOfferPromo(cells({ type: 'MISE EN AVANT', benefit: '3614708205574 1 ACHETE = 1 OFFERT' }), 449)).toMatchObject({
      kind: 'highlight',
      benefit: '3614708205574 1 ACHETE = 1 OFFERT',
    });
    expect(buildOfferPromo(cells({ type: 'JEU CONCOURS' }), 449)).toMatchObject({ kind: 'other', type: 'JEU CONCOURS' });
    expect(buildOfferPromo(cells({ type: '' }), 449)).toMatchObject({ kind: 'other', type: 'PROMO' });
    expect(buildOfferPromo(cells({ enPromo: '', type: '' }), 449)).toBeNull();
    // type renseigné sans « OUI » : promotion quand même
    expect(buildOfferPromo(cells({ enPromo: '', type: 'BAISSE DE PRIX', regular: '5' }), 400)).toMatchObject({ kind: 'price_cut', pct: 20 });
  });
});

describe('promotion lue (DTO)', () => {
  const row = {
    promo_kind: 'instant_discount' as const,
    promo_type: 'REMISE IMMEDIATE',
    promo_label: 'TRAFIC POUVOIR ACHAT 11 - MIXT',
    promo_start: '2026-12-28',
    promo_end: '2027-01-10',
    promo_regular_cents: 1199,
    promo_pct: '34',
    promo_price_cents: 791,
    promo_min_qty: null,
    promo_ticket_cents: null,
    promo_benefit: 'BRI: 34 % / 1 UVC',
  };

  it('active entre les bornes incluses', () => {
    expect(isPromoActive('2026-12-28', '2027-01-10', '2026-12-28')).toBe(true);
    expect(isPromoActive('2026-12-28', '2027-01-10', '2027-01-10')).toBe(true);
    expect(isPromoActive('2026-12-28', '2027-01-10', '2027-01-11')).toBe(false);
    expect(isPromoActive('2026-12-28', '2027-01-10', '2026-12-27')).toBe(false);
    expect(isPromoActive(null, null, '2030-01-01')).toBe(true);
    expect(isPromoActive(null, '2026-12-31', '2026-12-30')).toBe(true);
  });

  it('DTO et prix effectif', () => {
    const p = toProductPromo(row, 1199, '2027-01-02')!;
    expect(p).toEqual({
      kind: 'instant_discount',
      type: 'REMISE IMMEDIATE',
      label: 'TRAFIC POUVOIR ACHAT 11 - MIXT',
      startsOn: '2026-12-28',
      endsOn: '2027-01-10',
      regularPriceCents: 1199,
      discountPct: 34,
      benefit: `Remise immédiate de 34${NB}% en caisse`,
      effectivePriceCents: 791,
      active: true,
      minQuantity: null,
      ticketCents: null,
    });
    expect(effectivePrice(1199, p)).toBe(791);
    const later = toProductPromo(row, 1199, '2027-01-11')!;
    expect(later.active).toBe(false);
    expect(effectivePrice(1199, later)).toBe(1199);
    // remise dès 2 articles : le prix d'un article reste le prix en rayon
    const lot = toProductPromo({ ...row, promo_min_qty: 2, promo_price_cents: 749 }, 1070, '2027-01-02')!;
    expect(lot).toMatchObject({ effectivePriceCents: 749, minQuantity: 2 });
    expect(effectivePrice(1070, lot)).toBe(1070);
    // baisse de prix : le prix payé est le prix en rayon
    const cut = toProductPromo({ ...row, promo_kind: 'price_cut', promo_price_cents: null, promo_pct: 15.7 }, 1197, '2027-01-02')!;
    expect(cut).toMatchObject({ kind: 'price_cut', effectivePriceCents: 1197, discountPct: 15.7 });
    expect(effectivePrice(1197, cut)).toBe(1197);
    expect(toProductPromo({ ...row, promo_kind: 'highlight' }, 895, '2027-01-02')).toMatchObject({ effectivePriceCents: null });
    expect(toProductPromo({ ...row, promo_kind: null }, 1199, '2027-01-02')).toBeNull();
    expect(effectivePrice(null, p)).toBeNull();
    expect(effectivePrice(500, null)).toBe(500);
  });
});

describe('lignes du format unifié', () => {
  const header =
    'site;noart;ean;codelec;libelle;libelle_long;prix_vente_ttc;prix_caisse_ttc;nivactif;statut;en_promo;type_promo;remise_pct;prix_hors_promo_ttc;operation;libelle_operation;promo_du;promo_au;avantage;image;Val. Energétique en kCal'.split(
      ';',
    );
  const cols = mapColumns(header);
  const rec = (o: Record<string, string>) => header.map((h) => o[h] ?? '');

  it('détecte le schéma', () => {
    expect(schemaOf(cols)).toBe('unified');
    expect(cols.promo).not.toBeNull();
    expect(schemaOf(mapColumns(['noart', 'ean', 'codelec', 'libelle', 'libelle_long', 'prix_ttc', 'nivactif']))).toBe('legacy');
    expect(mapColumns(['noart', 'ean', 'libelle', 'prix_ttc']).promo).toBeNull();
    expect(() => mapColumns(['site', 'ean', 'libelle'])).toThrow(/Fichier non reconnu/);
  });

  it('source par ligne, prix caisse sinon prix de vente, source forcée', () => {
    const drive = rec({ site: 'Drive', ean: '3999991000011', codelec: '110501010', libelle: 'PATES TEST 500G', prix_vente_ttc: '1.15', prix_caisse_ttc: '0', nivactif: '1', statut: '2' });
    const r = parseRow(drive, cols);
    expect(r).toMatchObject({ ok: true, row: { source: 'drive', priceCents: 115, available: true, statut: 2, promo: null } });
    expect(parseRow(drive, cols, 'magasin')).toEqual({ ok: false, reason: 'other_source' });
    expect(parseRow(rec({ ...Object.fromEntries(header.map((h, i) => [h, drive[i]])), site: 'Entrepôt' }), cols)).toEqual({ ok: false, reason: 'bad_site' });
    const mag = rec({ site: 'Magasin', ean: '3999991000028', libelle: 'TEST', prix_vente_ttc: '11.99', prix_caisse_ttc: '10.99', nivactif: '0' });
    expect(parseRow(mag, cols)).toMatchObject({ ok: true, row: { source: 'magasin', priceCents: 1099, available: false } });
    expect(parseRow(rec({ site: 'Magasin', ean: '3999991000035', libelle: 'TEST', prix_caisse_ttc: '0' }), cols)).toEqual({ ok: false, reason: 'no_price' });
  });

  it('promotion de la ligne', () => {
    const r = parseRow(
      rec({
        site: 'Magasin',
        ean: '3999991000042',
        libelle: 'CASSOULET TEST 1.68KG',
        prix_vente_ttc: '11.99',
        prix_caisse_ttc: '11.99',
        nivactif: '1',
        en_promo: 'OUI',
        type_promo: 'REMISE IMMEDIATE',
        prix_hors_promo_ttc: '11.99',
        promo_du: '28/12/2026',
        promo_au: '10/01/2027',
        avantage: 'BRI: 34 % / 1 UVC',
      }),
      cols,
    );
    expect(r.ok && r.row.promo).toMatchObject({ kind: 'instant_discount', priceCents: 791, start: '2026-12-28', end: '2027-01-10' });
  });
});

describe('cellules Excel', () => {
  it('convertit les valeurs exceljs en texte', () => {
    expect(cellText(null)).toBe('');
    expect(cellText(undefined)).toBe('');
    expect(cellText(11.99)).toBe('11.99');
    expect(cellText(3113010167780)).toBe('3113010167780');
    expect(cellText('OUI')).toBe('OUI');
    expect(cellText(new Date(Date.UTC(2027, 0, 10)))).toBe('2027-01-10');
    expect(cellText({ richText: [{ text: 'BUCHE ' }, { text: 'TEST' }] })).toBe('BUCHE TEST');
    expect(cellText({ formula: 'A1*2', result: 4.5 })).toBe('4.5');
    expect(cellText({ formula: ' Édition Française' })).toBe(' Édition Française');
    expect(cellText({ text: 'lien', hyperlink: 'https://example.test' })).toBe('lien');
    expect(cellText({ error: '#N/A' })).toBe('');
  });
});
