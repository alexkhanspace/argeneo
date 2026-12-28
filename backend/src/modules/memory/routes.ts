import type { FastifyInstance } from 'fastify';
import type { EventDto, ExpenseDto, MemoryFactDto, MemoryFactSuggestion, StatsResponse } from '@shared/api-types';
import { parse, zIdParam } from '../../lib/validate';
import { createExpense, deleteExpense, listExpenses } from './expenses';
import { listHistory } from './history';
import {
  DismissSchema,
  ExpenseInputSchema,
  ExpensesQuerySchema,
  FactInputSchema,
  FactPatchSchema,
  FactsQuerySchema,
  HistoryQuerySchema,
  StatsQuerySchema,
} from './schemas';
import { createFact, deleteFact, dismissSuggestions, listFacts, updateFact } from './service';
import { getStats } from './stats';
import { suggestFacts } from './suggest';

/**
 * Module « memory » — mémoire du foyer, historique, statistiques, dépenses (voir API.md).
 * Routes authentifiées montées sous /api ; tout est filtré sur le foyer de la session
 * (une ressource d'un autre foyer répond 404).
 *
 *   GET/POST /memory/facts, PATCH/DELETE /memory/facts/:id
 *   POST /memory/suggest, POST /memory/suggest/dismiss
 *   GET /history · GET /stats · GET/POST /expenses, DELETE /expenses/:id
 */
export async function memoryRoutes(app: FastifyInstance) {
  // --- Faits -------------------------------------------------------------------
  app.get('/memory/facts', async (req): Promise<MemoryFactDto[]> => {
    const q = parse(FactsQuerySchema, req.query ?? {});
    return listFacts(app.db, req.auth.householdId, q);
  });

  app.post('/memory/facts', async (req): Promise<MemoryFactDto> => {
    const body = parse(FactInputSchema, req.body ?? {});
    return createFact(app.db, { householdId: req.auth.householdId, userId: req.auth.userId }, body);
  });

  app.patch('/memory/facts/:id', async (req): Promise<MemoryFactDto> => {
    const { id } = parse(zIdParam, req.params);
    const body = parse(FactPatchSchema, req.body ?? {});
    return updateFact(app.db, req.auth.householdId, id, body);
  });

  app.delete('/memory/facts/:id', async (req, reply) => {
    const { id } = parse(zIdParam, req.params);
    await deleteFact(app.db, req.auth.householdId, id);
    return reply.code(204).send();
  });

  // --- Propositions --------------------------------------------------------------
  app.post(
    '/memory/suggest',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req): Promise<MemoryFactSuggestion[]> => suggestFacts(app.db, req.auth.householdId, { log: (msg) => req.log.warn(msg) }),
  );

  app.post('/memory/suggest/dismiss', async (req, reply) => {
    const body = parse(DismissSchema, req.body ?? {});
    await dismissSuggestions(app.db, req.auth.householdId, body.texts);
    return reply.code(204).send();
  });

  // --- Historique & statistiques ------------------------------------------------
  app.get('/history', async (req): Promise<EventDto[]> => {
    const q = parse(HistoryQuerySchema, req.query ?? {});
    return listHistory(app.db, req.auth.householdId, q);
  });

  app.get('/stats', async (req): Promise<StatsResponse> => {
    const { weeks } = parse(StatsQuerySchema, req.query ?? {});
    return getStats(app.db, req.auth.householdId, weeks);
  });

  // --- Dépenses -------------------------------------------------------------------
  app.get('/expenses', async (req): Promise<ExpenseDto[]> => {
    const q = parse(ExpensesQuerySchema, req.query ?? {});
    return listExpenses(app.db, req.auth.householdId, q);
  });

  app.post('/expenses', async (req): Promise<ExpenseDto> => {
    const body = parse(ExpenseInputSchema, req.body ?? {});
    return createExpense(app.db, { householdId: req.auth.householdId, userId: req.auth.userId }, body);
  });

  app.delete('/expenses/:id', async (req, reply) => {
    const { id } = parse(zIdParam, req.params);
    await deleteExpense(app.db, req.auth.householdId, id);
    return reply.code(204).send();
  });
}
