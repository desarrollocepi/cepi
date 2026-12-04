/**
 * Recorrido de las funciones nuevas de la web contra producción, en la sandbox `cepi-testing`.
 * Qué toca cada test en producción: README.md.
 */
import { test, expect } from '@playwright/test';
import {
  SANDBOX_SLUG, TEST_PATIENT, readCtx, recordEvent, cleanup, credentials, verifySandbox, api,
  nextWeekDay, longDate, listEpisodes, todayLocal, addDays,
} from './lib.mjs';

// El contexto lo escribe global-setup; se lee al arrancar el worker, no al listar los tests.
let ctx = null;
let PID = '';
let RUN = '';

// ── helpers de UI ─────────────────────────────────────────────────────────────

/** Espera a que la sesión se resuelva; si sale el modal de términos, lo acepta (cuenta demo). */
async function settleSession(page) {
  await page.waitForFunction(() => !document.querySelector('.sesion-estado')
    && (document.querySelector('.terminos') || document.querySelector('.user-id')), null, { timeout: 45_000 });
  const terms = page.locator('.terminos');
  if (await terms.isVisible()) {
    await terms.locator('input[type="checkbox"]').check();
    await terms.getByRole('button', { name: 'Acepto', exact: true }).click();
    await expect(terms).toBeHidden();
  }
  await expect(page.locator('.user-id')).toBeAttached();
}

/** La sesión que usa la PÁGINA tiene que estar en la sandbox; si no, se aborta todo. */
async function assertPageInSandbox(page) {
  const info = await page.evaluate(async () => {
    const r = await fetch('/api/auth/me', { headers: { Authorization: `Bearer ${localStorage.getItem('cepi.jwt') || ''}` } });
    const u = (await r.json())?.user || {};
    const orgs = u.orgs || [];
    return { active: orgs.find((o) => o.id === u.org_id)?.slug || null, all: orgs.map((o) => o.slug) };
  });
  if (info.active !== SANDBOX_SLUG || info.all.some((s) => s !== SANDBOX_SLUG)) {
    throw new Error(`ABORTADO POR SEGURIDAD: la página está en «${info.active}» (orgs: ${info.all.join(', ')}), no solo en la sandbox «${SANDBOX_SLUG}».`);
  }
}

async function openApp(page, hash) {
  await page.goto(`/#${hash}`);
  await settleSession(page);
  await assertPageInSandbox(page);
}

/** Abre un menú plegado (topbar o chat) si el botón buscado no está a la vista. */
async function clickMaybeInBurger(page, button, burger) {
  if (!(await button.isVisible())) await burger.click();
  await button.click();
}

const isEventsPost = (r) => r.request().method() === 'POST' && /\/api\/calendar\/events$/.test(new URL(r.url()).pathname);
const isEventPatch = (id) => (r) => r.request().method() === 'PATCH' && new URL(r.url()).pathname.endsWith(`/api/calendar/events/${id}`);
const isEventCancel = (id) => (r) => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith(`/api/calendar/events/${id}/cancel`);

async function createdEventId(resp) {
  expect(resp.status(), 'el alta del evento debe responder 201').toBe(201);
  const id = (await resp.json())?.data?.id;
  expect(id).toBeTruthy();
  recordEvent(id);
  return id;
}

/** Elige el paciente de prueba en el formulario del Calendario, buscándolo por cédula. */
async function pickTestPatient(form) {
  await form.locator('[data-test="buscar-paciente"]').fill(TEST_PATIENT.cedula);
  const option = form.locator(`.cal-opcion[data-paciente="${PID}"]`);
  await expect(option).toBeVisible();
  await option.click();
  await expect(form.locator('[data-test="paciente-elegido"]')).toContainText(TEST_PATIENT.fullName);
}

/** Solo los médicos permitidos: el revisor y, si se pide, el colega de la sandbox. */
async function setDoctors(form, ids) {
  const boxes = form.locator('input[data-medico]');
  const n = await boxes.count();
  for (let i = 0; i < n; i++) {
    const box = boxes.nth(i);
    if (!ids.includes(await box.getAttribute('data-medico')) && await box.isChecked()) await box.uncheck();
  }
  // En orden: en una cirugía, el primero marcado es el cirujano.
  for (const id of ids) {
    const box = form.locator(`input[data-medico="${id}"]`);
    await expect(box, 'el médico tiene que estar en el grupo «todos» de la sandbox').toBeVisible();
    if (!(await box.isChecked())) await box.check();
  }
}

async function cancelViaApi(ids) {
  for (const id of ids) {
    try { await api(ctx.token, 'POST', `/api/calendar/events/${id}/cancel`, { reason: 'E2E: limpieza del test' }); } catch { /* ya cancelado */ }
  }
}

// ── guardia y limpieza de este worker ──────────────────────────────────────────

test.beforeAll(async () => {
  ctx = readCtx();
  PID = ctx.patientId;
  RUN = ctx.runId;
  // Habilita las escrituras por API de este proceso solo si el token sigue en la sandbox.
  await verifySandbox(ctx.token);
});

test.afterAll(async () => {
  // Pase lo que pase: los eventos creados se cancelan y la prioridad queda vacía.
  if (ctx) await cleanup(ctx.token, ctx);
});

// ── 1 ─────────────────────────────────────────────────────────────────────────
test.describe('sin sesión previa', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('01 · Login, guardia de sandbox y menú con Calendario y Reportes', async ({ page }) => {
    const { email, password } = credentials();
    await page.goto('/#/chat');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Contraseña').fill(password);
    await page.getByRole('button', { name: 'Ingresar', exact: true }).click();
    await settleSession(page);
    await assertPageInSandbox(page);

    const top = page.locator('header.topbar');
    const burger = top.locator('.top-burger');
    if (await burger.isVisible()) await burger.click();
    await expect(top.getByRole('button', { name: /Calendario/ })).toBeVisible();
    await expect(top.getByRole('button', { name: /Reportes/ })).toBeVisible();
    await expect(top.getByRole('button', { name: /Controles/ })).toHaveCount(0);
    await expect(top.getByRole('button', { name: /Turnos/ })).toHaveCount(0);

    // Las rutas viejas llevan al Calendario.
    await page.goto('/#/controles');
    await expect(page).toHaveURL(/#\/calendario$/);
    await expect(page.locator('.cal')).toBeVisible();
    await page.goto('/#/turnos');
    await expect(page).toHaveURL(/#\/calendario$/);
    await expect(page.locator('.cal')).toBeVisible();
  });
});

// ── 2 ─────────────────────────────────────────────────────────────────────────
test('02 · Calendario: mes, filtros, turnos por semana y responsable de hoy', async ({ page }) => {
  await openApp(page, '/calendario');
  const cal = page.locator('.cal');
  await expect(cal.locator('[data-test="mes"]')).not.toBeEmpty();
  const days = cal.locator('[role="grid"] [role="gridcell"]');
  await expect.poll(() => days.count()).toBeGreaterThanOrEqual(28);
  await expect(cal.locator('[data-test="agenda"]')).toBeVisible();

  for (const key of ['cita', 'cirugia', 'control', 'turno']) {
    const chip = cal.locator(`[data-filtro="${key}"]`);
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await chip.click();
    await expect(chip).toHaveAttribute('aria-pressed', 'false');
    await chip.click();
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
  }

  await expect(cal.locator('[data-test="de-turno-hoy"]')).toContainText('Responsable de turno hoy:');

  await cal.locator('[data-vista="turnos"]').click();
  await expect(cal.locator('[data-vista="turnos"]')).toHaveAttribute('aria-selected', 'true');
  await expect(cal.locator('[data-test="semanas"] > li.cal-semana')).toHaveCount(8);
  await expect(cal.locator('[data-test="mes"]')).toContainText('Turnos del');
  await expect(cal.locator('[data-test="de-turno-hoy"]')).toBeVisible();
  // Sin asignar turnos: eso exige groups:manage_shifts y cambiaría la sandbox de otros.
  await cal.locator('[data-vista="mes"]').click();
  await expect(cal.locator('[role="grid"]')).toBeVisible();
});

// ── 3 ─────────────────────────────────────────────────────────────────────────
test('03 · Cita del paciente de prueba: crear, reprogramar, marcar realizada y cancelar', async ({ page }) => {
  test.skip(!ctx.canWriteCalendar, 'La cuenta no tiene calendar:write: no puede agendar.');
  const day = nextWeekDay(2);           // miércoles de la semana que viene
  const motivo = `E2E cita ${RUN}`;
  await openApp(page, '/calendario');
  const cal = page.locator('.cal');

  await cal.locator('[data-test="nueva-cita"]').click();
  const form = page.locator('[data-test="form"]');
  await expect(form).toBeVisible();
  await expect(form).toContainText('Agendar cita');
  await pickTestPatient(form);
  await form.locator('[data-test="fecha"]').fill(day);
  await form.locator('[data-test="hora"]').fill('07:15');
  await setDoctors(form, [ctx.me.id]);
  await form.locator('[data-test="motivo"]').fill(motivo);
  const [created] = await Promise.all([page.waitForResponse(isEventsPost), form.locator('[data-test="guardar"]').click()]);
  const id = await createdEventId(created);
  await expect(form).toBeHidden();

  await expect(cal.locator('.cal-agenda-titulo')).toHaveText(longDate(day));
  const row = cal.locator(`[data-item="ev-${id}"]`);
  await expect(row).toContainText(TEST_PATIENT.fullName);
  await expect(row).toContainText('07:15');
  await expect(row).toContainText(motivo);

  // Reprogramar: cambia la hora.
  await row.click();
  const detail = page.locator('[data-test="detalle"]');
  await expect(detail).toContainText(motivo);
  await detail.locator('[data-test="reprogramar"]').click();
  await expect(form).toContainText('Reprogramar cita');
  await form.locator('[data-test="hora"]').fill('08:20');
  await Promise.all([page.waitForResponse(isEventPatch(id)), form.locator('[data-test="guardar"]').click()]);
  await expect(form).toBeHidden();
  await expect(row).toContainText('08:20');

  // Marcar realizada.
  await row.click();
  await expect(detail).toBeVisible();
  await Promise.all([page.waitForResponse(isEventPatch(id)), detail.locator('[data-test="realizada"]').click()]);
  await expect(row).toContainText('✓ Realizada');

  // Cancelar con motivo: sale de la agenda.
  await row.click();
  await detail.locator('[data-test="cancelar"]').click();
  await detail.locator('[data-test="motivo-cancel"]').fill('E2E: prueba automatizada');
  await Promise.all([page.waitForResponse(isEventCancel(id)), detail.locator('[data-test="confirmar-cancel"]').click()]);
  await expect(detail).toBeHidden();
  await expect(row).toHaveCount(0);
});

// ── 4 ─────────────────────────────────────────────────────────────────────────
test('04 · Cirugía con revisor y colega: cirujano en el detalle, sin campo Lugar, y se cancela', async ({ page }) => {
  test.skip(!ctx.canWriteCalendar, 'La cuenta no tiene calendar:write: no puede agendar.');
  const day = nextWeekDay(3);           // jueves de la semana que viene
  const proc = `E2E cirugía ${RUN}`;
  const doctors = [ctx.me.id, ...(ctx.colleague ? [ctx.colleague.id] : [])];
  if (!ctx.colleague) test.info().annotations.push({ type: 'aviso', description: 'La sandbox no tiene colega en «todos»: la cirugía va solo con el revisor.' });

  await openApp(page, '/calendario');
  const cal = page.locator('.cal');
  await cal.locator('[data-test="nueva-cirugia"]').click();
  const form = page.locator('[data-test="form"]');
  await expect(form).toContainText('Agendar cirugía');
  await pickTestPatient(form);
  await form.locator('[data-test="fecha"]').fill(day);
  await form.locator('[data-test="hora"]').fill('10:00');
  await setDoctors(form, doctors);
  await expect(form.locator('.evf-check', { has: page.locator(`input[data-medico="${ctx.me.id}"]`) }).locator('.evf-tag')).toHaveText('cirujano');
  await expect(form.locator('[data-test="lugar"]')).toHaveCount(0);
  await form.locator('[data-test="motivo"]').fill(proc);
  const [created] = await Promise.all([page.waitForResponse(isEventsPost), form.locator('[data-test="guardar"]').click()]);
  const id = await createdEventId(created);
  await expect(form).toBeHidden();

  const row = cal.locator(`[data-item="ev-${id}"]`);
  await expect(row).toContainText(TEST_PATIENT.fullName);
  await row.click();
  const detail = page.locator('[data-test="detalle"]');
  await expect(detail).toContainText(`${ctx.me.name} (cirujano)`);
  if (ctx.colleague) await expect(detail).toContainText(ctx.colleague.name);

  await detail.locator('[data-test="cancelar"]').click();
  await detail.locator('[data-test="motivo-cancel"]').fill('E2E: prueba automatizada');
  await Promise.all([page.waitForResponse(isEventCancel(id)), detail.locator('[data-test="confirmar-cancel"]').click()]);
  await expect(row).toHaveCount(0);
});

// ── 5 ─────────────────────────────────────────────────────────────────────────
test('05 · Evolución: agendar cita y cirugía sin escribir evolución, y verlas en el calendario', async ({ page }) => {
  test.skip(!ctx.canWriteCalendar, 'La cuenta no tiene calendar:write: no puede agendar.');
  const day = nextWeekDay(4);           // viernes de la semana que viene
  const created = [];
  const onResponse = async (r) => {
    if (isEventsPost(r) && r.status() === 201) {
      const id = (await r.json().catch(() => null))?.data?.id;
      if (id) { recordEvent(id); created.push(id); }
    }
  };
  page.on('response', onResponse);
  try {
    await openApp(page, `/chat/${PID}/evolucion`);
    const box = page.locator('.evo-agenda [data-test="agendar"]');
    await expect(box).toBeVisible();
    await box.locator('[data-test="agregar-fila"]').click();
    await box.locator('[data-test="agregar-fila"]').click();

    const r0 = box.locator('[data-fila="0"]');
    await r0.locator('[data-test="fecha"]').fill(day);
    await r0.locator('[data-test="hora"]').fill('09:10');
    await setDoctors(r0, [ctx.me.id]);
    await r0.locator('[data-test="motivo"]').fill(`E2E evolución cita ${RUN}`);

    const r1 = box.locator('[data-fila="1"]');
    await r1.locator('[data-test="tipo"]').selectOption('cirugia');
    await expect(r1).toContainText('Cirugía');
    await r1.locator('[data-test="fecha"]').fill(day);
    await r1.locator('[data-test="hora"]').fill('11:30');
    await setDoctors(r1, [ctx.me.id]);
    await r1.locator('[data-test="motivo"]').fill(`E2E evolución cirugía ${RUN}`);

    await page.locator('[data-test="agendar-ahora"]').click();
    await expect(page.locator('[data-test="agenda-aviso"]')).toContainText('Se agendaron 2 eventos');
    await expect.poll(() => created.length).toBe(2);

    // Las filas se agendan en paralelo: el orden de las respuestas no es el de las filas.
    const upcoming = page.locator('[data-test="proximos"]');
    for (const id of created) await expect(upcoming.locator(`[data-evento="${id}"]`)).toBeVisible();
    const texts = await Promise.all(created.map((id) => upcoming.locator(`[data-evento="${id}"]`).innerText()));
    expect(texts.some((t) => t.includes('Cita') && t.includes(`E2E evolución cita ${RUN}`))).toBe(true);
    expect(texts.some((t) => t.includes('Cirugía') && t.includes(`E2E evolución cirugía ${RUN}`))).toBe(true);

    const link = upcoming.locator(`[data-evento="${created[0]}"] a.evo-proximo-ver`);
    await expect(link).toHaveAttribute('href', `#/calendario?dia=${day}`);
    await link.click();
    await expect(page).toHaveURL(new RegExp(`#/calendario\\?dia=${day}$`));
    await expect(page.locator('.cal-agenda-titulo')).toHaveText(longDate(day));
    for (const id of created) await expect(page.locator(`[data-item="ev-${id}"]`)).toContainText(TEST_PATIENT.fullName);
  } finally {
    page.off('response', onResponse);
    await cancelViaApi(created);
  }
});

// ── 6 ─────────────────────────────────────────────────────────────────────────
test('06 · Ficha: sin «Imprimir», Tarjetas | Visual en línea y la vista se recuerda', async ({ page }) => {
  await openApp(page, `/chat/${PID}/ficha`);
  const views = page.getByRole('group', { name: 'Vista de la ficha' });
  const cards = views.getByRole('button', { name: 'Tarjetas', exact: true });
  const visual = views.getByRole('button', { name: 'Visual', exact: true });
  await expect(cards).toBeVisible();
  if ((await visual.getAttribute('aria-pressed')) === 'true') await cards.click();
  await expect(cards).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: /^\s*Imprimir\s*$/ })).toHaveCount(0);

  await visual.click();
  await expect(visual).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.ficha-visual iframe[title="Formulario"]')).toBeVisible();
  await expect(page.locator('[role="dialog"]')).toHaveCount(0);

  await page.reload();
  await settleSession(page);
  await expect(visual).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.ficha-visual iframe[title="Formulario"]')).toBeVisible();

  // Se deja como estaba.
  await cards.click();
  await expect(cards).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await settleSession(page);
  await expect(cards).toHaveAttribute('aria-pressed', 'true');
});

// ── 7 ─────────────────────────────────────────────────────────────────────────
test('07 · Prioridad en la franja de la consulta: Programada, chip en la lista y ✕', async ({ page }) => {
  test.skip(!ctx.canEditEpisodes, 'La cuenta no puede editar consultas: el selector de prioridad no se le muestra.');
  await openApp(page, `/chat/${PID}`);
  const chat = page.locator('.ichat');
  await expect(chat.locator('.ihead-name')).toContainText(TEST_PATIENT.fullName);
  // Se espera a que el bot termine de activar al paciente.
  await expect(chat.locator('.icomposer button[type="submit"]')).toBeVisible();
  await expect(chat.locator('.thinking')).toHaveCount(0, { timeout: 45_000 });

  const selector = chat.locator('.iprioridad');
  const programada = selector.getByRole('button', { name: 'Programada', exact: true });
  const needsConsulta = async () => {
    if (!(await selector.isVisible())) return true;
    const reason = (await programada.getAttribute('title')) || '';
    return /de alta/.test(reason);
  };
  await page.waitForTimeout(1_000);
  if (await needsConsulta()) {
    // Sin consulta (o de alta): se abre una con «＋ Nueva consulta», que el bot resuelve
    // por comando, sin LLM. Queda para las corridas siguientes.
    const nueva = chat.getByRole('button', { name: '＋ Nueva consulta' });
    await clickMaybeInBurger(page, nueva, chat.locator('.ihead-burger'));
    const confirm = chat.locator('.ipending .ok');
    await Promise.race([
      confirm.waitFor({ state: 'visible', timeout: 30_000 }).then(() => confirm.click()).catch(() => {}),
      selector.waitFor({ state: 'visible', timeout: 30_000 }).catch(() => {}),
    ]);
    test.info().annotations.push({ type: 'aviso', description: 'El paciente de prueba no tenía consulta vigente: se abrió una con «＋ Nueva consulta».' });
  }
  await expect(selector).toBeVisible({ timeout: 60_000 });
  await expect(programada).toBeEnabled({ timeout: 45_000 });

  const isGroupSave = (r) => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/api/bot/ficha/grupo');
  // Sin prioridad guardada, Programada ya sale marcada (la de por defecto) y ✕ está gris:
  // tocarla la guarda explícita.
  const clear = selector.getByRole('button', { name: 'Quitar la prioridad' });
  if (await clear.isDisabled()) {
    const [saved] = await Promise.all([page.waitForResponse(isGroupSave), programada.click()]);
    expect(saved.ok(), 'guardar la prioridad').toBeTruthy();
  }
  await expect(programada).toHaveAttribute('aria-pressed', 'true');

  // El chip de la lista.
  const list = page.locator('.clist');
  await list.locator('.alcances').getByRole('button', { name: /^Todos/ }).click();
  await list.locator('input.search').fill(TEST_PATIENT.cedula);
  const rowItem = list.locator('.rows .row', { hasText: TEST_PATIENT.fullName });
  await expect(rowItem.locator('.prio')).toHaveText('Programada');

  // ✕ la quita y vuelve a la de por defecto: Programada sigue marcada y en la lista.
  const isClear = (r) => r.request().method() === 'PUT' && /\/api\/entities\/[^/]+$/.test(new URL(r.url()).pathname);
  const [cleared] = await Promise.all([page.waitForResponse(isClear), clear.click()]);
  expect(cleared.ok(), 'quitar la prioridad').toBeTruthy();
  await expect(programada).toHaveAttribute('aria-pressed', 'true');
  await expect(clear).toBeDisabled();
  await expect(rowItem.locator('.prio')).toHaveText('Programada');
});

// ── 8 ─────────────────────────────────────────────────────────────────────────
test('08 · Imágenes: consentimiento para imprimir con nombre y cédula, foto de lesión, sin privacidad', async ({ page }) => {
  await openApp(page, `/chat/${PID}/imagenes`);
  const section = page.locator('.shell-imagenes');
  const printBtn = section.getByRole('button', { name: '📄 Consentimiento para imprimir' });
  await expect(printBtn).toBeEnabled();
  await printBtn.click();
  const dialog = page.getByRole('dialog', { name: 'Consentimiento informado para imprimir' });
  await expect(dialog).toBeVisible();
  const sheet = dialog.frameLocator('iframe[title="Formulario"]');
  await expect(sheet.locator('#nombre')).toHaveValue(/E2E Prueba/);
  await expect(sheet.locator('#cedula')).toHaveValue(TEST_PATIENT.cedula);
  await dialog.getByRole('button', { name: '✕ Cerrar' }).click();
  await expect(dialog).toBeHidden();

  // La subida de fotos de lesión existe; no se sube nada (dispararía el clasificador ISIC).
  const lesion = section.locator('.lesion-subir');
  await expect(lesion).toBeVisible();
  await expect(lesion).toContainText('Subir foto de lesión');
  const input = section.getByLabel('Subir foto de lesión');
  await expect(input).toHaveCount(1);
  if (await input.isDisabled()) {
    expect((await lesion.getAttribute('title')) || '', 'deshabilitado tiene que decir por qué').not.toBe('');
  }

  await expect(section.getByText(/Privacidad de (los )?datos/i)).toHaveCount(0);
});

// ── 9 ─────────────────────────────────────────────────────────────────────────
test('09 · Galería: el nombre bajo la imagen abre la ficha del paciente', async ({ page }) => {
  await openApp(page, '/galeria');
  const grid = page.locator('.gal .rej');
  await expect(grid.locator('.rej-estado', { hasText: 'Cargando imágenes' })).toHaveCount(0, { timeout: 45_000 });
  const names = grid.locator('button.rej-nombre:enabled');
  const n = await names.count();
  test.skip(n === 0, 'La galería de la sandbox no tiene imágenes ligadas a un paciente.');
  const name = (await names.first().innerText()).trim();
  await names.first().click();
  await expect(page).toHaveURL(/#\/chat\/[0-9a-f-]{36}\/ficha$/);
  await expect(page.getByRole('tab', { name: '📋 Ficha' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.ichat .ihead-name')).toContainText(name.split(' ')[0]);
});

// ── 10 ────────────────────────────────────────────────────────────────────────
test('10 · Chat: el botón 🤖 junto a 📎 alterna aria-pressed (sin enviar nada)', async ({ page }) => {
  await openApp(page, `/chat/${PID}`);
  const composer = page.locator('.ichat .icomposer');
  const bot = composer.locator('button.ibot');
  await expect(bot).toBeVisible();
  await expect(composer.locator('label.iupload')).toBeVisible();
  const nextToClip = await bot.evaluate((b) => b.previousElementSibling?.classList.contains('iupload'));
  expect(nextToClip, '🤖 va justo después de 📎').toBe(true);

  const before = await bot.getAttribute('aria-pressed');
  await bot.click();
  await expect(bot).toHaveAttribute('aria-pressed', before === 'true' ? 'false' : 'true');
  await bot.click();
  await expect(bot).toHaveAttribute('aria-pressed', before);
  // El pegado de una imagen subiría un adjunto a producción: no se prueba aquí (README).
});

// ── 11 ────────────────────────────────────────────────────────────────────────
test('11 · Reportes: gráfico o vacío, tabla, agrupar, listado ordenado y CSV', async ({ page }) => {
  const isReport = (mode) => (r) => {
    const u = new URL(r.url());
    return u.pathname.endsWith('/api/bot/reportes') && u.searchParams.get('mode') === mode;
  };
  const first = page.waitForResponse(isReport('groups'));
  await openApp(page, '/reportes');
  expect((await first).ok(), 'el reporte agrupado responde').toBeTruthy();
  const rep = page.locator('.rep');
  await expect(rep.locator('[data-test="error"]')).toHaveCount(0);
  await expect(rep.locator('[data-test="kpis"]')).toContainText('consultas');

  if (await rep.locator('[data-test="vacio"]').isVisible()) {
    test.info().annotations.push({ type: 'aviso', description: 'La sandbox no tiene consultas en el rango: se verificó el estado vacío.' });
  } else {
    const svg = rep.locator('[data-test="svg-barras"], [data-test="svg-columnas"]');
    await expect(svg.first()).toBeVisible();
    const toggle = rep.locator('[data-test="toggle-tabla"]');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(rep.locator('[data-test="tabla"]')).toBeVisible();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(svg.first()).toBeVisible();
    await expect(rep.locator('[data-test="csv-grupos"]')).toBeEnabled();
    await expect(rep.locator('[data-test="csv-filas"]')).toBeEnabled();
  }

  // Cambiar el agrupado vuelve a pedir el reporte.
  await rep.locator('[data-test="group-by"]').selectOption('sexo');
  const [bySex] = await Promise.all([
    page.waitForResponse((r) => isReport('groups')(r) && new URL(r.url()).searchParams.get('group_by') === 'sexo'),
    rep.locator('[data-test="buscar"]').click(),
  ]);
  expect(bySex.ok()).toBeTruthy();
  await expect(rep.locator('[data-test="kpis"]')).toBeVisible();

  // Listado de pacientes: hasta mañana, por si la consulta quedó con la fecha UTC.
  await rep.locator('[data-test="f-to"]').fill(addDays(todayLocal(), 1));
  const [listResp] = await Promise.all([page.waitForResponse(isReport('patients')), rep.locator('[data-test="tab-listado"]').click()]);
  expect(listResp.ok()).toBeTruthy();
  const data = (await listResp.json())?.data || [];
  await expect(rep.locator('[data-test="kpis-listado"]')).toBeVisible();
  await expect(rep.locator('[data-test="sort"]')).toHaveValue('apellido');

  const hasPatient = data.some((p) => p.patient_id === PID);
  if (!hasPatient) {
    const eps = await listEpisodes(ctx.token, PID);
    expect(eps.length, 'el paciente de prueba tiene consultas pero no sale en el listado').toBe(0);
    test.info().annotations.push({ type: 'aviso', description: 'El paciente de prueba no tiene consultas (el test 07 no corrió): no puede salir en el listado.' });
  } else {
    const row = rep.locator(`[data-test="tabla-listado"] tr[data-patient="${PID}"]`);
    await expect(row).toBeVisible();
    await expect(row.locator('th')).toHaveText(`${TEST_PATIENT.apellidos}, ${TEST_PATIENT.nombre}`);
  }

  if (data.length) {
    // Orden alfabético por apellido, con la misma normalización que la app.
    const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
    const surname = (p) => norm(p.apellidos || String(p.paciente || '').split(' ').slice(-1)[0] || '');
    const byId = new Map(data.map((p) => [p.patient_id, p]));
    const shown = await rep.locator('[data-test="tabla-listado"] tbody tr').evaluateAll((trs) => trs.map((tr) => tr.dataset.patient));
    const surnames = shown.map((id) => surname(byId.get(id) || {}));
    for (let i = 1; i < surnames.length; i++) {
      expect(surnames[i - 1].localeCompare(surnames[i]), `orden: «${surnames[i - 1]}» antes que «${surnames[i]}»`).toBeLessThanOrEqual(0);
    }
    await expect(rep.locator('[data-test="csv-listado"]')).toBeEnabled();
  } else {
    await expect(rep.locator('[data-test="vacio-listado"]')).toBeVisible();
    await expect(rep.locator('[data-test="csv-listado"]')).toBeDisabled();
  }
});
