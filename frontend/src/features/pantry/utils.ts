import type { IsoDate, PantryItemDto, PantryLocation, UnitCode } from '@shared/api-types';
import { addDays, formatDateFr, formatQuantity, NBSP, todayIso } from '@/lib/format';
import { normalizeText } from '@/lib/visual';

/** Emplacements : libellés, emojis et teintes (ordre d'affichage). */
export const LOCATIONS: { value: PantryLocation; label: string; short: string; emoji: string; tone: 'blueberry' | 'aubergine' | 'saffron' }[] = [
  { value: 'frigo', label: 'Frigo', short: 'Frigo', emoji: '🥛', tone: 'blueberry' },
  { value: 'congelateur', label: 'Congélateur', short: 'Congél.', emoji: '❄️', tone: 'aubergine' },
  { value: 'placard', label: 'Placard', short: 'Placard', emoji: '🥫', tone: 'saffron' },
];

export const LOCATION_BY_VALUE = Object.fromEntries(LOCATIONS.map((l) => [l.value, l])) as Record<PantryLocation, (typeof LOCATIONS)[number]>;

/** Unités proposées pour un article du placard. */
export const PANTRY_UNIT_OPTIONS: { value: UnitCode; label: string }[] = [
  { value: 'piece', label: 'pièce(s)' },
  { value: 'g', label: 'g' },
  { value: 'kg', label: 'kg' },
  { value: 'ml', label: 'ml' },
  { value: 'cl', label: 'cl' },
  { value: 'l', label: 'L' },
  { value: 'tranche', label: 'tranche(s)' },
  { value: 'sachet', label: 'paquet(s)' },
  { value: 'boite', label: 'boîte(s)' },
  { value: 'pot', label: 'pot(s)' },
  { value: 'botte', label: 'botte(s)' },
];

/** Seuil « à consommer en priorité » (jours). */
export const PRIORITY_DAYS = 3;

// ---------------------------------------------------------------------------
// Urgence
// ---------------------------------------------------------------------------

export type Urgency = 'expired' | 'today' | 'tomorrow' | 'soon' | 'ok' | 'later' | 'none';

export function urgencyOf(daysLeft: number | null | undefined): Urgency {
  if (daysLeft === null || daysLeft === undefined) return 'none';
  if (daysLeft < 0) return 'expired';
  if (daysLeft === 0) return 'today';
  if (daysLeft === 1) return 'tomorrow';
  if (daysLeft <= PRIORITY_DAYS) return 'soon';
  if (daysLeft <= 14) return 'ok';
  return 'later';
}

export type UrgencyTone = 'danger' | 'tomato' | 'saffron' | 'basil' | 'neutral';

/** Rouge = dépassée, orange = aujourd'hui / demain, safran = 2–3 jours, vert au-delà. */
export function urgencyTone(u: Urgency): UrgencyTone {
  switch (u) {
    case 'expired':
      return 'danger';
    case 'today':
    case 'tomorrow':
      return 'tomato';
    case 'soon':
      return 'saffron';
    case 'ok':
    case 'later':
      return 'basil';
    default:
      return 'neutral';
  }
}

/** Compte à rebours court : « Dépassée de 2 j », « Aujourd’hui », « Demain », « J-3 », « Sans date ». */
export function countdownLabel(daysLeft: number | null | undefined): string {
  if (daysLeft === null || daysLeft === undefined) return 'Sans date';
  if (daysLeft < 0) return `Dépassée de ${-daysLeft}${NBSP}j`;
  if (daysLeft === 0) return 'Aujourd’hui';
  if (daysLeft === 1) return 'Demain';
  if (daysLeft <= 99) return `J-${daysLeft}`;
  const months = Math.round(daysLeft / 30.4);
  return months < 12 ? `${months}${NBSP}mois` : `${Math.round(daysLeft / 365)}${NBSP}an${Math.round(daysLeft / 365) >= 2 ? 's' : ''}`;
}

/** Phrase lisible : « DLC dépassée depuis 2 jours », « DLC aujourd’hui », « DDM le 5 janv. ». */
export function expirySentence(item: Pick<PantryItemDto, 'expiryDate' | 'expiryKind' | 'daysLeft'>): string {
  if (!item.expiryDate) return 'Pas de date limite';
  const kind = item.expiryKind === 'ddm' ? 'DDM' : 'DLC';
  const d = item.daysLeft ?? 0;
  if (d < -1) return `${kind} dépassée depuis ${-d}${NBSP}jours`;
  if (d === -1) return `${kind} dépassée depuis hier`;
  if (d === 0) return `${kind} aujourd’hui`;
  if (d === 1) return `${kind} demain`;
  return `${kind} le ${formatDateFr(item.expiryDate, 'short')}`;
}

/**
 * Fraîcheur restante (0–1) pour la barre colorée : une DLC est « pleine » à 10 jours,
 * une DDM à 90 jours ; une date dépassée affiche une barre rouge pleine.
 */
export function freshnessRatio(daysLeft: number | null | undefined, kind: 'dlc' | 'ddm' | null): number {
  if (daysLeft === null || daysLeft === undefined) return 0;
  if (daysLeft < 0) return 1;
  const horizon = kind === 'ddm' ? 90 : 10;
  return Math.max(0.06, Math.min(1, (daysLeft + 0.5) / horizon));
}

// ---------------------------------------------------------------------------
// Affichage
// ---------------------------------------------------------------------------

/** Quantité affichée : « × 6 », « 500 g », « 2 tranches », « 1,5 L » ; '' sans quantité. */
export function quantityText(item: Pick<PantryItemDto, 'quantity' | 'unit'>): string {
  if (item.quantity === null || item.quantity === undefined) return '';
  if (!item.unit || item.unit === 'piece') return `×${NBSP}${formatQuantity(item.quantity, 'piece')}`;
  if (item.unit === 'sachet') return `${formatQuantity(item.quantity, 'piece')}${NBSP}${item.quantity >= 2 ? 'paquets' : 'paquet'}`;
  return formatQuantity(item.quantity, item.unit);
}

/** Raccourcis de date du formulaire. */
export function quickDates(today: IsoDate = todayIso()): { label: string; date: IsoDate }[] {
  return [
    { label: 'Demain', date: addDays(today, 1) },
    { label: 'Dans 3 jours', date: addDays(today, 3) },
    { label: 'Dans 1 semaine', date: addDays(today, 7) },
    { label: 'Dans 1 mois', date: addDays(today, 30) },
  ];
}

// ---------------------------------------------------------------------------
// Emplacement deviné (même logique que le serveur, simplifiée)
// ---------------------------------------------------------------------------

const FREEZER_RE = /(surgel|congel|\bglaces?\b|sorbet|esquimau|nuggets?|poissons? panes?)/;
const CUPBOARD_RE =
  /(\bpates?\b|spaghetti|penne|tagliatelle|coquillettes|\briz\b|farine|\bsucres?\b|\bsel\b|poivre|\bhuiles?\b|vinaigre|conserve|\bthon\b|lentilles?|pois chiches?|semoule|quinoa|\bcafe\b|\bthe\b|chocolat|biscuits?|cereales?|confiture|\bmiel\b|pain de mie|biscottes?|compotes?|sauce tomate|chips|levure|epices?|bouillon|moutarde|ketchup|cornichons?|olives?|pommes? de terre|\boignons?\b|echalotes?|\bail\b|bananes?)/;

export function guessLocation(label: string): PantryLocation {
  const s = normalizeText(label);
  if (FREEZER_RE.test(s)) return 'congelateur';
  if (CUPBOARD_RE.test(s)) return 'placard';
  return 'frigo';
}

export function defaultExpiryKind(location: PantryLocation): 'dlc' | 'ddm' {
  return location === 'placard' ? 'ddm' : 'dlc';
}

// ---------------------------------------------------------------------------
// « Que cuisiner avec ? » : terme de recherche de recettes pour un article
// ---------------------------------------------------------------------------

const GENERIC_WORDS = new Set([
  'blanc', 'blancs', 'filet', 'filets', 'cuisse', 'cuisses', 'escalope', 'escalopes', 'tranche', 'tranches', 'nature', 'frais', 'fraiche', 'fraiches',
  'bio', 'entier', 'entiere', 'demi', 'ecreme', 'ecremee', 'reste', 'restes', 'paquet', 'sachet', 'boite', 'pot', 'pots', 'barquette', 'gros', 'grosse',
  'petit', 'petits', 'petite', 'petites', 'grand', 'grande', 'maison', 'surgele', 'surgeles', 'surgelee', 'surgelees', 'rape', 'rapee', 'liquide',
  'epais', 'epaisse', 'leger', 'legere', 'allege', 'allegee', 'hache', 'hachee', 'cuit', 'cuite', 'cru', 'crue', 'sale', 'doux', 'douce', 'fume', 'fumee',
  'extra', 'fin', 'fine', 'fines', 'tendre', 'jaune', 'jaunes', 'vert', 'verte', 'verts', 'rouge', 'rouges', 'brique', 'bouteille', 'lot', 'pack', 'x',
]);
const CONNECTORS = new Set(['de', 'd', 'du', 'des', 'la', 'le', 'les', 'l', 'a', 'au', 'aux', 'en', 'et', 'un', 'une']);

/** « Blancs de poulet » -> « poulet » ; « Yaourts nature » -> « yaourt » ; « Pommes de terre » -> « pomme terre ». */
export function recipeSearchTerm(item: Pick<PantryItemDto, 'label' | 'ingredientKey'>): string | null {
  const source = normalizeText(item.ingredientKey || item.label);
  const words = source
    .split(/[\s']+/)
    .filter((w) => w.length >= 2 && !CONNECTORS.has(w) && !GENERIC_WORDS.has(w) && !/^\d/.test(w))
    .map((w) => (w.length > 3 && /[sx]$/.test(w) && !/(ss|us|is|os)$/.test(w) ? w.slice(0, -1) : w));
  if (!words.length) return null;
  return words.slice(0, 2).join(' ');
}

// ---------------------------------------------------------------------------
// Rapprochement d'un libellé dicté avec un article déjà au placard
// ---------------------------------------------------------------------------

const KEY_STOP_PREFIXES = /^(de |d'|du |des |la |le |les |l'|un |une )+/;
const KEY_LINK_WORDS = new Set(['de', 'd', 'a', 'au', 'aux', 'en', 'et']);

/** Singulier approximatif d'un mot français (même règle que le serveur). */
function singularFr(word: string): string {
  if (word.length <= 3) return word;
  if (/(eaux|aux)$/.test(word) && !/^(noix)$/.test(word)) return word.replace(/x$/, '');
  if (/[^s]s$/.test(word) && !/(ss|us|is|os)$/.test(word)) return word.slice(0, -1);
  if (/x$/.test(word) && !/^(noix|prix|riz)$/.test(word)) return word.slice(0, -1);
  return word;
}

/**
 * Clé d'ingrédient d'un libellé, calculée comme `ingredientKey` côté serveur (backend/src/domain/units.ts) :
 * « Les carottes » -> « carotte », « Œufs frais » -> « oeuf frais ». Sert à retrouver l'article du placard
 * (PantryItemDto.ingredientKey) auquel une date dictée se rapporte.
 */
export function pantryMatchKey(label: string): string | null {
  let s = label
    .replace(/œ/g, 'oe')
    .replace(/Œ/g, 'OE')
    .replace(/æ/g, 'ae')
    .replace(/Æ/g, 'AE')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9' -]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  s = s.replace(KEY_STOP_PREFIXES, '');
  const key = s
    .split(' ')
    .map((w, i) => (i === 0 || !KEY_LINK_WORDS.has(w) ? singularFr(w) : w))
    .join(' ')
    .trim();
  return key || null;
}

/**
 * Article disponible SANS date auquel chaque ligne datée se rapporte (même clé d'ingrédient ou même
 * produit) : typiquement les produits rangés au placard à la fin des courses. Un article sert au plus
 * à une ligne. Renvoie, par clé de ligne, l'article à dater.
 */
export function matchUndatedPantryItems<R extends { key: string; label: string; productId?: number | null; expiryDate?: IsoDate | null }>(
  rows: R[],
  items: PantryItemDto[],
): Map<string, PantryItemDto> {
  const out = new Map<string, PantryItemDto>();
  const taken = new Set<string>();
  const undated = items.filter((i) => i.status === 'available' && !i.expiryDate);
  if (!undated.length) return out;
  const itemKey = new Map(undated.map((i) => [i.id, i.ingredientKey ?? pantryMatchKey(i.label)]));
  for (const row of rows) {
    if (!row.expiryDate || !row.label.trim()) continue;
    const key = pantryMatchKey(row.label);
    const match = undated.find((i) => !taken.has(i.id) && ((row.productId != null && i.product?.id === row.productId) || (key !== null && itemKey.get(i.id) === key)));
    if (!match) continue;
    taken.add(match.id);
    out.set(row.key, match);
  }
  return out;
}
