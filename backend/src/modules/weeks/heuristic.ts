import type { AllergenCode, DietFlag, IsoDate, MealKind, MealSlot, RecipeCourse, RecipeFrequency, Uuid } from '@shared/api-types';
import { formatEurosFr } from '../../domain/budget';
import { MEAL_SLOT_ORDER } from '../../domain/reference';
import { addDays, dayNameFr, daysBetween, isoWeekday, SLOT_LABELS_FR } from '../../lib/dates';
import { isCompatible } from '../recipes/ingredients';
import { dislikeHits } from './attendance';

/**
 * Planificateur heuristique DÉTERMINISTE (repli sans Gemini, complément des
 * propositions Gemini invalides). Fonction pure : planWeekHeuristic(input).
 *
 * Pour chaque repas à remplir (ordre chronologique), la meilleure recette compatible
 * est retenue selon un score :
 *   fréquence (souvent > parfois > rarement) + favori + note moyenne
 *   + ancienneté depuis la dernière fois − pénalité si cuisinée il y a moins de 10 jours
 *   + adéquation au temps du jour + adéquation au coût (budget restant / portions restantes)
 *   + bonus pour les ingrédients du placard à consommer vite − répétitions (protéine, style)
 *   + léger bonus pour les recettes dont des ingrédients sont en promotion cette semaine.
 * Mode économies (`economy`) : le coût par portion (promotions déduites) pèse fortement, par
 * rapport au coût médian des recettes, et le bonus promotion devient proportionnel à l'économie ;
 * variété, allergies, régimes et temps restent pris en compte.
 * Exclusions dures : allergies et régimes des présents, recette déjà au menu de la
 * semaine, type de plat inadapté au créneau. Égalités départagées par titre puis id.
 * Si le foyer prévoit des restes, le midi du lendemain d'un dîner copieux devient
 * « restes » (au plus 3 par semaine, jamais deux jours de suite).
 */

export interface PlannerRecipe {
  id: Uuid;
  title: string;
  course: RecipeCourse;
  mealSlots: MealSlot[];
  tags: string[];
  allergens: AllergenCode[];
  dietFlags: DietFlag[];
  totalMinutes: number | null;
  costPerServingCents: number | null;
  frequency: RecipeFrequency | null;
  isFavorite: boolean;
  avgRating: number | null;
  lastCookedAt: IsoDate | null;
  timesCooked: number;
  /** Clés d'ingrédients (hors produits de base) : placard, variété. */
  ingredientKeys: string[];
  kcalPerServing?: number | null;
  /** Économie par portion grâce aux promotions de la semaine (centimes), 0 ou absent sinon. */
  promoSavingsPerServingCents?: number | null;
  /** Ingrédients en promotion (noms), pour les explications. */
  promoItems?: string[];
}

export interface PlannerSlot {
  mealId: Uuid;
  date: IsoDate;
  slot: MealSlot;
  /** Exclusions des présents (allergènes + marqueurs de régime). */
  exclusions: { allergens: readonly string[]; flags: readonly string[] };
  /** Personnes présentes + invités. */
  presentCount: number;
  servings: number;
  /** Temps max (préparation + cuisson) pour ce repas, null = pas de limite. */
  maxMinutes: number | null;
  /** Jour souvent « non cuisiné » : privilégier un plat rapide. */
  rushed?: boolean;
  /** Préférences douces des présents (une entrée par personne). */
  preferences?: { dislikes: readonly string[]; likes: readonly string[] }[];
}

/** Repas conservés de la semaine (verrouillés, déjà cuisinés…) : variété et restes. */
export interface PlannerFixedMeal {
  mealId: Uuid;
  date: IsoDate;
  slot: MealSlot;
  kind: MealKind;
  recipeId: Uuid | null;
}

export interface ExpiringItem {
  pantryItemId: Uuid;
  label: string;
  /** Clé d'ingrédient du produit (comparée aux clés des recettes). */
  key: string;
  expiryDate: IsoDate | null;
}

export interface HeuristicInput {
  today: IsoDate;
  recipes: PlannerRecipe[];
  slots: PlannerSlot[];
  fixed?: PlannerFixedMeal[];
  /** Dernière date d'utilisation connue par recette (historique des semaines précédentes). */
  recentUse?: Record<Uuid, IsoDate>;
  /** Budget encore disponible pour les repas à remplir (centimes), null = pas de budget. */
  budgetRemainingCents?: number | null;
  expiring?: ExpiringItem[];
  plannedLeftovers?: boolean;
  /** Recettes à ne pas proposer (ex. recette actuelle d'un repas à changer). */
  excludeRecipeIds?: Uuid[];
  /** Mode économies : coût par portion bas et promotions fortement favorisés. */
  economy?: boolean;
  /**
   * Régénération : graine de variation (0 = aucune) et recette actuelle de chaque repas.
   * La même recette au même repas est pénalisée et une petite variation déterministe départage
   * les recettes proches, pour qu'un nouveau clic propose un autre menu.
   */
  variationSeed?: number;
  previousRecipeByMeal?: Record<Uuid, Uuid>;
}

/** Variation déterministe dans [0, 1) pour (graine, recette, repas). */
function variationOf(seed: number, recipeId: string, mealId: string): number {
  let h = 2166136261 ^ seed;
  for (const c of `${recipeId}|${mealId}`) {
    h ^= c.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10_000) / 10_000;
}

/** Pénalité pour reproposer la recette actuelle d'un repas lors d'une régénération. */
const SAME_MEAL_PENALTY = 3;
/** Amplitude de la variation entre recettes de score proche. */
const VARIATION_AMPLITUDE = 2.5;

export interface HeuristicAssignment {
  mealId: Uuid;
  kind: MealKind;
  recipeId: Uuid | null;
  leftoversOfMealId: Uuid | null;
  note: string | null;
  /** Score de la recette retenue (diagnostic, tests). */
  score: number | null;
  /** Articles du placard utilisés. */
  usesPantryItemIds: Uuid[];
}

export interface HeuristicResult {
  assignments: HeuristicAssignment[];
  notes: string;
  stats: {
    filled: number;
    leftovers: number;
    unfilled: number;
    free: number;
    expiringUsed: number;
    estimatedCostCents: number | null;
    /** Recettes retenues qui profitent des promotions, et économie totale (centimes). */
    promoRecipes: number;
    promoSavingsCents: number;
  };
}

export const WEIGHTS = {
  frequency: { often: 3, sometimes: 1.5, rarely: 0, unknown: 1 } as Record<RecipeFrequency | 'unknown', number>,
  favorite: 2,
  /** × (note moyenne − 2,5). */
  rating: 1.2,
  /** Bonus maximal d'ancienneté (atteint à 60 jours). */
  staleness: 2,
  stalenessDays: 60,
  neverCooked: 1,
  /** Pénalité si cuisinée/planifiée il y a moins de `recentDays` jours. */
  recent: 4,
  recentDays: 10,
  timeOk: 1,
  timeRushedBonus: 1.5,
  timeOver: 2,
  costOk: 1,
  costOverMax: 3,
  expiring: 3,
  sameProtein: 1.5,
  proteinRepeat: 0.5,
  sameStyle: 1,
  /** Par présent qui n'aime pas un ingrédient du plat (plafonné à 2 personnes). */
  dislike: 2,
  /** Par présent qui adore un ingrédient du plat (plafonné à 2 personnes). */
  like: 0.75,
  /** Bonus promotion hors mode économies : 1 point par `promoLightPer` centimes économisés par portion, plafonné. */
  promoLightPer: 50,
  promoLightMax: 0.75,
  /** Mode économies : 1 point par `promoEconomyPer` centimes économisés par portion, plafonné. */
  promoEconomyPer: 20,
  promoEconomyMax: 4,
  /** Mode économies : × (1 − coût effectif / coût de référence), borné à ± economyCostMax. */
  economyCost: 6,
  economyCostMax: 5,
  /** Mode économies : coût inconnu. */
  economyUnknownCost: 1,
} as const;

export const MAX_LEFTOVERS_PER_WEEK = 3;

const NBSP = '\u00a0';

const PROTEINS: DietFlag[] = ['porc', 'boeuf', 'volaille', 'agneau', 'poisson', 'fruits_de_mer'];
/** Mots-clés de « style » pour éviter deux plats semblables d'affilée. */
const STYLE_TAGS = ['pâtes', 'pates', 'riz', 'gratin', 'pizza', 'soupe', 'salade', 'tarte', 'quiche', 'burger', 'curry', 'friture', 'four', 'mijoté', 'wok', 'crêpes'];
const LEFTOVER_FRIENDLY = ['batch cooking', 'batch', 'plat unique', 'mijoté', 'gratin', 'four', 'restes', 'hiver', 'familial'];

/** Le type de plat convient-il au créneau ? */
export function suitsSlot(r: Pick<PlannerRecipe, 'course' | 'mealSlots'>, slot: MealSlot): boolean {
  const slots = r.mealSlots.length ? r.mealSlots : (['lunch', 'dinner'] as MealSlot[]);
  if (slot === 'breakfast') return r.course === 'breakfast' || slots.includes('breakfast');
  if (!['main', 'soup', 'salad'].includes(r.course)) return false;
  return slots.includes(slot);
}

export function eligible(r: PlannerRecipe, s: PlannerSlot): boolean {
  return suitsSlot(r, s.slot) && isCompatible(r, { allergens: s.exclusions.allergens, flags: s.exclusions.flags });
}

function proteinsOf(r: PlannerRecipe): DietFlag[] {
  return r.dietFlags.filter((f) => PROTEINS.includes(f));
}

function stylesOf(r: PlannerRecipe): string[] {
  const words = [...r.tags.map((t) => t.toLocaleLowerCase('fr-FR')), r.course === 'soup' ? 'soupe' : '', r.course === 'salad' ? 'salade' : ''];
  return [...new Set(words.filter((w) => STYLE_TAGS.includes(w)))];
}

function ord(date: IsoDate, slot: MealSlot): string {
  return `${date}#${MEAL_SLOT_ORDER[slot]}`;
}

interface ScoreState {
  /** Recettes des repas voisins (précédent, même jour) pour la variété. */
  neighbours: PlannerRecipe[];
  /** Nombre d'utilisations de chaque protéine dans la semaine. */
  proteinCount: Map<string, number>;
  /** Coût cible par portion (centimes), null sans budget. */
  targetPerServingCents: number | null;
  /** Articles du placard encore disponibles. */
  expiring: ExpiringItem[];
  lastUse: (recipeId: Uuid) => IsoDate | null;
  /** Mode économies : coût par portion de référence (médiane des recettes, promotions déduites). */
  economy?: { referenceCostCents: number } | null;
}

export interface ScoreDetail {
  score: number;
  expiringUsed: ExpiringItem[];
}

/** Score d'une recette pour un repas (plus haut = meilleur). Exporté pour les tests. */
export function scoreRecipe(r: PlannerRecipe, s: PlannerSlot, st: ScoreState): ScoreDetail {
  let score = WEIGHTS.frequency[r.frequency ?? 'unknown'];
  if (r.isFavorite) score += WEIGHTS.favorite;
  if (r.avgRating != null) score += (r.avgRating - 2.5) * WEIGHTS.rating;

  // Ancienneté / récence
  const last = st.lastUse(r.id);
  if (!last) score += WEIGHTS.neverCooked;
  else {
    const days = daysBetween(last, s.date);
    if (days >= 0) {
      score += (Math.min(days, WEIGHTS.stalenessDays) / WEIGHTS.stalenessDays) * WEIGHTS.staleness;
      if (days < WEIGHTS.recentDays) score -= WEIGHTS.recent * (1 - days / WEIGHTS.recentDays) + 1;
    }
  }

  // Temps
  if (r.totalMinutes != null && s.maxMinutes != null && s.maxMinutes > 0) {
    if (r.totalMinutes <= s.maxMinutes) {
      score += WEIGHTS.timeOk;
      if (s.rushed) score += WEIGHTS.timeRushedBonus * (1 - r.totalMinutes / s.maxMinutes);
    } else {
      score -= Math.min(6, WEIGHTS.timeOver + (3 * (r.totalMinutes - s.maxMinutes)) / s.maxMinutes);
    }
  }

  // Coût
  if (st.targetPerServingCents != null && r.costPerServingCents != null && st.targetPerServingCents > 0) {
    if (r.costPerServingCents <= st.targetPerServingCents) score += WEIGHTS.costOk;
    else score -= Math.min(WEIGHTS.costOverMax, (r.costPerServingCents / st.targetPerServingCents - 1) * 3);
  }

  // Promotions de la semaine (léger bonus, fort en mode économies) et coût effectif
  const promoSave = Math.max(0, r.promoSavingsPerServingCents ?? 0);
  if (promoSave > 0) {
    score += st.economy
      ? Math.min(WEIGHTS.promoEconomyMax, promoSave / WEIGHTS.promoEconomyPer)
      : Math.min(WEIGHTS.promoLightMax, promoSave / WEIGHTS.promoLightPer);
  }
  if (st.economy) {
    const eff = effectiveCostPerServing(r);
    if (eff == null) score -= WEIGHTS.economyUnknownCost;
    else if (st.economy.referenceCostCents > 0) {
      const x = (1 - eff / st.economy.referenceCostCents) * WEIGHTS.economyCost;
      score += Math.max(-WEIGHTS.economyCostMax, Math.min(WEIGHTS.economyCostMax, x));
    }
  }

  // Placard : produits à consommer avant la date du repas
  const used = st.expiring.filter((e) => (e.expiryDate == null || s.date <= e.expiryDate) && r.ingredientKeys.some((k) => keysMatch(k, e.key)));
  score += Math.min(2, used.length) * WEIGHTS.expiring;

  // Préférences douces des présents
  if (s.preferences?.length) {
    const subject = { title: r.title, ingredientKeys: r.ingredientKeys };
    const dis = s.preferences.filter((p) => dislikeHits(p.dislikes, subject).length > 0).length;
    const lik = s.preferences.filter((p) => dislikeHits(p.likes, subject).length > 0).length;
    score -= Math.min(2, dis) * WEIGHTS.dislike;
    score += Math.min(2, lik) * WEIGHTS.like;
  }

  // Variété
  const prot = proteinsOf(r);
  const styles = stylesOf(r);
  for (const n of st.neighbours) {
    if (proteinsOf(n).some((p) => prot.includes(p))) score -= WEIGHTS.sameProtein;
    const shared = stylesOf(n).filter((x) => styles.includes(x)).length;
    score -= Math.min(2, shared) * WEIGHTS.sameStyle;
  }
  for (const p of prot) score -= (st.proteinCount.get(p) ?? 0) * WEIGHTS.proteinRepeat;

  return { score: Math.round(score * 1000) / 1000, expiringUsed: used };
}

/** Coût par portion promotions déduites (centimes), null si inconnu. */
export function effectiveCostPerServing(r: Pick<PlannerRecipe, 'costPerServingCents' | 'promoSavingsPerServingCents'>): number | null {
  if (r.costPerServingCents == null) return null;
  return Math.max(0, r.costPerServingCents - Math.max(0, r.promoSavingsPerServingCents ?? 0));
}

/** Coût de référence du mode économies : médiane des coûts effectifs connus (déterministe). */
export function economyReferenceCost(recipes: readonly PlannerRecipe[]): number | null {
  const costs = recipes
    .map(effectiveCostPerServing)
    .filter((c): c is number => c != null && c > 0)
    .sort((a, b) => a - b);
  if (!costs.length) return null;
  const mid = Math.floor(costs.length / 2);
  return costs.length % 2 ? costs[mid] : Math.round((costs[mid - 1] + costs[mid]) / 2);
}

/** Correspondance de clés d'ingrédients : égalité, ou tous les mots de l'une dans l'autre. */
export function keysMatch(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const wa = a.split(' ').filter((w) => w.length > 2);
  const wb = b.split(' ').filter((w) => w.length > 2);
  if (!wa.length || !wb.length) return false;
  const [short, long] = wa.length <= wb.length ? [wa, wb] : [wb, wa];
  return short.every((w) => long.includes(w));
}

function leftoverFriendly(r: PlannerRecipe): boolean {
  if (!['main', 'soup'].includes(r.course)) return false;
  // Poisson et fruits de mer se gardent mal : pas de restes prévus.
  if (r.dietFlags.includes('poisson') || r.dietFlags.includes('fruits_de_mer')) return false;
  const tags = r.tags.map((t) => t.toLocaleLowerCase('fr-FR'));
  if (tags.includes('rapide') && (r.totalMinutes ?? 0) < 30) return false;
  return tags.some((t) => LEFTOVER_FRIENDLY.includes(t)) || (r.totalMinutes ?? 0) >= 40;
}

function compareTie(a: PlannerRecipe, b: PlannerRecipe): number {
  return a.title.localeCompare(b.title, 'fr', { sensitivity: 'base' }) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

function dayLabel(date: IsoDate): string {
  return dayNameFr(date);
}

/** Planification heuristique d'une semaine (ou de quelques repas). Déterministe. */
export function planWeekHeuristic(input: HeuristicInput): HeuristicResult {
  const recipes = [...input.recipes].sort(compareTie);
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const exclude = new Set(input.excludeRecipeIds ?? []);
  const fixed = [...(input.fixed ?? [])];
  const slots = [...input.slots].sort((a, b) => ord(a.date, a.slot).localeCompare(ord(b.date, b.slot)));

  // État de la semaine : repas conservés + affectations au fil de l'eau.
  type Placed = { mealId: Uuid; date: IsoDate; slot: MealSlot; kind: MealKind; recipeId: Uuid | null };
  const placed: Placed[] = fixed.map((f) => ({ ...f }));
  const used = new Set<Uuid>(fixed.filter((f) => f.kind === 'recipe' && f.recipeId).map((f) => f.recipeId as Uuid));
  const proteinCount = new Map<string, number>();
  for (const id of used) for (const p of byId.get(id) ? proteinsOf(byId.get(id) as PlannerRecipe) : []) proteinCount.set(p, (proteinCount.get(p) ?? 0) + 1);
  let expiring = [...(input.expiring ?? [])];
  const expiringUsedIds = new Set<Uuid>();
  let budgetLeft = input.budgetRemainingCents ?? null;
  let servingsLeft = slots.reduce((s, x) => s + (x.presentCount > 0 ? Math.max(1, x.servings) : 0), 0);
  const recentUse = input.recentUse ?? {};
  const lastUse = (id: Uuid): IsoDate | null => {
    const r = byId.get(id);
    const a = r?.lastCookedAt ?? null;
    const b = recentUse[id] ?? null;
    if (a && b) return a > b ? a : b;
    return a ?? b;
  };

  const assignments: HeuristicAssignment[] = [];
  let leftoversCount = placed.filter((p) => p.kind === 'leftovers').length;
  let costTotal = 0;
  let costKnown = false;
  let unfilled = 0;
  let free = 0;
  let promoSavings = 0;
  const promoRecipeIds = new Set<Uuid>();
  const economyRef = input.economy ? economyReferenceCost(recipes.filter((r) => !exclude.has(r.id) && ['main', 'soup', 'salad'].includes(r.course))) : null;
  const economy = input.economy ? { referenceCostCents: economyRef ?? 0 } : null;
  const hasBreakfastRecipes = recipes.some((r) => suitsSlot(r, 'breakfast') && !exclude.has(r.id));

  const neighboursOf = (date: IsoDate, slot: MealSlot): PlannerRecipe[] => {
    const key = ord(date, slot);
    const sorted = placed.filter((p) => p.kind === 'recipe' && p.recipeId && byId.has(p.recipeId)).sort((a, b) => ord(a.date, a.slot).localeCompare(ord(b.date, b.slot)));
    const before = sorted.filter((p) => ord(p.date, p.slot) < key);
    const prev = before[before.length - 1];
    const sameDay = sorted.filter((p) => p.date === date && p.slot !== slot);
    const ids = new Set<Uuid>([...(prev ? [prev.recipeId as Uuid] : []), ...sameDay.map((p) => p.recipeId as Uuid)]);
    return [...ids].map((id) => byId.get(id) as PlannerRecipe);
  };

  for (const s of slots) {
    const servings = Math.max(1, s.servings);
    if (s.presentCount <= 0) {
      assignments.push({ mealId: s.mealId, kind: 'free', recipeId: null, leftoversOfMealId: null, note: 'Personne à la maison.', score: null, usesPantryItemIds: [] });
      placed.push({ mealId: s.mealId, date: s.date, slot: s.slot, kind: 'free', recipeId: null });
      free++;
      continue;
    }

    // Restes : le midi du lendemain d'un dîner copieux.
    if (input.plannedLeftovers && s.slot === 'lunch' && leftoversCount < MAX_LEFTOVERS_PER_WEEK) {
      const prevDate = addDays(s.date, -1);
      const dinner = placed.find((p) => p.date === prevDate && p.slot === 'dinner' && p.kind === 'recipe' && p.recipeId);
      const prevLunch = placed.find((p) => p.date === prevDate && p.slot === 'lunch');
      const src = dinner?.recipeId ? byId.get(dinner.recipeId) : undefined;
      if (dinner && src && leftoverFriendly(src) && prevLunch?.kind !== 'leftovers' && isCompatible(src, { allergens: s.exclusions.allergens, flags: s.exclusions.flags })) {
        const note = `Restes du dîner de ${dayLabel(prevDate)} (${src.title}).`;
        assignments.push({ mealId: s.mealId, kind: 'leftovers', recipeId: null, leftoversOfMealId: dinner.mealId, note, score: null, usesPantryItemIds: [] });
        placed.push({ mealId: s.mealId, date: s.date, slot: s.slot, kind: 'leftovers', recipeId: null });
        leftoversCount++;
        if (src.costPerServingCents != null) {
          costTotal += src.costPerServingCents * servings;
          costKnown = true;
          if (budgetLeft != null) budgetLeft -= src.costPerServingCents * servings;
        }
        servingsLeft -= servings;
        continue;
      }
    }

    if (s.slot === 'breakfast' && !hasBreakfastRecipes) {
      assignments.push({ mealId: s.mealId, kind: 'free', recipeId: null, leftoversOfMealId: null, note: null, score: null, usesPantryItemIds: [] });
      placed.push({ mealId: s.mealId, date: s.date, slot: s.slot, kind: 'free', recipeId: null });
      free++;
      servingsLeft -= servings;
      continue;
    }

    const target = budgetLeft != null && servingsLeft > 0 ? Math.max(1, budgetLeft) / servingsLeft : null;
    const state: ScoreState = { neighbours: neighboursOf(s.date, s.slot), proteinCount, targetPerServingCents: target, expiring, lastUse, economy };
    let best: { r: PlannerRecipe; d: ScoreDetail } | null = null;
    for (const r of recipes) {
      if (used.has(r.id) || exclude.has(r.id) || !eligible(r, s)) continue;
      const d = scoreRecipe(r, s, state);
      if (input.variationSeed) {
        if (input.previousRecipeByMeal?.[s.mealId] === r.id) d.score -= SAME_MEAL_PENALTY;
        d.score += variationOf(input.variationSeed, r.id, s.mealId) * VARIATION_AMPLITUDE;
      }
      if (!best || d.score > best.d.score) best = { r, d };
    }

    if (!best) {
      const exhausted = recipes.some((r) => !exclude.has(r.id) && eligible(r, s));
      assignments.push({
        mealId: s.mealId,
        kind: 'recipe',
        recipeId: null,
        leftoversOfMealId: null,
        note: exhausted
          ? `Toutes vos recettes adaptées sont déjà au menu cette semaine${NBSP}: ajoutez une recette ou demandez une idée à l’assistant.`
          : `Aucune de vos recettes ne convient aux présents (allergies, régimes)${NBSP}: ajoutez une recette adaptée.`,
        score: null,
        usesPantryItemIds: [],
      });
      placed.push({ mealId: s.mealId, date: s.date, slot: s.slot, kind: 'recipe', recipeId: null });
      unfilled++;
      servingsLeft -= servings;
      continue;
    }

    const { r, d } = best;
    used.add(r.id);
    for (const p of proteinsOf(r)) proteinCount.set(p, (proteinCount.get(p) ?? 0) + 1);
    const usedItems = d.expiringUsed.slice(0, 2);
    for (const e of usedItems) expiringUsedIds.add(e.pantryItemId);
    expiring = expiring.filter((e) => !usedItems.some((u) => u.pantryItemId === e.pantryItemId));
    const noteParts: string[] = [];
    if (usedItems.length) noteParts.push(`Utilise ${usedItems.map((e) => e.label.toLocaleLowerCase('fr-FR')).join(' et ')} à consommer rapidement.`);
    if (s.rushed && r.totalMinutes != null && s.maxMinutes != null && r.totalMinutes <= s.maxMinutes) {
      noteParts.push(`Plat rapide${NBSP}: le ${dayLabel(s.date)} ${SLOT_LABELS_FR[s.slot]}, le repas est souvent sauté.`);
    }
    const save = Math.max(0, r.promoSavingsPerServingCents ?? 0) * servings;
    if (save >= 1) {
      promoSavings += save;
      promoRecipeIds.add(r.id);
      if (r.promoItems?.length) {
        noteParts.push(`En promotion cette semaine${NBSP}: ${r.promoItems.slice(0, 3).map((x) => x.toLocaleLowerCase('fr-FR')).join(', ')} (−${formatEurosFr(save)}).`);
      }
    }
    assignments.push({
      mealId: s.mealId,
      kind: 'recipe',
      recipeId: r.id,
      leftoversOfMealId: null,
      note: noteParts.length ? noteParts.join(' ') : null,
      score: d.score,
      usesPantryItemIds: usedItems.map((e) => e.pantryItemId),
    });
    placed.push({ mealId: s.mealId, date: s.date, slot: s.slot, kind: 'recipe', recipeId: r.id });
    if (r.costPerServingCents != null) {
      const c = r.costPerServingCents * servings;
      costTotal += c;
      costKnown = true;
      if (budgetLeft != null) budgetLeft -= c;
    }
    servingsLeft -= servings;
  }

  const filled = assignments.filter((a) => a.kind === 'recipe' && a.recipeId).length;
  const stats = {
    filled,
    leftovers: assignments.filter((a) => a.kind === 'leftovers').length,
    unfilled,
    free,
    expiringUsed: expiringUsedIds.size,
    estimatedCostCents: costKnown ? Math.round(costTotal) : null,
    promoRecipes: promoRecipeIds.size,
    promoSavingsCents: Math.round(promoSavings),
  };
  return { assignments, notes: heuristicNotes(stats, input, recipes.length), stats };
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n > 1 ? many : one}`;
}

/** Explication française du menu heuristique. */
export function heuristicNotes(stats: HeuristicResult['stats'], input: HeuristicInput, recipeCount: number): string {
  const parts: string[] = [];
  if (!recipeCount) {
    return `Aucune recette enregistrée${NBSP}: ajoutez vos recettes (ou le pack de démarrage) pour que le menu se remplisse automatiquement.`;
  }
  parts.push(
    input.economy
      ? `Mode économies${NBSP}: ${plural(stats.filled, 'repas planifié', 'repas planifiés')} parmi vos ${plural(recipeCount, 'recette', 'recettes')}, en privilégiant les plats les moins chers par portion et ceux qui profitent des promotions de la semaine, sans répéter une recette ni oublier vos préférences.`
      : `${plural(stats.filled, 'repas planifié', 'repas planifiés')} parmi vos ${plural(recipeCount, 'recette', 'recettes')}${NBSP}: priorité aux plats souvent faits, favoris et bien notés, en évitant ceux cuisinés ces 10 derniers jours et sans répéter une recette dans la semaine.`,
  );
  if (input.slots.some((s) => s.maxMinutes != null)) parts.push('Les plats longs sont réservés aux jours où vous avez le temps.');
  if (input.slots.some((s) => s.rushed)) {
    const days = [...new Set(input.slots.filter((s) => s.rushed).map((s) => isoWeekday(s.date)))].sort();
    const names = days.map((d) => ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'][d - 1]);
    parts.push(`Plats rapides privilégiés le ${names.join(', le ')} (repas souvent sautés ces jours-là).`);
  }
  if (stats.expiringUsed) parts.push(`${plural(stats.expiringUsed, 'produit du placard à consommer vite est utilisé', 'produits du placard à consommer vite sont utilisés')}.`);
  if (stats.leftovers) parts.push(`${plural(stats.leftovers, 'repas de restes prévu', 'repas de restes prévus')} (cuisiner un peu plus la veille au soir).`);
  if (stats.unfilled) parts.push(`${plural(stats.unfilled, 'repas reste', 'repas restent')} à planifier${NBSP}: aucune recette compatible disponible.`);
  if (stats.estimatedCostCents != null) {
    const budget = input.budgetRemainingCents;
    parts.push(
      budget != null
        ? `Coût estimé des repas proposés${NBSP}: ${formatEurosFr(stats.estimatedCostCents)} pour ${formatEurosFr(Math.max(0, budget))} de budget disponible.`
        : `Coût estimé des repas proposés${NBSP}: ${formatEurosFr(stats.estimatedCostCents)}.`,
    );
  }
  return parts.join(' ');
}
