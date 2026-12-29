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
import { weekResponseSchema } from './modules/weeks/prompts';
import { recipeDraftJsonSchema } from './modules/recipes/draft';
import { importCatalogFile } from './modules/catalog/import';
import { getActivePromoCounts } from './modules/catalog/service';

type Command = (args: string[], ctx: { db: ReturnType<typeof createDb> }) => Promise<void>;

export const commands: Record<string, Command> = {
  /** Vérifie l'accès à Gemini (clé API ou Vertex AI) ; n'affiche aucun secret. */
  async 'ai-check'(args) {
    const config = loadConfig();
    const client = bootstrapGemini(config, silentGeminiLogger);
    const mode = config.geminiApiKey ? 'clé API' : config.geminiVertex ? `Vertex AI (${config.geminiVertex.location})` : 'non configuré';
    if (!client.configured) {
      console.log(`Gemini : non configuré (${mode}).`);
      return;
    }
    const res = await client.check();
    console.log(`Gemini [${mode}, modèle ${client.model}] : ${res.ok ? 'OK' : 'ÉCHEC'} — ${res.message}`);
    if (!res.ok || !args.includes('--probe')) return;
    // Sondes avec données fictives : formats de réponse du menu et des recettes (replis de schéma).
    const events: { level: string; obj: Record<string, unknown>; msg: string }[] = [];
    const capture = {
      debug: () => {},
      info: (obj: Record<string, unknown>, msg: string) => events.push({ level: 'info', obj, msg }),
      warn: (obj: Record<string, unknown>, msg: string) => events.push({ level: 'warn', obj, msg }),
      error: (obj: Record<string, unknown>, msg: string) => events.push({ level: 'error', obj, msg }),
    };
    const probeClient = bootstrapGemini(config, capture);
    const probes = [
      {
        label: 'week.generate',
        name: 'Menu de la semaine',
        system: 'Tu planifies les repas d’une famille fictive. Réponds uniquement avec le JSON demandé.',
        parts: 'Propose un seul repas : le dîner (slot dinner, kind recipe) du 2027-01-04, avec recipeId null et une nouvelle recette simple d’omelette pour 2 personnes dans newRecipe. Notes : une phrase.',
        schema: weekResponseSchema(true),
      },
      {
        label: 'recipe.parse',
        name: 'Lecture de recette',
        system: 'Tu structures des recettes de cuisine familiales. Réponds uniquement avec le JSON demandé.',
        parts: 'Recette à structurer : « Omelette pour 2 : 4 œufs, 20 g de beurre, sel, poivre. Battre les œufs, cuire 5 minutes. »',
        schema: recipeDraftJsonSchema,
      },
    ];
    for (const p of probes) {
      events.length = 0;
      const started = Date.now();
      try {
        await probeClient.generateJson({ label: p.label, system: p.system, parts: p.parts, schema: p.schema, thinking: 'low', deadlineMs: 60_000 });
        const ok = events.find((e) => e.msg.includes('réponse reçue'));
        const fallbacks = events.filter((e) => e.msg.includes('repli')).map((e) => `${String(e.obj.from ?? '')}→${String(e.obj.to ?? '')}`);
        console.log(
          `Gemini sonde « ${p.name} » : OK — format ${String(ok?.obj.schemaMode ?? '?')}${fallbacks.length ? ` (replis ${fallbacks.join(', ')})` : ''}, ${((Date.now() - started) / 1000).toFixed(1)} s`,
        );
      } catch (err) {
        const fail = events.find((e) => e.level === 'error');
        const detail = String(fail?.obj.detail ?? (err as Error).message).slice(0, 220);
        console.log(`Gemini sonde « ${p.name} » : ÉCHEC — ${detail}`);
      }
      for (const e of events.filter((x) => x.level === 'warn')) {
        console.log(`Gemini sonde « ${p.name} » : avertissement — ${e.msg} ${String(e.obj.detail ?? '').slice(0, 220)}`);
      }
    }
    // Diagnostic : quel élément du schéma du menu Vertex AI refuse-t-il (format strict « json ») ?
    if (!args.includes('--bisect')) return;
    const variants: [string, (s: unknown) => unknown][] = [
      ['sans format', (x) => stripKeys(x, ['format'])],
      ['sans longueurs', (x) => stripKeys(x, ['maxLength', 'maxItems', 'minItems'])],
      ['sans bornes', (x) => stripKeys(x, ['minimum', 'maximum'])],
      ['sans null', (x) => dropNullTypes(x)],
      ['sans descriptions', (x) => stripKeys(x, ['description'])],
      ['sans enum', (x) => stripKeys(x, ['enum'])],
    ];
    const week = weekResponseSchema(true);
    let cumulative: unknown = week;
    for (const [i, [name, fn]] of variants.entries()) {
      for (const [kind, schema] of [
        ['seul', fn(week)],
        ['cumulé', (cumulative = fn(cumulative))],
      ] as const) {
        events.length = 0;
        try {
          await probeClient.generateJson({
            label: `probe.${i}.${kind}`,
            system: probes[0].system,
            parts: probes[0].parts,
            schema: schema as never,
            deadlineMs: 45_000,
          });
          const ok = events.find((e) => e.msg.includes('réponse reçue'));
          console.log(`Gemini diagnostic « ${name} » (${kind}) : format ${String(ok?.obj.schemaMode ?? '?')}`);
        } catch (err) {
          console.log(`Gemini diagnostic « ${name} » (${kind}) : ÉCHEC ${String((err as Error).message).slice(0, 120)}`);
        }
      }
    }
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

/** Copie d'un schéma JSON sans certains mots-clés (diagnostic). */
function stripKeys(x: unknown, keys: string[]): unknown {
  if (Array.isArray(x)) return x.map((v) => stripKeys(v, keys));
  if (!x || typeof x !== 'object') return x;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(x)) {
    // Les noms de propriétés (sous « properties ») ne sont pas des mots-clés.
    if (keys.includes(k) && typeof v !== 'object') continue;
    if (keys.includes(k) && k !== 'properties' && Array.isArray(v)) continue;
    out[k] = k === 'properties' && v && typeof v === 'object'
      ? Object.fromEntries(Object.entries(v).map(([pk, pv]) => [pk, stripKeys(pv, keys)]))
      : stripKeys(v, keys);
  }
  return out;
}

/** Copie d'un schéma JSON où « type: [X, "null"] » devient « type: X » (diagnostic). */
function dropNullTypes(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(dropNullTypes);
  if (!x || typeof x !== 'object') return x;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(x)) {
    if (k === 'type' && Array.isArray(v)) {
      const t = v.filter((y) => y !== 'null');
      out[k] = t.length === 1 ? t[0] : t;
    } else out[k] = dropNullTypes(v);
  }
  return out;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
