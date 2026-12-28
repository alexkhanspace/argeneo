import type { RecipeListQuery, RecipeSummary } from '@shared/api-types';

/** Dialogue de choix d'une recette du foyer (recherche, filtres) — STUB, propriétaire : agent recipes. */
export interface RecipePickerDialogProps {
  open: boolean;
  onClose: () => void;
  onPick: (recipe: RecipeSummary) => void;
  title?: string;
  filter?: RecipeListQuery;
}
export function RecipePickerDialog(_props: RecipePickerDialogProps) {
  return null;
}
