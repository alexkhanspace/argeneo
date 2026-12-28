import { useCallback, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { VoiceAction, VoiceInterpretation } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { isAiUnavailableError } from '@/api/queries/ai';
import { useVoiceConfirm, useVoiceInterpret } from '@/api/queries/voice';
import { plural, todayIso } from '@/lib/format';
import { applySwapProposal, executeVoiceAction } from './execute';
import { answersOf, describeAction, isExecutable, toCards, type ActionCardState, type VoiceActionUpdate } from './model';
import { toVoiceContext, type VoicePageContext } from './pageContext';

/**
 * État de l'assistant vocal pour la session (conservé quand le panneau se ferme) :
 * saisie -> analyse -> cartes d'action -> exécution séquentielle -> journalisation.
 */

export type VoicePhase = 'input' | 'thinking' | 'result';

export interface VoiceHistoryEntry {
  id: string;
  at: number;
  transcript: string;
  reply: string;
  status: 'confirmed' | 'rejected' | 'answered' | 'partial';
  /** Phrases des actions effectuées. */
  done: string[];
}

export interface VoiceError {
  message: string;
  /** 503 gemini_unavailable : proposer d'écrire. */
  aiUnavailable: boolean;
}

const HISTORY_MAX = 5;

export function useVoiceSession() {
  const qc = useQueryClient();
  const interpretMutation = useVoiceInterpret();
  const confirmMutation = useVoiceConfirm();

  const [phase, setPhase] = useState<VoicePhase>('input');
  const [interpretation, setInterpretation] = useState<VoiceInterpretation | null>(null);
  const [cards, setCards] = useState<ActionCardState[]>([]);
  const [running, setRunning] = useState(false);
  const [decided, setDecided] = useState(false);
  const [error, setError] = useState<VoiceError | null>(null);
  const [history, setHistory] = useState<VoiceHistoryEntry[]>([]);
  const [pendingText, setPendingText] = useState<string | null>(null);
  const [swapPending, setSwapPending] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');

  // Références à jour pour les callbacks asynchrones (exécution séquentielle).
  const cardsRef = useRef(cards);
  const decidedRef = useRef(decided);
  decidedRef.current = decided;
  const interpRef = useRef(interpretation);
  interpRef.current = interpretation;

  const today = interpretation?.today ?? todayIso();

  const pushHistory = useCallback((entry: VoiceHistoryEntry) => {
    setHistory((h) => [entry, ...h.filter((x) => x.id !== entry.id)].slice(0, HISTORY_MAX));
  }, []);

  /** Journalise la décision (une seule fois par commande). */
  const finalize = useCallback(
    (forced?: 'confirmed' | 'rejected') => {
      const interp = interpRef.current;
      if (!interp || decidedRef.current) return;
      decidedRef.current = true;
      setDecided(true);
      const current = cardsRef.current;
      const doneCards = current.filter((c) => c.status === 'done');
      const answers = interp.actions.filter((a) => a.type === 'answer');
      const status: 'confirmed' | 'rejected' = forced ?? (doneCards.length || (answers.length && !current.length) ? 'confirmed' : 'rejected');
      const executed: VoiceAction[] = status === 'confirmed' ? [...doneCards.map((c) => c.action), ...(current.length ? [] : answers)] : [];
      confirmMutation.mutate({ voiceLogId: interp.voiceLogId, status, actions: executed }, { onError: () => undefined });
      const pendingLeft = current.some((c) => !c.ignored && c.status !== 'done');
      pushHistory({
        id: interp.voiceLogId,
        at: Date.now(),
        transcript: interp.transcript,
        reply: interp.reply,
        status: !current.length && answers.length ? 'answered' : status === 'rejected' ? 'rejected' : pendingLeft ? 'partial' : 'confirmed',
        done: doneCards.map((c) => describeAction(c.action, interp.today ?? todayIso()).sentence),
      });
    },
    [confirmMutation, pushHistory],
  );

  const reset = useCallback(() => {
    setPhase('input');
    setInterpretation(null);
    interpRef.current = null;
    cardsRef.current = [];
    setCards([]);
    setRunning(false);
    setDecided(false);
    decidedRef.current = false;
    setError(null);
    setPendingText(null);
  }, []);

  /** Nouvelle commande : la précédente est journalisée (confirmée si une action a été faite). */
  const startOver = useCallback(() => {
    finalize();
    reset();
  }, [finalize, reset]);

  const submit = useCallback(
    async (input: { text?: string; audio?: Blob }, ctx: VoicePageContext) => {
      if (interpRef.current && !decidedRef.current) finalize();
      setError(null);
      setPendingText(input.text?.trim() || null);
      setPhase('thinking');
      setAnnouncement('Analyse de votre demande en cours.');
      try {
        const result = await interpretMutation.mutateAsync({ ...input, context: toVoiceContext(ctx) });
        const nextCards = toCards(result.actions);
        setInterpretation(result);
        interpRef.current = result;
        setCards(nextCards);
        cardsRef.current = nextCards;
        setDecided(false);
        decidedRef.current = false;
        setPhase('result');
        const extra = nextCards.length ? ` ${nextCards.length} ${plural(nextCards.length, 'action proposée', 'actions proposées')}.` : '';
        setAnnouncement(`${result.reply}${extra}`);
        // Simple réponse : rien à confirmer, la commande est journalisée tout de suite.
        if (!nextCards.length) finalize();
      } catch (err) {
        const ai = isAiUnavailableError(err);
        setError({
          message: ai && input.audio ? `${errorMessage(err)}` : errorMessage(err),
          aiUnavailable: ai,
        });
        setPhase('input');
        setAnnouncement(errorMessage(err));
        throw err;
      }
    },
    [finalize, interpretMutation],
  );

  // Mise à jour synchrone de la référence : l'exécution séquentielle et la journalisation
  // lisent l'état des cartes juste après chaque mise à jour.
  const updateCard = useCallback((key: string, patch: Partial<ActionCardState>) => {
    const next = cardsRef.current.map((c) => (c.key === key ? { ...c, ...patch } : c));
    cardsRef.current = next;
    setCards(next);
  }, []);

  const runCard = useCallback(
    async (card: ActionCardState): Promise<boolean> => {
      updateCard(card.key, { status: 'running', error: undefined });
      try {
        const result = await executeVoiceAction(card.action, qc, interpRef.current?.today ?? todayIso());
        updateCard(card.key, { status: 'done', result });
        return true;
      } catch (err) {
        updateCard(card.key, { status: 'error', error: errorMessage(err) });
        return false;
      }
    },
    [qc, updateCard],
  );

  /** Exécute, dans l'ordre, toutes les actions non ignorées et pas encore faites. */
  const confirmAll = useCallback(async () => {
    const todo = cardsRef.current.filter((c) => !c.ignored && c.status !== 'done');
    if (!todo.length) {
      finalize();
      return;
    }
    setRunning(true);
    let ok = 0;
    let failed = 0;
    for (const card of todo) {
      // L'utilisateur a pu modifier la carte entre-temps : version courante.
      const current = cardsRef.current.find((c) => c.key === card.key) ?? card;
      if (await runCard(current)) ok++;
      else failed++;
    }
    setRunning(false);
    if (ok) toast.success(`${ok} ${plural(ok, 'action effectuée', 'actions effectuées')}.`);
    if (failed) toast.error(`${failed} ${plural(failed, 'action n’a pas pu être effectuée', 'actions n’ont pas pu être effectuées')} : voyez le détail dans le panneau.`);
    setAnnouncement([ok ? `${ok} ${plural(ok, 'action effectuée', 'actions effectuées')}.` : '', failed ? `${failed} en échec.` : ''].join(' ').trim());
    if (!failed) finalize('confirmed');
  }, [finalize, runCard]);

  const retry = useCallback(
    async (key: string) => {
      const card = cardsRef.current.find((c) => c.key === key);
      if (!card) return;
      setRunning(true);
      const ok = await runCard(card);
      setRunning(false);
      if (ok) {
        toast.success('Action effectuée.');
        if (cardsRef.current.every((c) => c.ignored || c.status === 'done')) finalize('confirmed');
      }
    },
    [finalize, runCard],
  );

  const reject = useCallback(() => {
    finalize(cardsRef.current.some((c) => c.status === 'done') ? 'confirmed' : 'rejected');
    reset();
  }, [finalize, reset]);

  const chooseSwap = useCallback(
    async (key: string, index: number) => {
      const card = cardsRef.current.find((c) => c.key === key);
      const swap = card?.result?.swap;
      if (!card || !swap || swap.chosen !== undefined) return;
      const proposal = swap.proposals[index];
      if (!proposal) return;
      setSwapPending(key);
      try {
        const title = await applySwapProposal(swap.mealId, proposal, qc);
        updateCard(key, { result: { ...card.result!, message: `« ${title} » remplace le plat prévu.`, swap: { ...swap, chosen: index } } });
        toast.success(`« ${title} » est au menu.`);
      } catch (err) {
        toast.error(errorMessage(err));
      } finally {
        setSwapPending(null);
      }
    },
    [qc, updateCard],
  );

  return {
    phase,
    interpretation,
    cards,
    running,
    decided,
    error,
    history,
    pendingText,
    swapPending,
    announcement,
    today,
    answers: interpretation ? answersOf(interpretation.actions) : [],
    clearError: () => setError(null),
    submit,
    confirmAll,
    retry,
    reject,
    startOver,
    chooseSwap,
    setCardAction: (key: string, update: VoiceActionUpdate) => {
      // La forme fonction s'applique à l'action COURANTE (cardsRef, à jour de façon synchrone) :
      // deux synchronisations d'un même rendu ne s'écrasent pas.
      const card = cardsRef.current.find((c) => c.key === key);
      if (!card) return;
      const action = typeof update === 'function' ? update(card.action) : update;
      if (action === card.action) return;
      // Une carte bloquée (repas introuvable, liste vide…) se réactive dès qu'elle devient exécutable.
      const wasBlocked = !isExecutable(card.action);
      const nowOk = isExecutable(action);
      updateCard(key, { action, ...(nowOk ? (wasBlocked ? { ignored: false } : {}) : { ignored: true }) });
    },
    setCardIgnored: (key: string, ignored: boolean) => updateCard(key, { ignored }),
  };
}

export type VoiceSession = ReturnType<typeof useVoiceSession>;
