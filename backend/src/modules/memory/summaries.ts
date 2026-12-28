import type { EventType, IsoDate, IsoDateTime, MealSlot } from '@shared/api-types';
import { isIsoDate, mondayOf, todayParis } from '../../lib/dates';
import {
  COLON,
  agreeFr,
  capitalizeFr,
  countFr,
  dateRangeFr,
  dayRefFr,
  deFr,
  eurosOrNull,
  firstNameOf,
  formatIntFr,
  isMealSlot,
  listFr,
  lowerFirstFr,
  mealWhenFr,
  quoteFr,
  dateFr,
  shortListFr,
  SLOT_WORDS_FR,
  tidyLabelFr,
  truncateFr,
  weekLabelFr,
} from './format';

/**
 * Phrases lisibles en français pour chaque type d'événement du journal (`events`).
 *
 * Les charges utiles (`payload`) sont écrites par les différents modules ; les clés
 * attendues sont documentées dans API.md (section « Journal d'activité »). Quand une
 * information manque dans la charge utile, elle est complétée par les lookups
 * (repas, recettes, personnes, listes, semaines chargés en lot par history.ts), et la
 * phrase se replie sur une formulation plus générale : elle n'est jamais vide.
 */

export interface MealInfo {
  date: IsoDate;
  slot: MealSlot;
  /** Titre affiché du repas (recette, titre libre, « Restes »…), null si inconnu. */
  title: string | null;
  skippedReason: string | null;
  skippedAction: 'postponed' | 'cancelled' | null;
}

export interface ListInfo {
  title: string;
  weekStart: IsoDate | null;
  estimatedCents: number;
  itemCount: number;
  checkedCount: number;
}

export interface SummaryLookups {
  meals: Map<string, MealInfo>;
  recipes: Map<string, string>;
  persons: Map<string, string>;
  lists: Map<string, ListInfo>;
  weeks: Map<string, IsoDate>;
  /** Réduire aussi les noms lus dans les charges utiles au prénom (prompts Gemini). */
  firstNamesOnly?: boolean;
}

export function emptyLookups(): SummaryLookups {
  return { meals: new Map(), recipes: new Map(), persons: new Map(), lists: new Map(), weeks: new Map() };
}

export interface EventLike {
  type: string;
  payload: Record<string, unknown> | null | undefined;
  createdAt: IsoDateTime;
}

type Payload = Record<string, unknown>;

// -----------------------------------------------------------------------------
// Lecture défensive des charges utiles
// -----------------------------------------------------------------------------

function pStr(p: Payload, ...keys: string[]): string | null {
  for (const k of keys) {
    const v = p[k];
    if (typeof v === 'string' && v.trim()) return v.replace(/\s+/g, ' ').trim();
  }
  return null;
}

function pNum(p: Payload, ...keys: string[]): number | null {
  for (const k of keys) {
    const v = p[k];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string' && v.trim() && Number.isFinite(Number(v))) return Number(v);
  }
  return null;
}

function pBool(p: Payload, ...keys: string[]): boolean | null {
  for (const k of keys) {
    const v = p[k];
    if (typeof v === 'boolean') return v;
  }
  return null;
}

function pArr(p: Payload, ...keys: string[]): unknown[] {
  for (const k of keys) {
    const v = p[k];
    if (Array.isArray(v)) return v;
  }
  return [];
}

function pDate(p: Payload, ...keys: string[]): IsoDate | null {
  for (const k of keys) {
    const v = p[k];
    if (typeof v === 'string') {
      const d = v.slice(0, 10);
      if (isIsoDate(d)) return d;
    }
  }
  return null;
}

function pSlot(p: Payload, ...keys: string[]): MealSlot | null {
  for (const k of keys) if (isMealSlot(p[k])) return p[k] as MealSlot;
  return null;
}

function pObj(p: Payload, key: string): Payload | null {
  const v = p[key];
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Payload) : null;
}

/** Libellés d'une liste d'articles : ['beurre'] ou [{ label: 'beurre' }]. */
function labelsOf(values: unknown[]): string[] {
  const out: string[] = [];
  for (const v of values) {
    if (typeof v === 'string' && v.trim()) out.push(tidyLabelFr(v));
    else if (v && typeof v === 'object') {
      const o = v as Payload;
      const l = pStr(o, 'label', 'name', 'text', 'title');
      if (l) out.push(tidyLabelFr(l));
    }
  }
  return out;
}

function idsOf(p: Payload, ...keys: string[]): string[] {
  return pArr(p, ...keys).filter((v): v is string => typeof v === 'string' && v.length > 0);
}

// -----------------------------------------------------------------------------
// Repas
// -----------------------------------------------------------------------------

interface MealRef {
  title: string | null;
  date: IsoDate | null;
  slot: MealSlot | null;
}

function mealRef(p: Payload, lk: SummaryLookups, prefix: '' | 'from' | 'to' = ''): MealRef {
  const key = (k: string) => (prefix ? prefix + k.charAt(0).toUpperCase() + k.slice(1) : k);
  const mealId = pStr(p, key('mealId'));
  const meal = mealId ? lk.meals.get(mealId) : undefined;
  const recipeId = pStr(p, 'recipeId');
  const title =
    pStr(p, 'title', 'recipeTitle', 'mealTitle') ??
    meal?.title ??
    (recipeId ? lk.recipes.get(recipeId) : undefined) ??
    null;
  return {
    title,
    date: pDate(p, key('date')) ?? meal?.date ?? null,
    slot: pSlot(p, key('slot')) ?? meal?.slot ?? null,
  };
}

function reasonText(raw: string | null): string | null {
  if (!raw) return null;
  return lowerFirstFr(truncateFr(raw.replace(/[.!]+$/, ''), 80));
}

function summarizeMenuGenerated(p: Payload, lk: SummaryLookups, refDate: IsoDate): string {
  const weekId = pStr(p, 'weekId');
  const weekStart = pDate(p, 'weekStart', 'startDate') ?? (weekId ? lk.weeks.get(weekId) ?? null : null);
  const by = pStr(p, 'generatedBy', 'source', 'mode');
  const byText = by === 'gemini' ? " par l'IA" : by === 'heuristic' ? ' automatiquement' : '';
  const regenerated = pNum(p, 'regeneratedCount', 'regenerated');
  const targetedIds = idsOf(p, 'mealIds');
  const partial = pBool(p, 'partial') === true || (regenerated != null && regenerated > 0) || targetedIds.length > 0;
  const count = pNum(p, 'mealCount', 'count', 'meals') ?? (targetedIds.length || null);
  const week = weekStart ? weekLabelFr(mondayOf(weekStart), refDate) : null;
  const newRecipes = pNum(p, 'newRecipeCount') ?? pArr(p, 'newRecipes').length;
  const novelty = newRecipes > 0 ? `dont ${countFr(newRecipes, 'nouvelle recette', 'nouvelles recettes')}` : null;
  if (partial) {
    const n = regenerated ?? count;
    const what = n != null ? `${countFr(n, 'repas', 'repas')} ${n >= 2 ? 'régénérés' : 'régénéré'}` : 'Repas régénérés';
    const details = [week, novelty].filter(Boolean).join(', ');
    return `${what}${byText}${details ? ` (${details})` : ''}`;
  }
  const details = [count != null && count > 0 ? countFr(count, 'repas', 'repas') : null, novelty].filter(Boolean).join(', ');
  return `Menu ${week ? `de la ${week}` : 'de la semaine'} généré${byText}${details ? ` (${details})` : ''}`;
}

function summarizeMealCooked(p: Payload, lk: SummaryLookups, refDate: IsoDate): string {
  const m = mealRef(p, lk);
  const when = mealWhenFr(m.date, m.slot, refDate);
  const cooked = pBool(p, 'cooked') !== false;
  if (cooked) {
    if (m.title) return `${m.title} ${agreeFr(m.title, 'cuisiné')}${when ? ` ${when}` : ''}`;
    return `Repas cuisiné${when ? ` ${when}` : ''}`;
  }
  if (m.title) return `${m.title}${when ? ` (${when})` : ''} de nouveau ${agreeFr(m.title, 'prévu')}`;
  return `Repas${when ? ` de ${when}` : ''} de nouveau prévu`;
}

function summarizeMealSkipped(p: Payload, lk: SummaryLookups, refDate: IsoDate): string {
  const m = mealRef(p, lk);
  const mealId = pStr(p, 'mealId');
  const meal = mealId ? lk.meals.get(mealId) : undefined;
  const when = mealWhenFr(m.date, m.slot, refDate);
  const subject = m.title ?? 'Repas';
  const agreeWith = m.title ?? 'repas';
  let s = `${subject}${when ? ` de ${when}` : ''} ${agreeFr(agreeWith, 'non cuisiné')}`;
  const reason = reasonText(pStr(p, 'reason', 'skippedReason') ?? meal?.skippedReason ?? null);
  if (reason) s += ` (${reason})`;

  const rawAction = pStr(p, 'action', 'skippedAction') ?? meal?.skippedAction ?? null;
  const action = rawAction === 'postpone' || rawAction === 'postponed' ? 'postponed' : rawAction === 'cancel' || rawAction === 'cancelled' ? 'cancelled' : null;
  if (action === 'postponed') {
    const targetId = pStr(p, 'movedToMealId', 'targetMealId', 'toMealId');
    const target = targetId ? lk.meals.get(targetId) : undefined;
    const tDate = pDate(p, 'targetDate', 'toDate') ?? target?.date ?? null;
    const tSlot = pSlot(p, 'targetSlot', 'toSlot') ?? target?.slot ?? null;
    s += ` — ${agreeFr(agreeWith, 'reporté')}`;
    if (tDate) {
      s += ` à ${dayRefFr(tDate, refDate)}`;
      if (tSlot && tSlot !== m.slot) s += ` ${SLOT_WORDS_FR[tSlot]}`;
    } else if (tSlot) s += ` au repas du ${SLOT_WORDS_FR[tSlot]}`;
  } else if (action === 'cancelled') {
    s += ` — ${agreeFr(agreeWith, 'annulé')}`;
    const pantry = pNum(p, 'pantryItems', 'pantryItemsCreated', 'pantryCount') ?? (idsOf(p, 'pantryItemIds').length || pArr(p, 'pantryItems').length || 0);
    if (pantry > 0) s += `, ${countFr(pantry, 'produit')} mis au placard`;
  }
  return s;
}

function summarizeMealMoved(p: Payload, lk: SummaryLookups, refDate: IsoDate): string {
  const from = mealRef(p, lk, 'from');
  const base = mealRef(p, lk);
  const toId = pStr(p, 'toMealId');
  const toMeal = toId ? lk.meals.get(toId) : undefined;
  const title = base.title ?? from.title;
  // Positions explicites ({ from: { date, slot }, to: { date, slot } } ou clés à plat) avant les
  // lookups : après un échange, les repas d'origine et de destination ont changé de contenu.
  const fromObj = pObj(p, 'from') ?? {};
  const toObj = pObj(p, 'to') ?? {};
  const fromDate = pDate(fromObj, 'date') ?? pDate(p, 'fromDate', 'date') ?? from.date;
  const fromSlot = pSlot(fromObj, 'slot') ?? pSlot(p, 'fromSlot', 'slot') ?? from.slot;
  const toDate = pDate(toObj, 'date') ?? pDate(p, 'toDate', 'targetDate') ?? toMeal?.date ?? null;
  const toSlot = pSlot(toObj, 'slot') ?? pSlot(p, 'toSlot', 'targetSlot') ?? toMeal?.slot ?? null;
  const subject = title ?? 'Repas';
  let s = `${subject} ${agreeFr(title ?? 'repas', 'déplacé')}`;
  const fromWhen = mealWhenFr(fromDate, fromSlot, refDate);
  const toWhen = mealWhenFr(toDate, toSlot, refDate);
  if (fromWhen && fromDate) s += ` de ${fromWhen}`;
  if (toWhen && toDate) s += ` à ${toWhen}`;
  const swapped = pBool(p, 'swapped', 'swap');
  const swappedWithId = pStr(p, 'swappedWithMealId');
  const rawSwapped = pStr(p, 'swappedWith', 'swappedWithTitle', 'otherTitle');
  const swappedWith =
    (rawSwapped ? (SWAP_KIND_LABELS[rawSwapped] !== undefined ? SWAP_KIND_LABELS[rawSwapped] : rawSwapped) : null) ??
    (swappedWithId ? lk.meals.get(swappedWithId)?.title ?? null : null);
  if (swappedWith) s += ` (échange avec ${swappedWith})`;
  else if (swapped) s += ' (échange de créneaux)';
  return s;
}

/** `swappedWith` peut contenir le type du repas échangé plutôt qu'un titre. */
const SWAP_KIND_LABELS: Record<string, string | null> = {
  out: "un repas à l'extérieur",
  free: 'un repas libre',
  leftovers: 'des restes',
  recipe: null,
};

export const RATING_LABELS_FR: Record<1 | 2 | 3 | 4, string> = {
  1: 'pas aimé',
  2: 'mitigé',
  3: 'aimé',
  4: 'adoré, à refaire souvent',
};

function payloadName(name: string, lk: SummaryLookups): string {
  return lk.firstNamesOnly ? firstNameOf(name) : name;
}

function personName(p: Payload, lk: SummaryLookups): string | null {
  const id = pStr(p, 'personId');
  const fromPayload = pStr(p, 'personName');
  return (id ? lk.persons.get(id) : undefined) ?? (fromPayload ? payloadName(fromPayload, lk) : null);
}

function summarizeFeedback(p: Payload, lk: SummaryLookups, refDate: IsoDate): string {
  const m = mealRef(p, lk);
  const rating = pNum(p, 'rating');
  const who = personName(p, lk);
  const when = m.title ? null : mealWhenFr(m.date, m.slot, refDate);
  const target = m.title ?? (when ? `le repas de ${when}` : 'un repas');
  let s = `Avis ${who ? `${deFr(who)} ` : ''}sur ${target}`;
  if (rating != null && rating >= 1 && rating <= 4) s += `${COLON} ${RATING_LABELS_FR[Math.round(rating) as 1 | 2 | 3 | 4]}`;
  const comment = pStr(p, 'comment');
  if (comment) s += ` — ${quoteFr(truncateFr(comment, 100))}`;
  return s;
}

// -----------------------------------------------------------------------------
// Recettes
// -----------------------------------------------------------------------------

function recipeTitle(p: Payload, lk: SummaryLookups): string | null {
  const id = pStr(p, 'recipeId');
  return pStr(p, 'title', 'recipeTitle') ?? (id ? lk.recipes.get(id) ?? null : null);
}

function summarizeRecipeCreated(p: Payload, lk: SummaryLookups): string {
  const count = pNum(p, 'count', 'recipeCount', 'created');
  const starter = pBool(p, 'starterPack') === true || pStr(p, 'origin', 'source') === 'starter_pack';
  if ((count != null && count > 1) || (starter && count != null)) {
    return `${countFr(count ?? 0, 'recette ajoutée', 'recettes ajoutées')}${starter ? ' (pack de démarrage)' : ''}`;
  }
  const title = recipeTitle(p, lk);
  const origin = pStr(p, 'origin');
  const via = pStr(p, 'via', 'input');
  const prefix = origin === 'gemini' ? "Nouvelle recette suggérée par l'IA" : origin === 'import' ? 'Recette importée' : starter ? 'Recette du pack de démarrage' : 'Nouvelle recette';
  const suffix = via === 'voice' || via === 'audio' ? ' (dictée au micro)' : '';
  return title ? `${prefix}${COLON} ${title}${suffix}` : `${prefix} ajoutée${suffix}`;
}

function summarizeRecipeUpdated(p: Payload, lk: SummaryLookups): string {
  const title = recipeTitle(p, lk);
  const t = title ? `${COLON} ${title}` : '';
  const archived = pBool(p, 'archived');
  if (archived === true) return `Recette archivée${t}`;
  if (archived === false) return `Recette restaurée${t}`;
  const image = pStr(p, 'image', 'imageSource', 'imageAction');
  if (image === 'generated') return `Photo générée${title ? ` pour ${title}` : ''}`;
  if (image === 'upload' || image === 'uploaded') return `Nouvelle photo${title ? ` pour ${title}` : ''}`;
  if (image === 'removed' || image === 'deleted') return `Photo retirée${t}`;
  const fav = pBool(p, 'isFavorite', 'favorite');
  if (fav === true) return `Recette ajoutée aux favoris${t}`;
  if (fav === false) return `Recette retirée des favoris${t}`;
  return `Recette modifiée${t}`;
}

// -----------------------------------------------------------------------------
// Courses
// -----------------------------------------------------------------------------

function listWeek(p: Payload, lk: SummaryLookups): IsoDate | null {
  const listId = pStr(p, 'listId');
  const weekId = pStr(p, 'weekId');
  return (
    pDate(p, 'weekStart', 'weekStartDate') ??
    (listId ? lk.lists.get(listId)?.weekStart ?? null : null) ??
    (weekId ? lk.weeks.get(weekId) ?? null : null)
  );
}

function summarizeListGenerated(p: Payload, lk: SummaryLookups, refDate: IsoDate): string {
  const listId = pStr(p, 'listId');
  const list = listId ? lk.lists.get(listId) : undefined;
  const week = listWeek(p, lk);
  const items = pNum(p, 'itemCount', 'items', 'count') ?? list?.itemCount ?? null;
  const est = pNum(p, 'estimatedCents', 'totalCents') ?? list?.estimatedCents ?? null;
  let s = `Liste de courses générée${week ? ` pour la ${weekLabelFr(mondayOf(week), refDate)}` : ''}`;
  const details: string[] = [];
  if (items != null && items > 0) details.push(countFr(items, 'article'));
  const euros = est != null && est > 0 ? eurosOrNull(est) : null;
  if (euros) details.push(`${euros} estimés`);
  if (details.length) s += `${COLON} ${details.join(', ')}`;
  return s;
}

function summarizeListCompleted(p: Payload, lk: SummaryLookups): string {
  const listId = pStr(p, 'listId');
  const list = listId ? lk.lists.get(listId) : undefined;
  const actual = pNum(p, 'actualTotalCents', 'actualCents', 'amountCents');
  const est = pNum(p, 'estimatedCents', 'totalCents') ?? list?.estimatedCents ?? null;
  const checked = pNum(p, 'checkedCount', 'checked') ?? list?.checkedCount ?? null;
  const pantry = pNum(p, 'pantryCount', 'movedToPantry', 'pantryItemsCreated');
  let s = 'Liste de courses terminée';
  if (actual != null && actual > 0) s += `${COLON} ${eurosOrNull(actual)}`;
  else if (est != null && est > 0) s += `${COLON} ${eurosOrNull(est)} estimés`;
  const details: string[] = [];
  if (checked != null && checked > 0) details.push(countFr(checked, 'article coché', 'articles cochés'));
  if (pantry != null && pantry > 0) details.push(`${countFr(pantry, 'produit')} mis au placard`);
  if (details.length) s += ` (${details.join(', ')})`;
  return s;
}

/** Articles signalés manquants dans une charge utile `item_missing` (`label` ou `items[]`). */
export function missingLabelsOf(payload: Record<string, unknown> | null | undefined): string[] {
  const p: Payload = payload && typeof payload === 'object' ? payload : {};
  const single = pStr(p, 'label');
  return [...new Set([...(single ? [tidyLabelFr(single)] : []), ...labelsOf(pArr(p, 'items', 'labels'))])];
}

function summarizeItemMissing(p: Payload, lk: SummaryLookups): string {
  const labels = missingLabelsOf(p);
  const m = mealRef(p, lk);
  const forMeal = pStr(p, 'mealId') && m.title ? ` (pour ${m.title})` : '';
  if (!labels.length) return `Manque signalé${forMeal}`;
  const head = labels.length > 1 ? 'Manques signalés' : 'Manque signalé';
  return `${head}${COLON} ${shortListFr(labels, 4)}${forMeal}`;
}

// -----------------------------------------------------------------------------
// Placard
// -----------------------------------------------------------------------------

const LOCATION_FR: Record<string, string> = { frigo: 'au frigo', congelateur: 'au congélateur', placard: 'au placard' };

const VIA_FR: Record<string, string> = {
  skipped_meal: 'repas annulé',
  shopping: 'retour de courses',
  voice: 'à la voix',
};

function pantryLabels(p: Payload): string[] {
  const single = pStr(p, 'label');
  return [...new Set([...(single ? [tidyLabelFr(single)] : []), ...labelsOf(pArr(p, 'items', 'labels'))])];
}

function pantryCount(p: Payload, labels: string[]): number {
  return pNum(p, 'count') ?? Math.max(labels.length, idsOf(p, 'pantryItemIds', 'ids').length, pStr(p, 'pantryItemId') ? 1 : 0);
}

/** Valeur unique d'un champ (chaîne, liste à une seule valeur, ou commune à tous les articles). */
function uniformStr(p: Payload, key: string, itemsKey = 'items'): string | null {
  const direct = pStr(p, key);
  if (direct) return direct;
  const values = new Set<string>();
  const arr = pArr(p, key);
  for (const v of arr) if (typeof v === 'string' && v) values.add(v);
  if (!arr.length) {
    for (const it of pArr(p, itemsKey)) {
      const v = it && typeof it === 'object' ? (it as Payload)[key] : null;
      if (typeof v === 'string' && v) values.add(v);
      else return null;
    }
  }
  return values.size === 1 ? [...values][0] : null;
}

function summarizePantryAdded(p: Payload): string {
  const labels = pantryLabels(p);
  const n = pantryCount(p, labels);
  const where = LOCATION_FR[uniformStr(p, 'location') ?? ''] ?? 'au placard';
  const via = VIA_FR[uniformStr(p, 'via') ?? uniformStr(p, 'addedVia') ?? ''];
  const viaText = via ? ` (${via})` : '';
  if (n <= 1) return labels[0] ? `Ajouté ${where}${COLON} ${labels[0]}${viaText}` : `Produit ajouté ${where}${viaText}`;
  return `${countFr(n, 'produit')} ajoutés ${where}${viaText}${labels.length ? `${COLON} ${shortListFr(labels)}` : ''}`;
}

function summarizePantryUsed(p: Payload): string {
  const labels = pantryLabels(p);
  const n = pantryCount(p, labels);
  if (n <= 1) return labels[0] ? `Produit du placard utilisé${COLON} ${labels[0]}` : 'Produit du placard utilisé';
  return `${countFr(n, 'produit')} du placard utilisés${labels.length ? `${COLON} ${shortListFr(labels)}` : ''}`;
}

function summarizePantryThrown(p: Payload, refDate: IsoDate): string {
  const labels = pantryLabels(p);
  const n = pantryCount(p, labels);
  const expiry = pDate(p, 'expiryDate');
  const expired = pBool(p, 'expired') === true || (expiry != null && expiry < refDate);
  const why = expired ? ' (date dépassée)' : '';
  if (n <= 1) return labels[0] ? `Produit jeté${COLON} ${labels[0]}${why}` : `Produit jeté${why}`;
  return `${countFr(n, 'produit jeté', 'produits jetés')}${why}${labels.length ? `${COLON} ${shortListFr(labels)}` : ''}`;
}

// -----------------------------------------------------------------------------
// Absences, voix, mémoire, dépenses, catalogue
// -----------------------------------------------------------------------------

function summarizeAbsence(p: Payload, lk: SummaryLookups, refDate: IsoDate): string {
  const ids = [...idsOf(p, 'personIds'), ...(pStr(p, 'personId') ? [pStr(p, 'personId') as string] : [])];
  let names = ids.map((id) => lk.persons.get(id)).filter((n): n is string => !!n);
  if (!names.length) {
    names = pArr(p, 'personNames')
      .filter((n): n is string => typeof n === 'string' && n.trim().length > 0)
      .map((n) => payloadName(n, lk));
    const single = pStr(p, 'personName');
    if (!names.length && single) names = [payloadName(single, lk)];
  }
  const start = pDate(p, 'startDate', 'from', 'date');
  const end = pDate(p, 'endDate', 'to') ?? start;
  let s = 'Absence';
  if (names.length) s += ` ${deFr(listFr([...new Set(names)]))}`;
  if (start && end) s += ` ${dateRangeFr(start <= end ? start : end, start <= end ? end : start, refDate)}`;
  const slots = pArr(p, 'slots').filter(isMealSlot) as MealSlot[];
  if (slots.length && !(slots.includes('lunch') && slots.includes('dinner'))) {
    const order: MealSlot[] = ['breakfast', 'lunch', 'dinner'];
    s += ` (${listFr(order.filter((x) => slots.includes(x)).map((x) => SLOT_WORDS_FR[x]))})`;
  }
  const note = pStr(p, 'note');
  if (note) s += ` — ${quoteFr(truncateFr(note, 60))}`;
  return s;
}

function summarizeVoice(p: Payload): string {
  const transcript = pStr(p, 'transcript', 'text');
  const status = pStr(p, 'status');
  const actions = pNum(p, 'actionCount') ?? pArr(p, 'actions', 'actionTypes').length;
  const quoted = transcript ? `${COLON} ${quoteFr(truncateFr(transcript, 90))}` : '';
  if (status === 'rejected') return `Commande vocale annulée${quoted}`;
  if (status === 'failed') return `Commande vocale non comprise${quoted}`;
  let s = `Commande vocale${quoted}`;
  if (actions > 0) s += ` — ${countFr(actions, 'action effectuée', 'actions effectuées')}`;
  return s;
}

function summarizeMemory(p: Payload): string {
  const text = pStr(p, 'text');
  const source = pStr(p, 'source');
  const head = source === 'voice' ? 'Retenu à la voix' : source === 'gemini' || source === 'system' ? 'Suggestion retenue' : source === 'feedback' ? "Retenu d'après un avis" : 'Retenu';
  return text ? `${head}${COLON} ${quoteFr(truncateFr(text, 140))}` : `${head}${COLON} un nouveau fait sur le foyer`;
}

function summarizeExpense(p: Payload, refDate: IsoDate): string {
  const amount = pNum(p, 'amountCents', 'amount');
  const store = pStr(p, 'store');
  const date = pDate(p, 'date');
  let s = amount != null ? `Dépense de ${eurosOrNull(amount)}` : 'Dépense enregistrée';
  if (store) s += ` chez ${store}`;
  if (date && date !== refDate) s += ` (ticket du ${dateFr(date, refDate)})`;
  const note = pStr(p, 'note');
  if (note) s += ` — ${quoteFr(truncateFr(note, 60))}`;
  return s;
}

function summarizeCatalog(p: Payload): string {
  const source = pStr(p, 'source');
  const label = source === 'magasin' ? 'magasin' : source === 'drive' ? 'drive' : null;
  const rows = pNum(p, 'rowsImported', 'products', 'count');
  const fresh = pNum(p, 'newProducts');
  const changes = pNum(p, 'priceChanges');
  let s = `Catalogue${label ? ` ${label}` : ''} importé`;
  if (rows != null) s += `${COLON} ${formatIntFr(rows)} produit${rows >= 2 ? 's' : ''}`;
  const details: string[] = [];
  if (fresh != null && fresh > 0) details.push(`${formatIntFr(fresh)} ${fresh >= 2 ? 'nouveaux' : 'nouveau'}`);
  if (changes != null && changes > 0) details.push(`${countFr(changes, 'prix modifié', 'prix modifiés')}`);
  if (details.length) s += ` (${details.join(', ')})`;
  return s;
}

function summarizeInviteCreated(p: Payload): string {
  const name = pStr(p, 'inviteeName');
  return name ? `Invitation à créer son foyer envoyée à ${firstNameOf(name)}` : 'Invitation à créer un foyer préparée';
}

function summarizeInviteUsed(p: Payload): string {
  const who = pStr(p, 'displayName', 'inviteeName');
  const household = pStr(p, 'householdName');
  const subject = who ? firstNameOf(who) : 'Un proche invité';
  return household ? `${subject} a créé son foyer ${quoteFr(truncateFr(household, 60))} sur Kourses` : `${subject} a créé son foyer sur Kourses`;
}

/** Libellé générique d'un type (repli, filtres de l'historique). */
export const EVENT_TYPE_LABELS_FR: Record<EventType, string> = {
  menu_generated: 'Menu généré',
  meal_cooked: 'Repas cuisiné',
  meal_skipped: 'Repas non cuisiné',
  meal_moved: 'Repas déplacé',
  meal_feedback: 'Avis sur un repas',
  recipe_created: 'Nouvelle recette',
  recipe_updated: 'Recette modifiée',
  list_generated: 'Liste de courses générée',
  list_completed: 'Liste de courses terminée',
  item_missing: 'Manque signalé',
  pantry_added: 'Ajout au placard',
  pantry_used: 'Produit du placard utilisé',
  pantry_thrown: 'Produit jeté',
  absence_added: 'Absence ajoutée',
  voice_command: 'Commande vocale',
  memory_added: 'Fait retenu',
  expense_added: 'Dépense enregistrée',
  catalog_imported: 'Catalogue importé',
  invite_created: 'Invitation envoyée',
  invite_used: 'Invitation utilisée',
};

/** Date du jour (Paris) d'un horodatage ISO, sinon aujourd'hui. */
export function parisDateOf(at: IsoDateTime): IsoDate {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? todayParis() : todayParis(d);
}

/** Phrase française lisible d'un événement du journal. */
export function summarizeEvent(e: EventLike, lk: SummaryLookups = emptyLookups()): string {
  const p: Payload = e.payload && typeof e.payload === 'object' ? e.payload : {};
  const refDate = parisDateOf(e.createdAt);
  let s: string;
  try {
    switch (e.type as EventType) {
      case 'menu_generated':
        s = summarizeMenuGenerated(p, lk, refDate);
        break;
      case 'meal_cooked':
        s = summarizeMealCooked(p, lk, refDate);
        break;
      case 'meal_skipped':
        s = summarizeMealSkipped(p, lk, refDate);
        break;
      case 'meal_moved':
        s = summarizeMealMoved(p, lk, refDate);
        break;
      case 'meal_feedback':
        s = summarizeFeedback(p, lk, refDate);
        break;
      case 'recipe_created':
        s = summarizeRecipeCreated(p, lk);
        break;
      case 'recipe_updated':
        s = summarizeRecipeUpdated(p, lk);
        break;
      case 'list_generated':
        s = summarizeListGenerated(p, lk, refDate);
        break;
      case 'list_completed':
        s = summarizeListCompleted(p, lk);
        break;
      case 'item_missing':
        s = summarizeItemMissing(p, lk);
        break;
      case 'pantry_added':
        s = summarizePantryAdded(p);
        break;
      case 'pantry_used':
        s = summarizePantryUsed(p);
        break;
      case 'pantry_thrown':
        s = summarizePantryThrown(p, refDate);
        break;
      case 'absence_added':
        s = summarizeAbsence(p, lk, refDate);
        break;
      case 'voice_command':
        s = summarizeVoice(p);
        break;
      case 'memory_added':
        s = summarizeMemory(p);
        break;
      case 'expense_added':
        s = summarizeExpense(p, refDate);
        break;
      case 'catalog_imported':
        s = summarizeCatalog(p);
        break;
      case 'invite_created':
        s = summarizeInviteCreated(p);
        break;
      case 'invite_used':
        s = summarizeInviteUsed(p);
        break;
      default:
        s = 'Activité enregistrée';
    }
  } catch {
    s = EVENT_TYPE_LABELS_FR[e.type as EventType] ?? 'Activité enregistrée';
  }
  return capitalizeFr(s);
}

/** Ids référencés par une charge utile (pour charger les lookups en lot). */
export function referencedIds(payload: Record<string, unknown> | null | undefined): {
  meals: string[];
  recipes: string[];
  persons: string[];
  lists: string[];
  weeks: string[];
} {
  const p: Payload = payload && typeof payload === 'object' ? payload : {};
  const one = (...keys: string[]) => keys.map((k) => pStr(p, k)).filter((v): v is string => !!v);
  return {
    meals: one('mealId', 'fromMealId', 'toMealId', 'movedToMealId', 'targetMealId', 'swappedWithMealId'),
    recipes: one('recipeId'),
    persons: [...one('personId'), ...idsOf(p, 'personIds')],
    lists: one('listId'),
    weeks: one('weekId'),
  };
}
