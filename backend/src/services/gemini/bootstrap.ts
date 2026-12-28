import type { AppConfig } from '../../config';
import { createUnconfiguredGemini, setGemini } from './index';

/**
 * Installe le client Gemini au démarrage.
 * STUB (fondations) : l'agent « gemini » remplace ce corps pour utiliser
 * createRestGemini(config) (./rest.ts) quand GEMINI_API_KEY est défini.
 */
export function bootstrapGemini(config: AppConfig): void {
  setGemini(createUnconfiguredGemini(config.geminiModel, config.geminiImageModel));
}
