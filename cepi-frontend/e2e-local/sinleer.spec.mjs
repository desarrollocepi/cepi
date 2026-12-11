/**
 * «No leído» en la lista de pacientes (PAPER §43.4). Feedback del 2026-12-10: en la lista no
 * se veía qué se movió.
 *
 * A = primario@cepi.local escribe; B = super@cepi.local mira la lista. Todo sin recargar:
 * la marca llega por el aviso en vivo en menos de VIVO_MS.
 * Solo stack local: la guardia de `beforeAll` aborta si la URL no es localhost.
 */
import { test, expect } from '@playwright/test';

const BASE = process.env.E2E_LOCAL_BASE || 'http://localhost:5174';
const PASSWORD = process.env.E2E_LOCAL_PASSWORD || 'Admin123!';
const VIVO_MS = 3_000;
const DEF_PATIENT = '11000000-0000-0000-0000-000000000000';
const PACIENTE = { nombre: 'E2E SinLeer', apellidos: 'Lista', cedula: '1234500099' };
const NOMBRE = `${PACIENTE.nombre} ${PACIENTE.apellidos}`;

async function api(token, method, route, body) {
  const res = await fetch(BASE + route, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch { /* sin cuerpo */ }
  if (!res.ok) throw new Error(`${method} ${route} → HTTP ${res.status}: ${json?.error || ''}`);
  return json;
}
const login = async (email) => (await api(null, 'POST', '/api/auth/login', { email, password: PASSWORD })).token;
const nota = (token, texto) => api(token, 'POST', '/api/chatter', { entity_id: PID, body: texto });
const esUnread = (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/reads/unread';

let tokenA, tokenB, PID;
const ctxs = [];

async function nuevoContexto(browser, token, { sinStream = false } = {}) {
  const ctx = await browser.newContext();
  ctxs.push(ctx);
  if (sinStream) await ctx.route('**/api/events', (route) => route.abort());
  await ctx.addInitScript((t) => { if (!sessionStorage.getItem('e2e.init')) { localStorage.setItem('cepi.jwt', t); sessionStorage.setItem('e2e.init', '1'); } }, token);
  return ctx.newPage();
}

/** Abre la lista (sin paciente) con la sesión del token y la filtra al paciente de prueba. */
async function abrirLista(browser, token, opts = {}) {
  const page = await nuevoContexto(browser, token, opts);
  await page.goto('/#/chat');
  await page.waitForFunction(() => !document.querySelector('.sesion-estado')
    && (document.querySelector('.terminos') || document.querySelector('.user-id')), null, { timeout: 30_000 });
  const terms = page.locator('.terminos');
  if (await terms.isVisible()) {
    await terms.locator('input[type="checkbox"]').check();
    await terms.getByRole('button', { name: 'Acepto', exact: true }).click();
    await expect(terms).toBeHidden();
  }
  if (!opts.sinStream) await expect(page.locator('html')).toHaveAttribute('data-realtime', 'on', { timeout: 10_000 });
  const lista = page.locator('.clist');
  await lista.locator('.alcances').getByRole('button', { name: /^Todos/ }).click();
  await lista.locator('input.search').fill(PACIENTE.cedula);
  await expect(fila(page)).toBeVisible({ timeout: 15_000 });
  await page.evaluate(() => { window.__sinRecargar = true; });
  return page;
}
const fila = (page) => page.locator('.clist .rows .row', { hasText: NOMBRE });
const marca = (page) => fila(page).locator('[data-test="sin-leer"]');
const sinRecargar = async (page) => expect(await page.evaluate(() => window.__sinRecargar === true), 'la página no se recargó').toBe(true);

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) {
    throw new Error(`ABORTADO: esta suite escribe datos y solo corre contra el stack local, no contra ${BASE}.`);
  }
  tokenA = await login('primario@cepi.local');
  tokenB = await login('super@cepi.local');
  const q = new URLSearchParams({ type: 'business', entity_id: DEF_PATIENT, q: PACIENTE.cedula, limit: '5' });
  const rec = ((await api(tokenA, 'GET', `/api/entities?${q}`))?.data || []).find((r) => (r.data?.cedula || r.cedula) === PACIENTE.cedula);
  PID = rec?.id || (await api(tokenA, 'POST', '/api/entities', {
    record_type: 'business', entity_id: DEF_PATIENT, title: NOMBRE, data: PACIENTE, active: true,
  })).data.id;
  // Los dos arrancan con todo visto.
  await api(tokenA, 'POST', `/api/reads/${PID}`);
  await api(tokenB, 'POST', `/api/reads/${PID}`);
});

// Cada prueba cierra sus ventanas: una pestaña de B con el paciente abierto da por visto lo
// que llega, y eso contaminaría a la siguiente.
test.afterEach(async () => { while (ctxs.length) await ctxs.pop().close(); });

test('01 · lo que escribe A le aparece a B como no leído, sin recargar; a A no', async ({ browser }) => {
  const B = await abrirLista(browser, tokenB);
  const A = await abrirLista(browser, tokenA);
  await expect(marca(B)).toHaveCount(0);
  await nota(tokenA, `E2E sinleer 1 ${Date.now()}`);
  await expect(marca(B)).toHaveText('1', { timeout: VIVO_MS });
  await expect(fila(B)).toHaveClass(/sin-leer/);
  await nota(tokenA, `E2E sinleer 2 ${Date.now()}`);
  await expect(marca(B)).toHaveText('2', { timeout: VIVO_MS });
  // A lo hizo: para A no es nuevo (se espera más que el plazo para que el aviso haya llegado).
  await A.waitForTimeout(VIVO_MS);
  await expect(marca(A)).toHaveCount(0);
  await sinRecargar(B);
});

test('02 · el filtro «Sin leer» cuenta y filtra', async ({ browser }) => {
  const B = await abrirLista(browser, tokenB);
  const chip = B.locator('.clist .filtro-sinleer');
  await expect(chip).toBeEnabled();
  await expect(chip).toContainText(/Sin leer · [1-9]/);
  await chip.click();
  await expect(fila(B)).toBeVisible();
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
});

test('03 · abrir el paciente lo marca visto, y en la otra pestaña de B se apaga sola', async ({ browser }) => {
  const B1 = await abrirLista(browser, tokenB);
  const B2 = await abrirLista(browser, tokenB);
  await expect(marca(B2)).toBeVisible();
  await fila(B1).click();
  await expect(B1.locator('.ichat .ihead-name')).toContainText(NOMBRE, { timeout: 15_000 });
  await expect(marca(B1)).toHaveCount(0);
  await expect(marca(B2)).toHaveCount(0, { timeout: VIVO_MS });
  await sinRecargar(B2);
});

test('04 · con el paciente abierto, lo que escribe A ya cuenta como visto', async ({ browser }) => {
  const B = await abrirLista(browser, tokenB);
  const esVisto = (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === `/api/reads/${PID}`;
  await Promise.all([B.waitForResponse(esVisto), fila(B).click()]);   // el de abrirlo
  await expect(B.locator('.ichat .ihead-name')).toContainText(NOMBRE, { timeout: 15_000 });
  const visto = B.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `/api/reads/${PID}`, { timeout: 8_000 });
  await nota(tokenA, `E2E sinleer abierto ${Date.now()}`);
  await visto;
  const r = await api(tokenB, 'POST', '/api/reads/unread', { ids: [PID] });
  expect(r.counts[PID]).toBeUndefined();
});

test('05 · control negativo: sin el stream en vivo la marca no llega en el plazo', async ({ browser }) => {
  await api(tokenB, 'POST', `/api/reads/${PID}`);
  const page = await abrirLista(browser, tokenB, { sinStream: true });
  // Sin stream la lista sondea cada 20 s. Se actúa justo después de una recarga (la del
  // botón) para que el próximo sondeo caiga lejos del plazo que se mide.
  await Promise.all([page.waitForResponse(esUnread), page.locator('.clist .reload').click()]);
  await expect(marca(page)).toHaveCount(0);
  let pedidos = 0;
  page.on('request', (r) => { if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/reads/unread') pedidos++; });
  await nota(tokenA, `E2E sinleer sin stream ${Date.now()}`);
  await page.waitForTimeout(VIVO_MS);
  expect(pedidos, 'nada pidió los no leídos de nuevo').toBe(0);
  await expect(marca(page)).toHaveCount(0);
  // El dato estaba: al recargar a mano aparece. Lo que faltaba era el aviso.
  await Promise.all([page.waitForResponse(esUnread), page.locator('.clist .reload').click()]);
  await expect(marca(page)).toHaveText('1');
});
