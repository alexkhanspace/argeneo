import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import type {
  DismissMemorySuggestionsRequest,
  EventDto,
  EventType,
  ExpenseDto,
  ExpenseInput,
  ExpensesQuery,
  IsoDate,
  MemoryFactDto,
  MemoryFactInput,
  MemoryFactSuggestion,
  StatsResponse,
  Uuid,
  WeekSummary,
} from '@shared/api-types';
import { api } from '@/api/client';
import { qk } from '@/api/queryKeys';

/**
 * Module « mémoire » : faits du foyer (« Ce que Kourses sait de vous »), propositions de faits,
 * journal d'activité paginé, statistiques et dépenses réelles (voir API.md, section Mémoire).
 *
 * Invalidations croisées :
 *  - un fait modifié change le contexte envoyé à Gemini et peut journaliser `memory_added` → historique ;
 *  - une dépense change les statistiques, le coût réel des semaines, le budget conseillé et l'historique.
 */

/** Préfixes (invalidation de toutes les variantes, quel que soit le paramètre). */
const WEEK_PREFIX = qk.week('')[0];
const STATS_PREFIX = qk.stats()[0];

/** Taille d'une page du journal d'activité. */
export const HISTORY_PAGE_SIZE = 30;

// ---------------------------------------------------------------------------
// Faits
// ---------------------------------------------------------------------------

/** GET /memory/facts : tous les faits du foyer (actifs puis désactivés, plus récents d'abord). */
export function useMemoryFacts(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: qk.memoryFacts(),
    queryFn: ({ signal }) => api.get<MemoryFactDto[]>('/memory/facts', undefined, signal),
    staleTime: 30_000,
    enabled: options.enabled ?? true,
  });
}

/** Tri du serveur : actifs d'abord, puis plus récents. */
function sortFacts(list: MemoryFactDto[]): MemoryFactDto[] {
  return [...list].sort((a, b) => Number(b.active) - Number(a.active) || b.createdAt.localeCompare(a.createdAt));
}

function afterFactsChange(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: qk.memoryFacts() });
  void qc.invalidateQueries({ queryKey: qk.history() });
}

/** POST /memory/facts (source « user » par défaut, « voice » pour une dictée, celle d'une proposition acceptée). */
export function useCreateFact() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: MemoryFactInput) => api.post<MemoryFactDto>('/memory/facts', input),
    onSuccess: (fact) => {
      qc.setQueryData<MemoryFactDto[]>(qk.memoryFacts(), (list) => (list ? sortFacts([fact, ...list.filter((f) => f.id !== fact.id)]) : list));
      afterFactsChange(qc);
    },
  });
}

export interface UpdateFactVariables {
  id: Uuid;
  patch: Partial<MemoryFactInput>;
}

/** PATCH /memory/facts/:id — mise à jour optimiste (l'interrupteur « actif » réagit aussitôt). */
export function useUpdateFact() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: UpdateFactVariables) => api.patch<MemoryFactDto>(`/memory/facts/${id}`, patch),
    onMutate: async ({ id, patch }) => {
      await qc.cancelQueries({ queryKey: qk.memoryFacts() });
      const previous = qc.getQueryData<MemoryFactDto[]>(qk.memoryFacts());
      if (previous) {
        qc.setQueryData<MemoryFactDto[]>(
          qk.memoryFacts(),
          previous.map((f) =>
            f.id === id
              ? {
                  ...f,
                  ...(patch.text !== undefined ? { text: patch.text } : {}),
                  ...(patch.personId !== undefined ? { personId: patch.personId } : {}),
                  ...(patch.category !== undefined ? { category: patch.category } : {}),
                  ...(patch.active !== undefined ? { active: patch.active } : {}),
                }
              : f,
          ),
        );
      }
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) qc.setQueryData(qk.memoryFacts(), context.previous);
    },
    onSuccess: (fact) => {
      qc.setQueryData<MemoryFactDto[]>(qk.memoryFacts(), (list) => (list ? list.map((f) => (f.id === fact.id ? fact : f)) : list));
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: qk.memoryFacts() });
    },
  });
}

/** DELETE /memory/facts/:id (définitif : le texte ne sera plus reproposé). */
export function useDeleteFact() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: Uuid) => api.del(`/memory/facts/${id}`),
    onSuccess: (_void, id) => {
      qc.setQueryData<MemoryFactDto[]>(qk.memoryFacts(), (list) => (list ? list.filter((f) => f.id !== id) : list));
      afterFactsChange(qc);
    },
  });
}

// ---------------------------------------------------------------------------
// Propositions de faits
// ---------------------------------------------------------------------------

/** POST /memory/suggest : au plus 6 propositions (Gemini, sinon règles simples) — rien n'est enregistré. */
export function useSuggestFacts() {
  return useMutation({
    mutationFn: () => api.post<MemoryFactSuggestion[]>('/memory/suggest'),
  });
}

/** POST /memory/suggest/dismiss : propositions refusées, à ne plus reproposer. */
export function useDismissSuggestions() {
  return useMutation({
    mutationFn: (texts: string[]) => api.post<void>('/memory/suggest/dismiss', { texts } satisfies DismissMemorySuggestionsRequest),
  });
}

// ---------------------------------------------------------------------------
// Historique (journal d'activité)
// ---------------------------------------------------------------------------

export interface HistoryFilter {
  /** Types retenus (vide ou absent : tous). */
  types?: EventType[];
  from?: string;
  to?: string;
}

/** GET /history paginé par `before` (id du dernier événement reçu), du plus récent au plus ancien. */
export function useHistory(filter: HistoryFilter = {}, options: { enabled?: boolean; pageSize?: number } = {}) {
  const pageSize = options.pageSize ?? HISTORY_PAGE_SIZE;
  const types = filter.types?.length ? [...filter.types].sort() : undefined;
  const key = { types: types ?? null, from: filter.from ?? null, to: filter.to ?? null, pageSize };
  return useInfiniteQuery<EventDto[], Error, InfiniteData<EventDto[], number | null>, ReturnType<typeof qk.history>, number | null>({
    queryKey: qk.history(key),
    initialPageParam: null,
    queryFn: ({ pageParam, signal }) =>
      api.get<EventDto[]>(
        '/history',
        {
          limit: pageSize,
          before: pageParam ?? undefined,
          type: types,
          from: filter.from,
          to: filter.to,
        },
        signal,
      ),
    getNextPageParam: (last) => (last.length < pageSize ? undefined : last[last.length - 1].id),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    enabled: options.enabled ?? true,
  });
}

// ---------------------------------------------------------------------------
// Statistiques
// ---------------------------------------------------------------------------

/** GET /stats?weeks= (1–52, défaut 12). */
export function useStats(weeks = 12, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: qk.stats(weeks),
    queryFn: ({ signal }) => api.get<StatsResponse>('/stats', { weeks }, signal),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    enabled: options.enabled ?? true,
  });
}

// ---------------------------------------------------------------------------
// Dépenses
// ---------------------------------------------------------------------------

/** GET /expenses (plus récentes d'abord ; bornes du ticket incluses ; limite 1–500, défaut 200). */
export function useExpenses(query: ExpensesQuery = {}, options: { enabled?: boolean } = {}) {
  const q: ExpensesQuery = {
    ...(query.from ? { from: query.from } : {}),
    ...(query.to ? { to: query.to } : {}),
    ...(query.limit ? { limit: query.limit } : {}),
  };
  return useQuery({
    queryKey: qk.expenses(q),
    queryFn: ({ signal }) => api.get<ExpenseDto[]>('/expenses', { from: q.from, to: q.to, limit: q.limit }, signal),
    staleTime: 30_000,
    enabled: options.enabled ?? true,
  });
}

/**
 * Semaines de menu existantes sur une plage (GET /weeks) : une dépense n'est rattachée à la semaine choisie
 * que si son menu existe. Clé sous le préfixe « weeks » (invalidée avec les semaines), discriminée pour ne
 * pas partager l'entrée de cache d'une autre vue.
 */
export function useMenuWeeks(from: IsoDate, to: IsoDate, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: qk.weeks({ from, to, view: 'expense-target' }),
    queryFn: ({ signal }) => api.get<WeekSummary[]>('/weeks', { from, to }, signal),
    staleTime: 60_000,
    enabled: options.enabled ?? true,
  });
}

/** Une dépense change les stats, le coût réel des semaines, le budget conseillé et le journal. */
function afterExpensesChange(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: qk.expenses() });
  void qc.invalidateQueries({ queryKey: [STATS_PREFIX] });
  void qc.invalidateQueries({ queryKey: qk.history() });
  void qc.invalidateQueries({ queryKey: qk.weeks() });
  void qc.invalidateQueries({ queryKey: [WEEK_PREFIX] });
  void qc.invalidateQueries({ queryKey: qk.budgetAdvice() });
  void qc.invalidateQueries({ queryKey: qk.shopping() });
}

/** POST /expenses (montant du ticket, date, magasin, note, semaine ou liste rattachée). */
export function useCreateExpense() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ExpenseInput) => api.post<ExpenseDto>('/expenses', input),
    onSuccess: () => afterExpensesChange(qc),
  });
}

/** DELETE /expenses/:id. */
export function useDeleteExpense() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: Uuid) => api.del(`/expenses/${id}`),
    onSuccess: () => afterExpensesChange(qc),
  });
}
