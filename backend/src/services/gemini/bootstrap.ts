import type { AppConfig } from '../../config';
import { createUnconfiguredGemini, setGemini, type GeminiClient } from './index';
import { createConsoleGeminiLogger, createRestGemini, type GeminiLogger } from './rest';
import { createServiceAccountTokenProvider, loadServiceAccount } from './vertex-auth';

/**
 * Installe le client Gemini au démarrage (appelé par server.ts avant buildApp) :
 * 1. clé API (GEMINI_API_KEY) → API Gemini (Google AI Studio) ;
 * 2. sinon compte de service (GEMINI_VERTEX_SA_PATH) → Vertex AI (Google Cloud) — c'est le
 *    mode utilisé en production, avec le compte de service déjà employé par Argeneo ;
 * 3. sinon client « non configuré » (les modules basculent sur leurs replis heuristiques ou 503).
 */
export function bootstrapGemini(config: AppConfig, logger?: GeminiLogger, fetchImpl?: typeof fetch): GeminiClient {
  const log = logger ?? createConsoleGeminiLogger(config.logLevel);
  let client: GeminiClient;
  if (config.geminiApiKey) {
    client = createRestGemini({
      apiKey: config.geminiApiKey,
      model: config.geminiModel,
      imageModel: config.geminiImageModel,
      fallbackModel: config.geminiFallbackModel ?? undefined,
      logger: log,
      fetchImpl,
    });
  } else if (config.geminiVertex) {
    try {
      const sa = loadServiceAccount(config.geminiVertex.saPath);
      const project = config.geminiVertex.project || sa.project_id;
      if (!project) throw new Error('projet Google Cloud inconnu (GEMINI_VERTEX_PROJECT ou project_id du compte de service).');
      client = createRestGemini({
        vertex: { project, location: config.geminiVertex.location, tokenProvider: createServiceAccountTokenProvider(sa, { fetchImpl }) },
        model: config.geminiModel,
        imageModel: config.geminiImageModel,
        fallbackModel: config.geminiFallbackModel ?? undefined,
        logger: log,
        fetchImpl,
      });
      log.info({ project, location: config.geminiVertex.location, model: config.geminiModel }, 'gemini : mode Vertex AI (compte de service)');
    } catch (err) {
      log.error({ detail: (err as Error).message }, 'gemini : configuration Vertex AI invalide, assistant IA désactivé');
      client = createUnconfiguredGemini(config.geminiModel, config.geminiImageModel);
    }
  } else {
    client = createUnconfiguredGemini(config.geminiModel, config.geminiImageModel);
  }
  setGemini(client);
  return client;
}
