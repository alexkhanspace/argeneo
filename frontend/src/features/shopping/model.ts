/**
 * Logique pure de la liste de courses (sans React) : application des modifications en attente,
 * totaux recalculés côté client, regroupement par rayon, textes d'appoint.
 */
import type {
  AddShoppingItemRequest,
  ProductSummary,
  RayonCode,
  RayonRef,
  ShoppingItemDto,
  ShoppingListDetail,
  UpdateShoppingItemRequest,
  Uuid,
} from '@shared/api-types';
import { formatEuros, NBSP, plural } from '@/lib/format';

// ---------------------------------------------------------------------------
// Modifications en attente (file hors ligne)
// ---------------------------------------------------------------------------

interface BaseOp {
  opId: string;
  /** Liste concernée (celle qui contenait l'article au moment de la modification). */
  listId: Uuid;
  createdAt: string;
}

/**
 * Ajout d'un article (identifiant provisoire « tmp-… » jusqu'à la réponse du serveur). Envoyé avec
 * `clientOpId = opId` : un renvoi après une réponse perdue ne crée pas de doublon côté serveur.
 */
export interface AddOp extends BaseOp {
  kind: 'add';
  tempId: string;
  body: AddShoppingItemRequest;
  /** Produit choisi (affichage immédiat de la photo et du prix). */
  product: ProductSummary | null;
  /**
   * Déjà envoyé au moins une fois : le serveur a pu l'enregistrer sans que la réponse arrive. Son
   * corps n'est plus modifié (un renvoi avec le même clientOpId renverrait l'article d'origine) ;
   * les modifications suivantes deviennent des opérations distinctes.
   */
  attempted?: boolean;
}

export interface UpdateOp extends BaseOp {
  kind: 'update';
  itemId: string;
  patch: UpdateShoppingItemRequest;
  /** Nouveau produit (si patch.productId est un nombre) pour l'affichage immédiat. */
  product?: ProductSummary | null;
}

export interface DeleteOp extends BaseOp {
  kind: 'delete';
  itemId: string;
}

export type PendingOp = AddOp | UpdateOp | DeleteOp;

export const TEMP_PREFIX = 'tmp-';

export function isTempId(id: string): boolean {
  return id.startsWith(TEMP_PREFIX);
}

/** Libellé normalisé comme le fait le serveur : espaces simples, majuscule initiale. */
export function normalizeLabel(label: string): string {
  const t = label.replace(/\s+/g, ' ').trim();
  return t ? t.charAt(0).toLocaleUpperCase('fr-FR') + t.slice(1) : t;
}

/** Clé de comparaison d'un libellé (casse et accents ignorés). */
export function labelKey(label: string): string {
  return label
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function productPrice(product: ProductSummary | null | undefined): number | null {
  if (!product) return null;
  return product.effectivePriceCents ?? product.priceCents ?? null;
}

/** Remplace le nombre de paquets en tête d'un texte « 2 paquets · 750 g nécessaires ». */
function rewritePackagesText(text: string | null, packages: number): string | null {
  if (!text) return text;
  const m = /^(\d+)\s(paquets?|pièces?|lots?|boîtes?)(?=\s·|$)/.exec(text);
  if (!m) return text;
  const word = m[2].replace(/s$/, '');
  const pluralWord = word === 'pièce' ? 'pièces' : word === 'boîte' ? 'boîtes' : word + 's';
  return `${packages} ${plural(packages, word, pluralWord)}` + text.slice(m[0].length);
}

/** Article provisoire affiché tant que l'ajout n'est pas confirmé par le serveur. */
export function tempItemFrom(op: AddOp): ShoppingItemDto {
  const { body, product } = op;
  const packages = body.packages ?? 1;
  const price = productPrice(product);
  return {
    id: op.tempId,
    product,
    label: normalizeLabel(body.label ?? product?.label ?? ''),
    ingredientKey: null,
    neededQty: null,
    baseUnit: null,
    quantityText: body.quantityText ?? null,
    packages,
    priceCents: price,
    estimatedCents: price === null ? null : price * packages,
    rayon: body.rayon ?? product?.rayon ?? 'autre',
    isFood: body.isFood ?? product?.isFood ?? false,
    source: body.source ?? 'manual',
    usedFor: [],
    checked: false,
    note: body.note ?? null,
    checkedAt: null,
    recurringItemId: null,
    createdAt: op.createdAt,
  };
}

/** Applique une modification à un article (mêmes règles que le serveur, prix approché pour les lots). */
export function patchItem(item: ShoppingItemDto, patch: UpdateShoppingItemRequest, product?: ProductSummary | null, now = new Date().toISOString()): ShoppingItemDto {
  const next: ShoppingItemDto = { ...item };
  if (patch.checked !== undefined && patch.checked !== item.checked) {
    next.checked = patch.checked;
    next.checkedAt = patch.checked ? now : null;
  }
  if (patch.label !== undefined) next.label = normalizeLabel(patch.label);
  if (patch.quantityText !== undefined) next.quantityText = patch.quantityText;
  if (patch.note !== undefined) next.note = patch.note;
  if ((patch.productId !== undefined && patch.productId !== (item.product?.id ?? null)) || (patch.packages !== undefined && patch.packages !== item.packages)) {
    // Restes et bon plan dépendent du produit et des paquets : le serveur les recalcule.
    delete next.leftoverCents;
    delete next.leftoverText;
    if (patch.productId !== undefined) {
      next.promoAlternative = null;
      // La raison du choix concernait l'ancien produit.
      delete next.choiceReason;
    }
  }
  if (patch.productId !== undefined) {
    if (patch.productId === null) {
      next.product = null;
      next.priceCents = null;
    } else {
      const p = product ?? (item.product?.id === patch.productId ? item.product : null);
      if (p) {
        if (patch.label === undefined && item.product && labelKey(item.label) === labelKey(item.product.label)) next.label = normalizeLabel(p.label);
        next.product = p;
        next.priceCents = productPrice(p);
        if (patch.rayon === undefined) next.rayon = p.rayon;
        if (patch.isFood === undefined) next.isFood = p.isFood;
      }
    }
  }
  if (patch.rayon !== undefined) next.rayon = patch.rayon;
  if (patch.isFood !== undefined) next.isFood = patch.isFood;
  if (patch.packages !== undefined && patch.packages !== item.packages) {
    next.packages = patch.packages;
    if (item.source === 'menu' && patch.quantityText === undefined) next.quantityText = rewritePackagesText(item.quantityText, patch.packages);
  }
  if (patch.packages !== undefined || patch.productId !== undefined) {
    next.estimatedCents = next.priceCents === null ? null : next.priceCents * next.packages;
  }
  return next;
}

/** Recalcule les totaux d'une liste à partir de ses articles (après une modification locale). */
export function withTotals(list: ShoppingListDetail): ShoppingListDetail {
  let estimated = 0;
  let food = 0;
  let nonFood = 0;
  let checkedEstimated = 0;
  let checkedCount = 0;
  let unpriced = 0;
  const byRayon = new Map<RayonCode, { rayon: RayonCode; count: number; estimatedCents: number; checkedCount: number }>();
  for (const r of list.byRayon) byRayon.set(r.rayon, { rayon: r.rayon, count: 0, estimatedCents: 0, checkedCount: 0 });
  for (const it of list.items) {
    const cents = it.estimatedCents ?? 0;
    if (it.estimatedCents === null) unpriced++;
    estimated += cents;
    if (it.isFood) food += cents;
    else nonFood += cents;
    if (it.checked) {
      checkedCount++;
      checkedEstimated += cents;
    }
    const r = byRayon.get(it.rayon) ?? { rayon: it.rayon, count: 0, estimatedCents: 0, checkedCount: 0 };
    r.count++;
    r.estimatedCents += cents;
    if (it.checked) r.checkedCount++;
    byRayon.set(it.rayon, r);
  }
  return {
    ...list,
    itemCount: list.items.length,
    checkedCount,
    estimatedCents: estimated,
    foodEstimatedCents: food,
    nonFoodEstimatedCents: nonFood,
    checkedEstimatedCents: checkedEstimated,
    unpricedCount: unpriced,
    byRayon: [...byRayon.values()].filter((r) => r.count > 0),
  };
}

/**
 * Superpose les modifications en attente à une liste reçue du serveur. Idempotent : appliquer
 * deux fois les mêmes opérations donne le même résultat (pas de double ajout ni de cumul).
 */
export function applyPendingOps(list: ShoppingListDetail, ops: readonly PendingOp[]): ShoppingListDetail {
  if (!ops.length) return list;
  let items = list.items;
  let changed = false;
  for (const op of ops) {
    if (op.kind === 'add') {
      if (op.listId !== list.id || list.status !== 'active' || items.some((i) => i.id === op.tempId)) continue;
      items = [...items, tempItemFrom(op)];
      changed = true;
    } else if (op.kind === 'update') {
      const idx = items.findIndex((i) => i.id === op.itemId);
      if (idx < 0) continue;
      const patched = patchItem(items[idx], op.patch, op.product, items[idx].checkedAt ?? op.createdAt);
      items = items.map((it, i) => (i === idx ? patched : it));
      changed = true;
    } else {
      if (!items.some((i) => i.id === op.itemId)) continue;
      items = items.filter((i) => i.id !== op.itemId);
      changed = true;
    }
  }
  return changed ? withTotals({ ...list, items }) : list;
}

/** Remplace (ou ajoute) un article confirmé par le serveur, en retirant son éventuel article provisoire. */
export function upsertItem(list: ShoppingListDetail, item: ShoppingItemDto, tempId?: string): ShoppingListDetail {
  let items = tempId ? list.items.filter((i) => i.id !== tempId) : list.items;
  const idx = items.findIndex((i) => i.id === item.id);
  items = idx >= 0 ? items.map((it, i) => (i === idx ? item : it)) : [...items, item];
  return withTotals({ ...list, items });
}

export function removeItem(list: ShoppingListDetail, itemId: string): ShoppingListDetail {
  if (!list.items.some((i) => i.id === itemId)) return list;
  return withTotals({ ...list, items: list.items.filter((i) => i.id !== itemId) });
}

/**
 * Ligne existante que le serveur compléterait au lieu d'en créer une nouvelle (même produit, ou
 * même libellé sans produit ; non cochée, hors menu).
 */
export function findMergeTarget(list: ShoppingListDetail, body: AddShoppingItemRequest): ShoppingItemDto | null {
  const key = body.label ? labelKey(body.label) : null;
  return (
    list.items.find((i) => {
      if (i.checked || i.source === 'menu') return false;
      if (body.productId) return i.product?.id === body.productId;
      return !i.product && key !== null && labelKey(i.label) === key;
    }) ?? null
  );
}

// ---------------------------------------------------------------------------
// Affichage
// ---------------------------------------------------------------------------

export type FoodFilter = 'all' | 'food' | 'nonfood';

export function matchesFilter(item: ShoppingItemDto, filter: FoodFilter): boolean {
  return filter === 'all' || (filter === 'food' ? item.isFood : !item.isFood);
}

export interface RayonGroup {
  rayon: RayonCode;
  ref: RayonRef | undefined;
  items: ShoppingItemDto[];
  /** Tous les articles du rayon (cochés compris) pour le compteur « 3 / 5 ». */
  total: number;
  checked: number;
  estimatedCents: number;
}

const FALLBACK_ORDER = 999;

/** Regroupe des articles par rayon, dans l'ordre de parcours du magasin. */
export function groupByRayon(items: ShoppingItemDto[], rayons: RayonRef[] | undefined, visible: (item: ShoppingItemDto) => boolean): RayonGroup[] {
  const refs = new Map((rayons ?? []).map((r) => [r.code, r]));
  const groups = new Map<RayonCode, RayonGroup>();
  for (const it of items) {
    let g = groups.get(it.rayon);
    if (!g) {
      g = { rayon: it.rayon, ref: refs.get(it.rayon), items: [], total: 0, checked: 0, estimatedCents: 0 };
      groups.set(it.rayon, g);
    }
    g.total++;
    g.estimatedCents += it.estimatedCents ?? 0;
    if (it.checked) g.checked++;
    if (visible(it)) g.items.push(it);
  }
  return [...groups.values()].sort((a, b) => (a.ref?.order ?? FALLBACK_ORDER) - (b.ref?.order ?? FALLBACK_ORDER) || a.rayon.localeCompare(b.rayon));
}

/** « pour : Lasagnes, Quiche +2 » (titres distincts). */
export function usedForText(item: ShoppingItemDto, max = 2): string | null {
  const titles: string[] = [];
  for (const u of item.usedFor) if (u.title && !titles.includes(u.title)) titles.push(u.title);
  if (!titles.length) return null;
  const shown = titles.slice(0, max).join(', ');
  return titles.length > max ? `${shown} +${titles.length - max}` : shown;
}

/** Le libellé du produit apporte-t-il une information (différent du libellé de la ligne) ? */
export function productHint(item: ShoppingItemDto): string | null {
  if (!item.product) return null;
  return labelKey(item.product.label) === labelKey(item.label) ? null : displayLabel(item.product.label);
}

/** « 2 × 3,29 € » quand plusieurs paquets, sinon null. */
export function unitPriceText(item: ShoppingItemDto): string | null {
  if (item.packages < 2 || item.priceCents === null) return null;
  return `${item.packages}${NBSP}×${NBSP}${formatEuros(item.priceCents)}`;
}

// ---------------------------------------------------------------------------
// Économies : promotions, bons plans, restes au placard
// ---------------------------------------------------------------------------

/**
 * Montant habituel de la ligne (prix habituel, sinon prix en rayon, × paquets) quand une promotion
 * active fait baisser le prix PAYÉ (baisse de prix, remise immédiate), sinon null. Même règle que
 * `promoSavingsCents` côté serveur (le ticket E.Leclerc crédité sur la carte ne compte pas).
 */
export function itemRegularCents(item: Pick<ShoppingItemDto, 'product' | 'packages' | 'estimatedCents'>): number | null {
  const p = item.product;
  const promo = p?.promo;
  if (!p || !promo?.active || item.estimatedCents == null || item.packages <= 0) return null;
  if (promo.kind !== 'price_cut' && promo.kind !== 'instant_discount') return null;
  const regular = promo.regularPriceCents ?? p.priceCents;
  if (regular == null) return null;
  const total = Math.round(regular * item.packages);
  return total > item.estimatedCents ? total : null;
}

/** Économie due à la promotion du produit de la ligne (0 sans promotion qui baisse le prix payé). */
export function itemPromoSavingCents(item: Pick<ShoppingItemDto, 'product' | 'packages' | 'estimatedCents'>): number {
  const regular = itemRegularCents(item);
  return regular == null || item.estimatedCents == null ? 0 : regular - item.estimatedCents;
}

/** Ligne avec un bon plan à saisir : produit équivalent en promotion, moins cher en caisse. */
export function hasDeal(item: ShoppingItemDto): boolean {
  return !item.checked && !!item.promoAlternative && item.promoAlternative.savingCents > 0;
}

/** Bons plans de la liste : lignes concernées et économie totale possible. */
export function listDeals(list: ShoppingListDetail): { items: ShoppingItemDto[]; savingCents: number } {
  const items = list.items.filter(hasDeal);
  return { items, savingCents: items.reduce((s, i) => s + (i.promoAlternative?.savingCents ?? 0), 0) };
}

/**
 * Détail d'un bon plan tiré de la raison du serveur (« Remise immédiate … jusqu'au 3 janv. :
 * 3 paquets pour 2,97 € au lieu de 3,36 €. ») : la partie achat (« 3 paquets pour 2,97 € au lieu
 * de 3,36 € ») et le nombre de paquets, si lisibles.
 */
export function dealPurchase(reason: string): { text: string | null; packages: number | null } {
  const idx = reason.lastIndexOf(':');
  const tail = (idx >= 0 ? reason.slice(idx + 1) : '').trim().replace(/\.$/, '');
  if (!tail) return { text: null, packages: null };
  const m = /^(\d+)\s(?:paquets?|pièces?|lots?|boîtes?)\b/.exec(tail);
  return { text: tail, packages: m ? Number(m[1]) : null };
}

/**
 * Adoption locale du bon plan d'une ligne (affichage immédiat, avant la réponse du serveur) :
 * produit en promotion, montant réduit de l'économie annoncée, paquets d'après la raison.
 */
export function adoptDealLocally(list: ShoppingListDetail, itemId: string): ShoppingListDetail {
  const item = list.items.find((i) => i.id === itemId);
  const alt = item?.promoAlternative;
  if (!item || !alt) return list;
  const p = alt.product;
  const { packages: parsed } = dealPurchase(alt.reason);
  const packages = parsed && parsed > 0 ? parsed : item.packages;
  const estimated = item.estimatedCents == null ? null : Math.max(0, item.estimatedCents - alt.savingCents);
  const next: ShoppingItemDto = {
    ...item,
    product: p,
    label: item.product && labelKey(item.label) === labelKey(item.product.label) ? normalizeLabel(p.label) : item.label,
    packages,
    quantityText: packages !== item.packages ? rewritePackagesText(item.quantityText, packages) : item.quantityText,
    priceCents: p.effectivePriceCents ?? p.priceCents,
    estimatedCents: estimated,
    rayon: p.rayon,
    isFood: p.isFood,
    promoAlternative: null,
  };
  delete next.leftoverCents;
  delete next.leftoverText;
  delete next.choiceReason;
  const promoDelta = itemPromoSavingCents(next) - itemPromoSavingCents(item);
  const updated = withTotals({ ...list, items: list.items.map((i) => (i.id === itemId ? next : i)) });
  return {
    ...updated,
    possibleSavingsCents: Math.max(0, (list.possibleSavingsCents ?? 0) - alt.savingCents),
    promoSavingsCents: Math.max(0, (list.promoSavingsCents ?? 0) + promoDelta),
    leftoverEstimatedCents: Math.max(0, (list.leftoverEstimatedCents ?? 0) - (item.leftoverCents ?? 0)),
  };
}

/** Reste lisible d'une ligne : « 1,9 kg restera au placard · ~0,80 € », null si négligeable. */
export function leftoverLine(item: Pick<ShoppingItemDto, 'leftoverCents' | 'leftoverText' | 'source'>): string | null {
  if (item.source !== 'menu') return null;
  const cents = item.leftoverCents ?? 0;
  if (cents < LEFTOVER_MIN_CENTS) return null;
  const value = `~${formatEuros(cents)}`;
  return item.leftoverText ? `${item.leftoverText} · ${value}` : `${value} restera au placard`;
}

/** En deçà, un reste n'est pas signalé sur la ligne (bout de paquet sans intérêt). */
export const LEFTOVER_MIN_CENTS = 10;

/** Quantité d'un reste (« 1,9 kg ») d'après « 1,9 kg restera au placard ». */
export function leftoverQuantity(text: string | null | undefined): string | null {
  if (!text) return null;
  const m = /^(.*?)\s+(?:restera|resteront)\s+au\s+placard$/.exec(text.trim());
  return m ? m[1] : null;
}

/**
 * Ce qui rejoindra le placard à la fin des courses (« Ranger les produits au placard ») : pour les
 * lignes « menu » cochées, seulement le reste après les repas de la semaine (même calcul que le
 * serveur) ; les autres articles alimentaires cochés en entier.
 */
export function pantryPreview(list: ShoppingListDetail): {
  checkedFood: number;
  menuCount: number;
  otherCount: number;
  leftoverCount: number;
  leftoverCents: number;
  examples: string[];
} {
  const food = list.items.filter((i) => i.checked && i.isFood);
  const menu = food.filter((i) => i.source === 'menu');
  const withRest = menu.filter((i) => (i.leftoverCents ?? 0) > 0 || !!i.leftoverText).sort((a, b) => (b.leftoverCents ?? 0) - (a.leftoverCents ?? 0));
  const examples: string[] = [];
  for (const i of withRest) {
    const q = leftoverQuantity(i.leftoverText);
    if (!q) continue;
    examples.push(`${displayLabel(i.label).toLocaleLowerCase('fr-FR')} (${q})`);
    if (examples.length >= 2) break;
  }
  return {
    checkedFood: food.length,
    menuCount: menu.length,
    otherCount: food.length - menu.length,
    leftoverCount: withRest.length,
    leftoverCents: withRest.reduce((s, i) => s + (i.leftoverCents ?? 0), 0),
    examples,
  };
}

/** Montant saisi en euros (« 87,40 », « 87.4 € ») -> centimes ; vide -> null ; illisible -> NaN. */
export function parseEuroInput(text: string): number | null {
  const t = text.replace(/[\s\u00A0\u202F€]/g, '').replace(',', '.');
  if (!t) return null;
  if (!/^\d+(\.\d{0,2})?$/.test(t)) return Number.NaN;
  return Math.round(Number(t) * 100);
}

/** Texte brut d'une liste (copie / partage hors ligne quand l'export serveur est injoignable). */
export function listToPlainText(list: ShoppingListDetail, rayons: RayonRef[] | undefined, opts: { prices?: boolean } = {}): string {
  const prices = opts.prices ?? true;
  const lines: string[] = [list.title, ''];
  for (const g of groupByRayon(list.items, rayons, () => true)) {
    lines.push(`${g.ref?.emoji ?? '🛒'} ${g.ref?.label ?? g.rayon}`);
    for (const it of g.items) {
      const parts = [`${it.checked ? '☑' : '☐'} ${it.label}`];
      if (it.quantityText) parts.push(it.quantityText);
      else if (it.packages > 1) parts.push(`× ${it.packages}`);
      if (prices && it.estimatedCents !== null) parts.push(formatEuros(it.estimatedCents));
      if (it.note) parts.push(it.note);
      lines.push(parts.join(' — '));
    }
    lines.push('');
  }
  if (prices) lines.push(`Total estimé : ${formatEuros(list.estimatedCents)}`);
  return lines.join('\n').trim() + '\n';
}

/**
 * Libellé lisible : les libellés Leclerc tout en majuscules (« LESSIVE BICARBONATE.1.6L ») passent
 * en minuscules avec majuscule initiale (« Lessive bicarbonate 1.6l ») ; les autres sont inchangés.
 */
export function displayLabel(label: string): string {
  const letters = label.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ]/g, '');
  if (letters.length < 4) return label;
  const upper = letters.replace(/[^A-ZÀ-ÖØ-Þ]/g, '').length;
  if (upper / letters.length < 0.85) return label;
  const lower = label
    .toLocaleLowerCase('fr-FR')
    .replace(/([a-zà-ÿ])\.(?=\d)/g, '$1 ')
    .replace(/,(?=\S)/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
  return lower.charAt(0).toLocaleUpperCase('fr-FR') + lower.slice(1);
}
