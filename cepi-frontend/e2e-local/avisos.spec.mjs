/**
 * Avisos por evento: suscripción y obligatorios (PAPER §43.3). Feedback del 2026-12-10:
 * avisos obligatorios, y además poder suscribirse a todo en una sección de configuración.
 *
 * A = primario@cepi.local actúa; B = super@cepi.local configura y mira su campana 🔔.
 * El aviso tiene que aparecer en la campana de B en menos de VIVO_MS sin recargar.
 * Solo stack local: la guardia de `beforeAll` aborta si la URL no es localhost.
 */
import { test, expect } from '@playwright/test';

const BASE = process.env.E2E_LOCAL_BASE || 'http://localhost:5174';
const PASSWORD = process.env.E2E_LOCAL_PASSWORD || 'Admin123!';
const VIVO_MS = 3_000;
const DEF_PATIENT = '11000000-0000-0000-0000-000000000000';
const DEF_EPISODE = '12000000-0000-0000-0000-000000000000';
const PACIENTE = { nombre: 'E2E Avisos', apellidos: 'Campana', cedula: '1234500066' };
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
const setEp = (data) => api(tokenA, 'PUT', `/api/entities/${EID}`, { record_type: 'business', data });
/** Avisos de B sobre la consulta de prueba, del evento dado. */
const avisosDeB = async (event) => ((await api(tokenB, 'GET', `/api/reminders?owner_user_id=${idB}&entity_id=${EID}`))?.data || [])
  .filter((r) => r.event === event && new Date(r.created_at).getTime() >= desde);

let tokenA, tokenB, idB, PID, EID, A, B;
let desde = 0;   // solo cuentan los avisos de esta corrida
const ctxs = [];

async function entrar(browser, token, ruta) {
  const ctx = await browser.newContext();
  ctxs.push(ctx);
  await ctx.addInitScript((t) => { if (!sessionStorage.getItem('e2e.init')) { localStorage.setItem('cepi.jwt', t); sessionStorage.setItem('e2e.init', '1'); } }, token);
  const page = await ctx.newPage();
  await page.goto(ruta);
  await page.waitForFunction(() => !document.querySelector('.sesion-estado')
    && (document.querySelector('.terminos') || document.querySelector('.user-id')), null, { timeout: 30_000 });
  const terms = page.locator('.terminos');
  if (await terms.isVisible()) {
    await terms.locator('input[type="checkbox"]').check();
    await terms.getByRole('button', { name: 'Acepto', exact: true }).click();
    await expect(terms).toBeHidden();
  }
  await expect(page.locator('html')).toHaveAttribute('data-realtime', 'on', { timeout: 10_000 });
  await page.evaluate(() => { window.__sinRecargar = true; });
  return page;
}
const fila = (page, event) => page.locator(`.avisos [data-event="${event}"]`);
const campana = (page) => page.locator('.notif-count');
const cuenta = async (page) => (await campana(page).count()) ? Number((await campana(page).textContent()).replace('+', '')) : 0;
const sinRecargar = async (page) => expect(await page.evaluate(() => window.__sinRecargar === true), 'la página no se recargó').toBe(true);
const prioBtn = (nivel) => A.locator('.ichat .iprioridad').getByRole('button', { name: nivel, exact: true });
async function aEligePrioridad(nivel) {
  const isSave = (r) => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/api/bot/ficha/grupo');
  const [res] = await Promise.all([A.waitForResponse(isSave), prioBtn(nivel).click()]);
  expect(res.ok(), `guardar ${nivel}`).toBeTruthy();
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
  if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) {
    throw new Error(`ABORTADO: esta suite escribe datos y solo corre contra el stack local, no contra ${BASE}.`);
  }
  tokenA = await login('primario@cepi.local');
  tokenB = await login('super@cepi.local');
  idB = (await api(tokenB, 'GET', '/api/auth/me')).user.id;
  const q = new URLSearchParams({ type: 'business', entity_id: DEF_PATIENT, q: PACIENTE.cedula, limit: '5' });
  const rec = ((await api(tokenA, 'GET', `/api/entities?${q}`))?.data || []).find((r) => (r.data?.cedula || r.cedula) === PACIENTE.cedula);
  PID = rec?.id || (await api(tokenA, 'POST', '/api/entities', {
    record_type: 'business', entity_id: DEF_PATIENT, title: NOMBRE, data: PACIENTE, active: true,
  })).data.id;
  const qe = new URLSearchParams({ type: 'business', entity_id: DEF_EPISODE, limit: '5', sort: '-created_at', 'filter[patient_id]': PID });
  const ep = ((await api(tokenA, 'GET', `/api/entities?${qe}`))?.data || [])[0];
  EID = ep?.id || (await api(tokenA, 'POST', '/api/entities', {
    record_type: 'business', entity_id: DEF_EPISODE, title: `Consulta ${NOMBRE}`,
    data: { [`${DEF_PATIENT}:patient_id`]: PID, fecha: new Date().toISOString().slice(0, 10), estado: 'en_curso' },
  })).data.id;
  await setEp({ estado: 'en_curso', prioridad: null });
  // B arranca sin suscripciones a estos avisos y con su campana limpia de esta consulta.
  for (const ev of ['prioridad_cambiada', 'consulta_cerrada']) {
    await api(tokenB, 'PUT', `/api/notifications/settings/${ev}`, { subscribed: false });
  }
  for (const r of ((await api(tokenB, 'GET', `/api/reminders?owner_user_id=${idB}&entity_id=${EID}`))?.data || [])) {
    if (r.status !== 'done') await api(tokenB, 'POST', `/api/reminders/${r.id}/complete`, {}).catch(() => {});
  }
  desde = Date.now();
  A = await entrar(browser, tokenA, `/#/chat/${PID}`);
  await expect(A.locator('.ichat .ihead-name')).toContainText(NOMBRE, { timeout: 30_000 });
  B = await entrar(browser, tokenB, '/#/chat');
});

test.afterAll(async () => {
  // Primero desuscribir: si no, la limpieza misma le avisa a B.
  for (const ev of ['prioridad_cambiada', 'consulta_cerrada']) {
    await api(tokenB, 'PUT', `/api/notifications/settings/${ev}`, { subscribed: false }).catch(() => {});
  }
  if (EID) await setEp({ estado: 'en_curso', prioridad: null }).catch(() => {});
  for (const c of ctxs) await c.close();
});

test('01 · B abre «Notificaciones» desde el menú: todo el catálogo, con lo obligatorio explicado', async () => {
  await B.locator('[data-test="ir-notificaciones"]').click();
  await expect(B.locator('.avisos h2')).toHaveText('Notificaciones');
  await expect(B.locator('.avisos .aviso')).toHaveCount(9);
  await expect(fila(B, 'consulta_cerrada')).toContainText('Te llega siempre que enviaste el caso o te lo derivaron.');
  await expect(fila(B, 'mensaje_en_hilo')).toContainText('Solo si te suscribes.');
  await expect(fila(B, 'prioridad_cambiada').locator('[data-test="alcance"]')).toBeDisabled();
  await sinRecargar(B);
});

test('02 · B se suscribe a «Cambió la prioridad» de toda la org; queda guardado', async () => {
  const f = fila(B, 'prioridad_cambiada');
  const esPut = (r) => r.request().method() === 'PUT' && new URL(r.url()).pathname === '/api/notifications/settings/prioridad_cambiada';
  await Promise.all([B.waitForResponse(esPut), f.locator('[data-test="suscribir"]').check()]);
  await expect(f).toContainText('Suscrito');
  await Promise.all([B.waitForResponse(esPut), f.locator('[data-test="alcance"]').selectOption('toda_la_org')]);
  const s = await api(tokenB, 'GET', '/api/notifications/settings');
  expect(s.events.find((e) => e.event === 'prioridad_cambiada')).toMatchObject({ subscribed: true, scope: 'toda_la_org' });
});

test('03 · A cambia la prioridad: a B le llega a la campana sin recargar', async () => {
  const antes = await cuenta(B);
  await aEligePrioridad('Urgente');
  await expect.poll(() => cuenta(B), { timeout: VIVO_MS }).toBe(antes + 1);
  await B.locator('.notif-bell').click();
  await expect(B.locator('.notif-item').first()).toContainText('Cambió la prioridad clínica');
  await expect(B.locator('.notif-item').first()).toContainText('Urgente');
  await B.locator('.notif-bell').click();
  expect(await avisosDeB('prioridad_cambiada')).toHaveLength(1);
  await sinRecargar(B);
});

test('04 · desuscrito, el mismo cambio ya no le llega', async () => {
  const f = fila(B, 'prioridad_cambiada');
  const esPut = (r) => r.request().method() === 'PUT' && new URL(r.url()).pathname === '/api/notifications/settings/prioridad_cambiada';
  await Promise.all([B.waitForResponse(esPut), f.locator('[data-test="suscribir"]').uncheck()]);
  await expect(f.locator('[data-test="alcance"]')).toBeDisabled();
  const antes = await cuenta(B);
  await aEligePrioridad('Preferente');
  await B.waitForTimeout(VIVO_MS);
  expect(await cuenta(B)).toBe(antes);
  expect(await avisosDeB('prioridad_cambiada')).toHaveLength(1);
});

test('05 · obligatorio: sin suscribirse, a B le llega el cierre de una consulta que le derivaron', async () => {
  const sinDerivar = await cuenta(B);
  await api(tokenA, 'POST', `/api/entities/${EID}/request_review`, { reviewers: [idB], reason: 'E2E avisos' });
  await expect.poll(() => cuenta(B), { timeout: VIVO_MS }).toBe(sinDerivar + 1);   // llegó la derivación
  const antes = sinDerivar + 1;
  const isClose = (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/bot/episodio/cerrar';
  await expect(A.locator('.ichat [data-test="cerrar-consulta"]')).toBeEnabled({ timeout: VIVO_MS });
  await Promise.all([A.waitForResponse(isClose), A.locator('.ichat [data-test="cerrar-consulta"]').click()]);
  // Cerrar apaga la revisión de B (−1) y le avisa el cierre (+1): el aviso tiene que estar.
  await expect.poll(async () => (await avisosDeB('consulta_cerrada')).length, { timeout: VIVO_MS }).toBe(1);
  await B.locator('.notif-bell').click();
  await expect(B.locator('.notif-item').first()).toContainText('Se cerró una consulta', { timeout: VIVO_MS });
  await expect.poll(() => cuenta(B), { timeout: VIVO_MS }).toBe(antes);
  await sinRecargar(B);
});
