import { Plus } from 'lucide-react';
import type { MealDto } from '@shared/api-types';
import { RecipeImage } from '@/components/recipes/RecipeImage';
import { FoodVisual } from '@/components/ui';
import { cn } from '@/lib/cn';
import { foodEmojiFor, slotEmoji } from '@/lib/visual';
import { isCustomDish, isToPlan, KIND_META, mealRecipe } from './meta';

export interface MealVisualProps {
  meal: MealDto;
  className?: string;
  /** Visuel compact (vignette) : formes décoratives et pastilles réduites. */
  compact?: boolean;
  /** « À planifier » sans contour pointillé (le conteneur le dessine déjà). */
  flat?: boolean;
}

/**
 * Illustration d'un repas : photo de la recette (ou repli dégradé + emoji), plat d'origine
 * pour les restes, plat saisi à la main (emoji d'après son titre), visuels dédiés pour « dehors »,
 * « libre » et « à planifier ».
 * La taille vient de `className` (ex. « size-20 rounded-2xl », « aspect-[4/3] w-full »).
 */
export function MealVisual({ meal, className, compact, flat }: MealVisualProps) {
  if (isToPlan(meal)) {
    return (
      <div
        className={cn('relative flex items-center justify-center overflow-hidden bg-surface-2 text-ink-faint', !flat && 'border-2 border-dashed border-line-strong', className)}
        aria-hidden="true"
      >
        <span className={cn('absolute leading-none opacity-30 grayscale', compact ? 'text-2xl' : 'text-4xl')}>{slotEmoji(meal.slot)}</span>
        <span className={cn('relative inline-flex items-center justify-center rounded-full bg-surface text-tomato-ink shadow-soft', compact ? 'size-8' : 'size-10')}>
          <Plus className={compact ? 'size-4' : 'size-5'} strokeWidth={2.5} />
        </span>
      </div>
    );
  }
  const recipe = mealRecipe(meal);
  if (meal.kind === 'recipe' && recipe) return <RecipeImage recipe={recipe} className={className} />;
  if (isCustomDish(meal)) {
    const title = meal.titleOverride ?? '';
    return (
      <div className={cn('relative overflow-hidden', className)}>
        <FoodVisual seed={title} emoji={foodEmojiFor(title)} size="fill" decorations={!compact} className="absolute inset-0" />
      </div>
    );
  }
  if (meal.kind === 'leftovers') {
    return (
      <div className={cn('relative overflow-hidden', className)}>
        {recipe ? (
          <div className="absolute inset-0 saturate-[0.85]">
            <RecipeImage recipe={recipe} className="size-full" />
          </div>
        ) : (
          <FoodVisual seed="restes du frigo" emoji={KIND_META.leftovers.emoji} size="fill" decorations={!compact} className="absolute inset-0" />
        )}
        {recipe && (
          <span
            className={cn(
              'absolute right-1.5 bottom-1.5 inline-flex items-center justify-center rounded-full bg-surface/95 leading-none shadow-soft backdrop-blur',
              compact ? 'size-6 text-[13px]' : 'size-8 text-base',
            )}
            aria-hidden="true"
          >
            {KIND_META.leftovers.emoji}
          </span>
        )}
      </div>
    );
  }
  const kind = meal.kind === 'out' ? 'out' : 'free';
  return (
    <div className={cn('relative overflow-hidden', className)}>
      <FoodVisual seed={kind === 'out' ? 'resto dehors' : 'repas libre'} emoji={KIND_META[kind].emoji} size="fill" decorations={!compact} className="absolute inset-0" />
    </div>
  );
}
