import type { RecipeSummary } from '@shared/api-types';

/** Photo de recette, ou visuel de repli (dégradé + emoji) — STUB, propriétaire : agent recipes. */
export interface RecipeImageProps {
  recipe: Pick<RecipeSummary, 'title' | 'emoji' | 'imageUrl' | 'course'>;
  className?: string;
}
export function RecipeImage(_props: RecipeImageProps) {
  return null;
}
