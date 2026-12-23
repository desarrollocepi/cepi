import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';

vi.mock('../src/api.js', () => ({ listReminders: vi.fn(), completeReminder: vi.fn(), resolveReminderPatient: vi.fn() }));
import * as api from '../src/api.js';
import Notifications from '../src/components/Notifications.vue';

const aviso = (id, extra = {}) => ({ id, title: 'Revisión ' + id, status: 'pending', entity_id: 'ep-' + id, created_at: `2026-10-0${id}T10:00:00Z`, ...extra });

async function montar() {
  const w = mount(Notifications, { props: { user: { id: 'yo' } }, attachTo: document.body });
  await flushPromises();
  return w;
}
async function abrir(w) { await w.find('.notif-bell').trigger('click'); await flushPromises(); }

beforeEach(() => {
  vi.useFakeTimers();
  api.listReminders.mockResolvedValue({ data: [aviso(1), aviso(2, { created_by_name: 'Dr. Uno', message: 'mirar lesión' }), aviso(3, { status: 'done' })] });
  api.resolveReminderPatient.mockImplementation(async (eid) => ({ patient_id: 'pac-' + eid, patient_name: 'Paciente ' + eid }));
});
afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ''; });

describe('Notifications', () => {
  it('pide solo los avisos propios y la campana cuenta los que siguen activos', async () => {
    const w = await montar();
    expect(api.listReminders).toHaveBeenCalledWith({ owner_user_id: 'yo' });
    expect(w.find('.notif-count').text()).toBe('2');
    expect(w.find('.notif-panel').exists()).toBe(false);
  });

  it('el recordatorio previo de un evento del calendario no aparece hasta que vence', async () => {
    vi.setSystemTime(new Date('2026-12-03T12:00:00Z'));
    api.listReminders.mockResolvedValue({ data: [
      aviso(1, { calendar_event_id: 'ev1', due_at: '2026-12-09T14:00:00Z' }),
      aviso(2, { calendar_event_id: 'ev1', status: 'sent', due_at: '2026-12-03T11:00:00Z' }),
      aviso(3, { calendar_event_id: 'ev2', due_at: '2026-12-03T11:59:00Z' }),
    ] });
    const w = await montar();
    await abrir(w);
    expect(w.findAll('.notif-item').map((i) => i.find('.ni-title').text())).toEqual(['Paciente ep-3', 'Paciente ep-2']);
  });

  it('sin avisos activos no hay contador', async () => {
    api.listReminders.mockResolvedValue({ data: [aviso(1, { status: 'done' }), aviso(2, { status: 'cancelled' })] });
    const w = await montar();
    expect(w.find('.notif-count').exists()).toBe(false);
  });

  it('la lista va de lo más nuevo a lo más viejo, con el paciente, quién derivó y el estado', async () => {
    const w = await montar();
    await abrir(w);
    const items = w.findAll('.notif-item');
    expect(items.map((i) => i.find('.ni-title').text())).toEqual(['Paciente ep-3', 'Paciente ep-2', 'Paciente ep-1']);
    expect(items[1].find('.ni-sub').text()).toContain('Derivó: Dr. Uno');
    expect(items[1].find('.ni-msg').text()).toBe('mirar lesión');
    expect(items.map((i) => i.find('.ni-status').text())).toEqual(['visto', 'pendiente', 'pendiente']);
    expect(items[0].find('.ni-done').exists()).toBe(false);   // lo ya visto no se vuelve a marcar
  });

  it('si el paciente no se puede resolver queda el título del aviso', async () => {
    api.resolveReminderPatient.mockRejectedValue(new Error('403'));
    const w = await montar();
    await abrir(w);
    expect(w.find('.ni-title').text()).toBe('Revisión 3');
  });

  it('tocar un aviso abre el paciente y cierra el panel', async () => {
    const w = await montar();
    await abrir(w);
    await w.findAll('.notif-item')[1].trigger('click');
    expect(w.emitted('open')[0][0]).toEqual({ id: 'pac-ep-2', name: 'Paciente ep-2' });
    expect(w.find('.notif-panel').exists()).toBe(false);
  });

  it('si no estaba resuelto lo resuelve al tocarlo; si no hay paciente, lo dice', async () => {
    api.resolveReminderPatient.mockResolvedValue({});
    const w = await montar();
    await abrir(w);
    api.resolveReminderPatient.mockResolvedValueOnce({ patient_id: 'p9', patient_name: 'Nueve' });
    await w.findAll('.notif-item')[0].trigger('click');
    await flushPromises();
    expect(w.emitted('open')[0][0]).toEqual({ id: 'p9', name: 'Nueve' });
    await abrir(w);
    await w.findAll('.notif-item')[0].trigger('click');
    await flushPromises();
    expect(w.find('.notif-error').text()).toBe('No se encontró el paciente de esta notificación.');
    expect(w.emitted('open')).toHaveLength(1);
  });

  it('si el paciente se borró lo dice en la propia notificación, que deja de ser un enlace', async () => {
    api.resolveReminderPatient.mockImplementation(async (eid) => (eid === 'ep-2'
      ? { patient_id: null, patient_name: null, reason: 'deleted' }
      : { patient_id: 'pac-' + eid, patient_name: 'Paciente ' + eid }));
    const w = await montar();
    await abrir(w);
    const borrada = w.findAll('.notif-item')[1];
    expect(borrada.find('.ni-gone').text()).toContain('fue borrado');
    expect(borrada.classes()).not.toContain('clickable');
    await borrada.trigger('click');
    await flushPromises();
    expect(w.emitted('open')).toBeUndefined();
    expect(w.find('.notif-error').exists()).toBe(false);
    expect(borrada.find('.ni-done').exists()).toBe(true);   // se puede marcar como visto igual
  });

  it('al tocarla, si el backend dice por qué no hay paciente, queda escrito en la notificación', async () => {
    api.resolveReminderPatient.mockResolvedValue({});
    const w = await montar();
    await abrir(w);
    api.resolveReminderPatient.mockResolvedValueOnce({ patient_id: null, reason: 'unavailable' });
    await w.findAll('.notif-item')[1].trigger('click');
    await flushPromises();
    expect(w.findAll('.notif-item')[1].find('.ni-gone').text()).toContain('ya no está disponible');
    expect(w.find('.notif-error').exists()).toBe(false);
  });

  it('"Visto" lo marca sin abrir el paciente y baja el contador', async () => {
    api.completeReminder.mockResolvedValue({});
    const w = await montar();
    await abrir(w);
    await w.findAll('.notif-item')[1].find('.ni-done').trigger('click');
    await flushPromises();
    expect(api.completeReminder).toHaveBeenCalledWith(2, 'Visto desde el asistente');
    expect(w.emitted('open')).toBeUndefined();
    expect(w.find('.notif-count').text()).toBe('1');
  });

  it('si marcar falla lo dice y el aviso sigue pendiente', async () => {
    api.completeReminder.mockRejectedValue(new Error('HTTP 500'));
    const w = await montar();
    await abrir(w);
    await w.findAll('.notif-item')[1].find('.ni-done').trigger('click');
    await flushPromises();
    expect(w.find('.notif-error').text()).toBe('HTTP 500');
    expect(w.find('.notif-count').text()).toBe('2');
  });

  it('un clic fuera cierra el panel; dentro no', async () => {
    const w = await montar();
    await abrir(w);
    await w.find('.notif-head').trigger('click');
    expect(w.find('.notif-panel').exists()).toBe(true);
    document.body.click();
    await flushPromises();
    expect(w.find('.notif-panel').exists()).toBe(false);
  });

  it('vacío y error', async () => {
    api.listReminders.mockResolvedValue({ data: [] });
    const w = await montar();
    await abrir(w);
    expect(w.find('.notif-muted').text()).toContain('notificaciones');
    api.listReminders.mockRejectedValue(new Error('HTTP 503'));
    await w.find('.notif-refresh').trigger('click');
    await flushPromises();
    expect(w.find('.notif-error').text()).toBe('HTTP 503');
  });

  it('refresca cada 30 s y deja de hacerlo al desmontarse', async () => {
    const w = await montar();
    expect(api.listReminders).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30000);
    expect(api.listReminders).toHaveBeenCalledTimes(2);
    w.unmount();
    await vi.advanceTimersByTimeAsync(90000);
    expect(api.listReminders).toHaveBeenCalledTimes(2);
  });
});

describe('Notifications — aviso con la app abierta (PAPER §46.3)', () => {
  it('lo que ya había al entrar no salta; un aviso nuevo sí, con «Abrir», y se va solo', async () => {
    const w = await montar();
    expect(w.find('[data-test="aviso-banner"]').exists()).toBe(false);
    api.listReminders.mockResolvedValue({ data: [
      aviso(4, { status: 'sent', event: 'observacion_registrada', message: '📝 Dra. Vázquez: Comentario' }), aviso(1), aviso(2),
    ] });
    await w.vm.refresh();
    await flushPromises();
    const b = w.find('[data-test="aviso-banner"]');
    expect(b.text()).toContain('Paciente ep-4');
    expect(b.text()).toContain('Comentario');
    await w.vm.refresh();
    await flushPromises();
    await vi.advanceTimersByTimeAsync(12000);
    expect(w.find('[data-test="aviso-banner"]').exists()).toBe(false);
  });

  it('«Abrir» abre el chat del paciente del aviso', async () => {
    const w = await montar();
    api.listReminders.mockResolvedValue({ data: [aviso(5, { status: 'sent' })] });
    await w.vm.refresh();
    await flushPromises();
    await w.find('.nb-open').trigger('click');
    expect(w.emitted('open')[0][0]).toEqual({ id: 'pac-ep-5', name: 'Paciente ep-5' });
    expect(w.find('[data-test="aviso-banner"]').exists()).toBe(false);
  });

  it('un aviso sin paciente que abrir deja «Abrir» gris, con el motivo', async () => {
    const w = await montar();
    api.resolveReminderPatient.mockResolvedValue({ reason: 'deleted' });
    api.listReminders.mockResolvedValue({ data: [aviso(6, { status: 'sent' })] });
    await w.vm.refresh();
    await flushPromises();
    const abrirBtn = w.find('.nb-open');
    expect(abrirBtn.attributes('disabled')).toBeDefined();
    expect(abrirBtn.attributes('title')).toContain('no tiene un paciente');
  });
});
