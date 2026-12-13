import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { fileURLToPath, URL } from 'node:url';

// Frontend talks to three backends, all proxied so the browser (and the
// ngrok tunnel) sees a single same-origin app:
//   - TodoERP (3001)  for /api/auth, /api/entities, /api/attachments
//   - cepi-bot (3002) for /api/bot/chat
//   - cepi-bot WhatsApp webhook (9997) for /whatsapp
//   - cepi-bot Telegram webhook (9998) for /telegram
// ngrok points at this dev server (5174), which fans out by path — so a
// single ngrok domain serves the frontend, the API and the chat webhooks
// without nginx.
// `build.json` dice cuál es el archivo de entrada desplegado: la pestaña abierta lo compara con
// el suyo para avisar que hay una versión nueva (PAPER §44).
const buildManifest = {
  name: 'cepi-build-manifest',
  generateBundle(_options, bundle) {
    const entry = Object.values(bundle).find((f) => f.type === 'chunk' && f.isEntry);
    if (entry) this.emitFile({ type: 'asset', fileName: 'build.json', source: JSON.stringify({ entry: entry.fileName }) });
  },
};

export default defineConfig({
  plugins: [vue(), buildManifest],
  // Tests de componentes (`npm test`): Vitest con un DOM simulado, sin navegador ni backend.
  test: { environment: 'happy-dom', include: ['tests/**/*.test.js'], setupFiles: ['tests/setup.js'], restoreMocks: true,
    // La hora de Ecuador, también en el CI (que corre en UTC): los cálculos de fechas se
    // prueban donde se usan.
    env: { TZ: 'America/Guayaquil' } },
  resolve: {
    alias: {
      // El web-impl de @capacitor-firebase/messaging arrastra el firebase JS SDK;
      // lo stubeamos (nunca se ejecuta — ver src/native/push.js).
      'firebase/messaging': fileURLToPath(new URL('./src/native/firebase-messaging-web-stub.js', import.meta.url)),
    },
  },
  server: {
    port: 5174,
    // Allow the ngrok dev domain to reach the Vite server (Vite blocks
    // unknown Host headers by default).
    allowedHosts: ['.ngrok-free.app'],
    proxy: {
      // El chat va a cepi-bot (3002). Debe ir ANTES del catch-all /api.
      '/api/bot':  { target: 'http://localhost:3002', changeOrigin: true },
      // Resto del API (auth, entities, attachments, security, api-keys,
      // chatter, accounting, forms…) → TodoERP (3001).
      '/api':      { target: 'http://localhost:3001', changeOrigin: true },
      // Webhook de WhatsApp → listener de cepi-bot (9997).
      '/whatsapp': { target: 'http://localhost:9997', changeOrigin: true },
      // Webhook de Telegram → listener de cepi-bot (9998).
      '/telegram': { target: 'http://localhost:9998', changeOrigin: true },
      // El ERP (TodoERP UI, :5173) NO se expone por ngrok: se accede directo
      // en local y sirve en raíz '/', sin base. Ver ngrok.yml / ecosystem.
    },
  },
});
