import { useMemo, useRef } from 'react';
import { MotionConfig, motion } from 'motion/react';
import { RefreshCw, Sparkles } from 'lucide-react';
import { errorMessage } from '@/api/client';
import { useDeals } from '@/api/queries/deals';
import { useRecipes } from '@/api/queries/recipes';
import { RecipeBookPdfButton } from '@/components/pdf/PdfButtons';
import { RecipeCard } from '@/components/recipes/RecipeCard';
import { Button, Card, EmptyState, SkeletonCard } from '@/components/ui';
import { cn } from '@/lib/cn';
import { NBSP, plural } from '@/lib/format';
import { DealRecipeFooter, DealsSection } from '@/features/deals/DealsSection';
import { dealRecipeIndex } from '@/features/deals/format';
import { AddRecipeMenu, useAddRecipeFlows } from '@/features/recipes/AddRecipeFlows';
import { RecipeFiltersBar } from '@/features/recipes/RecipeFiltersBar';
import { RecipesEmpty } from '@/features/recipes/RecipesEmpty';
import { RecipesHero } from '@/features/recipes/RecipesHero';
import { useRecipeFilters } from '@/features/recipes/useRecipeFilters';

const GRID = 'grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-3';

/** Page « Recettes » : le carnet du foyer, ses filtres et les parcours d'ajout. */
export default function RecipesPage() {
  const { filters, update, query, search, setSearch, activeCount, reset } = useRecipeFilters();
  const all = useRecipes({});
  const list = useRecipes(query);
  const flows = useAddRecipeFlows();
  const deals = useDeals();
  const dealIndex = useMemo(() => dealRecipeIndex(deals.data), [deals.data]);
  const listRef = useRef<HTMLDivElement>(null);

  const allRecipes = all.data;
  const isEmptyBook = all.isSuccess && all.data.length === 0;
  // « En promo cette semaine » : filtre local sur les bons plans ; meilleure économie d'abord sans tri choisi.
  const recipes = useMemo(() => {
    const rows = list.data ?? [];
    if (!filters.promo) return rows;
    const kept = rows.filter((r) => dealIndex.has(r.id));
    return filters.sort ? kept : [...kept].sort((a, b) => (dealIndex.get(b.id)?.savingsCents ?? 0) - (dealIndex.get(a.id)?.savingsCents ?? 0));
  }, [list.data, filters.promo, filters.sort, dealIndex]);
  const loading = list.isPending || all.isPending || (filters.promo && deals.isPending);
  const showPromoRecipes = () => {
    update({ promo: true });
    window.setTimeout(() => listRef.current?.scrollIntoView({ behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }), 60);
  };

  const actions = (
    <>
      <AddRecipeMenu items={flows.menuItems} size="lg" />
      {!isEmptyBook && <RecipeBookPdfButton variant="button" />}
    </>
  );

  return (
    <MotionConfig reducedMotion="user">
      <RecipesHero
        recipes={allRecipes}
        actions={actions}
        mobileActions={
          <div className="flex items-center gap-2">
            <AddRecipeMenu items={flows.menuItems} size="lg" fullWidth className="flex-1" />
            {!isEmptyBook && <RecipeBookPdfButton variant="icon" />}
          </div>
        }
      />
      {flows.dialogs}

      {all.isError && list.isError ? (
        <Card variant="soft">
          <EmptyState
            size="sm"
            emoji="📡"
            title="Recettes injoignables"
            description={errorMessage(list.error)}
            action={
              <Button
                variant="outline"
                leftIcon={<RefreshCw />}
                onClick={() => {
                  void all.refetch();
                  void list.refetch();
                }}
              >
                Réessayer
              </Button>
            }
          />
        </Card>
      ) : isEmptyBook ? (
        <RecipesEmpty onAction={flows.start} busy={flows.starterPending} />
      ) : (
        <>
          <DealsSection variant="recipes" onIdeas={() => flows.start('promoIdeas')} onShowPromoRecipes={showPromoRecipes} promoFilterActive={filters.promo} className="mb-6" />

          <div ref={listRef} className="scroll-mt-4" />
          <RecipeFiltersBar
            filters={filters}
            search={search}
            onSearch={setSearch}
            onChange={update}
            onReset={reset}
            activeCount={activeCount}
            all={allRecipes}
            promoCount={dealIndex.size}
            className="mb-5"
          />

          {loading ? (
            <div className={GRID} aria-busy="true" aria-label="Chargement des recettes">
              {Array.from({ length: 6 }, (_, i) => (
                <SkeletonCard key={i} className="p-0 [&>div:first-child]:rounded-none" />
              ))}
            </div>
          ) : list.isError ? (
            <Card variant="soft">
              <EmptyState
                size="sm"
                emoji="📡"
                title="La recherche n’a pas abouti"
                description={errorMessage(list.error)}
                action={
                  <Button variant="outline" leftIcon={<RefreshCw />} onClick={() => void list.refetch()}>
                    Réessayer
                  </Button>
                }
              />
            </Card>
          ) : recipes.length === 0 && filters.promo && activeCount === 1 ? (
            <Card variant="soft" className="mt-2">
              <EmptyState
                size="sm"
                emoji="🏷️"
                stickers={['🧺', '🪙']}
                title="Aucune recette en promo cette semaine"
                description="Vos produits habituels restent moins chers que les promotions Leclerc de la semaine. L’assistant peut imaginer des recettes avec les produits en promo."
                action={
                  <Button tone="aubergine" leftIcon={<Sparkles />} onClick={() => flows.start('promoIdeas')}>
                    Idées avec les promos
                  </Button>
                }
                secondaryAction={
                  <Button variant="ghost" onClick={() => update({ promo: false })}>
                    Voir toutes les recettes
                  </Button>
                }
              />
            </Card>
          ) : recipes.length === 0 ? (
            <Card variant="soft" className="mt-2">
              <EmptyState
                size="sm"
                emoji="🔎"
                stickers={['🥄', '🧂']}
                title="Aucune recette ne correspond"
                description={filters.q ? `Rien pour «${NBSP}${filters.q}${NBSP}» avec ces filtres. Essayez un autre mot, ou demandez une idée à Gemini.` : 'Retirez un filtre pour retrouver vos recettes.'}
                action={
                  <Button variant="outline" onClick={reset}>
                    Effacer les filtres
                  </Button>
                }
                secondaryAction={
                  <Button variant="ghost" onClick={() => flows.start('ideas')}>
                    Demander une idée
                  </Button>
                }
              />
            </Card>
          ) : (
            <>
              <p className={cn('mb-3 text-[13px] font-semibold text-ink-soft transition-opacity', list.isPlaceholderData && 'opacity-50')} aria-live="polite">
                {filters.promo && activeCount === 1
                  ? `${recipes.length}${NBSP}${plural(recipes.length, 'recette profite', 'recettes profitent')} des promos cette semaine`
                  : activeCount > 0
                    ? `${recipes.length}${NBSP}${plural(recipes.length, 'recette trouvée', 'recettes trouvées')}`
                    : `${recipes.length}${NBSP}${plural(recipes.length, 'recette')}`}
              </p>
              <ul className={cn(GRID, 'transition-opacity duration-200', list.isPlaceholderData && 'opacity-60')}>
                {recipes.map((r, i) => {
                  const deal = filters.promo ? dealIndex.get(r.id) : undefined;
                  return (
                    <motion.li
                      key={r.id}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.22, delay: Math.min(i, 10) * 0.035, ease: [0.22, 1, 0.36, 1] }}
                      className="flex"
                    >
                      <RecipeCard recipe={r} className="w-full" footer={deal ? <DealRecipeFooter deal={deal} inCard /> : undefined} />
                    </motion.li>
                  );
                })}
              </ul>
            </>
          )}
        </>
      )}
    </MotionConfig>
  );
}
