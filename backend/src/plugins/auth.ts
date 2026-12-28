import fp from 'fastify-plugin';
import fastifyCookie from '@fastify/cookie';
import fastifyJwt from '@fastify/jwt';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { forbidden, unauthorized } from '../lib/errors';
import { SESSION_COOKIE } from '../modules/auth/routes';
import type { SessionToken } from '../types';

/** Cookie + JWT + décorateurs `authenticate` et `requireOwner`. */
export const authPlugin = fp(async (app) => {
  await app.register(fastifyCookie);
  await app.register(fastifyJwt, {
    secret: app.config.jwtSecret,
    cookie: { cookieName: SESSION_COOKIE, signed: false },
  });

  app.decorateRequest('auth', null as never);

  app.decorate('authenticate', async (req: FastifyRequest, _reply: FastifyReply) => {
    let token: SessionToken;
    try {
      token = await req.jwtVerify<SessionToken>({ onlyCookie: true });
    } catch {
      throw unauthorized();
    }
    const user = await app.db.maybeOne<{ id: string; household_id: string; role: 'owner' | 'member'; token_version: number; display_name: string }>(
      'SELECT id, household_id, role, token_version, display_name FROM users WHERE id = $1',
      [token.sub],
    );
    if (!user || user.token_version !== token.tv) throw unauthorized('Session expirée, veuillez vous reconnecter.');
    req.auth = { userId: user.id, householdId: user.household_id, role: user.role, displayName: user.display_name };
  });

  app.decorate('requireOwner', async (req: FastifyRequest) => {
    if (req.auth?.role !== 'owner') throw forbidden('Action réservée au responsable du foyer.');
  });
});
