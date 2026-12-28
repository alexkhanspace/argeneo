/**
 * CLI d'exploitation :
 *   node dist/cli.js migrate
 *   (l'agent catalogue ajoute)  node dist/cli.js import-catalog <drive|magasin> <fichier.csv>
 */
import { loadConfig } from './config';
import { createDb } from './db/pool';
import { runMigrations } from './db/migrate';

type Command = (args: string[], ctx: { db: ReturnType<typeof createDb> }) => Promise<void>;

export const commands: Record<string, Command> = {
  async migrate(_args, { db }) {
    const applied = await runMigrations(db, console.log);
    console.log(applied.length ? `${applied.length} migration(s) appliquée(s).` : 'Base à jour.');
  },
};

async function main() {
  const [name, ...args] = process.argv.slice(2);
  const cmd = name ? commands[name] : undefined;
  if (!cmd) {
    console.log(`Commandes : ${Object.keys(commands).join(', ')}`);
    process.exit(name ? 1 : 0);
  }
  const db = createDb(loadConfig().databaseUrl, 2);
  try {
    await runMigrations(db);
    await cmd(args, { db });
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
