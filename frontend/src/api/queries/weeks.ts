import { useMutation, useQuery, useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query';
import type {
  AbsenceDto,
  AbsenceInput,
  FeedbackDto,
  FeedbackInput,
  GenerateWeekRequest,
  IsoDate,
  MealDto,
  MealNutrition,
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
import { api, ApiError } from '@/api/client';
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
/** Empreinte du menu (repas, plats, notes de génération) : détecte une génération terminée. */
function weekSignature(week: WeekDetail | undefined): string {
  if (!week) return '';
  const meals = week.days.flatMap((d) => d.meals.map((m) => `${m.id}:${m.kind}:${m.recipe?.id ?? ''}:${m.titleOverride ?? ''}`));
  return `${week.generatedBy ?? ''}|${week.generationNotes ?? ''}|${meals.join(',')}`;
}

export function useGenerateWeek() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ start, request }: GenerateWeekVariables) => {
      const before = weekSignature(qc.getQueryData<WeekDetail>(qk.week(start)));
      const startedAt = Date.now();
      try {
        return await api.post<WeekDetail>(`/weeks/${start}/generate`, request ?? {});
      } catch (err) {
        // Connexion coupée pendant une longue génération (navigateur mobile, réseau) : le serveur
        // continue et enregistre le menu ; on le récupère dès qu'il a changé.
        if (!(err instanceof ApiError) || err.status !== 0 || Date.now() - startedAt < 20_000) throw err;
        for (let i = 0; i < 30; i++) {
          await new Promise((resolve) => setTimeout(resolve, 5_000));
          const week = await api.get<WeekDetail>(`/weeks/${start}`).catch(() => null);
          if (week && weekSignature(week) !== before && (before !== '' || week.generatedBy != null)) return week;
        }
        throw err;
      }
    },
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
      if (contentChanged) staleSwapProposals(qc, meal.id);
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
    mutationFn: ({ id, request }: SwapMealVariables) => api.post<SwapProposal[]>(`/meals/${id}/swap`, cleanSwapRequest(request)),
  });
}

// ---------------------------------------------------------------------------
// Échange en un clic : propositions en cache (préchargées), adoption optimiste, annulation
// ---------------------------------------------------------------------------

const SWAP_PREFIX = 'meal-swap';
/** Les propositions dépendent du reste de la semaine : 10 min de fraîcheur (route limitée à 20/min). */
const SWAP_STALE_MS = 10 * 60_000;

type SwapMealRef = Pick<MealDto, 'id' | 'kind' | 'recipe' | 'titleOverride'>;

function cleanSwapRequest(request: SwapMealRequest): SwapMealRequest {
  const instructions = request.instructions?.trim();
  const out: SwapMealRequest = { mode: request.mode };
  if (instructions) out.instructions = instructions;
  if (request.useAi === false) out.useAi = false;
  if (request.excludeRecipeIds?.length) out.excludeRecipeIds = [...new Set(request.excludeRecipeIds)].slice(-50);
  return out;
}

/** Contenu actuel du repas : une autre recette appelle d'autres propositions. */
function mealContentKey(meal: SwapMealRef): string {
  return meal.recipe?.id ?? (meal.titleOverride ? `plat:${meal.titleOverride}` : meal.kind);
}

/** Clé TanStack des propositions d'un repas pour un filtre (`['meal-swap', id, contenu, mode, consignes]`). */
export function swapQueryKey(meal: SwapMealRef, request: SwapMealRequest) {
  return [
    SWAP_PREFIX,
    meal.id,
    mealContentKey(meal),
    request.mode,
    request.instructions?.trim() ?? '',
    request.useAi === false ? 'sans-ia' : 'ia',
    (request.excludeRecipeIds ?? []).join(','),
  ] as const;
}

function swapQueryOptions(meal: SwapMealRef, request: SwapMealRequest) {
  return {
    queryKey: swapQueryKey(meal, request),
    queryFn: () => api.post<SwapProposal[]>(`/meals/${meal.id}/swap`, cleanSwapRequest(request)),
    staleTime: SWAP_STALE_MS,
    gcTime: 30 * 60_000,
    // Pas de nouvel essai sur une erreur métier (409 repas passé, 429 trop de demandes…).
    retry: (count: number, err: unknown) => count < 1 && (!(err instanceof ApiError) || err.status === 0 || err.status >= 500),
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  };
}

/** Propositions d'échange d'un repas (requête en cache : instantanée si préchargée). */
export function useSwapProposals(meal: SwapMealRef | null | undefined, request: SwapMealRequest, options: { enabled?: boolean } = {}) {
  const ref: SwapMealRef = meal ?? { id: '', kind: 'recipe', recipe: null, titleOverride: null };
  return useQuery({ ...swapQueryOptions(ref, request), enabled: !!meal && (options.enabled ?? true) });
}

/** Précharge les propositions (survol, carte du jour et du lendemain) ; silencieux en cas d'erreur. */
export function prefetchSwapProposals(qc: QueryClient, meal: SwapMealRef, request: SwapMealRequest = { mode: 'other' }) {
  return qc.prefetchQuery(swapQueryOptions(meal, request));
}

/** Les propositions d'un repas sont à redemander (son contenu ou la semaine a changé). */
function staleSwapProposals(qc: QueryClient, mealId: Uuid) {
  void qc.invalidateQueries({ queryKey: [SWAP_PREFIX, mealId], refetchType: 'none' });
}

/** Contenu affiché d'un repas (mise à jour optimiste d'un échange ou de son annulation). */
export function mealContentSnapshot(meal: MealDto): Partial<MealDto> {
  return {
    kind: meal.kind,
    recipe: meal.recipe,
    titleOverride: meal.titleOverride,
    title: meal.title,
    leftoversOf: meal.leftoversOf ?? null,
    estimatedCostCents: meal.estimatedCostCents,
    nutrition: meal.nutrition ?? null,
    warnings: meal.warnings,
    note: meal.note,
    status: meal.status,
  };
}

/** PATCH qui rétablit le contenu d'un repas (« Annuler » après un échange), note comprise. */
export function mealRestorePatch(previous: MealDto): UpdateMealRequest {
  const note = previous.note;
  if (previous.kind === 'leftovers') return { kind: 'leftovers', titleOverride: previous.titleOverride, leftoversOfMealId: previous.leftoversOf?.mealId ?? null, note };
  if (previous.kind !== 'recipe') return { kind: previous.kind, titleOverride: previous.titleOverride, note };
  return { kind: 'recipe', recipeId: previous.recipe?.id ?? null, titleOverride: previous.titleOverride, note };
}

/**
 * Note écrite par le planificateur à propos du plat choisi (« Déjà au menu mardi soir : plat servi
 * une deuxième fois… », « En promotion cette semaine… », « D'après vos consignes… ») : elle ne
 * vaut plus quand le plat change et est effacée lors d'un échange (une note du foyer est gardée).
 */
const PLANNER_NOTE =
  /^(Déjà au menu |En promotion cette semaine|Utilise .+ à consommer rapidement|Plat rapide\s*:|D’après vos consignes|Aucune recette disponible|Aucune de vos recettes|Toutes vos recettes adaptées|« [^»]+ » est prioritaire|Consignes? « )/;

export function isPlannerNote(note: string | null | undefined): boolean {
  return !!note && PLANNER_NOTE.test(note.trim());
}

/**
 * Fiche d'une recette proposée : ses valeurs nutritionnelles quand la proposition ne les donne pas.
 * Même clé que `useRecipe(id)` (cache partagé avec la page recette).
 */
export function useProposalRecipe(recipeId: Uuid | null | undefined, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: qk.recipe(recipeId ?? ''),
    queryFn: ({ signal }) => api.get<RecipeDetail>(`/recipes/${recipeId}`, undefined, signal),
    enabled: !!recipeId && (options.enabled ?? true),
    staleTime: SWAP_STALE_MS,
    refetchOnWindowFocus: false,
  });
}

/** Apports d'une portion de la proposition : fournis par le serveur, sinon fiche recette en cache, sinon brouillon. */
export function proposalNutrition(qc: QueryClient, proposal: SwapProposal): MealNutrition | null {
  if (proposal.nutrition) return proposal.nutrition;
  if (proposal.recipe) return recipeDetailNutrition(qc.getQueryData<RecipeDetail>(qk.recipe(proposal.recipe.id)));
  const n = proposal.draft?.nutritionPerServing;
  return n ? { perPortion: n, coverage: 1, source: 'recipe' } : null;
}

/** Valeurs d'une fiche recette sous la forme `MealNutrition` (null si non calculées). */
export function recipeDetailNutrition(detail: RecipeDetail | null | undefined): MealNutrition | null {
  if (!detail?.nutritionPerServing) return null;
  return { perPortion: detail.nutritionPerServing, coverage: detail.nutritionCoverage ?? 1, source: detail.nutritionSource ?? undefined };
}

/** Brouillon Gemini → corps accepté par POST /recipes (champs d'analyse retirés). */
export function draftToRecipeInput(draft: RecipeDraft): RecipeInput {
  const { assumptions: _assumptions, transcript: _transcript, ...input } = draft;
  return { ...input, origin: input.origin ?? 'gemini' };
}

export interface AdoptProposalVariables {
  mealId: Uuid;
  proposal: SwapProposal;
  /** Note actuelle du repas : effacée si c'est une note du planificateur sur l'ancien plat. */
  previousNote?: string | null;
}

/**
 * Adopte une proposition : recette existante (PATCH du repas, affichée aussitôt : mise à jour
 * optimiste) ou nouvelle recette (POST /recipes avec le brouillon, puis PATCH du repas).
 */
export function useAdoptProposal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ mealId, proposal, previousNote }: AdoptProposalVariables) => {
      let recipeId = proposal.recipe?.id ?? null;
      let created: RecipeDetail | null = null;
      if (!recipeId && proposal.draft) {
        created = await api.post<RecipeDetail>('/recipes', draftToRecipeInput(proposal.draft));
        recipeId = created.id;
      }
      if (!recipeId) throw new Error('Cette proposition ne contient pas de recette.');
      const patch: UpdateMealRequest = { kind: 'recipe', recipeId, titleOverride: null };
      if (isPlannerNote(previousNote)) patch.note = null;
      const meal = await api.patch<MealDto>(`/meals/${mealId}`, patch);
      return { meal, created };
    },
    onMutate: async ({ mealId, proposal, previousNote }) => {
      const recipe = proposal.recipe;
      if (!recipe) return { snapshots: [] as Snapshot[] };
      await qc.cancelQueries({ queryKey: [WEEK_PREFIX] });
      const nutrition = proposalNutrition(qc, proposal);
      const snapshots = patchCachedMeal(qc, mealId, (m) => ({
        ...m,
        kind: 'recipe',
        recipe,
        titleOverride: null,
        title: recipe.title,
        leftoversOf: null,
        estimatedCostCents: proposal.estimatedCostCents,
        nutrition,
        warnings: [],
        status: 'planned',
        note: isPlannerNote(previousNote) ? null : m.note,
      }));
      return { snapshots };
    },
    onError: (_err, _vars, ctx) => restore(qc, ctx?.snapshots),
    onSuccess: ({ meal, created }) => {
      storeMeal(qc, meal);
      staleSwapProposals(qc, meal.id);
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
