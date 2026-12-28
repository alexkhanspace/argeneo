import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { AuthStatus, MeResponse } from '@shared/api-types';
import { parse } from '../../lib/validate';
import { badRequest, conflict, forbidden, unauthorized } from '../../lib/errors';
import { hashPassword, verifyPassword } from '../../lib/password';
import { getHouseholdDto, mapUser, newInviteCode } from '../household/service';
import { getGemini } from '../../services/gemini';
import type { SessionToken } from '../../types';

export const SESSION_COOKIE = 'kourses_session';
const SESSION_DAYS = 90;

const RegisterSchema = z.object({
  email: z.string().trim().toLowerCase().email('adresse e-mail invalide'),
  password: z.string().min(8, '8 caractères minimum'),
  displayName: z.string().trim().min(1, 'obligatoire').max(60),
  householdName: z.string().trim().min(1).max(80).optional(),
  inviteCode: z.string().trim().toUpperCase().optional(),
});

const LoginSchema = z.object({
  email: z.string().trim().toLowerCase(),
  password: z.string().min(1),
});

interface UserRow {
  id: string;
  household_id: string;
  email: string;
  display_name: string;
  role: 'owner' | 'member';
  password_hash: string;
  token_version: number;
}

async function setSession(app: FastifyInstance, reply: FastifyReply, user: UserRow) {
  const payload: SessionToken = { sub: user.id, hid: user.household_id, role: user.role, tv: user.token_version };
  const token = await reply.jwtSign(payload, { expiresIn: `${SESSION_DAYS}d` });
  reply.setCookie(SESSION_COOKIE, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: app.config.cookieSecure,
    maxAge: SESSION_DAYS * 24 * 3600,
  });
}

async function meResponse(app: FastifyInstance, user: UserRow): Promise<MeResponse> {
  return { user: mapUser(user), household: await getHouseholdDto(app.db, user.household_id, user.role) };
}

/** Routes publiques d'authentification (préfixe /api/auth). */
export async function authPublicRoutes(app: FastifyInstance) {
  const rateLimit = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };

  app.get('/status', async (): Promise<AuthStatus> => {
    const row = await app.db.one<{ n: number }>('SELECT count(*)::int AS n FROM users');
    return { hasUsers: row.n > 0, geminiConfigured: getGemini().configured };
  });

  app.post('/register', rateLimit, async (req, reply) => {
    const body = parse(RegisterSchema, req.body);
    const user = await app.db.tx(async (tx) => {
      // Verrou pour éviter deux « premiers comptes » simultanés.
      await tx.exec('SELECT pg_advisory_xact_lock(727275)');
      const { n } = await tx.one<{ n: number }>('SELECT count(*)::int AS n FROM users');
      const exists = await tx.maybeOne('SELECT 1 FROM users WHERE lower(email) = $1', [body.email]);
      if (exists) throw conflict('Un compte existe déjà avec cette adresse e-mail.');
      const passwordHash = await hashPassword(body.password);

      if (n === 0) {
        if (!body.householdName) throw badRequest('Donnez un nom à votre foyer.');
        const h = await tx.one<{ id: string }>(
          'INSERT INTO households (name, invite_code) VALUES ($1, $2) RETURNING id',
          [body.householdName, newInviteCode()],
        );
        return tx.one<UserRow>(
          `INSERT INTO users (household_id, email, display_name, password_hash, role)
           VALUES ($1, $2, $3, $4, 'owner') RETURNING *`,
          [h.id, body.email, body.displayName, passwordHash],
        );
      }
      if (!body.inviteCode) throw forbidden("Un code d'invitation est nécessaire pour rejoindre un foyer.");
      const h = await tx.maybeOne<{ id: string }>('SELECT id FROM households WHERE invite_code = $1', [body.inviteCode]);
      if (!h) throw forbidden("Code d'invitation invalide.");
      return tx.one<UserRow>(
        `INSERT INTO users (household_id, email, display_name, password_hash, role)
         VALUES ($1, $2, $3, $4, 'member') RETURNING *`,
        [h.id, body.email, body.displayName, passwordHash],
      );
    });
    await setSession(app, reply, user);
    reply.code(201);
    return meResponse(app, user);
  });

  app.post('/login', rateLimit, async (req, reply) => {
    const body = parse(LoginSchema, req.body);
    const user = await app.db.maybeOne<UserRow>('SELECT * FROM users WHERE lower(email) = $1', [body.email]);
    if (!user || !(await verifyPassword(body.password, user.password_hash))) {
      throw unauthorized('E-mail ou mot de passe incorrect.');
    }
    await app.db.exec('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);
    await setSession(app, reply, user);
    return meResponse(app, user);
  });

  app.post('/logout', async (_req, reply) => {
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    reply.code(204);
    return null;
  });
}

/** Routes authentifiées (préfixe /api/auth). */
export async function authPrivateRoutes(app: FastifyInstance) {
  app.get('/me', async (req) => {
    const user = await app.db.one<UserRow>('SELECT * FROM users WHERE id = $1', [req.auth.userId]);
    return meResponse(app, user);
  });
}
