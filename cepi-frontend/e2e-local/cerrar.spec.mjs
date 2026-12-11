/**
 * «Cerrar» la consulta y «responder no archiva» (PAPER §43.5). Feedback del 2026-12-10: el
 * Dr. Palacios pidió archivar lo revisado; el dueño decidió que responder NO archiva y que
 * cerrar es un botón aparte, al lado de «Revisado».
 *
 * A = primario@cepi.local cierra; B = super@cepi.local mira la lista (sin buscar: buscando
 * las cerradas sí salen). Todo sin recargar, en menos de VIVO_MS.
 * Solo stack local: la guardia de `beforeAll` aborta si la URL no es localhost.
 */
import { test, expect } from '@playwright/test';

const BASE = process.env.E2E_LOCAL_BASE || 'http://localhost:5174';
const PASSWORD = process.env.E2E_LOCAL_PASSWORD || 'Admin123!';
const VIVO_MS = 3_000;
const DEF_PATIENT = '11000000-0000-0000-0000-000000000000';
const DEF_EPISODE = '12000000-0000-0000-0000-000000000000';
const PACIENTE = { nombre: 'E2E Cerrar', apellidos: 'Consulta', cedula: '1234500077' };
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
const episodios = async () => {
  const qe = new URLSearchParams({ type: 'business', entity_id: DEF_EPISODE, limit: '50', 'filter[patient_id]': PID });
  return ((await api(tokenA, 'GET', `/api/entities?${qe}`))?.data || []).map((r) => r.id);
};
const setEstado = (estado) => api(tokenA, 'PUT', `/api/entities/${EID}`, { record_type: 'business', data: { estado } });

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
const fila = (page) => page.locator('.clist .rows .row', { hasText: NOMBRE });
const filtro = (page, texto) => page.locator('.clist .filtro', { hasText: texto });
const cerrar = (page) => page.locator('.ichat [data-test="cerrar-consulta"]');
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
    data: { [`${DEF_PATIENT}:patient_id`]: PID, fecha: new Date().toISOString().slice(0, 10), estado: 'en_curso' },
  })).data.id;
  // Abierta y con una revisión pedida a B: cerrar tiene que apagarla.
  await setEstado('en_curso');
  await api(tokenA, 'POST', `/api/entities/${EID}/request_review`, { reviewers: [idB], reason: 'E2E cerrar' });

  A = await entrar(browser, tokenA, `/#/chat/${PID}`);
  await expect(A.locator('.ichat .ihead-name')).toContainText(NOMBRE, { timeout: 30_000 });
  B = await entrar(browser, tokenB, '/#/chat');
  await B.locator('.clist .alcances').getByRole('button', { name: /^Todos/ }).click();
});

test.afterAll(async () => {
  if (EID) await setEstado('en_curso').catch(() => {});
  for (const c of ctxs) await c.close();
});

test('01 · la consulta abierta sale en la lista de B y en su cola de revisión', async () => {
  await expect(fila(B)).toBeVisible({ timeout: 15_000 });
  const cola = await api(tokenB, 'GET', '/api/review-queue');
  expect(cola.patient_ids).toContain(PID);
  await expect(cerrar(A)).toBeEnabled();
  await expect(cerrar(A)).toHaveText('🔒 Cerrar');
});

test('02 · A cierra: sin confirmar, queda gris con el motivo y la nota firmada', async () => {
  let dialogo = false;
  A.on('dialog', (d) => { dialogo = true; d.dismiss(); });
  const isClose = (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/bot/episodio/cerrar';
  const [res] = await Promise.all([A.waitForResponse(isClose), cerrar(A).click()]);
  expect(res.ok(), 'cerrar').toBeTruthy();
  expect(dialogo, 'sin confirmación').toBe(false);
  await expect(A.locator('.ichat .iturn').last()).toContainText('Consulta cerrada');
  await expect(cerrar(A)).toBeDisabled();
  await expect(cerrar(A)).toHaveAttribute('title', 'Esta consulta ya está cerrada');
  const ep = await api(tokenA, 'GET', `/api/entities/${EID}`);
  expect(ep.data?.data?.estado ?? ep.data?.estado).toBe('cerrado');
  const ch = await api(tokenA, 'GET', `/api/chatter?entity_id=${EID}`);
  const notas = (Array.isArray(ch) ? ch : ch.data || []).map((c) => c.body || '');
  expect(notas.some((b) => /^🔒 Consulta cerrada por .+\.$/.test(b)), 'nota firmada').toBe(true);
});

test('03 · B la ve salir de su lista sin recargar, y su revisión se apagó', async () => {
  await expect(fila(B)).toHaveCount(0, { timeout: VIVO_MS });
  await sinRecargar(B);
  const cola = await api(tokenB, 'GET', '/api/review-queue');
  expect(cola.patient_ids).not.toContain(PID);
});

test('04 · con el filtro «Cerrada» B la encuentra; abrirla no crea otra consulta y «Cerrar» está gris', async () => {
  const antes = await episodios();
  await filtro(B, 'Cerrada').click();
  await expect(fila(B)).toBeVisible();
  await fila(B).click();
  await expect(B.locator('.ichat .ihead-name')).toContainText(NOMBRE, { timeout: 15_000 });
  await expect(cerrar(B)).toBeDisabled();
  await expect(cerrar(B)).toHaveAttribute('title', 'Esta consulta ya está cerrada');
  await expect(B.locator('.ichat')).toContainText('La consulta más reciente está cerrada');
  expect(await episodios(), 'mirar una cerrada no abre otra consulta').toEqual(antes);
});

test('05 · responder no archiva: respondida vuelve a la lista de B sin recargar', async () => {
  await filtro(B, 'Cualquier estado').click();
  await expect(fila(B)).toHaveCount(0);
  await setEstado('respondida');
  await expect(fila(B)).toBeVisible({ timeout: VIVO_MS });
  await expect(fila(B).locator('.led')).toHaveAttribute('title', 'Ficha: Respondida');
  // Y en la ficha abierta de B, «Cerrar» se habilita solo: una respondida se puede cerrar.
  await expect(cerrar(B)).toBeEnabled({ timeout: VIVO_MS });
  await sinRecargar(B);
});
