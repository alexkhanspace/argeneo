import type { BaseUnit, UnitCode } from '@shared/api-types';
import { UNITS } from './reference';

/**
 * Quantités et unités — logique PARTAGÉE par recettes (coût), courses
 * (cumul, conditionnements) et placard. Fonctions pures, testées.
 *
 * Unités de base : g, ml, piece. Densité supposée 1 entre g et ml (approximation
 * acceptable pour les ingrédients courants : lait, crème, eau, huile ≈ 0,92).
 */

const UNIT_MAP = new Map(UNITS.map((u) => [u.code, u]));

const UNIT_ALIASES: [RegExp, UnitCode][] = [
  [/^(g|gr|grs|gramme|grammes)$/, 'g'],
  [/^(kg|kgs|kilo|kilos|kilogramme|kilogrammes)$/, 'kg'],
  [/^(mg|milligramme|milligrammes)$/, 'mg'],
  [/^(ml|millilitre|millilitres)$/, 'ml'],
  [/^(cl|centilitre|centilitres)$/, 'cl'],
  [/^(dl|decilitre|decilitres)$/, 'dl'],
  [/^(l|litre|litres|lt)$/, 'l'],
  [/^(pc|pcs|piece|pieces|unite|unites|u|x)$/, 'piece'],
  [/^(cas|c\.?a\.?s\.?|cs|c\.?s\.?|cuillere a soupe|cuilleres a soupe|cuil\.? a soupe|c\.? a soupe|cuillere a soupe rase|cuilleree a soupe|cuillerees a soupe|tbsp)$/, 'cas'],
  [/^(cac|c\.?a\.?c\.?|cc|c\.?c\.?|cuillere a cafe|cuilleres a cafe|cuil\.? a cafe|c\.? a cafe|cuilleree a cafe|cuillerees a cafe|tsp)$/, 'cac'],
  [/^(pincee|pincees)$/, 'pincee'],
  [/^(gousse|gousses)$/, 'gousse'],
  [/^(tranche|tranches)$/, 'tranche'],
  [/^(botte|bottes|bouquet|bouquets)$/, 'botte'],
  [/^(sachet|sachets)$/, 'sachet'],
  [/^(boite|boites|conserve|conserves)$/, 'boite'],
  [/^(pot|pots)$/, 'pot'],
  [/^(verre|verres)$/, 'verre'],
  [/^(bol|bols)$/, 'bol'],
  [/^(brin|brins)$/, 'brin'],
  [/^(feuille|feuilles)$/, 'feuille'],
  [/^(filet|filets)$/, 'filet'],
  [/^(noix)$/, 'noix'],
  [/^(poignee|poignees)$/, 'poignee'],
];

/** Minuscule, sans accents, espaces normalisés. */
export function normText(s: string): string {
  return s
    .replace(/œ/g, 'oe')
    .replace(/Œ/g, 'Oe')
    .replace(/æ/g, 'ae')
    .replace(/Æ/g, 'Ae')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/** Convertit une unité saisie librement (« c. à soupe », « grammes »…) en UnitCode. */
export function normalizeUnit(raw: string | null | undefined): UnitCode | null {
  if (!raw) return null;
  const s = normText(raw).replace(/\.$/, '');
  if (UNIT_MAP.has(s as UnitCode)) return s as UnitCode;
  for (const [re, code] of UNIT_ALIASES) if (re.test(s)) return code;
  return null;
}

export function unitBase(unit: UnitCode | null | undefined): { base: BaseUnit; toBase: number } | null {
  if (!unit) return { base: 'piece', toBase: 1 };
  const u = UNIT_MAP.get(unit);
  if (!u || !u.base || u.toBase == null) return null;
  return { base: u.base, toBase: u.toBase };
}

/** Quantité exprimée dans l'unité de base. Sans unité => pièces. */
export function toBase(qty: number | null | undefined, unit: UnitCode | null | undefined): { qty: number; unit: BaseUnit } | null {
  if (qty == null || !Number.isFinite(qty)) return null;
  const b = unitBase(unit);
  if (!b) return null;
  return { qty: round(qty * b.toBase, 3), unit: b.base };
}

/**
 * Convertit entre unités de base. g <-> ml : densité 1. piece <-> g/ml : nécessite
 * gramsPerPiece. Renvoie null si non convertible.
 */
export function convertBase(qty: number, from: BaseUnit, to: BaseUnit, gramsPerPiece?: number | null): number | null {
  if (from === to) return qty;
  const massLike = (u: BaseUnit) => u === 'g' || u === 'ml';
  if (massLike(from) && massLike(to)) return qty;
  if (!gramsPerPiece || gramsPerPiece <= 0) return null;
  if (from === 'piece' && massLike(to)) return qty * gramsPerPiece;
  if (massLike(from) && to === 'piece') return qty / gramsPerPiece;
  return null;
}

export interface PackInfo {
  priceCents: number | null;
  packQty: number | null;
  packUnit: BaseUnit | null;
}

/** Besoin exprimé dans l'unité du conditionnement (null si non convertible). */
export function needInPackUnit(need: { qty: number; unit: BaseUnit }, pack: PackInfo, gramsPerPiece?: number | null): number | null {
  if (!pack.packQty || !pack.packUnit || pack.packQty <= 0) return null;
  return convertBase(need.qty, need.unit, pack.packUnit, gramsPerPiece);
}

/** Coût proportionnel de la quantité utilisée (centimes arrondis), null si non chiffrable. */
export function costOfQuantity(need: { qty: number; unit: BaseUnit }, pack: PackInfo, gramsPerPiece?: number | null): number | null {
  if (pack.priceCents == null) return null;
  const inPack = needInPackUnit(need, pack, gramsPerPiece);
  if (inPack == null) return null;
  return Math.round((inPack / (pack.packQty as number)) * pack.priceCents);
}

/**
 * Nombre de conditionnements à acheter pour couvrir le besoin. Tolérance de 8 % :
 * besoin de 520 g pour un paquet de 500 g => 1 paquet.
 */
export function packagesFor(need: { qty: number; unit: BaseUnit }, pack: PackInfo, gramsPerPiece?: number | null, tolerance = 0.08): number | null {
  const inPack = needInPackUnit(need, pack, gramsPerPiece);
  if (inPack == null) return null;
  if (inPack <= 0) return 0;
  const ratio = inPack / (pack.packQty as number);
  return Math.max(1, Math.ceil(ratio / (1 + tolerance) - 1e-9));
}

/** Met à l'échelle une quantité selon le nombre de portions. */
export function scaleQuantity(qty: number | null, fromServings: number, toServings: number): number | null {
  if (qty == null || !fromServings) return qty;
  return round((qty * toServings) / fromServings, 3);
}

export function round(n: number, decimals = 2): number {
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}

/** Nombre FR (« 1,5 », « 1/2 », « ½ ») -> number. */
export function parseFrNumber(raw: string): number | null {
  const s = raw.trim().replace('½', '1/2').replace('¼', '1/4').replace('¾', '3/4').replace(',', '.');
  const frac = /^(\d+)\s*\/\s*(\d+)$/.exec(s);
  if (frac) return Number(frac[2]) ? Number(frac[1]) / Number(frac[2]) : null;
  const mixed = /^(\d+)\s+(\d+)\s*\/\s*(\d+)$/.exec(s);
  if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Affichage FR d'une quantité de base : 1500 g -> « 1,5 kg », 250 ml -> « 25 cl », 3 piece -> « 3 ». */
export function formatBaseQuantity(qty: number, unit: BaseUnit): string {
  const fr = (n: number) => String(round(n, n < 10 ? 2 : 0)).replace('.', ',');
  if (unit === 'g') return qty >= 1000 ? `${fr(qty / 1000)} kg` : `${fr(qty)} g`;
  if (unit === 'ml') {
    if (qty >= 1000) return `${fr(qty / 1000)} L`;
    if (qty >= 100 && qty % 10 === 0) return `${fr(qty / 10)} cl`;
    return `${fr(qty)} ml`;
  }
  return fr(qty);
}

// --- Clé d'ingrédient ----------------------------------------------------------
const STOP_PREFIXES = /^(de |d'|du |des |la |le |les |l'|un |une )+/;

/** Singulier approximatif d'un mot français. */
function singular(word: string): string {
  if (word.length <= 3) return word;
  if (/(eaux|aux)$/.test(word) && !/^(noix)$/.test(word)) return word.replace(/x$/, '');
  if (/[^s]s$/.test(word) && !/(ss|us|is|os)$/.test(word)) return word.slice(0, -1);
  if (/x$/.test(word) && !/^(noix|prix|riz)$/.test(word)) return word.slice(0, -1);
  return word;
}

/**
 * Clé de correspondance d'un ingrédient : minuscule, sans accent, sans article,
 * au singulier, sans parenthèses. « Pommes de terre » -> « pomme de terre ».
 */
export function ingredientKey(name: string): string {
  let s = normText(name)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9' -]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  s = s.replace(STOP_PREFIXES, '');
  return s
    .split(' ')
    .map((w, i) => (i === 0 || !['de', 'd', 'a', 'au', 'aux', 'en', 'et'].includes(w) ? singular(w) : w))
    .join(' ')
    .trim();
}

// --- Poids moyens à la pièce ----------------------------------------------------
const GRAMS_PER_PIECE: [RegExp, number][] = [
  [/^oeuf/, 60],
  [/^(oignon rouge|oignon)/, 100],
  [/^echalote/, 30],
  [/^(ail|gousse d'ail)/, 5],
  [/^tomate cerise/, 15],
  [/^tomate/, 120],
  [/^carotte/, 100],
  [/^pomme de terre/, 150],
  [/^patate douce/, 300],
  [/^courgette/, 250],
  [/^aubergine/, 300],
  [/^poivron/, 150],
  [/^concombre/, 300],
  [/^poireau/, 200],
  [/^citron vert/, 60],
  [/^citron/, 100],
  [/^orange/, 180],
  [/^pomme/, 150],
  [/^poire/, 170],
  [/^banane/, 120],
  [/^avocat/, 200],
  [/^champignon/, 20],
  [/^brocoli/, 400],
  [/^chou-fleur|^chou fleur/, 800],
  [/^salade|^laitue/, 300],
  [/^fenouil/, 250],
  [/^navet/, 150],
  [/^betterave/, 150],
  [/^mangue/, 350],
  [/^kiwi/, 80],
  [/^tranche de jambon|^jambon/, 45],
  [/^tranche de pain|^pain de mie/, 25],
  [/^baguette/, 250],
  [/^escalope|^blanc de poulet|^filet de poulet/, 130],
  [/^cuisse de poulet/, 250],
  [/^saucisse/, 100],
  [/^steak hache/, 125],
  [/^pave de saumon|^filet de saumon/, 130],
  [/^yaourt/, 125],
  [/^tortilla|^galette/, 40],
  [/^feuille de laurier|^laurier/, 0.2],
  [/^brin de thym|^thym/, 1],
];

/** Estimation du poids d'une pièce pour une clé d'ingrédient (null si inconnu). */
export function defaultGramsPerPiece(key: string): number | null {
  for (const [re, g] of GRAMS_PER_PIECE) if (re.test(key)) return g;
  return null;
}
