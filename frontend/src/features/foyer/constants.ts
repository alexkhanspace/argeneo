import type { HouseholdSettings, MealSlot, Sex } from '@shared/api-types';

/** Emojis proposés comme avatar d'une personne. */
export const AVATAR_EMOJIS = [
  '🦊', '🐻', '🐼', '🐨', '🐯', '🦁', '🐸', '🐵',
  '🐰', '🐱', '🐶', '🦄', '🐙', '🦉', '🐝', '🐞',
  '🐢', '🐧', '🦋', '🐳', '🌻', '🌈', '⭐', '🚀',
  '⚽', '🎸', '🎨', '📚', '🍕', '👑', '🍓', '🥑',
];

/** Couleurs d'accent des personnes (assez claires pour un texte foncé AA). */
export const PERSON_COLORS: { value: string; label: string }[] = [
  { value: '#FFB3A1', label: 'Tomate' },
  { value: '#FFD37A', label: 'Safran' },
  { value: '#A9DFA6', label: 'Basilic' },
  { value: '#AFC0FF', label: 'Myrtille' },
  { value: '#D5B6F5', label: 'Lavande' },
  { value: '#FFB8CD', label: 'Framboise' },
  { value: '#93E0D5', label: 'Lagon' },
  { value: '#F6C795', label: 'Caramel' },
  { value: '#D9E88A', label: 'Pistache' },
  { value: '#CFC6BB', label: 'Grège' },
];

/** Couleur et emoji par défaut de la n-ième personne (variés pour les distinguer d'emblée). */
export function defaultLookFor(index: number): { color: string; avatar: string } {
  const avatars = ['🦊', '🐻', '🐰', '🐼', '🦁', '🐸', '🦉', '🐙', '🐯', '🐨'];
  return { color: PERSON_COLORS[index % PERSON_COLORS.length].value, avatar: avatars[index % avatars.length] };
}

/**
 * Valeurs affichées quand un réglage n'est pas défini : ce sont celles qu'applique le serveur
 * (temps max 30 / 60 min, 1 nouvelle recette par semaine, pas de photo automatique, mode économies
 * désactivé).
 */
export const SETTINGS_DEFAULTS: Required<Omit<HouseholdSettings, 'plannerInstructions'>> & { plannerInstructions: string } = {
  weekdayMaxMinutes: 30,
  weekendMaxMinutes: 60,
  newRecipesPerWeek: 1,
  shoppingDay: 6,
  plannedLeftovers: false,
  budgetLevel: 'equilibre',
  autoRecipeImages: false,
  economyMode: false,
  quality: { priority: 'equilibre' },
  plannerInstructions: '',
};

export const MAX_PLANNER_INSTRUCTIONS = 1000;

export const WEEKDAYS: { value: number; short: string; long: string }[] = [
  { value: 1, short: 'Lun', long: 'lundi' },
  { value: 2, short: 'Mar', long: 'mardi' },
  { value: 3, short: 'Mer', long: 'mercredi' },
  { value: 4, short: 'Jeu', long: 'jeudi' },
  { value: 5, short: 'Ven', long: 'vendredi' },
  { value: 6, short: 'Sam', long: 'samedi' },
  { value: 7, short: 'Dim', long: 'dimanche' },
];

export type BudgetLevel = NonNullable<HouseholdSettings['budgetLevel']>;

export const BUDGET_LEVELS: { code: BudgetLevel; label: string; emoji: string; description: string }[] = [
  { code: 'economique', label: 'Économique', emoji: '🪙', description: 'Produits simples, marques distributeur, plats de saison.' },
  { code: 'equilibre', label: 'Équilibré', emoji: '⚖️', description: 'Le bon compromis entre qualité, variété et prix.' },
  { code: 'confort', label: 'Confort', emoji: '✨', description: 'Plus de produits frais, de bio et de marques.' },
];

export function budgetLevelLabel(level: BudgetLevel | null | undefined): string {
  return BUDGET_LEVELS.find((l) => l.code === level)?.label ?? 'Équilibré';
}

export const SEX_OPTIONS: { value: Sex; label: string }[] = [
  { value: 'f', label: 'Femme' },
  { value: 'm', label: 'Homme' },
  { value: 'x', label: 'Autre' },
];

/** Créneaux de repas : libellés et emojis de l'interface foyer. */
export const MEAL_SLOT_OPTIONS: { value: MealSlot; label: string; emoji: string; hint: string }[] = [
  { value: 'breakfast', label: 'Petit-déjeuner', emoji: '🥐', hint: 'Tartines, porridge, œufs…' },
  { value: 'lunch', label: 'Midi', emoji: '☀️', hint: 'Déjeuner à la maison' },
  { value: 'dinner', label: 'Soir', emoji: '🌙', hint: 'Le dîner en famille' },
];

/** Durées proposées pour le temps maximal de préparation + cuisson. */
export const MINUTES_PRESETS = [15, 20, 30, 45, 60, 90];

/** Bornes (contrat API). */
export const LIMITS = {
  nameMax: 60,
  householdNameMax: 80,
  weightMin: 2,
  weightMax: 300,
  heightMin: 40,
  heightMax: 250,
  ageMax: 120,
  sportMax: 500,
  notesMax: 1000,
  prefMax: 30,
  minutesMin: 5,
  minutesMax: 600,
  budgetMaxCents: 1_000_000,
} as const;
