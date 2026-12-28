import { useMutation, useQuery, type QueryClient } from '@tanstack/react-query';
import type { IsoDate, VoiceActionType, VoiceConfirmRequest, VoiceContext, VoiceInterpretation, WeekDetail } from '@shared/api-types';
import { api } from '@/api/client';
import { qk } from '@/api/queryKeys';

/**
 * Module « voice » : interprétation d'une commande (texte ou audio WAV) et journalisation
 * de la décision. Les actions elles-mêmes sont exécutées par features/voice/execute.ts
 * via les endpoints REST des modules concernés.
 */

export interface VoiceInterpretInput {
  text?: string;
  /** WAV 16 kHz mono produit par MicRecorder. */
  audio?: Blob;
  context: VoiceContext;
}

/** POST /voice/interpret (JSON pour un texte, multipart pour un enregistrement). */
export function useVoiceInterpret() {
  return useMutation({
    mutationFn: async (input: VoiceInterpretInput): Promise<VoiceInterpretation> => {
      if (input.audio) {
        const form = new FormData();
        form.append('audio', input.audio, 'commande.wav');
        form.append('context', JSON.stringify(input.context));
        if (input.text?.trim()) form.append('text', input.text.trim());
        return api.upload<VoiceInterpretation>('/voice/interpret', form);
      }
      return api.post<VoiceInterpretation>('/voice/interpret', { text: input.text ?? '', context: input.context });
    },
  });
}

/** POST /voice/confirm : décision de l'utilisateur et actions réellement exécutées. */
export function useVoiceConfirm() {
  return useMutation({
    mutationFn: (body: VoiceConfirmRequest) => api.post<void>('/voice/confirm', body),
  });
}

/** Semaine (planning) — même clé et même requête que le module « weeks » : le cache est partagé. */
export function weekQueryOptions(start: IsoDate) {
  return {
    queryKey: qk.week(start),
    queryFn: ({ signal }: { signal?: AbortSignal }) => api.get<WeekDetail>(`/weeks/${start}`, undefined, signal),
    staleTime: 30_000,
  };
}

/** Planning d'une semaine (résolution du repas visé quand on modifie une date dans une carte). */
export function useVoiceWeek(start: IsoDate | null) {
  return useQuery({ ...weekQueryOptions(start ?? ''), enabled: !!start });
}

const WEEK_PREFIX = qk.week('')[0];
const STATS_PREFIX = qk.stats()[0];

/** Invalidations croisées après l'exécution d'une action vocale. */
export function invalidateAfterVoiceAction(qc: QueryClient, type: VoiceActionType, extra: { weekStart?: IsoDate } = {}): void {
  const inv = (queryKey: readonly unknown[]) => void qc.invalidateQueries({ queryKey });
  const planning = () => {
    inv([WEEK_PREFIX]);
    inv(qk.weeks());
    inv([STATS_PREFIX]);
    inv(qk.history());
  };
  switch (type) {
    case 'add_shopping_items':
      inv(qk.shopping());
      inv(qk.history());
      break;
    case 'report_missing':
      // Le serveur passe aussi les articles correspondants du placard à « utilisé » (comme useReportMissing).
      inv(qk.shopping());
      inv(qk.history());
      inv(qk.pantry());
      inv([STATS_PREFIX]);
      inv([WEEK_PREFIX]);
      break;
    case 'set_absence':
      inv(qk.absences());
      planning();
      inv(qk.shopping());
      inv(qk.budgetAdvice());
      break;
    case 'add_recipe':
      inv(qk.recipes());
      inv(qk.history());
      break;
    case 'add_memory_fact':
      inv(qk.memoryFacts());
      inv(qk.history());
      break;
    case 'add_pantry_items':
      inv(qk.pantry());
      inv(qk.shopping());
      inv(qk.history());
      break;
    case 'skip_meal':
    case 'mark_cooked':
      planning();
      inv(qk.pantry());
      inv(qk.shopping());
      inv(qk.recipes());
      break;
    case 'swap_meal':
      planning();
      inv(qk.shopping());
      break;
    case 'feedback':
      planning();
      inv(qk.recipes());
      inv(qk.memoryFacts());
      break;
    case 'set_budget':
      inv(qk.household());
      inv(qk.me());
      inv(qk.budgetAdvice());
      planning();
      inv(qk.shopping());
      break;
    case 'generate_week':
      if (extra.weekStart) inv(qk.week(extra.weekStart));
      planning();
      inv(qk.shopping());
      break;
    case 'answer':
      break;
  }
}
