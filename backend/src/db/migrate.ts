import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Db } from './pool';

/**
 * Migrations SQL versionnées : backend/migrations/NNN_nom.sql, appliquées dans
 * l'ordre, chacune dans une transaction, au démarrage du serveur.
 * Ne JAMAIS modifier une migration déjà livrée : en ajouter une nouvelle.
 */

/** Trouve le dossier `migrations` en remontant depuis ce fichier (src/ ou dist/). */
export function findMigrationsDir(): string {
  if (process.env.KOURSES_MIGRATIONS_DIR) return path.resolve(process.env.KOURSES_MIGRATIONS_DIR);
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 5; i++) {
    const candidate = path.join(dir, 'migrations');
    if (fs.existsSync(candidate) && fs.readdirSync(candidate).some((f) => f.endsWith('.sql'))) return candidate;
    dir = path.dirname(dir);
  }
  throw new Error('Dossier migrations introuvable (définir KOURSES_MIGRATIONS_DIR).');
}

export async function runMigrations(db: Db, log: (msg: string) => void = () => undefined): Promise<string[]> {
  const dir = findMigrationsDir();
  const files = fs
    .readdirSync(dir)
    .filter((f) => /^\d{3}_.+\.sql$/.test(f))
    .sort();

  await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    id text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`);

  // Verrou consultatif : deux process ne migrent pas en même temps.
  const applied: string[] = [];
  const client = await db.pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock(727274)');
    const done = new Set((await client.query('SELECT id FROM schema_migrations')).rows.map((r) => r.id as string));
    for (const file of files) {
      if (done.has(file)) continue;
      const sql = fs.readFileSync(path.join(dir, file), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (id) VALUES ($1)', [file]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${file} en échec : ${(err as Error).message}`);
      }
      applied.push(file);
      log(`migration appliquée : ${file}`);
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock(727274)').catch(() => undefined);
    client.release();
  }
  return applied;
}
