/**
 * Logique pure de l'accueil : salutation selon l'heure, repas « du moment » (ce midi, ce soir,
 * demain midi…), progression du parcours de démarrage.
 */
import type { IsoDate, MealDto, MealSlot, WeekDetail } from '@shared/api-types';
import { addDays, mondayOf, SLOT_ORDER, todayIso } from '@/lib/format';

/** Heure (0–23) à Paris. */
export function parisHour(now: Date = new Date()): number {
  const h = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: 'numeric', hourCycle: 'h23' }).format(now);
  return Number.parseInt(h, 10) || 0;
}

/** « Bonjour », « Bon après-midi », « Bonsoir » et l'emoji assorti. */
export function greetingFor(hour: number): { text: string; emoji: string } {
  if (hour >= 5 && hour < 13) return { text: 'Bonjour', emoji: '☀️' };
  if (hour >= 13 && hour < 18) return { text: 'Bon après-midi', emoji: '🌤️' };
  return { text: 'Bonsoir', emoji: '🌙' };
}

/** Prénom affichable d'un nom d'utilisateur (« Alex Martin » → « Alex »). */
export function firstName(displayName: string | null | undefined): string {
  const first = (displayName ?? '').trim().split(/\s+/)[0] ?? '';
  return first;
}

/** Heure jusqu'à laquelle un créneau reste « le repas du moment ». */
const SLOT_UNTIL: Record<MealSlot, number> = { breakfast: 10, lunch: 15, dinner: 22 };

export interface MealMoment {
  date: IsoDate;
  slot: MealSlot;
}

/** Repas du moment : petit-déjeuner avant 10 h, déjeuner avant 15 h, dîner avant 22 h, sinon demain. */
export function currentMoment(slots: MealSlot[], now: Date = new Date()): MealMoment {
  const today = todayIso(now);
  const hour = parisHour(now);
  const order = SLOT_ORDER.filter((s) => slots.includes(s));
  const list = order.length ? order : (['lunch', 'dinner'] as MealSlot[]);
  for (const slot of list) if (hour < SLOT_UNTIL[slot]) return { date: today, slot };
  return { date: addDays(today, 1), slot: list[0] };
}

function rank(date: IsoDate, slot: MealSlot): string {
  return `${date}#${SLOT_ORDER.indexOf(slot)}`;
}

/** Repas de plusieurs semaines, dans l'ordre chronologique. */
export function chronologicalMeals(weeks: (WeekDetail | null | undefined)[]): MealDto[] {
  const all = weeks.flatMap((w) => (w ? w.days.flatMap((d) => d.meals) : []));
  const seen = new Set<string>();
  return all
    .filter((m) => (seen.has(m.id) ? false : (seen.add(m.id), true)))
    .sort((a, b) => (rank(a.date, a.slot) < rank(b.date, b.slot) ? -1 : rank(a.date, a.slot) > rank(b.date, b.slot) ? 1 : 0));
}

/**
 * Repas à mettre en avant : celui du moment, ou le suivant si celui-ci a été reporté ou annulé.
 * Un repas déjà cuisiné reste affiché (avec « Bon appétit ») tant que son créneau est en cours.
 */
export function pickHeroMeal(meals: MealDto[], moment: MealMoment, slots: MealSlot[]): MealDto | null {
  const allowed = new Set(slots.length ? slots : SLOT_ORDER);
  const from = rank(moment.date, moment.slot);
  for (const m of meals) {
    if (!allowed.has(m.slot)) continue;
    if (rank(m.date, m.slot) < from) continue;
    if (m.status === 'skipped') continue;
    return m;
  }
  return null;
}

/** Le repas suivant le repas mis en avant (« Ensuite : demain midi… »), s'il a un contenu. */
export function nextMealAfter(meals: MealDto[], hero: MealDto | null, slots: MealSlot[]): MealDto | null {
  if (!hero) return null;
  const allowed = new Set(slots.length ? slots : SLOT_ORDER);
  const after = rank(hero.date, hero.slot);
  return meals.find((m) => allowed.has(m.slot) && rank(m.date, m.slot) > after && m.status !== 'skipped' && !(m.kind === 'recipe' && !m.recipe)) ?? null;
}

/** La semaine du repas du moment déborde sur la suivante (dimanche soir passé). */
export function needsNextWeek(moment: MealMoment, today: IsoDate = todayIso()): boolean {
  return mondayOf(moment.date) !== mondayOf(today);
}

export interface OnboardingProgress {
  hasRecipes: boolean;
  weekPlanned: boolean;
  listReady: boolean;
  /** Étape courante (1 à 3), 4 = terminé. */
  current: 1 | 2 | 3 | 4;
}

export function onboardingProgress(recipeCount: number, week: WeekDetail | null | undefined, listItemCount: number): OnboardingProgress {
  const hasRecipes = recipeCount > 0;
  const weekPlanned = (week?.mealCount ?? 0) > 0;
  const listReady = listItemCount > 0;
  const current = !hasRecipes ? 1 : !weekPlanned ? 2 : !listReady ? 3 : 4;
  return { hasRecipes, weekPlanned, listReady, current };
}
