/**
 * CLI d'exploitation :
 *   node dist/cli.js migrate
 *   node dist/cli.js import-catalog <auto|drive|magasin> <fichier.csv|fichier.xlsx>
 */
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from './config';
import { createDb } from './db/pool';
import { runMigrations } from './db/migrate';
import { bootstrapGemini } from './services/gemini/bootstrap';
import { silentGeminiLogger } from './services/gemini/rest';
import { importCatalogFile } from './modules/catalog/import';
import { getActivePromoCounts } from './modules/catalog/service';

type Command = (args: string[], ctx: { db: ReturnType<typeof createDb> }) => Promise<void>;

export const commands: Record<string, Command> = {
  /** Vérifie l'accès à Gemini (clé API ou Vertex AI) ; n'affiche aucun secret. */
  async 'ai-check'() {
    const config = loadConfig();
    const client = bootstrapGemini(config, silentGeminiLogger);
    const mode = config.geminiApiKey ? 'clé API' : config.geminiVertex ? `Vertex AI (${config.geminiVertex.location})` : 'non configuré';
    if (!client.configured) {
      console.log(`Gemini : non configuré (${mode}).`);
      return;
    }
    const res = await client.check();
    console.log(`Gemini [${mode}, modèle ${client.model}] : ${res.ok ? 'OK' : 'ÉCHEC'} — ${res.message}`);
  },
  async migrate(_args, { db }) {
    const applied = await runMigrations(db, console.log);
    console.log(applied.length ? `${applied.length} migration(s) appliquée(s).` : 'Base à jour.');
  },

  /**
   * Import d'un export Leclerc (CSV ou Excel) : import-catalog <auto|drive|magasin> <fichier>
   * « auto » (ou source omise) : sources lues dans la colonne « site » de l'export unifié ;
   * une source précise ne garde que ses lignes (obligatoire pour l'ancien format sans « site »).
   */
  async 'import-catalog'(args, { db }) {
    const [first, second] = args;
    const source = second ? first : 'auto';
    const file = second ?? first;
    if ((source !== 'auto' && source !== 'drive' && source !== 'magasin') || !file) {
      console.error('Usage : node dist/cli.js import-catalog <auto|drive|magasin> <fichier.csv|fichier.xlsx>');
      process.exitCode = 1;
      return;
    }
    const filePath = path.resolve(file);
    if (!fs.existsSync(filePath)) {
      console.error(`Fichier introuvable : ${filePath}`);
      process.exitCode = 1;
      return;
    }
    const fmt = (n: number) => n.toLocaleString('fr-FR');
    const started = Date.now();
    const tty = process.stdout.isTTY;
    let batches = 0;
    console.log(`Import ${source} : ${path.basename(filePath)}`);
    let res;
    try {
      res = await importCatalogFile(db, {
        source,
        filePath,
        filename: path.basename(filePath),
        onProgress: (p) => {
          if (p.status !== 'running') return;
          batches++;
          const line = `  ${fmt(p.rowsTotal)} lignes lues · ${fmt(p.rowsImported)} importées · ${fmt(p.rowsSkipped)} ignorées`;
          if (tty) process.stdout.write(`\r${line}`);
          else if (batches % 20 === 0) console.log(line);
        },
      });
    } catch (err) {
      // En-tête non reconnu, ancien format sans source, import déjà en cours…
      console.error(`Import impossible : ${(err as Error).message}`);
      process.exitCode = 1;
      return;
    }
    if (tty) process.stdout.write('\n');
    const seconds = ((Date.now() - started) / 1000).toFixed(1).replace('.', ',');
    if (res.status === 'done') {
      console.log(
        [
          `Import terminé en ${seconds} s.`,
          `  Lignes : ${fmt(res.rowsTotal)} (importées ${fmt(res.rowsImported)}, ignorées ${fmt(res.rowsSkipped)})`,
          `  Nouveaux produits : ${fmt(res.newProducts ?? 0)} · prix modifiés : ${fmt(res.priceChanges)}`,
          `  Non disponibles (nivactif) : ${fmt(res.unavailableRows ?? 0)} · offres retirées : ${fmt(res.retiredOffers ?? 0)}`,
          `  Sources : ${(res.sources ?? []).join(', ') || '—'}`,
        ].join('\n'),
      );
      const promos = await getActivePromoCounts(db);
      for (const s of promos) {
        const kinds = Object.entries(s.byKind)
          .map(([k, n]) => `${k} ${fmt(n)}`)
          .join(', ');
        console.log(`  ${s.source} : ${fmt(s.offers)} offres (${fmt(s.available)} disponibles) · promotions actives ${fmt(s.activePromos)}${kinds ? ` (${kinds})` : ''}`);
      }
    } else {
      console.error(`Import en échec après ${seconds} s : ${res.error ?? 'erreur inconnue'}`);
      process.exitCode = 1;
    }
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
    // ai-check n'a pas besoin de la base (et ne doit pas migrer).
    if (!NO_DB_COMMANDS.has(name)) await runMigrations(db);
    await cmd(args, { db });
  } finally {
    await db.close();
  }
}

const NO_DB_COMMANDS = new Set(['ai-check']);

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
