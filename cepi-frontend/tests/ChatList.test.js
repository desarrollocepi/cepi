import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';

vi.mock('../src/api.js', () => ({
  listPatients: vi.fn(),
  createPatient: vi.fn(),
  getReviewQueue: vi.fn(),
  getPatientAssignments: vi.fn(),
  eliminarPaciente: vi.fn(),
  listarPacientesArchivados: vi.fn(),
  restaurarPaciente: vi.fn(),
  getUnread: vi.fn(),
}));
import * as api from '../src/api.js';
import ChatList from '../src/components/ChatList.vue';

const DEF_PACIENTE = '11000000-0000-0000-0000-000000000000';
const paciente = (id, nombre, apellidos, cedula) => ({ id, data: { nombre, apellidos, cedula } });
const PACIENTES = [
  paciente('p1', 'Ana', 'Cerrada', '0101'),
  paciente('p2', 'José', 'Curso', '0202'),
  paciente('p3', 'Luis', 'Sinconsulta', '0303'),
  paciente('p4', 'Marta', 'Derivada', '0404'),
  paciente('p5', 'Raúl', 'Curso', '0505'),
  paciente('p6', 'Eva', 'Rara', '0606'),
];
const ASIGNACIONES = {
  p1: { estado: 'cerrado' },
  p2: { estado: 'en_curso', assignee_name: 'Dra. Uno', source: 'creador' },
  // La única con fecha: va arriba (PAPER §45).
  p4: { estado: 'derivada', fecha: '2026-12-13', assignee_name: 'Dr. Dos', source: 'derivado', derivados: [{ name: 'Dr. Dos' }, { name: 'Dra. Tres' }, { name: 'Dr. Cuatro' }] },
  p5: { estado: 'en_curso' },
  p6: { estado: 'estado_que_no_existe' },
};

// `mine` por defecto: todos los pacientes, para que las pruebas de estado no dependan del
// alcance (que por defecto es «Mis pacientes», PAPER §39).
function preparar({ cola = {}, asignaciones = ASIGNACIONES, pacientes = PACIENTES, mine = pacientes.map((p) => p.id), sinLeer = {} } = {}) {
  api.getUnread.mockResolvedValue(sinLeer);
  api.listPatients.mockResolvedValue({ data: pacientes });
  api.getReviewQueue.mockResolvedValue({ by_patient: cola });
  api.getPatientAssignments.mockResolvedValue({ assignments: asignaciones, mine });
}
async function montar(props = {}) {
  const w = mount(ChatList, { props });
  await flushPromises();
  return w;
}
const nombres = (w) => w.findAll('.row .name').map((n) => n.text());
const filtro = (w, texto) => w.findAll('.filtro').find((b) => b.text().startsWith(texto));

beforeEach(() => { vi.useFakeTimers(); preparar(); });
afterEach(() => { vi.useRealTimers(); });

describe('ChatList — «Mis pacientes» (PAPER §39)', () => {
  const alcance = (w, texto) => w.findAll('.alcance').find((b) => b.text().includes(texto));

  it('por defecto muestra solo los míos; «Todos» muestra la org entera', async () => {
    preparar({ mine: ['p2', 'p4'] });
    const w = await montar();
    expect(alcance(w, 'Mis pacientes').attributes('aria-pressed')).toBe('true');
    expect(alcance(w, 'Mis pacientes').text()).toBe('👤 Mis pacientes · 2');
    expect(alcance(w, 'Todos').text()).toBe('Todos · 6');
    expect(nombres(w)).toEqual(['Marta Derivada', 'José Curso']);
    await alcance(w, 'Todos').trigger('click');
    expect(nombres(w)).toHaveLength(5);
  });

  it('las cuentas de estado son dentro del alcance y los filtros se combinan', async () => {
    preparar({ mine: ['p2', 'p4'] });
    const w = await montar();
    expect(filtro(w, 'Cualquier estado').text()).toBe('Cualquier estado · 2');
    expect(filtro(w, 'En curso').text()).toBe('En curso · 1');
    await filtro(w, 'En curso').trigger('click');
    expect(nombres(w)).toEqual(['José Curso']);
    await alcance(w, 'Todos').trigger('click');
    expect(filtro(w, 'En curso').text()).toBe('En curso · 2');
    expect(nombres(w)).toEqual(['José Curso', 'Raúl Curso']);
  });

  it('buscando, encuentra también a los que no son míos', async () => {
    preparar({ mine: ['p2'] });
    const w = await montar();
    await w.find('.search').setValue('Raúl');
    expect(nombres(w)).toEqual(['Raúl Curso']);
  });

  it('sin pacientes míos lo dice y apunta a «Todos»', async () => {
    preparar({ mine: [] });
    const w = await montar();
    expect(alcance(w, 'Mis pacientes').text()).toBe('👤 Mis pacientes · 0');
    expect(w.find('.empty').text()).toBe('Todavía no tienes pacientes a tu cargo. Mira «Todos».');
  });
});

describe('ChatList — estado de la ficha', () => {
  it('sin respuesta primero, la consulta más nueva arriba; después respondidas y sin consulta (PAPER §45)', async () => {
    preparar({ asignaciones: {
      p1: { estado: 'respondida', fecha: '2026-12-13' },
      p2: { estado: 'en_curso', fecha: '2026-12-01' },
      p4: { estado: 'derivada', fecha: '2026-12-13', created_at: '2026-12-13T14:00:00.000Z' },
      p5: { estado: 'en_curso', fecha: '2026-12-13', created_at: '2026-12-13T15:00:00.000Z' },
      p6: { estado: 'respondida', fecha: '2026-11-02' },
    } });
    const w = await montar();
    expect(nombres(w)).toEqual(['Raúl Curso', 'Marta Derivada', 'José Curso', 'Ana Cerrada', 'Eva Rara', 'Luis Sinconsulta']);
  });

  it('la fila muestra la fecha de la consulta, también sin responsable; sin consulta no hay fecha', async () => {
    vi.setSystemTime(new Date(2026, 11, 13, 12));
    preparar({ asignaciones: { ...ASIGNACIONES,
      p4: { ...ASIGNACIONES.p4, fecha: '2026-12-13' }, p5: { estado: 'en_curso', fecha: '2025-07-05' } } });
    const w = await montar();
    const fecha = (n) => w.findAll('.row').find((r) => r.text().includes(n)).find('[data-test="fecha"]');
    expect(fecha('Marta').text()).toBe('13 dic');
    expect(fecha('Raúl').text()).toBe('05 jul 2025');
    expect(fecha('Luis').exists()).toBe(false);
  });

  it('la cerrada sale de la lista: solo con el filtro «Cerrada» o buscándola (PAPER §43.5)', async () => {
    const w = await montar();
    expect(nombres(w)).not.toContain('Ana Cerrada');
    expect(filtro(w, 'Cerrada').text()).toBe('Cerrada · 1');
    await filtro(w, 'Cerrada').trigger('click');
    expect(nombres(w)).toEqual(['Ana Cerrada']);
    await filtro(w, 'Cerrada').trigger('click');
    await w.find('.search').setValue('ana');
    expect(nombres(w)).toEqual(['Ana Cerrada']);
  });

  it('respondida NO sale de la lista (responder no archiva, PAPER §43.5)', async () => {
    preparar({ asignaciones: { ...ASIGNACIONES, p5: { estado: 'respondida' } } });
    const w = await montar();
    expect(nombres(w)).toContain('Raúl Curso');
  });

  it('cada fila lleva su LED con el color y la etiqueta; "sin consulta" va hueco', async () => {
    const w = await montar();
    const leds = w.findAll('.row .led');
    expect(leds).toHaveLength(5);
    expect(leds[0].attributes('title')).toMatch(/^Ficha: Derivada — /);
    expect(leds[0].attributes('style')).toContain('#F59E0B');
    expect(leds[0].classes()).not.toContain('hueco');
    expect(leds[3].attributes('title')).toMatch(/^Ficha: Otro estado — /);
    expect(leds[4].attributes('aria-label')).toBe('Ficha: Sin consulta. Ver seguimiento');
    expect(leds[4].classes()).toContain('hueco');
  });

  it('lo derivado a mí ("revisar") va primero', async () => {
    preparar({ cola: {
      p5: { pending: 1, earliest_due: '2026-10-09T00:00:00Z' },
      p1: { pending: 2, earliest_due: '2026-10-01T00:00:00Z' },
    } });
    const w = await montar();
    // p1 está cerrada: no sale aunque tenga revisión
    // (cerrar apaga las revisiones; esto es un dato inconsistente a propósito).
    expect(nombres(w)).toEqual(['Raúl Curso', 'Marta Derivada', 'José Curso', 'Eva Rara', 'Luis Sinconsulta']);
    expect(w.findAll('.row.to-review')).toHaveLength(1);
    expect(w.find('.rev-badge').attributes('title')).toContain('1 pendiente(s)');
  });

  it('los filtros muestran el conteo y los vacíos quedan deshabilitados, no ocultos', async () => {
    const w = await montar();
    expect(w.findAll('.filtro')).toHaveLength(13);   // Cualquier estado + Sin leer + los 11 estados, siempre
    expect(filtro(w, 'Cualquier estado').text()).toBe('Cualquier estado · 6');
    expect(filtro(w, 'En curso').text()).toBe('En curso · 2');
    expect(filtro(w, 'En curso').element.disabled).toBe(false);
    expect(filtro(w, 'Respondida').text()).toBe('Respondida · 0');
    expect(filtro(w, 'Respondida').element.disabled).toBe(true);
    expect(filtro(w, 'Respondida').attributes('title')).toContain('Ningún paciente');
  });

  it('elegir un estado filtra; tocarlo de nuevo lo suelta', async () => {
    const w = await montar();
    await filtro(w, 'En curso').trigger('click');
    expect(nombres(w)).toEqual(['José Curso', 'Raúl Curso']);
    expect(filtro(w, 'En curso').attributes('aria-pressed')).toBe('true');
    expect(filtro(w, 'Cualquier estado').attributes('aria-pressed')).toBe('false');
    await filtro(w, 'En curso').trigger('click');
    expect(nombres(w)).toHaveLength(5);
  });

  it('el filtro se combina con la búsqueda', async () => {
    const w = await montar();
    await filtro(w, 'En curso').trigger('click');
    await w.find('.search').setValue('raul');
    expect(nombres(w)).toEqual(['Raúl Curso']);
  });

  it('un estado elegido que se queda sin pacientes sigue habilitado para poder soltarlo', async () => {
    const w = await montar();
    await filtro(w, 'Derivada').trigger('click');
    preparar({ asignaciones: { ...ASIGNACIONES, p4: { estado: 'cerrado' } } });
    await vi.advanceTimersByTimeAsync(20000);
    await flushPromises();
    expect(nombres(w)).toEqual([]);
    expect(filtro(w, 'Derivada').element.disabled).toBe(false);
    expect(w.find('.empty').text()).toContain('Ningún paciente en «Derivada»');
  });
});

describe('ChatList — búsqueda', () => {
  it('ignora tildes y mayúsculas', async () => {
    const w = await montar();
    await w.find('.search').setValue('JOSE');
    expect(nombres(w)).toEqual(['José Curso']);
  });
  it('busca por cédula', async () => {
    const w = await montar();
    await w.find('.search').setValue('0404');
    expect(nombres(w)).toEqual(['Marta Derivada']);
  });
  it('sin resultados lo dice', async () => {
    const w = await montar();
    await w.find('.search').setValue('zzzz');
    expect(w.find('.empty').text()).toBe('Sin coincidencias');
  });
});

describe('ChatList — carga', () => {
  it('"Cargando pacientes…" hasta que llega la lista, y los filtros deshabilitados', async () => {
    let soltar;
    api.listPatients.mockReturnValue(new Promise((r) => { soltar = r; }));
    const w = mount(ChatList);
    await flushPromises();
    expect(w.find('.empty').text()).toBe('Cargando pacientes…');
    expect(w.findAll('.filtro').every((b) => b.element.disabled)).toBe(true);
    soltar({ data: [] });
    await flushPromises();
    expect(w.find('.empty').text()).toBe('No hay pacientes');
  });

  it('pide pacientes, cola y asignaciones a la vez', async () => {
    api.listPatients.mockReturnValue(new Promise(() => {}));
    mount(ChatList);
    await flushPromises();
    expect(api.getReviewQueue).toHaveBeenCalledTimes(1);
    expect(api.getPatientAssignments).toHaveBeenCalledTimes(1);
  });

  it('si falla la lista muestra el error con Reintentar, y reintentar la trae', async () => {
    api.listPatients.mockRejectedValueOnce(new Error('HTTP 503'));
    const w = await montar();
    expect(w.find('.error').text()).toContain('HTTP 503');
    preparar();
    await w.find('.reintentar').trigger('click');
    await flushPromises();
    expect(w.find('.error').exists()).toBe(false);
    expect(nombres(w)).toHaveLength(5);
  });

  it('un fallo de los accesorios no borra lo que ya había', async () => {
    preparar({ cola: { p2: { pending: 1 } } });
    const w = await montar();
    api.getReviewQueue.mockRejectedValue(new Error('x'));
    api.getPatientAssignments.mockRejectedValue(new Error('x'));
    await vi.advanceTimersByTimeAsync(20000);
    await flushPromises();
    expect(w.findAll('.row.to-review')).toHaveLength(1);
    expect(nombres(w).slice(0, 2)).toEqual(['José Curso', 'Marta Derivada']);
  });

  it('refresca cada 20 s y deja de hacerlo al desmontarse', async () => {
    const w = await montar();
    expect(api.listPatients).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(20000);
    expect(api.listPatients).toHaveBeenCalledTimes(2);
    w.unmount();
    await vi.advanceTimersByTimeAsync(60000);
    expect(api.listPatients).toHaveBeenCalledTimes(2);
  });

  it('un fallo del refresco silencioso no pisa la lista ni muestra error', async () => {
    const w = await montar();
    api.listPatients.mockRejectedValue(new Error('sin red'));
    await vi.advanceTimersByTimeAsync(20000);
    await flushPromises();
    expect(w.find('.error').exists()).toBe(false);
    expect(nombres(w)).toHaveLength(5);
  });
});

describe('ChatList — filas y acciones', () => {
  it('"a cargo": con varias derivaciones nombra dos y resume el resto', async () => {
    const w = await montar();
    const acargo = w.findAll('.row')[0].find('.acargo');
    expect(acargo.text()).toContain('Dr. Dos, Dra. Tres +1');
    expect(acargo.find('span:last-child').attributes('title')).toContain('derivado a Dr. Dos, Dra. Tres, Dr. Cuatro');
  });

  it('elegir una fila emite select con el paciente', async () => {
    const w = await montar();
    await w.findAll('.row')[1].trigger('click');
    expect(w.emitted('select')[0][0].id).toBe('p2');
  });

  it('marca la fila activa', async () => {
    const w = await montar({ activeId: 'p4' });
    expect(w.findAll('.row')[0].classes()).toContain('active');
  });

  const abrirMenu = async (w, i = 0) => { await w.findAll('.acciones')[i].trigger('click'); };
  const item = (w, texto) => w.findAll('.menu button').find((b) => b.text().includes(texto));

  it('cada fila tiene su botón de acciones, para cualquier usuario; abre un menú sin abrir al paciente', async () => {
    const w = await montar({ user: { permissions: [] } });
    expect(w.findAll('.acciones')).toHaveLength(5);
    expect(w.find('.menu').exists()).toBe(false);
    await abrirMenu(w);
    expect(w.find('.menu').attributes('aria-label')).toBe('Acciones de Marta Derivada');
    expect(w.findAll('.acciones')[0].attributes('aria-expanded')).toBe('true');
    expect(w.emitted('select')).toBeUndefined();
    await abrirMenu(w);   // tocar otra vez lo cierra
    expect(w.find('.menu').exists()).toBe(false);
  });

  it('el menú se cierra con Escape y al tocar fuera', async () => {
    const w = await montar();
    await abrirMenu(w);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await flushPromises();
    expect(w.find('.menu').exists()).toBe(false);
    await abrirMenu(w);
    document.dispatchEvent(new MouseEvent('click'));
    await flushPromises();
    expect(w.find('.menu').exists()).toBe(false);
    w.unmount();
  });

  it('abrir chat, ficha o imágenes selecciona al paciente con su sección', async () => {
    const w = await montar();
    for (const [texto, seccion] of [['Abrir el chat', 'chat'], ['Ver la ficha', 'ficha'], ['Ver las imágenes', 'imagenes']]) {
      await abrirMenu(w, 1);
      await item(w, texto).trigger('click');
      const ultimo = w.emitted('select').at(-1);
      expect(ultimo[0].id).toBe('p2');
      expect(ultimo[1]).toBe(seccion);
      expect(w.find('.menu').exists()).toBe(false);
    }
  });

  it('copiar la cédula la deja en el portapapeles y lo avisa; sin cédula va deshabilitado con su motivo', async () => {
    const writeText = vi.fn().mockResolvedValue();
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    preparar({ pacientes: [paciente('p2', 'José', 'Curso', '0202'), paciente('p9', 'Sin', 'Cedula', '')] });
    const w = await montar();
    await abrirMenu(w, 0);
    await item(w, 'Copiar la cédula').trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith('0202');
    expect(w.find('.aviso').text()).toBe('Cédula de José Curso copiada');
    await abrirMenu(w, 1);
    expect(item(w, 'Copiar la cédula').element.disabled).toBe(true);
    expect(item(w, 'Copiar la cédula').attributes('title')).toBe('Este paciente no tiene cédula registrada');
    vi.unstubAllGlobals();
  });

  it('archivar solo lo ve quien tiene el permiso (excepción de "nunca ocultes un botón")', async () => {
    const con = async (permissions) => {
      const w = await montar({ user: { permissions } });
      await abrirMenu(w);
      return !!item(w, 'Archivar paciente');
    };
    expect(await con([])).toBe(false);
    expect(await con([`entity:${DEF_PACIENTE}:record:delete`])).toBe(true);
    expect(await con(['*:*:*:*'])).toBe(true);
  });

  it('archivar pide confirmación; cancelada no archiva, aceptada quita la fila sin abrirla', async () => {
    const confirmar = vi.spyOn(window, 'confirm').mockReturnValue(false);
    api.eliminarPaciente.mockResolvedValue({});
    const w = await montar({ user: { permissions: ['*:*:*:*'] } });
    await abrirMenu(w);
    await item(w, 'Archivar paciente').trigger('click');
    expect(confirmar.mock.calls[0][0]).toContain('¿Archivar a Marta Derivada?');
    expect(api.eliminarPaciente).not.toHaveBeenCalled();
    confirmar.mockReturnValue(true);
    await abrirMenu(w);
    await item(w, 'Archivar paciente').trigger('click');
    await flushPromises();
    expect(api.eliminarPaciente).toHaveBeenCalledWith('p4');
    expect(nombres(w)).not.toContain('Marta Derivada');
    expect(w.find('.aviso').text()).toBe('Marta Derivada quedó archivado');
    expect(w.emitted('select')).toBeUndefined();
  });

  it('si archivar falla lo dice y la fila sigue', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    api.eliminarPaciente.mockRejectedValue(new Error('HTTP 403'));
    const w = await montar({ user: { permissions: ['*:*:*:*'] } });
    await abrirMenu(w);
    await item(w, 'Archivar paciente').trigger('click');
    await flushPromises();
    expect(w.find('.error').text()).toContain('No se pudo archivar a Marta Derivada: HTTP 403');
    expect(nombres(w)).toHaveLength(5);
  });

  it('los archivados solo los ve quien puede archivar', async () => {
    expect((await montar({ user: { permissions: [] } })).find('.verarch').exists()).toBe(false);
    expect((await montar({ user: { permissions: ['*:*:*:*'] } })).find('.verarch').text()).toContain('Ver los archivados');
  });

  it('ver los archivados los lista, deshabilita los filtros y deja volver', async () => {
    api.listarPacientesArchivados.mockResolvedValue({ data: [paciente('a1', 'Zoe', 'Archivada', '0909'), paciente('a2', 'Tito', 'Viejo', '0808')] });
    const w = await montar({ user: { permissions: ['*:*:*:*'] } });
    await w.find('.verarch').trigger('click');
    await flushPromises();
    expect(w.findAll('.row.arch .name').map((n) => n.text())).toEqual(['Zoe Archivada', 'Tito Viejo']);
    expect(w.findAll('.restaurar')).toHaveLength(2);
    expect(w.findAll('.acciones')).toHaveLength(0);
    expect(w.findAll('.filtro').every((b) => b.element.disabled)).toBe(true);
    await w.find('.search').setValue('tito');
    expect(w.findAll('.row.arch')).toHaveLength(1);
    await w.find('.search').setValue('');
    await w.find('.verarch').trigger('click');
    expect(nombres(w)).toHaveLength(5);
    expect(w.find('.row.arch').exists()).toBe(false);
  });

  it('sin archivados lo dice; si la carga falla, lo dice y deja reintentar', async () => {
    api.listarPacientesArchivados.mockResolvedValueOnce({ data: [] });
    const w = await montar({ user: { permissions: ['*:*:*:*'] } });
    await w.find('.verarch').trigger('click');
    await flushPromises();
    expect(w.find('.empty').text()).toBe('No hay pacientes archivados');
    await w.find('.verarch').trigger('click');
    api.listarPacientesArchivados.mockRejectedValueOnce(new Error('HTTP 500'));
    await w.find('.verarch').trigger('click');
    await flushPromises();
    expect(w.find('.error').text()).toContain('No se pudieron cargar los archivados: HTTP 500');
    api.listarPacientesArchivados.mockResolvedValueOnce({ data: [paciente('a1', 'Zoe', 'Archivada', '0909')] });
    await w.find('.reintentar').trigger('click');
    await flushPromises();
    expect(w.findAll('.row.arch')).toHaveLength(1);
    expect(w.find('.error').exists()).toBe(false);
  });

  it('restaurar saca al paciente de los archivados, avisa y recarga la lista', async () => {
    api.listarPacientesArchivados.mockResolvedValue({ data: [paciente('a1', 'Zoe', 'Archivada', '0909')] });
    api.restaurarPaciente.mockResolvedValue({ ok: true });
    const w = await montar({ user: { permissions: ['*:*:*:*'] } });
    await w.find('.verarch').trigger('click');
    await flushPromises();
    const cargas = api.listPatients.mock.calls.length;
    await w.find('.restaurar').trigger('click');
    await flushPromises();
    expect(api.restaurarPaciente).toHaveBeenCalledWith('a1');
    expect(w.find('.row.arch').exists()).toBe(false);
    expect(w.find('.aviso').text()).toBe('Zoe Archivada volvió a la lista');
    expect(api.listPatients.mock.calls.length).toBe(cargas + 1);
  });

  it('si restaurar falla lo dice y el paciente sigue archivado', async () => {
    api.listarPacientesArchivados.mockResolvedValue({ data: [paciente('a1', 'Zoe', 'Archivada', '0909')] });
    api.restaurarPaciente.mockRejectedValue(new Error('HTTP 403'));
    const w = await montar({ user: { permissions: ['*:*:*:*'] } });
    await w.find('.verarch').trigger('click');
    await flushPromises();
    await w.find('.restaurar').trigger('click');
    await flushPromises();
    expect(w.find('.error').text()).toContain('No se pudo restaurar a Zoe Archivada: HTTP 403');
    expect(w.findAll('.row.arch')).toHaveLength(1);
  });

  it('alta: "Crear" deshabilitado hasta tener nombre, apellido, cédula y celular válido; al crear lo selecciona', async () => {
    api.createPatient.mockResolvedValue({ id: 'nuevo', data: { nombre: 'Nora', apellidos: 'Nueva', cedula: '0707' } });
    const w = await montar();
    await w.find('.newpat').trigger('click');
    const [nombre, apellido, cedula, celular, email] = w.findAll('.createform input');
    const crear = w.find('.createform button[type="submit"]');
    expect(crear.element.disabled).toBe(true);
    await nombre.setValue(' Nora ');
    await apellido.setValue('Nueva');
    await cedula.setValue('0707');
    expect(crear.element.disabled).toBe(true);
    expect(crear.attributes('title')).toContain('celular son obligatorios');
    await celular.setValue('12345');
    expect(crear.element.disabled).toBe(true);
    expect(crear.attributes('title')).toContain('Celular no válido');
    await celular.setValue('099 123 4567');
    expect(crear.element.disabled).toBe(false);
    await email.setValue('nora@');
    expect(crear.element.disabled).toBe(true);
    expect(crear.attributes('title')).toContain('Email no válido');
    await email.setValue('nora@correo.ec');
    expect(crear.element.disabled).toBe(false);
    await w.find('.createform').trigger('submit');
    await flushPromises();
    expect(api.createPatient).toHaveBeenCalledWith({
      nombre: 'Nora', apellidos: 'Nueva', cedula: '0707', telefono: '0991234567', email: 'nora@correo.ec',
    });
    expect(w.emitted('select')[0][0].id).toBe('nuevo');
    expect(w.find('.createform').exists()).toBe(false);
  });

  it('alta: el email es opcional', async () => {
    api.createPatient.mockResolvedValue({ id: 'nuevo2', data: {} });
    const w = await montar();
    await w.find('.newpat').trigger('click');
    const [nombre, apellido, cedula, celular] = w.findAll('.createform input');
    await nombre.setValue('Nora'); await apellido.setValue('Nueva'); await cedula.setValue('0707');
    await celular.setValue('+593 99 123 4567');
    await w.find('.createform').trigger('submit');
    await flushPromises();
    expect(api.createPatient).toHaveBeenCalledWith({
      nombre: 'Nora', apellidos: 'Nueva', cedula: '0707', telefono: '0991234567', email: '',
    });
  });

  it('alta: el error del backend se muestra en el formulario', async () => {
    api.createPatient.mockRejectedValue(new Error('cédula duplicada'));
    const w = await montar();
    await w.find('.newpat').trigger('click');
    const [n, a, c, cel] = w.findAll('.createform input');
    for (const x of [n, a, c]) await x.setValue('x');
    await cel.setValue('0991234567');
    await w.find('.createform').trigger('submit');
    await flushPromises();
    expect(w.find('.createform .error').text()).toBe('cédula duplicada');
  });
});

describe('ChatList — prioridad clínica (PAPER §34)', () => {
  it('cada fila lleva su chip de color; sin prioridad cuenta como Programada (2026-12-04)', async () => {
    preparar({ asignaciones: { ...ASIGNACIONES, p2: { ...ASIGNACIONES.p2, prioridad: 'Urgente' }, p4: { ...ASIGNACIONES.p4, prioridad: 'Programada' } } });
    const w = await montar();
    const fila = (n) => w.findAll('.row').find((r) => r.find('.name').text() === n);
    expect(fila('José Curso').find('.prio').text()).toBe('Urgente');
    expect(fila('José Curso').find('.prio').classes()).toContain('prio-urgente');
    expect(fila('Marta Derivada').find('.prio').classes()).toContain('prio-programada');
    expect(fila('Raúl Curso').find('.prio').text()).toBe('Programada');
    expect(fila('Raúl Curso').find('.prio').attributes('title')).toContain('(por defecto)');
  });

  it('los tres valores tienen su color: rojo, ámbar y gris', async () => {
    preparar({ asignaciones: { ...ASIGNACIONES,
      p5: { ...ASIGNACIONES.p5, prioridad: 'Urgente' },
      p2: { ...ASIGNACIONES.p2, prioridad: 'Preferente' },
      p4: { ...ASIGNACIONES.p4, prioridad: 'Programada' } } });
    const w = await montar();
    const chip = (n) => w.findAll('.row').find((r) => r.find('.name').text() === n).find('.prio');
    expect(chip('Raúl Curso').classes()).toContain('prio-urgente');
    expect(chip('José Curso').classes()).toContain('prio-preferente');
    expect(chip('José Curso').text()).toBe('Preferente');
    expect(chip('Marta Derivada').classes()).toContain('prio-programada');
  });

  it('reload() trae la prioridad nueva de la consulta más reciente (cambiada en la franja)', async () => {
    const w = await montar();
    const fila = () => w.findAll('.row').find((r) => r.find('.name').text() === 'José Curso');
    expect(fila().find('.prio').text()).toBe('Programada');
    preparar({ asignaciones: { ...ASIGNACIONES, p2: { ...ASIGNACIONES.p2, prioridad: 'Preferente' } } });
    await w.vm.reload();
    await flushPromises();
    expect(fila().find('.prio').text()).toBe('Preferente');
  });
});

describe('ChatList — alta (PAPER §35)', () => {
  it('de alta desde antes de hoy no sale; el de alta de hoy sí; buscándolo o en «Alta» aparece', async () => {
    vi.setSystemTime(new Date(2026, 10, 10, 10, 0, 0));
    preparar({ asignaciones: { ...ASIGNACIONES,
      p3: { estado: 'alta', alta_at: '2026-11-09' },
      p5: { estado: 'alta', alta_at: '2026-11-10' } } });
    const w = await montar();
    expect(nombres(w)).not.toContain('Luis Sinconsulta');
    expect(nombres(w)).toContain('Raúl Curso');
    await w.find('.search').setValue('luis');
    expect(nombres(w)).toEqual(['Luis Sinconsulta']);
    await w.find('.search').setValue('');
    await filtro(w, 'Alta').trigger('click');
    expect(nombres(w).sort()).toEqual(['Luis Sinconsulta', 'Raúl Curso']);
  });
});

describe('ChatList — no leídos (PAPER §43.4)', () => {
  it('marca la fila con el número de movimientos, en negrita, sin moverla de su fecha (PAPER §45)', async () => {
    preparar({ sinLeer: { p5: 3 } });
    const w = await montar();
    const fila = w.findAll('.row').find((r) => r.text().includes('Raúl Curso'));
    expect(fila.classes()).toContain('sin-leer');
    expect(fila.find('[data-test="sin-leer"]').text()).toBe('3');
    const enCurso = nombres(w).filter((n) => n.endsWith('Curso'));
    expect(enCurso).toEqual(['José Curso', 'Raúl Curso']);
  });

  it('más de 99 se muestra como 99+', async () => {
    preparar({ sinLeer: { p2: 150 } });
    const w = await montar();
    expect(w.find('[data-test="sin-leer"]').text()).toBe('99+');
  });

  it('el paciente abierto no se marca (ya se está mirando)', async () => {
    preparar({ sinLeer: { p2: 2 } });
    const w = await montar({ activeId: 'p2' });
    expect(w.find('[data-test="sin-leer"]').exists()).toBe(false);
  });

  it('el filtro «Sin leer» deja solo lo nuevo; sin nada nuevo está gris con el motivo', async () => {
    preparar({ sinLeer: { p4: 1, p6: 2 } });
    const w = await montar();
    expect(filtro(w, 'Sin leer').text()).toBe('Sin leer · 2');
    await filtro(w, 'Sin leer').trigger('click');
    expect(nombres(w).sort()).toEqual(['Eva Rara', 'Marta Derivada']);
    preparar({ sinLeer: {} });
    const vacio = await montar();
    expect(filtro(vacio, 'Sin leer').element.disabled).toBe(true);
    expect(filtro(vacio, 'Sin leer').attributes('title')).toContain('Nada nuevo');
  });

  it('pide los no leídos de todos los pacientes cargados', async () => {
    preparar({ sinLeer: {} });
    await montar();
    expect(api.getUnread).toHaveBeenCalledWith(PACIENTES.map((p) => p.id));
  });
});

describe('ChatList — seguimiento: quién revisó, responsable y estado (PAPER §38.7)', () => {
  const CON_REVISION = {
    ...ASIGNACIONES,
    p4: {
      ...ASIGNACIONES.p4,
      revisores: [{ id: 'u3', name: 'Dra. Tres', at: '2026-12-16T17:40:00Z' }, { id: 'u2', name: 'Dr. Dos', at: '2026-12-15T10:00:00Z' }],
      estado_por: { id: 'u1', name: 'Dra. Uno', at: '2026-12-14T09:00:00Z' },
    },
  };

  it('la fila muestra «✓ N» con los nombres, y solo si alguien revisó', async () => {
    preparar({ asignaciones: CON_REVISION });
    const w = await montar();
    const fila = w.findAll('.row')[0];
    expect(fila.find('[data-test="revisados"]').text()).toBe('✓ 2');
    expect(fila.find('[data-test="revisados"]').attributes('title')).toBe('Revisado por Dra. Tres, Dr. Dos');
    expect(w.findAll('[data-test="revisados"]')).toHaveLength(1);
  });

  it('tocar el LED abre el seguimiento sin abrir el paciente', async () => {
    preparar({ asignaciones: CON_REVISION });
    const w = await montar();
    await w.findAll('.row')[0].find('[data-test="led"]').trigger('click');
    expect(w.emitted('select')).toBeFalsy();
    const m = w.find('[data-test="seguimiento"]');
    expect(m.find('[data-test="seg-estado"]').text()).toContain('Derivada');
    expect(m.find('[data-test="seg-estado"]').text()).toContain('Dra. Uno');
    expect(m.find('[data-test="seg-responsable"]').text()).toContain('Dr. Dos');
    expect(m.find('[data-test="seg-derivados"]').text()).toContain('Dr. Dos, Dra. Tres, Dr. Cuatro');
    expect(m.findAll('[data-test="seg-revisores"] li').map((li) => li.text().split(' ').slice(0, 3).join(' '))).toEqual(['✓ Dra. Tres', '✓ Dr. Dos']);
    await m.find('[data-test="seg-abrir"]').trigger('click');
    expect(w.emitted('select')[0][0].id).toBe('p4');
    expect(w.find('[data-test="seguimiento"]').exists()).toBe(false);
  });

  it('sin revisiones lo dice; sin consulta también; y se abre desde el menú', async () => {
    const w = await montar();
    await w.findAll('.row')[0].find('.acciones').trigger('click');
    await w.find('[data-test="menu-seguimiento"]').trigger('click');
    expect(w.find('[data-test="seg-revisores"]').text()).toContain('Nadie lo ha marcado «Revisado» todavía');
    const sinConsulta = w.findAll('.row').find((r) => r.find('.name').text().includes('Sinconsulta'));
    await sinConsulta.find('[data-test="led"]').trigger('click');
    expect(w.find('[data-test="seguimiento"]').text()).toContain('no tiene consultas');
  });
});
