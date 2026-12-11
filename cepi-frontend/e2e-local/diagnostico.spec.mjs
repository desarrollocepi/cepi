/**
 * Diagnóstico del primario y del especialista (PAPER §43.6, obs. 8 del Dr. Palacios: medir
 * la asertividad de atención primaria). Responder ya no borra el Dg del primario.
 *
 * A = primario@cepi.local envía el caso con su Dg; B = super@cepi.local responde desde el
 * formulario «Responder interconsulta» con otro Dg. A lo ve en la ficha y en la evolución
 * sin recargar; B ve la asertividad en Reportes.
 * Solo stack local: la guardia de `beforeAll` aborta si la URL no es localhost.
 */
import { test, expect } from '@playwright/test';

const BASE = process.env.E2E_LOCAL_BASE || 'http://localhost:5174';
const PASSWORD = process.env.E2E_LOCAL_PASSWORD || 'Admin123!';
const VIVO_MS = 3_000;
const DEF_PATIENT = '11000000-0000-0000-0000-000000000000';
const DEF_EPISODE = '12000000-0000-0000-0000-000000000000';
const PACIENTE = { nombre: 'E2E Dg', apellidos: 'Doble', cedula: '1234500055' };
const NOMBRE = `${PACIENTE.nombre} ${PACIENTE.apellidos}`;
const DX_PRIMARIO = 'D22.5 — Nevus displásico';
const DX_ESPECIALISTA = 'C43.5 — Melanoma maligno del tronco';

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
const episodio = async () => (await api(tokenA, 'GET', `/api/entities/${EID}`)).data?.data || {};
const setEp = (data) => api(tokenA, 'PUT', `/api/entities/${EID}`, { record_type: 'business', data });
const hoy = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Guayaquil' });

let tokenA, tokenB, idB, PID, EID, A, B;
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
const sinRecargar = async (page) => expect(await page.evaluate(() => window.__sinRecargar === true), 'la página no se recargó').toBe(true);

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
  const qe = new URLSearchParams({ type: 'business', entity_id: DEF_EPISODE, limit: '5', sort: '-fecha', 'filter[patient_id]': PID });
  const ep = ((await api(tokenA, 'GET', `/api/entities?${qe}`))?.data || [])[0];
  EID = ep?.id || (await api(tokenA, 'POST', '/api/entities', {
    record_type: 'business', entity_id: DEF_EPISODE, title: `Consulta ${NOMBRE}`,
    data: { [`${DEF_PATIENT}:patient_id`]: PID, fecha: hoy(), estado: 'en_curso' },
  })).data.id;
  // Cada corrida parte de cero: el primario puso su Dg, nadie respondió todavía.
  await setEp({ fecha: hoy(), estado: 'en_curso', diagnostico: DX_PRIMARIO, diagnostico_primario: null,
    diagnostico_especialista: null, recomendacion: null, recomendacion_por: null, recomendacion_at: null });
  await api(tokenA, 'POST', `/api/entities/${EID}/request_review`, { reviewers: [idB], reason: 'E2E Dg doble', status_value: 'derivada' });
  expect((await episodio()).estado).toBe('derivada');

  A = await entrar(browser, tokenA, `/#/chat/${PID}/ficha`);
  // B lo abre desde su lista, como lo haría el especialista.
  B = await entrar(browser, tokenB, '/#/chat');
  await B.locator('.clist .alcances').getByRole('button', { name: /^Todos/ }).click();
  await B.locator('.clist .rows .row', { hasText: NOMBRE }).click({ timeout: 15_000 });
  await expect(B.locator('.ichat .ihead-name')).toContainText(NOMBRE, { timeout: 30_000 });
});

test.afterAll(async () => {
  for (const c of ctxs) await c.close();
});

test('01 · B responde con otro Dg desde el formulario: se guardan los dos', async () => {
  // La ficha de A todavía no tiene respuesta.
  await expect(A.locator('.ficha-respuesta')).toHaveCount(0, { timeout: 15_000 });
  const responder = B.locator('.ichat .ihead-responder');
  await expect(responder).toBeEnabled({ timeout: 15_000 });
  await responder.click();
  const form = B.locator('.ri-panel');
  await form.getByLabel('Diagnóstico clínico').fill(DX_ESPECIALISTA);
  await form.getByLabel(/Respuesta e indicaciones/).fill('Exéresis amplia con margen de 1 cm');
  const resp = B.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/bot/interconsulta/responder');
  await form.getByRole('button', { name: 'Responder', exact: true }).click();
  expect((await resp).status()).toBe(200);
  await expect(form).toHaveCount(0);

  const d = await episodio();
  expect(d).toMatchObject({ estado: 'respondida', diagnostico: DX_ESPECIALISTA,
    diagnostico_primario: DX_PRIMARIO, diagnostico_especialista: DX_ESPECIALISTA });
});

test('02 · A ve los dos Dg en la ficha sin recargar', async () => {
  const dx = A.locator('.ficha-respuesta [data-test="dx-doble"]');
  await expect(dx).toBeVisible({ timeout: VIVO_MS });
  await expect(dx).toHaveText(`Dg del primario: ${DX_PRIMARIO} · Dg del especialista: ${DX_ESPECIALISTA}`);
  await sinRecargar(A);
});

test('03 · y en la evolución, en la primera cita', async () => {
  await A.evaluate((pid) => { location.hash = `#/chat/${pid}/evolucion`; }, PID);
  const dx = A.locator('.evo-tabla [data-test="dx-doble"]');
  await expect(dx).toHaveCount(1, { timeout: 15_000 });
  await expect(dx).toHaveText(`Primario: ${DX_PRIMARIO} · Especialista: ${DX_ESPECIALISTA}`);
  await sinRecargar(A);
});

test('04 · B ve la asertividad del primario en Reportes y los dos Dg en la fila', async () => {
  await B.evaluate(() => { location.hash = '#/reportes'; });
  await expect(B.locator('[data-test="concordancia"]')).toHaveText(/^Asertividad del primario: \d+ % \(\d+ de \d+\)$/, { timeout: 30_000 });
  const filaDx = B.locator(`[data-episode="${EID}"] [data-test="dx-doble"]`);
  await expect(filaDx).toHaveText(`Primario: ${DX_PRIMARIO} · Especialista: ${DX_ESPECIALISTA}`);
  // Este caso cuenta como comparable y no como acierto: Nevus ≠ Melanoma.
  const c = (await api(tokenB, 'GET', '/api/bot/reportes')).concordance;
  expect(c.comparables).toBeGreaterThan(0);
  expect(c.coinciden).toBeLessThan(c.comparables);
});

test('05 · una segunda derivación no pisa el Dg del primario', async () => {
  await api(tokenA, 'POST', `/api/entities/${EID}/request_review`, { reviewers: [idB], reason: 'E2E segunda opinión', status_value: 'derivada' });
  expect((await episodio()).estado).toBe('derivada');
  await api(tokenB, 'POST', '/api/bot/interconsulta/responder', {
    episode_id: EID, recomendacion: 'Coincido; control en 3 meses', diagnostico: 'L57.0 — Queratosis actínica',
  });
  const d = await episodio();
  expect(d).toMatchObject({ diagnostico: 'L57.0 — Queratosis actínica',
    diagnostico_primario: DX_PRIMARIO, diagnostico_especialista: 'L57.0 — Queratosis actínica' });
  // La evolución de A se actualiza sola.
  await expect(A.locator('.evo-tabla [data-test="dx-doble"]'))
    .toHaveText(`Primario: ${DX_PRIMARIO} · Especialista: L57.0 — Queratosis actínica`, { timeout: VIVO_MS });
  await sinRecargar(A);
});
