import type { BaseUnit, ProductSummary, UnitCode } from '@shared/api-types';
import { formatEurosFr } from '../../domain/budget';
import { convertBase, formatBaseQuantity, packagesFor, round, type PackInfo } from '../../domain/units';
import {
  bioPreferenceScope,
  classifyQuality,
  isMeatOrPoultry,
  LABEL_NAMES,
  MAX_QUALITY_EXTRA_CENTS,
  qualityBonus,
  taggedQualityPrefs,
  type QualityBonus,
  type ResolvedQualityPrefs,
} from '../catalog/quality';
import { gramsPerPieceFor } from '../recipes/ingredients';
import { effectiveGramsPerPiece, effectivePack, herbPieceGrams } from '../recipes/pricing';

/**
 * Prix de caisse d'une ligne de courses — fonctions PURES (testées dans purchase.test.ts).
 *
 * Deux produits distincts pour un même ingrédient :
 *   - le produit qui sert à ESTIMER UNE PORTION (lien ingrédient → produit, le moins cher au kilo :
 *     coût proportionnel des recettes, recipes/matching.ts) ;
 *   - le produit à ACHETER pour la semaine : parmi les produits équivalents (mêmes règles que le
 *     lien), celui qui coûte le moins EN CAISSE pour couvrir le besoin (paquets × prix payé, remise
 *     immédiate et remise par lot comprises) ; à ±5 % près, le moins cher au kilo l'emporte. Un lien
 *     confirmé par le foyer n'est jamais remplacé (consolidate.ts).
 *
 * Préférences de qualité du foyer (catalog/quality.ts, réglage `quality`) : chaque produit reçoit un
 * bonus (surcoût accepté : bio pour les fruits et légumes, Label Rouge pour les viandes, premier prix
 * évité…) ; le produit retenu minimise « montant en caisse / (1 + bonus) », dans la limite d'un
 * surcoût maximal par ligne. Sans préférences (listes non marquées par findEquivalentProducts, tests),
 * le choix est celui du prix seul. Le choix est expliqué (`PurchaseOption.reason`).
 *
 *   linePrice(product, packages)            prix d'un conditionnement et total (remise par lot comprise)
 *   packFor(product, displayUnit, baseUnit) conditionnement qui sert à compter les paquets
 *   purchaseOption(need, product)           paquets et montant en caisse d'un produit pour un besoin
 *   choosePurchase(need, current, cands, prefs?)  produit retenu (prix en caisse, préférences de qualité) et raison
 *   promoAlternative(need, current, cands)  produit équivalent en promotion, moins cher en caisse
 *   promoSavingCents(product, packages, estimatedCents)  économie due à la promotion du produit
 *   leftoverBase(...)                       reste après les repas (paquets × contenance − besoin)
 */

/** À ±5 % près en caisse, deux achats sont jugés équivalents : le moins cher au kilo l'emporte. */
export const PURCHASE_TIE_RATIO = 0.05;
/** Économie minimale (centimes) pour proposer un produit équivalent en promotion. */
export const PROMO_MIN_SAVING_CENTS = 10;
/** Il ne reste rien après les repas en deçà de cette part d'un paquet (tolérance des conditionnements). */
export const LEFTOVER_TOLERANCE = 0.08;

// =============================================================================
// Prix et conditionnement
// =============================================================================

/**
 * Prix d'un conditionnement (remise immédiate active dès 1 article déduite) et total pour
 * `packages` conditionnements ; une remise par lot (« BRI : 6,42 € / 2 UVC ») s'applique aux
 * lots complets. null si le produit n'a pas de prix (indisponible).
 */
export function linePrice(product: ProductSummary | null, packages: number): { priceCents: number | null; estimatedCents: number | null } {
  if (!product) return { priceCents: null, estimatedCents: null };
  const unit = product.effectivePriceCents ?? product.priceCents;
  if (unit == null) return { priceCents: null, estimatedCents: null };
  const n = Math.max(0, Math.round(packages));
  let total = unit * n;
  const promo = product.promo;
  const min = promo?.minQuantity ?? 1;
  if (promo?.active && promo.kind === 'instant_discount' && promo.effectivePriceCents != null && min > 1 && n >= min) {
    const discounted = Math.floor(n / min) * min;
    total = Math.min(total, promo.effectivePriceCents * discounted + unit * (n - discounted));
  }
  return { priceCents: unit, estimatedCents: Math.round(total) };
}

/** Conditionnement retenu pour compter les paquets (null sans produit ou sans contenance). */
export function packFor(product: ProductSummary | null, displayUnit: UnitCode | null, baseUnit: BaseUnit | null): PackInfo | null {
  if (!product) return null;
  const pack = effectivePack(product, displayUnit, baseUnit);
  return pack.packQty && pack.packUnit ? pack : null;
}

// =============================================================================
// Besoin d'une ligne, options d'achat
// =============================================================================

/** Besoin d'une ligne de courses pour la semaine (après déduction du placard). */
export interface PurchaseNeed {
  /** Besoin dans l'unité de la ligne. */
  qty: number;
  unit: BaseUnit;
  /** Poids d'une pièce de la ligne (conversion pièce ↔ g du besoin `qty`). */
  gramsPerPiece: number | null;
  /** Unité saisie commune aux recettes (gousse, botte…) : produit vendu à l'unité. */
  displayUnit?: UnitCode | null;
  /** Herbe fraîche (clé) : besoin en grammes, une pièce du produit est un bouquet ou un pot. */
  herbKey?: string | null;
  /**
   * Besoin COMPTÉ en pièces (« 1 poulet », « 1 pâte brisée ») converti dans l'unité d'un produit vendu
   * au poids : chaque produit fixe le poids d'une pièce (taille d'un élément du conditionnement, sauf
   * poids propre à l'ingrédient), sinon le poulet de 10 kg du produit lié imposerait 10 kg à tous.
   */
  pieces?: { count: number; gramsPerPiece: number | null; key: string | null } | null;
}

export interface PurchaseOption {
  product: ProductSummary;
  packages: number;
  /** Prix payé pour un conditionnement. */
  priceCents: number;
  /** Montant en caisse pour `packages` conditionnements (remise par lot comprise). */
  estimatedCents: number;
  /** Besoin exprimé dans l'unité de la ligne pour ce produit (diffère de need.qty pour un besoin compté en pièces). */
  lineQty: number;
  /** Poids d'une pièce de la ligne avec ce produit. */
  gramsPerPiece: number | null;
  /** Quantité achetée dans l'unité de la ligne (paquets × contenance). */
  purchasedQty: number;
  /** Prix payé pour 1000 unités de base achetées (kilo, litre, 1000 pièces) : départage. */
  paidPerThousand: number;
  /** choosePurchase : pourquoi ce produit (« Le moins cher pour 600 g », « Bio, comme vous le préférez… »). */
  reason?: string;
}

/** Produit vendu à l'unité au poids (« Poulet entier 1,3 kg ») : un paquet = une pièce si son poids est à ±35 % de l'estimation. */
const SINGLE_ITEM_RATIO = { min: 0.75, max: 1.35 };

/** Poids d'une pièce de la ligne si `product` est acheté. */
function lineGramsPerPiece(need: PurchaseNeed, product: ProductSummary): number | null {
  if (need.herbKey) return herbPieceGrams(product);
  if (need.pieces && need.unit !== 'piece') {
    const { gramsPerPiece: own, key } = need.pieces;
    const counted = need.displayUnit == null || need.displayUnit === 'piece';
    const estimate = key ? gramsPerPieceFor(key) : null;
    if (counted && own != null && estimate != null && Math.abs(own - estimate) < 1e-9 && (product.packCount ?? 1) <= 1 && product.packQty) {
      // Estimation par ingrédient (1 poulet ≈ 1,5 kg) et produit d'une seule pièce de poids voisin : 1 paquet = 1 pièce.
      const one = product.packUnit === 'g' || product.packUnit === 'ml' ? product.packQty : null;
      if (one != null && one >= estimate * SINGLE_ITEM_RATIO.min && one <= estimate * SINGLE_ITEM_RATIO.max) return one;
    }
    const g = effectiveGramsPerPiece(own, product, { key, unit: need.displayUnit ?? null });
    if (g != null && g > 0) return g;
  }
  return need.gramsPerPiece ?? null;
}

/**
 * Paquets et montant en caisse pour couvrir le besoin avec `product` (tolérance de 8 % des
 * conditionnements, comme finalizeLine) ; null si le produit n'a pas de prix ou si le besoin ne se
 * convertit pas dans sa contenance.
 */
export function purchaseOption(need: PurchaseNeed, product: ProductSummary): PurchaseOption | null {
  if (!(need.qty > 0) || !Number.isFinite(need.qty)) return null;
  const pack = packFor(product, need.displayUnit ?? null, need.unit);
  if (!pack) return null;
  const gpp = lineGramsPerPiece(need, product);
  const lineQty = need.pieces && need.unit !== 'piece' && !need.herbKey && gpp != null ? round(need.pieces.count * gpp, 3) : need.qty;
  if (!(lineQty > 0)) return null;
  const counted = packagesFor({ qty: lineQty, unit: need.unit }, pack, gpp);
  if (counted == null) return null;
  const packages = Math.max(1, counted);
  const price = linePrice(product, packages);
  if (price.priceCents == null || price.estimatedCents == null) return null;
  const onePack = convertBase(pack.packQty as number, pack.packUnit as BaseUnit, need.unit, gpp);
  if (onePack == null || !(onePack > 0)) return null;
  const purchasedQty = round(packages * onePack, 3);
  return {
    product,
    packages,
    priceCents: price.priceCents,
    estimatedCents: price.estimatedCents,
    lineQty,
    gramsPerPiece: gpp,
    purchasedQty,
    paidPerThousand: (price.estimatedCents * 1000) / purchasedQty,
  };
}

/**
 * Informations d'achat d'une ligne « menu », enregistrées avec elle (`shopping_items.purchase_info`) :
 * de quoi recalculer à la lecture, avec les prix du jour, les alternatives en promotion et les restes.
 */
export interface PurchaseInfo {
  /** Produit acheté à la génération (auquel se rapporte `gramsPerPiece`). */
  productId: number | null;
  /** Produits équivalents (ids, produit de la ligne compris) ; vide si inconnus. */
  candidateIds: number[];
  /** Produit lié à l'ingrédient (estimation d'une portion), null sans lien. */
  portionProductId: number | null;
  /** Lien confirmé par le foyer : produit jamais remplacé automatiquement. */
  linkConfirmed: boolean;
  /** Poids d'une pièce de la ligne (conversion pièce ↔ g du besoin). */
  gramsPerPiece: number | null;
  displayUnit: UnitCode | null;
  herbKey: string | null;
  /** Besoin compté en pièces : nombre de pièces pour le besoin de la ligne, poids propre à l'ingrédient. */
  pieces: { count: number; gramsPerPiece: number | null } | null;
  /** Raison du choix du produit (PurchaseOption.reason, CONFIRMED_CHOICE_REASON), affichée sur la ligne. */
  choiceReason?: string | null;
}

/** Lecture prudente d'un `purchase_info` enregistré (null si absent ou illisible). */
export function readPurchaseInfo(v: unknown): PurchaseInfo | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Partial<PurchaseInfo>;
  const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  const pieces = o.pieces && typeof o.pieces === 'object' && num(o.pieces.count) != null ? { count: num(o.pieces.count) as number, gramsPerPiece: num(o.pieces.gramsPerPiece) } : null;
  const reason = typeof o.choiceReason === 'string' ? o.choiceReason.trim().slice(0, 300) : '';
  return {
    productId: num(o.productId),
    candidateIds: Array.isArray(o.candidateIds) ? o.candidateIds.filter((x): x is number => Number.isSafeInteger(x) && x > 0) : [],
    portionProductId: num(o.portionProductId),
    linkConfirmed: o.linkConfirmed === true,
    gramsPerPiece: num(o.gramsPerPiece),
    displayUnit: typeof o.displayUnit === 'string' ? (o.displayUnit as UnitCode) : null,
    herbKey: typeof o.herbKey === 'string' ? o.herbKey : null,
    pieces,
    ...(reason ? { choiceReason: reason } : {}),
  };
}

/**
 * Besoin d'une ligne enregistrée (null si la quantité ou l'unité est inconnue). Le poids d'une pièce
 * enregistré vaut pour le produit acheté à la génération ; sinon (produit changé depuis) `fallbackGramsPerPiece`.
 */
export function needFromInfo(
  neededQty: number | null,
  baseUnit: BaseUnit | null,
  info: PurchaseInfo,
  key: string | null,
  productId: number | null,
  fallbackGramsPerPiece: number | null,
): PurchaseNeed | null {
  if (neededQty == null || !baseUnit || !(neededQty > 0)) return null;
  return {
    qty: neededQty,
    unit: baseUnit,
    gramsPerPiece: lineGramsPerPieceOf(info, productId, fallbackGramsPerPiece),
    displayUnit: info.displayUnit,
    herbKey: info.herbKey,
    pieces: info.pieces ? { count: info.pieces.count, gramsPerPiece: info.pieces.gramsPerPiece, key } : null,
  };
}

/** Poids d'une pièce de la ligne : valeur enregistrée si le produit n'a pas changé depuis la génération. */
export function lineGramsPerPieceOf(info: PurchaseInfo | null, productId: number | null, fallback: number | null): number | null {
  if (info && info.productId != null && info.productId === productId) return info.gramsPerPiece ?? fallback;
  return fallback;
}

function uniqueProducts(current: ProductSummary, candidates: readonly ProductSummary[]): ProductSummary[] {
  const seen = new Set<number>([current.id]);
  const out = [current];
  for (const p of candidates) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    out.push(p);
  }
  return out;
}

/** Raison d'une ligne dont le produit est celui choisi par le foyer (lien confirmé, jamais remplacé). */
export const CONFIRMED_CHOICE_REASON = 'Votre produit pour cet ingrédient';

/** « 600 g », « 1,5 kg », « 75 cl », « 3 pièces ». */
function needText(qty: number, unit: BaseUnit): string {
  if (unit === 'piece') {
    const n = String(round(qty, qty < 10 ? 2 : 0)).replace('.', ',');
    return `${n}\u00a0pièce${qty > 1 ? 's' : ''}`;
  }
  return formatBaseQuantity(qty, unit).replace(' ', '\u00a0');
}

interface ScoredOption {
  o: PurchaseOption;
  q: QualityBonus;
  /** Bonus retenu (0 si le surcoût dépasse la limite par ligne). */
  bonus: number;
  /** Montant en caisse corrigé des préférences : estimatedCents / (1 + bonus). */
  adjusted: number;
}

function isCheaperRaw(a: PurchaseOption, b: PurchaseOption): number {
  return a.estimatedCents - b.estimatedCents || a.paidPerThousand - b.paidPerThousand || a.product.id - b.product.id;
}

/** Phrase d'une préférence explicite satisfaite par le produit retenu. */
function preferenceSentence(s: ScoredOption, prefs: ResolvedQualityPrefs): string | null {
  switch (s.q.reason) {
    case 'bio':
      return bioPreferenceScope(prefs, s.o.product) === 'fruits_legumes'
        ? 'Bio, comme vous le préférez pour les fruits et légumes'
        : 'Bio, comme vous le préférez';
    case 'label_rouge':
      return 'Label Rouge, comme vous le préférez pour les viandes et volailles';
    case 'fermier':
      return 'Fermier, à défaut de Label Rouge';
    case 'mdd':
      return `${s.o.product.quality?.brand ?? 'Marque distributeur'}, comme vous le préférez`;
    default:
      return null;
  }
}

/** Préférence explicite non satisfaite par le produit retenu : « Pas de bio disponible », « le bio coûtait 3 € de plus ». */
function unmetPreference(chosen: ScoredOption, all: ScoredOption[], prefs: ResolvedQualityPrefs): string | null {
  const q = (p: ProductSummary) => p.quality ?? classifyQuality(p);
  const product = chosen.o.product;
  const bioScope = bioPreferenceScope(prefs, product);
  if (bioScope && !q(product).labels.includes('bio')) {
    const bio = all.filter((s) => q(s.o.product).labels.includes('bio')).sort((a, b) => isCheaperRaw(a.o, b.o))[0];
    return bio
      ? `le bio coûtait ${formatEurosFr(bio.o.estimatedCents - chosen.o.estimatedCents)} de plus`
      : 'pas de version bio disponible';
  }
  if (prefs.preferLabelRouge && isMeatOrPoultry(product) && !q(product).labels.includes('label_rouge')) {
    const lr = all.filter((s) => q(s.o.product).labels.includes('label_rouge')).sort((a, b) => isCheaperRaw(a.o, b.o))[0];
    return lr
      ? `le Label Rouge coûtait ${formatEurosFr(lr.o.estimatedCents - chosen.o.estimatedCents)} de plus`
      : 'pas de Label Rouge disponible';
  }
  return null;
}

function capitalizeFirst(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Raison du choix parmi les options chiffrées (texte de la ligne de courses). */
function explainChoice(chosen: ScoredOption, all: ScoredOption[], need: PurchaseNeed, prefs: ResolvedQualityPrefs | null): string {
  const qty = needText(chosen.o.lineQty, need.unit);
  if (all.length === 1) {
    const unmet = prefs ? unmetPreference(chosen, all, prefs) : null;
    const sentence = prefs ? preferenceSentence(chosen, prefs) : null;
    if (sentence) return sentence;
    return unmet ? `Seul produit équivalent trouvé (${unmet})` : 'Seul produit équivalent trouvé';
  }
  const cheapest = [...all].sort((a, b) => isCheaperRaw(a.o, b.o))[0];
  const extra = chosen.o.estimatedCents - cheapest.o.estimatedCents;
  const sentence = prefs ? preferenceSentence(chosen, prefs) : null;
  if (extra <= 0) {
    if (sentence) return `${sentence}, et le moins cher pour ${qty}`;
    const unmet = prefs ? unmetPreference(chosen, all, prefs) : null;
    return unmet ? `Le moins cher pour ${qty} (${unmet})` : `Le moins cher pour ${qty}`;
  }
  const plus = `+${formatEurosFr(extra)}`;
  if (sentence) return `${sentence} (${plus})`;
  const cq = cheapest.o.product.quality ?? classifyQuality(cheapest.o.product);
  const q = chosen.o.product.quality ?? classifyQuality(chosen.o.product);
  const labels = q.labels.map((l) => LABEL_NAMES[l]);
  if (prefs?.avoidPremierPrix && cq.tier === 'premier_prix' && q.tier !== 'premier_prix') {
    return labels.length
      ? `${labels.join(', ')} plutôt que le premier prix, comme vous le préférez (${plus})`
      : `Premier prix écarté, comme vous le préférez (${plus})`;
  }
  if (prefs && chosen.bonus > cheapest.bonus) {
    if (prefs.priority === 'qualite') {
      const what = labels.length ? labels.join(', ') : q.tier === 'premium' ? 'haut de gamme' : q.tier === 'premier_prix' ? 'gamme supérieure' : 'meilleure gamme';
      return `Qualité privilégiée : ${what} (${plus})`;
    }
    if (cq.tier === 'premier_prix' && q.tier !== 'premier_prix' && !labels.length) return `Mieux que le premier prix pour ${formatEurosFr(extra)} de plus`;
    return `${labels.length ? labels.join(', ') : 'Meilleure gamme'} pour ${formatEurosFr(extra)} de plus`;
  }
  // Départage à 5 % près : le moins cher au kilo (au litre, à la pièce).
  const per = need.unit === 'g' ? 'au kilo' : need.unit === 'ml' ? 'au litre' : 'à la pièce';
  return capitalizeFirst(`le moins cher ${per} pour ${qty} (${plus})`);
}

/**
 * Produit à acheter pour couvrir le besoin : parmi `current` (produit lié) et ses équivalents, celui
 * qui coûte le moins en caisse ; à ±5 % près (PURCHASE_TIE_RATIO), le moins cher au kilo (prix payé),
 * puis le produit lié. Avec des préférences de qualité (`prefs`, par défaut celles attachées à la liste
 * par findEquivalentProducts), le montant en caisse est corrigé du bonus de chaque produit
 * (catalog/quality.ts : montant / (1 + bonus)), un bonus positif étant ignoré au-delà d'un surcoût de
 * MAX_QUALITY_EXTRA_CENTS par ligne ; à 5 % près, le plus fort bonus l'emporte. L'option retenue porte
 * sa raison (`reason`). null si le produit lié lui-même n'est pas chiffrable (contenance inconnue) : il
 * est alors conservé tel quel.
 */
export function choosePurchase(
  need: PurchaseNeed,
  current: ProductSummary,
  candidates: readonly ProductSummary[],
  prefsArg?: ResolvedQualityPrefs | null,
): PurchaseOption | null {
  const prefs = prefsArg === undefined ? taggedQualityPrefs(candidates) : prefsArg;
  const options = uniqueProducts(current, candidates)
    .map((p) => purchaseOption(need, p))
    .filter((o): o is PurchaseOption => o != null);
  if (!options.length || options[0].product.id !== current.id) return null;
  const min = Math.min(...options.map((o) => o.estimatedCents));
  const none: QualityBonus = { bonus: 0, explicit: 0, reason: null };
  const scored: ScoredOption[] = options.map((o) => {
    const q = prefs ? qualityBonus(o.product, prefs) : none;
    const limit = q.explicit > 0 ? MAX_QUALITY_EXTRA_CENTS.explicit : MAX_QUALITY_EXTRA_CENTS.priority;
    const bonus = q.bonus > 0 && o.estimatedCents - min > limit ? 0 : q.bonus;
    return { o, q, bonus, adjusted: o.estimatedCents / (1 + bonus) };
  });
  const minAdjusted = Math.min(...scored.map((s) => s.adjusted));
  const near = scored.filter((s) => s.adjusted <= minAdjusted * (1 + PURCHASE_TIE_RATIO) + 1e-9);
  near.sort(
    (a, b) =>
      b.bonus - a.bonus ||
      a.o.paidPerThousand - b.o.paidPerThousand ||
      a.o.estimatedCents - b.o.estimatedCents ||
      Number(b.o.product.id === current.id) - Number(a.o.product.id === current.id) ||
      a.o.product.id - b.o.product.id,
  );
  const chosen = near[0];
  return { ...chosen.o, reason: explainChoice(chosen, scored, need, prefs) };
}

// =============================================================================
// Promotions
// =============================================================================

/** Promotion active qui fait payer moins cher en caisse (baisse de prix, remise immédiate) ou crédite la carte. */
export function hasPromoDeal(product: ProductSummary): boolean {
  const promo = product.promo;
  return !!promo?.active && (promo.kind === 'price_cut' || promo.kind === 'instant_discount' || promo.kind === 'loyalty');
}

/**
 * Économie en caisse due à la promotion active du produit pour `packages` conditionnements payés
 * `estimatedCents` : prix habituel (sinon prix en rayon) × paquets − montant payé. Baisse de prix et
 * remise immédiate seulement (un ticket E.Leclerc crédite la carte, le ticket de caisse ne baisse pas).
 */
export function promoSavingCents(product: ProductSummary | null, packages: number, estimatedCents: number | null): number {
  const promo = product?.promo;
  if (!product || !promo?.active || estimatedCents == null || packages <= 0) return 0;
  if (promo.kind !== 'price_cut' && promo.kind !== 'instant_discount') return 0;
  const regular = promo.regularPriceCents ?? product.priceCents;
  if (regular == null) return 0;
  return Math.max(0, Math.round(regular * packages - estimatedCents));
}

export interface PromoAlternative {
  option: PurchaseOption;
  /** Achat actuel pour le même besoin. */
  current: PurchaseOption;
  savingCents: number;
}

/**
 * Produit équivalent EN PROMOTION active qui couvre le besoin pour moins cher en caisse que le
 * produit actuel (au moins PROMO_MIN_SAVING_CENTS) : la plus forte économie, puis le moins cher au
 * kilo. null si aucun, ou si le produit actuel n'est pas chiffrable. `only` : n'examiner que ce produit.
 * `prefs` (par défaut celles attachées à la liste) : un produit qui perd une préférence explicite du
 * foyer satisfaite par le produit actuel (bio, Label Rouge, MDD demandés) n'est pas proposé.
 */
export function promoAlternative(
  need: PurchaseNeed,
  current: ProductSummary,
  candidates: readonly ProductSummary[],
  opts: { only?: number; prefs?: ResolvedQualityPrefs | null } = {},
): PromoAlternative | null {
  const cur = purchaseOption(need, current);
  if (!cur) return null;
  const prefs = opts.prefs === undefined ? taggedQualityPrefs(candidates) : opts.prefs;
  const kept = prefs ? qualityBonus(current, prefs).explicit : 0;
  let best: PromoAlternative | null = null;
  for (const p of uniqueProducts(current, candidates).slice(1)) {
    if (opts.only != null && p.id !== opts.only) continue;
    if (!hasPromoDeal(p)) continue;
    if (prefs && kept > 0 && qualityBonus(p, prefs).explicit < kept) continue;
    const o = purchaseOption(need, p);
    if (!o) continue;
    const saving = cur.estimatedCents - o.estimatedCents;
    if (saving < PROMO_MIN_SAVING_CENTS) continue;
    if (!best || saving > best.savingCents || (saving === best.savingCents && o.paidPerThousand < best.option.paidPerThousand)) {
      best = { option: o, current: cur, savingCents: saving };
    }
  }
  return best;
}

// =============================================================================
// Restes après les repas
// =============================================================================

/**
 * Reste après les repas prévus (paquets × contenance − besoin), dans l'unité de la ligne, et
 * contenance d'un paquet dans cette unité ; null si l'achat ou le besoin n'est pas chiffrable.
 * `left` vaut 0 quand il ne reste rien (au plus LEFTOVER_TOLERANCE d'un paquet).
 */
export function leftoverBase(
  packages: number,
  needed: number | null,
  baseUnit: BaseUnit | null,
  product: ProductSummary | null,
  gramsPerPiece: number | null,
): { left: number; onePack: number } | null {
  if (needed == null || !baseUnit || !product?.packQty || !product.packUnit) return null;
  if (!Number.isFinite(needed) || needed < 0 || packages <= 0) return null;
  const onePack = convertBase(product.packQty, product.packUnit, baseUnit, gramsPerPiece);
  if (onePack == null || !(onePack > 0)) return null;
  const left = packages * onePack - needed;
  return { left: left <= onePack * LEFTOVER_TOLERANCE + 1e-9 ? 0 : round(left, 3), onePack };
}

/** Valeur (centimes) du reste après les repas : part du montant payé pour la ligne. */
export function leftoverCents(estimatedCents: number | null, packages: number, rest: { left: number; onePack: number } | null): number | null {
  if (estimatedCents == null || !rest || packages <= 0) return null;
  if (rest.left <= 0) return 0;
  return Math.round((estimatedCents * rest.left) / (packages * rest.onePack));
}
