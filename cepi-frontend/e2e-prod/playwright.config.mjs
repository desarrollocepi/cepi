/**
 * Suite e2e contra PRODUCCIÓN (https://telemedicina.cepi.ec) con la cuenta demo del revisor
 * de tiendas, que solo pertenece a la organización sandbox `cepi-testing`.
 *
 *   cd cepi-frontend
 *   node ../node_modules/@playwright/test/cli.js test -c e2e-prod/playwright.config.mjs
 *
 * Credenciales: E2E_EMAIL / E2E_PASSWORD, o CEPI_REVISOR_EMAIL / CEPI_REVISOR_PASSWORD del
 * .env de la raíz del repo (se leen al correr, nunca se imprimen). E2E_BASE cambia la URL.
 * Antes de cualquier escritura, global-setup comprueba que la org activa sea la sandbox y
 * aborta todo si no lo es. Ver README.md.
 */
import { defineConfig, devices } from '@playwright/test';
import { BASE, STATE_PATH, loadCredentials } from './lib.mjs';

loadCredentials();

export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.mjs$/,
  outputDir: './test-results',
  globalSetup: './global-setup.mjs',
  globalTeardown: './global-teardown.mjs',
  // En serie y en un solo worker: los tests comparten el paciente de prueba.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  // Producción: las respuestas tardan más que en local.
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: [['list'], ['html', { outputFolder: './report', open: 'never' }]],
  use: {
    baseURL: BASE,
    headless: process.env.E2E_HEADED ? false : true,
    viewport: { width: 1440, height: 900 },
    locale: 'es-EC',
    timezoneId: 'America/Guayaquil',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    actionTimeout: 20_000,
    navigationTimeout: 45_000,
    storageState: STATE_PATH,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
});
