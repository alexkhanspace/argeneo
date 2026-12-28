import type { MealDto, MealKind, MealSlot, PersonDto, SwapMode, WeekDetail } from '@shared/api-types';
import { addDays, daysBetween, formatDateFr, formatNumber, NBSP, slotLabel, SLOT_ORDER, todayIso } from '@/lib/format';
import type { BrandTone } from '@/lib/visual';

/** Personne affichable dans une pile d'avatars. */
export type PersonLite = Pick<PersonDto, 'id' | 'name' | 'avatar' | 'color' | 'isActive'>;

/** Habillage des repas qui ne sont pas des recettes. */
export const KIND_META: Record<Exclude<MealKind, 'recipe'>, { label: string; short: string; emoji: string; tone: BrandTone; hint: string }> = {
  leftovers: { label: 'Restes', short: 'Restes', emoji: '🥡', tone: 'saffron', hint: 'On finit le plat d’un repas précédent.' },
  out: { label: 'Resto / dehors', short: 'Dehors', emoji: '🍴', tone: 'blueberry', hint: 'Repas pris à l’extérieur : rien à acheter.' },
  free: { label: 'Libre', short: 'Libre', emoji: '🥪', tone: 'basil', hint: 'Chacun s’organise : rien n’est prévu.' },
};

/** Avis (échelle 1–4). */
export const RATINGS: { value: 1 | 2 | 3 | 4; emoji: string; label: string }[] = [
  { value: 1, emoji: '👎', label: 'Pas aimé' },
  { value: 2, emoji: '😐', label: 'Bof' },
  { value: 3, emoji: '👍', label: 'Bon' },
  { value: 4, emoji: '😍', label: 'Adoré' },
];

export function ratingMeta(rating: number) {
  return RATINGS.find((r) => r.value === rating) ?? RATINGS[2];
}

/** Modes de proposition automatique (swap). */
export const SWAP_MODES: { mode: SwapMode; label: string; emoji: string; tone: BrandTone }[] = [
  { mode: 'other', label: 'Autre idée', emoji: '🎲', tone: 'tomato' },
  { mode: 'cheaper', label: 'Moins cher', emoji: '💶', tone: 'basil' },
  { mode: 'faster', label: 'Plus rapide', emoji: '⚡', tone: 'saffron' },
  { mode: 'healthier', label: 'Plus équilibré', emoji: '🥦', tone: 'basil' },
  { mode: 'use_expiring', label: 'Utiliser le placard', emoji: '🧊', tone: 'blueberry' },
];

/** Raisons rapides d'un repas non cuisiné. */
export const SKIP_REASONS = ['Pas eu le temps', 'Pas envie', 'On a mangé dehors', 'Il manquait un ingrédient'];

/** Consignes d'exemple pour la génération. */
export const INSTRUCTION_EXAMPLES = ['Plus de légumes', 'Raclette samedi soir', 'Rien de long mercredi', 'Du poisson une fois', 'Un plat à base de restes', 'Pas de four cette semaine'];

/**
 * Le repas n'a encore rien de prévu (créneau « à planifier ») : ni recette, ni plat saisi à la main
 * (`titleOverride`). Même règle que le serveur (`toPlanCount`, créneau libre d'un report).
 */
export function isToPlan(meal: MealDto): boolean {
  return meal.kind === 'recipe' && !meal.recipe && !meal.titleOverride && meal.status === 'planned';
}

/** Plat saisi à la main, sans recette (« Raclette chez mamie »). */
export function isCustomDish(meal: MealDto): boolean {
  return meal.kind === 'recipe' && !meal.recipe && !!meal.titleOverride;
}

/** Le repas a un contenu (recette, restes, dehors, libre). */
export function hasContent(meal: MealDto): boolean {
  return !isToPlan(meal);
}

/** Titre affichable (le serveur le fournit ; repli local). */
export function mealTitle(meal: MealDto): string {
  if (meal.title) return meal.title;
  if (meal.titleOverride) return meal.titleOverride;
  if (meal.recipe) return meal.recipe.title;
  if (meal.kind === 'leftovers') return meal.leftoversOf?.recipe ? `Restes${NBSP}: ${meal.leftoversOf.recipe.title}` : 'Restes';
  if (meal.kind === 'out') return 'Repas à l’extérieur';
  if (meal.kind === 'free') return 'Repas libre';
  return 'À planifier';
}

/** Recette illustrant le repas (recette, ou plat d'origine des restes). */
export function mealRecipe(meal: MealDto) {
  return meal.recipe ?? (meal.kind === 'leftovers' ? (meal.leftoversOf?.recipe ?? null) : null);
}

/** Temps total de la recette du repas. */
export function mealMinutes(meal: MealDto): number | null {
  const r = meal.recipe;
  if (!r || meal.kind !== 'recipe') return null;
  if (r.totalMinutes && r.totalMinutes > 0) return r.totalMinutes;
  const t = (r.prepMinutes ?? 0) + (r.cookMinutes ?? 0);
  return t > 0 ? t : null;
}

/** « 4 portions », « 4,25 portions », « 1 portion ». */
export function servingsText(n: number): string {
  return `${formatNumber(n, 2)}${NBSP}${n > 1 ? 'portions' : 'portion'}`;
}

/** Le créneau est passé (jour antérieur à aujourd'hui). */
export function isPastDay(date: string, today = todayIso()): boolean {
  return date < today;
}

/** « mardi soir », « demain midi », « ce soir ». */
export function mealMoment(date: string, slot: MealSlot, today = todayIso()): string {
  const diff = daysBetween(today, date);
  const s = slot === 'breakfast' ? 'au petit-déjeuner' : slot === 'lunch' ? 'midi' : 'soir';
  if (diff === 0) return slot === 'breakfast' ? 'ce matin' : slot === 'lunch' ? 'ce midi' : 'ce soir';
  if (diff === 1) return `demain ${s}`;
  if (diff === -1) return `hier ${s}`;
  return `${formatDateFr(date, 'weekday')} ${s}`;
}

/** « Lundi 28 · Soir ». */
export function mealSlotHeading(date: string, slot: MealSlot): string {
  const day = formatDateFr(date, 'day');
  return `${day.charAt(0).toUpperCase()}${day.slice(1)} · ${slotLabel(slot)}`;
}

/** Créneaux affichés (ceux du foyer, sinon ceux présents dans la semaine). */
export function weekSlots(week: WeekDetail): MealSlot[] {
  const present = new Set<MealSlot>(week.slots ?? []);
  for (const d of week.days) for (const m of d.meals) present.add(m.slot);
  const list = SLOT_ORDER.filter((s) => present.has(s));
  return list.length ? list : ['lunch', 'dinner'];
}

/** Tous les repas de la semaine, dans l'ordre. */
export function allMeals(week: WeekDetail): MealDto[] {
  return week.days.flatMap((d) => d.meals);
}

/** Repas d'un jour et d'un créneau. */
export function mealAt(week: WeekDetail, date: string, slot: MealSlot): MealDto | null {
  return week.days.find((d) => d.date === date)?.meals.find((m) => m.slot === slot) ?? null;
}

/** Numéro de semaine ISO 8601. */
export function isoWeekNumber(monday: string): number {
  const thursday = addDays(monday, 3);
  const dayOfYear = daysBetween(`${thursday.slice(0, 4)}-01-01`, thursday);
  return Math.floor(dayOfYear / 7) + 1;
}

/** Mise en majuscule de la première lettre. */
export function capitalize(text: string): string {
  return text ? text.charAt(0).toLocaleUpperCase('fr-FR') + text.slice(1) : text;
}

/** Statistiques locales de la semaine. */
export function weekStats(week: WeekDetail) {
  const slots = new Set(weekSlots(week));
  const meals = allMeals(week).filter((m) => slots.has(m.slot));
  const total = meals.length;
  const toPlan = week.toPlanCount ?? meals.filter(isToPlan).length;
  const planned = Math.max(0, total - toPlan);
  const recipeMeals = meals.filter((m) => m.kind === 'recipe' && m.recipe && m.status !== 'skipped');
  const costed = recipeMeals.filter((m) => m.estimatedCostCents !== null);
  const portions = costed.reduce((s, m) => s + (m.servings || 0), 0);
  const costSum = costed.reduce((s, m) => s + (m.estimatedCostCents ?? 0), 0);
  return {
    total,
    toPlan,
    planned,
    cooked: week.cookedCount,
    skipped: week.skippedCount,
    perPortionCents: portions > 0 ? Math.round(costSum / portions) : null,
    lockedCount: meals.filter((m) => m.locked && m.status === 'planned').length,
    empty: meals.every(isToPlan),
  };
}

/**
 * Phrase des économies dans les notes de génération (« Mode économies : 3 recettes profitent des
 * promos : −4,20 €. », « 2 recettes profitent des promos : −1,10 €. ») et montant (« −4,20 € »).
 */
export function promoSavingsNote(notes: string[]): { note: string | null; amount: string | null; rest: string[] } {
  // `note` : phrase sans le préfixe « Mode économies : » ni le montant (affiché à part).
  // « … profite(nt) des promos : −4,20 € » ou « … aucune de vos recettes ne profite des promotions … »
  // (la phrase de méthode « Mode économies : 14 repas planifiés… » n'en fait pas partie).
  const i = notes.findIndex((n) => /profite(?:nt)? des promos/i.test(n) || /ne profite des promotions/i.test(n));
  if (i < 0) return { note: null, amount: null, rest: notes };
  const raw = notes[i];
  const amount = /profite(?:nt)? des promos/i.test(raw) ? (raw.match(/[−-]\s?\d[\d\s\u00a0\u202f]*,\d{2}\s?€/)?.[0] ?? null) : null;
  let note = raw.replace(/^mode économies\s*:\s*/i, '');
  if (amount) note = note.replace(/\s*:\s*[−-]\s?\d[\d\s\u00a0\u202f]*,\d{2}\s?€\.?\s*$/, '.');
  note = note.charAt(0).toLocaleUpperCase('fr-FR') + note.slice(1);
  return { note, amount: amount ? amount.replace(/^-/, '−') : null, rest: notes.filter((_, k) => k !== i) };
}

/** Notes de génération en points lisibles (lignes, puis phrases d'un long paragraphe). */
export function splitNotes(text: string | null | undefined): string[] {
  return (text ?? '')
    .split(/\n+/)
    .flatMap((line) => line.replace(/^[-•*]\s*/, '').trim().split(/(?<=[.!?…])\s+(?=[A-ZÀ-ÖØ-Ý0-9«])/))
    .map((l) => l.trim())
    .filter(Boolean);
}
