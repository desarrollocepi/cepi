import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';

const push = vi.fn();
const route = { query: {} };
vi.mock('vue-router', () => ({ useRouter: () => ({ push }), useRoute: () => route }));
vi.mock('../src/api.js', () => ({
  listCalendarEvents: vi.fn(),
  createCalendarEvent: vi.fn(),
  updateCalendarEvent: vi.fn(),
  cancelCalendarEvent: vi.fn(),
  listarControles: vi.fn(),
  listarTurnos: vi.fn(),
  asignarTurno: vi.fn(),
  quitarTurno: vi.fn(),
  listGroups: vi.fn(),
  listGroupMembers: vi.fn(),
  listarPacientesBusqueda: vi.fn(),
  listarPacientes: vi.fn(async () => ({ data: [] })),
}));
import * as api from '../src/api.js';
import Calendario from '../src/components/Calendario.vue';

// Miércoles 11 de noviembre de 2026, 10:00 hora local. La grilla de noviembre va del
// lunes 26 de octubre al domingo 6 de diciembre.
const editor = { id: 'u1', name: 'Dra. Ana', permissions: ['calendar:read', 'calendar:write'] };
const lector = { id: 'u1', name: 'Dra. Ana', permissions: ['calendar:read'] };
const iso = (d, h, m = 0) => new Date(2026, 10, d, h, m).toISOString();

const cita = {
  id: 'ev1', kind: 'cita', title: 'Cita: control de nevus', starts_at: iso(11, 9), ends_at: iso(11, 9, 30),
  location: 'Consultorio 2', notes: null, entity_id: 'p1', entity_title: 'Ana Pérez', status: 'scheduled',
  data: { motivo: 'control de nevus' }, created_by: 'u1', created_by_name: 'Dra. Ana', cancel_reason: null,
  participants: [{ user_id: 'u1', role: 'medico', name: 'Dra. Ana' }],
};
const cirugia = {
  id: 'ev2', kind: 'cirugia', title: 'Cirugía: extirpación', starts_at: iso(11, 14), ends_at: iso(11, 16),
  location: 'Quirófano', notes: 'Ayuno', entity_id: 'p2', entity_title: 'Beto Ruiz', status: 'scheduled',
  data: { motivo: 'extirpación' }, created_by: 'u2', created_by_name: 'Dr. Gabo', cancel_reason: null,
  participants: [{ user_id: 'u2', role: 'cirujano', name: 'Dr. Gabo' }],
};
const control = {
  episode_id: 'e1', patient_id: 'p3', paciente: 'Caro Lema', cedula: '0102', fecha_control: '2026-11-11',
  motivo: 'Retirar puntos', plan: null, diagnostico: null, medico: 'Dr. Gabo', estado_control: 'hoy',
};
const turno = { id: 's1', user_id: 'u2', user_name: 'Dr. Gabo', starts_on: '2026-11-09', ends_on: '2026-11-15' };

function preparar({ eventos = [cita, cirugia], controles = [control], turnos = [turno] } = {}) {
  api.listCalendarEvents.mockResolvedValue({ ok: true, data: eventos });
  api.listarControles.mockResolvedValue({ ok: true, data: controles });
  api.listarTurnos.mockResolvedValue({ ok: true, data: turnos, today: '2026-11-11' });
  api.listGroups.mockResolvedValue({ data: [
    { slug: 'todos', name: 'Todos', kind: 'all' },
    { slug: 'turno', name: 'Médicos en turno', kind: 'roster' },
    { slug: 'dermatologia', name: 'Dermatología', kind: 'specialty' },
  ] });
  api.listGroupMembers.mockImplementation(async (slug) => ({ ok: true, data: slug === 'todos' ? [
    { user_id: 'u1', name: 'Dra. Ana', email: 'ana@x' },
    { user_id: 'u2', name: 'Dr. Gabo', email: 'gabo@x' },
    { user_id: 'u3', name: 'Dra. Ceci', email: 'ceci@x' },
  ] : [{ user_id: 'u1', name: 'Dra. Ana' }, { user_id: 'u2', name: 'Dr. Gabo' }] }));
  api.asignarTurno.mockResolvedValue({ ok: true });
  api.quitarTurno.mockResolvedValue({ ok: true });
  api.listarPacientesBusqueda.mockResolvedValue({ data: [{ id: 'p9', nombre: 'Luis', apellidos: 'Mora', cedula: '0911' }] });
  api.createCalendarEvent.mockResolvedValue({ ok: true, data: {} });
  api.updateCalendarEvent.mockResolvedValue({ ok: true, data: {} });
  api.cancelCalendarEvent.mockResolvedValue({ ok: true, data: {} });
}
const montar = (user = editor) => mount(Calendario, { props: { user }, attachTo: document.body });
const agendaTextos = (w) => w.findAll('[data-test="agenda"] .cal-fila').map((f) => f.text());

beforeEach(() => {
  vi.clearAllMocks();
  route.query = {};
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(new Date(2026, 10, 11, 10, 0, 0));
  preparar();
});
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('Calendario (PAPER §40)', () => {
  it('pide el rango de la grilla del mes y muestra todo junto', async () => {
    const w = montar();
    await flushPromises();
    expect(w.find('[data-test="mes"]').text()).toBe('Noviembre 2026');
    expect(api.listCalendarEvents).toHaveBeenCalledWith({ from: '2026-10-26', to: '2026-12-06' });
    expect(api.listarControles).toHaveBeenCalledWith({ from: '2026-10-26', to: '2026-12-06' });
    expect(api.listarTurnos).toHaveBeenCalledWith('dermatologia', { from: '2026-10-26', to: '2026-12-06' });
    expect(w.findAll('.cal-dia')).toHaveLength(42);

    const dia = w.find('[data-dia="2026-11-11"]');
    expect(dia.findAll('.cal-item')).toHaveLength(3);          // control + cita + cirugía
    expect(dia.find('.cal-banda').exists()).toBe(true);        // de turno

    // Agenda de hoy: el control (todo el día) primero, después por hora.
    const filas = agendaTextos(w);
    expect(filas).toHaveLength(3);
    expect(filas[0]).toContain('Control');
    expect(filas[0]).toContain('Caro Lema');
    expect(filas[0]).toContain('Retirar puntos');
    expect(filas[1]).toContain('09:00–09:30');
    expect(filas[1]).toContain('Ana Pérez');
    expect(filas[1]).toContain('control de nevus');
    expect(filas[1]).toContain('Consultorio 2');
    expect(filas[2]).toContain('Cirugía');
    expect(filas[2]).toContain('Dr. Gabo (cirujano)');
    expect(w.find('[data-test="turno"]').text()).toBe('Dr. Gabo');
    expect(w.find('[data-test="de-turno-hoy"]').text()).toContain('Dr. Gabo');
  });

  it('el paciente se muestra con su nombre y, en la celda, lo que tiene hora va antes que los controles', async () => {
    const ctl = (n) => ({ ...control, episode_id: `e${n}`, patient_id: `p${n + 10}`, paciente: `Control ${n}` });
    preparar({ eventos: [cirugia], controles: [ctl(1), ctl(2), ctl(3)] });
    api.listarPacientes.mockResolvedValueOnce({ data: [{ id: 'p2', data: { nombre: 'Roberto', apellidos: 'Ruiz Paz' } }] });
    const w = montar();
    await flushPromises();
    expect(api.listarPacientes).toHaveBeenCalledWith({ ids: ['p2'] });
    const celda = w.find('[data-dia="2026-11-11"]');
    const primeros = celda.findAll('.cal-item').map((i) => i.text());
    expect(primeros[0]).toContain('Roberto Ruiz Paz');
    expect(agendaTextos(w).join(' ')).toContain('Roberto Ruiz Paz');
  });

  it('más de tres en un día muestra «+N»; los cancelados no se ven', async () => {
    const extra = (id, h) => ({ ...cita, id, starts_at: iso(12, h), ends_at: iso(12, h, 30) });
    preparar({ eventos: [extra('a', 8), extra('b', 9), extra('c', 10), extra('d', 11), { ...extra('x', 12), status: 'cancelled' }] });
    const w = montar();
    await flushPromises();
    const dia = w.find('[data-dia="2026-11-12"]');
    expect(dia.findAll('.cal-item')).toHaveLength(3);
    expect(dia.find('.cal-mas').text()).toBe('+1');
  });

  it('filtros por tipo y «Solo míos»', async () => {
    const w = montar();
    await flushPromises();
    await w.find('[data-filtro="control"]').trigger('click');
    expect(agendaTextos(w)).toHaveLength(2);
    await w.find('[data-filtro="control"]').trigger('click');
    await w.find('[data-filtro="turno"]').trigger('click');
    expect(w.find('[data-test="turno"]').exists()).toBe(false);
    await w.find('[data-filtro="turno"]').trigger('click');

    await w.find('[data-test="solo-mios"]').setValue(true);
    const filas = agendaTextos(w);
    expect(filas).toHaveLength(1);                             // solo la cita donde soy médica
    expect(filas[0]).toContain('Ana Pérez');
    expect(w.find('[data-test="turno"]').exists()).toBe(false); // el turno es de otro
  });

  it('cambiar de mes pide la nueva grilla', async () => {
    const w = montar();
    await flushPromises();
    await w.find('[aria-label="Mes siguiente"]').trigger('click');
    await flushPromises();
    expect(w.find('[data-test="mes"]').text()).toBe('Diciembre 2026');
    expect(api.listCalendarEvents).toHaveBeenLastCalledWith({ from: '2026-11-30', to: '2027-01-03' });
  });

  it('tocar un control abre la ficha del paciente', async () => {
    const w = montar();
    await flushPromises();
    await w.find('[data-item="ctl-e1"]').trigger('click');
    expect(push).toHaveBeenCalledWith({ name: 'chat-paciente', params: { patientId: 'p3', seccion: 'ficha' } });
  });

  it('crear una cita: paciente, hora, duración y médicos (propone a quien la crea)', async () => {
    const w = montar();
    await flushPromises();
    await w.find('[data-test="nueva-cita"]').trigger('click');
    await flushPromises();
    const form = w.find('[data-test="form"]');
    expect(form.find('[data-test="tipo"]').element.value).toBe('cita');
    expect(form.find('[data-test="fecha"]').element.value).toBe('2026-11-11');
    expect(form.find('[data-test="duracion"]').element.value).toBe('30');
    expect(form.find('[data-medico="u1"]').element.checked).toBe(true);

    // Sin datos: la validación lo dice y no llama al backend.
    await form.trigger('submit');
    expect(w.find('[data-test="errores-form"]').text()).toContain('Elige el paciente.');
    expect(w.find('[data-test="errores-form"]').text()).toContain('Escribe el motivo de la cita.');
    expect(api.createCalendarEvent).not.toHaveBeenCalled();

    await form.find('[data-test="buscar-paciente"]').setValue('luis');
    vi.advanceTimersByTime(300);
    await flushPromises();
    expect(api.listarPacientesBusqueda).toHaveBeenCalledWith({ q: 'luis', limit: 8 });
    await w.find('[data-paciente="p9"]').trigger('click');
    expect(w.find('[data-test="paciente-elegido"]').text()).toContain('Luis Mora');

    await form.find('[data-test="hora"]').setValue('10:30');
    await form.find('[data-test="duracion"]').setValue('45');
    await form.find('[data-medico="u3"]').setValue(true);
    await form.find('[data-test="lugar"]').setValue('Consultorio 1');
    await form.find('[data-test="motivo"]').setValue('  control de nevus ');
    await form.trigger('submit');
    await flushPromises();

    expect(api.createCalendarEvent).toHaveBeenCalledWith({
      kind: 'cita',
      title: 'Cita: control de nevus',
      starts_at: new Date(2026, 10, 11, 10, 30).toISOString(),
      ends_at: new Date(2026, 10, 11, 11, 15).toISOString(),
      location: 'Consultorio 1',
      notes: null,
      entity_id: 'p9',
      data: { motivo: 'control de nevus' },
      participants: [{ user_id: 'u1', role: 'medico' }, { user_id: 'u3', role: 'medico' }],
    });
    expect(w.find('[data-test="form"]').exists()).toBe(false);
    expect(w.find('[data-test="aviso"]').text()).toContain('Agendada: Cita: control de nevus');
    expect(api.listCalendarEvents).toHaveBeenCalledTimes(2);   // recarga
  });

  it('crear una cirugía: dura 2 h y el primero que se marca es el cirujano', async () => {
    const w = montar();
    await flushPromises();
    await w.find('[data-test="nueva-cirugia"]').trigger('click');
    await flushPromises();
    const form = w.find('[data-test="form"]');
    expect(form.find('[data-test="duracion"]').element.value).toBe('120');
    expect(form.find('[data-medico="u1"]').element.checked).toBe(false);
    await form.find('[data-test="buscar-paciente"]').setValue('luis');
    vi.advanceTimersByTime(300);
    await flushPromises();
    await w.find('[data-paciente="p9"]').trigger('click');
    await form.find('[data-medico="u2"]').setValue(true);
    await form.find('[data-medico="u1"]').setValue(true);
    await form.find('[data-test="motivo"]').setValue('extirpación');
    await form.trigger('submit');
    await flushPromises();
    const payload = api.createCalendarEvent.mock.calls[0][0];
    expect(payload.kind).toBe('cirugia');
    expect(payload.title).toBe('Cirugía: extirpación');
    expect(payload.participants).toEqual([{ user_id: 'u2', role: 'cirujano' }, { user_id: 'u1', role: 'medico' }]);
    expect(new Date(payload.ends_at) - new Date(payload.starts_at)).toBe(120 * 60000);
  });

  it('reprogramar manda PATCH con la hora nueva y los médicos', async () => {
    const w = montar();
    await flushPromises();
    await w.find('[data-item="ev-ev2"]').trigger('click');
    await w.find('[data-test="reprogramar"]').trigger('click');
    await flushPromises();
    const form = w.find('[data-test="form"]');
    expect(form.find('[data-test="hora"]').element.value).toBe('14:00');
    expect(form.find('[data-test="tipo"]').element.disabled).toBe(true);   // reprogramar no cambia el tipo
    expect(form.find('[data-test="duracion"]').element.value).toBe('120');
    await form.find('[data-test="hora"]').setValue('15:00');
    await form.trigger('submit');
    await flushPromises();
    expect(api.updateCalendarEvent).toHaveBeenCalledWith('ev2', expect.objectContaining({
      title: 'Cirugía: extirpación',
      starts_at: new Date(2026, 10, 11, 15).toISOString(),
      ends_at: new Date(2026, 10, 11, 17).toISOString(),
      entity_id: 'p2',
      participants: [{ user_id: 'u2', role: 'cirujano' }],
    }));
    expect(api.updateCalendarEvent.mock.calls[0][1]).not.toHaveProperty('kind');
  });

  it('detalle: marcar realizada y cancelar con motivo', async () => {
    const w = montar();
    await flushPromises();
    await w.find('[data-item="ev-ev1"]').trigger('click');
    const det = w.find('[data-test="detalle"]');
    expect(det.text()).toContain('Ana Pérez');
    expect(det.text()).toContain('09:00–09:30');
    await det.find('[data-test="realizada"]').trigger('click');
    await flushPromises();
    expect(api.updateCalendarEvent).toHaveBeenCalledWith('ev1', { status: 'done' });

    await w.find('[data-item="ev-ev1"]').trigger('click');
    await w.find('[data-test="cancelar"]').trigger('click');
    await w.find('[data-test="motivo-cancel"]').setValue('El paciente no puede');
    await w.find('[data-test="confirmar-cancel"]').trigger('click');
    await flushPromises();
    expect(api.cancelCalendarEvent).toHaveBeenCalledWith('ev1', 'El paciente no puede');
    expect(w.find('[data-test="detalle"]').exists()).toBe(false);
    expect(w.find('[data-test="aviso"]').text()).toContain('Se canceló');
  });

  it('sin calendar:write no hay botones de escritura', async () => {
    const w = montar(lector);
    await flushPromises();
    expect(w.find('[data-test="nueva-cita"]').exists()).toBe(false);
    expect(w.find('[data-test="nueva-cirugia"]').exists()).toBe(false);
    await w.find('[data-item="ev-ev1"]').trigger('click');
    const det = w.find('[data-test="detalle"]');
    expect(det.find('[data-test="abrir-paciente"]').exists()).toBe(true);
    expect(det.find('[data-test="reprogramar"]').exists()).toBe(false);
    expect(det.find('[data-test="realizada"]').exists()).toBe(false);
    expect(det.find('[data-test="cancelar"]').exists()).toBe(false);
    await det.find('[data-test="abrir-paciente"]').trigger('click');
    expect(push).toHaveBeenCalledWith({ name: 'chat-paciente', params: { patientId: 'p1', seccion: 'ficha' } });
  });

  it('si una fuente falla, las otras se ven igual; vacío lo dice', async () => {
    api.listCalendarEvents.mockRejectedValueOnce(new Error('No permission to read the calendar'));
    let w = montar();
    await flushPromises();
    expect(w.text()).toContain('No se pudieron cargar las citas y cirugías: No permission to read the calendar');
    expect(agendaTextos(w)).toHaveLength(1);                   // el control sigue
    w.unmount();

    preparar({ eventos: [], controles: [], turnos: [] });
    w = montar();
    await flushPromises();
    expect(w.text()).toContain('Nada agendado este día');
  });
  it('el tipo se elige en el formulario: cambiarlo cambia duración, hora y prefijo', async () => {
    const w = montar();
    await flushPromises();
    await w.find('[data-test="nueva-cita"]').trigger('click');
    await flushPromises();
    const form = w.find('[data-test="form"]');
    await form.find('[data-test="tipo"]').setValue('cirugia');
    expect(form.find('[data-test="duracion"]').element.value).toBe('120');
    expect(form.find('[data-test="hora"]').element.value).toBe('08:00');
    expect(form.text()).toContain('Procedimiento');
    await form.find('[data-test="buscar-paciente"]').setValue('luis');
    vi.advanceTimersByTime(300);
    await flushPromises();
    await w.find('[data-paciente="p9"]').trigger('click');
    await form.find('[data-test="motivo"]').setValue('biopsia');
    await form.trigger('submit');
    await flushPromises();
    const payload = api.createCalendarEvent.mock.calls[0][0];
    expect(payload.kind).toBe('cirugia');
    expect(payload.title).toBe('Cirugía: biopsia');
    expect(payload.participants).toEqual([{ user_id: 'u1', role: 'cirujano' }]);  // quien la abrió como cita
  });

  it('?dia=YYYY-MM-DD abre ese día (enlace desde Evolución)', async () => {
    route.query = { dia: '2026-12-15' };
    const w = montar();
    await flushPromises();
    expect(w.find('[data-test="mes"]').text()).toBe('Diciembre 2026');
    expect(w.find('[data-dia="2026-12-15"]').classes()).toContain('sel');
  });
});

describe('Calendario: turnos (PAPER §32.3, antes la sección Turnos)', () => {
  const gestor = { ...editor, permissions: [...editor.permissions, 'groups:read', 'groups:manage_shifts'] };

  it('selector de grupo sin el virtual, Dermatología por defecto; cambiarlo recarga los turnos', async () => {
    const w = montar(gestor);
    await flushPromises();
    expect(w.findAll('[data-test="grupo"] option').map((o) => o.text())).toEqual(['Médicos en turno', 'Dermatología']);
    expect(w.find('[data-test="grupo"]').element.value).toBe('dermatologia');
    await w.find('[data-test="grupo"]').setValue('turno');
    await flushPromises();
    expect(api.listarTurnos).toHaveBeenLastCalledWith('turno', { from: '2026-10-26', to: '2026-12-06' });
  });

  it('sin nadie hoy lo dice: avisa a todo el grupo', async () => {
    preparar({ turnos: [] });
    const w = montar(gestor);
    await flushPromises();
    expect(w.find('[data-test="de-turno-hoy"]').text()).toContain('nadie asignado (avisa a todo el grupo)');
  });

  it('asignar desde el mes propone lunes a domingo de la semana del día elegido', async () => {
    preparar({ turnos: [] });
    const w = montar(gestor);
    await flushPromises();
    await w.find('[data-dia="2026-11-19"]').trigger('click');
    await w.find('[data-test="asignar-turno"]').trigger('click');
    const f = w.find('[data-test="form-turno"]');
    expect(f.find('[data-test="turno-desde"]').element.value).toBe('2026-11-16');
    expect(f.find('[data-test="turno-hasta"]').element.value).toBe('2026-11-22');
    await f.trigger('submit');
    expect(f.text()).toContain('Elige a quién asignar.');
    await f.find('[data-test="turno-miembro"]').setValue('u2');
    await f.trigger('submit');
    await flushPromises();
    expect(api.asignarTurno).toHaveBeenCalledWith('dermatologia', { userId: 'u2', startsOn: '2026-11-16', endsOn: '2026-11-22' });
    expect(w.find('[data-test="form-turno"]').exists()).toBe(false);
    expect(w.find('[data-test="aviso"]').text()).toContain('Dr. Gabo quedó de turno');
  });

  it('quitar un turno desde la agenda del día', async () => {
    const w = montar(gestor);
    await flushPromises();
    await w.find('[data-test="quitar-turno"]').trigger('click');
    await flushPromises();
    expect(api.quitarTurno).toHaveBeenCalledWith('dermatologia', 's1');
  });

  it('vista «Turnos por semana»: 8 semanas desde la actual, asignar y quitar', async () => {
    const w = montar(gestor);
    await flushPromises();
    await w.find('[data-vista="turnos"]').trigger('click');
    await flushPromises();
    expect(api.listarTurnos).toHaveBeenLastCalledWith('dermatologia', { from: '2026-11-09', to: '2027-01-03' });
    expect(w.findAll('.cal-semana')).toHaveLength(8);
    const actual = w.find('[data-semana="2026-11-09"]');
    expect(actual.classes()).toContain('actual');
    expect(actual.text()).toContain('Dr. Gabo');
    expect(w.find('[data-semana="2026-11-16"]').text()).toContain('Sin asignar');

    const s = w.find('[data-semana="2026-11-16"]');
    await s.find('[data-test="semana-miembro"]').setValue('u1');
    await s.find('[data-test="semana-asignar"]').trigger('click');
    await flushPromises();
    expect(api.asignarTurno).toHaveBeenCalledWith('dermatologia', { userId: 'u1', startsOn: '2026-11-16', endsOn: '2026-11-22' });

    await w.find('[data-semana="2026-11-09"] [data-test="quitar-turno"]').trigger('click');
    await flushPromises();
    expect(api.quitarTurno).toHaveBeenCalledWith('dermatologia', 's1');
  });

  it('un error al asignar se muestra', async () => {
    api.asignarTurno.mockRejectedValue(new Error('HTTP 400'));
    const w = montar(gestor);
    await flushPromises();
    await w.find('[data-vista="turnos"]').trigger('click');
    await flushPromises();
    const s = w.find('[data-semana="2026-11-16"]');
    await s.find('[data-test="semana-miembro"]').setValue('u1');
    await s.find('[data-test="semana-asignar"]').trigger('click');
    await flushPromises();
    expect(w.find('[data-test="aviso"]').text()).toContain('No se pudo guardar: HTTP 400');
  });

  it('sin groups:manage_shifts se ven los turnos pero no se editan', async () => {
    const w = montar(editor);
    await flushPromises();
    expect(w.find('[data-test="turno"]').text()).toContain('Dr. Gabo');
    expect(w.find('[data-test="quitar-turno"]').exists()).toBe(false);
    expect(w.find('[data-test="asignar-turno"]').exists()).toBe(false);
    await w.find('[data-vista="turnos"]').trigger('click');
    await flushPromises();
    expect(w.find('[data-semana="2026-11-09"]').text()).toContain('Dr. Gabo');
    expect(w.find('.cal-sem-asignar').exists()).toBe(false);
    expect(w.find('[data-test="quitar-turno"]').exists()).toBe(false);
  });

  it('si el «hoy» del servidor cae en otra semana, la vista de turnos pide la del servidor', async () => {
    vi.setSystemTime(new Date(2026, 10, 16, 1, 0, 0));   // lunes 16 en el dispositivo
    api.listarTurnos.mockResolvedValue({ ok: true, data: [], today: '2026-11-15' });
    const w = montar(gestor);
    await flushPromises();
    await w.find('[data-vista="turnos"]').trigger('click');
    await flushPromises();
    const froms = api.listarTurnos.mock.calls.map((c) => c[1].from);
    expect(froms).toContain('2026-11-16');
    expect(froms[froms.length - 1]).toBe('2026-11-09');
    expect(w.findAll('.cal-semana')[0].attributes('data-semana')).toBe('2026-11-09');
  });
});
