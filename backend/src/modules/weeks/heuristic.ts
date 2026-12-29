import type { AllergenCode, DietFlag, IsoDate, MealKind, MealSlot, RecipeCourse, RecipeFrequency, Uuid } from '@shared/api-types';
import { formatEurosFr } from '../../domain/budget';
import { MEAL_SLOT_ORDER } from '../../domain/reference';
import { addDays, dayNameFr, daysBetween, isoWeekday, SLOT_LABELS_FR } from '../../lib/dates';
import { isCompatible } from '../recipes/ingredients';
import { dislikeHits } from './attendance';
import {
  applicableConstraints,
  constraintMatches,
  DISHES,
  inScope,
  isTimeConstraint,
  recipesPhrase,
  resolveSlotRules,
  satisfiesRules,
  type PlanConstraint,
  type SlotRules,
} from './constraints';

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
 *
 * Consignes (`constraints`, constraints.ts) appliquées comme des RÈGLES, sans jamais passer outre
 * les allergies et régimes des présents :
 *   - interdiction (« pas de porc ») : recettes exclues ;
 *   - exigence (« viande à chaque repas », repas désignés pour « poisson le vendredi » ou « poulet
 *     deux fois ») : candidats filtrés ; s'il n'en reste aucun, en dernier recours une recette déjà
 *     au menu revient (la moins utilisée puis la moins récente, jamais deux jours de suite), sinon des
 *     restes de la veille, sinon l'exigence la moins prioritaire est relâchée — toujours expliqué ;
 *   - temps (« rapide le soir »), espacement (« pas de pâtes deux jours de suite »), limite
 *     (« pas plus de deux fois du porc ») : filtres levés seulement s'ils vident la liste ;
 *   - préférence / à éviter : bonus / malus ; repas à l'extérieur ou libre imposés ;
 *   - plat demandé absent des recettes (« raclette samedi soir ») : noté tel quel (titre).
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
  /** Prénoms des présents (consignes « pour Margaux »). */
  presentNames?: readonly string[];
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
  /** Consignes structurées (parseInstructions) : règles du menu. */
  constraints?: readonly PlanConstraint[];
  /** Nombre maximal de repas « restes » (défaut MAX_LEFTOVERS_PER_WEEK). */
  maxLeftovers?: number;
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
  /** Plat demandé par une consigne mais absent des recettes (« Raclette ») : titre affiché. */
  titleOverride?: string | null;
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
    /** Repas où une recette déjà au menu revient (consigne impossible autrement). */
    repeated?: number;
    /** Repas où une consigne n'a pas pu être tenue. */
    relaxed?: number;
    /** Plats notés tels quels (pas de recette correspondante). */
    customDishes?: number;
  };
  /** Explications liées aux consignes (aussi incluses dans `notes`). */
  constraintNotes?: string[];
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
  /** Consigne « plus de … » / « plutôt … » satisfaite (plafonné à 2 consignes). */
  preferInstruction: 2.5,
  /** Consigne « moins de … » / « éviter … » (plafonné à 2 consignes). */
  avoidInstruction: 4,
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

/** Répartit `k` repas parmi `list` (ordre chronologique), régulièrement espacés. */
function spread<T>(list: readonly T[], k: number): T[] {
  if (k <= 0 || !list.length) return [];
  if (k >= list.length) return [...list];
  const out: T[] = [];
  for (let i = 0; i < k; i++) {
    const idx = Math.min(list.length - 1, Math.max(0, Math.round(((i + 0.5) * list.length) / k - 0.5)));
    if (!out.includes(list[idx])) out.push(list[idx]);
  }
  for (const x of list) if (out.length < k && !out.includes(x)) out.push(x);
  return out;
}

function isCountConstraint(c: PlanConstraint): boolean {
  return c.mode === 'require' && (c.quantity.type === 'atLeast' || c.quantity.type === 'perDay') && !isTimeConstraint(c) && !c.targets.some((t) => t.kind === 'out' || t.kind === 'free' || t.kind === 'leftovers');
}

function capFirstFr(s: string): string {
  return s ? s.charAt(0).toLocaleUpperCase('fr-FR') + s.slice(1) : s;
}

function quote(s: string): string {
  return `«${NBSP}${s}${NBSP}»`;
}

/** Planification heuristique d'une semaine (ou de quelques repas). Déterministe. */
export function planWeekHeuristic(input: HeuristicInput): HeuristicResult {
  const recipes = [...input.recipes].sort(compareTie);
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const exclude = new Set(input.excludeRecipeIds ?? []);
  const fixed = [...(input.fixed ?? [])];
  const slots = [...input.slots].sort((a, b) => ord(a.date, a.slot).localeCompare(ord(b.date, b.slot)));
  const cons = [...(input.constraints ?? [])];
  const maxLeftovers = Math.max(0, input.maxLeftovers ?? MAX_LEFTOVERS_PER_WEEK);

  // État de la semaine : repas conservés + affectations au fil de l'eau.
  type Placed = { mealId: Uuid; date: IsoDate; slot: MealSlot; kind: MealKind; recipeId: Uuid | null; leftoversOf?: Uuid | null };
  const placed: Placed[] = fixed.map((f) => ({ ...f }));
  const used = new Set<Uuid>(fixed.filter((f) => f.kind === 'recipe' && f.recipeId).map((f) => f.recipeId as Uuid));
  const proteinCount = new Map<string, number>();
  for (const id of used) for (const p of byId.get(id) ? proteinsOf(byId.get(id) as PlannerRecipe) : []) proteinCount.set(p, (proteinCount.get(p) ?? 0) + 1);
  /** Jours où chaque recette est mangée (repas + restes) et nombre d'utilisations. */
  const eaten = new Map<Uuid, IsoDate[]>();
  const eat = (id: Uuid, date: IsoDate) => eaten.set(id, [...(eaten.get(id) ?? []), date]);
  for (const f of fixed) if (f.kind === 'recipe' && f.recipeId) eat(f.recipeId, f.date);
  const eatenNear = (id: Uuid, date: IsoDate) => (eaten.get(id) ?? []).some((d) => Math.abs(daysBetween(d, date)) <= 1);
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

  // --- Consignes : quantités (« poisson le vendredi », « poulet deux fois »), limites, suivi ---
  const scOf = (s: { date: IsoDate; slot: MealSlot; presentNames?: readonly string[] }) => ({ date: s.date, slot: s.slot, presentNames: s.presentNames });
  const fillable = (s: PlannerSlot) => s.presentCount > 0 && (s.slot !== 'breakfast' || hasBreakfastRecipes);
  const countCons = cons.filter(isCountConstraint);
  const limitCons = cons.filter((c) => c.mode === 'limit');
  /** Repas déjà conformes par contrainte de quantité (dates). */
  const satisfiedDates = new Map<string, IsoDate[]>();
  const limitHits = new Map<string, number>();
  const recordMatch = (r: PlannerRecipe, at: { date: IsoDate; slot: MealSlot; presentNames?: readonly string[] }) => {
    for (const c of countCons) if (inScope(c, scOf(at)) && constraintMatches(c, r)) satisfiedDates.set(c.id, [...(satisfiedDates.get(c.id) ?? []), at.date]);
    for (const c of limitCons) if (inScope(c, scOf(at)) && constraintMatches(c, r)) limitHits.set(c.id, (limitHits.get(c.id) ?? 0) + 1);
  };
  for (const f of fixed) {
    const r = f.kind === 'recipe' && f.recipeId ? byId.get(f.recipeId) : undefined;
    if (r) recordMatch(r, f);
  }
  const isSatisfied = (c: PlanConstraint, date: IsoDate): boolean => {
    const got = satisfiedDates.get(c.id) ?? [];
    if (c.quantity.type === 'perDay') return got.includes(date);
    return c.quantity.type === 'atLeast' && got.length >= c.quantity.n;
  };
  // Repas désignés pour chaque exigence de quantité, répartis dans la semaine (le dîner pour « le vendredi »).
  const designated = new Map<Uuid, PlanConstraint[]>();
  const designate = (mealId: Uuid, c: PlanConstraint) => designated.set(mealId, [...(designated.get(mealId) ?? []), c]);
  for (const c of countCons) {
    const scope = slots.filter((s) => fillable(s) && inScope(c, scOf(s)));
    if (c.quantity.type === 'atLeast') {
      const need = c.quantity.n - (satisfiedDates.get(c.id)?.length ?? 0);
      for (const s of spread(scope, need)) designate(s.mealId, c);
    } else {
      for (const date of [...new Set(scope.map((s) => s.date))]) {
        if (isSatisfied(c, date)) continue;
        const day = scope.filter((s) => s.date === date);
        const pick = day.find((s) => s.slot === 'dinner') ?? day.find((s) => s.slot === 'lunch') ?? day[0];
        if (pick) designate(pick.mealId, c);
      }
    }
  }
  /** Reporte une exigence non tenue sur le repas suivant du créneau (même jour pour « par jour »). */
  const carryForward = (c: PlanConstraint, from: PlannerSlot): boolean => {
    const idx = slots.indexOf(from);
    const next = slots.slice(idx + 1).find((s) => fillable(s) && inScope(c, scOf(s)) && (c.quantity.type !== 'perDay' || s.date === from.date) && !(designated.get(s.mealId) ?? []).includes(c));
    if (!next) return false;
    designate(next.mealId, c);
    return true;
  };

  // Suivi pour les explications.
  const activeMeals = new Map<string, number>();
  const repeatedBy = new Map<string, Set<Uuid>>();
  const repeatMeals = new Map<string, number>();
  const leftoversBy = new Map<string, number>();
  const relaxedBy = new Map<string, number>();
  const shortfall = new Set<string>();
  const droppedPairs = new Map<string, { c: PlanConstraint; by: PlanConstraint; n: number }>();
  const timeRelaxed = new Map<string, number>();
  const spacingRelaxed = new Map<string, number>();
  const limitRelaxed = new Map<string, number>();
  const customDishes: string[] = [];
  let repeated = 0;
  let relaxedMeals = 0;
  const consById = new Map(cons.map((c) => [c.id, c]));
  const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);

  const neighboursOf = (date: IsoDate, slot: MealSlot): PlannerRecipe[] => {
    const key = ord(date, slot);
    const sorted = placed.filter((p) => p.kind === 'recipe' && p.recipeId && byId.has(p.recipeId)).sort((a, b) => ord(a.date, a.slot).localeCompare(ord(b.date, b.slot)));
    const before = sorted.filter((p) => ord(p.date, p.slot) < key);
    const prev = before[before.length - 1];
    const sameDay = sorted.filter((p) => p.date === date && p.slot !== slot);
    const ids = new Set<Uuid>([...(prev ? [prev.recipeId as Uuid] : []), ...sameDay.map((p) => p.recipeId as Uuid)]);
    return [...ids].map((id) => byId.get(id) as PlannerRecipe);
  };
  /** Une recette correspondant à `c` est-elle prévue la veille, le jour même ou le lendemain ? */
  const spacingHit = (c: PlanConstraint, date: IsoDate) =>
    placed.some((p) => {
      const id = p.kind === 'recipe' ? p.recipeId : p.kind === 'leftovers' ? (p.leftoversOf ?? null) : null;
      const r = id ? byId.get(id) : undefined;
      return !!r && Math.abs(daysBetween(p.date, date)) <= 1 && constraintMatches(c, r);
    });

  /**
   * Besoins des repas suivants (exigences « chaque repas », temps, repas désignés) : une recette
   * rare qui satisfait l'exigence d'un repas à venir lui est réservée (« poisson le vendredi » :
   * le dernier poisson n'est pas servi mardi).
   */
  const futureNeeds = (idx: number): { id: string; match: (r: PlannerRecipe) => boolean; demand: number }[] => {
    if (!cons.length) return [];
    const needs = new Map<string, { id: string; match: (r: PlannerRecipe) => boolean; demand: number }>();
    for (const f of slots.slice(idx + 1)) {
      if (!fillable(f)) continue;
      const app = applicableConstraints(cons, scOf(f)).filter((c) => c.mode === 'require' && c.quantity.type === 'each');
      const des = (designated.get(f.mealId) ?? []).filter((c) => !isSatisfied(c, f.date));
      for (const c of [...app, ...des]) {
        if (c.targets.some((t) => t.kind === 'out' || t.kind === 'free' || t.kind === 'leftovers')) continue;
        const cur = needs.get(c.id);
        if (cur) {
          cur.demand++;
          continue;
        }
        const max = isTimeConstraint(c) ? Math.min(...c.targets.map((t) => (t.kind === 'quick' ? t.maxMinutes : Infinity))) : null;
        needs.set(c.id, { id: c.id, match: max != null ? (r) => r.totalMinutes != null && r.totalMinutes <= max : (r) => constraintMatches(c, r), demand: 1 });
      }
    }
    return [...needs.values()];
  };
  const reserve = (pool: PlannerRecipe[], idx: number, own: Set<string>): PlannerRecipe[] => {
    const needs = futureNeeds(idx).filter((n) => !own.has(n.id));
    if (!needs.length) return pool;
    const scarce = needs.filter((n) => recipes.filter((r) => !used.has(r.id) && !exclude.has(r.id) && (suitsSlot(r, 'lunch') || suitsSlot(r, 'dinner')) && n.match(r)).length <= n.demand);
    if (!scarce.length) return pool;
    const kept = pool.filter((r) => !scarce.some((n) => n.match(r)));
    return kept.length ? kept : pool;
  };

  const pushCost = (r: PlannerRecipe | undefined, servings: number) => {
    if (r?.costPerServingCents == null) return;
    const c = r.costPerServingCents * servings;
    costTotal += c;
    costKnown = true;
    if (budgetLeft != null) budgetLeft -= c;
  };

  for (const [slotIndex, s] of slots.entries()) {
    const servings = Math.max(1, s.servings);
    if (s.presentCount <= 0) {
      assignments.push({ mealId: s.mealId, kind: 'free', recipeId: null, leftoversOfMealId: null, note: 'Personne à la maison.', score: null, usesPantryItemIds: [] });
      placed.push({ mealId: s.mealId, date: s.date, slot: s.slot, kind: 'free', recipeId: null });
      free++;
      continue;
    }

    // Règles du repas : consignes qui s'appliquent + exigences de quantité désignées ici.
    const applicable = cons.length ? applicableConstraints(cons, scOf(s)) : [];
    const desig = (designated.get(s.mealId) ?? []).filter((c) => !isSatisfied(c, s.date));
    const rules: SlotRules = resolveSlotRules(applicable, desig);
    for (const d of rules.dropped) {
      const k = `${d.by.id}>${d.c.id}`;
      const cur = droppedPairs.get(k);
      droppedPairs.set(k, { c: d.c, by: d.by, n: (cur?.n ?? 0) + 1 });
    }
    const limitsReached = limitCons.filter((c) => inScope(c, scOf(s)) && (limitHits.get(c.id) ?? 0) >= (c.quantity.type === 'atMost' ? c.quantity.n : Infinity));
    const constrained = rules.require.length > 0 || rules.forbid.length > 0;
    const sourceOk = (src: PlannerRecipe, level: number) => satisfiesRules(src, rules, level) && isCompatible(src, { allergens: s.exclusions.allergens, flags: s.exclusions.flags });

    // Repas imposé (à l'extérieur, libre).
    if (rules.kind) {
      const label = rules.kind.by.label;
      assignments.push({
        mealId: s.mealId,
        kind: rules.kind.kind,
        recipeId: null,
        leftoversOfMealId: null,
        note: `D’après vos consignes (${quote(label)}).`,
        score: null,
        usesPantryItemIds: [],
      });
      placed.push({ mealId: s.mealId, date: s.date, slot: s.slot, kind: rules.kind.kind, recipeId: null });
      if (rules.kind.kind === 'free') free++;
      servingsLeft -= servings;
      continue;
    }

    // Restes : le midi du lendemain d'un dîner copieux.
    if (input.plannedLeftovers && s.slot === 'lunch' && leftoversCount < maxLeftovers) {
      const prevDate = addDays(s.date, -1);
      const dinner = placed.find((p) => p.date === prevDate && p.slot === 'dinner' && p.kind === 'recipe' && p.recipeId);
      const prevLunch = placed.find((p) => p.date === prevDate && p.slot === 'lunch');
      const src = dinner?.recipeId ? byId.get(dinner.recipeId) : undefined;
      if (dinner && src && leftoverFriendly(src) && prevLunch?.kind !== 'leftovers' && sourceOk(src, rules.require.length)) {
        const note = `Restes du dîner de ${dayLabel(prevDate)} (${src.title}).`;
        assignments.push({ mealId: s.mealId, kind: 'leftovers', recipeId: null, leftoversOfMealId: dinner.mealId, note, score: null, usesPantryItemIds: [] });
        placed.push({ mealId: s.mealId, date: s.date, slot: s.slot, kind: 'leftovers', recipeId: null, leftoversOf: src.id });
        eat(src.id, s.date);
        recordMatch(src, s);
        for (const c of rules.require) bump(activeMeals, c.id);
        leftoversCount++;
        pushCost(src, servings);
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

    // Plat demandé (« raclette samedi soir ») absent des recettes du foyer : noté tel quel.
    const top = rules.require[0];
    const dishDef = top && !top.negated && top.targets.length === 1 && top.targets[0].kind === 'dish' ? DISHES.find((d) => d.key === (top.targets[0] as { dish: string }).dish) : undefined;
    if (top && dishDef?.custom && !recipes.some((r) => !exclude.has(r.id) && suitsSlot(r, s.slot) && constraintMatches(top, r))) {
      const title = capFirstFr(dishDef.label);
      customDishes.push(dishDef.label);
      assignments.push({
        mealId: s.mealId,
        kind: 'recipe',
        recipeId: null,
        leftoversOfMealId: null,
        note: `D’après vos consignes (${quote(top.label)})${NBSP}: ajoutez la recette pour avoir ses ingrédients dans la liste de courses.`,
        score: null,
        usesPantryItemIds: [],
        titleOverride: title,
      });
      placed.push({ mealId: s.mealId, date: s.date, slot: s.slot, kind: 'recipe', recipeId: null });
      bump(activeMeals, top.id);
      servingsLeft -= servings;
      continue;
    }

    const target = budgetLeft != null && servingsLeft > 0 ? Math.max(1, budgetLeft) / servingsLeft : null;
    const sEff: PlannerSlot =
      rules.maxMinutes != null ? { ...s, maxMinutes: s.maxMinutes == null ? rules.maxMinutes : Math.min(s.maxMinutes, rules.maxMinutes) } : s;
    const state: ScoreState = { neighbours: neighboursOf(s.date, s.slot), proteinCount, targetPerServingCents: target, expiring, lastUse, economy };
    const softFilter = (pool: PlannerRecipe[]): PlannerRecipe[] => {
      let out = pool;
      if (rules.maxMinutes != null) {
        const f = out.filter((r) => r.totalMinutes != null && r.totalMinutes <= (rules.maxMinutes as number));
        if (f.length) out = f;
        else if (rules.timeBy) bump(timeRelaxed, rules.timeBy.id);
      }
      for (const c of rules.spacing) {
        const f = out.filter((r) => !(constraintMatches(c, r) && spacingHit(c, s.date)));
        if (f.length) out = f;
        else bump(spacingRelaxed, c.id);
      }
      for (const c of limitsReached) {
        const f = out.filter((r) => !constraintMatches(c, r));
        if (f.length) out = f;
      }
      return out;
    };
    const scored = (r: PlannerRecipe): ScoreDetail => {
      const d = scoreRecipe(r, sEff, state);
      if (input.variationSeed) {
        if (input.previousRecipeByMeal?.[s.mealId] === r.id) d.score -= SAME_MEAL_PENALTY;
        d.score += variationOf(input.variationSeed, r.id, s.mealId) * VARIATION_AMPLITUDE;
      }
      d.score += Math.min(2, rules.prefer.filter((c) => constraintMatches(c, r)).length) * WEIGHTS.preferInstruction;
      d.score -= Math.min(2, rules.avoid.filter((c) => constraintMatches(c, r)).length) * WEIGHTS.avoidInstruction;
      for (const c of limitsReached) if (constraintMatches(c, r)) d.score -= WEIGHTS.avoidInstruction;
      return d;
    };

    type Choice = { kind: 'recipe'; r: PlannerRecipe; d: ScoreDetail; repeat: boolean } | { kind: 'leftovers'; dinner: Placed; src: PlannerRecipe };
    let choice: Choice | null = null;
    let level = rules.require.length;
    for (; level >= 0; level--) {
      const ok = (r: PlannerRecipe) => eligible(r, s) && !exclude.has(r.id) && satisfiesRules(r, rules, level);
      const own = new Set([...rules.require.slice(0, level).map((c) => c.id), ...(rules.timeBy ? [rules.timeBy.id] : [])]);
      const unused = softFilter(reserve(recipes.filter((r) => !used.has(r.id) && ok(r)), slotIndex, own));
      if (unused.length) {
        let best: { r: PlannerRecipe; d: ScoreDetail } | null = null;
        for (const r of unused) {
          const d = scored(r);
          if (!best || d.score > best.d.score) best = { r, d };
        }
        if (best) {
          choice = { kind: 'recipe', ...best, repeat: false };
          break;
        }
      }
      if (!constrained) continue;
      // Dernier recours : une recette déjà au menu revient (la moins utilisée, la moins récente,
      // jamais la veille, le jour même ni le lendemain).
      const again = softFilter(recipes.filter((r) => used.has(r.id) && ok(r) && !eatenNear(r.id, s.date)));
      if (again.length) {
        const ranked = again
          .map((r) => {
            const dates = eaten.get(r.id) ?? [];
            return { r, d: scored(r), uses: dates.length, last: dates.length ? [...dates].sort().at(-1) as IsoDate : '' };
          })
          .sort((a, b) => a.uses - b.uses || a.last.localeCompare(b.last) || b.d.score - a.d.score || compareTie(a.r, b.r));
        choice = { kind: 'recipe', r: ranked[0].r, d: ranked[0].d, repeat: true };
        break;
      }
      // … ou les restes du dîner de la veille.
      if (s.slot === 'lunch' && leftoversCount < MAX_LEFTOVERS_PER_WEEK) {
        const prevDate = addDays(s.date, -1);
        const dinner = placed.find((p) => p.date === prevDate && p.slot === 'dinner' && p.kind === 'recipe' && p.recipeId);
        const prevLunch = placed.find((p) => p.date === prevDate && p.slot === 'lunch');
        const src = dinner?.recipeId ? byId.get(dinner.recipeId) : undefined;
        if (dinner && src && prevLunch?.kind !== 'leftovers' && ['main', 'soup'].includes(src.course) && sourceOk(src, level)) {
          choice = { kind: 'leftovers', dinner, src };
          break;
        }
      }
    }
    if (level < 0) level = 0;
    const relaxed = rules.require.slice(level);
    const kept = rules.require.slice(0, level);

    if (!choice) {
      const exhausted = recipes.some((r) => !exclude.has(r.id) && eligible(r, s));
      const forbidLabels = rules.forbid.map((c) => c.label);
      assignments.push({
        mealId: s.mealId,
        kind: 'recipe',
        recipeId: null,
        leftoversOfMealId: null,
        note: forbidLabels.length && exhausted
          ? `Aucune recette disponible ne respecte vos consignes (${forbidLabels.map(quote).join(', ')}) pour ce repas${NBSP}: ajoutez une recette adaptée.`
          : exhausted
            ? `Toutes vos recettes adaptées sont déjà au menu cette semaine${NBSP}: ajoutez une recette ou demandez une idée à l’assistant.`
            : `Aucune de vos recettes ne convient aux présents (allergies, régimes)${NBSP}: ajoutez une recette adaptée.`,
        score: null,
        usesPantryItemIds: [],
      });
      placed.push({ mealId: s.mealId, date: s.date, slot: s.slot, kind: 'recipe', recipeId: null });
      for (const c of desig) if (!carryForward(c, s)) shortfall.add(c.id);
      unfilled++;
      servingsLeft -= servings;
      continue;
    }

    for (const c of kept) bump(activeMeals, c.id);
    // Exigences relâchées : si une consigne prioritaire est tenue (« poisson le vendredi » face à
    // « viande à chaque repas »), c'est elle qui l'emporte ; sinon, faute de recette adaptée.
    const priority = kept[0] ?? null;
    if (relaxed.length) {
      relaxedMeals++;
      for (const c of relaxed) {
        if (priority) {
          const k = `${priority.id}>${c.id}`;
          droppedPairs.set(k, { c, by: priority, n: (droppedPairs.get(k)?.n ?? 0) + 1 });
        } else bump(relaxedBy, c.id);
        if (desig.includes(c) && !carryForward(c, s)) shortfall.add(c.id);
      }
    }
    const relaxNote = !relaxed.length
      ? null
      : priority
        ? `${capFirstFr(quote(priority.label))} est prioritaire sur ${relaxed.map((c) => quote(c.label)).join(', ')} pour ce repas.`
        : `Consigne${relaxed.length > 1 ? 's' : ''} ${relaxed.map((c) => quote(c.label)).join(', ')} non tenue${relaxed.length > 1 ? 's' : ''} pour ce repas${NBSP}: aucune recette adaptée disponible.`;

    if (choice.kind === 'leftovers') {
      const { dinner, src } = choice;
      const prevDate = addDays(s.date, -1);
      const why = kept[0] ? ` pour respecter ${quote(kept[0].label)}` : '';
      const note = [`Restes du dîner de ${dayLabel(prevDate)} (${src.title})${why}${NBSP}: cuisinez-en un peu plus la veille.`, relaxNote].filter(Boolean).join(' ');
      assignments.push({ mealId: s.mealId, kind: 'leftovers', recipeId: null, leftoversOfMealId: dinner.mealId, note, score: null, usesPantryItemIds: [] });
      placed.push({ mealId: s.mealId, date: s.date, slot: s.slot, kind: 'leftovers', recipeId: null, leftoversOf: src.id });
      eat(src.id, s.date);
      recordMatch(src, s);
      if (kept[0]) bump(leftoversBy, kept[0].id);
      leftoversCount++;
      pushCost(src, servings);
      servingsLeft -= servings;
      continue;
    }

    const { r, d } = choice;
    const firstDate = (eaten.get(r.id) ?? [])[0];
    const firstPlaced = choice.repeat ? placed.find((p) => p.recipeId === r.id && p.kind === 'recipe') : undefined;
    used.add(r.id);
    eat(r.id, s.date);
    recordMatch(r, s);
    if (limitsReached.some((c) => constraintMatches(c, r))) for (const c of limitsReached) if (constraintMatches(c, r)) bump(limitRelaxed, c.id);
    for (const p of proteinsOf(r)) proteinCount.set(p, (proteinCount.get(p) ?? 0) + 1);
    const usedItems = d.expiringUsed.slice(0, 2);
    for (const e of usedItems) expiringUsedIds.add(e.pantryItemId);
    expiring = expiring.filter((e) => !usedItems.some((u) => u.pantryItemId === e.pantryItemId));
    const noteParts: string[] = [];
    if (choice.repeat) {
      repeated++;
      const by = kept[0] ?? rules.forbid[0];
      if (by) {
        repeatedBy.set(by.id, new Set([...(repeatedBy.get(by.id) ?? []), r.id]));
        bump(repeatMeals, by.id);
      }
      const when = firstPlaced ? `${dayLabel(firstPlaced.date)} ${SLOT_LABELS_FR[firstPlaced.slot]}` : firstDate ? dayLabel(firstDate) : 'cette semaine';
      noteParts.push(`Déjà au menu ${when}${NBSP}: plat servi une deuxième fois${by ? ` pour respecter ${quote(by.label)}` : ''}.`);
    }
    if (relaxNote) noteParts.push(relaxNote);
    if (usedItems.length) noteParts.push(`Utilise ${usedItems.map((e) => e.label.toLocaleLowerCase('fr-FR')).join(' et ')} à consommer rapidement.`);
    if (s.rushed && r.totalMinutes != null && sEff.maxMinutes != null && r.totalMinutes <= sEff.maxMinutes) {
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
    pushCost(r, servings);
    servingsLeft -= servings;
  }

  // Exigences de quantité restées en deçà (repas désignés impossibles).
  for (const c of countCons) {
    if (c.quantity.type === 'atLeast' && (satisfiedDates.get(c.id)?.length ?? 0) < c.quantity.n) shortfall.add(c.id);
  }

  // --- Explications des consignes ---
  const constraintNotes: string[] = [];
  for (const { c, by, n } of droppedPairs.values()) {
    constraintNotes.push(`${capFirstFr(quote(by.label))} l’emporte sur ${quote(c.label)} pour ${plural(n, 'repas', 'repas')}.`);
  }
  for (const [id, set] of repeatedBy) {
    const c = consById.get(id);
    if (!c) continue;
    const slotsOf = new Set(c.combos.map((x) => x.slot));
    const isForbid = c.mode === 'forbid';
    const pool = recipes.filter((r) => !exclude.has(r.id) && [...slotsOf].some((sl) => suitsSlot(r, sl)) && (isForbid ? !constraintMatches(c, r) : constraintMatches(c, r)));
    const inScopeMeals = slots.filter((s) => fillable(s) && inScope(c, scOf(s))).length;
    const droppedFor = [...droppedPairs.values()].filter((d) => d.c.id === id).reduce((n, d) => n + d.n, 0);
    const total = c.quantity.type === 'atLeast' ? c.quantity.n : c.quantity.type === 'perDay' ? new Set(slots.filter((s) => fillable(s) && inScope(c, scOf(s))).map((s) => s.date)).size : Math.max(0, inScopeMeals - droppedFor);
    const nRep = repeatMeals.get(id) ?? set.size;
    const without = c.targets.map((t) => t.label).join(' ni ');
    const phrase = isForbid ? `${pool.length > 1 ? 'recettes' : 'recette'} sans ${without}` : recipesPhrase(c, pool.length);
    const plurPhrase = isForbid ? `recettes sans ${without}` : recipesPhrase(c, 2);
    const lo = leftoversBy.get(id) ?? 0;
    const back =
      nRep === set.size
        ? `${plural(set.size, 'plat revient', 'plats reviennent')} une deuxième fois`
        : set.size === 1
          ? `1 plat revient ${nRep} fois de plus`
          : `${set.size} plats reviennent, ${nRep} fois de plus au total`;
    constraintNotes.push(
      `${capFirstFr(quote(c.label))}${NBSP}: ${pool.length} ${phrase} pour ${plural(total, 'repas', 'repas')}, ${back} (jamais deux jours de suite)${lo ? ` et ${plural(lo, 'repas de restes est prévu', 'repas de restes sont prévus')}` : ''} — ajoutez des ${plurPhrase} pour plus de variété.`,
    );
  }
  for (const [id, lo] of leftoversBy) {
    if (repeatedBy.has(id)) continue;
    const c = consById.get(id);
    if (c) constraintNotes.push(`${capFirstFr(quote(c.label))}${NBSP}: ${plural(lo, 'repas de restes prévu', 'repas de restes prévus')} faute d’assez de ${recipesPhrase(c, 2)} — ajoutez-en pour plus de variété.`);
  }
  for (const [id, n] of relaxedBy) {
    const c = consById.get(id);
    if (c) constraintNotes.push(`${capFirstFr(quote(c.label))} n’a pas pu être respectée pour ${plural(n, 'repas', 'repas')}${NBSP}: pas assez de ${recipesPhrase(c, 2)} compatibles — ajoutez-en pour la respecter entièrement.`);
  }
  for (const id of shortfall) {
    if (relaxedBy.has(id)) continue;
    const c = consById.get(id);
    if (!c) continue;
    const got = satisfiedDates.get(id)?.length ?? 0;
    constraintNotes.push(`${capFirstFr(quote(c.label))} n’a pu être tenue que pour ${plural(got, 'repas', 'repas')}${NBSP}: pas assez de ${recipesPhrase(c, 2)} compatibles.`);
  }
  for (const [id, n] of timeRelaxed) {
    const c = consById.get(id);
    if (c) constraintNotes.push(`${capFirstFr(quote(c.label))}${NBSP}: aucun plat assez rapide n’était disponible pour ${plural(n, 'repas', 'repas')}, le plus adapté a été choisi.`);
  }
  for (const [id, n] of spacingRelaxed) {
    const c = consById.get(id);
    if (c) constraintNotes.push(`${capFirstFr(quote(c.label))}${NBSP}: impossible à éviter pour ${plural(n, 'repas', 'repas')} avec vos recettes.`);
  }
  for (const [id, n] of limitRelaxed) {
    const c = consById.get(id);
    if (c) constraintNotes.push(`${capFirstFr(quote(c.label))}${NBSP}: limite dépassée pour ${plural(n, 'repas', 'repas')} faute d’autres recettes compatibles.`);
  }
  if (customDishes.length) {
    const list = [...new Set(customDishes)];
    constraintNotes.push(
      `${plural(customDishes.length, 'plat noté', 'plats notés')} tel${customDishes.length > 1 ? 's' : ''} quel${customDishes.length > 1 ? 's' : ''} d’après vos consignes (${list.join(', ')})${NBSP}: ajoutez la recette pour avoir ses ingrédients dans la liste de courses.`.replace(/^./, (x) => x.toLocaleUpperCase('fr-FR')),
    );
  }

  const filled = assignments.filter((a) => a.kind === 'recipe' && (a.recipeId || a.titleOverride)).length;
  const stats = {
    filled,
    leftovers: assignments.filter((a) => a.kind === 'leftovers').length,
    unfilled,
    free,
    expiringUsed: expiringUsedIds.size,
    estimatedCostCents: costKnown ? Math.round(costTotal) : null,
    promoRecipes: promoRecipeIds.size,
    promoSavingsCents: Math.round(promoSavings),
    repeated,
    relaxed: relaxedMeals,
    customDishes: customDishes.length,
  };
  const base = heuristicNotes(stats, input, recipes.length);
  return { assignments, notes: [base, ...constraintNotes].filter(Boolean).join(' '), stats, constraintNotes };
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
      ? `Mode économies${NBSP}: ${plural(stats.filled, 'repas planifié', 'repas planifiés')} parmi vos ${plural(recipeCount, 'recette', 'recettes')}, en privilégiant les plats les moins chers par portion et ceux qui profitent des promotions de la semaine, ${stats.repeated ? 'sans oublier' : 'sans répéter une recette ni oublier'} vos préférences.`
      : `${plural(stats.filled, 'repas planifié', 'repas planifiés')} parmi vos ${plural(recipeCount, 'recette', 'recettes')}${NBSP}: priorité aux plats souvent faits, favoris et bien notés, en évitant ceux cuisinés ces 10 derniers jours${stats.repeated ? '' : ' et sans répéter une recette dans la semaine'}.`,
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
