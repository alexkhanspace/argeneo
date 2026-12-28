import { useQuery, type QueryClient } from '@tanstack/react-query';
import type { DealsResponse, Uuid } from '@shared/api-types';
import { api } from '@/api/client';

/**
 * Bons plans de la semaine (GET /api/deals) : promotions alimentaires utiles en cuisine et
 * recettes du foyer qui en profitent.
 *
 *   const deals = useDeals();     // 40 promotions et 40 recettes au plus, allergies de tout le foyer
 *
 * Les bons plans dépendent des recettes (ingrédients, liens produits), des personnes (allergies,
 * portions), de la source de prix et du catalogue : invalider avec `invalidateDeals(qc)`.
 */

/** Limite par défaut (même cache pour l'accueil, les recettes et la semaine). */
export const DEFAULT_DEALS_LIMIT = 40;

export interface DealsQuery {
  /** 1–100 (défaut DEFAULT_DEALS_LIMIT) : limite des promotions ET des recettes renvoyées. */
  limit?: number;
  /** Personnes dont on respecte allergies et régimes (défaut : personnes actives). */
  forPersonIds?: Uuid[];
}

/** Préfixe des clés (à remplacer par `qk.deals` une fois la clé ajoutée au fichier partagé). */
export const DEALS_KEY = 'deals';

export function dealsKey(q?: DealsQuery) {
  return q ? ([DEALS_KEY, q] as const) : ([DEALS_KEY] as const);
}

function normalize(q: DealsQuery = {}): DealsQuery {
  const out: DealsQuery = { limit: DEFAULT_DEALS_LIMIT };
  if (q.limit !== undefined && Number.isFinite(q.limit)) out.limit = Math.min(100, Math.max(1, Math.round(q.limit)));
  if (q.forPersonIds?.length) out.forPersonIds = [...q.forPersonIds].sort();
  return out;
}

/** Bons plans du foyer (cache 5 min : les promotions changent au plus une fois par import). */
export function useDeals(query: DealsQuery = {}, options: { enabled?: boolean } = {}) {
  const q = normalize(query);
  return useQuery({
    queryKey: dealsKey(q),
    queryFn: ({ signal }) => api.get<DealsResponse>('/deals', { limit: q.limit, forPersonIds: q.forPersonIds }, signal),
    staleTime: 5 * 60_000,
    enabled: options.enabled ?? true,
  });
}

/** Invalide tous les bons plans en cache (recettes, liens produits, personnes ou catalogue modifiés). */
export function invalidateDeals(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: [DEALS_KEY] });
}
