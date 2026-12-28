/**
 * Outils de test d'intégration : chaque appel à createTestContext() crée une base
 * PostgreSQL neuve (kourses_t_<aléatoire>), applique les migrations et construit
 * l'app Fastify. Les fichiers de test peuvent donc tourner en parallèle.
 *
 *   const ctx = await createTestContext();
 *   afterAll(() => ctx.close());
 *   const owner = await ctx.signupOwner();
 *   const res = await owner.post('/api/persons', { name: 'Léa' });
 *   expect(res.statusCode).toBe(200);
 *
 * Base d'admin : TEST_DATABASE_ADMIN_URL (défaut postgres://postgres@localhost:5432/postgres).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type { MeResponse } from '@shared/api-types';
import { loadConfig, type AppConfig } from '../config';
import { createDb, type Db } from '../db/pool';
import { runMigrations } from '../db/migrate';
import { buildApp } from '../app';
import { setGemini, createUnconfiguredGemini, type GeminiClient } from '../services/gemini';

const ADMIN_URL = process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://postgres@localhost:5432/postgres';

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface TestClient {
  cookie: string;
  me: MeResponse;
  request(method: Method, url: string, body?: unknown, headers?: Record<string, string>): Promise<LightMyRequestResponse>;
  get(url: string): Promise<LightMyRequestResponse>;
  post(url: string, body?: unknown): Promise<LightMyRequestResponse>;
  put(url: string, body?: unknown): Promise<LightMyRequestResponse>;
  patch(url: string, body?: unknown): Promise<LightMyRequestResponse>;
  del(url: string): Promise<LightMyRequestResponse>;
  /** Envoi multipart (fichiers + champs). */
  upload(url: string, parts: { fields?: Record<string, string>; files?: { field: string; filename: string; mime: string; data: Buffer }[] }): Promise<LightMyRequestResponse>;
}

export interface TestContext {
  app: FastifyInstance;
  db: Db;
  config: AppConfig;
  dbName: string;
  /** Crée le premier compte (owner) + foyer. */
  signupOwner(opts?: { email?: string; householdName?: string; displayName?: string }): Promise<TestClient>;
  /** Crée un membre via le code d'invitation du foyer de `owner`. */
  signupMember(owner: TestClient, opts?: { email?: string; displayName?: string }): Promise<TestClient>;
  /** Client anonyme (sans cookie). */
  anon: TestClient;
  close(): Promise<void>;
}

function buildMultipart(parts: Parameters<TestClient['upload']>[1]): { body: Buffer; contentType: string } {
  const boundary = '----kourses' + crypto.randomBytes(8).toString('hex');
  const chunks: Buffer[] = [];
  for (const [k, v] of Object.entries(parts.fields ?? {})) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  for (const f of parts.files ?? []) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${f.field}"; filename="${f.filename}"\r\nContent-Type: ${f.mime}\r\n\r\n`,
      ),
    );
    chunks.push(f.data);
    chunks.push(Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { body: Buffer.concat(chunks), contentType: `multipart/form-data; boundary=${boundary}` };
}

function makeClient(app: FastifyInstance, cookie: string, me: MeResponse): TestClient {
  const request: TestClient['request'] = (method, url, body, headers = {}) =>
    app.inject({
      method,
      url,
      payload: body === undefined ? undefined : (body as any),
      headers: { ...(cookie ? { cookie } : {}), ...headers },
    });
  return {
    cookie,
    me,
    request,
    get: (url) => request('GET', url),
    post: (url, body) => request('POST', url, body ?? {}),
    put: (url, body) => request('PUT', url, body ?? {}),
    patch: (url, body) => request('PATCH', url, body ?? {}),
    del: (url) => request('DELETE', url),
    upload: (url, parts) => {
      const { body, contentType } = buildMultipart(parts);
      return app.inject({ method: 'POST', url, payload: body, headers: { ...(cookie ? { cookie } : {}), 'content-type': contentType } });
    },
  };
}

function sessionCookie(res: LightMyRequestResponse): string {
  const c = res.cookies.find((x) => x.name === 'kourses_session');
  if (!c) throw new Error(`Pas de cookie de session (HTTP ${res.statusCode}) : ${res.body}`);
  return `kourses_session=${c.value}`;
}

export async function createTestContext(opts: { gemini?: GeminiClient; env?: Record<string, string> } = {}): Promise<TestContext> {
  const dbName = `kourses_t_${crypto.randomBytes(6).toString('hex')}`;
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${dbName}`);
  await admin.end();

  const url = new URL(ADMIN_URL);
  url.pathname = `/${dbName}`;
  const mediaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kourses-media-'));
  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: url.toString(),
    KOURSES_MEDIA_DIR: mediaDir,
    LOG_LEVEL: 'silent',
    ...opts.env,
  });
  const db = createDb(config.databaseUrl, 5);
  await runMigrations(db);
  setGemini(opts.gemini ?? createUnconfiguredGemini(config.geminiModel, config.geminiImageModel));
  const app = await buildApp({ config, db });
  await app.ready();

  let counter = 0;
  const anon = makeClient(app, '', null as unknown as MeResponse);

  const ctx: TestContext = {
    app,
    db,
    config,
    dbName,
    anon,
    async signupOwner(o = {}) {
      counter++;
      const res = await anon.post('/api/auth/register', {
        email: o.email ?? `owner${counter}@test.local`,
        password: 'motdepasse123',
        displayName: o.displayName ?? 'Alex',
        householdName: o.householdName ?? 'Famille Test',
      });
      if (res.statusCode !== 201) throw new Error(`signupOwner: HTTP ${res.statusCode} ${res.body}`);
      return makeClient(app, sessionCookie(res), res.json());
    },
    async signupMember(owner, o = {}) {
      counter++;
      const res = await anon.post('/api/auth/register', {
        email: o.email ?? `member${counter}@test.local`,
        password: 'motdepasse123',
        displayName: o.displayName ?? 'Sam',
        inviteCode: owner.me.household.inviteCode,
      });
      if (res.statusCode !== 201) throw new Error(`signupMember: HTTP ${res.statusCode} ${res.body}`);
      return makeClient(app, sessionCookie(res), res.json());
    },
    async close() {
      await app.close();
      await db.close();
      fs.rmSync(mediaDir, { recursive: true, force: true });
      const a = new pg.Client({ connectionString: ADMIN_URL });
      await a.connect();
      await a.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
      await a.end();
    },
  };
  return ctx;
}

/**
 * Insère des produits de catalogue minimalistes pour les tests (sans passer par l'import CSV).
 * Renvoie les ids dans l'ordre.
 */
export async function seedProducts(
  db: Db,
  products: {
    ean?: string;
    label: string;
    rayon?: string;
    isFood?: boolean;
    priceCents: number;
    packQty?: number | null;
    packUnit?: 'g' | 'ml' | 'piece' | null;
    packCount?: number | null;
    source?: 'drive' | 'magasin';
  }[],
): Promise<number[]> {
  const ids: number[] = [];
  for (const [i, p] of products.entries()) {
    const ean = p.ean ?? `300000000${String(i).padStart(4, '0')}${crypto.randomBytes(2).toString('hex')}`;
    const row = await db.one<{ id: number }>(
      `INSERT INTO products (ean, label, rayon, is_food, pack_qty, pack_unit, pack_count, pack_source)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'parsed') RETURNING id`,
      [ean, p.label, p.rayon ?? 'epicerie_salee', p.isFood ?? true, p.packQty ?? null, p.packUnit ?? null, p.packCount ?? null],
    );
    await db.exec(
      `INSERT INTO product_offers (product_id, source, noart, price_cents, nivactif, available)
       VALUES ($1, $2, $3, $4, 1, true)`,
      [row.id, p.source ?? 'drive', String(100000 + i), p.priceCents],
    );
    ids.push(row.id);
  }
  return ids;
}
