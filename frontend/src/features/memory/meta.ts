import type { LucideIcon } from 'lucide-react';
import { ChefHat, HeartPulse, Hourglass, Repeat, Smile, StickyNote } from 'lucide-react';
import type { EventType, MemoryCategory, MemoryFactSource } from '@shared/api-types';
import type { BrandTone } from '@/lib/visual';

/** Présentation d'une catégorie de fait (icône, emoji, teinte, libellés). */
export interface CategoryMeta {
  value: MemoryCategory;
  label: string;
  /** Libellé au pluriel (filtres, compteurs). */
  plural: string;
  emoji: string;
  icon: LucideIcon;
  tone: BrandTone | 'neutral';
  /** Exemple montré dans l'éditeur. */
  example: string;
}

export const CATEGORIES: CategoryMeta[] = [
  { value: 'preference', label: 'Goût', plural: 'Goûts', emoji: '😋', icon: Smile, tone: 'tomato', example: 'Léa adore les lasagnes, n’aime pas les champignons' },
  { value: 'habit', label: 'Habitude', plural: 'Habitudes', emoji: '🗓️', icon: Repeat, tone: 'blueberry', example: 'Le vendredi soir, c’est pizza maison' },
  { value: 'constraint', label: 'Contrainte', plural: 'Contraintes', emoji: '⏳', icon: Hourglass, tone: 'saffron', example: 'Le mercredi, moins de 20 min de cuisine' },
  { value: 'health', label: 'Santé', plural: 'Santé', emoji: '🩺', icon: HeartPulse, tone: 'aubergine', example: 'Paul est allergique aux fruits à coque' },
  { value: 'kitchen', label: 'Cuisine', plural: 'Cuisine', emoji: '🍳', icon: ChefHat, tone: 'basil', example: 'On a un robot cuiseur et pas de micro-ondes' },
  { value: 'other', label: 'Autre', plural: 'Autres', emoji: '📝', icon: StickyNote, tone: 'neutral', example: 'On fait les courses le samedi matin' },
];

export const CATEGORY_BY_VALUE = Object.fromEntries(CATEGORIES.map((c) => [c.value, c])) as Record<MemoryCategory, CategoryMeta>;

/** Origine d'un fait, telle qu'affichée sous le texte. */
export const SOURCE_LABELS: Record<MemoryFactSource, string> = {
  user: 'ajouté à la main',
  voice: 'dicté au micro',
  feedback: 'appris de vos avis',
  gemini: 'proposé par l’assistant',
  system: 'proposé par Kourses',
};

export const SOURCE_EMOJIS: Record<MemoryFactSource, string> = {
  user: '✍️',
  voice: '🎙️',
  feedback: '💬',
  gemini: '✨',
  system: '🔎',
};

/** Longueurs acceptées par le serveur (après nettoyage des espaces). */
export const FACT_TEXT_MIN = 3;
export const FACT_TEXT_MAX = 300;

// ---------------------------------------------------------------------------
// Journal d'activité
// ---------------------------------------------------------------------------

export interface EventMeta {
  emoji: string;
  tone: BrandTone | 'neutral';
  /** Libellé court (lecteurs d'écran, info-bulle). */
  label: string;
}

export const EVENT_META: Record<EventType, EventMeta> = {
  menu_generated: { emoji: '🗓️', tone: 'tomato', label: 'Menu généré' },
  meal_cooked: { emoji: '🍲', tone: 'basil', label: 'Repas cuisiné' },
  meal_skipped: { emoji: '⏭️', tone: 'saffron', label: 'Repas non cuisiné' },
  meal_moved: { emoji: '🔀', tone: 'blueberry', label: 'Repas déplacé' },
  meal_feedback: { emoji: '⭐', tone: 'saffron', label: 'Avis sur un repas' },
  recipe_created: { emoji: '📖', tone: 'tomato', label: 'Recette ajoutée' },
  recipe_updated: { emoji: '✏️', tone: 'neutral', label: 'Recette modifiée' },
  list_generated: { emoji: '📝', tone: 'blueberry', label: 'Liste de courses' },
  list_completed: { emoji: '🛒', tone: 'basil', label: 'Courses terminées' },
  item_missing: { emoji: '🫙', tone: 'tomato', label: 'Article manquant' },
  pantry_added: { emoji: '🧊', tone: 'blueberry', label: 'Ajout au placard' },
  pantry_used: { emoji: '✅', tone: 'basil', label: 'Produit utilisé' },
  pantry_thrown: { emoji: '🗑️', tone: 'neutral', label: 'Produit jeté' },
  absence_added: { emoji: '🧳', tone: 'aubergine', label: 'Absence' },
  voice_command: { emoji: '🎙️', tone: 'aubergine', label: 'Commande vocale' },
  memory_added: { emoji: '🧠', tone: 'aubergine', label: 'Fait retenu' },
  expense_added: { emoji: '🧾', tone: 'basil', label: 'Dépense' },
  catalog_imported: { emoji: '🏷️', tone: 'neutral', label: 'Catalogue importé' },
  invite_created: { emoji: '💌', tone: 'tomato', label: 'Invitation envoyée' },
  invite_used: { emoji: '🏡', tone: 'basil', label: 'Nouveau foyer invité' },
};

/** Filtres du journal : groupes de types (une puce par groupe). */
export interface EventFilter {
  value: string;
  label: string;
  emoji: string;
  types: EventType[];
}

export const EVENT_FILTERS: EventFilter[] = [
  { value: 'repas', label: 'Repas', emoji: '🍽️', types: ['meal_cooked', 'meal_skipped', 'meal_moved', 'meal_feedback', 'menu_generated'] },
  { value: 'courses', label: 'Courses et dépenses', emoji: '🛒', types: ['list_generated', 'list_completed', 'item_missing', 'expense_added'] },
  { value: 'placard', label: 'Placard', emoji: '🧊', types: ['pantry_added', 'pantry_used', 'pantry_thrown'] },
  { value: 'recettes', label: 'Recettes', emoji: '📖', types: ['recipe_created', 'recipe_updated'] },
  { value: 'foyer', label: 'Foyer et mémoire', emoji: '🏠', types: ['absence_added', 'memory_added', 'voice_command', 'catalog_imported'] },
];

/** Classes de pastille (fond + texte) par teinte, y compris « neutral ». */
export const TONE_BUBBLE: Record<BrandTone | 'neutral', string> = {
  neutral: 'bg-surface-3 text-ink-soft',
  tomato: 'bg-tomato-soft text-tomato-ink',
  basil: 'bg-basil-soft text-basil-ink',
  saffron: 'bg-saffron-soft text-saffron-ink',
  blueberry: 'bg-blueberry-soft text-blueberry-ink',
  aubergine: 'bg-aubergine-soft text-aubergine-ink',
};
