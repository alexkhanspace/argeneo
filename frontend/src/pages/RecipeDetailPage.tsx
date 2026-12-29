import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { MotionConfig, motion } from 'motion/react';
import { toast } from 'sonner';
import { ArrowLeft, ChefHat, Copy, MoreHorizontal, Pencil, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
import type { MealSlot, RecipeCourse, RecipeDetail } from '@shared/api-types';
import { ApiError, errorMessage } from '@/api/client';
import { useAuthStatus } from '@/api/queries/auth';
import { usePersons } from '@/api/queries/household';
import { useDeleteRecipe, usePatchRecipe, useRecipe } from '@/api/queries/recipes';
import { RecipePdfButton } from '@/components/pdf/PdfButtons';
import { Button, Card, DropdownMenu, EmptyState, IconButton, LinkButton, Skeleton, SkeletonText, useConfirm, type DropdownItem } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatMinutes, NBSP } from '@/lib/format';
import { COURSE_BY_CODE, DIFFICULTY_LABEL, ORIGIN_LABEL, SLOT_OPTIONS } from '@/features/recipes/constants';
import { CookingMode } from '@/features/recipes/detail/CookingMode';
import { IngredientsSection } from '@/features/recipes/detail/IngredientsSection';
import { NutritionBadge, NutritionPanel } from '@/features/nutrition';
import { AllergenFacts, HistoryCard } from '@/features/recipes/detail/RecipeFacts';
import { RecipeHeroMedia } from '@/features/recipes/detail/RecipeHeroMedia';
import { ServingsCostCard } from '@/features/recipes/detail/ServingsCostCard';
import { StepsSection } from '@/features/recipes/detail/StepsSection';
import { useStepProgress } from '@/features/recipes/detail/useStepProgress';
import type { RecipeEditorLocationState } from '@/features/recipes/draft';
import { FavoriteButton } from '@/features/recipes/FavoriteButton';
import { quoted } from '@/features/recipes/format';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NUTRITION_ANCHOR = 'valeurs-nutritionnelles';
/** Plats qui ne font pas un repas à eux seuls : pas de jugement « léger / copieux ». */
const PARTIAL_COURSES: RecipeCourse[] = ['dessert', 'starter', 'side', 'snack'];

/** Créneau de référence d'une recette pour le repère d'énergie (null : repas principal). */
function nutritionSlot(recipe: RecipeDetail): MealSlot | null {
  if (recipe.course === 'breakfast') return 'breakfast';
  return recipe.mealSlots.length === 1 ? recipe.mealSlots[0] : null;
}

/** Page « Recette » : photo, portions et coût, ingrédients chiffrés, étapes, mode cuisine. */
export default function RecipeDetailPage() {
  const { id = '' } = useParams();
  const validId = UUID_RE.test(id);
  const [params, setParams] = useSearchParams();
  const requested = Number(params.get('servings'));
  const servingsParam = Number.isInteger(requested) && requested >= 1 && requested <= 50 ? requested : null;
  const query = useRecipe(validId ? id : null, servingsParam);
  const recipe = query.data;

  if (!validId || (query.isError && query.error instanceof ApiError && (query.error.status === 404 || query.error.status === 400))) {
    return (
      <Card variant="soft" className="mt-4">
        <EmptyState
          emoji="🍳"
          stickers={['❓', '🥄']}
          title="Recette introuvable"
          description="Elle a peut-être été supprimée, ou le lien est incomplet."
          action={
            <LinkButton to="/recettes" leftIcon={<ArrowLeft />}>
              Retour aux recettes
            </LinkButton>
          }
        />
      </Card>
    );
  }
  if (query.isError && !recipe) {
    return (
      <Card variant="soft" className="mt-4">
        <EmptyState
          emoji="📡"
          title="Impossible d’afficher la recette"
          description={errorMessage(query.error)}
          action={
            <Button variant="outline" leftIcon={<RefreshCw />} onClick={() => void query.refetch()}>
              Réessayer
            </Button>
          }
        />
      </Card>
    );
  }
  if (!recipe) return <DetailSkeleton />;

  const servings = servingsParam ?? recipe.servings;
  const setServings = (n: number) => {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (n === recipe.servings) next.delete('servings');
        else next.set('servings', String(n));
        return next;
      },
      { replace: true },
    );
  };

  return <RecipeView key={recipe.id} recipe={recipe} servings={servings} onServingsChange={setServings} updating={query.isFetching && query.isPlaceholderData} />;
}

interface RecipeViewProps {
  recipe: RecipeDetail;
  servings: number;
  onServingsChange: (n: number) => void;
  updating: boolean;
}

function RecipeView({ recipe, servings, onServingsChange, updating }: RecipeViewProps) {
  const navigate = useNavigate();
  const confirm = useConfirm();
  const del = useDeleteRecipe();
  const patch = usePatchRecipe();
  const persons = usePersons();
  const status = useAuthStatus();
  const aiReady = status.data?.geminiConfigured ?? false;
  const activePersons = persons.data?.filter((p) => p.isActive) ?? [];
  const householdSize = persons.data ? activePersons.length || null : null;
  const fullMeal = !PARTIAL_COURSES.includes(recipe.course);
  const slot = nutritionSlot(recipe);
  const scrollToNutrition = () => document.getElementById(NUTRITION_ANCHOR)?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  const progress = useStepProgress(recipe.id, recipe.steps.length);
  const [cooking, setCooking] = useState(false);

  const course = COURSE_BY_CODE[recipe.course];
  const origin = ORIGIN_LABEL[recipe.origin];
  const total = recipe.totalMinutes ?? ((recipe.prepMinutes ?? 0) + (recipe.cookMinutes ?? 0) || null);

  const restore = () =>
    patch.mutate(
      { id: recipe.id, patch: { archived: false } },
      {
        onSuccess: () => toast.success(`${quoted(recipe.title)} est de retour dans vos recettes`),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );

  const onDelete = async () => {
    const ok = await confirm({
      title: `Supprimer ${quoted(recipe.title)}${NBSP}?`,
      description: 'Elle disparaît du carnet et ne sera plus proposée dans les menus. Les repas passés la conservent.',
      confirmLabel: 'Supprimer',
      emoji: '🗑️',
    });
    if (!ok) return;
    del.mutate(recipe.id, {
      onSuccess: () => {
        navigate('/recettes');
        toast.success(`${quoted(recipe.title)} supprimée`, { action: { label: 'Annuler', onClick: restore }, duration: 8000 });
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  };

  const duplicate = () => {
    const state: RecipeEditorLocationState = {
      draft: {
        title: `${recipe.title} (copie)`.slice(0, 120),
        description: recipe.description,
        emoji: recipe.emoji,
        // Les quantités reçues sont celles affichées (?servings=N) : la copie garde ces portions.
        servings: recipe.scaledServings,
        prepMinutes: recipe.prepMinutes,
        cookMinutes: recipe.cookMinutes,
        difficulty: recipe.difficulty,
        course: recipe.course,
        mealSlots: recipe.mealSlots,
        tags: recipe.tags,
        cuisine: recipe.cuisine,
        steps: recipe.steps,
        allergens: recipe.allergens,
        dietFlags: recipe.dietFlags,
        origin: 'family',
        sourceNote: recipe.sourceNote,
        nutritionPerServing: recipe.nutritionPerServing,
        ingredients: recipe.ingredients.map((i) => ({
          name: i.name,
          quantity: i.quantity,
          unit: i.unit,
          gramsPerPiece: i.gramsPerPiece,
          optional: i.optional,
          pantryStaple: i.pantryStaple,
          rayonHint: i.rayonHint,
          note: i.note,
        })),
      },
    };
    navigate('/recettes/nouvelle', { state });
  };

  const menuItems: DropdownItem[] = [
    { label: 'Modifier', icon: <Pencil />, onSelect: () => navigate(`/recettes/${recipe.id}/modifier`) },
    { label: 'Dupliquer', icon: <Copy />, onSelect: duplicate },
    'separator',
    recipe.archived
      ? { label: 'Restaurer', icon: <RotateCcw />, onSelect: restore }
      : { label: 'Supprimer', icon: <Trash2 />, tone: 'danger', onSelect: () => void onDelete() },
  ];

  const metas = [
    { label: 'Préparation', value: recipe.prepMinutes ? formatMinutes(recipe.prepMinutes) : '—', emoji: '🔪' },
    { label: 'Cuisson', value: recipe.cookMinutes ? formatMinutes(recipe.cookMinutes) : recipe.cookMinutes === 0 ? 'Sans' : '—', emoji: '🔥' },
    { label: 'Total', value: total ? formatMinutes(total) : '—', emoji: '⏱️' },
    { label: 'Niveau', value: recipe.difficulty ? DIFFICULTY_LABEL[recipe.difficulty] : '—', emoji: recipe.difficulty === 3 ? '🧑‍🍳' : recipe.difficulty === 2 ? '👌' : '🙂' },
  ];

  return (
    <MotionConfig reducedMotion="user">
      <div className="mb-5 hidden items-center justify-between gap-3 lg:flex">
        <Link to="/recettes" className="inline-flex h-11 items-center gap-2 rounded-full pr-4 pl-2 text-[15px] font-semibold text-ink-soft transition-colors hover:bg-surface-3 hover:text-ink">
          <ArrowLeft className="size-5" aria-hidden="true" />
          Recettes
        </Link>
        <div className="flex items-center gap-2">
          <FavoriteButton recipeId={recipe.id} title={recipe.title} isFavorite={recipe.isFavorite} variant="outline" />
          <RecipePdfButton recipeId={recipe.id} servings={servings} variant="icon" />
          <LinkButton to={`/recettes/${recipe.id}/modifier`} variant="outline" leftIcon={<Pencil />}>
            Modifier
          </LinkButton>
          <DropdownMenu label="Plus d’actions" items={menuItems} />
        </div>
      </div>

      {recipe.archived && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-saffron/40 bg-saffron-soft px-4 py-3 text-saffron-ink" role="status">
          <p className="text-sm font-semibold">Cette recette a été supprimée du carnet. Elle reste visible ici pour l’historique.</p>
          <Button size="sm" variant="outline" leftIcon={<RotateCcw />} onClick={restore} loading={patch.isPending}>
            Restaurer
          </Button>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] lg:items-start lg:gap-10">
        <RecipeHeroMedia
          recipe={recipe}
          aiReady={aiReady}
          className="-mx-4 -mt-[max(1.25rem,env(safe-area-inset-top))] aspect-[4/3] rounded-b-[28px] shadow-card sm:mx-0 sm:mt-0 sm:rounded-[32px] lg:sticky lg:top-8"
          overlay={
            <div className="absolute inset-x-3 top-[max(0.75rem,env(safe-area-inset-top))] z-[2] flex items-center justify-between lg:hidden">
              <IconButton aria-label="Retour aux recettes" icon={<ArrowLeft />} variant="surface" onClick={() => (window.history.state?.idx > 0 ? navigate(-1) : navigate('/recettes'))} />
              <div className="flex items-center gap-2">
                <FavoriteButton recipeId={recipe.id} title={recipe.title} isFavorite={recipe.isFavorite} />
                <DropdownMenu label="Plus d’actions" items={menuItems} trigger={<IconButton aria-label="Plus d’actions" icon={<MoreHorizontal />} variant="surface" />} />
              </div>
            </div>
          }
        />

        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }} className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-bold tracking-[0.08em] text-tomato-ink uppercase">
            <span>
              <span aria-hidden="true">{course.emoji} </span>
              {course.label}
            </span>
            <span className="text-ink-faint" aria-hidden="true">
              ·
            </span>
            <span className="text-ink-soft">
              <span aria-hidden="true">{origin.emoji} </span>
              {origin.label}
            </span>
          </p>
          <h1 className="mt-2 font-display text-[32px] leading-[1.08] font-semibold tracking-[-0.025em] text-balance text-ink sm:text-[42px]">{recipe.title}</h1>
          {recipe.description && <p className="mt-3 text-[16px] leading-relaxed text-ink-soft">{recipe.description}</p>}

          <dl className="mt-5 grid grid-cols-4 gap-2">
            {metas.map((m) => (
              <div key={m.label} className="flex flex-col items-center rounded-2xl border border-line/70 bg-surface px-1 py-2.5 text-center shadow-soft">
                <span className="text-lg leading-none" aria-hidden="true">
                  {m.emoji}
                </span>
                <dt className="mt-1.5 text-[11px] font-semibold text-ink-soft">{m.label}</dt>
                <dd className="tabular mt-0.5 text-[14px] leading-tight font-bold text-ink">{m.value}</dd>
              </div>
            ))}
          </dl>

          {(recipe.tags.length > 0 || recipe.mealSlots.length > 0 || recipe.nutritionPerServing) && (
            <ul className="mt-4 flex flex-wrap gap-1.5" aria-label="Mots-clés et moments">
              {recipe.nutritionPerServing && (
                <li className="contents">
                  <button type="button" onClick={scrollToNutrition} className="rounded-full transition-transform active:scale-[0.96]" aria-label="Voir les valeurs nutritionnelles">
                    <NutritionBadge value={recipe.nutritionPerServing} coverage={recipe.nutritionCoverage} slot={slot} size="md" showProteins tone={fullMeal ? 'auto' : 'neutral'} />
                  </button>
                </li>
              )}
              {SLOT_OPTIONS.filter((s) => recipe.mealSlots.includes(s.value)).map((s) => (
                <li key={s.value} className="inline-flex h-7 items-center gap-1 rounded-full bg-blueberry-soft px-2.5 text-[13px] font-semibold text-blueberry-ink">
                  <span aria-hidden="true">{s.emoji}</span>
                  {s.label}
                </li>
              ))}
              {recipe.tags.map((t) => (
                <li key={t} className="inline-flex h-7 items-center rounded-full bg-surface-3 px-2.5 text-[13px] font-semibold text-ink-soft">
                  {t}
                </li>
              ))}
            </ul>
          )}

          <div className="mt-5 flex flex-wrap gap-2">
            <Button size="lg" leftIcon={<ChefHat />} onClick={() => setCooking(true)} disabled={!recipe.steps.length} className="flex-1 sm:flex-none">
              {progress.count > 0 && progress.count < recipe.steps.length ? 'Reprendre la recette' : 'Mode cuisine'}
            </Button>
            <LinkButton to={`/recettes/${recipe.id}/modifier`} variant="outline" size="lg" leftIcon={<Pencil />} className="lg:hidden">
              Modifier
            </LinkButton>
            <span className="lg:hidden">
              <RecipePdfButton recipeId={recipe.id} servings={servings} variant="icon" />
            </span>
          </div>

          <ServingsCostCard recipe={recipe} servings={servings} onServingsChange={onServingsChange} householdSize={householdSize} updating={updating} className="mt-5" />
        </motion.div>
      </div>

      <div className="mt-8 grid gap-8 sm:mt-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-10">
        <div className="min-w-0 space-y-6">
          <IngredientsSection ingredients={recipe.ingredients} servings={recipe.scaledServings} updating={updating} />
          <NutritionPanel
            id={NUTRITION_ANCHOR}
            nutrition={recipe.nutritionPerServing}
            coverage={recipe.nutritionCoverage}
            source={recipe.nutritionSource}
            servings={recipe.scaledServings}
            slot={slot}
            showLevel={fullMeal}
            persons={activePersons.length > 1 ? activePersons : undefined}
          />
          <Card>
            <AllergenFacts recipe={recipe} />
          </Card>
        </div>
        <div className="min-w-0 space-y-6">
          <StepsSection steps={recipe.steps} done={progress.done} onToggle={progress.toggle} onReset={progress.reset} onStartCooking={() => setCooking(true)} />
          <HistoryCard recipe={recipe} />
        </div>
      </div>

      <CookingMode
        open={cooking}
        onClose={() => setCooking(false)}
        title={recipe.title}
        steps={recipe.steps}
        ingredients={recipe.ingredients}
        servings={recipe.scaledServings}
        startAt={progress.firstPending}
        onStepDone={(i) => progress.setDone(i, true)}
        onFinish={() => {
          progress.markAll();
          setCooking(false);
          toast.success(`Bon appétit${NBSP}! 🍽️`);
        }}
      />
    </MotionConfig>
  );
}

function DetailSkeleton() {
  return (
    <div aria-busy="true" aria-label="Chargement de la recette">
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] lg:gap-10">
        <Skeleton className={cn('-mx-4 -mt-5 aspect-[4/3] rounded-none rounded-b-[28px] sm:mx-0 sm:mt-0 sm:rounded-[32px]')} />
        <div className="space-y-4">
          <Skeleton shape="text" className="w-32" />
          <Skeleton className="h-10 w-4/5" />
          <SkeletonText lines={2} />
          <div className="grid grid-cols-4 gap-2">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-20" />
            ))}
          </div>
          <Skeleton className="h-48 rounded-3xl" />
        </div>
      </div>
      <div className="mt-10 grid gap-8 lg:grid-cols-2">
        <Skeleton className="h-80 rounded-3xl" />
        <Skeleton className="h-80 rounded-3xl" />
      </div>
    </div>
  );
}
