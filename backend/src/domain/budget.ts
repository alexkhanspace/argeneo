import type { BudgetAdvice, HouseholdSettings, MealSlot, Uuid } from '@shared/api-types';
import { MEAL_SLOT_ORDER } from './reference';

/**
 * Budget hebdomadaire conseillé (fonction PURE).
 *
 * Méthode (repère indicatif) : pour chaque personne active,
 *   coût de référence d'une portion adulte de repas fait maison (selon le niveau
 *   et le créneau : petit-déjeuner ou déjeuner/dîner)
 *   × facteur de portion de la personne (domain/needs.ts)
 *   × créneaux planifiés par jour × 7 jours
 *   + 10 % pour le reste (goûters, condiments, produits de base),
 * arrondi à l'euro par personne ; le total du foyer est la somme des montants par personne
 * (cohérent avec le détail affiché).
 */

export type BudgetLevel = NonNullable<HouseholdSettings['budgetLevel']>;

export const BUDGET_LEVELS: readonly BudgetLevel[] = ['economique', 'equilibre', 'confort'];
export const DEFAULT_BUDGET_LEVEL: BudgetLevel = 'equilibre';

/** Coût d'une portion adulte de repas fait maison, en centimes. */
export const PORTION_COST_CENTS: Record<BudgetLevel, { breakfast: number; main: number }> = {
  economique: { breakfast: 90, main: 180 },
  equilibre: { breakfast: 120, main: 260 },
  confort: { breakfast: 180, main: 380 },
};

/** Part ajoutée pour le reste : goûters, condiments, produits de base. */
export const EXTRAS_RATE = 0.1;
export const DAYS_PER_WEEK = 7;

export const BUDGET_LEVEL_LABELS: Record<BudgetLevel, string> = {
  economique: 'économique',
  equilibre: 'équilibré',
  confort: 'confort',
};

const SLOT_PHRASE: Record<MealSlot, string> = { breakfast: 'petit-déjeuner', lunch: 'midi', dinner: 'soir' };

export interface BudgetAdviceInput {
  /** Personnes ACTIVES du foyer avec leur facteur de portion. */
  persons: { id: Uuid; name: string; portionFactor: number }[];
  /** Créneaux planifiés chaque jour. */
  mealSlots: MealSlot[];
  /** Niveau visé (défaut « équilibré »). */
  level?: BudgetLevel;
  /** Moyenne hebdomadaire observée, null si aucun historique. */
  historyAvgCents: number | null;
  /** Origine de la moyenne : tickets réels ou coût estimé des menus. */
  historySource?: 'expenses' | 'estimated' | null;
  /** Nombre de semaines prises en compte dans la moyenne. */
  historyWeeks?: number;
}

const NBSP = '\u00a0';
const NNBSP = '\u202f';

/** Montant en euros, typographie française (« 2,60 € », « 1 234 € »). */
export function formatEurosFr(cents: number): string {
  const sign = cents < 0 ? '−' : '';
  const abs = Math.round(Math.abs(cents));
  const euros = Math.floor(abs / 100);
  const rest = abs % 100;
  const grouped = String(euros).replace(/\B(?=(\d{3})+(?!\d))/g, NNBSP);
  return `${sign}${grouped}${rest ? ',' + String(rest).padStart(2, '0') : ''}${NBSP}€`;
}

/** Arrondi à l'euro (en centimes). */
export function roundToEuro(cents: number): number {
  return Math.round(cents / 100) * 100;
}

function uniqueSlots(slots: MealSlot[]): MealSlot[] {
  return [...new Set(slots)].sort((a, b) => MEAL_SLOT_ORDER[a] - MEAL_SLOT_ORDER[b]);
}

/** Coût journalier d'une portion adulte pour les créneaux donnés (centimes, non arrondi). */
function dailyPortionCost(level: BudgetLevel, slots: MealSlot[]): number {
  const cost = PORTION_COST_CENTS[level];
  return slots.reduce((sum, s) => sum + (s === 'breakfast' ? cost.breakfast : cost.main), 0);
}

/** Budget hebdomadaire d'une personne (centimes, arrondi à l'euro). */
export function personWeeklyCents(level: BudgetLevel, slots: MealSlot[], portionFactor: number): number {
  const factor = Number.isFinite(portionFactor) && portionFactor > 0 ? portionFactor : 0;
  return roundToEuro(dailyPortionCost(level, uniqueSlots(slots)) * DAYS_PER_WEEK * factor * (1 + EXTRAS_RATE));
}

function joinFr(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} et ${items[items.length - 1]}`;
}

function historySentence(input: BudgetAdviceInput, recommendedCents: number): string {
  const avg = input.historyAvgCents;
  if (avg == null) {
    return `Pas encore d'historique de dépenses${NBSP}: ce repère s'affinera au fil de vos courses enregistrées.`;
  }
  const subject =
    input.historySource === 'estimated'
      ? 'Coût estimé de vos derniers menus'
      : input.historySource === 'expenses'
        ? 'Vos dépenses réelles des dernières semaines'
        : 'Votre moyenne des dernières semaines';
  const weeks = input.historyWeeks && input.historyWeeks > 0 ? ` (sur ${input.historyWeeks} semaine${input.historyWeeks > 1 ? 's' : ''})` : '';
  let comparison = '';
  if (recommendedCents > 0) {
    const diff = (avg - recommendedCents) / recommendedCents;
    const pct = Math.round(Math.abs(diff) * 100);
    comparison =
      Math.abs(diff) < 0.05
        ? ', proche de ce repère'
        : `, soit ${pct}${NBSP}% ${diff > 0 ? 'au-dessus' : 'en dessous'} de ce repère`;
  }
  return `${subject}${NBSP}: ${formatEurosFr(avg)} par semaine en moyenne${weeks}${comparison}.`;
}

function methodSentence(level: BudgetLevel, slots: MealSlot[]): string {
  const cost = PORTION_COST_CENTS[level];
  const prices: string[] = [];
  if (slots.some((s) => s !== 'breakfast')) prices.push(`${formatEurosFr(cost.main)} pour un déjeuner ou un dîner`);
  if (slots.includes('breakfast')) prices.push(`${formatEurosFr(cost.breakfast)} pour un petit-déjeuner`);
  const meals = slots.length * DAYS_PER_WEEK;
  const extras = Math.round(EXTRAS_RATE * 100);
  return (
    `Pour chaque personne, on compte le coût moyen d'une portion adulte de repas fait maison au niveau ` +
    `«${NBSP}${BUDGET_LEVEL_LABELS[level]}${NBSP}» (${prices.join(', ')}), multiplié par son facteur de portion ` +
    `(calculé d'après ses besoins), pour les ${meals} repas planifiés de la semaine (${joinFr(slots.map((s) => SLOT_PHRASE[s]))}, ` +
    `7 jours sur 7). On ajoute ${extras}${NBSP}% pour le reste (goûters, condiments, produits de base) et on arrondit à l'euro.`
  );
}

export function computeBudgetAdvice(input: BudgetAdviceInput): BudgetAdvice {
  const level: BudgetLevel = input.level && BUDGET_LEVELS.includes(input.level) ? input.level : DEFAULT_BUDGET_LEVEL;
  const slots = uniqueSlots(input.mealSlots);
  const persons = input.persons;

  const totalFor = (l: BudgetLevel) => persons.reduce((sum, p) => sum + personWeeklyCents(l, slots, p.portionFactor), 0);
  const levels = { economique: totalFor('economique'), equilibre: totalFor('equilibre'), confort: totalFor('confort') };
  const recommendedCents = levels[level];

  const perPerson = persons.map((p) => ({
    personId: p.id,
    name: p.name,
    weeklyCents: personWeeklyCents(level, slots, p.portionFactor),
    portionFactor: p.portionFactor,
  }));

  let explanation: string;
  if (slots.length === 0) {
    explanation =
      `Aucun repas n'est planifié${NBSP}: choisissez au moins un créneau (midi, soir…) dans les réglages du foyer ` +
      `pour obtenir un budget conseillé.`;
  } else if (persons.length === 0) {
    explanation = `Ajoutez les personnes du foyer (ou réactivez-les) pour obtenir un budget conseillé.`;
  } else {
    explanation = `Repère indicatif, à adapter à vos habitudes. ${methodSentence(level, slots)} ${historySentence(input, recommendedCents)}`;
  }

  const cost = PORTION_COST_CENTS[level];
  return {
    levels,
    recommendedLevel: level,
    recommendedCents,
    historyAvgCents: input.historyAvgCents,
    historySource: input.historyAvgCents == null ? null : (input.historySource ?? null),
    historyWeeks: input.historyAvgCents == null ? 0 : (input.historyWeeks ?? 0),
    perPerson,
    explanation,
    method: {
      mealsPerWeek: slots.length * DAYS_PER_WEEK,
      mainPortionCents: cost.main,
      breakfastPortionCents: cost.breakfast,
      extrasPercent: Math.round(EXTRAS_RATE * 100),
    },
  };
}
