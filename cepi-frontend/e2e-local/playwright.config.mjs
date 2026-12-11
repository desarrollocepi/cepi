/**
 * Suite e2e LOCAL con varios usuarios a la vez (PAPER §43): lo que hace uno, el otro lo
 * ve sin recargar. Corre contra el stack local con los usuarios demo (nunca contra prod).
 *
 *   # stack: TodoERP :3001, cepi-bot :3002 (sin canales, LLM stub), web :5174
 *   cd cepi-frontend
 *   node ../node_modules/@playwright/test/cli.js test -c e2e-local/playwright.config.mjs
 *
 * E2E_LOCAL_BASE cambia la URL (por defecto http://localhost:5174). Ver README.md.
 */
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.mjs$/,
  outputDir: './test-results',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { outputFolder: './report', open: 'never' }]],
  use: {
    baseURL: process.env.E2E_LOCAL_BASE || 'http://localhost:5174',
    headless: process.env.E2E_HEADED ? false : true,
    viewport: { width: 1440, height: 900 },
    locale: 'es-EC',
    timezoneId: 'America/Guayaquil',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    actionTimeout: 15_000,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
});
