import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: { alias: { '@shared': path.resolve(__dirname, '../shared') } },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // Chaque fichier de test crée sa propre base PostgreSQL : parallélisme sûr.
    pool: 'forks',
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
