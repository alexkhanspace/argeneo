import type { ReactNode } from 'react';
import type { RecipeSummary } from '@shared/api-types';

/** Carte recette (photo, temps, coût, tags) — STUB, propriétaire : agent recipes. */
export interface RecipeCardProps {
  recipe: RecipeSummary;
  /** Lien (défaut /recettes/:id) ; ignoré si onClick fourni. */
  to?: string;
  onClick?: () => void;
  compact?: boolean;
  footer?: ReactNode;
  className?: string;
}
export function RecipeCard(_props: RecipeCardProps) {
  return null;
}
