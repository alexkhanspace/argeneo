import type { FastifyInstance } from 'fastify';
import type { AiStatus } from '@shared/api-types';
import { getAiStatus, runAiCheck } from './service';

/**
 * Module « ai » — routes authentifiées montées sous /api (voir API.md).
 *   GET  /ai/status          → AiStatus
 *   POST /ai/check  (owner)  → AiStatus après un appel de test à Gemini
 */
export async function aiRoutes(app: FastifyInstance) {
  app.get('/ai/status', async (): Promise<AiStatus> => getAiStatus());

  app.post(
    '/ai/check',
    {
      // Configuration Gemini commune à tout le serveur : test réservé à l'administrateur.
      preHandler: app.requireAdmin,
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    },
    async (): Promise<AiStatus> => runAiCheck(),
  );
}
