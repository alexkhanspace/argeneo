import type { MealDto, MealSlot, SwapMealRequest } from '@shared/api-types';
import { addDays, formatDateFr, todayIso } from '@/lib/format';
import type { BrandTone } from '@/lib/visual';
import { isToPlan } from './meta';

/**
 * Échange en un clic (fonctions pures) : filtres rapides des propositions et règles d'affichage
 * du bouton « Échanger ». Le serveur (POST /meals/:id/swap) lit `mode` et `instructions`.
 */

export type SwapFilterId = 'random' | 'cheaper' | 'faster' | 'lighter' | 'meat' | 'veggie' | 'pantry';

export interface SwapFilter {
  id: SwapFilterId;
  label: string;
  emoji: string;
  tone: BrandTone;
  /** Phrase d'aide (info-bulle, lecteur d'écran). */
  hint: string;
}

export const SWAP_FILTERS: SwapFilter[] = [
  { id: 'random', label: 'Au hasard', emoji: '🎲', tone: 'tomato', hint: 'D’autres idées parmi vos recettes' },
  { id: 'cheaper', label: 'Moins cher', emoji: '💶', tone: 'basil', hint: 'Un plat moins cher par portion, promos comprises' },
  { id: 'faster', label: 'Plus rapide', emoji: '⚡', tone: 'saffron', hint: 'Un plat prêt plus vite' },
  { id: 'lighter', label: 'Plus léger', emoji: '🥗', tone: 'basil', hint: 'Moins de calories, plus de légumes' },
  { id: 'meat', label: 'Avec viande', emoji: '🥩', tone: 'tomato', hint: 'Un plat avec de la viande' },
  { id: 'veggie', label: 'Végétarien', emoji: '🥕', tone: 'basil', hint: 'Un plat sans viande ni poisson' },
  { id: 'pantry', label: 'Utiliser le placard', emoji: '🧊', tone: 'blueberry', hint: 'Cuisiner les produits du placard à date proche' },
];

const SLOT_WORD: Record<MealSlot, string> = { breakfast: 'matin', lunch: 'midi', dinner: 'soir' };

/**
 * Consigne datée du repas (« végétarien mardi soir ») : plus précise que les consignes de la
 * semaine (« viande à chaque repas »), elle l'emporte sur elles pour ce seul repas.
 */
function mealScopedInstruction(subject: string, meal: Pick<MealDto, 'date' | 'slot'>): string {
  return `${subject} ${formatDateFr(meal.date, 'weekday')} ${SLOT_WORD[meal.slot]}`;
}

/**
 * Corps de POST /meals/:id/swap pour un filtre. Sans `extra`, pas d'idée de l'assistant IA : les
 * propositions (recettes du foyer) arrivent tout de suite et le préchargement ne coûte rien.
 */
export function swapRequestFor(
  filter: SwapFilterId,
  meal: Pick<MealDto, 'date' | 'slot'>,
  extra: { useAi?: boolean; excludeRecipeIds?: string[] } = {},
): SwapMealRequest {
  const base = swapFilterRequest(filter, meal);
  return { ...base, useAi: extra.useAi ?? false, ...(extra.excludeRecipeIds?.length ? { excludeRecipeIds: extra.excludeRecipeIds } : {}) };
}

function swapFilterRequest(filter: SwapFilterId, meal: Pick<MealDto, 'date' | 'slot'>): SwapMealRequest {
  switch (filter) {
    case 'cheaper':
      return { mode: 'cheaper' };
    case 'faster':
      return { mode: 'faster' };
    case 'lighter':
      return { mode: 'healthier' };
    case 'pantry':
      return { mode: 'use_expiring' };
    case 'meat':
      return { mode: 'other', instructions: mealScopedInstruction('viande', meal) };
    case 'veggie':
      return { mode: 'other', instructions: mealScopedInstruction('végétarien', meal) };
    default:
      return { mode: 'other' };
  }
}

export function swapFilter(id: SwapFilterId): SwapFilter {
  return SWAP_FILTERS.find((f) => f.id === id) ?? SWAP_FILTERS[0];
}

/** Le bouton « Échanger » est proposé : repas encore prévu, aujourd'hui ou plus tard. */
export function canQuickSwap(meal: MealDto, today = todayIso()): boolean {
  return meal.status === 'planned' && meal.date >= today;
}

/** Libellé court du bouton : « Échanger » (plat prévu) ou « Idées » (créneau à planifier). */
export function swapButtonLabel(meal: MealDto): string {
  return isToPlan(meal) ? 'Idées' : 'Échanger';
}

/** Repas dont les propositions sont préchargées : ceux d'aujourd'hui et de demain encore échangeables. */
export function mealsToPrefetch(meals: MealDto[], today = todayIso()): MealDto[] {
  const tomorrow = addDays(today, 1);
  return meals.filter((m) => (m.date === today || m.date === tomorrow) && canQuickSwap(m, today));
}
