import { useEffect, useSyncExternalStore } from 'react';
import { onlineManager, useMutation, useQuery, useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query';
import type {
  AdoptPromoRequest,
  GenerateListRequest,
  IsoDate,
  MeResponse,
  RecurringItemDto,
  RecurringItemInput,
  ReportMissingRequest,
  ReportMissingResponse,
  ShoppingItemDto,
  ShoppingListDetail,
  ShoppingListsQuery,
  ShoppingListSummary,
  CompleteListRequest,
  Uuid,
} from '@shared/api-types';
import { api, ApiError } from '@/api/client';
import { qk } from '@/api/queryKeys';
import { useMe } from '@/api/queries/auth';
import {
  enqueueAdd,
  enqueueDelete,
  enqueueUpdate,
  getStatus,
  hasPendingFor,
  hasPendingForItem,
  readSnapshot,
  saveSnapshot,
  settle,
  start,
  subscribe,
  withPending,
  type AddInput,
  type SyncOutcome,
  type SyncStatus,
  type UpdateInput,
} from '@/features/shopping/sync';
import { adoptDealLocally, upsertItem } from '@/features/shopping/model';

/**
 * Module « courses » (API.md, section Courses).
 *
 * Les modifications d'articles (ajout, coche, paquets, note, produit, suppression) sont
 * optimistes et fonctionnent hors ligne : elles passent par la file persistée de
 * `features/shopping/sync.ts`, rejouée au retour du réseau. Les lectures de liste superposent
 * les modifications encore en file. Les autres actions (génération, fin des courses,
 * « il manque… », récurrents) exigent le réseau.
 */

export type { SyncOutcome, SyncStatus } from '@/features/shopping/sync';
/** Efface l'instantané et la file hors ligne de la liste (déconnexion sur un appareil partagé). */
export { clearOfflineData as clearShoppingOfflineData } from '@/features/shopping/sync';

const WEEK_PREFIX = qk.week('')[0];
const STATS_PREFIX = qk.stats()[0];

/** Erreur levée par les actions qui exigent une connexion. */
export function offlineError(action: string): ApiError {
  return new ApiError(0, 'network', `Pas de réseau : ${action} dès que la connexion revient.`);
}

function requireOnline(action: string) {
  if (!onlineManager.isOnline()) throw offlineError(action);
}

function householdIdOf(qc: QueryClient): string | null {
  return qc.getQueryData<MeResponse | null>(qk.me())?.household.id ?? null;
}

/** Range une liste reçue du serveur dans le cache (liste en cours et/ou liste par identifiant). */
function storeList(qc: QueryClient, list: ShoppingListDetail) {
  const merged = withPending(list);
  qc.setQueryData(qk.shoppingList(list.id), merged);
  const current = qc.getQueryData<ShoppingListDetail>(qk.shoppingCurrent());
  if (list.status === 'active') {
    qc.setQueryData(qk.shoppingCurrent(), merged);
  } else if (current?.id === list.id) {
    void qc.invalidateQueries({ queryKey: qk.shoppingCurrent() });
  }
  saveSnapshot(householdIdOf(qc), list);
}

/** Démarre le moteur de synchronisation (rejeu au retour du réseau). */
function useSyncEngine() {
  const qc = useQueryClient();
  useEffect(() => {
    start(qc);
  }, [qc]);
  return qc;
}

// ---------------------------------------------------------------------------
// Lecture
// ---------------------------------------------------------------------------

/**
 * Liste en cours (créée par le serveur si besoin). Affichée aussitôt depuis le dernier instantané
 * local (lancement hors ligne), puis rafraîchie ; les modifications en file sont superposées.
 */
export function useCurrentList(options: { enabled?: boolean } = {}) {
  const qc = useSyncEngine();
  const hid = useMe().data?.household.id ?? null;
  return useQuery({
    queryKey: qk.shoppingCurrent(),
    queryFn: async ({ signal }) => {
      start(qc);
      await settle();
      const list = await api.get<ShoppingListDetail>('/shopping/lists/current', undefined, signal);
      saveSnapshot(householdIdOf(qc), list);
      qc.setQueryData(qk.shoppingList(list.id), withPending(list));
      return withPending(list);
    },
    initialData: () => {
      const s = readSnapshot(hid);
      return s ? withPending(s.list) : undefined;
    },
    initialDataUpdatedAt: () => readSnapshot(hid)?.savedAt,
    staleTime: 10_000,
    enabled: options.enabled ?? true,
  });
}

/** Une liste par identifiant (historique, lecture). */
export function useList(id: Uuid | null | undefined, options: { enabled?: boolean } = {}) {
  const qc = useSyncEngine();
  return useQuery({
    queryKey: qk.shoppingList(id ?? ''),
    queryFn: async ({ signal }) => {
      start(qc);
      if (id && hasPendingFor(id)) await settle();
      return withPending(await api.get<ShoppingListDetail>(`/shopping/lists/${id}`, undefined, signal));
    },
    enabled: !!id && (options.enabled ?? true),
    staleTime: 15_000,
  });
}

/** Historique : liste active d'abord, puis les plus récentes. */
export function useLists(query: ShoppingListsQuery = {}, options: { enabled?: boolean } = {}) {
  const q: ShoppingListsQuery = { status: query.status, limit: query.limit };
  return useQuery({
    queryKey: [...qk.shoppingLists(), q],
    queryFn: ({ signal }) => api.get<ShoppingListSummary[]>('/shopping/lists', { status: q.status, limit: q.limit }, signal),
    staleTime: 30_000,
    enabled: options.enabled ?? true,
  });
}

/** État de la file hors ligne (modifications en attente, envoi en cours). */
export function useShoppingSync(): SyncStatus {
  useSyncEngine();
  return useSyncExternalStore(subscribe, getStatus, getStatus);
}

// ---------------------------------------------------------------------------
// Articles (optimistes, hors ligne)
// ---------------------------------------------------------------------------

/**
 * Ajout d'un article (produit du catalogue — alimentaire ou non — ou libellé libre).
 * Une ligne identique non cochée est complétée. Résout `{ status: 'queued' }` hors ligne.
 *   add.mutate({ listId, body: { productId: p.id }, product: p })
 */
export function useAddItem() {
  const qc = useSyncEngine();
  return useMutation<SyncOutcome, unknown, AddInput>({
    networkMode: 'always',
    mutationFn: (input) => enqueueAdd(qc, input),
  });
}

/**
 * Modification d'un article : cocher (instantané, même hors ligne), paquets, libellé, note,
 * produit (`rememberProduct` : le produit devient celui de l'ingrédient).
 *   update.mutate({ id: item.id, patch: { checked: true } })
 */
export function useUpdateItem() {
  const qc = useSyncEngine();
  return useMutation<SyncOutcome, unknown, UpdateInput>({
    networkMode: 'always',
    mutationFn: (input) => enqueueUpdate(qc, input),
  });
}

/** Suppression d'un article (optimiste, hors ligne). */
export function useDeleteItem() {
  const qc = useSyncEngine();
  return useMutation<SyncOutcome, unknown, Uuid>({
    networkMode: 'always',
    mutationFn: (id) => enqueueDelete(qc, id),
  });
}

// ---------------------------------------------------------------------------
// Actions en ligne
// ---------------------------------------------------------------------------

export interface GenerateListVars extends GenerateListRequest {
  /** N'importe quel jour de la semaine (défaut : celui passé au hook). */
  start?: IsoDate;
}

/** Génère (ou régénère) la liste depuis le menu d'une semaine. */
export function useGenerateList(defaultStart?: IsoDate) {
  const qc = useSyncEngine();
  return useMutation<ShoppingListDetail, unknown, GenerateListVars>({
    networkMode: 'always',
    mutationFn: async ({ start: weekStart, ...body }) => {
      requireOnline('la liste sera générée');
      const target = weekStart ?? defaultStart;
      if (!target) throw new ApiError(400, 'validation', 'Semaine à générer manquante.');
      // Les coches en attente doivent être connues du serveur (lignes cochées conservées).
      await settle();
      return api.post<ShoppingListDetail>(`/shopping/lists/from-week/${target}`, body);
    },
    onSuccess: (list) => {
      storeList(qc, list);
      void qc.invalidateQueries({ queryKey: qk.shoppingLists() });
      void qc.invalidateQueries({ queryKey: qk.recurring() });
      void qc.invalidateQueries({ queryKey: [WEEK_PREFIX] });
      void qc.invalidateQueries({ queryKey: qk.weeks() });
      void qc.invalidateQueries({ queryKey: qk.history() });
    },
  });
}

export interface CompleteListVars extends CompleteListRequest {
  listId: Uuid;
}

/** « J'ai fini mes courses » : ticket (dépense), rangement au placard, report des non cochés. */
export function useCompleteList() {
  const qc = useSyncEngine();
  return useMutation<ShoppingListDetail, unknown, CompleteListVars>({
    networkMode: 'always',
    mutationFn: async ({ listId, ...body }) => {
      requireOnline('vous pourrez terminer les courses');
      await settle(12_000);
      if (hasPendingFor(listId)) throw offlineError('vos dernières coches seront envoyées, puis vous pourrez terminer les courses');
      return api.post<ShoppingListDetail>(`/shopping/lists/${listId}/complete`, body);
    },
    onSuccess: (list) => {
      qc.setQueryData(qk.shoppingList(list.id), list);
      saveSnapshot(householdIdOf(qc), list);
      void qc.invalidateQueries({ queryKey: qk.shoppingCurrent() });
      void qc.invalidateQueries({ queryKey: qk.shoppingLists() });
      void qc.invalidateQueries({ queryKey: qk.pantry() });
      void qc.invalidateQueries({ queryKey: [STATS_PREFIX] });
      void qc.invalidateQueries({ queryKey: qk.expenses() });
      void qc.invalidateQueries({ queryKey: qk.history() });
      void qc.invalidateQueries({ queryKey: [WEEK_PREFIX] });
      void qc.invalidateQueries({ queryKey: qk.weeks() });
    },
  });
}

/** « Il manque… » : ajouté à la liste en cours, placard mis à jour, remplacements proposés (avec un repas). */
export function useReportMissing() {
  const qc = useSyncEngine();
  return useMutation<ReportMissingResponse, unknown, ReportMissingRequest>({
    networkMode: 'always',
    mutationFn: async (body) => {
      requireOnline('le manque sera signalé');
      return api.post<ReportMissingResponse>('/shopping/missing', body);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.shopping() });
      void qc.invalidateQueries({ queryKey: qk.pantry() });
      void qc.invalidateQueries({ queryKey: [STATS_PREFIX] });
      void qc.invalidateQueries({ queryKey: qk.history() });
    },
  });
}

// ---------------------------------------------------------------------------
// Bons plans (promotions équivalentes)
// ---------------------------------------------------------------------------

function isListDetail(data: unknown): data is ShoppingListDetail {
  return !!data && typeof data === 'object' && Array.isArray((data as ShoppingListDetail).items) && typeof (data as ShoppingListDetail).id === 'string';
}

/** Applique `fn` aux listes en cache qui contiennent l'article ; renvoie leur état précédent. */
function patchListsWithItem(qc: QueryClient, itemId: string, fn: (list: ShoppingListDetail) => ShoppingListDetail): [QueryKey, ShoppingListDetail][] {
  const previous: [QueryKey, ShoppingListDetail][] = [];
  for (const [key, data] of qc.getQueriesData<unknown>({ queryKey: qk.shopping() })) {
    if (!isListDetail(data) || !data.items.some((i) => i.id === itemId)) continue;
    previous.push([key, data]);
    qc.setQueryData<ShoppingListDetail>(key, fn(data));
  }
  return previous;
}

export interface AdoptPromoVars extends AdoptPromoRequest {
  /** Ligne « menu » non cochée qui a un `promoAlternative`. */
  item: ShoppingItemDto;
}

/**
 * « Prendre » le bon plan d'une ligne (POST /shopping/items/:id/adopt-promo) : la ligne passe aussitôt
 * au produit en promotion (montant réduit de l'économie annoncée), puis la réponse du serveur la
 * remplace et la liste est relue (totaux, économies). En ligne seulement ; annulé en cas de refus.
 *   adopt.mutate({ item }, { onSuccess: (dto) => toast.success(…) })
 */
export function useAdoptPromo() {
  const qc = useSyncEngine();
  return useMutation<ShoppingItemDto, unknown, AdoptPromoVars, { previous: [QueryKey, ShoppingListDetail][] }>({
    networkMode: 'always',
    onMutate: async ({ item }) => {
      // Une lecture en cours de la liste écraserait l'affichage immédiat.
      await Promise.all([qc.cancelQueries({ queryKey: qk.shoppingCurrent() }), qc.cancelQueries({ queryKey: qk.shoppingList('').slice(0, 2) })]);
      return { previous: patchListsWithItem(qc, item.id, (l) => adoptDealLocally(l, item.id)) };
    },
    mutationFn: async ({ item, productId }) => {
      requireOnline('vous pourrez profiter de la promotion');
      // Une modification en file de cet article (paquets, produit) doit être connue du serveur d'abord.
      if (hasPendingForItem(item.id)) await settle();
      const body: AdoptPromoRequest = productId != null ? { productId } : {};
      return api.post<ShoppingItemDto>(`/shopping/items/${item.id}/adopt-promo`, body);
    },
    onError: (_err, _vars, ctx) => {
      for (const [key, data] of ctx?.previous ?? []) qc.setQueryData(key, data);
    },
    onSuccess: (dto) => {
      patchListsWithItem(qc, dto.id, (l) => upsertItem(l, dto));
      // Le produit devient le lien (non confirmé) de l'ingrédient : coût des recettes et des semaines.
      void qc.invalidateQueries({ queryKey: qk.recipes() });
      void qc.invalidateQueries({ queryKey: ['recipe'] });
      void qc.invalidateQueries({ queryKey: ['ingredient-match'] });
      void qc.invalidateQueries({ queryKey: [WEEK_PREFIX] });
    },
    onSettled: () => {
      // Totaux du serveur : économies grâce aux promos, bons plans restants, restes au placard.
      void qc.invalidateQueries({ queryKey: qk.shoppingCurrent() });
      void qc.invalidateQueries({ queryKey: qk.shoppingLists() });
    },
  });
}

// ---------------------------------------------------------------------------
// Articles récurrents
// ---------------------------------------------------------------------------

/** Articles récurrents (actifs d'abord, puis par libellé). */
export function useRecurring(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: qk.recurring(),
    queryFn: ({ signal }) => api.get<RecurringItemDto[]>('/shopping/recurring', undefined, signal),
    staleTime: 60_000,
    enabled: options.enabled ?? true,
  });
}

export function useCreateRecurring() {
  const qc = useQueryClient();
  return useMutation<RecurringItemDto, unknown, RecurringItemInput>({
    networkMode: 'always',
    mutationFn: async (input) => {
      requireOnline('l’article récurrent sera créé');
      return api.post<RecurringItemDto>('/shopping/recurring', input);
    },
    onSuccess: (dto) => {
      qc.setQueryData<RecurringItemDto[]>(qk.recurring(), (old) => (old ? [...old.filter((r) => r.id !== dto.id), dto] : old));
      void qc.invalidateQueries({ queryKey: qk.recurring() });
    },
  });
}

/** Modification d'un article récurrent (optimiste : actif, fréquence, paquets). */
export function useUpdateRecurring() {
  const qc = useQueryClient();
  return useMutation<RecurringItemDto, unknown, { id: Uuid; patch: Partial<RecurringItemInput> }, { previous?: RecurringItemDto[] }>({
    networkMode: 'always',
    mutationFn: async ({ id, patch }) => {
      requireOnline('l’article récurrent sera modifié');
      return api.patch<RecurringItemDto>(`/shopping/recurring/${id}`, patch);
    },
    onMutate: async ({ id, patch }) => {
      await qc.cancelQueries({ queryKey: qk.recurring() });
      const previous = qc.getQueryData<RecurringItemDto[]>(qk.recurring());
      if (previous) {
        const { productId: _p, ...visible } = patch;
        qc.setQueryData<RecurringItemDto[]>(
          qk.recurring(),
          previous.map((r) => (r.id === id ? { ...r, ...visible } : r)),
        );
      }
      return { previous };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.previous) qc.setQueryData(qk.recurring(), ctx.previous);
    },
    onSuccess: (dto) => {
      qc.setQueryData<RecurringItemDto[]>(qk.recurring(), (old) => old?.map((r) => (r.id === dto.id ? dto : r)));
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: qk.recurring() }),
  });
}

export function useDeleteRecurring() {
  const qc = useQueryClient();
  return useMutation<void, unknown, Uuid, { previous?: RecurringItemDto[] }>({
    networkMode: 'always',
    mutationFn: async (id) => {
      requireOnline('l’article récurrent sera supprimé');
      await api.del(`/shopping/recurring/${id}`);
    },
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: qk.recurring() });
      const previous = qc.getQueryData<RecurringItemDto[]>(qk.recurring());
      if (previous) qc.setQueryData<RecurringItemDto[]>(qk.recurring(), previous.filter((r) => r.id !== id));
      return { previous };
    },
    onError: (_e, _id, ctx) => {
      if (ctx?.previous) qc.setQueryData(qk.recurring(), ctx.previous);
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: qk.recurring() });
      // Les lignes déjà ajoutées perdent leur lien avec l'article récurrent.
      void qc.invalidateQueries({ queryKey: qk.shoppingCurrent() });
    },
  });
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

/** URL de téléchargement de l'export (cookie de session envoyé, fichier en pièce jointe). */
export function exportUrl(listId: Uuid, format: 'txt' | 'csv'): string {
  return api.url(`/shopping/lists/${listId}/export`, { format });
}

/** Texte de l'export (copie, partage). */
export async function fetchExportText(listId: Uuid): Promise<string> {
  const text = await api.get<unknown>(`/shopping/lists/${listId}/export`, { format: 'txt' });
  if (typeof text !== 'string') throw new ApiError(500, 'export', 'Export de la liste illisible.');
  return text;
}
