import type { Db } from './db/pool';
import type { AppConfig } from './config';
import type { Uuid } from '@shared/api-types';

export interface AuthContext {
  userId: Uuid;
  householdId: Uuid;
  role: 'owner' | 'member';
  displayName: string;
  /** Administrateur de la plateforme (users.is_admin). */
  isAdmin: boolean;
}

export interface SessionToken {
  sub: Uuid;
  hid: Uuid;
  role: 'owner' | 'member';
  tv: number;
}

declare module 'fastify' {
  interface FastifyInstance {
    db: Db;
    config: AppConfig;
    /** preHandler : exige une session valide et remplit `req.auth`. */
    authenticate: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
    /** preHandler : exige le rôle owner (à chaîner après authenticate). */
    requireOwner: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
    /** preHandler : exige l'administrateur de la plateforme (à chaîner après authenticate). */
    requireAdmin: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
  interface FastifyRequest {
    auth: AuthContext;
  }
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: SessionToken;
    user: SessionToken;
  }
}
