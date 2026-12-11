/// <reference types="vitest" />
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

/** Production-only Content-Security-Policy (dev needs inline scripts for HMR). */
function csp(connectExtra: string): Plugin {
  return {
    name: 'psx-csp',
    apply: 'build',
    transformIndexHtml(html) {
      const policy = [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: https:",
        "media-src 'self' https:",
        'frame-src https://www.youtube-nocookie.com',
        `connect-src 'self' ${connectExtra}`.trim(),
        "manifest-src 'self'",
        "worker-src 'self'",
        "base-uri 'self'",
        "form-action 'self'",
        "object-src 'none'",
      ].join('; ');
      return html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`);
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const sb = env.VITE_SUPABASE_URL ? new URL(env.VITE_SUPABASE_URL).origin : '';
  return {
    base: env.VITE_BASE || './',
    plugins: [
      react(),
      csp(sb ? `${sb} ${sb.replace('https://', 'wss://')}` : ''),
      VitePWA({
        registerType: 'prompt',
        injectRegister: false,
        includeAssets: ['icons/favicon.svg', 'icons/apple-touch-icon.png'],
        manifest: {
          name: 'PS PLUS EXTRA HUB',
          short_name: 'PS+ Hub',
          description: 'Every PlayStation Plus Extra game. One place.',
          lang: 'he',
          dir: 'rtl',
          start_url: './',
          scope: './',
          id: './',
          display: 'standalone',
          orientation: 'any',
          theme_color: '#07152F',
          background_color: '#07152F',
          categories: ['games', 'entertainment'],
          icons: [
            { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
            { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
          shortcuts: [
            { name: 'Search', short_name: 'Search', url: './#/search', icons: [{ src: 'icons/icon-192.png', sizes: '192x192' }] },
            { name: 'Favorites', short_name: 'Favorites', url: './#/favorites', icons: [{ src: 'icons/icon-192.png', sizes: '192x192' }] },
            { name: 'Leaving soon', short_name: 'Leaving', url: './#/leaving', icons: [{ src: 'icons/icon-192.png', sizes: '192x192' }] },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
          globIgnores: ['**/catalog/**', ...(sb ? [] : ['**/supabase-*.js'])],
          navigateFallback: 'index.html',
          cleanupOutdatedCaches: true,
          runtimeCaching: [
            {
              // Catalog availability must never go stale for long: network first, 1 day max offline.
              urlPattern: ({ url }) => url.pathname.includes('/catalog/') && url.pathname.endsWith('.json'),
              handler: 'NetworkFirst',
              options: { cacheName: 'psx-catalog', networkTimeoutSeconds: 4, expiration: { maxEntries: 8, maxAgeSeconds: 60 * 60 * 24 }, cacheableResponse: { statuses: [200] } },
            },
            {
              // Only the PUBLIC catalog view is cached. User rows / auth calls are never stored by the service worker.
              urlPattern: ({ url }) => url.pathname.includes('/rest/v1/v_catalog'),
              handler: 'NetworkFirst',
              options: { cacheName: 'psx-catalog-api', networkTimeoutSeconds: 4, expiration: { maxEntries: 60, maxAgeSeconds: 60 * 60 * 6 }, cacheableResponse: { statuses: [200] } },
            },
            {
              urlPattern: ({ request, url }) => request.destination === 'image' && url.origin !== self.location.origin,
              handler: 'StaleWhileRevalidate',
              options: { cacheName: 'psx-images', expiration: { maxEntries: 200, maxAgeSeconds: 60 * 60 * 24 * 14 }, cacheableResponse: { statuses: [0, 200] } },
            },
          ],
        },
      }),
    ],
    build: {
      target: 'es2020', sourcemap: false, chunkSizeWarningLimit: 450,
      rollupOptions: { output: { manualChunks: (id: string) => (id.includes('@supabase') || id.includes('node_modules/@supabase') ? 'supabase' : undefined) } },
    },
    test: { include: ['tests/**/*.test.ts'], environment: 'node' },
  };
});
