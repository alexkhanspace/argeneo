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

/** Ajout d'un article (identifiant provisoire « tmp-… » jusqu'à la réponse du serveur). */
export interface AddOp extends BaseOp {
  kind: 'add';
  tempId: string;
  body: AddShoppingItemRequest;
  /** Produit choisi (affichage immédiat de la photo et du prix). */
  product: ProductSummary | null;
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
