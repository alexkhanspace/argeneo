import type { ReactNode } from 'react';
import type { RecipeSummary } from '@shared/api-types';
import { Blob, FoodVisual } from '@/components/ui';
import { RecipeVisual } from '@/components/recipes/RecipeImage';
import { cn } from '@/lib/cn';
import { formatEuros, NBSP, plural } from '@/lib/format';

const PLACEHOLDER_DISHES = [
  { title: 'Curry de lentilles', emoji: '🍛' },
  { title: 'Poulet rôti', emoji: '🍗' },
  { title: 'Crêpes', emoji: '🥞' },
];

/** Trois « polaroïds » inclinés : les recettes phares du foyer (photos si disponibles). */
export function RecipeStackIllustration({ recipes, className }: { recipes: RecipeSummary[]; className?: string }) {
  const picks = [...recipes]
    .sort((a, b) => Number(!!b.imageUrl) - Number(!!a.imageUrl) || Number(b.isFavorite) - Number(a.isFavorite) || b.timesCooked - a.timesCooked)
    .slice(0, 3);
  const frames = [
    'left-0 top-6 -rotate-[9deg]',
    'left-[58px] top-0 rotate-[3deg] z-[2]',
    'left-[112px] top-9 rotate-[11deg] z-[1]',
  ];
  return (
    <div className={cn('relative h-[168px] w-[220px] shrink-0', className)} aria-hidden="true">
      <Blob className="absolute -inset-6 size-[calc(100%+3rem)]" color="var(--color-saffron-soft)" seed="recettes" />
      <Blob className="absolute -right-4 -bottom-6 size-24 rotate-45 opacity-80" color="var(--color-tomato-soft)" seed="recettes-b" />
      {frames.map((pos, i) => {
        const r = picks[i];
        return (
          <div key={i} className={cn('absolute w-[108px] rounded-[14px] bg-surface p-1.5 pb-2 shadow-lift ring-1 ring-line/70', pos)}>
            {r ? (
              <RecipeVisual recipe={r} decorations={false} className="aspect-[4/3] w-full rounded-[9px]" />
            ) : (
              <FoodVisual seed={PLACEHOLDER_DISHES[i].title} emoji={PLACEHOLDER_DISHES[i].emoji} size="fill" className="aspect-[4/3] w-full rounded-[9px]" decorations={false} />
            )}
            <p className="mt-1.5 truncate px-0.5 font-display text-[11px] leading-none font-semibold text-ink">{r?.title ?? PLACEHOLDER_DISHES[i].title}</p>
          </div>
        );
      })}
      <span className="absolute -top-2 right-1 z-[3] rotate-12 text-2xl animate-float">🌿</span>
      <span className="absolute bottom-0 left-2 z-[3] -rotate-12 text-xl animate-float [animation-delay:-3s]">🧄</span>
    </div>
  );
}

export interface RecipesHeroProps {
  recipes: RecipeSummary[] | undefined;
  /** Actions principales (bouton « Ajouter », PDF). */
  actions: ReactNode;
  /** Actions sous l'illustration sur mobile. */
  mobileActions: ReactNode;
}

/** En-tête illustré de la page Recettes : le carnet de la famille en chiffres. */
export function RecipesHero({ recipes, actions, mobileActions }: RecipesHeroProps) {
  const list = recipes ?? [];
  const total = list.length;
  const favorites = list.filter((r) => r.isFavorite).length;
  const costs = list.map((r) => r.costPerServingCents).filter((c): c is number => c !== null && c !== undefined);
  const avg = costs.length ? Math.round(costs.reduce((a, b) => a + b, 0) / costs.length) : null;
  const cooked = list.reduce((a, r) => a + r.timesCooked, 0);

  const facts: string[] = [];
  if (favorites) facts.push(`${favorites}${NBSP}${plural(favorites, 'favorite')}`);
  if (avg !== null) facts.push(`${formatEuros(avg)} la portion en moyenne`);
  if (cooked) facts.push(`${cooked}${NBSP}${plural(cooked, 'plat cuisiné', 'plats cuisinés')}`);

  return (
    <section
      aria-labelledby="recettes-titre"
      className="relative mb-6 overflow-hidden rounded-[32px] border border-tomato/15 bg-[linear-gradient(135deg,var(--color-tomato-soft)_0%,var(--color-surface)_58%,var(--color-saffron-soft)_130%)] p-5 shadow-card sm:mb-8 sm:p-7"
    >
      <span className="bg-grain pointer-events-none absolute inset-0 opacity-30 mix-blend-multiply dark:opacity-10" aria-hidden="true" />
      <div className="relative flex items-center gap-3 sm:gap-8">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold tracking-[0.1em] text-tomato-ink uppercase">Le carnet de la famille</p>
          <h1 id="recettes-titre" className="mt-1.5 font-display text-[34px] leading-[1.05] font-semibold tracking-[-0.03em] text-ink sm:text-[48px]">
            Recettes
          </h1>
          <p className="mt-2 font-display text-[22px] leading-none font-semibold text-ink tabular sm:text-[26px]">
            {recipes ? total : '…'}
            <span className="ml-1.5 font-sans text-[15px] font-semibold tracking-normal text-ink-soft sm:text-base">{plural(total, 'recette')}</span>
          </p>
          {facts.length > 0 && <p className="mt-2 max-w-md text-[14px] leading-snug font-medium text-ink-soft sm:text-[15px]">{facts.join(' · ')}</p>}
          <div className="mt-5 hidden flex-wrap items-center gap-2 sm:flex">{actions}</div>
        </div>
        <div className="relative mr-1 h-[112px] w-[146px] shrink-0 sm:mr-3 sm:h-[168px] sm:w-[220px]">
          <RecipeStackIllustration recipes={list} className="absolute top-0 left-0 origin-top-left scale-[0.66] sm:scale-100" />
        </div>
      </div>
      <div className="relative mt-4 flex flex-col gap-2 sm:hidden">{mobileActions}</div>
    </section>
  );
}
