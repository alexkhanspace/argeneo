import type { AiStatus } from '@shared/api-types';
import { getGemini, type GeminiClient } from '../../services/gemini';

/**
 * Statut de l'assistant IA. Le dernier test de connexion est gardé en mémoire du
 * processus, rattaché au client Gemini courant : remplacer le client (redémarrage,
 * setGemini en test) repart d'un statut « jamais testé ».
 */
type LastCheck = NonNullable<AiStatus['lastCheck']>;

const lastChecks = new WeakMap<GeminiClient, LastCheck>();
const pendingChecks = new WeakMap<GeminiClient, Promise<LastCheck>>();

export function getAiStatus(): AiStatus {
  const gemini = getGemini();
  return {
    configured: gemini.configured,
    model: gemini.model,
    imageModel: gemini.imageModel,
    lastCheck: lastChecks.get(gemini) ?? null,
  };
}

async function performCheck(gemini: GeminiClient): Promise<LastCheck> {
  let result: { ok: boolean; message: string };
  try {
    result = await gemini.check();
  } catch (err) {
    result = { ok: false, message: err instanceof Error && err.message ? err.message : "L'assistant IA ne répond pas." };
  }
  const entry: LastCheck = { ok: result.ok, at: new Date().toISOString(), message: result.message };
  lastChecks.set(gemini, entry);
  return entry;
}

/** Lance un appel de test (un seul à la fois par client) et renvoie le statut à jour. */
export async function runAiCheck(): Promise<AiStatus> {
  const gemini = getGemini();
  let pending = pendingChecks.get(gemini);
  if (!pending) {
    pending = performCheck(gemini).finally(() => pendingChecks.delete(gemini));
    pendingChecks.set(gemini, pending);
  }
  await pending;
  return getAiStatus();
}
