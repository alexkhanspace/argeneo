import pg from 'pg';
import { HttpError } from '../lib/errors';

// --- Conversions de types PostgreSQL -> JS ---------------------------------
// date        -> 'YYYY-MM-DD' (string, pas de décalage de fuseau)
// timestamptz -> ISO 8601 string
// numeric     -> number
// int8        -> number (identifiants < 2^53)
pg.types.setTypeParser(1082, (v: string) => v);
pg.types.setTypeParser(1184, (v: string) => new Date(v).toISOString());
pg.types.setTypeParser(1114, (v: string) => new Date(v + 'Z').toISOString());
pg.types.setTypeParser(1700, (v: string) => parseFloat(v));
pg.types.setTypeParser(20, (v: string) => parseInt(v, 10));

type Row = Record<string, any>;

interface RawQueryable {
  query(text: string, params?: unknown[]): Promise<pg.QueryResult<any>>;
}

/** Méthodes de requête communes au pool et aux transactions. */
export class Executor {
  constructor(protected readonly q: RawQueryable) {}

  /** Requête brute (accès à rowCount, fields…). */
  query<T extends Row = Row>(text: string, params: unknown[] = []): Promise<pg.QueryResult<T>> {
    return this.q.query(text, params);
  }

  async many<T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> {
    return (await this.q.query(text, params)).rows as T[];
  }

  async maybeOne<T extends Row = Row>(text: string, params: unknown[] = []): Promise<T | null> {
    const rows = (await this.q.query(text, params)).rows as T[];
    return rows[0] ?? null;
  }

  /** Une ligne exactement ; 404 (message fourni) si aucune. */
  async one<T extends Row = Row>(text: string, params: unknown[] = [], notFoundMessage = 'Élément introuvable.'): Promise<T> {
    const row = await this.maybeOne<T>(text, params);
    if (!row) throw new HttpError(404, 'not_found', notFoundMessage);
    return row;
  }

  /** Exécute et renvoie le nombre de lignes affectées. */
  async exec(text: string, params: unknown[] = []): Promise<number> {
    return (await this.q.query(text, params)).rowCount ?? 0;
  }
}

export class Tx extends Executor {}

export class Db extends Executor {
  constructor(public readonly pool: pg.Pool) {
    super(pool);
  }

  /** Transaction : COMMIT si la fonction réussit, ROLLBACK sinon. */
  async tx<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(new Tx(client));
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  close(): Promise<void> {
    return this.pool.end();
  }
}

/** Db ou Tx : à utiliser dans les signatures de services. */
export type Queryable = Executor;

export function createDb(databaseUrl: string, max = 10): Db {
  const pool = new pg.Pool({ connectionString: databaseUrl, max, idleTimeoutMillis: 30_000 });
  pool.on('error', (err) => {
    // Erreur sur un client inactif : on log sans faire tomber le process.
    console.error('[db] pool error', err.message);
  });
  return new Db(pool);
}
