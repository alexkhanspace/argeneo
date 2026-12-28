import { useMutation, useQuery, useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query';
import type {
  AbsenceDto,
  AbsenceInput,
  FeedbackDto,
  FeedbackInput,
  GenerateWeekRequest,
  IsoDate,
  MealDto,
  MoveMealRequest,
  RecipeDetail,
  RecipeDraft,
  RecipeInput,
  SkipMealRequest,
  SkipMealResponse,
  SwapMealRequest,
  SwapProposal,
  UpdateMealRequest,
  UpdateWeekRequest,
  Uuid,
  WeekDetail,
  WeekSummary,
} from '@shared/api-types';
import { api } from '@/api/client';
import { qk } from '@/api/queryKeys';
import { invalidateDeals } from './deals';

/**
 * Module « semaine » : planning, repas, absences (API.md, section Semaine).
 *
 * Toutes les semaines en cache partagent le préfixe `qk.week('')[0]` : un repas est retrouvé
 * et mis à jour où qu'il soit affiché (page Semaine, accueil, assistant vocal). Après chaque
 * mutation, les vues qui dépendent du menu sont invalidées : semaines, liste de courses,
 * statistiques, historique (+ placard, recettes, mémoire selon l'action).
 */

const WEEK_PREFIX = qk.week('')[0];
const STATS_PREFIX = qk.stats()[0];

type Snapshot = [QueryKey, WeekDetail | undefined];

// ---------------------------------------------------------------------------
// Cache : lecture et mise à jour des repas dans toutes les semaines chargées
// ---------------------------------------------------------------------------

function cachedWeeks(qc: QueryClient): [QueryKey, WeekDetail][] {
  return qc.getQueriesData<WeekDetail>({ queryKey: [WEEK_PREFIX] }).filter((e): e is [QueryKey, WeekDetail] => !!e[1] && Array.isArray(e[1].days));
}

/** Repas en cache (toutes semaines confondues), ou null. */
export function findCachedMeal(qc: QueryClient, mealId: Uuid): MealDto | null {
  for (const [, week] of cachedWeeks(qc)) {
    for (const day of week.days) {
      const meal = day.meals.find((m) => m.id === mealId);
      if (meal) return meal;
    }
  }
  return null;
}

/** Applique `update` à la semaine en cache qui contient le repas ; renvoie l'état précédent (annulation). */
function updateWeeksContaining(qc: QueryClient, mealId: Uuid, update: (week: WeekDetail) => WeekDetail): Snapshot[] {
  const snapshots: Snapshot[] = [];
  for (const [key, week] of cachedWeeks(qc)) {
    if (!week.days.some((d) => d.meals.some((m) => m.id === mealId))) continue;
    snapshots.push([key, week]);
    qc.setQueryData<WeekDetail>(key, update(week));
  }
  return snapshots;
}

function mapMeal(week: WeekDetail, mealId: Uuid, fn: (m: MealDto) => MealDto): WeekDetail {
  return { ...week, days: week.days.map((d) => ({ ...d, meals: d.meals.map((m) => (m.id === mealId ? fn(m) : m)) })) };
}

/** Remplace un repas par sa version serveur dans toutes les semaines en cache. */
function storeMeal(qc: QueryClient, meal: MealDto | null | undefined) {
  if (!meal) return;
  updateWeeksContaining(qc, meal.id, (w) => mapMeal(w, meal.id, () => meal));
}

/** Modifie un repas en place (mise à jour optimiste) ; renvoie l'état précédent. */
function patchCachedMeal(qc: QueryClient, mealId: Uuid, fn: (m: MealDto) => MealDto): Snapshot[] {
  return updateWeeksContaining(qc, mealId, (w) => mapMeal(w, mealId, fn));
}

function restore(qc: QueryClient, snapshots: Snapshot[] | undefined) {
  for (const [key, data] of snapshots ?? []) qc.setQueryData(key, data);
}

interface PlanningScope {
  /** Le menu a changé : liste de courses à recalculer (défaut true). */
  shopping?: boolean;
  /** Placard modifié (annulation d'un repas). */
  pantry?: boolean;
  /** Statistiques des recettes (cuisinée, avis, nouvelle recette). */
  recipes?: boolean;
  /** Faits de mémoire (avis négatif). */
  memory?: boolean;
  /** Ne pas invalider les semaines (déjà à jour). */
  skipWeeks?: boolean;
}

/** Invalide tout ce qui dépend du menu. */
export function invalidatePlanning(qc: QueryClient, scope: PlanningScope = {}) {
  const inv = (queryKey: QueryKey) => void qc.invalidateQueries({ queryKey });
  if (!scope.skipWeeks) inv([WEEK_PREFIX]);
  inv(qk.weeks());
  inv([STATS_PREFIX]);
  inv(qk.history());
  if (scope.shopping !== false) inv(qk.shopping());
  if (scope.pantry) inv(qk.pantry());
  if (scope.recipes) {
    inv(qk.recipes());
    inv(['recipe']);
  }
  if (scope.memory) inv(qk.memoryFacts());
}

// ---------------------------------------------------------------------------
// Semaines
// ---------------------------------------------------------------------------

/** Semaine complète (créée vide côté serveur si elle n'existe pas encore). `start` : n'importe quel jour, ramené au lundi par le serveur. */
export function useWeek(start: IsoDate | null | undefined, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: qk.week(start ?? ''),
    queryFn: ({ signal }) => api.get<WeekDetail>(`/weeks/${start}`, undefined, signal),
    enabled: !!start && (options.enabled ?? true),
    staleTime: 15_000,
  });
}

/** Résumés des semaines existantes (défaut serveur : 12 semaines avant → 4 après la semaine en cours). */
export function useWeeks(query: { from?: IsoDate; to?: IsoDate } = {}, options: { enabled?: boolean } = {}) {
  const q = { from: query.from || undefined, to: query.to || undefined };
  return useQuery({
    queryKey: qk.weeks(q),
    queryFn: ({ signal }) => api.get<WeekSummary[]>('/weeks', q, signal),
    staleTime: 60_000,
    enabled: options.enabled ?? true,
  });
}

export interface UpdateWeekVariables {
  start: IsoDate;
  patch: UpdateWeekRequest;
}

/** PATCH /weeks/:start (budget, notes, statut) — budget et notes appliqués aussitôt à l'écran. */
export function useUpdateWeek() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ start, patch }: UpdateWeekVariables) => api.patch<WeekDetail>(`/weeks/${start}`, patch),
    onMutate: async ({ start, patch }) => {
      await qc.cancelQueries({ queryKey: qk.week(start) });
      const previous = qc.getQueryData<WeekDetail>(qk.week(start));
      if (previous) qc.setQueryData<WeekDetail>(qk.week(start), { ...previous, ...patch });
      return { previous };
    },
    onError: (_err, { start }, ctx) => {
      if (ctx?.previous) qc.setQueryData(qk.week(start), ctx.previous);
    },
    onSuccess: (week, { start }) => {
      qc.setQueryData(qk.week(start), week);
      if (week.startDate !== start) qc.setQueryData(qk.week(week.startDate), week);
      void qc.invalidateQueries({ queryKey: qk.weeks() });
      void qc.invalidateQueries({ queryKey: [STATS_PREFIX] });
    },
  });
}

export interface GenerateWeekVariables {
  start: IsoDate;
  request?: GenerateWeekRequest;
}

/** POST /weeks/:start/generate — Gemini, repli heuristique côté serveur. Renvoie la semaine remplie. */
export function useGenerateWeek() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ start, request }: GenerateWeekVariables) => api.post<WeekDetail>(`/weeks/${start}/generate`, request ?? {}),
    onSuccess: (week, { start }) => {
      qc.setQueryData(qk.week(week.startDate), week);
      if (week.startDate !== start) qc.setQueryData(qk.week(start), week);
      // De nouvelles recettes peuvent avoir été créées (Gemini) : elles peuvent profiter des promos.
      invalidatePlanning(qc, { skipWeeks: true, recipes: true });
      invalidateDeals(qc);
    },
  });
}

// ---------------------------------------------------------------------------
// Repas
// ---------------------------------------------------------------------------

export interface UpdateMealVariables {
  id: Uuid;
  patch: UpdateMealRequest;
  /** Champs affichés immédiatement en plus du patch (ex. `recipe`, `title` lors d'un changement de plat). */
  optimistic?: Partial<MealDto>;
}

const SIMPLE_MEAL_FIELDS = ['titleOverride', 'guests', 'servingsOverride', 'locked', 'note', 'kind'] as const;

/** PATCH /meals/:id (recette, type, invités, portions, verrou, note, restes, `status: 'planned'` pour rouvrir). */
export function useUpdateMeal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: UpdateMealVariables) => api.patch<MealDto>(`/meals/${id}`, patch),
    onMutate: async ({ id, patch, optimistic }) => {
      await qc.cancelQueries({ queryKey: [WEEK_PREFIX] });
      const snapshots = patchCachedMeal(qc, id, (m) => {
        const next: MealDto = { ...m, ...optimistic };
        for (const field of SIMPLE_MEAL_FIELDS) {
          if (patch[field] !== undefined) (next as unknown as Record<string, unknown>)[field] = patch[field];
        }
        if (patch.kind && patch.kind !== 'recipe') next.recipe = null;
        const leftovers = m.leftoverServings ?? 0;
        let computed = m.computedServings ?? Math.max(0, m.servings - leftovers);
        if (patch.guests !== undefined) {
          computed = Math.max(0, computed + patch.guests - m.guests);
          next.computedServings = computed;
        }
        const override = patch.servingsOverride !== undefined ? patch.servingsOverride : m.servingsOverride;
        if (patch.guests !== undefined || patch.servingsOverride !== undefined) next.servings = (override ?? computed) + leftovers;
        return next;
      });
      return { snapshots };
    },
    onError: (_err, _vars, ctx) => restore(qc, ctx?.snapshots),
    onSuccess: (meal, { patch }) => {
      storeMeal(qc, meal);
      // `status: 'planned'` (« Replanifier ce repas ») : le repas compte de nouveau dans les courses,
      // et les statistiques de la recette changent s'il était cuisiné.
      const reopened = patch.status !== undefined;
      const contentChanged = patch.recipeId !== undefined || patch.kind !== undefined || patch.leftoversOfMealId !== undefined || reopened;
      const quantityChanged = patch.guests !== undefined || patch.servingsOverride !== undefined;
      invalidatePlanning(qc, { shopping: contentChanged || quantityChanged, recipes: reopened });
    },
  });
}

export interface SwapMealVariables {
  id: Uuid;
  request: SwapMealRequest;
}

/** POST /meals/:id/swap → 2 à 3 propositions (recettes du foyer + idée Gemini éventuelle). Rien n'est modifié. */
export function useSwapMeal() {
  return useMutation({
    mutationFn: ({ id, request }: SwapMealVariables) => api.post<SwapProposal[]>(`/meals/${id}/swap`, request),
  });
}

/** Brouillon Gemini → corps accepté par POST /recipes (champs d'analyse retirés). */
export function draftToRecipeInput(draft: RecipeDraft): RecipeInput {
  const { assumptions: _assumptions, transcript: _transcript, ...input } = draft;
  return { ...input, origin: input.origin ?? 'gemini' };
}

export interface AdoptProposalVariables {
  mealId: Uuid;
  proposal: SwapProposal;
}

/**
 * Adopte une proposition : recette existante (PATCH du repas) ou nouvelle recette
 * (POST /recipes avec le brouillon, puis PATCH du repas).
 */
export function useAdoptProposal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ mealId, proposal }: AdoptProposalVariables) => {
      let recipeId = proposal.recipe?.id ?? null;
      let created: RecipeDetail | null = null;
      if (!recipeId && proposal.draft) {
        created = await api.post<RecipeDetail>('/recipes', draftToRecipeInput(proposal.draft));
        recipeId = created.id;
      }
      if (!recipeId) throw new Error('Cette proposition ne contient pas de recette.');
      const meal = await api.patch<MealDto>(`/meals/${mealId}`, { kind: 'recipe', recipeId, titleOverride: null });
      return { meal, created };
    },
    onSuccess: ({ meal, created }) => {
      storeMeal(qc, meal);
      if (created) {
        qc.setQueryData(qk.recipe(created.id), created);
        invalidateDeals(qc);
      }
      invalidatePlanning(qc, { recipes: !!created });
    },
  });
}

export interface MarkCookedVariables {
  id: Uuid;
  cooked: boolean;
}

/** POST /meals/:id/cooked — coche « cuisiné » immédiatement à l'écran. */
export function useMarkCooked() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, cooked }: MarkCookedVariables) => api.post<MealDto>(`/meals/${id}/cooked`, { cooked }),
    onMutate: async ({ id, cooked }) => {
      await qc.cancelQueries({ queryKey: [WEEK_PREFIX] });
      const snapshots = updateWeeksContaining(qc, id, (w) => {
        const before = w.days.flatMap((d) => d.meals).find((m) => m.id === id);
        const delta = before && before.status !== 'cooked' && cooked ? 1 : before && before.status === 'cooked' && !cooked ? -1 : 0;
        return {
          ...mapMeal(w, id, (m) => ({ ...m, status: cooked ? 'cooked' : 'planned', cookedAt: cooked ? new Date().toISOString() : null })),
          cookedCount: Math.max(0, w.cookedCount + delta),
        };
      });
      return { snapshots };
    },
    onError: (_err, _vars, ctx) => restore(qc, ctx?.snapshots),
    onSuccess: (meal) => {
      storeMeal(qc, meal);
      invalidatePlanning(qc, { shopping: false, recipes: true });
    },
  });
}

export interface SkipMealVariables {
  id: Uuid;
  request: SkipMealRequest;
}

/** POST /meals/:id/skip — « prévu mais pas cuisiné » : reporter ou annuler (ingrédients frais au placard). */
export function useSkipMeal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, request }: SkipMealVariables) => api.post<SkipMealResponse>(`/meals/${id}/skip`, request),
    onSuccess: (res) => {
      storeMeal(qc, res.meal);
      storeMeal(qc, res.movedTo);
      storeMeal(qc, res.displaced ?? null);
      invalidatePlanning(qc, { pantry: res.pantryItemsCreated.length > 0, recipes: true });
    },
  });
}

export interface MealFeedbackVariables {
  id: Uuid;
  input: FeedbackInput;
}

/** POST /meals/:id/feedback — un avis par personne (ou pour le foyer) ; le suivant remplace le précédent. */
export function useMealFeedback() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: MealFeedbackVariables) => api.post<MealDto>(`/meals/${id}/feedback`, input),
    onMutate: async ({ id, input }) => {
      await qc.cancelQueries({ queryKey: [WEEK_PREFIX] });
      const personId = input.personId ?? null;
      const snapshots = patchCachedMeal(qc, id, (m) => {
        const entry: FeedbackDto = { id: `optimistic-${personId ?? 'foyer'}`, rating: input.rating, comment: input.comment ?? null, personId, createdAt: new Date().toISOString() };
        return { ...m, feedback: [...m.feedback.filter((f) => f.personId !== personId), entry] };
      });
      return { snapshots };
    },
    onError: (_err, _vars, ctx) => restore(qc, ctx?.snapshots),
    onSuccess: (meal, { input }) => {
      storeMeal(qc, meal);
      invalidatePlanning(qc, { shopping: false, recipes: true, memory: input.rating === 1 });
    },
  });
}

export interface MoveMealVariables extends MoveMealRequest {}

/** Échange le contenu de deux repas (mise à jour optimiste du glisser-déposer). */
function swapContent(from: MealDto, to: MealDto): [MealDto, MealDto] {
  const content = (m: MealDto) => ({
    kind: m.kind,
    recipe: m.recipe,
    titleOverride: m.titleOverride,
    note: m.note,
    locked: m.locked,
    title: m.title,
    leftoversOf: m.leftoversOf,
    warnings: m.warnings,
    estimatedCostCents: m.estimatedCostCents,
    feedback: m.feedback,
  });
  return [
    { ...from, ...content(to) },
    { ...to, ...content(from) },
  ];
}

/** POST /meals/move — déplace un repas (échange si le créneau cible est occupé). Renvoie la semaine du repas d'origine. */
export function useMoveMeal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: MoveMealVariables) => api.post<WeekDetail>('/meals/move', body),
    onMutate: async ({ fromMealId, toDate, toSlot }) => {
      await qc.cancelQueries({ queryKey: [WEEK_PREFIX] });
      const snapshots = updateWeeksContaining(qc, fromMealId, (w) => {
        const meals = w.days.flatMap((d) => d.meals);
        const from = meals.find((m) => m.id === fromMealId);
        const to = meals.find((m) => m.date === toDate && m.slot === toSlot);
        if (!from || !to || from.id === to.id) return w;
        const [nextFrom, nextTo] = swapContent(from, to);
        return mapMeal(mapMeal(w, from.id, () => nextFrom), to.id, () => nextTo);
      });
      return { snapshots };
    },
    onError: (_err, _vars, ctx) => restore(qc, ctx?.snapshots),
    onSuccess: (week) => {
      qc.setQueryData(qk.week(week.startDate), week);
      // La cible peut être dans une autre semaine : on rafraîchit les autres.
      void qc.invalidateQueries({ queryKey: [WEEK_PREFIX], predicate: (q) => q.queryKey[1] !== week.startDate });
      invalidatePlanning(qc, { skipWeeks: true });
    },
  });
}

// ---------------------------------------------------------------------------
// Absences
// ---------------------------------------------------------------------------

/** Absences qui chevauchent [from, to] (défaut serveur : celles terminées il y a 30 jours au plus). */
export function useAbsences(query: { from?: IsoDate; to?: IsoDate } = {}, options: { enabled?: boolean } = {}) {
  const q = { from: query.from || undefined, to: query.to || undefined };
  return useQuery({
    queryKey: qk.absences(q),
    queryFn: ({ signal }) => api.get<AbsenceDto[]>('/absences', q, signal),
    staleTime: 30_000,
    enabled: options.enabled ?? true,
  });
}

/** POST /absences → une absence par personne ; présents, portions et coûts sont recalculés. */
export function useCreateAbsence() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: AbsenceInput) => api.post<AbsenceDto[]>('/absences', input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.absences() });
      void qc.invalidateQueries({ queryKey: qk.budgetAdvice() });
      invalidatePlanning(qc);
    },
  });
}

/** DELETE /absences/:id — retirée tout de suite de l'écran. */
export function useDeleteAbsence() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: Uuid) => api.del(`/absences/${id}`),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: qk.absences() });
      await qc.cancelQueries({ queryKey: [WEEK_PREFIX] });
      const lists = qc.getQueriesData<AbsenceDto[]>({ queryKey: qk.absences() });
      qc.setQueriesData<AbsenceDto[]>({ queryKey: qk.absences() }, (old) => (Array.isArray(old) ? old.filter((a) => a.id !== id) : old));
      const weeks: Snapshot[] = [];
      for (const [key, week] of cachedWeeks(qc)) {
        if (!week.absences.some((a) => a.id === id)) continue;
        weeks.push([key, week]);
        qc.setQueryData<WeekDetail>(key, { ...week, absences: week.absences.filter((a) => a.id !== id) });
      }
      return { lists, weeks };
    },
    onError: (_err, _id, ctx) => {
      for (const [key, data] of ctx?.lists ?? []) qc.setQueryData(key, data);
      restore(qc, ctx?.weeks);
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: qk.absences() });
      void qc.invalidateQueries({ queryKey: qk.budgetAdvice() });
      invalidatePlanning(qc);
    },
  });
}
