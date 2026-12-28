import type { BaseUnit } from '@shared/api-types';

/**
 * Contenance d'un produit extraite du libellé Leclerc (fonction pure).
 *
 *   parsePackSize('PENNE RIGATE PANZANI 500G')            -> { packQty: 500,  packUnit: 'g',     packCount: 1 }
 *   parsePackSize('#AGD OASIS TROPICAL 6 x 33 CL')        -> { packQty: 1980, packUnit: 'ml',    packCount: 6 }
 *   parsePackSize('NOUILLES ASIAT BOEUF 3X65,,195G')      -> { packQty: 195,  packUnit: 'g',     packCount: 3 }
 *   parsePackSize('OEUFS FRAIS X12')                      -> { packQty: 12,   packUnit: 'piece', packCount: 12 }
 *   parsePackSize('SERPILL TISSEE BLANCHE 60X100')        -> null (dimensions)
 *
 * Conventions des exports Leclerc prises en compte :
 *  - « libellé,,contenance » : la contenance après « ,, » prime ;
 *  - « libellé.contenance » (« LE PATE HENAFF.3x78G », « CLR.1P », « 150.150ML ») ;
 *  - lots « 12X90G », « 6 x 33 CL », « 400GX2 » ;
 *  - formats de boîte « 1/2.400ML », « 4/4,800 », « 4/4 » seul en fin de libellé ;
 *  - pièces « X12 », « 62P », « 20 SACHETS », « 6 BARRES … », « 10T » (tranches) ;
 *  - décimales « 1,5L », « 1.25L », « 1L5 », « 1K2 » ; « %MG » (matières grasses) ignoré.
 *
 * Heuristiques « faibles » (libellés tronqués à 31 caractères), appliquées sauf si
 * `food === false` : nombre nu de 3 chiffres en fin de libellé (« TUBO 300 » ->
 * 300 g), lot sans unité (« POT 4X125 » -> 500 g), « ,,370 » sans unité.
 *
 * packQty est la quantité TOTALE dans l'unité de base (g, ml ou pièces) ;
 * packCount le nombre d'éléments du lot (1 par défaut).
 */
export interface PackSize {
  packQty: number;
  packUnit: BaseUnit;
  packCount: number;
}

export interface PackSizeOptions {
  /** false : produit non alimentaire, heuristiques sur libellés tronqués désactivées. */
  food?: boolean;
  /** true : boisson (un nombre nu peut être des cl comme des ml : pas d'heuristique de poids). */
  drink?: boolean;
}

type Measure = { qty: number; unit: BaseUnit; count: number };

const MAX_QTY: Record<BaseUnit, number> = { g: 60_000, ml: 60_000, piece: 2_000 };
const MAX_COUNT = 500;

// Unités de masse / volume reconnues (en MAJUSCULES, sans accents).
const UNIT_RE = '(KGS?|KILOS?|GRAMMES?|GRS?|G|LITRES?|LTR|LT|L|CL|ML|DL)';
const NUM_RE = '(\\d+(?:\\.\\d+)?)';
// Unités « pièces ».
const PIECE_RE =
  '(PIECES?|PCES?|PCS|PC|P|UNITES?|UVC|U|SACHETS?|SACH|CAPSULES?|CAPSUL|CAPS|DOSETTES?|DOSES?|PADS|TRANCHES?|TRS?|T|PORTIONS?|PORT|ROULEAUX|RLX|RL|LINGETTES?|BARRES?|OEUFS?|TABLETTES?|TABS|PASTILLES?|GELULES?|COMPRIMES?|BOUGIES?|ASSIETTES?|ENVELOPPES?)';
// Mots qui suivent une contenance sans en faire partie (marques de distributeur, colisage…).
const TAIL_RE = '(?:\\s+(?:MR|ECO\\+?|BIO|NRT|BV|NJ|C\\d{1,2}|F\\d{1,2}|QS|VLS|DDV|PNE|NR))*';

/** Mots qui, après un nombre en tête de libellé, ne désignent pas un nombre de pièces (« 4 EPICES »). */
const NOT_PIECES_AFTER =
  /^(EPICES|CEREALES|FROMAGES|GRAINES|GRAINS|LEGUMES|SAISONS|AGRUMES|FRUITS|BAIES|POIVRES|HUILES|QUARTS|PARFUMS|SAVEURS|COULEURS|ETOILES|CHEFS|RECETTES|NOIX|VINS|ANS|MOIS|JOURS|CL|ML|G|KG|L|D|DEG|DEGRES|PERS|PERSONNES|PARTS|%)\b/;

function unitFactor(u: string): { unit: BaseUnit; factor: number } {
  if (/^(KGS?|KILOS?)$/.test(u)) return { unit: 'g', factor: 1000 };
  if (/^(GRAMMES?|GRS?|G)$/.test(u)) return { unit: 'g', factor: 1 };
  if (/^(LITRES?|LTR|LT|L)$/.test(u)) return { unit: 'ml', factor: 1000 };
  if (u === 'DL') return { unit: 'ml', factor: 100 };
  if (u === 'CL') return { unit: 'ml', factor: 10 };
  return { unit: 'ml', factor: 1 }; // ML
}

/** Majuscules sans accents, espaces normalisés, virgules décimales converties. */
export function normalizeLabel(s: string): string {
  let t = s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[\u00a0\t]/g, ' ')
    .replace(/[’`]/g, "'")
    .replace(/Â/g, '');
  // Virgule décimale « 1,5L », « 37,5 CL », « 0,75 L » (pas « ,, » ni « 4/4,800 »).
  t = t.replace(/(^|[^\d/,.])(\d{1,3}),(\d{1,3})(?=\s*(?:KG|G|GR|L|LT|CL|ML|DL)\b)/g, '$1$2.$3');
  // « 1L5 » -> « 1.5L », « 1K2 » -> « 1.2KG »
  t = t.replace(/(^|[^\d.])(\d{1,2})L(\d{1,2})\b/g, '$1$2.$3L');
  t = t.replace(/(^|[^\d.])(\d{1,2})K(\d{1,3})\b/g, '$1$2.$3KG');
  return t.replace(/\s+/g, ' ').trim();
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function valid(m: Measure | null): m is Measure {
  return (
    !!m &&
    Number.isFinite(m.qty) &&
    m.qty > 0 &&
    m.qty <= MAX_QTY[m.unit] &&
    Number.isInteger(m.count) &&
    m.count >= 1 &&
    m.count <= MAX_COUNT
  );
}

function pieces(n: number): Measure {
  return { qty: n, unit: 'piece', count: n };
}

/**
 * Lit une expression de contenance COMPLÈTE (ex. « 195G », « 3x1.638L », « 15P », « 2X80CL », « 1KG »).
 * Renvoie null si la chaîne n'est pas uniquement une contenance.
 */
function parseContenance(raw: string, weak: boolean): Measure | null {
  const s = raw.replace(/\s+/g, '').replace(/[)(]/g, '');
  if (!s) return null;
  let m = new RegExp(`^(\\d{1,3})[X*]${NUM_RE}${UNIT_RE}$`).exec(s);
  if (m) {
    const { unit, factor } = unitFactor(m[3]);
    return { qty: round(Number(m[1]) * Number(m[2]) * factor), unit, count: Number(m[1]) };
  }
  m = new RegExp(`^${NUM_RE}${UNIT_RE}[X*](\\d{1,3})$`).exec(s);
  if (m) {
    const { unit, factor } = unitFactor(m[2]);
    return { qty: round(Number(m[1]) * Number(m[3]) * factor), unit, count: Number(m[3]) };
  }
  m = new RegExp(`^${NUM_RE}${UNIT_RE}$`).exec(s);
  if (m) {
    const { unit, factor } = unitFactor(m[2]);
    return { qty: round(Number(m[1]) * factor), unit, count: 1 };
  }
  m = new RegExp(`^(\\d{1,3})[X*](\\d{1,4})${PIECE_RE}$`).exec(s);
  if (m) return { qty: Number(m[1]) * Number(m[2]), unit: 'piece', count: Number(m[1]) };
  m = new RegExp(`^(\\d{1,4})${PIECE_RE}$`).exec(s);
  if (m) return pieces(Number(m[1]));
  // « ,,370 » : unité tronquée -> grammes (au moins 2 chiffres)
  if (weak) {
    m = /^(\d{2,4})$/.exec(s);
    if (m && Number(m[1]) >= 10) return { qty: Number(m[1]), unit: 'g', count: 1 };
  }
  return null;
}

/** Nombre d'éléments d'un lot mentionné dans le libellé (« 3X65 », « X6 », « 10TR », « 8 PORTIONS »). */
function findCount(s: string): number | null {
  let m = /(?:^|[^\d./])(\d{1,3}) ?[X*] ?\.?\d/.exec(s);
  if (m) return Number(m[1]);
  m = /(?:^|[\s,.(+])X ?(\d{1,3})\b(?! ?(?:CM|MM|M)\b)/.exec(s);
  if (m) return Number(m[1]);
  m = new RegExp(`(?:^|[\\s,.(])(\\d{1,3}) ?${PIECE_RE}(?![A-Z0-9])`).exec(s);
  if (m) return Number(m[1]);
  m = /(?:^|[\s,.(])(\d{1,3}) ?[X*](?![A-Z0-9])/.exec(s);
  if (m) return Number(m[1]);
  m = /^(?:[#>]\w*\s+)?(\d{1,3}) ([A-Z]+)/.exec(s);
  if (m && !NOT_PIECES_AFTER.test(m[2])) return Number(m[1]);
  return null;
}

/** Contenance après un « . » qui sert de séparateur (« HENAFF.3x78G », « CLR.1P », « 150.150ML »). */
function dotContenance(s: string): { measure: Measure; head: string } | null {
  for (let i = s.length - 1; i >= 0; i--) {
    if (s[i] !== '.') continue;
    const before = s.slice(0, i);
    const after = s.slice(i + 1).trim();
    if (!after || !/^\d/.test(after)) continue;
    const measure = parseContenance(after, false);
    if (!measure) continue;
    const prevDigits = /(\d+)$/.exec(before);
    if (prevDigits) {
      // Point entre deux chiffres : décimale (« 1.25L ») ou séparateur (« 150.150ML », « T6.62P ») ?
      const frac = /^(\d+)/.exec(after)?.[1] ?? '';
      const afterIsMultipack = /^\d+\s*[X*]/.test(after);
      const smallUnit = /^\d+\s*(G|GR|GRS|ML|CL)$/.test(after);
      const pieceUnit = new RegExp(`^\\d+${PIECE_RE}$`).test(after);
      const isSeparator =
        afterIsMultipack ||
        pieceUnit ||
        (smallUnit && frac.length === 3) ||
        /\d\/\d{1,2}$/.test(before) || // « 1/2.400ML »
        (smallUnit && frac === prevDigits[1]); // « 150.150ML »
      if (!isSeparator) continue;
    }
    return { measure, head: before };
  }
  return null;
}

/** Quantités explicites « 500G », « 1.1L », « 12X90G », « 6 X 33 CL », « 400GX2 » dans un libellé. */
function explicitMeasure(s: string): Measure | null {
  let best: Measure | null = null;
  // Lots : N x Q unité
  const multi = new RegExp(`(?:^|[^\\d.])(\\d{1,3}) ?[X*] ?${NUM_RE} ?${UNIT_RE}(?![A-Z])`, 'g');
  for (const m of s.matchAll(multi)) {
    const { unit, factor } = unitFactor(m[3]);
    const cand = { qty: round(Number(m[1]) * Number(m[2]) * factor), unit, count: Number(m[1]) };
    if (valid(cand)) best = cand;
  }
  if (best) return best;
  // Q unité x N
  const multi2 = new RegExp(`(?:^|[^\\d.])${NUM_RE} ?${UNIT_RE} ?[X*] ?(\\d{1,3})(?![\\dA-Z])`, 'g');
  for (const m of s.matchAll(multi2)) {
    const { unit, factor } = unitFactor(m[2]);
    const cand = { qty: round(Number(m[1]) * Number(m[3]) * factor), unit, count: Number(m[3]) };
    if (valid(cand)) best = cand;
  }
  if (best) return best;
  // Quantité simple : la dernière occurrence (la plus proche de la fin du libellé).
  const single = new RegExp(`(?:^|[^\\d.%/A-Z])${NUM_RE} ?${UNIT_RE}(?![A-Z0-9/])`, 'g');
  for (const m of s.matchAll(single)) {
    const { unit, factor } = unitFactor(m[2]);
    const cand = { qty: round(Number(m[1]) * factor), unit, count: 1 };
    if (valid(cand)) best = cand;
  }
  return best;
}

const CAN_EXPLICIT_RE = new RegExp(`(^|[^\\d])\\d{1,2}/\\d{1,2}[,.](\\d{2,4})(?: ?${UNIT_RE})?(?![\\dA-Z])`);

/** Format de boîte suivi du poids net : « 4/4,800 », « 1/2.400ML », « 3X1/10,240G ». */
function canExplicit(s: string): { measure: Measure; head: string } | null {
  const m = CAN_EXPLICIT_RE.exec(s);
  if (!m) return null;
  const u = m[3] ? unitFactor(m[3]) : { unit: 'g' as BaseUnit, factor: 1 };
  return { measure: { qty: round(Number(m[2]) * u.factor), unit: u.unit, count: 1 }, head: s.slice(0, m.index + m[1].length) };
}

/** Format de boîte seul en fin de libellé (conserves) : 4/4 ≈ 800 g, 1/2 ≈ 400 g, 1/4 ≈ 200 g. */
function canAlone(s: string): Measure | null {
  const end = new RegExp(`(?:^|\\s)(4/4|1/2|1/4)${TAIL_RE}$`).exec(s);
  if (!end) return null;
  const before = s.slice(0, end.index);
  if (/\b(LAIT|SEL|ECREME|ECR|BAGUETTE|PAL|PALETTE|FEUILLE|LUNE|SUCRE|BEURRE|CREME)\s*$/.test(before)) return null;
  const net = end[1] === '4/4' ? 800 : end[1] === '1/2' ? 400 : 200;
  return { qty: net, unit: 'g', count: 1 };
}

/** Pièces seules : « X12 », « 62P », « 20 SACHETS », « LOT DE 4 », « 6 BARRES … ». */
function pieceMeasure(s: string): Measure | null {
  let m = new RegExp(`(?:^|[\\s,.(])(\\d{1,4}) ?${PIECE_RE}(?![A-Z0-9])`).exec(s);
  if (m) return pieces(Number(m[1]));
  m = /(?:^|[\s,.(+])X ?(\d{1,4})\b(?! ?(?:CM|MM|M|CL|ML|G|KG|L)\b)(?![X*]\d)/.exec(s);
  if (m) return pieces(Number(m[1]));
  m = /(?:^|[\s,.(])(\d{1,3}) ?X(?![A-Z0-9])/.exec(s);
  if (m) return pieces(Number(m[1]));
  m = /\b(?:LOT|ETUI|BOITE|PACK|SACHET|FILET|BARQUETTE|COFFRET) (?:DE )?(\d{1,3})\b(?! ?(?:CM|MM|M|CL|ML|G|KG|L)\b)/.exec(s);
  if (m) return pieces(Number(m[1]));
  // « 10 CAPSUL ALU… », « 6 BARRES… », « #AGD 6 OEUFS… »
  m = /^(?:[#>]\w*\s+)?(\d{1,3}) ([A-Z]+)/.exec(s);
  if (m && !NOT_PIECES_AFTER.test(m[2]) && Number(m[1]) > 0) return pieces(Number(m[1]));
  m = /(?:^|\s)(\d{2})S(?:\s|$)/.exec(s); // « 20S » = 20 sachets
  if (m) return pieces(Number(m[1]));
  return null;
}

/** Lot sans unité « POT 4X125 », « 6X14 » (tronqué) : grammes si plausible, sinon pièces. */
function unitlessMultipack(s: string): Measure | null {
  // « 160X2 » : portion puis nombre
  const r = /(?:^|[^\d./])(\d{2,3}) ?[X*] ?(\d)(?![\dX*./A-Z])/.exec(s);
  if (r && Number(r[1]) >= 50 && Number(r[2]) >= 2) {
    return { qty: Number(r[1]) * Number(r[2]), unit: 'g', count: Number(r[2]) };
  }
  const m = /(?:^|[^\d./])(\d{1,2}) ?[X*] ?(\d{1,3})(?![\dX*./A-Z])/.exec(s);
  if (!m) return null;
  const n = Number(m[1]);
  const q = Number(m[2]);
  if (n < 2 || n > 24) return null;
  if (q >= 50 && q <= 999) return { qty: n * q, unit: 'g', count: n };
  return pieces(n);
}

/** Nombre nu de 3 chiffres en fin de libellé (« TUBO 300 », « ITALIENNE 800 », « ,400 ») : grammes. */
function trailingBareGrams(s: string): Measure | null {
  const m = new RegExp(`(?:^|[\\s,.])(\\d{3})${TAIL_RE}$`).exec(s);
  if (!m) return null;
  const before = s.slice(0, m.index + 1);
  if (/[X*/]\s*$/.test(before) || /\d[X*]$/.test(before)) return null;
  const q = Number(m[1]);
  if (q < 100 || q > 999) return null;
  return { qty: q, unit: 'g', count: 1 };
}

/** Vendu au kilo (« KG LOUE DINDE », « LENTILLES BLONDES CELLO KILO »). */
function perKilo(s: string): Measure | null {
  if (/(^|\s)(KG|KILO|LE KG|AU KG)(\s|$)/.test(s) && !/\d\s*(KG|KILO)/.test(s)) return { qty: 1000, unit: 'g', count: 1 };
  return null;
}

function withCount(m: Measure, head: string): Measure {
  if (m.count === 1 && m.unit !== 'piece') {
    const n = findCount(head);
    if (n && n > 1 && n <= MAX_COUNT) return { ...m, count: n };
  }
  return m;
}

type Phase = 'strong' | 'weakMass' | 'pieces' | 'fallback';

/** Une phase d'analyse sur un libellé ; les phases sont appliquées dans l'ordre sur les deux libellés. */
function parseOne(label: string, phase: Phase, weak: boolean, drink: boolean): Measure | null {
  const s = normalizeLabel(label);
  if (!s) return null;
  const dbl = s.lastIndexOf(',,');
  const main = dbl >= 0 ? s.slice(0, dbl).trim() : s;
  const contenance = dbl >= 0 ? s.slice(dbl + 2) : null;

  switch (phase) {
    case 'strong': {
      // 1) « libellé,,contenance »
      if (contenance !== null) {
        const c = parseContenance(contenance, false);
        if (valid(c)) return withCount(c, main);
      }
      // 2) « libellé.contenance »
      const dot = dotContenance(main);
      if (dot && valid(dot.measure)) return withCount(dot.measure, dot.head);
      // 3) Format de boîte avec poids net explicite (« 4/4,800 », « 1/2.400ML »)
      const can = canExplicit(main);
      if (can && valid(can.measure)) return withCount(can.measure, can.head);
      // 4) Quantité explicite (masse / volume)
      const explicit = explicitMeasure(main);
      if (valid(explicit)) return withCount(explicit, main);
      return null;
    }
    case 'weakMass': {
      if (!weak) return null;
      if (contenance !== null) {
        const c = parseContenance(contenance, true);
        if (valid(c)) return withCount(c, main);
      }
      if (drink) return null;
      const multi = unitlessMultipack(main);
      if (valid(multi) && multi.unit === 'g') return multi;
      const bare = trailingBareGrams(main);
      if (valid(bare)) return withCount(bare, main);
      return null;
    }
    case 'pieces': {
      const p = pieceMeasure(main);
      return valid(p) ? p : null;
    }
    case 'fallback': {
      if (weak) {
        const multi = unitlessMultipack(main);
        if (valid(multi)) return drink ? pieces(multi.count) : multi;
      }
      const alone = canAlone(main);
      if (valid(alone)) return alone;
      const kilo = perKilo(main);
      return valid(kilo) ? kilo : null;
    }
  }
}

/**
 * Contenance d'un produit à partir de son libellé court (prioritaire) puis de son
 * libellé long. null si rien de fiable n'est lisible.
 */
export function parsePackSize(
  libelle: string | null | undefined,
  libelleLong?: string | null,
  opts: PackSizeOptions = {},
): PackSize | null {
  const weak = opts.food !== false;
  const drink = opts.drink === true;
  const candidates = [libelle, libelleLong].filter((x): x is string => !!x && x.trim().length > 0);
  // Contenance explicite d'abord (sur les deux libellés), puis heuristiques, pièces, replis.
  for (const phase of ['strong', 'weakMass', 'pieces', 'fallback'] as const) {
    for (const c of candidates) {
      const m = parseOne(c, phase, weak, drink);
      if (m) return { packQty: m.qty, packUnit: m.unit, packCount: m.count };
    }
  }
  return null;
}
