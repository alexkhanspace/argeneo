import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { PantryItemDto, PantryParseResponse, PantryStats } from '@shared/api-types';
import { badRequest } from '../../lib/errors';
import { audioFile, isMultipart, readMultipart } from '../../lib/multipart';
import { parse, zIdParam } from '../../lib/validate';
import { parsePantryInput, PARSE_TEXT_MAX } from './parse';
import {
  createPantryItems,
  deletePantryItem,
  getPantryStats,
  listExpiring,
  listPantry,
  PantryBulkSchema,
  PantryExpiringQuerySchema,
  PantryItemInputSchema,
  PantryListQuerySchema,
  PantryPatchSchema,
  PantryStatsQuerySchema,
  updatePantryItem,
} from './service';

const ParseTextSchema = z
  .object({ text: z.string({ invalid_type_error: 'texte attendu' }).max(PARSE_TEXT_MAX, `${PARSE_TEXT_MAX} caractères maximum`).optional() })
  .strict();

/**
 * Module « pantry » — placard, frigo, congélateur et DLC (voir API.md, section Placard).
 * Routes authentifiées montées sous /api, toujours limitées au foyer de la session.
 */
export async function pantryRoutes(app: FastifyInstance) {
  app.get('/pantry', async (req): Promise<PantryItemDto[]> => {
    const q = parse(PantryListQuerySchema, req.query ?? {});
    return listPantry(app.db, req.auth.householdId, q);
  });

  app.get('/pantry/expiring', async (req): Promise<PantryItemDto[]> => {
    const q = parse(PantryExpiringQuerySchema, req.query ?? {});
    return listExpiring(app.db, req.auth.householdId, q.days ?? 3);
  });

  app.get('/pantry/stats', async (req): Promise<PantryStats> => {
    const q = parse(PantryStatsQuerySchema, req.query ?? {});
    return getPantryStats(app.db, req.auth.householdId, q);
  });

  app.post('/pantry', async (req): Promise<PantryItemDto> => {
    const body = parse(PantryItemInputSchema, req.body ?? {});
    const [item] = await createPantryItems(app.db, req.auth.householdId, req.auth.userId, [body]);
    return item;
  });

  app.post('/pantry/bulk', async (req): Promise<PantryItemDto[]> => {
    const body = parse(PantryBulkSchema, req.body ?? {});
    return createPantryItems(app.db, req.auth.householdId, req.auth.userId, body.items);
  });

  app.post(
    '/pantry/parse',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req): Promise<PantryParseResponse> => {
      if (isMultipart(req)) {
        const payload = await readMultipart(req);
        const audio = audioFile(payload);
        const text = payload.fields.text?.slice(0, PARSE_TEXT_MAX) ?? null;
        if (!audio && !text?.trim()) throw badRequest('Enregistrement audio (champ « audio ») ou texte attendu.');
        if (audio && audio.data.length === 0) throw badRequest('Enregistrement audio vide.');
        return parsePantryInput({ text, audio: audio ? { data: audio.data, mimeType: audio.mimetype } : null });
      }
      const body = parse(ParseTextSchema, req.body ?? {});
      return parsePantryInput({ text: body.text ?? null });
    },
  );

  app.patch('/pantry/:id', async (req): Promise<PantryItemDto> => {
    const { id } = parse(zIdParam, req.params);
    const body = parse(PantryPatchSchema, req.body ?? {});
    return updatePantryItem(app.db, req.auth.householdId, req.auth.userId, id, body);
  });

  app.delete('/pantry/:id', async (req, reply) => {
    const { id } = parse(zIdParam, req.params);
    await deletePantryItem(app.db, req.auth.householdId, id);
    return reply.code(204).send();
  });
}
