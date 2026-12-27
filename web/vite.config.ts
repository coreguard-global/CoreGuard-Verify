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
  'developers', 'docs', 'privacy', 'terms', 'brand', 'store', 'sanad', 'installments', 'profile', 'charity', 'circle', 'partner', 'admin', 'bnpl', 'how-it-works', 'integrate', 'roadmap', 'trust',
];

/**
 * The HTML shells ship a static brand screen before the React bundle runs.
 * It uses the same splash classes and logo as the React Splash, so a page
 * load shows one transition screen instead of a generic "loading" page.
 */
function brandPreloader() {
  const screen =
    '<div id="root"><div class="splash splash-static" data-cg-loading>' +
    '<div class="splash-in">' +
    '<img class="splash-logo" src="/assets/brand/shield-fire.png" srcset="/assets/brand/shield-fire-208.webp" alt="" width="104" height="104">' +
    '<div class="splash-word">Core<span>Guard</span></div>' +
    '<div class="splash-phrase">Value comes from daily use</div>' +
    '<div class="splash-bar"><span></span></div>' +
    '</div></div></div>';
  return {
    name: 'cg-brand-preloader',
    transformIndexHtml(html: string) {
      const boot = `<script>(function(){try{var l=new URLSearchParams(location.search).get('lang')||localStorage.getItem('cg_lang')||'en';var e=document.querySelector('.splash-phrase');if(e){e.textContent=({"en": "Value comes from daily use", "ar": "القيمة تأتي من الاستخدام اليومي", "fr": "La valeur vient de l’usage quotidien", "es": "El valor viene del uso diario", "pt": "O valor vem do uso diário", "id": "Nilai datang dari penggunaan sehari-hari", "hi": "मूल्य दैनिक उपयोग से आता है"})[l]||"Value comes from daily use";e.dir=l==='ar'?'rtl':'ltr';}}catch(e){}})();</script>`;
      return html.replace(/^.*<div id="root">.*data-cg-loading.*$/m, screen + boot);
    },
  };
}

export default defineConfig({
  root: here,
  publicDir: resolve(here, 'public'),
  plugins: [react(), brandPreloader()],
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
