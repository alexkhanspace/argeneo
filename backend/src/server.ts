import { loadConfig } from './config';
import { createDb } from './db/pool';
import { runMigrations } from './db/migrate';
import { buildApp } from './app';
import { bootstrapGemini } from './services/gemini/bootstrap';

async function main() {
  const config = loadConfig();
  const db = createDb(config.databaseUrl);
  await runMigrations(db, (m) => console.log(`[kourses] ${m}`));
  bootstrapGemini(config);
  const app = await buildApp({ config, db });

  const close = async (signal: string) => {
    app.log.info(`${signal} reçu, arrêt…`);
    await app.close();
    await db.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => void close('SIGTERM'));
  process.on('SIGINT', () => void close('SIGINT'));

  await app.listen({ port: config.port, host: config.host });
}

main().catch((err) => {
  console.error('[kourses] démarrage impossible :', err);
  process.exit(1);
});
