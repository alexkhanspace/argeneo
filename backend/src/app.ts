import fs from 'node:fs';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyMultipart from '@fastify/multipart';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { ZodError } from 'zod';
import type { AppConfig } from './config';
import type { Db } from './db/pool';
import { HttpError } from './lib/errors';
import { authPlugin } from './plugins/auth';
import { registerModules } from './modules';
import './types';

export interface BuildAppOptions {
  config: AppConfig;
  db: Db;
}

export async function buildApp({ config, db }: BuildAppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: config.logLevel === 'silent' ? false : { level: config.logLevel },
    trustProxy: true, // derrière nginx
    bodyLimit: 2 * 1024 * 1024,
  });

  app.decorate('db', db);
  app.decorate('config', config);

  await app.register(fastifyRateLimit, { global: false });
  await app.register(fastifyMultipart, {
    limits: { fileSize: 80 * 1024 * 1024, files: 5, fields: 20 },
  });
  await app.register(authPlugin);

  // --- Erreurs -> { error: { code, message } } -------------------------------
  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof HttpError) {
      return reply.code(err.status).send({ error: { code: err.code, message: err.message, details: err.details } });
    }
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: { code: 'validation', message: 'Données invalides.', details: err.issues } });
    }
    if (err?.code === 'FST_REQ_FILE_TOO_LARGE' || err?.code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
      return reply.code(413).send({ error: { code: 'too_large', message: 'Fichier ou requête trop volumineux.' } });
    }
    if (err?.validation) {
      return reply.code(400).send({ error: { code: 'validation', message: 'Requête invalide.', details: err.validation } });
    }
    if (err?.statusCode === 429) {
      return reply.code(429).send({ error: { code: 'rate_limited', message: 'Trop de tentatives, réessayez dans une minute.' } });
    }
    if (err?.statusCode && err.statusCode < 500) {
      return reply.code(err.statusCode).send({ error: { code: 'bad_request', message: err.message } });
    }
    req.log.error({ err }, 'erreur interne');
    return reply.code(500).send({ error: { code: 'internal', message: 'Une erreur inattendue est survenue.' } });
  });

  app.setNotFoundHandler((_req, reply) => {
    reply.code(404).send({ error: { code: 'not_found', message: 'Ressource introuvable.' } });
  });

  // --- Santé + médias publics ----------------------------------------------------
  app.get('/api/health', async () => ({ ok: true, version: config.version }));

  fs.mkdirSync(config.mediaDir, { recursive: true });
  await app.register(fastifyStatic, {
    root: config.mediaDir,
    prefix: '/api/media/',
    decorateReply: false,
    maxAge: '30d',
    immutable: true,
  });

  await registerModules(app);
  return app;
}
