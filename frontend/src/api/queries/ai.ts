import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AiFailureReason, AiStatus } from '@shared/api-types';
import { api, ApiError } from '@/api/client';
import { qk } from '@/api/queryKeys';

/** Statut de l'assistant IA (GET /ai/status) : clé configurée, modèles, dernier test. */
export function useAiStatus(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: qk.aiStatus(),
    queryFn: ({ signal }) => api.get<AiStatus>('/ai/status', undefined, signal),
    staleTime: 60_000,
    enabled: options.enabled ?? true,
  });
}

/**
 * Test de connexion à Gemini (POST /ai/check, responsable du foyer uniquement).
 * Répond toujours 200 : l'échec éventuel est dans `lastCheck` (ok: false + message).
 */
export function useAiCheck() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<AiStatus>('/ai/check'),
    onSuccess: (status) => {
      qc.setQueryData(qk.aiStatus(), status);
      qc.invalidateQueries({ queryKey: qk.authStatus() });
    },
  });
}

/** true si l'erreur vient de l'IA (503 gemini_unavailable) : proposer alors le mode manuel. */
export function isAiUnavailableError(err: unknown): err is ApiError {
  return err instanceof ApiError && err.code === 'gemini_unavailable';
}

/** Cause d'un échec Gemini (`error.details.reason`), ou null (IA non configurée, autre erreur). */
export function aiFailureReason(err: unknown): AiFailureReason | null {
  if (!isAiUnavailableError(err)) return null;
  const details = err.details;
  if (details && typeof details === 'object' && 'reason' in details) {
    const reason = (details as { reason: unknown }).reason;
    if (typeof reason === 'string') return reason as AiFailureReason;
  }
  return null;
}
