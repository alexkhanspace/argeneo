import { useMemo, useState } from 'react';
import { Plus, RefreshCw } from 'lucide-react';
import type { RecipeCourse, RecipeListQuery, RecipeSummary } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useRecipes } from '@/api/queries/recipes';
import { Button, Chip, Dialog, EmptyState, LinkButton, SearchInput, Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { NBSP, plural } from '@/lib/format';
import { useDebounce } from '@/lib/hooks';
import { COURSE_OPTIONS, FAST_MINUTES } from '@/features/recipes/constants';
import { RecipeCard } from './RecipeCard';

/** Dialogue de choix d'une recette du foyer (recherche, filtres). */
export interface RecipePickerDialogProps {
  open: boolean;
  onClose: () => void;
  onPick: (recipe: RecipeSummary) => void;
  title?: string;
  filter?: RecipeListQuery;
}

type QuickFilter = 'favorite' | 'fast' | 'family' | 'never';

/**
 * Choix d'une recette : recherche instantanée, filtres rapides (favoris, rapide, nos classiques,
 * type de plat) et grille compacte. Après un choix, `onPick(recette)` puis `onClose()`.
 *   <RecipePickerDialog open={open} onClose={close} title="Choisir le plat du soir"
 *     filter={{ forPersonIds: presentIds }} onPick={(r) => setMeal.mutate({ recipeId: r.id })} />
 */
export function RecipePickerDialog(props: RecipePickerDialogProps) {
  return (
    <Dialog
      open={props.open}
      onClose={props.onClose}
      title={props.title ?? 'Choisir une recette'}
      size="lg"
      flush
      className="h-[88dvh] sm:h-[min(84dvh,780px)]"
    >
      <PickerBody {...props} />
    </Dialog>
  );
}

function PickerBody({ onClose, onPick, filter }: RecipePickerDialogProps) {
  const [q, setQ] = useState('');
  const [quick, setQuick] = useState<QuickFilter | null>(null);
  const [course, setCourse] = useState<RecipeCourse | null>(filter?.course ?? null);
  const debounced = useDebounce(q, 200);

  const query = useMemo<RecipeListQuery>(() => {
    const out: RecipeListQuery = { ...filter };
    if (debounced.trim()) out.q = debounced.trim();
    if (course) out.course = course;
    if (quick === 'favorite') out.favorite = true;
    if (quick === 'fast') out.maxMinutes = Math.min(filter?.maxMinutes ?? FAST_MINUTES, FAST_MINUTES);
    if (quick === 'family') out.origin = 'family';
    if (!out.sort && !out.q) out.sort = quick === 'never' ? 'title' : 'cooked';
    return out;
  }, [filter, debounced, course, quick]);

  const list = useRecipes(query);
  const recipes = useMemo(() => {
    const all = list.data ?? [];
    return quick === 'never' ? all.filter((r) => r.timesCooked === 0) : all;
  }, [list.data, quick]);
  const filtering = !!debounced.trim() || !!quick || (!!course && course !== filter?.course);

  const pick = (r: RecipeSummary) => {
    onPick(r);
    onClose();
  };

  const toggleQuick = (f: QuickFilter) => setQuick((cur) => (cur === f ? null : f));

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 space-y-3 border-b border-line/70 px-5 pb-3 sm:px-7">
        <SearchInput value={q} onChange={setQ} placeholder="Rechercher un plat, un ingrédient…" data-autofocus="true" />
        <div className="no-scrollbar -mx-5 flex gap-2 overflow-x-auto px-5 pb-0.5 sm:-mx-7 sm:px-7" role="group" aria-label="Filtres rapides">
          <Chip size="sm" icon="❤️" selected={quick === 'favorite'} onClick={() => toggleQuick('favorite')}>
            Favoris
          </Chip>
          <Chip size="sm" icon="⚡" tone="basil" selected={quick === 'fast'} onClick={() => toggleQuick('fast')}>
            Rapide
          </Chip>
          <Chip size="sm" icon="🏡" selected={quick === 'family'} onClick={() => toggleQuick('family')}>
            Nos classiques
          </Chip>
          <Chip size="sm" icon="🌱" tone="saffron" selected={quick === 'never'} onClick={() => toggleQuick('never')}>
            Jamais faites
          </Chip>
          <span className="mx-1 w-px shrink-0 self-stretch bg-line" aria-hidden="true" />
          {COURSE_OPTIONS.map((c) => (
            <Chip key={c.code} size="sm" icon={c.emoji} tone="blueberry" selected={course === c.code} onClick={() => setCourse((cur) => (cur === c.code ? null : c.code))}>
              {c.plural}
            </Chip>
          ))}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:px-7">
        {list.isPending ? (
          <div className="grid gap-2.5 sm:grid-cols-2" aria-busy="true" aria-label="Chargement des recettes">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="flex items-center gap-3 rounded-2xl border border-line/70 p-2.5">
                <Skeleton className="size-16 rounded-xl" />
                <div className="flex-1 space-y-2">
                  <Skeleton shape="text" className="h-4 w-4/5" />
                  <Skeleton shape="text" className="w-1/2" />
                </div>
              </div>
            ))}
          </div>
        ) : list.isError ? (
          <EmptyState
            size="sm"
            emoji="📡"
            title="Recettes injoignables"
            description={errorMessage(list.error)}
            action={
              <Button variant="outline" leftIcon={<RefreshCw />} onClick={() => void list.refetch()}>
                Réessayer
              </Button>
            }
          />
        ) : recipes.length === 0 ? (
          <EmptyState
            size="sm"
            emoji={filtering ? '🔎' : '📖'}
            title={filtering ? 'Aucune recette ne correspond' : 'Aucune recette pour l’instant'}
            description={filtering ? 'Essayez un autre mot ou retirez un filtre.' : 'Ajoutez vos plats de famille pour pouvoir les choisir ici.'}
            action={
              filtering ? (
                <Button
                  variant="outline"
                  onClick={() => {
                    setQ('');
                    setQuick(null);
                    setCourse(filter?.course ?? null);
                  }}
                >
                  Effacer les filtres
                </Button>
              ) : (
                <LinkButton to="/recettes/nouvelle" leftIcon={<Plus />} onClick={onClose}>
                  Ajouter une recette
                </LinkButton>
              )
            }
          />
        ) : (
          <>
            <p className={cn('mb-2.5 text-[13px] font-semibold text-ink-soft transition-opacity', list.isPlaceholderData && 'opacity-60')} aria-live="polite">
              {recipes.length}
              {NBSP}
              {plural(recipes.length, 'recette')}
            </p>
            <ul className={cn('grid gap-2.5 sm:grid-cols-2', list.isPlaceholderData && 'opacity-70')}>
              {recipes.map((r) => (
                <li key={r.id}>
                  <RecipeCard recipe={r} compact onClick={() => pick(r)} className="h-full" />
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
