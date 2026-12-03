import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';

vi.mock('../src/api.js', () => ({
  listarEvolucion: vi.fn(), guardarGrupoFicha: vi.fn(), agregarEvolucion: vi.fn(), editarEvolucion: vi.fn(),
  listCalendarEvents: vi.fn(), createCalendarEvent: vi.fn(), listGroupMembers: vi.fn(),
}));
import * as api from '../src/api.js';
import EvolucionPaciente from '../src/components/EvolucionPaciente.vue';

// Agendar citas y cirugías desde Evolución (PAPER §40.5). Hoy: miércoles 11 nov 2026.
const FILAS = [{
  episode_id: 'ep2', evolution_id: 'ev2', motivo: 'Lunar que cambió', estado: 'respondida', es_inicial: false,
  fecha: '2026-10-20', medico: 'Dra. Derma', especialista: null, diagnostico: 'D22.5 — Nevus',
  diagnostico_histopatologico: null, tratamiento: 'Control', observaciones: null, hallazgos: null,
  proximo_control_fecha: null, proximo_control_motivo: null,
}];
const escritor = { id: 'u1', name: 'Dra. Ana', permissions: ['calendar:read', 'calendar:write'] };
const lector = { id: 'u1', name: 'Dra. Ana', permissions: ['calendar:read'] };
const stubs = { VisorEvolucion: true, IcdSearchField: { props: ['modelValue'], template: '<input class="icd" />' } };

const montar = async (user = escritor) => {
  const w = mount(EvolucionPaciente, { props: { patientId: 'p1', plegable: false, user }, global: { stubs } });
  await flushPromises();
  return w;
};
const fila = (w, i) => w.find(`[data-fila="${i}"]`);
async function llenar(w, i, { tipo, hora, motivo, medicos = [] }) {
  const f = fila(w, i);
  if (tipo) await f.find('[data-test="tipo"]').setValue(tipo);
  if (hora) await f.find('[data-test="hora"]').setValue(hora);
  for (const m of medicos) await f.find(`[data-medico="${m}"]`).setValue(true);
  await f.find('[data-test="motivo"]').setValue(motivo);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 11, 10, 0, 0));
  api.listarEvolucion.mockResolvedValue({ data: FILAS });
  api.listCalendarEvents.mockResolvedValue({ ok: true, data: [] });
  api.listGroupMembers.mockResolvedValue({ ok: true, data: [
    { user_id: 'u1', name: 'Dra. Ana' }, { user_id: 'u2', name: 'Dr. Gabo' },
  ] });
  api.agregarEvolucion.mockResolvedValue({ ok: true, evolution_id: 'ev3' });
  api.createCalendarEvent.mockResolvedValue({ ok: true, data: {} });
});
afterEach(() => vi.useRealTimers());

describe('Evolución: agendar citas y cirugías (PAPER §40.5)', () => {
  it('lista las próximas citas y cirugías del paciente con enlace al calendario', async () => {
    api.listCalendarEvents.mockResolvedValue({ ok: true, data: [
      { id: 'c2', kind: 'cirugia', title: 'Cirugía: extirpación', starts_at: new Date(2026, 10, 20, 8).toISOString(),
        ends_at: new Date(2026, 10, 20, 10).toISOString(), location: 'Quirófano', status: 'scheduled',
        data: { motivo: 'extirpación' }, participants: [{ user_id: 'u2', role: 'cirujano', name: 'Dr. Gabo' }] },
      { id: 'c1', kind: 'cita', title: 'Cita: control', starts_at: new Date(2026, 10, 12, 9).toISOString(),
        ends_at: new Date(2026, 10, 12, 9, 30).toISOString(), location: null, status: 'scheduled',
        data: { motivo: 'control' }, participants: [{ user_id: 'u1', role: 'medico', name: 'Dra. Ana' }] },
    ] });
    const w = await montar(lector);
    expect(api.listCalendarEvents).toHaveBeenCalledWith({ entityId: 'p1', from: '2026-11-11', to: '2027-02-09' });
    const items = w.findAll('[data-test="proximos"] .evo-proximo');
    expect(items).toHaveLength(2);
    expect(items[0].text()).toContain('2026-11-12 · 09:00–09:30');
    expect(items[0].text()).toContain('control');
    expect(items[1].text()).toContain('Cirugía');
    expect(items[1].text()).toContain('Dr. Gabo · Quirófano');
    expect(items[1].find('a').attributes('href')).toBe('#/calendario?dia=2026-11-20');
    // Sin calendar:write no se agenda (excepción de permisos).
    expect(w.find('[data-test="agendar"]').exists()).toBe(false);
  });

  it('sin permisos de calendario no se ve nada de esto ni se consulta', async () => {
    const w = await montar(null);
    expect(w.find('[data-test="proximos"]').exists()).toBe(false);
    expect(w.find('[data-test="agendar"]').exists()).toBe(false);
    expect(api.listCalendarEvents).not.toHaveBeenCalled();
  });

  it('al guardar la evolución crea un evento por fila, cada uno con su tipo', async () => {
    const w = await montar();
    await w.findAll('button').find((b) => b.text() === '＋ Agregar evolución').trigger('click');
    await w.find('textarea').setValue('Lesión estable');
    const form = w.find('form.evo-form');
    await form.find('[data-test="agregar-fila"]').trigger('click');
    await flushPromises();
    await form.find('[data-test="agregar-fila"]').trigger('click');
    expect(form.find('[data-test="agregar-fila"]').text()).toBe('＋ Agregar otra');
    expect(fila(w, 0).find('[data-medico="u1"]').element.checked).toBe(true);   // propone a quien agenda
    await llenar(w, 0, { hora: '10:00', motivo: 'control de nevus' });
    await llenar(w, 1, { tipo: 'cirugia', motivo: 'extirpación', medicos: ['u2'] });
    expect(fila(w, 1).find('[data-test="duracion"]').element.value).toBe('120');
    await form.trigger('submit');
    await flushPromises();

    expect(api.agregarEvolucion).toHaveBeenCalledTimes(1);
    expect(api.createCalendarEvent).toHaveBeenCalledTimes(2);
    expect(api.createCalendarEvent).toHaveBeenNthCalledWith(1, {
      kind: 'cita', title: 'Cita: control de nevus',
      starts_at: new Date(2026, 10, 11, 10).toISOString(), ends_at: new Date(2026, 10, 11, 10, 30).toISOString(),
      location: null, notes: null, entity_id: 'p1',
      data: { motivo: 'control de nevus', episode_id: 'ep2', evolution_id: 'ev3' },
      participants: [{ user_id: 'u1', role: 'medico' }],
    });
    const cirugia = api.createCalendarEvent.mock.calls[1][0];
    expect(cirugia.kind).toBe('cirugia');
    expect(cirugia.title).toBe('Cirugía: extirpación');
    expect(cirugia.entity_id).toBe('p1');
    expect(cirugia.starts_at).toBe(new Date(2026, 10, 11, 8).toISOString());
    expect(cirugia.participants).toEqual([{ user_id: 'u1', role: 'cirujano' }, { user_id: 'u2', role: 'medico' }]);
    expect(w.find('[data-test="agenda-aviso"]').text()).toContain('Se agendaron 2 eventos');
    expect(w.findAll('[data-fila]')).toHaveLength(0);
  });

  it('una fila incompleta frena todo: no se guarda la evolución', async () => {
    const w = await montar();
    await w.findAll('button').find((b) => b.text() === '＋ Agregar evolución').trigger('click');
    await w.find('textarea').setValue('Lesión estable');
    await w.find('[data-test="agregar-fila"]').trigger('click');
    await flushPromises();
    await w.find('form.evo-form').trigger('submit');
    await flushPromises();
    expect(api.agregarEvolucion).not.toHaveBeenCalled();
    expect(fila(w, 0).find('[data-test="error-fila"]').text()).toContain('Escribe el motivo de la cita.');
  });

  it('si un evento falla, la evolución queda guardada y la fila fallida se reintenta con «Agendar»', async () => {
    api.createCalendarEvent
      .mockResolvedValueOnce({ ok: true })
      .mockRejectedValueOnce(new Error('A participant is not an active member'));
    const w = await montar();
    await w.findAll('button').find((b) => b.text() === '＋ Agregar evolución').trigger('click');
    await w.find('textarea').setValue('Lesión estable');
    await w.find('[data-test="agregar-fila"]').trigger('click');
    await flushPromises();
    await w.find('[data-test="agregar-fila"]').trigger('click');
    await llenar(w, 0, { motivo: 'primera' });
    await llenar(w, 1, { motivo: 'segunda' });
    await w.find('form.evo-form').trigger('submit');
    await flushPromises();

    expect(api.agregarEvolucion).toHaveBeenCalledTimes(1);
    expect(w.find('form.evo-form').exists()).toBe(false);            // la evolución se guardó
    expect(w.find('[data-test="agenda-aviso"]').text()).toContain('La evolución se guardó. No se pudieron agendar 1 de 2');
    expect(w.findAll('[data-fila]')).toHaveLength(1);
    expect(fila(w, 0).find('[data-test="motivo"]').element.value).toBe('segunda');
    expect(fila(w, 0).find('[data-test="error-fila"]').text()).toContain('A participant is not an active member');

    api.createCalendarEvent.mockResolvedValueOnce({ ok: true });
    await w.find('[data-test="agendar-ahora"]').trigger('click');
    await flushPromises();
    expect(api.createCalendarEvent).toHaveBeenCalledTimes(3);
    expect(api.createCalendarEvent.mock.calls[2][0].title).toBe('Cita: segunda');
    expect(api.agregarEvolucion).toHaveBeenCalledTimes(1);           // no se duplica la evolución
    expect(w.findAll('[data-fila]')).toHaveLength(0);
  });

  it('se puede agendar sin escribir una evolución', async () => {
    const w = await montar();
    await w.find('[data-test="agregar-fila"]').trigger('click');
    await flushPromises();
    await llenar(w, 0, { tipo: 'cirugia', motivo: 'biopsia' });
    await w.find('[data-test="agendar-ahora"]').trigger('click');
    await flushPromises();
    expect(api.agregarEvolucion).not.toHaveBeenCalled();
    expect(api.createCalendarEvent).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'cirugia', title: 'Cirugía: biopsia', entity_id: 'p1', data: { motivo: 'biopsia', episode_id: 'ep2' },
    }));
    expect(w.find('[data-test="agenda-aviso"]').text()).toContain('Se agendó 1 evento');
  });
});
