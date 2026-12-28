import { useCallback, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowRight, ChevronDown, ChevronLeft, ChevronRight, RefreshCw, Sparkles } from 'lucide-react';
import type { DealPromo, DealRecipe, DealsResponse } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useDeals } from '@/api/queries/deals';
import { ProductImage } from '@/components/catalog/ProductThumb';
import { PromoBadge } from '@/components/catalog/PromoBadge';
import { RecipeCard } from '@/components/recipes/RecipeCard';
import { Badge, Button, IconButton, LinkButton, Price, Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatEuros, formatNumber, NBSP, plural, todayIso } from '@/lib/format';
import { useLocalStorage } from '@/lib/hooks';
import { endsSoon, prettyProductLabel, promoEndText, promoIngredientsText, promoUseText, savingRecipes, savingsText } from './format';

export interface DealsSectionProps {
  /**
   * dashboard : bloc de l'accueil (3 recettes, lien vers les recettes en promo) ;
   * recipes : en tête de la page Recettes, repliable (état mémorisé), bouton de filtre.
   */
  variant: 'dashboard' | 'recipes';
  /** « Idées de recettes avec les promos » (POST /recipes/suggest { usePromos: true }). */
  onIdeas: () => void;
  /** Page Recettes : active le filtre « En promo cette semaine ». */
  onShowPromoRecipes?: () => void;
  /** Le filtre « En promo cette semaine » est déjà actif (la liste des recettes est masquée ici). */
  promoFilterActive?: boolean;
  className?: string;
}

const MAX_PROMOS = { dashboard: 14, recipes: 20 } as const;
const MAX_RECIPES = { dashboard: 3, recipes: 6 } as const;

/**
 * « Bons plans de la semaine » (GET /api/deals) : carrousel des promotions Leclerc utiles en cuisine,
 * recettes du foyer qui en profitent (économie de la semaine, ingrédients en promo) et idées de
 * recettes de l'assistant avec les promos. Rien n'est affiché s'il n'y a aucune promotion utile.
 */
export function DealsSection({ variant, onIdeas, onShowPromoRecipes, promoFilterActive, className }: DealsSectionProps) {
  const deals = useDeals();
  const [open, setOpen] = useLocalStorage('kourses-recipes-deals-open', true);
  // Filtre « En promo » actif (lien « Voir les 9 » de l'accueil) : la section est repliée pour laisser
  // voir les recettes, sans changer la préférence mémorisée.
  const [override, setOverride] = useState<boolean | null>(null);
  const [lastFilter, setLastFilter] = useState(promoFilterActive);
  if (lastFilter !== promoFilterActive) {
    setLastFilter(promoFilterActive);
    setOverride(null);
  }
  const bodyId = useId();
  const collapsible = variant === 'recipes';
  const expanded = !collapsible || (override ?? (promoFilterActive ? false : open));
  const toggle = () => (promoFilterActive ? setOverride(!expanded) : setOpen(!expanded));

  if (deals.isPending) return <DealsSkeleton className={className} />;
  if (deals.isError) {
    return (
      <div className={cn('flex flex-wrap items-center gap-3 rounded-3xl border border-line/70 bg-surface-2 px-4 py-3', className)} role="status">
        <span className="text-xl" aria-hidden="true">
          🏷️
        </span>
        <p className="min-w-0 flex-1 text-[14px] text-ink-soft">
          <span className="font-semibold text-ink">Bons plans indisponibles.</span> {errorMessage(deals.error)}
        </p>
        <Button size="sm" variant="ghost" leftIcon={<RefreshCw />} onClick={() => void deals.refetch()}>
          Réessayer
        </Button>
      </div>
    );
  }

  const data = deals.data;
  const recipes = savingRecipes(data);
  if (!data.promos.length && !recipes.length) return null;

  const today = data.today || todayIso();
  const summary = summaryText(data, recipes.length);

  const title = (
    <span className="flex min-w-0 items-center gap-3">
      <span className="inline-flex size-11 shrink-0 items-center justify-center rounded-2xl bg-tomato-strong text-[22px] shadow-glow" aria-hidden="true">
        🏷️
      </span>
      <span className="min-w-0">
        <span className="block font-display text-[20px] leading-tight font-semibold tracking-[-0.015em] text-ink sm:text-[22px]">Bons plans de la semaine</span>
        <span className="mt-0.5 block text-[13px] leading-snug text-ink-soft">{summary}</span>
      </span>
    </span>
  );

  const ideasButton = (fullWidth?: boolean) => (
    <Button size={fullWidth ? 'md' : 'sm'} tone="aubergine" leftIcon={<Sparkles />} onClick={onIdeas} fullWidth={fullWidth}>
      Idées de recettes avec les promos
    </Button>
  );

  return (
    <section
      aria-labelledby={`${bodyId}-title`}
      className={cn(
        'relative overflow-hidden rounded-3xl border border-saffron/25 bg-[linear-gradient(160deg,color-mix(in_oklab,var(--color-saffron-soft)_85%,var(--color-surface)),color-mix(in_oklab,var(--color-tomato-soft)_70%,var(--color-surface)))]',
        className,
      )}
    >
      <div className="flex items-center gap-3 px-4 pt-4 pb-3 sm:px-5 sm:pt-5">
        {collapsible ? (
          <button
            type="button"
            id={`${bodyId}-title`}
            onClick={toggle}
            aria-expanded={expanded}
            aria-controls={bodyId}
            className="-m-1.5 flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-2xl p-1.5 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            {title}
            <ChevronDown className={cn('ml-auto size-5 shrink-0 text-ink-soft transition-transform duration-200', expanded && 'rotate-180')} aria-hidden="true" />
            <span className="sr-only">{expanded ? 'Replier' : 'Déplier'}</span>
          </button>
        ) : (
          <h2 id={`${bodyId}-title`} className="min-w-0 flex-1">
            {title}
          </h2>
        )}
        <div className="hidden shrink-0 sm:block">{ideasButton()}</div>
      </div>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            id={bodyId}
            initial={collapsible ? { height: 0, opacity: 0 } : false}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden"
          >
            {data.promos.length > 0 && <PromoCarousel promos={data.promos.slice(0, MAX_PROMOS[variant])} today={today} />}

            {!promoFilterActive && (
              <DealRecipesBlock
                recipes={recipes}
                max={MAX_RECIPES[variant]}
                servings={data.servings}
                action={
                  recipes.length > MAX_RECIPES[variant] || variant === 'dashboard' ? (
                    variant === 'dashboard' ? (
                      <LinkButton to="/recettes?promo=1" variant="ghost" size="sm" rightIcon={<ArrowRight />} className="-mr-2">
                        {recipes.length > MAX_RECIPES.dashboard ? `Voir les ${recipes.length}` : 'Voir en détail'}
                      </LinkButton>
                    ) : onShowPromoRecipes ? (
                      <Button variant="ghost" size="sm" rightIcon={<ArrowRight />} className="-mr-2" onClick={onShowPromoRecipes}>
                        Voir les {recipes.length}
                      </Button>
                    ) : undefined
                  ) : undefined
                }
              />
            )}

            <div className="px-4 pb-4 sm:hidden">{ideasButton(true)}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

/** « 89 promos Leclerc utiles en cuisine · 9 recettes en profitent ». */
function summaryText(data: DealsResponse, recipeCount: number): string {
  const parts: string[] = [];
  if (data.totalPromos > 0) parts.push(`${data.totalPromos}${NBSP}${plural(data.totalPromos, 'promo Leclerc utile', 'promos Leclerc utiles')} en cuisine`);
  if (recipeCount > 0) parts.push(`${recipeCount}${NBSP}${plural(recipeCount, 'recette en profite', 'recettes en profitent')}`);
  else parts.push('à cuisiner avant la fin des offres');
  return parts.join(' · ');
}

// ---------------------------------------------------------------------------
// Carrousel des promotions
// ---------------------------------------------------------------------------

function useScrollEdges(ref: RefObject<HTMLElement | null>) {
  const [edges, setEdges] = useState({ start: true, end: false });
  const update = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    setEdges({ start: el.scrollLeft <= 4, end: el.scrollLeft >= max - 4 });
  }, [ref]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    update();
    el.addEventListener('scroll', update, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    ro?.observe(el);
    return () => {
      el.removeEventListener('scroll', update);
      ro?.disconnect();
    };
  }, [ref, update]);
  return edges;
}

function PromoCarousel({ promos, today }: { promos: DealPromo[]; today: string }) {
  const ref = useRef<HTMLUListElement>(null);
  const edges = useScrollEdges(ref);
  const scroll = (dir: 1 | -1) => {
    const el = ref.current;
    if (!el) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollBy({ left: dir * Math.max(200, el.clientWidth * 0.8), behavior: reduce ? 'auto' : 'smooth' });
  };
  return (
    <div className="relative">
      <ul ref={ref} className="no-scrollbar flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pt-1 pb-4 sm:scroll-px-5 sm:px-5" aria-label="Promotions de la semaine">
        {promos.map((p) => (
          <li key={p.product.id} className="flex w-[140px] shrink-0 snap-start sm:w-[172px]">
            <DealPromoCard deal={p} today={today} />
          </li>
        ))}
      </ul>
      {/* Flèches (souris) : le défilement tactile suffit sur mobile. */}
      {!edges.start && (
        <div className="absolute top-[68px] left-2 z-[3] hidden sm:block">
          <IconButton aria-label="Promotions précédentes" icon={<ChevronLeft />} variant="surface" size="sm" onClick={() => scroll(-1)} className="shadow-card" />
        </div>
      )}
      {!edges.end && (
        <div className="absolute top-[68px] right-2 z-[3] hidden sm:block">
          <IconButton aria-label="Promotions suivantes" icon={<ChevronRight />} variant="surface" size="sm" onClick={() => scroll(1)} className="shadow-card" />
        </div>
      )}
    </div>
  );
}

/** Carte d'une promotion : photo, remise, prix barré → prix promo, fin de l'offre, usage en cuisine. */
export function DealPromoCard({ deal, today, className }: { deal: DealPromo; today: string; className?: string }) {
  const { product } = deal;
  const name = prettyProductLabel(product.label);
  const end = promoEndText(product.promo?.endsOn, today);
  const soon = endsSoon(product.promo?.endsOn, today);
  const use = promoUseText(deal);
  const loyalty = product.promo?.kind === 'loyalty';
  const saves = deal.savingsCents > 0;
  return (
    <Link
      to={`/catalogue/${product.id}`}
      className={cn(
        'group flex w-full flex-col overflow-hidden rounded-[20px] border border-line/60 bg-surface shadow-soft transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-card focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none active:translate-y-0',
        className,
      )}
      title={`${product.label} — ${deal.reason}`}
    >
      <div className="relative">
        <ProductImage product={product} className="aspect-square w-full" />
        <div className="absolute top-2 left-2 flex flex-col items-start gap-1">
          <PromoBadge promo={product.promo} size="md" className="shadow-soft" />
        </div>
        {saves && (
          <span className="absolute right-2 bottom-2 inline-flex h-6 items-center gap-1 rounded-full bg-basil-strong px-2 text-[11px] font-bold text-white shadow-soft" title="Économie sur une de vos recettes cette semaine">
            <span aria-hidden="true">💰</span>
            {savingsText(deal.savingsCents)}
          </span>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-1 p-2.5 pt-2">
        <h3 className="line-clamp-2 min-h-[2.5em] text-[13px] leading-[1.25] font-semibold text-ink group-hover:text-tomato-ink">{name}</h3>
        <div className="flex flex-wrap items-baseline gap-x-1.5">
          <Price cents={deal.dealPriceCents} previousCents={deal.regularPriceCents} tone="tomato" size="lg" />
        </div>
        {loyalty && <p className="-mt-0.5 text-[11px] font-semibold text-saffron-ink">après ticket E.Leclerc</p>}
        <div className="mt-auto flex flex-col gap-0.5 pt-0.5">
          {use && (
            <p className={cn('truncate text-[11px] font-semibold', deal.recipes.length ? 'text-basil-ink' : 'text-ink-soft')}>
              <span aria-hidden="true">{deal.recipes.length ? '🍳 ' : deal.staple ? '🧺 ' : '📖 '}</span>
              {use}
            </p>
          )}
          {end && (
            <p className={cn('text-[11px] font-semibold', soon ? 'text-danger-ink' : 'text-ink-soft')}>
              <span aria-hidden="true">⏳ </span>
              {end}
            </p>
          )}
        </div>
      </div>
    </Link>
  );
}

// ---------------------------------------------------------------------------
// Recettes qui profitent des promotions
// ---------------------------------------------------------------------------

function DealRecipesBlock({ recipes, max, servings, action }: { recipes: DealRecipe[]; max: number; servings: number; action?: ReactNode }) {
  return (
    <div className="border-t border-saffron/25 bg-surface/45 px-4 pt-3.5 pb-4 sm:px-5">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-display text-[17px] leading-tight font-semibold text-ink">Recettes qui profitent des promos</h3>
          {recipes.length > 0 && (
            <p className="mt-0.5 text-xs text-ink-soft">
              Économie si vous la cuisinez cette semaine, pour {formatNumber(servings)}
              {NBSP}
              {plural(servings, 'portion')}.
            </p>
          )}
        </div>
        {recipes.length > 0 && action && <div className="hidden shrink-0 sm:block">{action}</div>}
      </div>
      {recipes.length === 0 ? (
        <p className="flex gap-2 rounded-2xl bg-surface/80 p-3 text-[13px] leading-snug text-ink-soft">
          <span aria-hidden="true">🧮</span>
          <span>Vos produits habituels restent moins chers que les promos de la semaine{NBSP}: aucune de vos recettes n’en profite vraiment. Demandez des idées à l’assistant pour cuisiner les produits en promo.</span>
        </p>
      ) : (
        <ul className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {recipes.slice(0, max).map((d) => (
            <li key={d.recipe.id} className="flex">
              <RecipeCard recipe={d.recipe} compact className="w-full" footer={<DealRecipeFooter deal={d} />} />
            </li>
          ))}
        </ul>
      )}
      {recipes.length > 0 && action && <div className="mt-2 flex justify-end sm:hidden">{action}</div>}
    </div>
  );
}

/**
 * Pastille « −2,10 € cette semaine » et ingrédients en promotion d'une recette
 * (pied d'une RecipeCard : bloc Bons plans, filtre « En promo cette semaine »).
 * `inCard` : dans une grande carte (conteneur @container), « cette semaine » n'apparaît que si la
 * carte est assez large (grille à deux colonnes sur mobile).
 */
export function DealRecipeFooter({ deal, inCard, className }: { deal: DealRecipe; inCard?: boolean; className?: string }) {
  const perServing =
    deal.normalCostPerServingCents != null && deal.dealCostPerServingCents != null
      ? ` : ${formatEuros(deal.dealCostPerServingCents)} la portion au lieu de ${formatEuros(deal.normalCostPerServingCents)}`
      : '';
  const label = `Économie de ${formatEuros(deal.savingsCents)} pour ${formatNumber(deal.servings)} portions si vous la cuisinez cette semaine${perServing}.`;
  return (
    <div className={cn('flex min-w-0 flex-col gap-1', className)}>
      <Badge tone="basil" variant="solid" icon="💰" className="self-start" title={label} aria-label={label}>
        {savingsText(deal.savingsCents)}
        <span className={inCard ? 'hidden @min-[15rem]:inline' : undefined}> cette semaine</span>
      </Badge>
      <p className="line-clamp-1 text-xs text-ink-soft" title={deal.promoIngredients.map((i) => `${i.name} : ${i.productLabel}`).join('\n')}>
        <span aria-hidden="true">🏷️ </span>
        <span className="sr-only">En promotion{NBSP}: </span>
        {promoIngredientsText(deal)}
      </p>
    </div>
  );
}

function DealsSkeleton({ className }: { className?: string }) {
  return (
    <div className={cn('overflow-hidden rounded-3xl border border-line/60 bg-surface-2/70', className)} aria-busy="true" aria-label="Chargement des bons plans">
      <div className="flex items-center gap-3 px-4 pt-4 pb-3 sm:px-5 sm:pt-5">
        <Skeleton className="size-11 rounded-2xl" />
        <div className="flex-1 space-y-2">
          <Skeleton shape="text" className="h-5 w-48" />
          <Skeleton shape="text" className="w-64 max-w-full" />
        </div>
      </div>
      <div className="flex gap-3 overflow-hidden px-4 pb-4 sm:px-5">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="w-[140px] shrink-0 overflow-hidden rounded-[20px] border border-line/60 bg-surface sm:w-[172px]">
            <Skeleton className="aspect-square w-full rounded-none" />
            <div className="space-y-2 p-2.5">
              <Skeleton shape="text" className="w-11/12" />
              <Skeleton shape="text" className="h-5 w-1/2" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
