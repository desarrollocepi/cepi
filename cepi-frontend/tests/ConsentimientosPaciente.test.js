import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { mount, flushPromises } from '@vue/test-utils';

vi.mock('../src/api.js', () => ({
  listarConsentimientos: vi.fn(),
  guardarConsentimientos: vi.fn(),
  uploadAttachment: vi.fn(),
  fetchAttachmentObjectUrl: vi.fn(),
  obtenerEntidad: vi.fn(),
  guardarFichaCompleta: vi.fn(),
}));
import * as api from '../src/api.js';
import ConsentimientosPaciente from '../src/components/ConsentimientosPaciente.vue';
import VisorFormato from '../src/components/VisorFormato.vue';

const montar = () => mount(ConsentimientosPaciente, {
  props: { patientId: 'p1' },
  global: { stubs: { VisorImagen: true } },
});
const caja = (w, tipo) => w.find(`[data-tipo="${tipo}"]`);

beforeEach(() => {
  vi.clearAllMocks();
  api.fetchAttachmentObjectUrl.mockImplementation(async (u) => `blob:${u}`);
  api.obtenerEntidad.mockImplementation(async (id) => (id === 'p1'
    ? { id: 'p1', nombre: 'Ana', apellidos: 'Pérez Lema', cedula: '1712345678', fecha_nac: '1990-05-02' }
    : { id, ficha_num: 'A-102', diagnostico: 'Psoriasis', fecha: '2026-11-20' }));
});

describe('ConsentimientosPaciente (PAPER §31)', () => {
  it('muestra solo el consentimiento informado, con quién lo firma', async () => {
    api.listarConsentimientos.mockResolvedValue({
      ok: true,
      informado: [{ id: 'c1', attachment_id: 'a1', fecha: '2026-11-09' }],
      privacidad_datos: [{ id: 'c2', attachment_id: 'a2', fecha: '2026-11-09' }],
    });
    const w = montar();
    await flushPromises();
    expect(api.listarConsentimientos).toHaveBeenCalledWith('p1');
    expect(caja(w, 'informado').text()).toContain('Consentimiento informado');
    expect(caja(w, 'informado').text()).toContain('Lo firma el paciente');
    expect(caja(w, 'informado').find('img').attributes('src')).toBe('blob:/api/attachments/a1/file');
    expect(caja(w, 'informado').find('input[type=file]').attributes('disabled')).toBeUndefined();
  });

  it('la foto de «Privacidad de los datos» ya no se pide ni se muestra (2026-12-03)', async () => {
    api.listarConsentimientos.mockResolvedValue({
      informado: [],
      privacidad_datos: [{ id: 'c2', attachment_id: 'a2', fecha: '2026-11-09' }],
    });
    const w = montar();
    await flushPromises();
    expect(caja(w, 'privacidad_datos').exists()).toBe(false);
    expect(w.text()).not.toContain('Privacidad');
    expect(w.findAll('input[type=file]')).toHaveLength(1);
    // Sus registros viejos no se bajan.
    expect(api.fetchAttachmentObjectUrl).not.toHaveBeenCalledWith('/api/attachments/a2/file');
  });

  it('un registro viejo sin foto se ve deshabilitado con el motivo', async () => {
    api.listarConsentimientos.mockResolvedValue({ informado: [{ id: 'c0', attachment_id: null, fecha: '2026-10-01' }] });
    const w = montar();
    await flushPromises();
    const b = caja(w, 'informado').find('.cons-foto');
    expect(b.attributes('disabled')).toBeDefined();
    expect(b.attributes('title')).toContain('sin foto');
  });

  it('subir una foto la guarda como informado y recarga', async () => {
    api.listarConsentimientos.mockResolvedValue({ informado: [] });
    api.uploadAttachment.mockResolvedValue({ id: 'att-9' });
    api.guardarConsentimientos.mockResolvedValue({ ok: true, ids: ['c9'] });
    const w = montar();
    await flushPromises();
    const input = caja(w, 'informado').find('input[type=file]');
    const file = new File(['x'], 'firma.jpg', { type: 'image/jpeg' });
    Object.defineProperty(input.element, 'files', { value: [file] });
    await input.trigger('change');
    await flushPromises();
    expect(api.uploadAttachment).toHaveBeenCalledWith(file);
    expect(api.guardarConsentimientos).toHaveBeenCalledWith({ patientId: 'p1', tipo: 'informado', attachmentIds: ['att-9'] });
    expect(api.listarConsentimientos).toHaveBeenCalledTimes(2);
    expect(caja(w, 'informado').text()).toContain('Foto guardada');
  });

  it('si falla la carga lo dice y deja reintentar', async () => {
    api.listarConsentimientos.mockRejectedValue(new Error('HTTP 500'));
    const w = montar();
    await flushPromises();
    expect(w.text()).toContain('No se pudieron cargar los consentimientos: HTTP 500');
    expect(caja(w, 'informado').find('input[type=file]').attributes('disabled')).toBeDefined();
  });
});

describe('Consentimiento para imprimir (PAPER §31, 2026-12-03)', () => {
  afterEach(() => { vi.useRealTimers(); });
  const boton = (w) => caja(w, 'informado').find('.cons-imprimir-btn');

  it('el botón está siempre, deshabilitado con el motivo mientras cargan los datos del paciente', async () => {
    api.listarConsentimientos.mockResolvedValue({ informado: [] });
    let soltar;
    api.obtenerEntidad.mockImplementation(() => new Promise((r) => { soltar = r; }));
    const w = montar();
    await flushPromises();
    expect(boton(w).text()).toContain('📄 Consentimiento para imprimir');
    expect(boton(w).attributes('disabled')).toBeDefined();
    expect(boton(w).attributes('title')).toBe('Espera a que carguen los datos del paciente');
    expect(caja(w, 'informado').text()).toContain('Imprímelo, hazlo firmar, entrega una copia al paciente y sube la foto del firmado aquí abajo.');
    soltar({ id: 'p1', nombre: 'Ana' });
    await flushPromises();
    expect(boton(w).attributes('disabled')).toBeUndefined();
  });

  it('si no se pueden leer los datos del paciente sigue deshabilitado y dice por qué', async () => {
    api.listarConsentimientos.mockResolvedValue({ informado: [] });
    api.obtenerEntidad.mockRejectedValue(new Error('HTTP 403'));
    const w = montar();
    await flushPromises();
    expect(boton(w).attributes('disabled')).toBeDefined();
    expect(boton(w).attributes('title')).toContain('HTTP 403');
  });

  it('abre consentimiento.html en el visor relleno con nombre, cédula, fecha de Ecuador y médico', async () => {
    // 03:00 UTC del 4 de diciembre = 22:00 del 3 en Ecuador: la hoja va con la fecha de aquí.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-04T03:00:00Z'));
    api.listarConsentimientos.mockResolvedValue({ informado: [] });
    const w = mount(ConsentimientosPaciente, {
      props: { patientId: 'p1', episodeId: 'e1', user: { id: 'u1', name: 'Dra. Carla Mena' } },
      global: { stubs: { VisorImagen: true } },
    });
    await flushPromises();
    expect(w.findComponent(VisorFormato).exists()).toBe(false);
    await boton(w).trigger('click');
    const visor = w.findComponent(VisorFormato);
    expect(visor.props()).toMatchObject({
      src: '/consentimiento.html', patientId: 'p1', episodeId: 'e1',
      extra: { fecha_hoy: '2026-12-03', medico_explica: 'Dra. Carla Mena' },
    });
    // El visor rellena el documento: paciente + consulta + el contexto.
    const win = { datos: null, fillFicha(d) { win.datos = { ...d }; }, document: { addEventListener() {} } };
    Object.defineProperty(visor.find('iframe').element, 'contentWindow', { value: win, configurable: true });
    await visor.find('iframe').trigger('load');
    await flushPromises();
    expect(win.datos).toMatchObject({
      nombre: 'Ana Pérez Lema', cedula: '1712345678', ficha_num: 'A-102',
      fecha_hoy: '2026-12-03', medico_explica: 'Dra. Carla Mena',
    });
    // No es un formato que se guarde: el botón lo dice.
    const guardar = visor.find('.visor-btn--guardar');
    expect(guardar.attributes('disabled')).toBeDefined();
    expect(guardar.attributes('title')).toContain('se imprime y se firma a mano');
    await w.find('.cons-modal-cerrar').trigger('click');
    expect(w.findComponent(VisorFormato).exists()).toBe(false);
  });
});

describe('public/consentimiento.html — relleno de la hoja', () => {
  function cargarHoja() {
    const html = readFileSync(resolve(process.cwd(), 'public/consentimiento.html'), 'utf8');
    const body = html.slice(html.indexOf('<body>') + 6, html.indexOf('<script>'));
    const script = html.slice(html.indexOf('<script>') + 8, html.lastIndexOf('</script>'));
    document.body.innerHTML = body;
    new Function(script)();
    const campo = (n) => document.getElementById('consentimiento').elements[n].value;
    return { campo };
  }
  afterEach(() => { document.body.innerHTML = ''; vi.useRealTimers(); });

  it('reproduce el texto del formato con sus firmas', () => {
    cargarHoja();
    const t = document.body.textContent;
    expect(t).toContain('Consentimiento informado para teledermatología');
    expect(t).toContain('Parroquias orientales de Quito · Sede operativa en Puembo');
    expect(t).toContain('Autorizo la interconsulta a distancia mediante CEPI Teledermatología.');
    expect(t).toContain('Firma o huella del paciente o representante');
    expect(t).toContain('Firma del médico responsable');
    expect(typeof window.readFicha).toBe('undefined');   // no se guarda: se imprime
  });

  it('rellena lo que tiene dato y deja en blanco lo que se escribe a mano', () => {
    const { campo } = cargarHoja();
    window.fillFicha({ nombre: 'Ana Pérez', cedula: '1712345678', ficha_num: 'A-102', fecha_hoy: '2026-12-03', medico_explica: 'Dra. Carla Mena', fecha: '2026-11-20' });
    expect(campo('nombre')).toBe('Ana Pérez');
    expect(campo('cedula')).toBe('1712345678');
    expect(campo('codigo_atencion')).toBe('A-102');
    expect([campo('fecha_dia'), campo('fecha_mes'), campo('fecha_anio')]).toEqual(['03', '12', '2026']);
    expect(campo('medico_explica')).toBe('Dra. Carla Mena');
    for (const n of ['centro', 'representante', 'documento_vinculo', 'medico_responsable', 'responsable_datos', 'contacto_privacidad']) {
      expect(campo(n)).toBe('');
    }
    // Rellenar de nuevo no deja restos del anterior.
    window.fillFicha({ nombre: 'Otro' });
    expect(campo('cedula')).toBe('');
  });

  it('sin fecha usa la de hoy en Ecuador', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-04T03:00:00Z'));
    cargarHoja();
    expect(window.consentValues({})).toMatchObject({ fecha_dia: '03', fecha_mes: '12', fecha_anio: '2026' });
  });
});
