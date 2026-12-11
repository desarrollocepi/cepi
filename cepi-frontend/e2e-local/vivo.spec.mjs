/**
 * Tiempo real entre usuarios (PAPER §43.2). Feedback del 2026-12-10: Génnesis no veía la
 * prioridad que marcó Doménica, ni su respuesta, sin recargar.
 *
 * Dos navegadores a la vez contra el stack local: A = primario@cepi.local, B =
 * super@cepi.local (los dos pueden editar consultas). Todo lo que hace A, B tiene que verlo
 * en menos de VIVO_MS **sin recargar la página**. El plazo es más corto que cualquier
 * sondeo de respaldo con el stream conectado (30–60 s): si pasa, lo trajo el aviso en vivo.
 *
 * Solo stack local: la guardia de `beforeAll` aborta si la URL no es localhost.
 */
import { test, expect } from '@playwright/test';

const BASE = process.env.E2E_LOCAL_BASE || 'http://localhost:5174';
const PASSWORD = process.env.E2E_LOCAL_PASSWORD || 'Admin123!';
const USER_A = 'primario@cepi.local';
const USER_B = 'super@cepi.local';
const VIVO_MS = 3_000;
const DEF_PATIENT = '11000000-0000-0000-0000-000000000000';
const DEF_EPISODE = '12000000-0000-0000-0000-000000000000';
const PACIENTE = { nombre: 'E2E Vivo', apellidos: 'Dos Usuarios', cedula: '1234500088' };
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
async function login(email) {
  const r = await api(null, 'POST', '/api/auth/login', { email, password: PASSWORD });
  return r.token;
}

let tokenA, tokenB, PID, EID;
let ctxA, ctxB, A, B;

/** Abre la app con la sesión del token, en el paciente de prueba. */
async function abrir(browser, token) {
  const ctx = await browser.newContext();
  await ctx.addInitScript((t) => { if (!sessionStorage.getItem('e2e.init')) { localStorage.setItem('cepi.jwt', t); sessionStorage.setItem('e2e.init', '1'); } }, token);
  const page = await ctx.newPage();
  await page.goto(`/#/chat/${PID}`);
  await page.waitForFunction(() => !document.querySelector('.sesion-estado')
    && (document.querySelector('.terminos') || document.querySelector('.user-id')), null, { timeout: 30_000 });
  const terms = page.locator('.terminos');
  if (await terms.isVisible()) {
    await terms.locator('input[type="checkbox"]').check();
    await terms.getByRole('button', { name: 'Acepto', exact: true }).click();
    await expect(terms).toBeHidden();
  }
  await expect(page.locator('.ichat .ihead-name')).toContainText(NOMBRE, { timeout: 30_000 });
  await expect(page.locator('.ichat .thinking')).toHaveCount(0, { timeout: 30_000 });
  // Marca en la ventana: si la página se recargara, desaparece.
  await page.evaluate(() => { window.__sinRecargar = true; });
  return { ctx, page };
}

const vivo = (page) => expect(page.locator('html')).toHaveAttribute('data-realtime', 'on', { timeout: 10_000 });
const sinRecargar = async (page) => expect(await page.evaluate(() => window.__sinRecargar === true), 'la página no se recargó').toBe(true);
const prio = (page) => page.locator('.ichat .iprioridad');
const prioBtn = (page, nivel) => prio(page).getByRole('button', { name: nivel, exact: true });

/** A elige una prioridad y espera a que se guarde. */
async function aEligePrioridad(nivel) {
  const isSave = (r) => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/api/bot/ficha/grupo');
  const [res] = await Promise.all([A.waitForResponse(isSave), prioBtn(A, nivel).click()]);
  expect(res.ok(), `guardar ${nivel}`).toBeTruthy();
  await expect(prioBtn(A, nivel)).toHaveAttribute('aria-pressed', 'true');
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
  if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) {
    throw new Error(`ABORTADO: esta suite escribe datos y solo corre contra el stack local, no contra ${BASE}.`);
  }
  tokenA = await login(USER_A);
  tokenB = await login(USER_B);
  // Paciente de prueba (sin celular ni email) con una consulta abierta.
  const q = new URLSearchParams({ type: 'business', entity_id: DEF_PATIENT, q: PACIENTE.cedula, limit: '5' });
  const found = (await api(tokenA, 'GET', `/api/entities?${q}`))?.data || [];
  const rec = found.find((r) => (r.data?.cedula || r.cedula) === PACIENTE.cedula);
  PID = rec?.id || (await api(tokenA, 'POST', '/api/entities', {
    record_type: 'business', entity_id: DEF_PATIENT, title: NOMBRE, data: PACIENTE, active: true,
  })).data.id;
  const qe = new URLSearchParams({ type: 'business', entity_id: DEF_EPISODE, limit: '20', sort: '-fecha', 'filter[patient_id]': PID });
  const eps = ((await api(tokenA, 'GET', `/api/entities?${qe}`))?.data || []).map((r) => ({ id: r.id, ...(r.data || {}), ...r }));
  const abierta = eps.find((e) => !['alta', 'cerrada', 'archivada'].includes(e.estado));
  EID = abierta?.id || (await api(tokenA, 'POST', '/api/entities', {
    record_type: 'business', entity_id: DEF_EPISODE, title: `Consulta ${NOMBRE}`,
    data: { [`${DEF_PATIENT}:patient_id`]: PID, fecha: new Date().toISOString().slice(0, 10), estado: 'en_curso' },
  })).data.id;
  // Arranca sin prioridad elegida.
  await api(tokenA, 'PUT', `/api/entities/${EID}`, { record_type: 'business', data: { prioridad: null } }).catch(() => {});

  ({ ctx: ctxA, page: A } = await abrir(browser, tokenA));
  ({ ctx: ctxB, page: B } = await abrir(browser, tokenB));
});

test.afterAll(async () => {
  if (EID) await api(tokenA, 'PUT', `/api/entities/${EID}`, { record_type: 'business', data: { prioridad: null } }).catch(() => {});
  await ctxA?.close();
  await ctxB?.close();
});

test('01 · las dos sesiones abren el stream en vivo', async () => {
  await vivo(A);
  await vivo(B);
  await expect(prio(A)).toBeVisible();
  await expect(prio(B)).toBeVisible();
});

test('02 · A cambia la prioridad y B la ve en la franja sin recargar', async () => {
  await aEligePrioridad('Preferente');
  await expect(prioBtn(B, 'Preferente')).toHaveAttribute('aria-pressed', 'true', { timeout: VIVO_MS });
  await aEligePrioridad('Urgente');
  await expect(prioBtn(B, 'Urgente')).toHaveAttribute('aria-pressed', 'true', { timeout: VIVO_MS });
  await expect(prioBtn(B, 'Preferente')).toHaveAttribute('aria-pressed', 'false');
  await sinRecargar(B);
});

test('03 · y en la lista de pacientes de B cambia el chip', async () => {
  const lista = B.locator('.clist');
  await lista.locator('.alcances').getByRole('button', { name: /^Todos/ }).click();
  await lista.locator('input.search').fill(PACIENTE.cedula);
  const fila = lista.locator('.rows .row', { hasText: NOMBRE });
  await expect(fila.locator('.prio')).toHaveText('Urgente');
  await aEligePrioridad('Preferente');
  await expect(fila.locator('.prio')).toHaveText('Preferente', { timeout: VIVO_MS });
  await sinRecargar(B);
});

test('04 · un mensaje de A aparece en el hilo de B', async () => {
  const texto = `Nota en vivo ${Date.now()}`;
  const composer = A.locator('.ichat .icomposer');
  await composer.locator('textarea').fill(texto);
  await composer.locator('button[type="submit"]').click();
  await expect(A.locator('.ichat .iturn', { hasText: texto })).toBeVisible({ timeout: 15_000 });
  await expect(B.locator('.ichat .iturn', { hasText: texto })).toBeVisible({ timeout: VIVO_MS });
  await sinRecargar(B);
});

test('05 · B en la Ficha ve la prioridad nueva sin tocar nada', async () => {
  await B.locator('.shell-secciones').getByRole('tab', { name: /Ficha/ }).click();
  const grupo = B.locator('.ficha-grupo', { hasText: 'Prioridad' }).first();
  await expect(grupo).toContainText('Preferente');
  await aEligePrioridad('Urgente');
  await expect(grupo).toContainText('Urgente', { timeout: VIVO_MS });
  await expect(grupo).not.toContainText('Preferente');
  await sinRecargar(B);
  await B.locator('.shell-secciones').getByRole('tab', { name: /Chat/ }).click();
});

test('06 · tras un corte de red B se reconecta y se pone al día', async () => {
  await ctxB.setOffline(true);
  await expect(B.locator('html')).toHaveAttribute('data-realtime', 'off', { timeout: 10_000 });
  // Mientras B está sin red, A cambia la prioridad: ese aviso B no lo recibe.
  await aEligePrioridad('Programada');
  await ctxB.setOffline(false);
  await vivo(B);
  // Al reconectar, B relee todo (resync) y queda al día.
  await expect(prioBtn(B, 'Programada')).toHaveAttribute('aria-pressed', 'true', { timeout: VIVO_MS });
  await sinRecargar(B);
});

test('07 · con el stream conectado no hay sondeo rápido del hilo', async () => {
  // Respaldo espaciado (PAPER §43.2): con el stream vivo, el hilo no se pide cada 5 s.
  const pedidos = [];
  const onReq = (r) => { if (/\/api\/bot\/.*hilo|patient-thread/.test(r.url())) pedidos.push(r.url()); };
  B.on('request', onReq);
  await B.waitForTimeout(12_000);
  B.off('request', onReq);
  expect(pedidos.length, `pedidos del hilo en 12 s: ${pedidos.length}`).toBeLessThanOrEqual(1);
});

test('08 · control: sin el stream, el mismo cambio NO llega en ese plazo', async ({ browser }) => {
  // Prueba de que lo anterior lo trajo el aviso en vivo y no un sondeo: una tercera sesión
  // con /api/events bloqueado no ve el cambio de A dentro de VIVO_MS.
  const ctxC = await browser.newContext();
  await ctxC.route('**/api/events', (r) => r.abort());
  await ctxC.addInitScript((t) => { if (!sessionStorage.getItem('e2e.init')) { localStorage.setItem('cepi.jwt', t); sessionStorage.setItem('e2e.init', '1'); } }, tokenB);
  const C = await ctxC.newPage();
  try {
    await C.goto(`/#/chat/${PID}`);
    await expect(C.locator('.ichat .ihead-name')).toContainText(NOMBRE, { timeout: 30_000 });
    await expect(C.locator('.ichat .thinking')).toHaveCount(0, { timeout: 30_000 });
    await expect(C.locator('html')).not.toHaveAttribute('data-realtime', 'on');
    await expect(prioBtn(C, 'Programada')).toHaveAttribute('aria-pressed', 'true');
    await aEligePrioridad('Urgente');
    await expect(prioBtn(B, 'Urgente')).toHaveAttribute('aria-pressed', 'true', { timeout: VIVO_MS });
    await C.waitForTimeout(VIVO_MS);
    await expect(prioBtn(C, 'Programada')).toHaveAttribute('aria-pressed', 'true');
  } finally {
    await ctxC.close();
  }
});
