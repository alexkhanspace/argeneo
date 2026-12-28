import type { FastifyInstance } from 'fastify';
import type { HouseholdInviteDto } from '@shared/api-types';
import { logEvent } from '../../lib/events';
import { parse, zIdParam } from '../../lib/validate';
import { createInvite, CreateInviteSchema, listInvites, revokeInvite } from './service';

/**
 * Module « invites » — invitations à créer son propre foyer (voir API.md).
 * Routes authentifiées montées sous /api, réservées à l'administrateur de la plateforme.
 * La vérification publique d'un code (GET /api/auth/invitation/:code) et l'inscription
 * (POST /api/auth/register + householdInviteCode) sont dans le module auth.
 */
export async function invitesRoutes(app: FastifyInstance) {
  const admin = { preHandler: app.requireAdmin };

  app.get('/invites', admin, async (): Promise<HouseholdInviteDto[]> => listInvites(app.db, app.config.publicUrl));

  app.post('/invites', admin, async (req, reply): Promise<HouseholdInviteDto> => {
    const body = parse(CreateInviteSchema, req.body ?? {});
    const invite = await createInvite(app.db, req.auth.userId, body, app.config.publicUrl);
    await logEvent(app.db, {
      householdId: req.auth.householdId,
      userId: req.auth.userId,
      type: 'invite_created',
      payload: { inviteId: invite.id, inviteeName: invite.inviteeName, expiresAt: invite.expiresAt },
    });
    reply.code(201);
    return invite;
  });

  app.delete('/invites/:id', admin, async (req): Promise<HouseholdInviteDto> => {
    const { id } = parse(zIdParam, req.params);
    return app.db.tx((tx) => revokeInvite(tx, id, app.config.publicUrl));
  });
}
