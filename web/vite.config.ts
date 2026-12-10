import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));

/**
 * Multi-page React build. Every legacy URL keeps working: web/<page>.html
 * is the shell, web/public/* is copied verbatim (brand assets, manifest,
 * validation key, embed badge, SDK source, overlay snippet), and the
 * bundles land in ../public — the directory the server and Vercel serve.
 *
 * target es2019 keeps the output runnable in the Pi Browser WebView and
 * older mobile browsers; the Pi SDK script stays a classic script tag in
 * the shells so it loads before any bundle code runs.
 */
const pages = [
  'index', 'app', 'merchant', 'attack', 'verify', 'demo',
  'developers', 'docs', 'privacy', 'terms', 'brand', 'store', 'sanad', 'profile', 'charity', 'circle', 'partner', 'admin', 'bnpl',
];

export default defineConfig({
  root: here,
  publicDir: resolve(here, 'public'),
  plugins: [react()],
  build: {
    outDir: resolve(here, '../public'),
    emptyOutDir: false,
    target: 'es2019',
    sourcemap: false,
    rollupOptions: {
      input: Object.fromEntries(pages.map((p) => [p, resolve(here, `${p}.html`)])),
    },
  },
});
