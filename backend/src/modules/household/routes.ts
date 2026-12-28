import type { FastifyInstance } from 'fastify';
import type { BudgetAdvice, HouseholdDto } from '@shared/api-types';
import { parse } from '../../lib/validate';
import { getBudgetAdvice, getHouseholdDto, regenerateInviteCode, updateHousehold, UpdateHouseholdSchema } from './service';

/**
 * Module « household » — foyer, réglages, invitation, budget conseillé (voir API.md).
 * Routes authentifiées montées sous /api, toujours limitées au foyer de la session.
 */
export async function householdRoutes(app: FastifyInstance) {
  app.get('/household', async (req): Promise<HouseholdDto> => getHouseholdDto(app.db, req.auth.householdId, req.auth.role));

  app.patch('/household', async (req): Promise<HouseholdDto> => {
    const body = parse(UpdateHouseholdSchema, req.body ?? {});
    await updateHousehold(app.db, req.auth.householdId, body);
    return getHouseholdDto(app.db, req.auth.householdId, req.auth.role);
  });

  app.post('/household/invite/regenerate', { preHandler: app.requireOwner }, async (req): Promise<{ inviteCode: string }> => {
    const inviteCode = await regenerateInviteCode(app.db, req.auth.householdId);
    return { inviteCode };
  });

  app.get('/household/budget-advice', async (req): Promise<BudgetAdvice> => getBudgetAdvice(app.db, req.auth.householdId));
}
