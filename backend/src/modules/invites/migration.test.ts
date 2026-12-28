/**
 * Migration 070 : promotion de l'administrateur sur une base qui a déjà des comptes
 * (cas de la production). Les migrations antérieures sont appliquées, des comptes sont
 * créés, puis 070 est appliquée.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '../../db/pool';
import { findMigrationsDir } from '../../db/migrate';

const ADMIN_URL = process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://postgres@localhost:5432/postgres';
const MIGRATION = '070_invitations.sql';

const dbs: { name: string; db: Db }[] = [];

async function freshDb(): Promise<Db> {
  const name = `kourses_t_${crypto.randomBytes(6).toString('hex')}`;
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const url = new URL(ADMIN_URL);
  url.pathname = `/${name}`;
  const db = createDb(url.toString(), 2);
  dbs.push({ name, db });
  return db;
}

const dir = findMigrationsDir();
const files = fs.readdirSync(dir).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort();
const sql = (f: string) => fs.readFileSync(path.join(dir, f), 'utf8');

async function migrateBefore070(db: Db) {
  for (const f of files.filter((x) => x < MIGRATION)) await db.query(sql(f));
}

async function addOwner(db: Db, household: string, email: string, createdAt: string, role: 'owner' | 'member' = 'owner') {
  const h =
    (await db.maybeOne<{ id: string }>('SELECT id FROM households WHERE name = $1', [household])) ??
    (await db.one<{ id: string }>('INSERT INTO households (name, invite_code, created_at) VALUES ($1, $2, $3) RETURNING id', [
      household,
      crypto.randomBytes(4).toString('hex').toUpperCase(),
      createdAt,
    ]));
  return db.one<{ id: string }>(
    `INSERT INTO users (household_id, email, display_name, password_hash, role, created_at) VALUES ($1, $2, 'X', 'x', $3, $4) RETURNING id`,
    [h.id, email, role, createdAt],
  );
}

afterAll(async () => {
  for (const { name, db } of dbs) {
    await db.close();
    const a = new pg.Client({ connectionString: ADMIN_URL });
    await a.connect();
    await a.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await a.end();
  }
});

describe('migration 070_invitations', () => {
  let db: Db;
  let oldestOwner: string;

  beforeAll(async () => {
    db = await freshDb();
    await migrateBefore070(db);
    // Le foyer le plus ancien n'est pas celui du compte créé en premier dans la table.
    await addOwner(db, 'Récent', 'recent@test.local', '2026-06-01T10:00:00Z');
    await addOwner(db, 'Ancien', 'membre-ancien@test.local', '2026-01-01T09:00:00Z', 'member');
    oldestOwner = (await addOwner(db, 'Ancien', 'owner-ancien@test.local', '2026-01-02T09:00:00Z')).id;
    await db.query(sql(MIGRATION));
  });

  it('promeut le propriétaire du foyer le plus ancien, et lui seul', async () => {
    const admins = await db.many<{ id: string; email: string }>('SELECT id, email FROM users WHERE is_admin ORDER BY email');
    expect(admins).toEqual([{ id: oldestOwner, email: 'owner-ancien@test.local' }]);
  });

  it('crée la table des invitations (code lisible de 10 caractères, expiration à 30 jours)', async () => {
    const row = await db.one<{ days: number }>(
      `INSERT INTO household_invites (code, created_by) VALUES ('ABCDEFGH23', $1)
       RETURNING round(extract(epoch FROM expires_at - created_at) / 86400)::int AS days`,
      [oldestOwner],
    );
    expect(row.days).toBe(30);
    await expect(db.query(`INSERT INTO household_invites (code) VALUES ('ABCDEFGHI1')`)).rejects.toThrow();
    await expect(db.query(`INSERT INTO household_invites (code) VALUES ('ABCDEFGH23')`)).rejects.toThrow();
  });

  it('rejouée, elle ne change pas l’administrateur', async () => {
    await addOwner(db, 'Encore plus ancien', 'pionnier@test.local', '2025-01-01T00:00:00Z');
    await db.query(sql(MIGRATION));
    const admins = await db.many<{ id: string }>('SELECT id FROM users WHERE is_admin');
    expect(admins.map((a) => a.id)).toEqual([oldestOwner]);
  });

  it('base vide : aucun administrateur (le premier compte le deviendra à l’inscription)', async () => {
    const empty = await freshDb();
    await migrateBefore070(empty);
    await empty.query(sql(MIGRATION));
    expect((await empty.one<{ n: number }>('SELECT count(*)::int AS n FROM users WHERE is_admin')).n).toBe(0);
  });
});
