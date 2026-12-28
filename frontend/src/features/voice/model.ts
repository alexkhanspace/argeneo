import type {
  IsoDate,
  MealDto,
  MealSlot,
  MemoryCategory,
  PantryLocation,
  PersonDto,
  ReportMissingResponse,
  SwapMode,
  SwapProposal,
  Uuid,
  VoiceAction,
  VoiceActionType,
  VoiceMealRef,
} from '@shared/api-types';
import { formatDateFr, formatEuros, formatWeekRange, NBSP, relativeDayFr } from '@/lib/format';

/**
 * Modèle de l'assistant vocal (front) : état des cartes d'action, libellés français,
 * aperçu des repas. Aucune dépendance React.
 */

export type CardStatus = 'idle' | 'running' | 'done' | 'error';

export interface CardResult {
  message: string;
  link?: { to: string; label: string };
  /** Propositions de changement de plat (swap_meal) à choisir dans le panneau. */
  swap?: { mealId: Uuid; proposals: SwapProposal[]; chosen?: number };
  /** Suggestions de remplacement (manque pendant un repas). */
  suggestions?: ReportMissingResponse['suggestions'];
}

/**
 * Modification d'une carte : nouvelle action, ou fonction appliquée à l'action COURANTE de la carte.
 * Les synchronisations automatiques (repas trouvé pour la date choisie…) utilisent la forme fonction :
 * plusieurs effets d'un même rendu ne s'écrasent pas à partir d'une copie périmée de l'action.
 */
export type VoiceActionUpdate = VoiceAction | ((current: VoiceAction) => VoiceAction);

export interface ActionCardState {
  key: string;
  action: VoiceAction;
  ignored: boolean;
  status: CardStatus;
  error?: string;
  result?: CardResult;
}

let seq = 0;
export function toCards(actions: VoiceAction[]): ActionCardState[] {
  return actions
    .filter((a) => a.type !== 'answer')
    .map((action) => ({ key: `a${++seq}`, action, ignored: !isExecutable(action), status: 'idle' as const }));
}

/** Une action de repas sans repas trouvé ne peut pas être exécutée. */
export function isExecutable(a: VoiceAction): boolean {
  switch (a.type) {
    case 'skip_meal':
      return !!a.mealId && a.meal?.status !== 'skipped' && (a.action === 'cancel' || !!a.targetDate);
    case 'mark_cooked':
      return !!a.mealId && a.meal?.status !== 'cooked';
    case 'swap_meal':
    case 'feedback':
      return !!a.mealId;
    case 'add_shopping_items':
    case 'report_missing':
      // Une ligne vide (« Ajouter un article » non rempli) serait refusée par le serveur.
      return a.items.length > 0 && a.items.every((i) => i.label.trim().length > 0 || i.productId != null);
    case 'add_pantry_items':
      return a.items.length > 0;
    case 'set_absence':
      return a.personIds.length > 0 && a.endDate >= a.startDate;
    case 'add_memory_fact':
      return a.text.trim().length > 0;
    case 'add_recipe':
      return a.draft.title.trim().length > 0 && (a.draft.ingredients.length > 0 || (a.draft.steps?.length ?? 0) > 0);
    case 'answer':
      return false;
    default:
      return true;
  }
}

export function answersOf(actions: VoiceAction[]): string[] {
  return actions.filter((a): a is Extract<VoiceAction, { type: 'answer' }> => a.type === 'answer').map((a) => a.text);
}

// ---------------------------------------------------------------------------
// Libellés
// ---------------------------------------------------------------------------

const SLOT_WORD: Record<MealSlot, string> = { breakfast: 'matin', lunch: 'midi', dinner: 'soir' };

/** « ce soir », « ce midi », « demain midi », « jeudi 31 déc. soir ». */
export function momentFr(date: IsoDate, slot: MealSlot, today: IsoDate): string {
  if (date === today) return slot === 'dinner' ? 'ce soir' : slot === 'lunch' ? 'ce midi' : 'ce matin';
  return `${relativeDayFr(date, today)} ${SLOT_WORD[slot]}`;
}

/** « jeudi 31 déc. » (ou « aujourd’hui », « demain »). */
export function dayFr(date: IsoDate, today: IsoDate): string {
  return relativeDayFr(date, today);
}

export const SLOT_LABEL: Record<MealSlot, string> = { breakfast: 'matin', lunch: 'midi', dinner: 'soir' };
export const SLOT_OPTIONS: { value: MealSlot; label: string }[] = [
  { value: 'breakfast', label: 'Petit-déjeuner' },
  { value: 'lunch', label: 'Midi' },
  { value: 'dinner', label: 'Soir' },
];

export const SWAP_MODE_LABELS: Record<SwapMode, string> = {
  other: 'Autre idée',
  faster: 'Plus rapide',
  cheaper: 'Moins cher',
  healthier: 'Plus sain',
  use_expiring: 'Avec ce qui périme',
};

const SWAP_MODE_PHRASE: Record<SwapMode, string> = {
  other: 'différent',
  faster: 'plus rapide',
  cheaper: 'moins cher',
  healthier: 'plus sain',
  use_expiring: 'qui utilise ce qui périme',
};

/** « jeudi 31 déc. », « du sam. 2 au dim. 3 janv. », « du jeu. 31 déc. au sam. 2 janv. ». */
export function periodFr(start: IsoDate, end: IsoDate, today: IsoDate): string {
  if (start === end) return dayFr(start, today);
  const month = (d: IsoDate) => formatDateFr(d, 'short').split(NBSP).slice(1).join(NBSP);
  if (start.slice(0, 7) === end.slice(0, 7)) return `du ${formatDateFr(start, 'dayShort')} au ${formatDateFr(end, 'dayShort')}${NBSP}${month(end)}`;
  return `du ${formatDateFr(start, 'dayShort')}${NBSP}${month(start)} au ${formatDateFr(end, 'dayShort')}${NBSP}${month(end)}`;
}

export const MEMORY_CATEGORY_LABELS: Record<MemoryCategory, string> = {
  preference: 'Préférence',
  habit: 'Habitude',
  constraint: 'Contrainte',
  health: 'Santé',
  kitchen: 'Cuisine et matériel',
  other: 'Autre',
};

export const LOCATION_LABELS: Record<PantryLocation, string> = { frigo: 'Frigo', congelateur: 'Congélateur', placard: 'Placard' };

export const RATING_OPTIONS: { value: 1 | 2 | 3 | 4; emoji: string; label: string }[] = [
  { value: 1, emoji: '👎', label: 'Pas aimé' },
  { value: 2, emoji: '😐', label: 'Moyen' },
  { value: 3, emoji: '👍', label: 'Bien aimé' },
  { value: 4, emoji: '😍', label: 'Adoré' },
];

/** Liste lisible : « lait, œufs et beurre ». */
export function joinFr(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? '';
  return `${parts.slice(0, -1).join(', ')} et ${parts[parts.length - 1]}`;
}

function lower(s: string): string {
  return s ? s.charAt(0).toLocaleLowerCase('fr-FR') + s.slice(1) : s;
}

function slotsFr(slots: MealSlot[]): string {
  if (slots.length >= 3) return 'toute la journée';
  return joinFr(slots.map((s) => SLOT_LABEL[s]));
}

function mealName(a: { meal?: VoiceMealRef | null }): string {
  return a.meal ? `«${NBSP}${a.meal.title}${NBSP}»` : 'le repas';
}

export interface ActionText {
  /** Titre court de la carte. */
  title: string;
  /** Phrase claire décrivant l'action. */
  sentence: string;
  /** Mise en garde (repas introuvable…). */
  warning?: string;
}

/** Phrase claire pour une action (« Ajouter à la liste : lait, œufs (6) »). */
export function describeAction(a: VoiceAction, today: IsoDate, persons: Pick<PersonDto, 'id' | 'name'>[] = []): ActionText {
  const noMeal =
    'meal' in a && !a.mealId
      ? 'Aucun repas prévu à ce moment : choisissez un autre jour ou créneau.'
      : a.type === 'skip_meal' && a.meal?.status === 'skipped'
        ? 'Ce repas est déjà marqué comme non cuisiné.'
        : a.type === 'mark_cooked' && a.meal?.status === 'cooked'
          ? 'Ce repas est déjà marqué comme cuisiné.'
          : undefined;
  switch (a.type) {
    case 'add_shopping_items':
      return {
        title: 'Ajouter à la liste',
        sentence: joinFr(a.items.map((i) => `${lower(i.label)}${i.quantityText ? ` (${i.quantityText})` : (i.packages ?? 1) > 1 ? ` (×${i.packages})` : ''}`)) || 'aucun article',
      };
    case 'report_missing':
      return {
        title: 'Signaler un manque',
        sentence: `${joinFr(a.items.map((i) => lower(i.label)))}${a.meal ? ` — pour ${mealName(a)}` : ''}`,
      };
    case 'set_absence': {
      const names = a.personIds.map((id) => persons.find((p) => p.id === id)?.name ?? a.personNames[a.personIds.indexOf(id)] ?? '?');
      const period = periodFr(a.startDate, a.endDate, today);
      return {
        title: 'Absence',
        sentence: `${joinFr(names) || 'personne'}, ${period}, ${slotsFr(a.slots)}${a.note ? ` (${lower(a.note)})` : ''}`,
        warning: a.personIds.length ? undefined : 'Choisissez au moins une personne.',
      };
    }
    case 'add_recipe': {
      const n = a.draft.ingredients.length;
      return { title: 'Nouvelle recette', sentence: `${a.draft.title} (${n}${NBSP}ingrédient${n > 1 ? 's' : ''})` };
    }
    case 'add_memory_fact':
      return { title: 'Retenir', sentence: a.text };
    case 'add_pantry_items':
      return {
        title: 'Placard',
        sentence: joinFr(a.items.map((i) => `${lower(i.label)}${i.expiryDate ? ` (${(i.expiryKind ?? 'dlc').toUpperCase()} ${formatDateFr(i.expiryDate, 'numeric').slice(0, 5)})` : ''}`)),
      };
    case 'skip_meal':
      if (a.action === 'postpone') {
        return {
          title: 'Reporter un repas',
          sentence: `Reporter ${mealName(a)} de ${momentFr(a.date, a.slot, today)} à ${a.targetDate ? momentFr(a.targetDate, a.targetSlot ?? a.slot, today) : 'plus tard'}`,
          warning: noMeal,
        };
      }
      return { title: 'Repas non cuisiné', sentence: `Annuler ${mealName(a)} de ${momentFr(a.date, a.slot, today)} : les produits frais iront au placard`, warning: noMeal };
    case 'mark_cooked':
      return { title: 'Repas cuisiné', sentence: `${a.meal ? a.meal.title : 'Le repas'} de ${momentFr(a.date, a.slot, today)} : c’est fait`, warning: noMeal };
    case 'swap_meal':
      return { title: 'Changer de plat', sentence: `Proposer un plat ${SWAP_MODE_PHRASE[a.mode]} à la place de ${mealName(a)} (${momentFr(a.date, a.slot, today)})`, warning: noMeal };
    case 'set_budget':
      return { title: 'Budget de la semaine', sentence: `${formatEuros(a.weeklyBudgetCents)} par semaine` };
    case 'generate_week':
      return { title: 'Menus de la semaine', sentence: `Générer les menus de la semaine (${formatWeekRange(a.weekStart)})${a.instructions ? ` : ${lower(a.instructions)}` : ''}` };
    case 'feedback': {
      const r = RATING_OPTIONS.find((o) => o.value === a.rating);
      return { title: 'Avis', sentence: `${a.meal ? a.meal.title : 'Le repas'} de ${momentFr(a.date, a.slot, today)} : ${r ? lower(r.label) : ''}`, warning: noMeal };
    }
    case 'answer':
      return { title: 'Réponse', sentence: a.text };
  }
}

/** Ton et emoji d'illustration par type d'action. */
export const ACTION_LOOK: Record<VoiceActionType, { tone: 'tomato' | 'basil' | 'saffron' | 'blueberry' | 'aubergine'; emoji: string }> = {
  add_shopping_items: { tone: 'basil', emoji: '🛒' },
  report_missing: { tone: 'tomato', emoji: '🧈' },
  set_absence: { tone: 'aubergine', emoji: '🧳' },
  add_recipe: { tone: 'saffron', emoji: '📖' },
  add_memory_fact: { tone: 'blueberry', emoji: '💡' },
  add_pantry_items: { tone: 'blueberry', emoji: '🧊' },
  skip_meal: { tone: 'saffron', emoji: '⏭️' },
  mark_cooked: { tone: 'basil', emoji: '✅' },
  swap_meal: { tone: 'aubergine', emoji: '🔄' },
  set_budget: { tone: 'basil', emoji: '💶' },
  generate_week: { tone: 'saffron', emoji: '🗓️' },
  feedback: { tone: 'tomato', emoji: '⭐' },
  answer: { tone: 'blueberry', emoji: '💬' },
};

/** Aperçu de repas à partir d'un MealDto (après modification de la date dans une carte). */
export function mealRefFromDto(m: MealDto): VoiceMealRef {
  const kindTitle: Record<MealDto['kind'], string> = { recipe: 'Repas', leftovers: 'Restes', out: 'Repas dehors', free: 'Repas libre' };
  return {
    id: m.id,
    date: m.date,
    slot: m.slot,
    title: m.titleOverride?.trim() || m.recipe?.title || kindTitle[m.kind],
    emoji: m.recipe?.emoji ?? null,
    imageUrl: m.recipe?.imageUrl ?? null,
    course: m.recipe?.course ?? null,
    recipeId: m.recipe?.id ?? null,
    kind: m.kind,
    status: m.status,
  };
}
