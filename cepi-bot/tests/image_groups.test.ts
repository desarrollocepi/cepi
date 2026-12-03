/**
 * §4.7 (Imágenes Lesión) and §8 (Imágenes Consentimiento) ficha groups.
 *
 * Exercises handleV1Flow's image-group submit path with a fake MCP client.
 * Verifies:
 *   - the new groups appear in FICHA_GROUP_SPEC, in the right position
 *   - §4.7 saves every photo at once as inspeccion_estado 'pendiente', with no
 *     network call (quality review runs later in TodoERP, PAPER §42)
 *   - §8 creates a consent record per image, no inspection
 *   - both write the records directly on submit (no confirmation gate)
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { handleV1Flow, FICHA_GROUPS, createLesionImages } from '../src/flowV1.js';
import { emptySession } from '../src/sessionStore.js';

const CLINICAL_IMAGE_ENTITY_ID = '16000000-0000-0000-0000-000000000000';
const CONSENT_ENTITY_ID = '18000000-0000-0000-0000-000000000000';

/** Fake MCP client — records calls, returns ok for the usual tools. */
function fakeMcp() {
  const calls: Array<{ name: string; args: any }> = [];
  return {
    calls,
    get jwt() { return 'test-jwt'; },
    get apiKey() { return ''; },
    get apiUrl() { return 'http://localhost:3001'; },
    async connect() {},
    async close() {},
    async call(name: string, args: any) {
      calls.push({ name, args });
      if (name === 'entities.create') return { ok: true, data: { id: 'new-id' } };
      if (name === 'entities.update') return { ok: true, data: { id: args.id } };
      if (name === 'entities.get') return { ok: true, data: { id: args.id, data: {} } };
      if (name === 'entities.list') return { ok: true, data: [] };
      return { ok: false, error: `unknown ${name}` };
    },
  } as any;
}

/** A session already inside the ficha flow with patient + episode active. */
function fichaSession() {
  const s: any = { id: 'sess-1', ...emptySession('u1') };
  s.active_patient_id = 'pat-1';
  s.active_episode_id = 'ep-1';
  s.extracted_slots = { mode: 'patient', form_state: { kind: 'ficha' } };
  return s;
}

describe('ficha image groups — spec', () => {
  it('g_4_7 sits right after g_4_6', () => {
    const ids = FICHA_GROUPS.map(g => g.id);
    expect(ids.indexOf('g_4_7')).toBe(ids.indexOf('g_4_6') + 1);
  });
  it('g_8 sits right after g_7; la foto de privacidad (g_8_2) ya no se pide', () => {
    const ids = FICHA_GROUPS.map(g => g.id);
    expect(ids.indexOf('g_8')).toBe(ids.indexOf('g_7') + 1);
    expect(ids).not.toContain('g_8_2');
    expect(FICHA_GROUPS.flatMap(g => g.fields.map(f => f.key))).not.toContain('imagen_privacidad');
  });
  it('g_4_7 has a multiple image_upload field on the episode', () => {
    const g = FICHA_GROUPS.find(x => x.id === 'g_4_7')!;
    expect(g.target).toBe('episode');
    expect(g.fields[0].type).toBe('image_upload');
    expect(g.fields[0].multiple).toBe(true);
  });
  it('g_8 has a single image_upload field on the patient', () => {
    const g = FICHA_GROUPS.find(x => x.id === 'g_8')!;
    expect(g.target).toBe('patient');
    expect(g.fields[0].type).toBe('image_upload');
  });
});

describe('§4.7 Imágenes Lesión submit', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  /** Nada de red: la revisión de calidad corre después, en TodoERP (PAPER §42). */
  function forbidFetch() {
    const fn = vi.fn(async () => { throw new Error('no debería llamar a ningún servicio'); });
    vi.stubGlobal('fetch', fn);
    return fn;
  }

  it('crea un clinical_image por foto al instante, pendiente de revisión y no privada', async () => {
    const fetchFn = forbidFetch();
    const mcp = fakeMcp();
    const session = fichaSession();
    const res = await handleV1Flow({
      session, message: '', mcp,
      formSubmission: {
        form_id: 'ficha_grp_g_4_7',
        data: {
          imagenes_lesion:
            'aaaaaaaa-0000-0000-0000-000000000001,aaaaaaaa-0000-0000-0000-000000000002',
        },
      },
    });
    expect(res).not.toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
    // Written directly on submit — no confirmation gate.
    expect(session.pending_action).toBeNull();
    const creates = mcp.calls.filter((c: any) => c.name === 'entities.create');
    expect(creates.length).toBe(2);
    for (const c of creates) {
      expect(c.args.entity_id).toBe(CLINICAL_IMAGE_ENTITY_ID);
      expect(c.args.data).toMatchObject({
        embedding_status: 'pending', inspeccion_estado: 'pendiente', privada: false,
        field_key: 'lesion', consentimiento_uso_imagen: true,
        '12000000-0000-0000-0000-000000000000:episode_id': 'ep-1',
        '11000000-0000-0000-0000-000000000000:patient_id': 'pat-1',
      });
    }
    expect(creates.map((c: any) => c.args.data.attachment_id)).toEqual([
      'aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000002',
    ]);
    expect(res!.text).toMatch(/Registré 2 foto\(s\) de la lesión/);
    expect(res!.text).toMatch(/revisión de calidad corre en segundo plano/);
  });

  it('createLesionImages (botón de Imágenes) usa los mismos datos, sin sesión ni red', async () => {
    const fetchFn = forbidFetch();
    const mcp = fakeMcp();
    const r = await createLesionImages(mcp, {
      patientId: 'pat-7', episodeId: 'ep-7',
      attachmentIds: ['cccccccc-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-000000000002'],
    });
    expect(fetchFn).not.toHaveBeenCalled();
    expect(r.created).toBe(2);
    expect(r.ids).toEqual(['new-id', 'new-id']);
    expect(r.notes).toEqual(['2 fotos guardadas; la revisión de calidad corre en segundo plano.']);
    const creates = mcp.calls.filter((c: any) => c.name === 'entities.create');
    expect(creates).toHaveLength(2);
    expect(creates[0].args.data).toMatchObject({
      '12000000-0000-0000-0000-000000000000:episode_id': 'ep-7',
      '11000000-0000-0000-0000-000000000000:patient_id': 'pat-7',
      attachment_id: 'cccccccc-0000-0000-0000-000000000001',
      imagen: 'cccccccc-0000-0000-0000-000000000001',
      field_key: 'lesion', embedding_status: 'pending', inspeccion_estado: 'pendiente', privada: false,
    });
  });

  it('createLesionImages: una sola foto → «Foto guardada…»', async () => {
    forbidFetch();
    const r = await createLesionImages(fakeMcp(), { patientId: 'p', episodeId: 'e', attachmentIds: ['dddddddd-0000-0000-0000-000000000009'] });
    expect(r.created).toBe(1);
    expect(r.notes).toEqual(['Foto guardada; la revisión de calidad corre en segundo plano.']);
  });

  it('createLesionImages: un error de escritura se reporta y no cuenta', async () => {
    forbidFetch();
    const mcp = fakeMcp();
    const orig = mcp.call.bind(mcp);
    mcp.call = async (name: string, args: any) =>
      name === 'entities.create' ? { ok: false, error: 'falló' } : orig(name, args);
    const r = await createLesionImages(mcp, { patientId: 'p', episodeId: 'e', attachmentIds: ['eeeeeeee-0000-0000-0000-000000000001'] });
    expect(r.created).toBe(0);
    expect(r.errors).toEqual(['falló']);
  });
});

describe('§8 Imágenes Consentimiento submit', () => {
  it('creates a consent record linked to the patient, no inspection', async () => {
    const mcp = fakeMcp();
    const session = fichaSession();
    const res = await handleV1Flow({
      session, message: '', mcp,
      formSubmission: {
        form_id: 'ficha_grp_g_8',
        data: { imagen_consentimiento: 'dddddddd-0000-0000-0000-000000000001' },
      },
    });
    expect(res).not.toBeNull();
    // Written directly on submit — no confirmation gate.
    expect(session.pending_action).toBeNull();
    const creates = mcp.calls.filter((c: any) => c.name === 'entities.create');
    expect(creates.length).toBe(1);
    expect(creates[0].args.entity_id).toBe(CONSENT_ENTITY_ID);
    expect(creates[0].args.data.tipo).toBe('informado');
    expect(creates[0].args.data['11000000-0000-0000-0000-000000000000:patient_id']).toBe('pat-1');
    // La foto va en attachment_id: `documento` (tipo attachment) no tiene columna.
    expect(creates[0].args.data.attachment_id).toBe('dddddddd-0000-0000-0000-000000000001');
    expect(res!.text).toMatch(/consentimiento informado/);
  });

  it('un envío viejo de g_8_2 ya no crea el consentimiento de privacidad', async () => {
    const mcp = fakeMcp();
    const session = fichaSession();
    await handleV1Flow({
      session, message: '', mcp,
      formSubmission: {
        form_id: 'ficha_grp_g_8_2',
        data: { imagen_privacidad: 'eeeeeeee-0000-0000-0000-000000000001' },
      },
    });
    const creates = mcp.calls.filter((c: any) => c.name === 'entities.create');
    expect(creates).toEqual([]);
  });

  it('rejects an empty submission', async () => {
    const mcp = fakeMcp();
    const session = fichaSession();
    const res = await handleV1Flow({
      session, message: '', mcp,
      formSubmission: { form_id: 'ficha_grp_g_8', data: {} },
    });
    expect(session.pending_action).toBeNull();
    expect(res!.text).toMatch(/ninguna imagen/i);
  });
});
