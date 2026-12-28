// Bundle du backend : un seul fichier par point d'entrée, dépendances npm externes
// (node_modules de production livré à côté). Les migrations SQL sont lues sur disque.
import { build } from 'esbuild';

await build({
  entryPoints: { server: 'src/server.ts', cli: 'src/cli.ts' },
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  packages: 'external',
  sourcemap: true,
  logLevel: 'info',
});
