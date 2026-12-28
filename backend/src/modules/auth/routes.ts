import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { AuthStatus, InvitationCheckResponse, MeResponse } from '@shared/api-types';
import { parse } from '../../lib/validate';
import { badRequest, conflict, forbidden, unauthorized } from '../../lib/errors';
import { logEvent } from '../../lib/events';
import { hashPassword, verifyPassword } from '../../lib/password';
import { getHouseholdDto, mapUser, newInviteCode } from '../household/service';
import { checkInvitation, cleanHouseholdInviteCode, lockUsableInvite, markInviteUsed } from '../invites/service';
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
  /** Invitation à créer son propre foyer (« abcd-efgh 23 » accepté) ; vide = absente. */
  householdInviteCode: z
    .string()
    .optional()
    .transform((v) => (v ? cleanHouseholdInviteCode(v) || undefined : undefined)),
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
  is_admin: boolean;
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
  return {
    user: { ...mapUser(user), isAdmin: user.is_admin === true },
    household: await getHouseholdDto(app.db, user.household_id, user.role),
  };
}

/** Invitation consommée par une inscription (journalisée après la transaction). */
interface UsedInvite {
  id: string;
  inviteeName: string | null;
  inviterHouseholdId: string | null;
  inviterId: string | null;
  householdName: string;
}

/** Routes publiques d'authentification (préfixe /api/auth). */
export async function authPublicRoutes(app: FastifyInstance) {
  const rateLimit = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };

  app.get('/status', async (): Promise<AuthStatus> => {
    const row = await app.db.one<{ n: number }>('SELECT count(*)::int AS n FROM users');
    return { hasUsers: row.n > 0, geminiConfigured: getGemini().configured };
  });

  // Vérification publique d'une invitation à créer un foyer (page /bienvenue?invitation=…).
  app.get(
    '/invitation/:code',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req): Promise<InvitationCheckResponse> => {
      const { code } = parse(z.object({ code: z.string().max(64) }), req.params);
      return checkInvitation(app.db, code);
    },
  );

  app.post('/register', rateLimit, async (req, reply) => {
    const body = parse(RegisterSchema, req.body);
    if (body.inviteCode && body.householdInviteCode) {
      throw badRequest(
        'Choisissez : rejoindre un foyer existant (code du foyer) ou créer votre propre foyer (invitation), pas les deux.',
      );
    }
    let usedInvite: UsedInvite | null = null;
    const user = await app.db.tx(async (tx) => {
      // Verrou pour éviter deux « premiers comptes » simultanés.
      await tx.exec('SELECT pg_advisory_xact_lock(727275)');
      const { n } = await tx.one<{ n: number }>('SELECT count(*)::int AS n FROM users');
      const exists = await tx.maybeOne('SELECT 1 FROM users WHERE lower(email) = $1', [body.email]);
      if (exists) throw conflict('Un compte existe déjà avec cette adresse e-mail.');
      const passwordHash = await hashPassword(body.password);

      const createHousehold = async (name: string) =>
        tx.one<{ id: string }>('INSERT INTO households (name, invite_code) VALUES ($1, $2) RETURNING id', [name, newInviteCode()]);

      if (n === 0) {
        // Tout premier compte : il crée son foyer et devient administrateur de la plateforme.
        if (!body.householdName) throw badRequest('Donnez un nom à votre foyer.');
        const h = await createHousehold(body.householdName);
        return tx.one<UserRow>(
          `INSERT INTO users (household_id, email, display_name, password_hash, role, is_admin)
           VALUES ($1, $2, $3, $4, 'owner', true) RETURNING *`,
          [h.id, body.email, body.displayName, passwordHash],
        );
      }

      if (body.householdInviteCode) {
        // Invitation à créer son propre foyer : nouveau foyer séparé, compte owner (non admin).
        if (!body.householdName) throw badRequest('Donnez un nom à votre foyer.');
        const invite = await lockUsableInvite(tx, body.householdInviteCode);
        const h = await createHousehold(body.householdName);
        const created = await tx.one<UserRow>(
          `INSERT INTO users (household_id, email, display_name, password_hash, role, is_admin)
           VALUES ($1, $2, $3, $4, 'owner', false) RETURNING *`,
          [h.id, body.email, body.displayName, passwordHash],
        );
        await markInviteUsed(tx, invite.id, created.id, h.id);
        usedInvite = {
          id: invite.id,
          inviteeName: invite.invitee_name,
          inviterHouseholdId: invite.inviter_household_id,
          inviterId: invite.created_by,
          householdName: body.householdName,
        };
        return created;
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
    const invite = usedInvite as UsedInvite | null;
    if (invite?.inviterHouseholdId) {
      // Historique du foyer de l'administrateur (« Marie a créé son foyer « Les Dupont » »).
      // Pas d'user_id : le nouveau compte appartient à un autre foyer.
      await logEvent(app.db, {
        householdId: invite.inviterHouseholdId,
        userId: null,
        type: 'invite_used',
        payload: { inviteId: invite.id, inviteeName: invite.inviteeName, displayName: user.display_name, householdName: invite.householdName },
      });
    }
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
