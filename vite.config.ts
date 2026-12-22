import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { VitePWA } from 'vite-plugin-pwa';

// GitHub Pages serves the app under /<repo>/. Local dev serves it at /.
const REPO_BASE = '/corner-boxing/';

// `--mode http` = plain-HTTP localhost dev (desktop testing). Default dev = HTTPS for the phone.
// `--mode native` = the iPhone app build (Capacitor serves it from the app bundle at /, no service worker).
export default defineConfig(({ command, mode, isPreview }) => ({
  base: mode === 'native' ? '/' : command === 'build' || isPreview ? REPO_BASE : '/',
  define: { __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? '0.1.0'), __NATIVE__: JSON.stringify(mode === 'native') },
  plugins: [
    react(),
    ...(mode === 'http' || mode === 'native' ? [] : [basicSsl()]),
    ...(mode === 'native' ? [] : [VitePWA({
      registerType: 'prompt', // src/lib/update.ts decides when
      injectRegister: false,
      includeAssets: ['icons/*.png', 'icons/*.svg'],
      manifest: {
        name: 'Corner — Boxing Coach',
        short_name: 'Corner',
        description: 'On-device boxing coach with camera pose tracking.',
        theme_color: '#0b0b0d',
        background_color: '#0b0b0d',
        display: 'standalone',
        orientation: 'any',
        start_url: '.',
        scope: '.',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Precache everything, including the ~15 MB WASM and the pose models.
        globPatterns: ['**/*.{js,css,html,png,svg,ico,webmanifest,wasm,task,glb,bin,woff2}'],
        maximumFileSizeToCacheInBytes: 40 * 1024 * 1024,
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
        clientsClaim: true,
      },
    })]),
  ],
  build: { chunkSizeWarningLimit: 1500 },
  server: { host: true, port: 5173 },
  preview: { host: true, port: 4173 },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    testTimeout: 30_000, // simulated rounds take seconds on a busy computer
  },
}));
