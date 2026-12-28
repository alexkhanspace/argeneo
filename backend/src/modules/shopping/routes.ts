import type { FastifyInstance } from 'fastify';
import type { RecurringItemDto, ReportMissingResponse, ShoppingItemDto, ShoppingListDetail, ShoppingListSummary } from '@shared/api-types';
import { parse, zIdParam } from '../../lib/validate';
import { exportContentType, exportFilename, renderExport } from './export';
import {
  AddItemSchema,
  AdoptPromoSchema,
  CompleteListSchema,
  ExportQuerySchema,
  GenerateListSchema,
  ListsQuerySchema,
  RecurringInputSchema,
  RecurringPatchSchema,
  ReportMissingSchema,
  UpdateItemSchema,
  WeekStartParamSchema,
} from './schemas';
import {
  addItem,
  adoptPromo,
  completeList,
  createRecurring,
  deleteItem,
  deleteRecurring,
  generateFromWeek,
  getCurrentList,
  getListDetail,
  listRecurring,
  listSummaries,
  reportMissing,
  updateItem,
  updateRecurring,
} from './service';

/**
 * Module « shopping » — liste de courses (voir API.md, section Courses). Routes authentifiées
 * montées sous /api ; tout est limité au foyer de la session (ressource d'un autre foyer -> 404).
 */
export async function shoppingRoutes(app: FastifyInstance) {
  // --- Listes ---------------------------------------------------------------------
  app.get('/shopping/lists', async (req): Promise<ShoppingListSummary[]> => {
    const q = parse(ListsQuerySchema, req.query ?? {});
    return listSummaries(app.db, req.auth.householdId, q);
  });

  app.get('/shopping/lists/current', async (req): Promise<ShoppingListDetail> => {
    return getCurrentList(app.db, req.auth.householdId);
  });

  app.get('/shopping/lists/:id', async (req): Promise<ShoppingListDetail> => {
    const { id } = parse(zIdParam, req.params);
    return getListDetail(app.db, req.auth.householdId, id);
  });

  app.post('/shopping/lists/from-week/:start', async (req): Promise<ShoppingListDetail> => {
    const { start } = parse(WeekStartParamSchema, req.params);
    const body = parse(GenerateListSchema, req.body ?? {});
    return generateFromWeek(app.db, req.auth.householdId, req.auth.userId, start, body);
  });

  app.post('/shopping/lists/:id/items', async (req, reply): Promise<ShoppingItemDto> => {
    const { id } = parse(zIdParam, req.params);
    const body = parse(AddItemSchema, req.body ?? {});
    const { item, created } = await addItem(app.db, req.auth.householdId, id, body);
    reply.code(created ? 201 : 200);
    return item;
  });

  app.post('/shopping/lists/:id/complete', async (req): Promise<ShoppingListDetail> => {
    const { id } = parse(zIdParam, req.params);
    const body = parse(CompleteListSchema, req.body ?? {});
    return completeList(app.db, req.auth.householdId, req.auth.userId, id, body);
  });

  app.get('/shopping/lists/:id/export', async (req, reply) => {
    const { id } = parse(zIdParam, req.params);
    const { format = 'txt' } = parse(ExportQuerySchema, req.query ?? {});
    const list = await getListDetail(app.db, req.auth.householdId, id);
    return reply
      .header('content-type', exportContentType(format))
      .header('content-disposition', `attachment; filename="${exportFilename(list, format)}"`)
      .header('cache-control', 'no-store')
      .send(renderExport(list, format));
  });

  // --- Articles -------------------------------------------------------------------
  app.patch('/shopping/items/:id', async (req): Promise<ShoppingItemDto> => {
    const { id } = parse(zIdParam, req.params);
    const body = parse(UpdateItemSchema, req.body ?? {});
    return updateItem(app.db, req.auth.householdId, id, body);
  });

  app.post('/shopping/items/:id/adopt-promo', async (req): Promise<ShoppingItemDto> => {
    const { id } = parse(zIdParam, req.params);
    const body = parse(AdoptPromoSchema, req.body ?? {});
    return adoptPromo(app.db, req.auth.householdId, id, body);
  });

  app.delete('/shopping/items/:id', async (req, reply) => {
    const { id } = parse(zIdParam, req.params);
    await deleteItem(app.db, req.auth.householdId, id);
    return reply.code(204).send();
  });

  // --- « Il manque… » -------------------------------------------------------------
  app.post('/shopping/missing', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req): Promise<ReportMissingResponse> => {
    const body = parse(ReportMissingSchema, req.body ?? {});
    return reportMissing(app.db, req.auth.householdId, req.auth.userId, body);
  });

  // --- Articles récurrents ----------------------------------------------------------
  app.get('/shopping/recurring', async (req): Promise<RecurringItemDto[]> => {
    return listRecurring(app.db, req.auth.householdId);
  });

  app.post('/shopping/recurring', async (req, reply): Promise<RecurringItemDto> => {
    const body = parse(RecurringInputSchema, req.body ?? {});
    const dto = await createRecurring(app.db, req.auth.householdId, body);
    reply.code(201);
    return dto;
  });

  app.patch('/shopping/recurring/:id', async (req): Promise<RecurringItemDto> => {
    const { id } = parse(zIdParam, req.params);
    const body = parse(RecurringPatchSchema, req.body ?? {});
    return updateRecurring(app.db, req.auth.householdId, id, body);
  });

  app.delete('/shopping/recurring/:id', async (req, reply) => {
    const { id } = parse(zIdParam, req.params);
    await deleteRecurring(app.db, req.auth.householdId, id);
    return reply.code(204).send();
  });
}
