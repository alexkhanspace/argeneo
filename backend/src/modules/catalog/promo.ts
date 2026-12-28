import type { IsoDate, ProductPromo, PromoKind } from '@shared/api-types';
import { isIsoDate } from '../../lib/dates';

/**
 * Promotions de l'export unifié Leclerc (fonctions pures).
 *
 * Colonnes de l'export : en_promo (« OUI »), type_promo, remise_pct, prix_hors_promo_ttc,
 * operation, libelle_operation, promo_du / promo_au (« 28/12/2026 »), avantage.
 *
 *   type_promo                              -> kind
 *   BAISSE DE PRIX                          -> price_cut        (prix déjà baissé, habituel = prix_hors_promo)
 *   REMISE IMMEDIATE                        -> instant_discount (avantage « BRI: 34 % / 1 UVC » déduit en caisse)
 *   BAISSE DE PRIX + REMISE IMMEDIATE       -> instant_discount (remise totale calculée depuis le prix habituel)
 *   TICKET E.LECLERC                        -> loyalty          (« TEL: 20 % » crédités sur la carte)
 *   BAISSE DE PRIX + TICKET E.LECLERC       -> price_cut ou loyalty, selon l'avantage le plus fort
 *   MISE EN AVANT                           -> highlight        (offre de lot éventuelle dans « avantage »)
 *
 * Valeurs de « avantage » rencontrées : « BRI: 34 % / 1 UVC », « BRI: 6.42 E / 2 UVC » (6,42 € de
 * remise pour 2 articles), « TEL: 20 % », « TEL: 1.20 Eur. », et des offres de lot précédées de l'EAN
 * du lot (« 3614708342125 LOT BRII 2M68PCT TARTE EN OR HERTA », « 3614708205574 1 ACHETE = 1 OFFERT »).
 *
 * La promotion est calculée à l'import (buildOfferPromo) et stockée sur l'offre ; l'état « active »
 * et le texte lisible sont calculés à la lecture (toProductPromo).
 */

export const PROMO_KINDS: readonly PromoKind[] = ['price_cut', 'instant_discount', 'loyalty', 'highlight', 'other'];

const NBSP = '\u00A0';

// -----------------------------------------------------------------------------
// Lecture des champs
// -----------------------------------------------------------------------------

function num(raw: string): number | null {
  const s = raw.replace(/\s|€/g, '').replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** « 28/12/2026 », « 2026-12-28 », « 28/12/26 » ou numéro de série Excel -> IsoDate ; null si illisible. */
export function parsePromoDate(raw: string | null | undefined): IsoDate | null {
  const s = (raw ?? '').trim();
  if (!s) return null;
  let iso: string | null = null;
  let m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s);
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    iso = `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  } else if ((m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/.exec(s))) {
    iso = `${m[1]}-${m[2]}-${m[3]}`;
  } else if (/^\d{5}(\.\d+)?$/.test(s)) {
    // Numéro de série Excel (jours depuis le 30/12/1899), cellule date sans style.
    const serial = Math.floor(Number(s));
    if (serial > 30_000 && serial < 80_000) iso = new Date(Date.UTC(1899, 11, 30) + serial * 86_400_000).toISOString().slice(0, 10);
  }
  return iso && isIsoDate(iso) ? iso : null;
}

/** Avantage décodé de la colonne « avantage ». */
export interface ParsedAdvantage {
  /** instant = BRI (bon de réduction immédiate) ; ticket = TEL (ticket E.Leclerc) ; offer = offre de lot (texte). */
  mechanic: 'instant' | 'ticket' | 'offer';
  pct: number | null;
  cents: number | null;
  /** Nombre d'articles concernés (« / 2 UVC »), 1 par défaut. */
  units: number;
  /** Texte nettoyé (EAN du lot retiré). */
  text: string;
}

const AMOUNT_RE = '(\\d+(?:[.,]\\d+)?)\\s*(%|E\\b|EUR\\b\\.?|EUROS?\\b|€)';
const BRI_RE = new RegExp(`^BRI\\s*:?\\s*${AMOUNT_RE}\\s*(?:/\\s*(\\d+)\\s*(?:UVC|U|ARTICLES?|PRODUITS?)\\b)?`, 'i');
const TEL_RE = new RegExp(`^TEL\\s*:?\\s*${AMOUNT_RE}`, 'i');

export function parseAdvantage(raw: string | null | undefined): ParsedAdvantage | null {
  const text = (raw ?? '').replace(/\s+/g, ' ').trim().replace(/^\d{8,14} /, '');
  if (!text) return null;
  const amount = (value: string, unit: string): { pct: number | null; cents: number | null } | null => {
    const n = num(value);
    if (n == null || n <= 0) return null;
    if (unit === '%') return n < 100 ? { pct: n, cents: null } : null;
    return { pct: null, cents: Math.round(n * 100) };
  };
  let m = BRI_RE.exec(text);
  if (m) {
    const a = amount(m[1], m[2]);
    const units = m[3] ? Math.min(99, Math.max(1, Number(m[3]))) : 1;
    if (a) return { mechanic: 'instant', ...a, units, text };
  }
  m = TEL_RE.exec(text);
  if (m) {
    const a = amount(m[1], m[2]);
    if (a) return { mechanic: 'ticket', ...a, units: 1, text };
  }
  return { mechanic: 'offer', pct: null, cents: null, units: 1, text };
}

/** Mécaniques présentes dans type_promo (« BAISSE DE PRIX + TICKET E.LECLERC »). */
export function promoTypeMechanics(type: string): { cut: boolean; instant: boolean; loyalty: boolean; highlight: boolean } {
  const t = type
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  return {
    cut: /BAISSE/.test(t),
    instant: /REMISE|\bBRI\b|IMMEDIAT/.test(t),
    loyalty: /TICKET|\bTEL\b|FIDELITE/.test(t),
    highlight: /MISE EN AVANT|\bMEA\b/.test(t),
  };
}

// -----------------------------------------------------------------------------
// Import : promotion d'une ligne
// -----------------------------------------------------------------------------

/** Promotion stockée sur une offre (colonnes promo_* de product_offers). */
export interface OfferPromo {
  kind: PromoKind;
  type: string;
  label: string | null;
  code: string | null;
  start: IsoDate | null;
  end: IsoDate | null;
  regularCents: number | null;
  pct: number | null;
  /** Prix unitaire payé avec la remise immédiate (dès minQty articles). */
  priceCents: number | null;
  minQty: number | null;
  ticketCents: number | null;
  /** Colonne « avantage » brute. */
  benefit: string | null;
}

export interface PromoCells {
  enPromo: string;
  type: string;
  remisePct: string;
  regular: string;
  code: string;
  label: string;
  start: string;
  end: string;
  benefit: string;
}

function clean(s: string, max: number): string | null {
  const v = s.replace(/\s+/g, ' ').trim();
  return v ? v.slice(0, max) : null;
}

/** « DEPENSER MOINS 29 REVEILLON - » -> « DEPENSER MOINS 29 REVEILLON ». */
export function cleanOperationLabel(raw: string): string | null {
  return clean(raw.replace(/[\s\-–—,;:/]+$/, ''), 200);
}

/**
 * Promotion d'une ligne de l'export (null si la ligne n'est pas en promotion).
 * `priceCents` : prix retenu pour l'offre (prix caisse, sinon prix de vente), > 0.
 */
export function buildOfferPromo(cells: PromoCells, priceCents: number): OfferPromo | null {
  const type = clean(cells.type, 120);
  const flagged = /^(oui|o|1|true|vrai|yes|x)$/i.test(cells.enPromo.trim());
  if (!flagged && !type) return null;
  if (!(priceCents > 0)) return null;

  const regularRaw = num(cells.regular);
  const regular = regularRaw != null && regularRaw > 0 ? Math.round(regularRaw * 100) : null;
  const filePctRaw = num(cells.remisePct);
  const filePct = filePctRaw != null && filePctRaw > 0 && filePctRaw < 100 ? filePctRaw : null;
  const adv = parseAdvantage(cells.benefit);
  const mech = promoTypeMechanics(type ?? '');
  const cutPct = regular != null && regular > priceCents ? ((regular - priceCents) / regular) * 100 : mech.cut ? filePct : null;

  let kind: PromoKind;
  let pct: number | null = null;
  let effective: number | null = null;
  let minQty: number | null = null;
  let ticketCents: number | null = null;

  if (adv?.mechanic === 'instant') {
    kind = 'instant_discount';
    const perUnit = adv.pct != null ? priceCents * (1 - adv.pct / 100) : priceCents - (adv.cents ?? 0) / adv.units;
    effective = Math.max(0, Math.round(perUnit));
    const ref = regular != null && regular > priceCents ? regular : priceCents;
    pct = round1((1 - effective / ref) * 100);
    minQty = adv.units > 1 ? adv.units : null;
  } else if (adv?.mechanic === 'ticket' || mech.loyalty) {
    const ticketPct = adv?.mechanic === 'ticket' ? adv.pct : null;
    ticketCents = adv?.mechanic === 'ticket' ? adv.cents : null;
    const ticketEq = ticketPct ?? (ticketCents != null ? (ticketCents / priceCents) * 100 : null);
    if (cutPct != null && (ticketEq == null || cutPct > ticketEq)) {
      kind = 'price_cut';
      pct = round1(cutPct);
    } else {
      kind = 'loyalty';
      pct = ticketEq != null ? round1(Math.min(99.9, ticketEq)) : null;
    }
  } else if (mech.instant) {
    // Remise immédiate annoncée sans avantage lisible : prix payé inconnu.
    kind = 'instant_discount';
    pct = cutPct != null ? round1(cutPct) : filePct;
  } else if (mech.cut || (cutPct != null && !mech.highlight)) {
    kind = 'price_cut';
    pct = cutPct != null ? round1(cutPct) : null;
  } else if (mech.highlight) {
    kind = 'highlight';
  } else {
    kind = 'other';
  }

  return {
    kind,
    type: type ?? 'PROMO',
    label: cleanOperationLabel(cells.label),
    code: clean(cells.code, 40),
    start: parsePromoDate(cells.start),
    end: parsePromoDate(cells.end),
    regularCents: regular != null && regular >= priceCents ? regular : null,
    pct: pct != null && pct > 0 ? pct : null,
    priceCents: effective,
    minQty,
    ticketCents,
    benefit: clean(cells.benefit, 300),
  };
}

// -----------------------------------------------------------------------------
// Lecture : DTO
// -----------------------------------------------------------------------------

/** Colonnes promo_* d'une offre (SQL). */
export interface PromoRow {
  promo_kind?: PromoKind | null;
  promo_type?: string | null;
  promo_label?: string | null;
  promo_start?: IsoDate | null;
  promo_end?: IsoDate | null;
  promo_regular_cents?: number | null;
  promo_pct?: number | string | null;
  promo_price_cents?: number | null;
  promo_min_qty?: number | null;
  promo_ticket_cents?: number | null;
  promo_benefit?: string | null;
}

/** Colonnes SQL des promotions d'une offre (alias `alias`), pour un SELECT. */
export function promoColumns(alias: string): string {
  return [
    'promo_kind',
    'promo_type',
    'promo_label',
    'promo_start',
    'promo_end',
    'promo_regular_cents',
    'promo_pct',
    'promo_price_cents',
    'promo_min_qty',
    'promo_ticket_cents',
    'promo_benefit',
  ]
    .map((c) => `${alias}.${c}`)
    .join(', ');
}

/** Condition SQL « promotion active aujourd'hui (Europe/Paris) » sur l'offre `alias`. */
export function activePromoSql(alias: string): string {
  const today = `(now() AT TIME ZONE 'Europe/Paris')::date`;
  return `(${alias}.promo_kind IS NOT NULL
    AND (${alias}.promo_start IS NULL OR ${alias}.promo_start <= ${today})
    AND (${alias}.promo_end IS NULL OR ${alias}.promo_end >= ${today}))`;
}

export function isPromoActive(start: IsoDate | null | undefined, end: IsoDate | null | undefined, today: IsoDate): boolean {
  return (!start || start <= today) && (!end || end >= today);
}

function euros(cents: number): string {
  const s = cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2).replace('.', ',');
  return `${s}${NBSP}€`;
}

function percent(p: number): string {
  return `${String(round1(p)).replace('.', ',')}${NBSP}%`;
}

/** Texte lisible de la colonne « avantage ». */
export function describeAdvantage(raw: string | null | undefined): string | null {
  const adv = parseAdvantage(raw);
  if (!adv) return null;
  if (adv.mechanic === 'instant') {
    const amount = adv.pct != null ? percent(adv.pct) : euros(adv.cents ?? 0);
    return adv.units > 1 ? `Remise immédiate de ${amount} pour ${adv.units} achetés` : `Remise immédiate de ${amount} en caisse`;
  }
  if (adv.mechanic === 'ticket') {
    const amount = adv.pct != null ? percent(adv.pct) : euros(adv.cents ?? 0);
    return `${amount} crédités sur la carte E.Leclerc`;
  }
  // Offre de lot : « LOT BRII 2M68PCT TARTE EN OR » -> « LOT BRI 2E À -68 % TARTE EN OR »
  return adv.text
    .replace(/\bBRII?(?=\d)/g, 'BRI ')
    .replace(/\bBRII\b/g, 'BRI')
    .replace(/\b(\d)M(\d{2})(?:PCT)?(?=\b|-)/g, `$1E À -$2${NBSP}%`)
    .replace(/ {2,}/g, ' ')
    .trim()
    .slice(0, 200);
}

/** DTO d'une promotion stockée ; null si l'offre n'a pas de promotion. */
export function toProductPromo(row: PromoRow, shelfPriceCents: number | null, today: IsoDate): ProductPromo | null {
  const kind = row.promo_kind;
  if (!kind || !PROMO_KINDS.includes(kind)) return null;
  const pct = row.promo_pct == null ? null : Number(row.promo_pct);
  const effective =
    kind === 'instant_discount'
      ? (row.promo_price_cents ?? shelfPriceCents ?? null)
      : kind === 'price_cut' || kind === 'loyalty'
        ? (shelfPriceCents ?? null)
        : null;
  return {
    kind,
    type: row.promo_type ?? 'PROMO',
    label: row.promo_label ?? null,
    startsOn: row.promo_start ?? null,
    endsOn: row.promo_end ?? null,
    regularPriceCents: row.promo_regular_cents ?? null,
    discountPct: pct != null && Number.isFinite(pct) ? pct : null,
    benefit: describeAdvantage(row.promo_benefit),
    effectivePriceCents: effective,
    active: isPromoActive(row.promo_start, row.promo_end, today),
    minQuantity: row.promo_min_qty ?? null,
    ticketCents: row.promo_ticket_cents ?? null,
  };
}

/** Prix payé pour un article : remise immédiate active dès 1 article, sinon le prix en rayon. */
export function effectivePrice(priceCents: number | null, promo: ProductPromo | null): number | null {
  if (priceCents == null) return null;
  if (promo?.active && promo.kind === 'instant_discount' && (promo.minQuantity ?? 1) <= 1 && promo.effectivePriceCents != null) {
    return Math.min(priceCents, promo.effectivePriceCents);
  }
  return priceCents;
}

// -----------------------------------------------------------------------------
// Bons plans : prix habituel et prix payé d'un conditionnement en promotion
// -----------------------------------------------------------------------------

/** Prix d'un conditionnement en promotion active : prix habituel, prix payé (net du ticket), remise effective. */
export interface PromoPrices {
  regularCents: number;
  dealCents: number;
  /** Remise effective en % (1 décimale). */
  pct: number;
}

/**
 * Prix habituel et prix payé d'un produit dont la promotion est active (null sinon, ou sans remise
 * chiffrable : mise en avant, type inconnu) :
 *   - price_cut : prix en rayon (déjà baissé) / prix habituel (`regularPriceCents`, sinon déduit de la remise) ;
 *   - instant_discount : prix remisé en caisse (`effectivePriceCents`, dès `minQuantity` articles) ;
 *   - loyalty : prix en rayon moins le montant crédité sur la carte (`ticketCents`, sinon `discountPct`).
 */
export function promoPrices(p: { priceCents: number | null; promo?: ProductPromo | null }): PromoPrices | null {
  const promo = p.promo;
  const shelf = p.priceCents;
  if (!promo?.active || shelf == null || shelf <= 0) return null;
  let regular = Math.max(shelf, promo.regularPriceCents ?? 0);
  let deal: number | null = null;
  switch (promo.kind) {
    case 'price_cut':
      deal = shelf;
      if (regular <= shelf && promo.discountPct != null && promo.discountPct > 0 && promo.discountPct < 90) {
        regular = Math.round(shelf / (1 - promo.discountPct / 100));
      }
      break;
    case 'instant_discount':
      deal =
        promo.effectivePriceCents != null && promo.effectivePriceCents < shelf
          ? promo.effectivePriceCents
          : promo.discountPct != null && promo.discountPct > 0 && promo.discountPct < 90
            ? Math.round(regular * (1 - promo.discountPct / 100))
            : null;
      break;
    case 'loyalty': {
      const ticket = promo.ticketCents ?? (promo.discountPct != null && promo.discountPct > 0 && promo.discountPct < 90 ? Math.round((shelf * promo.discountPct) / 100) : null);
      deal = ticket != null && ticket > 0 ? shelf - ticket : null;
      break;
    }
    default:
      deal = null;
  }
  if (deal == null || deal <= 0 || deal >= regular) return null;
  return { regularCents: regular, dealCents: deal, pct: round1((1 - deal / regular) * 100) };
}
