import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import fs from 'node:fs';
import path from 'node:path';

// Dev-only: lets the page save a full-resolution screenshot to ./shots
const devShots = {
  name: 'dev-shots',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use('/__shot', (req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        const name = (new URL(req.url, 'http://x').searchParams.get('name') || 'shot').replace(/[^\w-]/g, '');
        const dir = path.resolve('shots');
        fs.mkdirSync(dir, { recursive: true });
        const file = path.join(dir, name + '.jpg');
        fs.writeFileSync(file, Buffer.from(body.split(',')[1] || '', 'base64'));
        res.end(file);
      });
    });
  },
};

// Installable app: a manifest plus a service worker that keeps the game,
// the hero model and the baked moves on the device so it opens offline.
const pwa = VitePWA({
  registerType: 'autoUpdate',
  injectRegister: 'auto',
  includeManifestIcons: false, // the glob below already caches them
  manifest: {
    name: 'TOOFAN: Neon Bay',
    short_name: 'TOOFAN',
    description: 'An open-world storm-line swinging game in a neon city.',
    start_url: './',
    scope: './',
    display: 'fullscreen',
    orientation: 'landscape',
    background_color: '#07060d',
    theme_color: '#120d1f',
    icons: [
      { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  },
  workbox: {
    globPatterns: ['**/*.{js,css,html,wasm,gltf,bin,jpg,png,json}'],
    // the library set is also used by the rescue mission (the stranded person's moves);
    // the rope & bar set is only for the moves browser
    globIgnores: ['anim/p2.*'],
    maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
    navigateFallback: 'index.html',
  },
});

export default defineConfig({
  base: './',
  plugins: [devShots, pwa],
  build: {
    // main.js awaits Rapier's WASM init at the top level
    target: 'es2022',
    // the game, plus the moves browser (anim.html)
    rollupOptions: { input: { main: path.resolve('index.html'), moves: path.resolve('anim.html') } },
    chunkSizeWarningLimit: 3000,
  },
});
