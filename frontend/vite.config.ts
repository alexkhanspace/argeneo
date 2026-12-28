import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import path from 'node:path';

// PWA : configuration complète (manifest, cache hors ligne) gérée par l'agent design-system.
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      // Enregistrement fait dans src/main.tsx (registerSW) : rechargement automatique des mises à jour.
      injectRegister: false,
      includeAssets: ['favicon.svg', 'icons/apple-touch-icon.png', 'icons/favicon-32.png'],
      manifest: {
        id: '/',
        name: 'Kourses',
        short_name: 'Kourses',
        description: 'Menus de la semaine, liste de courses chiffrée, budget et placard de la famille.',
        lang: 'fr',
        dir: 'ltr',
        theme_color: '#E8553D',
        background_color: '#FFF8F1',
        display: 'standalone',
        orientation: 'any',
        start_url: '/',
        scope: '/',
        categories: ['food', 'lifestyle', 'productivity'],
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        shortcuts: [
          { name: 'Liste de courses', short_name: 'Courses', url: '/courses', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
          { name: 'Menus de la semaine', short_name: 'Semaine', url: '/semaine', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
          { name: 'Placard et DLC', short_name: 'Placard', url: '/placard', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
        ],
      },
      workbox: {
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        // Sous-ensembles de polices inutiles en français (gardés en ligne, pas pré-cachés) et
        // générateur de PDF (≈ 1,3 Mo, chargé seulement au clic).
        globIgnores: ['**/*-vietnamese-*.woff2', '**/*-cyrillic*.woff2', '**/*-greek*.woff2', '**/generate-*.js'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        cleanupOutdatedCaches: true,
        // Hors ligne en magasin : les dernières réponses GET utiles restent consultables 24 h.
        // Tous les caches d'API commencent par « kourses-api » : la déconnexion les supprime (AppShell).
        runtimeCaching: [
          {
            urlPattern: ({ url, sameOrigin }) =>
              sameOrigin && /^\/api\/(?:shopping\/(?!.*\/export)|weeks(?:\/|$)|recipes(?:\/|$)|reference$|pantry(?:\/|$)|persons$|household$)/.test(url.pathname),
            handler: 'NetworkFirst',
            method: 'GET',
            options: {
              cacheName: 'kourses-api',
              networkTimeoutSeconds: 5,
              expiration: { maxEntries: 300, maxAgeSeconds: 24 * 60 * 60 },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            // Session : nécessaire pour rouvrir l'app hors ligne sans être renvoyé à la connexion.
            urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname === '/api/auth/me',
            handler: 'NetworkFirst',
            method: 'GET',
            options: {
              cacheName: 'kourses-api-session',
              networkTimeoutSeconds: 5,
              expiration: { maxEntries: 1, maxAgeSeconds: 24 * 60 * 60 },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            // Photos des recettes servies par l'API.
            urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith('/api/media/'),
            handler: 'CacheFirst',
            method: 'GET',
            options: {
              cacheName: 'kourses-api-media',
              expiration: { maxEntries: 300, maxAgeSeconds: 30 * 24 * 60 * 60 },
              cacheableResponse: { statuses: [200] },
            },
          },
        ],
      },
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      '@shared': path.resolve(__dirname, '../shared'),
    },
  },
  server: {
    port: Number(process.env.KOURSES_WEB_PORT ?? 5173),
    strictPort: true,
    proxy: { '/api': { target: process.env.KOURSES_API_PROXY ?? 'http://127.0.0.1:8081', changeOrigin: false } },
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
  },
});
