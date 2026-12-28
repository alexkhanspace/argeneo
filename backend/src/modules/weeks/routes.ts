import type { FastifyInstance } from 'fastify';
import type { AbsenceDto, MealDto, SkipMealResponse, SwapProposal, WeekDetail, WeekSummary } from '@shared/api-types';
import { addDays, mondayOf, todayParis } from '../../lib/dates';
import { badRequest } from '../../lib/errors';
import { parse, zIdParam } from '../../lib/validate';
import { createAbsences, deleteAbsence, listAbsences } from './absences';
import { addFeedback, moveMeal, patchMeal, setMealCooked, skipMeal } from './meals';
import { generateWeek } from './planner';
import {
  AbsenceInputSchema,
  AbsenceListQuerySchema,
  CookedSchema,
  FeedbackSchema,
  GenerateWeekSchema,
  MoveMealSchema,
  SkipMealSchema,
  SwapMealSchema,
  UpdateMealSchema,
  UpdateWeekSchema,
  WeekListQuerySchema,
  WeekStartParamSchema,
} from './schemas';
import { buildWeekDetail, ensureWeek, getMealDto, getWeekDetail, listWeekSummaries, WEEK_COLUMNS, type WeekRow } from './service';
import { proposeSwaps } from './swap';

/** Limites de débit (par adresse IP, fenêtre glissante d'une minute) des routes coûteuses (Gemini). */
const GENERATE_LIMIT = { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } };
const SWAP_LIMIT = { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } };

/**
 * Module « weeks » — planning de la semaine, repas, absences (voir API.md, section Semaine).
 * Routes authentifiées montées sous /api ; tout est limité au foyer de la session.
 */
export async function weeksRoutes(app: FastifyInstance) {
  // --- Semaines ---------------------------------------------------------------
  app.get('/weeks', async (req): Promise<WeekSummary[]> => {
    const q = parse(WeekListQuerySchema, req.query ?? {});
    const today = todayParis();
    const from = q.from ?? addDays(mondayOf(today), -7 * 12);
    const to = q.to ?? addDays(mondayOf(today), 7 * 4);
    if (to < from) throw badRequest('Données invalides (to : la date de fin doit être postérieure à la date de début).');
    return listWeekSummaries(app.db, req.auth.householdId, from, to);
  });

  app.get('/weeks/:start', async (req): Promise<WeekDetail> => {
    const { start } = parse(WeekStartParamSchema, req.params);
    return getWeekDetail(app.db, req.auth.householdId, start);
  });

  app.patch('/weeks/:start', async (req): Promise<WeekDetail> => {
    const { start } = parse(WeekStartParamSchema, req.params);
    const body = parse(UpdateWeekSchema, req.body ?? {});
    const hid = req.auth.householdId;
    const { week, household } = await ensureWeek(app.db, hid, start);
    const sets: string[] = [];
    const params: unknown[] = [week.id, hid];
    if (body.budgetCents !== undefined) {
      params.push(body.budgetCents);
      sets.push(`budget_cents = $${params.length}`);
    }
    if (body.notes !== undefined) {
      params.push(body.notes);
      sets.push(`notes = $${params.length}`);
    }
    if (body.status !== undefined) {
      params.push(body.status);
      sets.push(`status = $${params.length}`);
    }
    let row: WeekRow = week;
    if (sets.length) {
      row = await app.db.one<WeekRow>(`UPDATE weeks SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 AND household_id = $2 RETURNING ${WEEK_COLUMNS}`, params);
    }
    return buildWeekDetail(app.db, hid, row, household);
  });

  app.post('/weeks/:start/generate', GENERATE_LIMIT, async (req): Promise<WeekDetail> => {
    const { start } = parse(WeekStartParamSchema, req.params);
    const body = parse(GenerateWeekSchema, req.body ?? {});
    return generateWeek(app.db, req.auth.householdId, req.auth.userId, start, body, { log: req.log, mediaDir: app.config.mediaDir });
  });

  // --- Repas ------------------------------------------------------------------
  app.post('/meals/move', async (req): Promise<WeekDetail> => {
    const body = parse(MoveMealSchema, req.body ?? {});
    return moveMeal(app.db, req.auth.householdId, req.auth.userId, body);
  });

  app.get('/meals/:id', async (req): Promise<MealDto> => {
    const { id } = parse(zIdParam, req.params);
    return getMealDto(app.db, req.auth.householdId, id);
  });

  app.patch('/meals/:id', async (req): Promise<MealDto> => {
    const { id } = parse(zIdParam, req.params);
    const body = parse(UpdateMealSchema, req.body ?? {});
    return patchMeal(app.db, req.auth.householdId, id, body);
  });

  app.post('/meals/:id/swap', SWAP_LIMIT, async (req): Promise<SwapProposal[]> => {
    const { id } = parse(zIdParam, req.params);
    const body = parse(SwapMealSchema, req.body ?? {});
    return proposeSwaps(app.db, req.auth.householdId, id, body, { log: req.log });
  });

  app.post('/meals/:id/cooked', async (req): Promise<MealDto> => {
    const { id } = parse(zIdParam, req.params);
    const { cooked } = parse(CookedSchema, req.body ?? {});
    return setMealCooked(app.db, req.auth.householdId, req.auth.userId, id, cooked);
  });

  app.post('/meals/:id/skip', async (req): Promise<SkipMealResponse> => {
    const { id } = parse(zIdParam, req.params);
    const body = parse(SkipMealSchema, req.body ?? {});
    return skipMeal(app.db, req.auth.householdId, req.auth.userId, id, body);
  });

  app.post('/meals/:id/feedback', async (req): Promise<MealDto> => {
    const { id } = parse(zIdParam, req.params);
    const body = parse(FeedbackSchema, req.body ?? {});
    return addFeedback(app.db, req.auth.householdId, req.auth.userId, id, body);
  });

  // --- Absences ---------------------------------------------------------------
  app.get('/absences', async (req): Promise<AbsenceDto[]> => {
    const q = parse(AbsenceListQuerySchema, req.query ?? {});
    return listAbsences(app.db, req.auth.householdId, q);
  });

  app.post('/absences', async (req): Promise<AbsenceDto[]> => {
    const body = parse(AbsenceInputSchema, req.body ?? {});
    return createAbsences(app.db, req.auth.householdId, req.auth.userId, body);
  });

  app.delete('/absences/:id', async (req, reply) => {
    const { id } = parse(zIdParam, req.params);
    await deleteAbsence(app.db, req.auth.householdId, id);
    return reply.code(204).send();
  });
}
