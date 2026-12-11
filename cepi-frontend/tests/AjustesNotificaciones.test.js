import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';

vi.mock('../src/api.js', () => ({ getNotificationSettings: vi.fn(), setNotificationSubscription: vi.fn() }));
import * as api from '../src/api.js';
import AjustesNotificaciones from '../src/components/AjustesNotificaciones.vue';

const SCOPES = [{ scope: 'mis_pacientes', label: 'Mis pacientes' }, { scope: 'toda_la_org', label: 'Toda la organización' }];
const ev = (event, extra = {}) => ({ event, label: event, subscribable: true, mandatory_reason: null, always: false, always_reason: null, subscribed: false, scope: null, ...extra });
const fila = (w, event) => w.find(`[data-event="${event}"]`);

beforeEach(() => {
  api.getNotificationSettings.mockResolvedValue({ ok: true, org_id: 'org1', scopes: SCOPES, events: [
    ev('interconsulta_respondida', { mandatory_reason: 'Te llega siempre que enviaste el caso.' }),
    ev('cirugia_programada', { always: true, always_reason: 'Te llega siempre que tienes el permiso de avisos de cirugía.' }),
    ev('consulta_creada', { subscribed: true, scope: 'toda_la_org' }),
  ] });
  api.setNotificationSubscription.mockReset();
});

describe('AjustesNotificaciones (PAPER §43.3)', () => {
  it('lo obligatorio por permiso va encendido, gris y con el motivo; nada se oculta', async () => {
    const w = mount(AjustesNotificaciones);
    await flushPromises();
    expect(w.findAll('.aviso')).toHaveLength(3);
    const c = fila(w, 'cirugia_programada');
    expect(c.find('[data-test="suscribir"]').element.checked).toBe(true);
    expect(c.find('[data-test="suscribir"]').element.disabled).toBe(true);
    expect(c.find('[data-test="siempre"]').text()).toContain('permiso de avisos de cirugía');
    expect(fila(w, 'interconsulta_respondida').text()).toContain('Te llega siempre que enviaste el caso.');
  });

  it('el alcance está gris hasta suscribirse; suscribirse guarda con «mis pacientes» por defecto', async () => {
    api.setNotificationSubscription.mockResolvedValue({ ok: true, subscribed: true, scope: 'mis_pacientes' });
    const w = mount(AjustesNotificaciones);
    await flushPromises();
    const f = fila(w, 'interconsulta_respondida');
    expect(f.find('[data-test="alcance"]').element.disabled).toBe(true);
    await f.find('[data-test="suscribir"]').setValue(true);
    await flushPromises();
    expect(api.setNotificationSubscription).toHaveBeenCalledWith('interconsulta_respondida', { subscribed: true, scope: 'mis_pacientes' });
    expect(f.find('[data-test="alcance"]').element.disabled).toBe(false);
    expect(f.text()).toContain('Suscrito');
  });

  it('cambiar el alcance guarda; si falla lo dice en la fila', async () => {
    api.setNotificationSubscription.mockRejectedValue(new Error('sin red'));
    const w = mount(AjustesNotificaciones);
    await flushPromises();
    const f = fila(w, 'consulta_creada');
    await f.find('[data-test="alcance"]').setValue('mis_pacientes');
    await flushPromises();
    expect(api.setNotificationSubscription).toHaveBeenCalledWith('consulta_creada', { subscribed: true, scope: 'mis_pacientes' });
    expect(f.text()).toContain('No se guardó: sin red');
  });

  it('sin organización activa lo dice en vez de una lista vacía', async () => {
    api.getNotificationSettings.mockResolvedValue({ ok: true, org_id: null, scopes: SCOPES, events: [] });
    const w = mount(AjustesNotificaciones);
    await flushPromises();
    expect(w.text()).toContain('Elige una organización');
  });
});
