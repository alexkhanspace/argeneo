import type { UnitCode } from '@shared/api-types';

/**
 * Lecture côté navigateur des lignes d'ingrédients collées ou tapées dans l'éditeur
 * (« 200 g de penne », « 2 oignons, émincés », « 1 c. à soupe d'huile d'olive »,
 * « une pincée de sel », « ½ citron », « Penne : 200 g »). Même logique que le serveur
 * (modules/recipes/ingredients.ts), qui reste l'autorité à l'enregistrement.
 */

export interface ParsedIngredientLine {
  name: string;
  quantity: number | null;
  unit: UnitCode | null;
  note: string | null;
  optional: boolean;
}

/** Minuscule, sans accents ni ligatures, espaces normalisés. */
export function normName(s: string): string {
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

const UNIT_ALIASES: [RegExp, UnitCode][] = [
  [/^(g|gr|grs|gramme|grammes)$/, 'g'],
  [/^(kg|kgs|kilo|kilos|kilogramme|kilogrammes)$/, 'kg'],
  [/^(mg|milligramme|milligrammes)$/, 'mg'],
  [/^(ml|millilitre|millilitres)$/, 'ml'],
  [/^(cl|centilitre|centilitres)$/, 'cl'],
  [/^(dl|decilitre|decilitres)$/, 'dl'],
  [/^(l|litre|litres|lt|ltr)$/, 'l'],
  [/^(pc|pcs|piece|pieces|unite|unites|u|x)$/, 'piece'],
  [/^(cas|c\.?a\.?s\.?|cs|c\.?s\.?|cuillere a soupe|cuilleres a soupe|cuil\.? a soupe|c\.? a soupe|cuilleree a soupe|cuillerees a soupe|tbsp)$/, 'cas'],
  [/^(cac|c\.?a\.?c\.?|cc|c\.?c\.?|cuillere a cafe|cuilleres a cafe|cuil\.? a cafe|c\.? a cafe|cuilleree a cafe|cuillerees a cafe|tsp|cuillere a dessert|cuilleres a dessert|c\.? a dessert)$/, 'cac'],
  [/^(pincee|pincees)$/, 'pincee'],
  [/^(gousse|gousses)$/, 'gousse'],
  [/^(tranche|tranches)$/, 'tranche'],
  [/^(botte|bottes|bouquet|bouquets)$/, 'botte'],
  [/^(sachet|sachets|paquet|paquets|enveloppe|enveloppes)$/, 'sachet'],
  [/^(boite|boites|conserve|conserves|boite de conserve|brique|briques|briquette|briquettes|barquette|barquettes|bocal|bocaux|bouteille|bouteilles|canette|canettes)$/, 'boite'],
  [/^(pot|pots)$/, 'pot'],
  [/^(verre|verres|tasse|tasses|mug|mugs)$/, 'verre'],
  [/^(bol|bols)$/, 'bol'],
  [/^(brin|brins|branche|branches|tige|tiges)$/, 'brin'],
  [/^(feuille|feuilles)$/, 'feuille'],
  [/^(filet|filets)$/, 'filet'],
  [/^(noix)$/, 'noix'],
  [/^(poignee|poignees)$/, 'poignee'],
  [/^(cube|cubes|tablette|tablettes|plaquette|plaquettes|rouleau|rouleaux|morceau|morceaux|tete|tetes)$/, 'piece'],
  [/^(cuillere|cuilleres|cuilleree|cuillerees|cuil|cuill|c\.)$/, 'cas'],
];

/** Unité saisie librement (« c. à soupe », « grammes », « brique »…) → code, ou null. */
export function normalizeUnit(raw: string | null | undefined): UnitCode | null {
  if (!raw) return null;
  const s = normName(raw).replace(/\.$/, '').trim();
  if (!s) return null;
  for (const [re, code] of UNIT_ALIASES) if (re.test(s)) return code;
  return null;
}

/** « 1,5 » → 1.5, « 1/2 » → 0.5, « 1 1/2 » → 1.5, « ½ » → 0.5. */
export function parseFrNumber(raw: string): number | null {
  const s = raw.trim().replace('½', '1/2').replace('¼', '1/4').replace('¾', '3/4').replace(',', '.');
  const frac = /^(\d+)\s*\/\s*(\d+)$/.exec(s);
  if (frac) return Number(frac[2]) ? Number(frac[1]) / Number(frac[2]) : null;
  const mixed = /^(\d+)\s+(\d+)\s*\/\s*(\d+)$/.exec(s);
  if (mixed) return Number(mixed[3]) ? Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]) : null;
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const NUMBER_WORDS: Record<string, number> = {
  un: 1,
  une: 1,
  deux: 2,
  trois: 3,
  quatre: 4,
  cinq: 5,
  six: 6,
  sept: 7,
  huit: 8,
  neuf: 9,
  dix: 10,
  onze: 11,
  douze: 12,
  quinze: 15,
  vingt: 20,
  trente: 30,
  quarante: 40,
  cinquante: 50,
  soixante: 60,
  cent: 100,
  demi: 0.5,
  'un demi': 0.5,
  'une demi': 0.5,
  'un quart': 0.25,
  'une douzaine': 12,
  'une demi-douzaine': 6,
  'une demi douzaine': 6,
};

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const NUMBER_WORD_RE = new RegExp(
  `^(${Object.keys(NUMBER_WORDS)
    .sort((a, b) => b.length - a.length)
    .map(escapeRe)
    .join('|')})(?=\\s|$)`,
  'i',
);

const QTY_RE = /^(\d+\s+\d+\s*\/\s*\d+|\d+\s*\/\s*\d+|\d+(?:[.,]\d+)?\s*[½¼¾]|\d+(?:[.,]\d+)?|[½¼¾])(?:\s*(?:à|a|-|–|ou)\s*(\d+(?:[.,]\d+)?))?/;

function parseQtyToken(tok: string): number | null {
  const t = tok.replace(/\s+/g, ' ').trim();
  const withFrac = /^(\d+(?:[.,]\d+)?)\s*([½¼¾])$/.exec(t);
  if (withFrac) {
    const frac = withFrac[2] === '½' ? 0.5 : withFrac[2] === '¼' ? 0.25 : 0.75;
    const base = parseFrNumber(withFrac[1]);
    return base === null ? null : base + frac;
  }
  return parseFrNumber(t);
}

/** Liquides qu'on verse « en filet » (sinon « filet » désigne un morceau : filet de poulet). */
const FILET_LIQUIDS = /^(huile|vinaigre|citron|jus|creme|lait|sauce|miel|sirop|eau|vin|balsamique|tabasco|worcestershire|nuoc|soja)/;

function stripPartitive(s: string): string {
  return s.replace(/^(de la |de l'|de l’|des |du |de |d'|d’)\s*/i, '').trim();
}

const OPTIONAL_RE = /\b(facultatif|facultative|optionnel|optionnelle|si besoin|selon les gouts|selon le gout|au choix)\b/i;

function splitNote(raw: string): { name: string; note: string | null } {
  let name = raw.trim();
  const notes: string[] = [];
  name = name.replace(/\(([^)]*)\)/g, (_m, inner: string) => {
    if (inner.trim()) notes.push(inner.trim());
    return ' ';
  });
  const comma = name.indexOf(',');
  if (comma > 0) {
    const rest = name.slice(comma + 1).trim();
    if (rest) notes.push(rest);
    name = name.slice(0, comma);
  }
  name = name.replace(/\s+/g, ' ').replace(/[.;:]+$/, '').trim();
  return { name, note: notes.length ? notes.join(', ').slice(0, 200) : null };
}

/** Première lettre en minuscule (« Penne » → « penne »), sigles conservés. */
export function tidyName(name: string): string {
  const s = name.replace(/\s+/g, ' ').trim();
  if (!s) return s;
  const firstWord = s.split(/[\s'-]/)[0];
  if (firstWord.length >= 2 && firstWord === firstWord.toUpperCase() && /[A-Z]/.test(firstWord)) return s;
  return s.charAt(0).toLocaleLowerCase('fr-FR') + s.slice(1);
}

function withOptional(p: Omit<ParsedIngredientLine, 'optional'>, line: string): ParsedIngredientLine {
  const optional = OPTIONAL_RE.test(normName(line));
  let note = p.note;
  if (optional && note) {
    note =
      note
        .split(',')
        .map((n) => n.trim())
        .filter((n) => n && !OPTIONAL_RE.test(normName(n)))
        .join(', ') || null;
  }
  return { ...p, note, optional };
}

/** Lit une ligne libre d'ingrédient. Sans quantité, `quantity` vaut null. */
export function parseIngredientLine(line: string): ParsedIngredientLine {
  let s = line
    .replace(/^[\s\-–—•*·+>]+/, '')
    .replace(/^\d+[.)]\s+(?=\D)/, '')
    .replace(/\s+/g, ' ')
    .trim();

  const tail = /^(.*?[^\d\s,.])\s*[:–-]?\s+(\d+(?:[.,]\d+)?)\s*(g|kg|mg|ml|cl|dl|l)\.?$/i.exec(s);
  if (tail && !QTY_RE.test(s)) {
    const { name, note } = splitNote(tail[1]);
    return withOptional({ name: tidyName(name), quantity: parseFrNumber(tail[2]), unit: normalizeUnit(tail[3]), note }, line);
  }

  const vague = /^(un peu d['’]|un peu de |un peu |quelques |un soup[çc]on d['’]|un soup[çc]on de |un trait d['’]|un trait de |du |de la |de l['’]|des )/i.exec(s);
  if (vague) {
    const { name, note } = splitNote(stripPartitive(s.slice(vague[0].length)));
    return withOptional({ name: tidyName(name), quantity: null, unit: null, note }, line);
  }

  let quantity: number | null = null;
  const qm = QTY_RE.exec(s);
  if (qm) {
    quantity = parseQtyToken(qm[1]);
    if (qm[2]) {
      const upper = parseFrNumber(qm[2]);
      if (upper !== null && quantity !== null && upper > quantity) quantity = upper;
    }
    s = s.slice(qm[0].length).trim();
  } else {
    const wm = NUMBER_WORD_RE.exec(s);
    if (wm) {
      quantity = NUMBER_WORDS[wm[1].toLowerCase()] ?? null;
      s = s.slice(wm[0].length).trim();
    }
  }
  const times = /^[x×*]\s*(\d+(?:[.,]\d+)?)\s*(.*)$/i.exec(s);
  if (quantity !== null && times) {
    const n = parseFrNumber(times[1]);
    if (n !== null) {
      quantity *= n;
      s = times[2].trim();
    }
  }

  let unit: UnitCode | null = null;
  if (quantity !== null && s) {
    const spaced = s.replace(/\b([dlDL])['’]\s*/g, "$1' ");
    const tokens = spaced.split(' ');
    for (let k = Math.min(5, tokens.length); k >= 1; k--) {
      const cand = tokens.slice(0, k).join(' ').replace(/[,;:]$/, '');
      const u = normalizeUnit(cand);
      if (!u) continue;
      const restText = stripPartitive(tokens.slice(k).join(' ').replace(/\s'/g, "'").replace(/\b([dl])' /gi, "$1'"));
      if (!restText) break;
      if (u === 'filet' && !FILET_LIQUIDS.test(normName(restText))) break;
      unit = u;
      s = restText;
      break;
    }
  }
  s = stripPartitive(s);
  const { name, note } = splitNote(s);
  return withOptional({ name: tidyName(name), quantity: quantity !== null && quantity > 0 ? Math.round(quantity * 1000) / 1000 : null, unit, note }, line);
}

const HEADER_RE = /^(ingredients?|ingrédients?|pour la (pate|pâte|sauce|garniture|farce|creme|crème)|la (pate|pâte|sauce|garniture)|preparation|préparation|etapes|étapes|recette)\s*[:：]?$/i;

/**
 * Découpe un texte collé en lignes d'ingrédients (une par ligne ; « ; » sépare aussi),
 * en ignorant les lignes vides et les intitulés (« Ingrédients : », « Pour la pâte : »).
 */
export function splitIngredientText(text: string): string[] {
  return text
    .split(/\r?\n|;/)
    .map((l) => l.replace(/^[\s\-–—•*·+>]+/, '').trim())
    .filter((l) => l.length > 0 && !HEADER_RE.test(normName(l)));
}

/** Le texte ressemble-t-il à plusieurs ingrédients (collage à transformer en lignes) ? */
export function looksLikeIngredientList(text: string): boolean {
  return splitIngredientText(text).length >= 2;
}

const STAPLE_PATTERNS: RegExp[] = [
  /^(gros |fin )?sel( |$)/,
  /^fleur de sel/,
  /^poivre( |$)/,
  /^huile( |$)/,
  /^vinaigre( |$)/,
  /^(epices?|quatre epices|4 epices|herbes? de provence|ras el hanout|curcuma|cumin|paprika|piment d'espelette|piment de cayenne|cannelle|muscade|noix de muscade|clous? de girofle|gingembre en poudre|origan|laurier|feuilles? de laurier|thym|romarin|sauge|sarriette|bouquet garni|levure chimique|bicarbonate|sucre vanille|extrait de vanille|arome de vanille|maizena|fecule|curry|coriandre en poudre|graines? de cumin|melange d'epices)/,
];

/** Produit de base qu'on a toujours (sel, poivre, huile, épices…) : estimation pour l'affichage. */
export function guessPantryStaple(name: string): boolean {
  const key = normName(name);
  return !!key && STAPLE_PATTERNS.some((re) => re.test(key));
}
