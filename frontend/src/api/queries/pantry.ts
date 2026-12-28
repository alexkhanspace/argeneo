import { useMutation, useQuery, useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query';
import type { PantryItemDto, PantryItemInput, PantryListQuery, PantryParseResponse, PantryStats, UpdatePantryItemRequest, Uuid } from '@shared/api-types';
import { api } from '@/api/client';
import { qk } from '@/api/queryKeys';

/**
 * Module « placard » : inventaire frigo / congélateur / placard avec DLC (voir API.md, section Placard).
 * Toute mutation invalide le placard (listes, articles à consommer, bilan), la semaine (`usesExpiringItems`),
 * les courses (le placard est déduit de la liste), les statistiques et l'historique.
 */

/** Préfixes (invalidation de toutes les semaines / statistiques, quel que soit le paramètre). */
const WEEK_PREFIX = qk.week('')[0];
const STATS_PREFIX = qk.stats()[0];

/** Clé du bilan mensuel (sous le préfixe « pantry » pour être invalidée avec le reste). */
const pantryStatsKey = () => qk.pantry({ view: 'stats' });

function invalidateAfterPantryChange(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: qk.pantry() });
  void qc.invalidateQueries({ queryKey: [WEEK_PREFIX] });
  void qc.invalidateQueries({ queryKey: qk.weeks() });
  void qc.invalidateQueries({ queryKey: qk.shopping() });
  void qc.invalidateQueries({ queryKey: [STATS_PREFIX] });
  void qc.invalidateQueries({ queryKey: qk.history() });
}

// ---------------------------------------------------------------------------
// Lecture
// ---------------------------------------------------------------------------

/** GET /pantry : articles (défaut : disponibles), date limite la plus proche d'abord. */
export function usePantry(query: PantryListQuery = {}, options: { enabled?: boolean } = {}) {
  const q: PantryListQuery = { status: query.status ?? 'available', ...(query.location ? { location: query.location } : {}) };
  return useQuery({
    queryKey: qk.pantry(q),
    queryFn: ({ signal }) => api.get<PantryItemDto[]>('/pantry', { status: q.status, location: q.location }, signal),
    staleTime: 30_000,
    enabled: options.enabled ?? true,
  });
}

/** GET /pantry/expiring : disponibles à consommer dans `days` jours (dépassés compris). */
export function useExpiring(days = 3, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: qk.pantryExpiring(days),
    queryFn: ({ signal }) => api.get<PantryItemDto[]>('/pantry/expiring', { days }, signal),
    staleTime: 30_000,
    enabled: options.enabled ?? true,
  });
}

/** GET /pantry/stats : bilan du mois en cours (utilisés, jetés, état du placard). */
export function usePantryStats(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: pantryStatsKey(),
    queryFn: ({ signal }) => api.get<PantryStats>('/pantry/stats', undefined, signal),
    staleTime: 60_000,
    enabled: options.enabled ?? true,
  });
}

// ---------------------------------------------------------------------------
// Écriture
// ---------------------------------------------------------------------------

/** POST /pantry : un article (produit rapproché automatiquement si `productId` est absent). */
export function useAddPantryItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: PantryItemInput) => api.post<PantryItemDto>('/pantry', input),
    onSuccess: () => invalidateAfterPantryChange(qc),
  });
}

/** POST /pantry/bulk : plusieurs articles d'un coup (tout ou rien). */
export function useBulkAdd() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (items: PantryItemInput[]) => api.post<PantryItemDto[]>('/pantry/bulk', { items }),
    onSuccess: () => invalidateAfterPantryChange(qc),
  });
}

export interface QuickAddPantryInput {
  /** Articles déjà au placard (sans date) dont on renseigne la date : PATCH /pantry/:id. */
  dates: { id: Uuid; patch: UpdatePantryItemRequest }[];
  /** Nouveaux articles : POST /pantry/bulk. */
  items: PantryItemInput[];
  /** Appelé après chaque date enregistrée (en cas d'échec plus loin, ces lignes sont déjà faites). */
  onDated?: (id: Uuid) => void;
}

/**
 * Saisie rapide des dates (dictée) : date des articles déjà rangés, puis ajout des autres.
 * Les PATCH (idempotents) passent d'abord, l'ajout groupé (tout ou rien) en dernier.
 */
export function useQuickAddPantry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ dates, items, onDated }: QuickAddPantryInput): Promise<{ dated: PantryItemDto[]; created: PantryItemDto[] }> => {
      const dated: PantryItemDto[] = [];
      for (const d of dates) {
        dated.push(await api.patch<PantryItemDto>(`/pantry/${d.id}`, d.patch));
        onDated?.(d.id);
      }
      const created = items.length ? await api.post<PantryItemDto[]>('/pantry/bulk', { items }) : [];
      return { dated, created };
    },
    onSettled: () => invalidateAfterPantryChange(qc),
  });
}

interface CacheSnapshot {
  key: QueryKey;
  data: unknown;
}

/** La requête en cache ne liste-t-elle que des articles disponibles ? (liste « available » ou « expiring »). */
function listsAvailableOnly(key: QueryKey): boolean {
  if (key[1] === 'expiring') return true;
  const q = key[1];
  return typeof q === 'object' && q !== null && (q as PantryListQuery).status === 'available';
}

/**
 * PATCH /pantry/:id. Mise à jour optimiste : un article « utilisé » ou « jeté » disparaît aussitôt
 * des listes de disponibles (restauré en cas d'erreur).
 */
export function useUpdatePantryItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: Uuid; patch: UpdatePantryItemRequest }) => api.patch<PantryItemDto>(`/pantry/${id}`, patch),
    onMutate: async ({ id, patch }): Promise<{ snapshots: CacheSnapshot[] }> => {
      if (!patch.status || patch.status === 'available') return { snapshots: [] };
      await qc.cancelQueries({ queryKey: qk.pantry() });
      const snapshots: CacheSnapshot[] = [];
      for (const [key, data] of qc.getQueriesData<unknown>({ queryKey: qk.pantry() })) {
        if (!Array.isArray(data) || !listsAvailableOnly(key)) continue;
        snapshots.push({ key, data });
        qc.setQueryData<PantryItemDto[]>(key, (data as PantryItemDto[]).filter((i) => i.id !== id));
      }
      return { snapshots };
    },
    onError: (_err, _vars, ctx) => {
      for (const s of ctx?.snapshots ?? []) qc.setQueryData(s.key, s.data);
    },
    onSettled: () => invalidateAfterPantryChange(qc),
  });
}

/** DELETE /pantry/:id (saisie erronée : suppression définitive, sans statistique). */
export function useDeletePantryItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: Uuid) => api.del(`/pantry/${id}`),
    onMutate: async (id): Promise<{ snapshots: CacheSnapshot[] }> => {
      await qc.cancelQueries({ queryKey: qk.pantry() });
      const snapshots: CacheSnapshot[] = [];
      for (const [key, data] of qc.getQueriesData<unknown>({ queryKey: qk.pantry() })) {
        if (!Array.isArray(data)) continue;
        snapshots.push({ key, data });
        qc.setQueryData<PantryItemDto[]>(key, (data as PantryItemDto[]).filter((i) => i.id !== id));
      }
      return { snapshots };
    },
    onError: (_err, _id, ctx) => {
      for (const s of ctx?.snapshots ?? []) qc.setQueryData(s.key, s.data);
    },
    onSettled: () => invalidateAfterPantryChange(qc),
  });
}

/**
 * POST /pantry/parse : texte ou dictée (WAV) → articles proposés, à vérifier avant l'ajout.
 * Rien n'est enregistré : envoyer ensuite les articles validés à useQuickAddPantry() (ou useBulkAdd()).
 */
export function useParsePantry() {
  return useMutation({
    mutationFn: (input: { audio?: Blob; text?: string }) => {
      if (input.audio) {
        const form = new FormData();
        form.append('audio', input.audio, 'dictee.wav');
        if (input.text?.trim()) form.append('text', input.text.trim());
        return api.upload<PantryParseResponse>('/pantry/parse', form);
      }
      return api.post<PantryParseResponse>('/pantry/parse', { text: input.text ?? '' });
    },
  });
}
