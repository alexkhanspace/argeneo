import { useState } from 'react';
import type { RecipeSummary } from '@shared/api-types';
import { FoodVisual } from '@/components/ui';
import { cn } from '@/lib/cn';
import { courseEmoji, foodEmojiFor } from '@/lib/visual';

/** Photo de recette, ou visuel de repli (dégradé + emoji). */
export interface RecipeImageProps {
  recipe: Pick<RecipeSummary, 'title' | 'emoji' | 'imageUrl' | 'course'>;
  className?: string;
}

/** Emoji représentant une recette : celui choisi, sinon deviné d'après le titre, sinon celui du type de plat. */
export function recipeEmoji(recipe: Pick<RecipeSummary, 'title' | 'emoji' | 'course'>): string {
  return recipe.emoji?.trim() || foodEmojiFor(recipe.title, courseEmoji(recipe.course));
}

export interface RecipeVisualProps extends RecipeImageProps {
  /** Chargement immédiat (image en tête de page) plutôt qu'à l'approche du viewport. */
  eager?: boolean;
  /** Formes décoratives du visuel de repli (défaut true). */
  decorations?: boolean;
  /** Texte alternatif de la photo (défaut : décorative, le titre est affiché à côté). */
  alt?: string;
}

type LoadStatus = 'loading' | 'loaded' | 'error';

/**
 * Implémentation partagée : la photo apparaît en fondu au-dessus du visuel de repli, qui reste
 * affiché pendant le chargement et si l'image est introuvable ou illisible.
 */
export function RecipeVisual({ recipe, className, eager, decorations = true, alt = '' }: RecipeVisualProps) {
  const [state, setState] = useState<{ url: string | null; status: LoadStatus }>({ url: recipe.imageUrl, status: 'loading' });
  const status: LoadStatus = state.url === recipe.imageUrl ? state.status : 'loading';
  const url = recipe.imageUrl;
  const showPhoto = !!url && status !== 'error';
  // Le parent peut positionner le visuel (« absolute inset-0 ») : ne pas imposer « relative » dans ce cas.
  const positioned = /(^|\s)(absolute|fixed|sticky)(\s|$)/.test(className ?? '');

  return (
    <div className={cn(!positioned && 'relative', 'isolate overflow-hidden bg-surface-3', className)}>
      {status !== 'loaded' && <FoodVisual seed={recipe.title} emoji={recipeEmoji(recipe)} size="fill" decorations={decorations} className="absolute inset-0" />}
      {showPhoto && (
        <img
          key={url}
          src={url}
          alt={alt}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          draggable={false}
          onLoad={() => setState({ url, status: 'loaded' })}
          onError={() => setState({ url, status: 'error' })}
          className={cn('absolute inset-0 size-full object-cover transition-opacity duration-300 motion-reduce:transition-none', status === 'loaded' ? 'opacity-100' : 'opacity-0')}
        />
      )}
    </div>
  );
}

/**
 * Photo de recette (object-cover) ou repli illustré. La taille et le ratio viennent de `className` :
 *   <RecipeImage recipe={r} className="aspect-[4/3] w-full rounded-2xl" />
 *   <RecipeImage recipe={r} className="size-14 rounded-2xl" />
 */
export function RecipeImage({ recipe, className }: RecipeImageProps) {
  return <RecipeVisual recipe={recipe} className={className} />;
}
