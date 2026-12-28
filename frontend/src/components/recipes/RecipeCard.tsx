import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Heart, Sparkles } from 'lucide-react';
import type { RecipeSummary } from '@shared/api-types';
import { MinutesBadge } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatEuros, NBSP } from '@/lib/format';
import { DIFFICULTY_LABEL } from '@/features/recipes/constants';
import { FavoriteButton } from '@/features/recipes/FavoriteButton';
import { isNewRecipe, ratingLook, ratingText, totalMinutesOf } from '@/features/recipes/format';
import { RecipeVisual } from './RecipeImage';

/** Carte recette (photo, temps, coût, tags). */
export interface RecipeCardProps {
  recipe: RecipeSummary;
  /** Lien (défaut /recettes/:id) ; ignoré si onClick fourni. */
  to?: string;
  onClick?: () => void;
  compact?: boolean;
  footer?: ReactNode;
  className?: string;
}

/** Coût par portion lisible (« ≈ » si une part notable des ingrédients n'est pas chiffrée). */
function perServingText(r: RecipeSummary): string | null {
  if (r.costPerServingCents === null || r.costPerServingCents === undefined) return null;
  const approx = r.costCoverage !== undefined && r.costCoverage < 0.8;
  return `${approx ? `≈${NBSP}` : ''}${formatEuros(r.costPerServingCents)}`;
}

/** Titre cliquable « étiré » sur toute la carte (les boutons internes restent cliquables au-dessus). */
function StretchedTitle({ recipe, to, onClick, className }: { recipe: RecipeSummary; to?: string; onClick?: () => void; className?: string }) {
  const stretch = "focus-visible:outline-none after:absolute after:inset-0 after:z-[1] after:rounded-[inherit] after:content-['']";
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={cn('text-left', stretch, className)}>
        {recipe.title}
      </button>
    );
  }
  return (
    <Link to={to ?? `/recettes/${recipe.id}`} className={cn(stretch, className)}>
      {recipe.title}
    </Link>
  );
}

function Rating({ recipe, className }: { recipe: RecipeSummary; className?: string }) {
  const look = ratingLook(recipe.avgRating);
  if (!look || recipe.avgRating === null) return null;
  return (
    <span className={cn('tabular inline-flex items-center gap-1', className)} title={`Note moyenne${NBSP}: ${ratingText(recipe.avgRating)}`}>
      <span aria-hidden="true">{look.emoji}</span>
      <span className="sr-only">Note moyenne{NBSP}:</span>
      {ratingText(recipe.avgRating)}
    </span>
  );
}

/**
 * Carte d'une recette.
 *   <RecipeCard recipe={r} />                         // carte visuelle (photo 4:3), lien vers la fiche
 *   <RecipeCard recipe={r} compact onClick={pick} />  // ligne compacte (choix d'une recette)
 * En mode lien, le cœur bascule le favori ; avec onClick, il n'est qu'un indicateur.
 */
export function RecipeCard({ recipe, to, onClick, compact, footer, className }: RecipeCardProps) {
  const minutes = totalMinutesOf(recipe);
  const cost = perServingText(recipe);
  const isNew = isNewRecipe(recipe);
  const ringOnFocus = 'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-canvas';

  if (compact) {
    return (
      <article
        className={cn(
          'group relative flex min-h-[88px] items-center gap-3 rounded-2xl border border-line/70 bg-surface p-2.5 pr-3 shadow-soft transition-[box-shadow,transform,border-color] duration-200 hover:-translate-y-px hover:border-line-strong hover:shadow-card active:translate-y-0',
          ringOnFocus,
          className,
        )}
      >
        <div className="relative shrink-0">
          <RecipeVisual recipe={recipe} decorations={false} className="size-16 rounded-xl sm:size-[72px]" />
          {recipe.isFavorite && (
            <span className="absolute -top-1.5 -right-1.5 inline-flex size-6 items-center justify-center rounded-full bg-surface text-tomato-strong shadow-soft" title="Favori">
              <Heart className="size-3.5" fill="currentColor" aria-hidden="true" />
              <span className="sr-only">Favori</span>
            </span>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="line-clamp-2 text-[15px] leading-snug font-semibold text-ink">
            <StretchedTitle recipe={recipe} to={to} onClick={onClick} />
          </h3>
          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-ink-soft">
            <MinutesBadge minutes={minutes} variant="plain" />
            {cost && (
              <span className="tabular font-semibold text-ink">
                {cost}
                <span className="font-medium text-ink-soft">/pers.</span>
              </span>
            )}
            <Rating recipe={recipe} />
            {isNew && <span className="font-semibold text-saffron-ink">Nouveau</span>}
          </div>
          {footer && <div className="relative z-[2] mt-1.5">{footer}</div>}
        </div>
      </article>
    );
  }

  const tags = recipe.tags.slice(0, 3);
  const moreTags = recipe.tags.length - tags.length;

  return (
    <article
      className={cn(
        '@container group relative flex flex-col overflow-hidden rounded-[22px] border border-line/70 bg-surface shadow-card transition-[transform,box-shadow] duration-200 ease-[var(--ease-out-soft)] hover:-translate-y-0.5 hover:shadow-lift active:translate-y-0 @min-[15rem]:rounded-3xl',
        ringOnFocus,
        className,
      )}
    >
      <div className="relative">
        <RecipeVisual
          recipe={recipe}
          className="aspect-[4/3] w-full [&_img]:transition-[transform,opacity] [&_img]:duration-500 group-hover:[&_img]:scale-[1.04] motion-reduce:group-hover:[&_img]:scale-100"
        />
        <span className="pointer-events-none absolute inset-x-0 bottom-0 h-2/5 bg-gradient-to-t from-black/30 to-transparent" aria-hidden="true" />
        <div className="absolute top-2 left-2 flex items-center gap-1.5 @min-[15rem]:top-2.5 @min-[15rem]:left-2.5">
          <MinutesBadge minutes={minutes} variant="surface" />
        </div>
        <div className="absolute top-1.5 right-1.5 z-[2] @min-[15rem]:top-2 @min-[15rem]:right-2">
          {onClick ? (
            recipe.isFavorite && (
              <span className="inline-flex size-9 items-center justify-center rounded-full bg-surface/90 text-tomato-strong shadow-soft backdrop-blur" title="Favori">
                <Heart className="size-[18px]" fill="currentColor" aria-hidden="true" />
                <span className="sr-only">Favori</span>
              </span>
            )
          ) : (
            <FavoriteButton recipeId={recipe.id} title={recipe.title} isFavorite={recipe.isFavorite} size="sm" />
          )}
        </div>
        <div className="absolute inset-x-2 bottom-2 flex items-end justify-between gap-1.5 @min-[15rem]:inset-x-2.5 @min-[15rem]:bottom-2.5 @min-[15rem]:gap-2">
          <div className="flex min-w-0 flex-wrap gap-1">
            {isNew && (
              <span className="inline-flex h-6 min-w-6 items-center justify-center gap-1 rounded-full bg-saffron-strong text-xs font-bold text-[#2b2118] shadow-soft @min-[15rem]:px-2.5" title="Jamais cuisinée">
                <span aria-hidden="true">🌱</span>
                <span className="sr-only @min-[15rem]:not-sr-only">Nouveau</span>
              </span>
            )}
            {recipe.origin === 'gemini' && (
              <span className="inline-flex h-6 min-w-6 items-center justify-center gap-1 rounded-full bg-aubergine-strong text-xs font-bold text-white shadow-soft @min-[15rem]:px-2.5" title="Idée de Gemini">
                <Sparkles className="size-3.5" aria-hidden="true" />
                <span className="sr-only @min-[15rem]:not-sr-only">Idée IA</span>
              </span>
            )}
          </div>
          {cost && (
            <span className="tabular inline-flex h-6 shrink-0 items-center gap-0.5 rounded-full bg-surface/95 px-2 font-display text-[13px] leading-none font-semibold text-ink shadow-soft backdrop-blur @min-[15rem]:h-7 @min-[15rem]:px-2.5 @min-[15rem]:text-[15px]">
              {cost}
              <span className="font-sans text-[10px] font-semibold text-ink-soft @min-[15rem]:text-[11px]">/pers.</span>
            </span>
          )}
        </div>
      </div>
      <div className="flex flex-1 flex-col p-3 @min-[15rem]:p-4 @min-[15rem]:pt-3.5">
        <h3 className="line-clamp-2 font-display text-[15px] leading-tight font-semibold tracking-[-0.01em] text-ink @min-[15rem]:text-[19px] @min-[15rem]:leading-snug">
          <StretchedTitle recipe={recipe} to={to} onClick={onClick} />
        </h3>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-medium text-ink-soft @min-[15rem]:mt-1.5 @min-[15rem]:gap-x-2.5 @min-[15rem]:text-[13px]">
          <Rating recipe={recipe} className="font-semibold text-ink" />
          {recipe.timesCooked > 0 && (
            <span>
              {recipe.timesCooked}
              {NBSP}fois
            </span>
          )}
          {recipe.difficulty && <span>{DIFFICULTY_LABEL[recipe.difficulty]}</span>}
          <span className="hidden @min-[15rem]:inline">
            {recipe.servings}
            {NBSP}pers.
          </span>
        </div>
        {tags.length > 0 && (
          <ul className="mt-3 hidden flex-wrap gap-1.5 @min-[15rem]:flex" aria-label="Mots-clés">
            {tags.map((t) => (
              <li key={t} className="inline-flex h-6 max-w-[10rem] items-center truncate rounded-full bg-surface-3/80 px-2.5 text-xs font-semibold text-ink-soft">
                {t}
              </li>
            ))}
            {moreTags > 0 && <li className="inline-flex h-6 items-center rounded-full px-1.5 text-xs font-semibold text-ink-faint">+{moreTags}</li>}
          </ul>
        )}
        {footer && <div className="relative z-[2] mt-auto pt-3">{footer}</div>}
      </div>
    </article>
  );
}
