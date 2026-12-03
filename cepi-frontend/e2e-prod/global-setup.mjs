/**
 * Antes de todo: login por API, guardia de sandbox (aborta la corrida si la org activa no es
 * `cepi-testing`), paciente de prueba y colega de la sandbox. Deja la sesión en .auth/.
 */
import fs from 'node:fs';
import {
  ensureLesionImages,
  BASE, SANDBOX_SLUG, AUTH_DIR, STATE_PATH, CTX_PATH, CREATED_PATH, TEST_PATIENT,
  loginApi, verifySandbox, findOrCreatePatient, listEpisodes, api, writeJson, readJson,
} from './lib.mjs';

export default async function globalSetup() {
  fs.mkdirSync(AUTH_DIR, { recursive: true });
  const token = await loginApi();
  // Lanza (y la corrida no arranca) si la org activa no es la sandbox.
  const user = await verifySandbox(token);
  const perms = user.permissions || [];
  const has = (p) => perms.includes(p) || perms.includes('*:*:*:*');

  const patient = await findOrCreatePatient(token);
  const episodes = await listEpisodes(token, patient.id);

  // Galería (test 09): el paciente de prueba siempre tiene al menos 2 fotos sintéticas.
  if (episodes.length) {
    try {
      const img = await ensureLesionImages(token, patient.id, episodes[0].id, 2);
      console.log(`[e2e-prod] imágenes de prueba: ${img.have} ya estaban, ${img.uploaded} subidas`);
    } catch (e) {
      console.log(`[e2e-prod] no se pudieron dejar imágenes de prueba: ${e.message}`);
    }
  }

  // El colega: otro miembro del grupo virtual «todos» de la sandbox (el primero que no sea yo).
  let colleague = null;
  try {
    const members = (await api(token, 'GET', '/api/groups/todos/members'))?.data || [];
    const other = members.find((m) => m.user_id && m.user_id !== user.id);
    if (other) colleague = { id: other.user_id, name: other.name || other.email };
  } catch { /* sin groups:read: la cirugía va solo con el revisor */ }

  writeJson(STATE_PATH, {
    cookies: [],
    origins: [{ origin: new URL(BASE).origin, localStorage: [{ name: 'cepi.jwt', value: token }] }],
  });
  writeJson(CTX_PATH, {
    base: BASE,
    token,
    runId: Date.now().toString(36),
    me: { id: user.id, name: user.name || user.email, role: user.role },
    patientId: patient.id,
    patientCreated: patient.created,
    episodesAtStart: episodes.length,
    colleague,
    canWriteCalendar: has('calendar:write'),
    canReadCalendar: has('calendar:read') || has('calendar:write'),
    canManageShifts: has('groups:manage_shifts'),
    canEditEpisodes: ['entity:edit', `entity:12000000-0000-0000-0000-000000000000:record:edit_all`,
      `entity:12000000-0000-0000-0000-000000000000:record:edit_own`].some(has),
  });
  if (!readJson(CREATED_PATH)) writeJson(CREATED_PATH, []);

  console.log(`[e2e-prod] ${BASE} · org activa ${SANDBOX_SLUG} (sandbox) · rol ${user.role}`);
  console.log(`[e2e-prod] paciente «${TEST_PATIENT.fullName}» ${patient.created ? 'creado' : 'reutilizado'} · ${episodes.length} consulta(s)`);
  console.log(`[e2e-prod] colega de la sandbox: ${colleague ? colleague.name : 'ninguno (la cirugía va solo con el revisor)'}`);
}
