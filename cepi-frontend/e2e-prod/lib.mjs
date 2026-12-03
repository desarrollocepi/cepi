/**
 * Utilidades compartidas por la configuración, el setup/teardown global y los specs.
 *
 * Reglas de seguridad que se hacen cumplir aquí (README.md):
 *   - Ninguna escritura por API sin haber comprobado antes, en este mismo proceso, que la
 *     org activa del token es la sandbox `cepi-testing` (`verifySandbox`).
 *   - El paciente de prueba no tiene celular ni email: nadie recibe WhatsApp ni correo.
 *   - Los eventos del calendario que crea la suite se anotan y se cancelan al final.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const BASE = (process.env.E2E_BASE || 'https://telemedicina.cepi.ec').replace(/\/+$/, '');
export const SANDBOX_SLUG = 'cepi-testing';
export const TZ = 'America/Guayaquil';

export const DEF_PATIENT = '11000000-0000-0000-0000-000000000000';
export const DEF_EPISODE = '12000000-0000-0000-0000-000000000000';

/** El único paciente que la suite crea o modifica. Sin celular ni email, a propósito. */
export const TEST_PATIENT = Object.freeze({
  nombre: 'E2E Prueba',
  apellidos: 'Automatizada',
  cedula: '1234500099',
  fullName: 'E2E Prueba Automatizada',
});

export const AUTH_DIR = path.join(HERE, '.auth');
export const STATE_PATH = path.join(AUTH_DIR, 'state.json');
export const CTX_PATH = path.join(AUTH_DIR, 'context.json');
export const CREATED_PATH = path.join(AUTH_DIR, 'created-events.json');

// ── credenciales ────────────────────────────────────────────────────────────
/**
 * E2E_EMAIL / E2E_PASSWORD, o CEPI_REVISOR_EMAIL / CEPI_REVISOR_PASSWORD del .env de la raíz
 * del repo. Se copian a process.env (los workers los heredan). Nunca se imprimen.
 */
export function loadCredentials() {
  if (process.env.E2E_EMAIL && process.env.E2E_PASSWORD) return;
  const envFile = path.resolve(HERE, '..', '..', '.env');
  let text = '';
  try { text = fs.readFileSync(envFile, 'utf8'); } catch { return; }
  const read = (key) => {
    const m = text.match(new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=\\s*(.*)$`, 'm'));
    if (!m) return '';
    return m[1].trim().replace(/^(['"])(.*)\1$/, '$2');
  };
  if (!process.env.E2E_EMAIL) process.env.E2E_EMAIL = read('CEPI_REVISOR_EMAIL');
  if (!process.env.E2E_PASSWORD) process.env.E2E_PASSWORD = read('CEPI_REVISOR_PASSWORD');
}

export function credentials() {
  loadCredentials();
  const email = process.env.E2E_EMAIL || '';
  const password = process.env.E2E_PASSWORD || '';
  if (!email || !password) {
    throw new Error('Faltan credenciales: define E2E_EMAIL y E2E_PASSWORD, o CEPI_REVISOR_EMAIL y CEPI_REVISOR_PASSWORD en el .env de la raíz del repo.');
  }
  return { email, password };
}

// ── API ─────────────────────────────────────────────────────────────────────
let sandboxVerified = false;

export async function api(token, method, route, body) {
  const write = method !== 'GET';
  // Guardia dura: ninguna escritura sin la comprobación de sandbox en este proceso.
  if (write && !sandboxVerified && route !== '/api/auth/login') {
    throw new Error(`Escritura bloqueada (${method} ${route}): no se verificó que la org activa sea ${SANDBOX_SLUG}.`);
  }
  const res = await fetch(BASE + route, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch { /* sin cuerpo */ }
  if (!res.ok) {
    const err = new Error(`${method} ${route} → HTTP ${res.status}${json?.error ? `: ${json.error}` : ''}`);
    err.status = res.status;
    throw err;
  }
  return json;
}

export async function loginApi() {
  const { email, password } = credentials();
  const r = await api(null, 'POST', '/api/auth/login', { email, password });
  if (!r?.token) throw new Error('El login no devolvió token.');
  return r.token;
}

export async function whoami(token) {
  const r = await api(token, 'GET', '/api/auth/me');
  return r?.user || null;
}

/** La org activa del usuario y la lista de sus orgs (slugs). */
export function orgInfo(user) {
  const orgs = user?.orgs || [];
  const active = orgs.find((o) => o.id === user?.org_id) || null;
  return { activeSlug: active?.slug || null, activeSandbox: !!active?.sandbox, slugs: orgs.map((o) => o.slug) };
}

/** Lanza si el token no está en la sandbox. Si pasa, habilita las escrituras de este proceso. */
export async function verifySandbox(token) {
  const user = await whoami(token);
  const { activeSlug, slugs } = orgInfo(user);
  if (activeSlug !== SANDBOX_SLUG) {
    sandboxVerified = false;
    throw new Error(
      `ABORTADO POR SEGURIDAD: la organización activa es «${activeSlug || 'ninguna'}», no la sandbox «${SANDBOX_SLUG}». ` +
      'La suite no escribe nada fuera de la sandbox. Usa la cuenta del revisor de tiendas.');
  }
  const others = slugs.filter((s) => s !== SANDBOX_SLUG);
  if (others.length) {
    sandboxVerified = false;
    throw new Error(
      `ABORTADO POR SEGURIDAD: la cuenta pertenece además a ${others.map((s) => `«${s}»`).join(', ')}. ` +
      `Esta suite solo corre con una cuenta que vive únicamente en «${SANDBOX_SLUG}».`);
  }
  sandboxVerified = true;
  return user;
}

const recordData = (r) => ({ ...(r || {}), ...(r?.data || {}) });

// ── paciente de prueba ──────────────────────────────────────────────────────
export async function findOrCreatePatient(token) {
  const p = new URLSearchParams({ type: 'business', entity_id: DEF_PATIENT, q: TEST_PATIENT.cedula, limit: '20' });
  const found = (await api(token, 'GET', `/api/entities?${p}`))?.data || [];
  let rec = found.find((r) => recordData(r).cedula === TEST_PATIENT.cedula)
    || found.find((r) => String(r.title || '').includes(TEST_PATIENT.fullName));
  let created = false;
  if (!rec) {
    const res = await api(token, 'POST', '/api/entities', {
      record_type: 'business',
      entity_id: DEF_PATIENT,
      title: TEST_PATIENT.fullName,
      // Sin telefono/celular ni email: así ningún aviso sale hacia una persona.
      data: { nombre: TEST_PATIENT.nombre, apellidos: TEST_PATIENT.apellidos, cedula: TEST_PATIENT.cedula },
      active: true,
    });
    rec = res?.data || res;
    created = true;
  } else {
    const d = recordData(rec);
    const contact = ['telefono', 'celular', 'email'].filter((k) => d[k]);
    if (contact.length) {
      // Alguien le puso contacto al paciente de prueba: se quita antes de seguir.
      await api(token, 'PUT', `/api/entities/${rec.id}`, {
        record_type: 'business', data: Object.fromEntries(contact.map((k) => [k, null])),
      });
    }
  }
  if (!rec?.id) throw new Error('No se pudo obtener el id del paciente de prueba.');
  return { id: rec.id, created };
}

export async function listEpisodes(token, patientId) {
  const p = new URLSearchParams({
    type: 'business', entity_id: DEF_EPISODE, limit: '100', sort: '-fecha', 'filter[patient_id]': patientId,
  });
  return ((await api(token, 'GET', `/api/entities?${p}`))?.data || []).map((r) => ({ id: r.id, ...recordData(r) }));
}

// ── imágenes de prueba para la galería ──────────────────────────────────────
/** Imágenes SINTÉTICAS (fixtures/): un fondo color piel con una mancha y la leyenda
 *  «IMAGEN SINTÉTICA · E2E · NO ES UN PACIENTE». No son de ninguna persona. */
export const LESION_FIXTURES = ['lesion-sintetica-1.jpg', 'lesion-sintetica-2.jpg']
  .map((f) => path.join(HERE, 'fixtures', f));

/** Cuántas imágenes clínicas tiene el paciente en la galería. */
export async function countPatientImages(token, patientId) {
  const r = await api(token, 'GET', `/api/bot/galeria?limit=60&offset=0&patient_id=${encodeURIComponent(patientId)}`);
  return (r?.data || r?.items || []).length;
}

/**
 * Deja al paciente de prueba con al menos `min` fotos de lesión en su consulta más reciente,
 * por el mismo camino que «Subir foto de lesión» (adjunto + POST /api/bot/imagenes-lesion).
 * Idempotente: si ya las tiene, no sube nada. Solo escribe con la sandbox verificada.
 */
export async function ensureLesionImages(token, patientId, episodeId, min = 2) {
  if (!sandboxVerified) throw new Error('Escritura bloqueada: no se verificó la sandbox.');
  const have = await countPatientImages(token, patientId);
  if (have >= min || !episodeId) return { have, uploaded: 0 };
  const ids = [];
  for (const file of LESION_FIXTURES.slice(0, min - have)) {
    const fd = new FormData();
    fd.append('file', new Blob([fs.readFileSync(file)], { type: 'image/jpeg' }), path.basename(file));
    const res = await fetch(`${BASE}/api/attachments`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: fd });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`POST /api/attachments → HTTP ${res.status}${body?.error ? `: ${body.error}` : ''}`);
    ids.push((Array.isArray(body) ? body[0] : body).id);
  }
  const r = await api(token, 'POST', '/api/bot/imagenes-lesion', { patient_id: patientId, episode_id: episodeId, attachment_ids: ids });
  return { have, uploaded: ids.length, result: r };
}

// ── contexto de la corrida ──────────────────────────────────────────────────
export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
}
export function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
export function readCtx() {
  const ctx = readJson(CTX_PATH);
  if (!ctx) throw new Error('No hay contexto de la corrida: global-setup no terminó.');
  return ctx;
}
/** Anota un evento creado por la suite para cancelarlo al final pase lo que pase. */
export function recordEvent(id) {
  if (!id) return;
  const list = readJson(CREATED_PATH, []);
  if (!list.includes(id)) list.push(id);
  writeJson(CREATED_PATH, list);
}

// ── fechas (zona de la clínica) ─────────────────────────────────────────────
export function todayLocal(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
export function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
/** Día de la semana que viene: 0 = lunes … 6 = domingo. */
export function nextWeekDay(dow) {
  const today = todayLocal();
  const wd = new Date(`${today}T00:00:00Z`).getUTCDay();
  const monday = addDays(today, wd === 0 ? -6 : 1 - wd);
  return addDays(monday, 7 + dow);
}
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
/** Como lo escribe el Calendario: «miércoles 9 de diciembre 2026». */
export function longDate(iso) {
  const [y, m, d] = iso.split('-');
  return `${DIAS[new Date(`${iso}T00:00:00Z`).getUTCDay()]} ${Number(d)} de ${MESES[Number(m) - 1]} ${y}`;
}

// ── limpieza ────────────────────────────────────────────────────────────────
const isE2E = (e) => /E2E/.test(String(e?.title || '')) || /E2E/.test(String(e?.data?.motivo || ''));

/**
 * Cancela los eventos anotados y, por si una corrida anterior se cortó, cualquier evento
 * «E2E» vigente del paciente de prueba; y deja sin prioridad sus consultas. Idempotente.
 * Devuelve un resumen de lo hecho.
 */
export async function cleanup(token, ctx) {
  await verifySandbox(token);
  const done = { cancelled: [], priorityCleared: [], errors: [] };
  const cancel = async (id) => {
    try {
      await api(token, 'POST', `/api/calendar/events/${id}/cancel`, { reason: 'E2E: limpieza automática' });
      done.cancelled.push(id);
    } catch (e) {
      if (e.status !== 404 && e.status !== 409) done.errors.push(String(e.message || e));
    }
  };
  for (const id of readJson(CREATED_PATH, [])) await cancel(id);

  if (ctx?.patientId && ctx?.canReadCalendar) {
    try {
      const from = addDays(todayLocal(), -2);
      const q = new URLSearchParams({ entity_id: ctx.patientId, from, to: addDays(from, 92) });
      const evs = (await api(token, 'GET', `/api/calendar/events?${q}`))?.data || [];
      for (const e of evs) {
        if (e.entity_id === ctx.patientId && e.status !== 'cancelled' && isE2E(e) && !done.cancelled.includes(e.id)) await cancel(e.id);
      }
    } catch (e) { done.errors.push(String(e.message || e)); }
  }

  if (ctx?.patientId) {
    try {
      for (const ep of await listEpisodes(token, ctx.patientId)) {
        if (!ep.prioridad) continue;
        await api(token, 'PUT', `/api/entities/${ep.id}`, { record_type: 'business', data: { prioridad: null } });
        done.priorityCleared.push(ep.id);
      }
    } catch (e) { done.errors.push(String(e.message || e)); }
  }
  writeJson(CREATED_PATH, []);
  return done;
}
