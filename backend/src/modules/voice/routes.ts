import type { FastifyInstance } from 'fastify';
import type { VoiceContext, VoiceInterpretation } from '@shared/api-types';
import { badRequest } from '../../lib/errors';
import { audioFile, isMultipart, readMultipart } from '../../lib/multipart';
import { parse } from '../../lib/validate';
import { ConfirmBodySchema, InterpretBodySchema, LIMITS, VoiceContextSchema } from './schema';
import { confirmVoice, interpretVoice } from './service';

/**
 * Module « voice » — assistant vocal (voir API.md, section Voix).
 *   POST /voice/interpret : JSON { text, context } ou multipart (audio + context JSON [+ text])
 *   POST /voice/confirm   : { voiceLogId, status, actions? } -> 204
 */

function parseContext(raw: unknown): VoiceContext {
  let value = raw;
  if (typeof raw === 'string') {
    if (!raw.trim()) return {};
    try {
      value = JSON.parse(raw);
    } catch {
      throw badRequest('Champ « context » invalide : JSON attendu.');
    }
  }
  const ctx = VoiceContextSchema.parse(value ?? {});
  const out: VoiceContext = {};
  for (const [k, v] of Object.entries(ctx)) if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  return out;
}

export async function voiceRoutes(app: FastifyInstance) {
  // Un appel Gemini par requête (facturé) : limité comme les autres routes IA.
  app.post('/voice/interpret', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req): Promise<VoiceInterpretation> => {
    const auth = { householdId: req.auth.householdId, userId: req.auth.userId };
    if (isMultipart(req)) {
      // Un seul fichier (l'enregistrement) : borne la mémoire retenue par requête.
      const payload = await readMultipart(req, { maxFiles: 1 });
      const audio = audioFile(payload);
      const text = payload.fields.text?.trim() || null;
      if (!audio && !text) throw badRequest('Enregistrement audio (champ « audio ») ou texte attendu.');
      if (audio && audio.data.length < 64) throw badRequest('Enregistrement vide : réessayez en parlant près du micro.');
      if (text && text.length > LIMITS.textMax) throw badRequest(`Texte trop long (${LIMITS.textMax} caractères au maximum).`);
      return interpretVoice(app.db, auth, {
        text,
        audio: audio ? { data: audio.data, mimeType: audio.mimetype } : null,
        context: parseContext(payload.fields.context),
      });
    }
    const body = parse(InterpretBodySchema, req.body ?? {});
    return interpretVoice(app.db, auth, { text: body.text, context: parseContext(body.context) });
  });

  app.post('/voice/confirm', async (req, reply) => {
    const body = parse(ConfirmBodySchema, req.body ?? {});
    await confirmVoice(app.db, { householdId: req.auth.householdId, userId: req.auth.userId }, body);
    return reply.code(204).send();
  });
}
