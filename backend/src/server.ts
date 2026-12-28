import { loadConfig } from './config';
import { createDb } from './db/pool';
import { runMigrations } from './db/migrate';
import { buildApp } from './app';
import { bootstrapGemini } from './services/gemini/bootstrap';
import { failStaleImports } from './modules/catalog/service';
import { flushWeekBackgroundTasks } from './modules/weeks/planner';
import { flushRecipeBackgroundTasks } from './modules/recipes/routes';

async function main() {
  const config = loadConfig();
  const db = createDb(config.databaseUrl);
  await runMigrations(db, (m) => console.log(`[kourses] ${m}`));
  // Un import de catalogue coupé par un redémarrage est marqué « échoué » tout de suite.
  const stale = await failStaleImports(db, { all: true });
  if (stale) console.log(`[kourses] ${stale} import(s) de catalogue interrompu(s) marqué(s) en échec`);
  bootstrapGemini(config);
  const app = await buildApp({ config, db });

  const close = async (signal: string) => {
    app.log.info(`${signal} reçu, arrêt…`);
    await app.close();
    // Laisse finir les tâches de fond (rapprochements produits, photos IA) au plus 20 s.
    await Promise.race([
      Promise.allSettled([flushWeekBackgroundTasks(), flushRecipeBackgroundTasks()]),
      new Promise((resolve) => setTimeout(resolve, 20_000)),
    ]);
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
