import { Link } from 'react-router-dom';
import type { StatsResponse } from '@shared/api-types';
import { RecipeImage } from '@/components/recipes/RecipeImage';
import { Badge, cardClasses } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatEuros, formatMinutes, NBSP } from '@/lib/format';

const MEDALS = ['🥇', '🥈', '🥉'];

function times(n: number): string {
  return `${n}${NBSP}fois`;
}

export interface TopRecipesProps {
  topRecipes: StatsResponse['topRecipes'];
  className?: string;
}

/** Podium des plats les plus cuisinés : la première en grand (photo), les suivantes en liste. */
export function TopRecipes({ topRecipes, className }: TopRecipesProps) {
  const [first, ...others] = topRecipes;
  if (!first) return null;
  const max = first.count;
  return (
    <div className={cn('grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]', className)}>
      <Link to={`/recettes/${first.recipe.id}`} className={cn(cardClasses({ padding: 'none', interactive: true }), 'group flex flex-col overflow-hidden')}>
        <div className="relative aspect-[16/10] w-full md:aspect-auto md:min-h-[240px] md:flex-1">
          <RecipeImage recipe={first.recipe} className="absolute inset-0 size-full" />
          <span className="absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-black/65 via-black/20 to-transparent" aria-hidden="true" />
          <span className="absolute top-3 left-3 inline-flex h-9 items-center gap-1.5 rounded-full bg-surface/90 px-3 text-sm font-bold text-ink shadow-soft backdrop-blur">
            <span aria-hidden="true">{MEDALS[0]}</span> Le plus cuisiné
          </span>
          <div className="absolute inset-x-0 bottom-0 p-4 text-white">
            <p className="font-display text-[22px] leading-tight font-semibold tracking-[-0.01em] drop-shadow-[0_1px_2px_rgb(0_0_0/0.4)]">{first.recipe.title}</p>
            <p className="mt-1 text-sm font-semibold text-white/90">
              {times(first.count)} au menu
              {first.recipe.costPerServingCents !== null && ` · ${formatEuros(first.recipe.costPerServingCents)} la portion`}
            </p>
          </div>
        </div>
      </Link>

      {others.length > 0 && (
        <ol className="flex flex-col gap-2" start={2} aria-label="Autres plats les plus cuisinés">
          {others.map((r, i) => (
            <li key={r.recipe.id}>
              <Link to={`/recettes/${r.recipe.id}`} className="flex min-h-16 items-center gap-3 rounded-2xl p-2 transition-colors hover:bg-surface-2">
                <span className="tabular w-6 shrink-0 text-center text-lg leading-none font-bold text-ink-soft" aria-hidden="true">
                  {MEDALS[i + 1] ?? i + 2}
                </span>
                <RecipeImage recipe={r.recipe} className="size-14 shrink-0 rounded-2xl" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold text-ink">{r.recipe.title}</span>
                  <span className="mt-1 flex items-center gap-2">
                    <span className="block h-1.5 flex-1 overflow-hidden rounded-full bg-surface-3" aria-hidden="true">
                      <span className="block h-full rounded-full bg-tomato/70" style={{ width: `${Math.max(6, (r.count / max) * 100)}%` }} />
                    </span>
                    <span className="tabular shrink-0 text-xs font-semibold text-ink-soft">{times(r.count)}</span>
                  </span>
                </span>
                <span className="hidden shrink-0 flex-col items-end gap-1 sm:flex">
                  {r.recipe.costPerServingCents !== null && <span className="tabular text-sm font-semibold text-ink">{formatEuros(r.recipe.costPerServingCents)}</span>}
                  {r.recipe.totalMinutes !== null && <Badge tone="neutral">{formatMinutes(r.recipe.totalMinutes)}</Badge>}
                </span>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
