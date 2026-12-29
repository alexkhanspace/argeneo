import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeftRight, BookOpen, Lightbulb, RefreshCw, Sparkles, X } from 'lucide-react';
import { toast } from 'sonner';
import type { MealDto, MealNutrition, RecipeDetail, RecipeSummary, SwapProposal } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useAiStatus } from '@/api/queries/ai';
import { qk } from '@/api/queryKeys';
import {
  isPlannerNote,
  mealContentSnapshot,
  mealRestorePatch,
  prefetchSwapProposals,
  recipeDetailNutrition,
  useAdoptProposal,
  useProposalRecipe,
  useSwapProposals,
  useUpdateMeal,
} from '@/api/queries/weeks';
import { RecipeImage } from '@/components/recipes/RecipeImage';
import { RecipePickerDialog } from '@/components/recipes/RecipePickerDialog';
import { Badge, Button, Chip, Dialog, FoodVisual, IconButton, MinutesBadge, Skeleton, Spinner } from '@/components/ui';
import { NutritionBadge } from '@/features/nutrition';
import { cn } from '@/lib/cn';
import { formatEuros, NBSP, todayIso } from '@/lib/format';
import { useIsMobile } from '@/lib/hooks';
import { courseEmoji } from '@/lib/visual';
import { capitalize, isToPlan, mealMoment, mealTitle } from './meta';
import { canQuickSwap, mealsToPrefetch, SWAP_FILTERS, swapButtonLabel, swapFilter, swapRequestFor, type SwapFilterId } from './swap';

/**
 * Échange en un clic (page Semaine) :
 *   - `QuickSwapProvider` (autour de la semaine) : panneau léger ouvert par le bouton « Échanger »
 *     d'une carte — popover ancré sur ordinateur et tablette, feuille du bas sur téléphone —,
 *     dialogue « Choisir dans mes recettes », préchargement des propositions ;
 *   - `SwapButton` : bouton « 🔄 Échanger » (« Idées » pour un créneau à planifier) des cartes ;
 *   - `SwapChooser` : filtres rapides + 3 propositions, un toucher = remplacement immédiat (mise à
 *     jour optimiste) et toast « Remplacé par X — Annuler » (réutilisé dans la fiche du repas) ;
 *   - `useSwapActions` : adoption, choix dans les recettes et annulation.
 */

// ---------------------------------------------------------------------------
// Actions : adopter une proposition, choisir une recette, annuler
// ---------------------------------------------------------------------------

/** Clé d'une proposition dans une liste (recette du foyer ou idée nouvelle). */
export function proposalKey(p: SwapProposal, i: number): string {
  return p.recipe?.id ?? `idee-${i}-${p.draft?.title ?? ''}`;
}

function proposalTitle(p: SwapProposal): string {
  return p.recipe?.title ?? p.draft?.title ?? 'Proposition';
}

/**
 * Adoption d'une proposition, choix d'une recette, annulation : remplacement immédiat à l'écran
 * et toast « Remplacé par X » avec « Annuler » (l'ancien contenu est rétabli par PATCH /meals/:id).
 */
export function useSwapActions() {
  const qc = useQueryClient();
  // mutateAsync : chaque appel garde ses propres suites (deux échanges rapprochés ont chacun leur toast).
  const { mutateAsync: adoptAsync, isPending: busy } = useAdoptProposal();
  const { mutateAsync: updateAsync } = useUpdateMeal();
  const [pendingKey, setPendingKey] = useState<string | null>(null);

  const undo = useCallback(
    (previous: MealDto) => {
      const id = `echange-${previous.id}`;
      toast.loading('Annulation…', { id, action: undefined, description: undefined });
      updateAsync({ id: previous.id, patch: mealRestorePatch(previous), optimistic: mealContentSnapshot(previous) })
        .then(() => toast.success(isToPlan(previous) ? 'Le créneau est de nouveau à planifier.' : `« ${mealTitle(previous)} » est de retour au menu.`, { id, action: undefined, description: undefined, duration: 4000 }))
        .catch((err: unknown) => toast.error(errorMessage(err), { id, action: undefined, description: undefined }));
    },
    [updateAsync],
  );

  const notifyReplaced = useCallback(
    (previous: MealDto, title: string, created: boolean) => {
      const moment = capitalize(mealMoment(previous.date, previous.slot));
      toast.success(isToPlan(previous) ? `« ${title} » est au menu` : `Remplacé par « ${title} »`, {
        id: `echange-${previous.id}`,
        description: created ? `${moment} · nouvelle recette ajoutée à vos recettes.` : moment,
        duration: 8000,
        // preventDefault : le toast reste affiché et passe à « Annulation… » puis à la confirmation.
        action: {
          label: 'Annuler',
          onClick: (e) => {
            e.preventDefault();
            undo(previous);
          },
        },
      });
    },
    [undo],
  );

  /** Adopte une proposition (recette du foyer : remplacement immédiat ; idée : création puis affectation). */
  const choose = useCallback(
    (meal: MealDto, proposal: SwapProposal, key: string, opts: { onDone?: () => void } = {}) => {
      const previous = meal;
      setPendingKey(key);
      // Recette du foyer : l'écran change tout de suite (mise à jour optimiste), le panneau se ferme.
      if (proposal.recipe) opts.onDone?.();
      adoptAsync({ mealId: meal.id, proposal, previousNote: meal.note })
        .then(({ meal: saved, created }) => {
          notifyReplaced(previous, saved.recipe?.title ?? proposalTitle(proposal), !!created);
          if (!proposal.recipe) opts.onDone?.();
        })
        .catch((err: unknown) => toast.error(errorMessage(err)))
        .finally(() => setPendingKey((cur) => (cur === key ? null : cur)));
    },
    [adoptAsync, notifyReplaced],
  );

  /** Recette choisie dans « mes recettes » : remplacement immédiat, même toast d'annulation. */
  const pick = useCallback(
    (meal: MealDto, recipe: RecipeSummary) => {
      const previous = meal;
      const detail = qc.getQueryData<RecipeDetail>(qk.recipe(recipe.id));
      const servings = meal.computedServings ?? meal.servings;
      const clearNote = isPlannerNote(meal.note);
      updateAsync({
        id: meal.id,
        patch: { kind: 'recipe', recipeId: recipe.id, titleOverride: null, ...(clearNote ? { note: null } : {}) },
        optimistic: {
          ...(clearNote ? { note: null } : {}),
          recipe,
          title: recipe.title,
          kind: 'recipe',
          status: 'planned',
          leftoversOf: null,
          warnings: [],
          nutrition: recipeDetailNutrition(detail),
          estimatedCostCents: recipe.costPerServingCents !== null && servings > 0 ? Math.round(recipe.costPerServingCents * servings) : null,
        },
      })
        .then((saved) =>
          saved.status === 'skipped' ? toast.error('Ce repas reste marqué comme non cuisiné : choisissez un autre plat.') : notifyReplaced(previous, saved.recipe?.title ?? recipe.title, false),
        )
        .catch((err: unknown) => toast.error(errorMessage(err)));
    },
    [qc, updateAsync, notifyReplaced],
  );

  return { choose, pick, undo, pendingKey, busy };
}

// ---------------------------------------------------------------------------
// Contexte : un seul panneau ouvert à la fois, préchargement
// ---------------------------------------------------------------------------

interface QuickSwapApi {
  /** Ouvre le panneau d'échange d'un repas, ancré sur `anchor` (popover) ou en feuille du bas (téléphone). */
  open: (meal: MealDto, anchor: HTMLElement | null) => void;
  /** Précharge les propositions « Au hasard » d'un repas (survol, focus). */
  prefetch: (meal: MealDto) => void;
  openMealId: string | null;
}

const QuickSwapContext = createContext<QuickSwapApi | null>(null);

/** API du panneau d'échange (null hors de `QuickSwapProvider` : les boutons ne s'affichent pas). */
export function useQuickSwap(): QuickSwapApi | null {
  return useContext(QuickSwapContext);
}

export interface QuickSwapProviderProps {
  /** Repas à jour d'après son id (la semaine en cache). */
  findMeal: (id: string) => MealDto | null;
  /** Repas de la semaine : ceux d'aujourd'hui et de demain sont préchargés. */
  meals?: MealDto[];
  /** Désactive le préchargement (semaine passée). */
  prefetchEnabled?: boolean;
  children: ReactNode;
}

export function QuickSwapProvider({ findMeal, meals, prefetchEnabled = true, children }: QuickSwapProviderProps) {
  const qc = useQueryClient();
  const isMobile = useIsMobile();
  const [state, setState] = useState<{ mealId: string; anchor: HTMLElement | null; n: number } | null>(null);
  const [pickerMealId, setPickerMealId] = useState<string | null>(null);
  const actions = useSwapActions();

  const prefetch = useCallback((meal: MealDto) => void prefetchSwapProposals(qc, meal, swapRequestFor('random', meal)), [qc]);
  // Un second clic sur le même bouton referme le panneau.
  const open = useCallback((meal: MealDto, anchor: HTMLElement | null) => setState((s) => (s?.mealId === meal.id ? null : { mealId: meal.id, anchor, n: (s?.n ?? 0) + 1 })), []);
  const close = useCallback(() => setState(null), []);

  // Propositions du jour et du lendemain préchargées : le panneau s'ouvre instantanément.
  const today = todayIso();
  const toPrefetch = useMemo(() => (prefetchEnabled && meals ? mealsToPrefetch(meals, today) : []), [meals, prefetchEnabled, today]);
  const prefetchSignature = toPrefetch.map((m) => `${m.id}:${m.recipe?.id ?? m.titleOverride ?? m.kind}`).join('|');
  useEffect(() => {
    if (!prefetchSignature) return;
    const t = window.setTimeout(() => toPrefetch.forEach(prefetch), 400);
    return () => window.clearTimeout(t);
    // La signature résume les repas concernés (id + contenu).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefetchSignature, prefetch]);

  const current = state ? findMeal(state.mealId) : null;
  // Le repas n'est plus échangeable (cuisiné, passé, supprimé) : le panneau se ferme.
  const openable = !!current && canQuickSwap(current, today);
  useEffect(() => {
    if (state && !openable) setState(null);
  }, [state, openable]);
  // Dernier repas affiché : le contenu reste visible pendant l'animation de fermeture.
  const last = useRef<{ meal: MealDto; n: number } | null>(null);
  if (current && state) last.current = { meal: current, n: state.n };
  const meal = current ?? last.current?.meal ?? null;
  const n = state?.n ?? last.current?.n ?? 0;

  const pickerMeal = pickerMealId ? findMeal(pickerMealId) : null;
  const pickerFilter = useMemo(() => (pickerMeal ? { forPersonIds: pickerMeal.presentPersonIds } : undefined), [pickerMeal]);
  const api = useMemo<QuickSwapApi>(() => ({ open, prefetch, openMealId: state?.mealId ?? null }), [open, prefetch, state?.mealId]);

  const onPickRecipe = () => {
    if (!current) return;
    setPickerMealId(current.id);
    close();
  };

  return (
    <QuickSwapContext.Provider value={api}>
      {children}
      {isMobile ? (
        <Dialog
          open={!!state && openable}
          onClose={close}
          title={meal && isToPlan(meal) ? 'Idées pour ce repas' : 'Échanger le plat'}
          description={meal ? swapContextLine(meal) : undefined}
          footer={
            <Button variant="outline" leftIcon={<BookOpen />} onClick={onPickRecipe}>
              Choisir dans mes recettes
            </Button>
          }
        >
          {meal && <SwapChooser key={`${n}-${meal.id}`} meal={meal} layout="sheet" actions={actions} onDone={close} />}
        </Dialog>
      ) : (
        <SwapPopover open={!!state && openable} anchor={state?.anchor ?? null} onClose={close} meal={current} n={n} actions={actions} onPickRecipe={onPickRecipe} />
      )}
      <RecipePickerDialog
        open={!!pickerMeal}
        onClose={() => setPickerMealId(null)}
        onPick={(r) => pickerMeal && actions.pick(pickerMeal, r)}
        title={pickerMeal ? `Choisir le plat — ${mealMoment(pickerMeal.date, pickerMeal.slot)}` : 'Choisir une recette'}
        filter={pickerFilter}
      />
    </QuickSwapContext.Provider>
  );
}

/** « Mardi soir · Pâtes carbonara ». */
function swapContextLine(meal: MealDto): string {
  const moment = capitalize(mealMoment(meal.date, meal.slot));
  return isToPlan(meal) ? `${moment} · rien de prévu pour l’instant` : `${moment} · ${mealTitle(meal)}`;
}

// ---------------------------------------------------------------------------
// Popover ancré (ordinateur, tablette)
// ---------------------------------------------------------------------------

const POPOVER_WIDTH = 408;
/** Hauteur visée : en-tête, filtres, 3 propositions et pied sans défilement. */
const POPOVER_IDEAL_HEIGHT = 580;

interface PopoverPosition {
  left: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
  /** Origine de l'animation. */
  origin: string;
}

/**
 * Position du popover : sous le bouton, sinon au-dessus ; si la hauteur manque des deux côtés,
 * à côté de la carte (grille) ; en dernier recours, décalé pour tenir dans l'écran.
 */
function placePopover(anchor: HTMLElement): PopoverPosition | null {
  const r = anchor.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  if (r.bottom < 0 || r.top > vh) return null;
  const width = Math.min(POPOVER_WIDTH, vw - 16);
  const ideal = Math.min(POPOVER_IDEAL_HEIGHT, vh - 16);
  // Aligné sur le bord droit du bouton (boutons à droite des cartes), sinon sur son bord gauche.
  let left = r.right - width;
  if (left < 8) left = r.left;
  left = Math.max(8, Math.min(left, vw - width - 8));
  const below = vh - r.bottom - 16;
  const above = r.top - 16;
  if (below >= ideal) return { left, top: r.bottom + 8, maxHeight: below, origin: 'right top' };
  if (above >= ideal) return { left, bottom: vh - r.top + 8, maxHeight: above, origin: 'right bottom' };
  const card = (anchor.closest('article') ?? anchor).getBoundingClientRect();
  const top = Math.max(8, Math.min(card.top, vh - ideal - 8));
  if (vw - card.right - 16 >= width) return { left: card.right + 8, top, maxHeight: ideal, origin: 'left top' };
  if (card.left - 16 >= width) return { left: card.left - width - 8, top, maxHeight: ideal, origin: 'right top' };
  return { left, top: Math.max(8, Math.min(r.bottom + 8, vh - ideal - 8)), maxHeight: ideal, origin: 'right top' };
}

interface SwapPopoverProps {
  open: boolean;
  anchor: HTMLElement | null;
  onClose: () => void;
  meal: MealDto | null;
  n: number;
  actions: ReturnType<typeof useSwapActions>;
  onPickRecipe: () => void;
}

function SwapPopover({ open, anchor, onClose, meal, n, actions, onPickRecipe }: SwapPopoverProps) {
  if (typeof document === 'undefined') return null;
  return createPortal(
    <MotionConfig reducedMotion="user">
      <AnimatePresence>{open && meal && <PopoverPanel key={n} anchor={anchor} onClose={onClose} meal={meal} n={n} actions={actions} onPickRecipe={onPickRecipe} />}</AnimatePresence>
    </MotionConfig>,
    document.body,
  );
}

function PopoverPanel({ anchor, onClose, meal, n, actions, onPickRecipe }: Omit<SwapPopoverProps, 'open' | 'meal'> & { meal: MealDto }) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descId = useId();
  const [pos, setPos] = useState<PopoverPosition | null>(() => (anchor ? placePopover(anchor) : null));

  const place = useCallback(() => {
    if (!anchor || !document.contains(anchor)) return onClose();
    const next = placePopover(anchor);
    if (!next) return onClose();
    setPos(next);
  }, [anchor, onClose]);

  useLayoutEffect(() => {
    place();
  }, [place]);

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const t = window.setTimeout(() => panelRef.current?.focus({ preventScroll: true }), 20);
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (panelRef.current?.contains(target) || anchor?.contains(target)) return;
      // Toasts (« Annuler ») et dialogues ouverts par-dessus : ne ferment pas le panneau.
      if ((target as Element).closest?.('[data-sonner-toaster], [role="dialog"]')) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
      (anchor ?? previouslyFocused)?.focus({ preventScroll: true });
    };
    const onScroll = (e: Event) => {
      if (panelRef.current?.contains(e.target as Node)) return;
      place();
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [anchor, onClose, place]);

  const toPlan = isToPlan(meal);
  return (
    <motion.div
      ref={panelRef}
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      aria-describedby={descId}
      tabIndex={-1}
      onBlur={(e) => {
        // Tab hors du panneau : il se ferme (le focus reste où l'utilisateur l'a mis).
        const next = e.relatedTarget as Node | null;
        if (next && !panelRef.current?.contains(next) && !anchor?.contains(next) && !(next as Element).closest?.('[data-sonner-toaster]')) onClose();
      }}
      initial={{ opacity: 0, scale: 0.97, y: pos?.bottom !== undefined ? 6 : -6 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.12 } }}
      transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
      style={{
        position: 'fixed',
        left: pos?.left ?? -9999,
        top: pos?.top,
        bottom: pos?.bottom,
        width: `min(${POPOVER_WIDTH}px, calc(100vw - 16px))`,
        maxHeight: pos?.maxHeight,
        transformOrigin: pos?.origin ?? 'right top',
      }}
      className="z-[65] flex flex-col overflow-hidden rounded-[24px] border border-line bg-surface text-ink shadow-pop outline-none"
    >
      <div className="flex shrink-0 items-start gap-2 px-4 pt-4 pb-2">
        <span className="mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-tomato-soft text-tomato-ink" aria-hidden="true">
          {toPlan ? <Lightbulb className="size-[18px]" /> : <ArrowLeftRight className="size-[18px]" />}
        </span>
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="font-display text-[18px] leading-tight font-semibold tracking-[-0.01em] text-ink">
            {toPlan ? 'Idées pour ce repas' : 'Échanger le plat'}
          </h2>
          <p id={descId} className="mt-0.5 truncate text-[13px] text-ink-soft">
            {swapContextLine(meal)}
          </p>
        </div>
        <IconButton aria-label="Fermer" icon={<X />} size="sm" variant="ghost" className="-mt-1 -mr-1.5" onClick={onClose} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-3">
        <SwapChooser key={`${n}-${meal.id}`} meal={meal} layout="popover" actions={actions} onDone={onClose} />
      </div>
      <div className="shrink-0 border-t border-line/70 bg-surface-2/50 px-4 py-2.5">
        <Button variant="ghost" size="sm" leftIcon={<BookOpen />} onClick={onPickRecipe} className="-ml-2">
          Choisir dans mes recettes
        </Button>
      </div>
    </motion.div>
  );
}

// ---------------------------------------------------------------------------
// Filtres + propositions (popover, feuille du bas, fiche du repas)
// ---------------------------------------------------------------------------

export interface SwapChooserProps {
  meal: MealDto;
  /** popover (ordinateur) · sheet (téléphone) · inline (fiche du repas). */
  layout: 'popover' | 'sheet' | 'inline';
  actions?: ReturnType<typeof useSwapActions>;
  /** Appelé quand le plat est remplacé (fermeture du panneau). */
  onDone?: () => void;
  className?: string;
}

/** Filtres rapides et 3 propositions ; un toucher sur une proposition la met au menu. */
export function SwapChooser({ meal, layout, actions: external, onDone, className }: SwapChooserProps) {
  const own = useSwapActions();
  const actions = external ?? own;
  const [filter, setFilterState] = useState<SwapFilterId>('random');
  const [excluded, setExcluded] = useState<string[]>([]);
  const [withAi, setWithAi] = useState(false);
  const ai = useAiStatus();
  const setFilter = (id: SwapFilterId) => {
    setFilterState(id);
    setExcluded([]);
    setWithAi(false);
  };
  const request = useMemo(() => swapRequestFor(filter, meal, { useAi: withAi, excludeRecipeIds: excluded }), [filter, meal, withAi, excluded]);
  const proposals = useSwapProposals(meal, request);
  const shownIds = (proposals.data ?? []).map((p) => p.recipe?.id).filter((id): id is string => !!id);
  const hasIdea = (proposals.data ?? []).some((p) => !!p.draft);
  const listId = useId();
  const current = swapFilter(filter);
  const compact = layout === 'popover';

  return (
    <div className={cn('flex flex-col gap-3', className)}>
      <div
        role="group"
        aria-label="Filtrer les propositions"
        className={cn('flex gap-1.5', layout === 'inline' ? 'no-scrollbar -mx-5 overflow-x-auto px-5 pb-0.5' : 'flex-wrap')}
      >
        {SWAP_FILTERS.map((f) => (
          <Chip
            key={f.id}
            size={compact ? 'sm' : 'md'}
            icon={f.emoji}
            tone={f.tone}
            selected={filter === f.id}
            onClick={() => setFilter(f.id)}
            title={f.hint}
            aria-controls={listId}
            className={cn(!compact && 'h-9 px-3.5 text-[13.5px]')}
          >
            {f.label}
          </Chip>
        ))}
      </div>

      <div id={listId} aria-live="polite" aria-busy={proposals.isPending || undefined}>
        {proposals.isPending ? (
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-2" aria-label="Recherche de propositions…">
            {[0, 1, 2].map((i) => (
              <li key={i} className="flex items-center gap-3 rounded-2xl border border-line/70 p-2">
                <Skeleton className="size-[60px] shrink-0 rounded-xl" />
                <div className="flex-1 space-y-2">
                  <Skeleton shape="text" className="h-4 w-3/4" />
                  <Skeleton shape="text" className="w-1/2" />
                  <Skeleton shape="text" className="w-5/6" />
                </div>
              </li>
            ))}
          </ul>
        ) : proposals.isError ? (
          <div className="flex items-center justify-between gap-3 rounded-2xl bg-danger-soft p-3 text-sm text-danger-ink" role="alert">
            <span className="min-w-0">{errorMessage(proposals.error)}</span>
            <Button size="sm" variant="ghost" leftIcon={<RefreshCw />} onClick={() => void proposals.refetch()} loading={proposals.isFetching}>
              Réessayer
            </Button>
          </div>
        ) : proposals.data.length === 0 ? (
          <p className="rounded-2xl bg-surface-2 p-3.5 text-[14px] leading-snug text-ink-soft">
            Aucune autre recette ne convient {filter === 'random' ? 'à ce repas' : `(« ${current.label} »)`}. {filter === 'random' ? 'Ajoutez des recettes ou choisissez dans vos recettes.' : 'Essayez un autre filtre.'}
          </p>
        ) : (
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-2" aria-label={`Propositions — ${current.label}`}>
            {proposals.data.map((p, i) => {
              const key = proposalKey(p, i);
              return (
                <ProposalRow
                  key={key}
                  proposal={p}
                  meal={meal}
                  pending={actions.pendingKey === key}
                  disabled={!!actions.pendingKey && actions.pendingKey !== key}
                  onChoose={() => actions.choose(meal, p, key, { onDone })}
                />
              );
            })}
          </ul>
        )}
      </div>

      {!proposals.isPending && (
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="secondary"
            leftIcon={<RefreshCw />}
            disabled={!shownIds.length || proposals.isFetching}
            onClick={() => setExcluded((prev) => [...new Set([...prev, ...shownIds])])}
          >
            Autres idées
          </Button>
          {ai.data?.configured && !hasIdea && (
            <Button size="sm" variant="ghost" leftIcon={<Sparkles />} loading={withAi && proposals.isFetching} onClick={() => setWithAi(true)} disabled={withAi}>
              Idée nouvelle de l’IA
            </Button>
          )}
          {excluded.length > 0 && (
            <Button size="sm" variant="ghost" onClick={() => setExcluded([])}>
              Revenir aux premières
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function ProposalRow({ proposal: p, meal, pending, disabled, onChoose }: { proposal: SwapProposal; meal: MealDto; pending: boolean; disabled: boolean; onChoose: () => void }) {
  const reasonId = useId();
  const r = p.recipe;
  const d = p.draft;
  const title = proposalTitle(p);
  const minutes = r ? (r.totalMinutes ?? (((r.prepMinutes ?? 0) + (r.cookMinutes ?? 0)) || null)) : d ? ((d.prepMinutes ?? 0) + (d.cookMinutes ?? 0)) || null : null;
  // Valeurs nutritionnelles : fournies par le serveur, sinon fiche de la recette (chargée à l'affichage).
  const detail = useProposalRecipe(r?.id, { enabled: !p.nutrition && !!r });
  const nutrition: MealNutrition | null = p.nutrition ?? (r ? recipeDetailNutrition(detail.data) : d?.nutritionPerServing ? { perPortion: d.nutritionPerServing, coverage: 1, source: 'recipe' } : null);
  const partial = r ? ['dessert', 'starter', 'side', 'snack'].includes(r.course) : false;
  const verb = isToPlan(meal) ? 'Mettre au menu' : 'Remplacer par';

  return (
    <li>
      <button
        type="button"
        onClick={onChoose}
        disabled={disabled || pending}
        aria-label={`${verb} « ${title} »`}
        aria-describedby={reasonId}
        className={cn(
          'group relative flex min-h-[78px] w-full min-w-0 items-center gap-3 rounded-2xl border bg-surface p-2 pr-2.5 text-left shadow-soft transition-[border-color,background-color,transform,box-shadow] duration-150',
          'hover:border-tomato/45 hover:bg-tomato-soft/35 hover:shadow-card active:scale-[0.985] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
          'disabled:cursor-default disabled:opacity-60 disabled:hover:border-line/70 disabled:hover:bg-surface',
          d ? 'border-aubergine/30' : 'border-line/70',
        )}
      >
        {r ? (
          <RecipeImage recipe={r} className="size-[60px] shrink-0 rounded-xl" />
        ) : (
          <span className="size-[60px] shrink-0 overflow-hidden rounded-xl">
            <FoodVisual seed={title} emoji={d?.emoji ?? courseEmoji(d?.course)} size="fill" decorations={false} />
          </span>
        )}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-start gap-1.5">
            <span className="line-clamp-2 min-w-0 font-display text-[15px] leading-tight font-semibold text-ink">{title}</span>
            {d && (
              <Badge tone="aubergine" icon={<Sparkles />} className="h-5 shrink-0 px-1.5 text-[10.5px]">
                Nouvelle
              </Badge>
            )}
          </span>
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <MinutesBadge minutes={minutes} variant="plain" className="h-5 text-xs [&_svg]:size-3.5" />
            {p.estimatedCostCents !== null && (
              <span className="tabular font-semibold text-ink">
                <span className="sr-only">Coût estimé{NBSP}: </span>
                {formatEuros(p.estimatedCostCents)}
              </span>
            )}
            <NutritionBadge value={nutrition} slot={meal.slot} size="xs" tone={partial ? 'neutral' : 'auto'} />
          </span>
          <span id={reasonId} className="line-clamp-2 text-[12.5px] leading-snug text-ink-soft">
            {p.reason}
          </span>
        </span>
        <span
          className={cn(
            'inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-2 text-ink-soft transition-colors duration-150',
            'group-hover:bg-tomato-strong group-hover:text-white group-focus-visible:bg-tomato-strong group-focus-visible:text-white',
          )}
          aria-hidden="true"
        >
          {pending ? <Spinner size="sm" label="" /> : <ArrowLeftRight className="size-4" />}
        </span>
      </button>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Bouton « Échanger » des cartes
// ---------------------------------------------------------------------------

export interface SwapButtonProps {
  meal: MealDto;
  /** row : pastille (liste mobile) · feature : bouton de la grande carte du jour · tile : pied de vignette (grille). */
  variant?: 'row' | 'feature' | 'tile';
  className?: string;
}

/** « 🔄 Échanger » (« 💡 Idées » pour un créneau à planifier) : ouvre les propositions en un toucher. */
export function SwapButton({ meal, variant = 'row', className }: SwapButtonProps) {
  const ctx = useQuickSwap();
  const intent = useRef<number | null>(null);
  useEffect(() => () => window.clearTimeout(intent.current ?? undefined), []);
  if (!ctx || !canQuickSwap(meal)) return null;
  const toPlan = isToPlan(meal);
  const label = swapButtonLabel(meal);
  const moment = mealMoment(meal.date, meal.slot);
  const expanded = ctx.openMealId === meal.id;
  const Icon = toPlan ? Lightbulb : RefreshCw;

  const warm = () => {
    window.clearTimeout(intent.current ?? undefined);
    intent.current = window.setTimeout(() => ctx.prefetch(meal), 120);
  };
  const cool = () => window.clearTimeout(intent.current ?? undefined);

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        cool();
        ctx.open(meal, e.currentTarget);
      }}
      onPointerEnter={warm}
      onPointerLeave={cool}
      onFocus={() => ctx.prefetch(meal)}
      aria-haspopup="dialog"
      aria-expanded={expanded}
      aria-label={toPlan ? `Idées de plats pour ${moment}` : `Échanger « ${mealTitle(meal)} » (${moment})`}
      title={toPlan ? 'Voir 3 idées de plats' : 'Échanger ce plat en un clic'}
      className={cn(
        'relative z-[2] inline-flex shrink-0 items-center justify-center gap-1.5 font-semibold whitespace-nowrap transition-[background-color,border-color,color,transform] duration-150 select-none active:scale-[0.96]',
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring after:absolute after:content-['']",
        variant === 'row' &&
          'h-8 rounded-full border border-line-strong bg-surface px-3 text-[13px] text-ink after:-inset-x-1 after:-inset-y-1.5 hover:border-tomato/50 hover:bg-tomato-soft hover:text-tomato-ink [&_svg]:size-3.5',
        variant === 'feature' && 'h-10 rounded-full bg-tomato-soft px-4 text-[14px] text-tomato-ink after:-inset-y-0.5 hover:bg-tomato-strong hover:text-white [&_svg]:size-4',
        variant === 'tile' &&
          'h-8 w-full rounded-xl bg-surface-2 px-2 text-[12px] text-ink-soft after:-inset-y-1.5 hover:bg-tomato-soft hover:text-tomato-ink [&_svg]:size-3.5',
        expanded && (variant === 'feature' ? 'bg-tomato-strong text-white' : 'border-tomato/50 bg-tomato-soft text-tomato-ink'),
        className,
      )}
    >
      <Icon aria-hidden="true" strokeWidth={2.4} />
      {label}
    </button>
  );
}
