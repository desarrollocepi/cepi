import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';

vi.mock('../src/api.js', () => ({
  chat: vi.fn(), saveSessionId: vi.fn(), uploadAttachment: vi.fn(), listGroups: vi.fn(),
  listGroupMembers: vi.fn(), listEntityDerivations: vi.fn(), listBotSessions: vi.fn(),
  getPatientThread: vi.fn(), reportPresence: vi.fn(() => Promise.resolve({ ok: true })), getPresence: vi.fn(() => Promise.resolve({ ok: true, viewing: [], online: [] })), obtenerEntidad: vi.fn(), responderInterconsulta: vi.fn(), darDeAlta: vi.fn(),
  markReviewed: vi.fn(), claimEpisode: vi.fn(), startReview: vi.fn(),
  guardarGrupoFicha: vi.fn(), clearEpisodePriority: vi.fn(), cerrarConsulta: vi.fn(),
}));
vi.mock('../src/native/speech.js', () => ({ dictationSupported: false, createDictation: vi.fn() }));
import * as api from '../src/api.js';
import IntakeChat from '../src/components/IntakeChat.vue';

const P = 'pac-1';
const msg = (content, extra = {}) => ({ content, self: false, is_bot: false, episode_id: 'ep2', ts: '2026-10-08T12:00:00Z', ...extra });
const MARCADORES = [
  { id: 'g1', label: 'Motivo', category: 'Anamnesis', done: true },
  { id: 'g2', label: 'Antecedentes', category: 'Anamnesis', done: false },
  { id: 'g3', label: 'Examen', category: 'Examen físico', done: false },
];
const ACTIVACION = { session_id: 's1', bookmarks: MARCADORES, active_episode_id: 'ep2', quick_replies: [] };

/** Un hilo con dos consultas: una anterior (ep1) y la activa (ep2). */
const HILO = [
  msg('consulta vieja', { episode_id: 'ep1', self: true, ts: '2026-09-01T10:00:00Z' }),
  msg('Paciente activo: Ana', { is_bot: true, author_id: 'bot' }),
  msg('mi nota', { self: true }),
  msg('opino que es psoriasis', { author_id: 'u2', author_name: 'Dra. Colega' }),
  msg('y agrego esto', { author_id: 'u2', author_name: 'Dra. Colega' }),
];

function preparar({ hilo = HILO, activacion = ACTIVACION, sesiones = [], episodio = { estado: 'en_curso' } } = {}) {
  api.obtenerEntidad.mockResolvedValue({ id: 'ep2', data: episodio });
  api.getPatientThread.mockResolvedValue({ messages: hilo });
  api.listBotSessions.mockResolvedValue({ sessions: sesiones });
  api.listEntityDerivations.mockResolvedValue({ derivados: [] });
  api.chat.mockImplementation(async (texto) => (texto.startsWith('activar paciente') ? activacion : { session_id: 's1' }));
}
function montar() {
  return mount(IntakeChat, {
    props: { user: { id: 'yo' } },
    global: { stubs: {
      teleport: true, BotForm: true, DoctoProSearch: true,
      MessageContent: { props: ['content'], template: '<div class="mc">{{ content }}</div>' },
    } },
  });
}
async function abrir(w = montar()) {
  w.vm.openPatient(P, 'Ana Pérez');
  await flushPromises();
  return w;
}
const turnos = (w) => w.findAll('.iturn .mc').map((t) => t.text());
const boton = (w, sel, texto) => w.findAll(sel).find((b) => b.text().includes(texto));
async function escribirYEnviar(w, texto) {
  await w.find('.icomposer textarea').setValue(texto);
  await w.find('.icomposer').trigger('submit');
  await flushPromises();
}

beforeEach(() => { vi.useFakeTimers(); preparar(); });
afterEach(() => { vi.useRealTimers(); });

describe('IntakeChat — abrir un paciente', () => {
  it('mientras llega el hilo dice "Cargando…", sin "escribiendo…" ni el texto de bienvenida', async () => {
    let soltar;
    api.getPatientThread.mockReturnValue(new Promise((r) => { soltar = r; }));
    const w = montar();
    w.vm.openPatient(P, 'Ana Pérez');
    await flushPromises();
    expect(w.find('.ihead-name').text()).toContain('Ana Pérez');
    expect(w.find('.iwelcome').text()).toBe('Cargando la información…');
    expect(w.find('.thinking').exists()).toBe(false);
    soltar({ messages: HILO });
    await flushPromises();
    expect(w.find('.iwelcome').exists()).toBe(false);
    expect(turnos(w)).toContain('mi nota');
  });

  it('pide el hilo guardado en paralelo con la activación, no después', async () => {
    api.listBotSessions.mockReturnValue(new Promise(() => {}));   // la activación no avanza
    const w = await abrir();
    expect(api.getPatientThread).toHaveBeenCalledWith(P, { events: true });
    expect(api.chat).not.toHaveBeenCalled();
    expect(turnos(w)).toContain('mi nota');                        // lo guardado ya se ve
  });

  it('reanuda la sesión abierta propia de ese paciente; si no hay, activa sin sesión', async () => {
    preparar({ sesiones: [
      { id: 'cerrada', active_patient_id: P, estado: 'cerrada' },
      { id: 'otro', active_patient_id: 'pac-2', estado: 'abierta' },
      { id: 'mia', active_patient_id: P, estado: 'abierta' },
    ] });
    await abrir();
    expect(api.chat).toHaveBeenCalledWith('activar paciente ' + P, 'mia');
    api.chat.mockClear();
    preparar();
    await abrir();
    expect(api.chat).toHaveBeenCalledWith('activar paciente ' + P, null);
  });

  it('si la activación falla muestra el error y lo guardado sigue a la vista', async () => {
    api.chat.mockRejectedValue(new Error('HTTP 503'));
    const w = await abrir();
    expect(w.find('.ierror').text()).toBe('HTTP 503');
    expect(turnos(w)).toContain('mi nota');
  });

  it('si el hilo no carga lo dice, sin quedarse en "Cargando…"', async () => {
    api.getPatientThread.mockRejectedValue(new Error('HTTP 500'));
    const w = await abrir();
    expect(w.find('.ierror').text()).toContain('No se pudo cargar el hilo: HTTP 500');
    expect(w.find('.icarga-spin').exists()).toBe(false);
  });

  it('cambiar de paciente a mitad de carga descarta lo del anterior', async () => {
    let soltarViejo;
    api.getPatientThread.mockImplementation((id) => (id === P
      ? new Promise((r) => { soltarViejo = r; })
      : Promise.resolve({ messages: [msg('del segundo', { self: true })] })));
    const w = montar();
    w.vm.openPatient(P, 'Ana Pérez');
    await flushPromises();
    w.vm.openPatient('pac-2', 'Beto Ruiz');
    await flushPromises();
    soltarViejo({ messages: HILO });
    await flushPromises();
    expect(w.find('.ihead-name').text()).toContain('Beto Ruiz');
    expect(turnos(w)).toEqual(['del segundo']);
  });

  it('avisa arriba cuando hay paciente abierto', async () => {
    const w = await abrir();
    expect(w.emitted('head').at(-1)).toEqual([true]);
  });
});

describe('IntakeChat — consultas', () => {
  it('abre en la consulta activa y solo muestra sus mensajes; la barra propia ya no está', async () => {
    const w = await abrir();
    expect(turnos(w)).toEqual(['Paciente activo: Ana', 'mi nota', 'opino que es psoriasis', 'y agrego esto']);
    expect(w.find('.iepisodes').exists()).toBe(false);
  });

  it('cambiar de episodio desde el navegador cambia el contenido y avisa al bot en silencio (PAPER §28.4.1)', async () => {
    const w = await abrir();
    api.chat.mockClear();
    api.chat.mockResolvedValue({ session_id: 's1', active_episode_id: 'ep1', text: '' });
    api.getPatientThread.mockClear();
    await w.vm.activarEpisodio('ep1');
    await flushPromises();
    expect(turnos(w)).toEqual(['consulta vieja']);
    expect(api.chat).toHaveBeenCalledTimes(1);
    expect(api.chat).toHaveBeenLastCalledWith('', 's1', { formSubmission: { form_id: 'episode_switch', data: { episode_id: 'ep1' } } });
    // No queda ningún mensaje «activar episodio» en el hilo.
    expect(turnos(w).some((t) => /activar episodio/.test(t))).toBe(false);
    expect(w.find('.icomposer').exists()).toBe(true);
  });

  it('si el chat está ocupado, el cambio espera y no se pierde', async () => {
    const w = await abrir();
    let soltar;
    api.chat.mockReturnValue(new Promise((r) => { soltar = r; }));
    w.find('textarea').setValue('algo');
    await w.find('.icomposer').trigger('submit');
    await flushPromises();
    w.vm.activarEpisodio('ep1');
    soltar({ session_id: 's1', active_episode_id: 'ep2' });
    api.chat.mockResolvedValue({ session_id: 's1', active_episode_id: 'ep1', text: '' });
    await flushPromises(); await flushPromises();
    expect(api.chat).toHaveBeenLastCalledWith('', 's1', { formSubmission: { form_id: 'episode_switch', data: { episode_id: 'ep1' } } });
  });

  it('sin mensajes ni consulta, Secciones queda gris con su motivo', async () => {
    preparar({ hilo: [], activacion: { session_id: 's1', bookmarks: [], active_episode_id: null } });
    const w = await abrir();
    expect(w.find('.iwelcome').text()).toContain('pega un texto');
    const secciones = w.findAll('.ihead-sections > button')[0];
    expect(secciones.element.disabled).toBe(true);
    expect(secciones.attributes('title')).toContain('disponibles al abrir la consulta');
  });

  it('una consulta recién abierta, todavía sin mensajes, también es una página', async () => {
    preparar({ activacion: { ...ACTIVACION, active_episode_id: 'ep3' } });
    const w = await abrir();
    expect(turnos(w)).toEqual([]);
  });

  it('el aviso "Paciente activo:" repetido se muestra una sola vez (el último)', async () => {
    preparar({ hilo: [
      msg('Paciente activo: Ana (1)', { is_bot: true }),
      msg('hola', { self: true }),
      msg('Paciente activo: Ana (2)', { is_bot: true }),
    ] });
    const w = await abrir();
    expect(turnos(w)).toEqual(['hola', 'Paciente activo: Ana (2)']);
  });

  it('el autor va sobre lo ajeno, una vez por racha; lo propio no lleva', async () => {
    const w = await abrir();
    const etiquetas = w.findAll('.iturn').map((t) => t.find('.iturn-sender').exists() ? t.find('.iturn-sender').text() : '');
    expect(etiquetas).toEqual(['🤖 Asistente', '', 'Dra. Colega', '']);
    expect(w.findAll('.iturn').map((t) => t.classes()[1])).toEqual(['assistant', 'user', 'other', 'other']);
  });
});

describe('IntakeChat — enviar', () => {
  it('manda el texto por la sesión propia y relee el hilo', async () => {
    const w = await abrir();
    api.getPatientThread.mockResolvedValue({ messages: [...HILO, msg('nuevo', { self: true })] });
    await escribirYEnviar(w, '  nuevo  ');
    expect(api.chat).toHaveBeenLastCalledWith('nuevo', 's1', {});
    expect(turnos(w).at(-1)).toBe('nuevo');
    expect(w.find('.icomposer textarea').element.value).toBe('');
  });

  it('el eco aparece ya, con "escribiendo…", antes de que conteste el bot', async () => {
    const w = await abrir();
    let soltar;
    api.chat.mockReturnValue(new Promise((r) => { soltar = r; }));
    await w.find('.icomposer textarea').setValue('pregunta');
    await w.find('.icomposer').trigger('submit');
    await flushPromises();
    expect(turnos(w).at(-1)).toBe('pregunta');
    expect(w.find('.thinking').exists()).toBe(true);
    soltar({ session_id: 's1' });
    await flushPromises();
    expect(w.find('.thinking').exists()).toBe(false);
  });

  it('si el envío falla muestra el error y quita el eco', async () => {
    const w = await abrir();
    api.chat.mockRejectedValue(new Error('HTTP 500'));
    await escribirYEnviar(w, 'se pierde');
    expect(w.find('.ierror').text()).toBe('HTTP 500');
    expect(turnos(w)).not.toContain('se pierde');
  });

  it('vacío no envía, y Enviar está deshabilitado', async () => {
    const w = await abrir();
    api.chat.mockClear();
    expect(w.find('.icomposer button[type="submit"]').element.disabled).toBe(true);
    await escribirYEnviar(w, '   ');
    expect(api.chat).not.toHaveBeenCalled();
  });

  it('Enter envía y Shift+Enter no', async () => {
    const w = await abrir();
    api.chat.mockClear();
    const ta = w.find('.icomposer textarea');
    await ta.setValue('línea');
    await ta.trigger('keydown', { key: 'Enter', shiftKey: true });
    expect(api.chat).not.toHaveBeenCalled();
    await ta.trigger('keydown', { key: 'Enter' });
    await flushPromises();
    expect(api.chat).toHaveBeenCalledWith('línea', 's1', {});
  });

  it('la foto adjunta viaja como marcador, con o sin texto', async () => {
    api.uploadAttachment.mockResolvedValue({ id: 'att-1', original_name: 'lesion.jpg' });
    const w = await abrir();
    const input = w.find('.iupload input');
    Object.defineProperty(input.element, 'files', { value: [new File(['x'], 'lesion.jpg')], configurable: true });
    await input.trigger('change');
    await flushPromises();
    expect(w.find('.iattached').text()).toContain('lesion.jpg');
    expect(w.find('.icomposer button[type="submit"]').element.disabled).toBe(false);
    await escribirYEnviar(w, 'mira');
    expect(api.chat).toHaveBeenLastCalledWith('mira\n[adjunto: lesion.jpg · att-1]', 's1', {});
    expect(w.find('.iattached').exists()).toBe(false);
  });

  it('si la subida falla lo dice y no queda adjunto', async () => {
    api.uploadAttachment.mockRejectedValue(new Error('HTTP 413'));
    const w = await abrir();
    const input = w.find('.iupload input');
    Object.defineProperty(input.element, 'files', { value: [new File(['x'], 'a.jpg')], configurable: true });
    await input.trigger('change');
    await flushPromises();
    expect(w.find('.ierror').text()).toBe('Subida falló: HTTP 413');
    expect(w.find('.iattached').exists()).toBe(false);
  });

  it('pegar una imagen la adjunta por el mismo camino que 📎; varias, solo la primera', async () => {
    api.uploadAttachment.mockResolvedValue({ id: 'att-2', original_name: 'pegada.png' });
    const w = await abrir();
    const img = new File(['x'], 'image.png', { type: 'image/png' });
    const otra = new File(['y'], 'b.jpg', { type: 'image/jpeg' });
    const pdf = new File(['z'], 'doc.pdf', { type: 'application/pdf' });
    const ev = new Event('paste', { bubbles: true, cancelable: true });
    ev.clipboardData = { files: [pdf, img, otra], items: [], types: ['Files'] };
    w.find('.icomposer textarea').element.dispatchEvent(ev);
    await flushPromises();
    expect(ev.defaultPrevented).toBe(true);
    expect(api.uploadAttachment).toHaveBeenCalledTimes(1);
    const subido = api.uploadAttachment.mock.calls[0][0];
    expect(subido.type).toBe('image/png');
    expect(subido.name).toMatch(/^pegada-\d{8}-\d{6}\.png$/);
    expect(w.find('.iattached').text()).toContain('pegada.png');
    await escribirYEnviar(w, '');
    expect(api.chat).toHaveBeenLastCalledWith('[adjunto: pegada.png · att-2]', 's1', {});
  });

  it('pegar una imagen que viene solo en items (móvil) también la adjunta', async () => {
    api.uploadAttachment.mockResolvedValue({ id: 'att-3', original_name: 'foto.jpg' });
    const w = await abrir();
    const img = new File(['x'], 'foto.jpg', { type: 'image/jpeg' });
    const ev = new Event('paste', { bubbles: true, cancelable: true });
    ev.clipboardData = { files: [], items: [{ kind: 'string', getAsFile: () => null }, { kind: 'file', getAsFile: () => img }] };
    w.find('.icomposer textarea').element.dispatchEvent(ev);
    await flushPromises();
    expect(api.uploadAttachment).toHaveBeenCalledWith(img);
    expect(w.find('.iattached').text()).toContain('foto.jpg');
  });

  it('pegar texto no se intercepta ni sube nada', async () => {
    const w = await abrir();
    const ev = new Event('paste', { bubbles: true, cancelable: true });
    ev.clipboardData = { files: [], items: [{ kind: 'string', getAsFile: () => null }], getData: () => 'hola' };
    w.find('.icomposer textarea').element.dispatchEvent(ev);
    await flushPromises();
    expect(ev.defaultPrevented).toBe(false);
    expect(api.uploadAttachment).not.toHaveBeenCalled();
  });

  it('pegar un archivo que no es imagen se ignora', async () => {
    const w = await abrir();
    const ev = new Event('paste', { bubbles: true, cancelable: true });
    ev.clipboardData = { files: [new File(['z'], 'doc.pdf', { type: 'application/pdf' })], items: [] };
    w.find('.icomposer textarea').element.dispatchEvent(ev);
    await flushPromises();
    expect(ev.defaultPrevented).toBe(false);
    expect(api.uploadAttachment).not.toHaveBeenCalled();
  });

  it('soltar una imagen sobre el chat la adjunta; un archivo que no es imagen no', async () => {
    api.uploadAttachment.mockResolvedValue({ id: 'att-4', original_name: 'lesion.jpg' });
    const w = await abrir();
    const img = new File(['x'], 'lesion.jpg', { type: 'image/jpeg' });
    const over = new Event('dragover', { bubbles: true, cancelable: true });
    over.dataTransfer = { types: ['Files'] };
    w.find('.ichat').element.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(true);
    const txt = new Event('drop', { bubbles: true, cancelable: true });
    txt.dataTransfer = { types: ['Files'], files: [new File(['z'], 'a.txt', { type: 'text/plain' })] };
    w.find('.ichat').element.dispatchEvent(txt);
    await flushPromises();
    expect(api.uploadAttachment).not.toHaveBeenCalled();
    const drop = new Event('drop', { bubbles: true, cancelable: true });
    drop.dataTransfer = { types: ['Files'], files: [img] };
    w.find('.ichat').element.dispatchEvent(drop);
    await flushPromises();
    expect(drop.defaultPrevented).toBe(true);
    expect(api.uploadAttachment).toHaveBeenCalledWith(img);
    expect(w.find('.iattached').text()).toContain('lesion.jpg');
  });

  it('🤖 activo por defecto; apagado manda quiet:true, se recuerda por usuario y se vuelve a prender', async () => {
    localStorage.removeItem('cepi.bot_quiet.yo');
    const w = await abrir();
    const bot = w.find('.icomposer .ibot');
    expect(bot.attributes('aria-pressed')).toBe('true');
    expect(bot.attributes('title')).toBe('Bot activo: hace preguntas');
    await escribirYEnviar(w, 'uno');
    expect(api.chat).toHaveBeenLastCalledWith('uno', 's1', {});

    await bot.trigger('click');
    expect(bot.classes()).toContain('off');
    expect(bot.attributes('aria-pressed')).toBe('false');
    expect(bot.attributes('title')).toBe('Bot en silencio: guarda en la ficha lo que escribas, sin preguntar');
    expect(localStorage.getItem('cepi.bot_quiet.yo')).toBe('1');
    await escribirYEnviar(w, 'dos');
    expect(api.chat).toHaveBeenLastCalledWith('dos', 's1', { quiet: true });

    const w2 = await abrir();                       // otro montaje: lo recuerda
    expect(w2.find('.icomposer .ibot').classes()).toContain('off');

    await bot.trigger('click');
    expect(localStorage.getItem('cepi.bot_quiet.yo')).toBe('0');
    await escribirYEnviar(w, 'tres');
    expect(api.chat).toHaveBeenLastCalledWith('tres', 's1', {});
    localStorage.removeItem('cepi.bot_quiet.yo');
  });

  it('la sesión se crea recién al primer envío si abrir no la dejó', async () => {
    preparar({ activacion: { bookmarks: [], active_episode_id: 'ep2' } });   // sin session_id
    const w = await abrir();
    api.chat.mockClear();
    api.chat.mockImplementation(async (t) => (t.startsWith('activar') ? { session_id: 'nueva' } : { session_id: 'nueva' }));
    await escribirYEnviar(w, 'hola');
    expect(api.chat.mock.calls).toEqual([['activar paciente ' + P, null], ['hola', 'nueva', {}]]);
    expect(api.saveSessionId).toHaveBeenCalledWith('nueva');
  });
});

describe('IntakeChat — confirmación y respuestas rápidas', () => {
  it('lo pendiente se confirma con "sí" o se cancela con "no"', async () => {
    const w = await abrir();
    api.chat.mockResolvedValue({ session_id: 's1', pending_action: { summary: 'Guardar peso 70 kg' } });
    await escribirYEnviar(w, 'pesa 70');
    expect(w.find('.ipending-summary').text()).toBe('Guardar peso 70 kg');
    api.chat.mockResolvedValue({ session_id: 's1', pending_action: null });
    await w.find('.ipending .ok').trigger('click');
    await flushPromises();
    expect(api.chat).toHaveBeenLastCalledWith('sí', 's1', {});
    expect(w.find('.ipending').exists()).toBe(false);
  });

  it('una respuesta sin `pending_action` no borra lo pendiente', async () => {
    const w = await abrir();
    api.chat.mockResolvedValue({ session_id: 's1', pending_action: { summary: 'X' } });
    await escribirYEnviar(w, 'a');
    api.chat.mockResolvedValue({ session_id: 's1' });
    await escribirYEnviar(w, 'b');
    expect(w.find('.ipending').exists()).toBe(true);
  });

  it('una respuesta rápida manda su `send` y desaparece', async () => {
    preparar({ activacion: { ...ACTIVACION, quick_replies: [{ label: 'Sí, continuar', send: 'continuar' }] } });
    const w = await abrir();
    await w.find('.iquick-btn').trigger('click');
    await flushPromises();
    expect(api.chat).toHaveBeenLastCalledWith('continuar', 's1', {});
    expect(w.find('.iquick-btn').exists()).toBe(false);
  });
});

describe('IntakeChat — secciones y auto-form', () => {
  it('las secciones se agrupan por categoría y marcan lo hecho', async () => {
    const w = await abrir();
    await w.findAll('.ihead-sections > button')[0].trigger('click');
    expect(w.findAll('.sections-cat').map((c) => c.text())).toEqual(['Anamnesis', 'Examen físico']);
    expect(w.findAll('.sections-item').map((i) => i.text())).toEqual(['✓ Motivo', '○ Antecedentes', '○ Examen']);
  });

  it('elegir una sección pide su formulario y lo muestra aunque el auto-form esté apagado', async () => {
    const w = await abrir();
    api.chat.mockResolvedValue({ session_id: 's1', form: { id: 'ficha_grp_g2' } });
    await w.findAll('.ihead-sections > button')[0].trigger('click');
    await w.findAll('.sections-item')[1].trigger('click');
    await flushPromises();
    expect(api.chat).toHaveBeenLastCalledWith('', 's1', { formSubmission: { form_id: 'ficha_goto', data: { group: 'g2' } }, _explicit: true });
    expect(w.find('.iform').exists()).toBe(true);
    await w.find('.iform-close').trigger('click');
    expect(w.find('.iform').exists()).toBe(false);
  });

  it('con auto-form apagado, un formulario que el bot manda solo no se muestra', async () => {
    preparar({ activacion: { ...ACTIVACION, form: { id: 'ficha_grp_g2' } } });
    const w = await abrir();
    expect(w.find('.iform').exists()).toBe(false);
  });

  it('con auto-form encendido para ESE paciente, sí; y no se contagia a otro', async () => {
    localStorage.setItem('cepi.autoform.' + P, '1');
    preparar({ activacion: { ...ACTIVACION, form: { id: 'ficha_grp_g2' } } });
    const w = await abrir();
    expect(w.find('.iform').exists()).toBe(true);
    w.vm.openPatient('pac-2', 'Beto Ruiz');
    await flushPromises();
    expect(w.find('.iform').exists()).toBe(false);
    expect(w.find('.autoform-toggle').classes()).not.toContain('on');
  });

  it('encender el auto-form lo guarda y abre la primera sección pendiente', async () => {
    const w = await abrir();
    await w.find('.autoform-toggle').trigger('click');
    await flushPromises();
    expect(localStorage.getItem('cepi.autoform.' + P)).toBe('1');
    expect(api.chat).toHaveBeenLastCalledWith('', 's1', { formSubmission: { form_id: 'ficha_goto', data: { group: 'g2' } }, _explicit: true });
    api.chat.mockClear();
    await w.find('.autoform-toggle').trigger('click');
    expect(localStorage.getItem('cepi.autoform.' + P)).toBe('0');
    expect(api.chat).not.toHaveBeenCalled();
  });

  it('"Nueva consulta" manda el comando y muestra la primera pregunta aunque el auto-form esté apagado', async () => {
    const w = await abrir();
    api.chat.mockResolvedValue({ session_id: 's1', form: { id: 'ficha_grp_g1' } });
    await boton(w, '.ihead-actions > button', 'Nueva consulta').trigger('click');
    await flushPromises();
    expect(api.chat).toHaveBeenLastCalledWith('nuevo episodio', 's1', { explicit: true, _explicit: true });
    expect(w.find('.iform').exists()).toBe(true);
  });
});

describe('IntakeChat — derivar', () => {
  const GRUPOS = [
    { id: 1, slug: 'derma', name: 'Dermatología', kind: 'specialty', member_count: 2 },
    { id: 2, slug: 'turno', name: 'Turno', kind: 'roster', member_count: 5 },
    { id: 3, slug: 'vacio', name: 'Vacío', kind: 'circle', member_count: 0 },
    { id: 4, slug: 'todos', name: 'Todos', kind: 'all', member_count: 9 },
  ];
  beforeEach(() => {
    api.listGroups.mockResolvedValue({ data: GRUPOS });
    api.listGroupMembers.mockResolvedValue({ data: [
      { user_id: 'u2', name: 'Dra. Colega' },
      { user_id: 'u3', email: 'tres@cepi.ec' },
    ] });
  });
  async function abrirDerivar(w) {
    await boton(w, '.ihead-actions > button', 'Derivar').trigger('click');
    await flushPromises();
  }

  it('no ofrece el turno ni círculos sin miembros, y "toda la red" va primero', async () => {
    const w = await abrir();
    await abrirDerivar(w);
    expect(w.findAll('.dg-name').map((n) => n.text())).toEqual(['☐ 🌐 Todos', '☐ ⭕ Dermatología']);
  });

  it('el botón Derivar está gris con el motivo hasta marcar un destino', async () => {
    const w = await abrir();
    await abrirDerivar(w);
    expect(w.find('.derivar-go').element.disabled).toBe(true);
    expect(w.find('.derivar-go').attributes('title')).toContain('al menos un destino');
    await w.findAll('.dg-pick')[1].trigger('click');
    expect(w.find('.derivar-go').element.disabled).toBe(false);
    expect(w.find('.derivar-go').text()).toContain('1 destino(s)');
    await w.findAll('.dg-pick')[1].trigger('click');   // desmarcar
    expect(w.find('.derivar-go').element.disabled).toBe(true);
  });

  it('varios destinos y el motivo salen en un solo comando explícito, y el chat se cierra', async () => {
    const w = await abrir();
    await abrirDerivar(w);
    await w.findAll('.dg-pick')[1].trigger('click');
    await w.findAll('.dg-expand')[1].trigger('click');
    await flushPromises();
    await w.findAll('.dm-pick')[1].trigger('click');
    await w.find('.derivar-motivo').setValue(' segunda opinión ');
    await w.find('.derivar-go').trigger('click');
    await flushPromises();
    expect(api.chat).toHaveBeenLastCalledWith('derivar a derma, u3 segunda opinión', 's1', { explicit: true });
    expect(w.emitted('closed')).toHaveLength(1);
    expect(w.find('.ihead').exists()).toBe(false);
  });

  it('«Al responsable de turno» manda «derivar a responsable» explícito, con el motivo (PAPER §32.2.1)', async () => {
    const w = await abrir();
    await abrirDerivar(w);
    expect(w.find('.derivar-resp').text()).toContain('Al responsable de turno');
    await w.find('.derivar-motivo').setValue(' revisar lesión ');
    await w.find('.derivar-resp').trigger('click');
    await flushPromises();
    expect(api.chat).toHaveBeenLastCalledWith('derivar a responsable revisar lesión', 's1', { explicit: true });
  });

  it('si derivar falla el chat no se cierra y el error queda a la vista', async () => {
    const w = await abrir();
    await abrirDerivar(w);
    await w.findAll('.dg-pick')[0].trigger('click');
    api.chat.mockRejectedValue(new Error('sin permiso'));
    await w.find('.derivar-go').trigger('click');
    await flushPromises();
    expect(w.emitted('closed')).toBeUndefined();
    expect(w.find('.ierror').text()).toBe('sin permiso');
  });

  it('a quien ya está derivado se lo marca y no se lo puede volver a elegir', async () => {
    api.listEntityDerivations.mockResolvedValue({ derivados: [{ user_id: 'u2', name: 'Dra. Colega' }] });
    const w = await abrir();
    expect(w.find('.iderivado').text()).toContain('Derivado a');
    expect(w.find('.iderivado').text()).toContain('Dra. Colega');
    await w.find('.iderivado-who').trigger('click');
    await flushPromises();
    await w.findAll('.dg-expand')[1].trigger('click');
    await flushPromises();
    const [ya, libre] = w.findAll('.dm-pick');
    expect(ya.element.disabled).toBe(true);
    expect(ya.attributes('title')).toBe('El caso ya está derivado a esta persona');
    expect(libre.element.disabled).toBe(false);
    expect(libre.text()).toContain('tres@cepi.ec');
  });

  it('los miembros de un círculo se piden una vez', async () => {
    const w = await abrir();
    await abrirDerivar(w);
    const expandir = () => w.findAll('.dg-expand')[1];
    await expandir().trigger('click'); await flushPromises();
    await expandir().trigger('click');
    await expandir().trigger('click'); await flushPromises();
    expect(api.listGroupMembers).toHaveBeenCalledTimes(1);
  });

  it('si los destinos no cargan, lo dice', async () => {
    api.listGroups.mockRejectedValue(new Error('HTTP 500'));
    const w = await abrir();
    await abrirDerivar(w);
    expect(w.find('.derivar-error').text()).toBe('HTTP 500');
  });
});

describe('IntakeChat — refresco del hilo', () => {
  it('lo que escribe otro aparece solo, a los 5 s', async () => {
    const w = await abrir();
    api.getPatientThread.mockResolvedValue({ messages: [...HILO, msg('desde WhatsApp', { author_id: 'u2', author_name: 'Dra. Colega' })] });
    await vi.advanceTimersByTimeAsync(5000);
    await flushPromises();
    expect(turnos(w).at(-1)).toBe('desde WhatsApp');
  });

  it('no refresca con un envío en curso ni sin paciente', async () => {
    const w = montar();
    await vi.advanceTimersByTimeAsync(5000);
    expect(api.getPatientThread).not.toHaveBeenCalled();
    await abrir(w);
    api.chat.mockReturnValue(new Promise(() => {}));
    await w.find('.icomposer textarea').setValue('x');
    await w.find('.icomposer').trigger('submit');
    await flushPromises();
    api.getPatientThread.mockClear();
    await vi.advanceTimersByTimeAsync(5000);
    expect(api.getPatientThread).not.toHaveBeenCalled();
  });

  it('un fallo del refresco no muestra error', async () => {
    const w = await abrir();
    api.getPatientThread.mockRejectedValue(new Error('sin red'));
    await vi.advanceTimersByTimeAsync(5000);
    await flushPromises();
    expect(w.find('.ierror').exists()).toBe(false);
    expect(turnos(w)).toContain('mi nota');
  });

  it('al desmontarse deja de consultar', async () => {
    const w = await abrir();
    w.unmount();
    api.getPatientThread.mockClear();
    await vi.advanceTimersByTimeAsync(30000);
    expect(api.getPatientThread).not.toHaveBeenCalled();
  });
});

describe('IntakeChat — responder interconsulta (feedback de las dermatólogas)', () => {
  const responder = (w) => boton(w, '.ihead-actions button', 'Responder interconsulta');

  it('sin interconsulta pendiente el botón está, gris y con el motivo', async () => {
    const w = await abrir();
    expect(responder(w).attributes('disabled')).toBeDefined();
    expect(responder(w).attributes('title')).toBe('Esta consulta no tiene una interconsulta pendiente');
  });

  it('respondida o enviada por uno mismo: gris con su motivo', async () => {
    preparar({ episodio: { estado: 'respondida' } });
    let w = await abrir();
    expect(responder(w).attributes('title')).toBe('Esta interconsulta ya fue respondida');
    preparar({ episodio: { estado: 'derivada', medico_primario_id: 'yo' } });
    w = await abrir();
    expect(responder(w).attributes('title')).toContain('Tú ingresaste este caso');
  });

  it('caso nuevo en curso: lo responde su responsable de turno, nadie más (PAPER §32)', async () => {
    preparar({ episodio: { estado: 'en_curso', responsable_actual_id: 'yo', medico_id: 'prim' } });
    let w = await abrir();
    expect(responder(w).attributes('disabled')).toBeUndefined();
    preparar({ episodio: { estado: 'en_curso', responsable_actual_id: 'otro', medico_id: 'prim' } });
    w = await abrir();
    expect(responder(w).attributes('title')).toBe('Esta consulta no tiene una interconsulta pendiente');
  });

  it('derivada a mí: abre el formulario precargado, guarda y avisa a la lista', async () => {
    preparar({ episodio: { estado: 'derivada', medico_primario_id: 'prim', diagnostico: 'Nevus', tratamiento_resumen: '' } });
    api.responderInterconsulta.mockResolvedValue({ ok: true, notified: true });
    const w = await abrir();
    expect(responder(w).attributes('disabled')).toBeUndefined();
    await responder(w).trigger('click');
    const form = w.findComponent({ name: 'ResponderInterconsulta' });
    expect(form.exists()).toBe(true);
    expect(form.find('input').element.value).toBe('Nevus');
    const [, recomendacion] = form.findAll('textarea');
    await recomendacion.setValue('Exéresis y control en 6 meses');
    // La prioridad clínica la decide el responsable al responder (PAPER §34).
    expect(form.findAll('.ri-prio').map((l) => l.find('strong').text())).toEqual(['Urgente', 'Preferente', 'Programada']);
    await form.find('input[value="Preferente"]').setValue(true);
    await form.find('form').trigger('submit');
    await flushPromises();
    expect(api.responderInterconsulta).toHaveBeenCalledWith({
      episodeId: 'ep2', recomendacion: 'Exéresis y control en 6 meses', diagnostico: 'Nevus', tratamiento: '', observaciones: '',
      prioridad: 'Preferente',
    });
    expect(w.findComponent({ name: 'ResponderInterconsulta' }).exists()).toBe(false);
    expect(turnos(w).join(' ')).toContain('Interconsulta respondida');
    expect(w.emitted('respondida')).toHaveLength(1);
  });

  it('si guardar falla, el formulario queda abierto con el error', async () => {
    preparar({ episodio: { estado: 'derivada', medico_primario_id: 'prim' } });
    api.responderInterconsulta.mockRejectedValue(new Error('Esta consulta no tiene una interconsulta pendiente'));
    const w = await abrir();
    await responder(w).trigger('click');
    const form = w.findComponent({ name: 'ResponderInterconsulta' });
    expect(form.find('.ri-pri').attributes('disabled')).toBeDefined(); // sin respuesta escrita
    await form.findAll('textarea')[1].setValue('algo');
    await form.find('form').trigger('submit');
    await flushPromises();
    expect(form.find('.ri-error').text()).toBe('Esta consulta no tiene una interconsulta pendiente');
    expect(w.emitted('respondida')).toBeUndefined();
  });
});

describe('IntakeChat — flujo de revisión (PAPER §38.5, §38.6)', () => {
  const revisar = (w) => w.findAll('.iderivado button').find((b) => b.text().includes('Revisar'));
  const marcar = (w) => w.findAll('.iderivado button').find((b) => b.text().includes('Marcar revisado'));
  const etiqueta = (w) => w.find('.rev-label');
  const NADA = { started_at: null, reviewed_at: null };
  const deriv = (extra) => api.listEntityDerivations.mockResolvedValue({
    derivados: [], revisados: [], responsable: null, can_claim: true, can_reassign: false, my_review: NADA, ...extra,
  });

  it('1) «🙋 Revisar» empieza la revisión sin reclamar ni confirmar, aunque la tenga otro', async () => {
    deriv({ responsable: { user_id: 'u2', name: 'Dr. Otro' }, derivados: [{ user_id: 'u2', name: 'Dr. Otro' }] });
    api.startReview.mockResolvedValue({ ok: true });
    const conf = vi.spyOn(window, 'confirm');
    const w = await abrir();
    expect(revisar(w).attributes('disabled')).toBeUndefined();
    expect(marcar(w)).toBeUndefined();
    deriv({ responsable: { user_id: 'u2', name: 'Dr. Otro' }, derivados: [{ user_id: 'u2', name: 'Dr. Otro' }],
      my_review: { started_at: '2026-11-19T10:00:00Z', reviewed_at: null } });
    await revisar(w).trigger('click');
    await flushPromises();
    expect(conf).not.toHaveBeenCalled();
    expect(api.startReview).toHaveBeenCalledWith('ep2');
    expect(api.claimEpisode).not.toHaveBeenCalled();
    expect(w.emitted('respondida')).toHaveLength(1);
    expect(revisar(w)).toBeUndefined();
    expect(marcar(w).attributes('disabled')).toBeUndefined();
    expect(etiqueta(w).exists()).toBe(false);
    expect(w.find('.acargo-linea').text()).toBe('A cargo: Dr. Otro');     // sigue siendo de él
    expect(w.find('.rev-st.pend').text()).toBe('Dr. Otro');               // y su derivación sigue
    conf.mockRestore();
  });

  it('2) «Marcar revisado» deja la etiqueta «✓ Revisado» a la derecha y vuelve «🙋 Revisar»', async () => {
    deriv({ my_review: { started_at: '2026-11-19T10:00:00Z', reviewed_at: null } });
    api.markReviewed.mockResolvedValue({ ok: true });
    const w = await abrir();
    deriv({ my_review: { started_at: '2026-11-19T10:00:00Z', reviewed_at: '2026-11-19T10:05:00Z' } });
    await marcar(w).trigger('click');
    await flushPromises();
    expect(api.markReviewed).toHaveBeenCalledWith('ep2');
    expect(etiqueta(w).text()).toBe('✓ Revisado');
    expect(revisar(w).exists()).toBe(true);
    expect(marcar(w)).toBeUndefined();
    const hijos = [...w.find('.iderivado').element.children];
    expect(hijos[hijos.length - 1].classList.contains('rev-label')).toBe(true);
  });

  it('3) al empezar otra vez se ve «Marcar revisado» y no la etiqueta', async () => {
    deriv({ my_review: { started_at: '2026-11-19T11:00:00Z', reviewed_at: '2026-11-19T10:05:00Z' } });
    const w = await abrir();
    expect(etiqueta(w).exists()).toBe(false);
    expect(marcar(w).exists()).toBe(true);
    expect(revisar(w)).toBeUndefined();
  });

  it('sin permiso de tomar casos pero derivada a mí: también puede revisar', async () => {
    deriv({ can_claim: false, derivados: [{ user_id: 'yo', name: 'Yo' }] });
    api.startReview.mockResolvedValue({ ok: true });
    const w = await abrir();
    await revisar(w).trigger('click');
    await flushPromises();
    expect(api.startReview).toHaveBeenCalledWith('ep2');
  });

  it('sin permiso y sin nada para mí: ningún botón; el menú tampoco los tiene', async () => {
    deriv({ can_claim: false });
    const w = await abrir();
    expect(w.findAll('.iderivado button')).toHaveLength(1);   // solo los nombres (abre Derivar)
    expect(w.findAll('.ihead-actions button').some((b) => /Revisar|Marcar revisado/.test(b.text()))).toBe(false);
  });

  it('de alta: «🙋 Revisar» gris con el motivo', async () => {
    preparar({ episodio: { estado: 'alta' } });
    deriv({});
    const w = await abrir();
    expect(revisar(w).attributes('disabled')).toBeDefined();
    expect(revisar(w).attributes('title')).toBe('El paciente está de alta: si vuelve, abre una consulta nueva');
  });

  it('si falla, lo dice en el chat y no avisa a la lista', async () => {
    deriv({});
    api.startReview.mockRejectedValue(new Error('sin red'));
    const w = await abrir();
    await revisar(w).trigger('click');
    await flushPromises();
    expect(w.emitted('respondida')).toBeUndefined();
    expect(turnos(w).some((t) => t.includes('No se pudo empezar la revisión: sin red'))).toBe(true);
  });
});

describe('IntakeChat — dar de alta (PAPER §35)', () => {
  const alta = (w) => w.findAll('.ihead-actions button').find((b) => b.text().includes('Dar de alta'));

  it('con la consulta abierta: confirma con nota, da el alta y avisa a la lista', async () => {
    preparar({ episodio: { estado: 'en_curso' } });
    api.darDeAlta.mockResolvedValue({ ok: true });
    const w = await abrir();
    expect(alta(w).attributes('disabled')).toBeUndefined();
    await alta(w).trigger('click');
    const modal = w.findComponent({ name: 'DarDeAlta' });
    expect(modal.exists()).toBe(true);
    expect(modal.text()).toContain('Desde mañana Ana Pérez no sale en la lista');
    await modal.find('textarea').setValue('Lesión resuelta');
    await modal.find('form').trigger('submit');
    await flushPromises();
    expect(api.darDeAlta).toHaveBeenCalledWith({ episodeId: 'ep2', nota: 'Lesión resuelta' });
    expect(w.findComponent({ name: 'DarDeAlta' }).exists()).toBe(false);
    expect(w.emitted('respondida')).toHaveLength(1);
  });

  it('ya de alta: el botón está gris con el motivo, y no se puede responder', async () => {
    preparar({ episodio: { estado: 'alta', responsable_actual_id: 'yo' } });
    const w = await abrir();
    expect(alta(w).attributes('disabled')).toBeDefined();
    expect(alta(w).attributes('title')).toContain('ya está de alta');
    const responder = w.findAll('.ihead-actions button').find((b) => b.text().includes('Responder interconsulta'));
    expect(responder.attributes('title')).toContain('está de alta');
  });

  it('si el alta falla, el modal queda abierto con el error', async () => {
    preparar({ episodio: { estado: 'en_curso' } });
    api.darDeAlta.mockRejectedValue(new Error('No se pudo dar el alta: HTTP 403'));
    const w = await abrir();
    await alta(w).trigger('click');
    await w.findComponent({ name: 'DarDeAlta' }).find('form').trigger('submit');
    await flushPromises();
    expect(w.findComponent({ name: 'DarDeAlta' }).text()).toContain('HTTP 403');
  });
});

describe('IntakeChat — prioridad clínica en la franja (PAPER §34)', () => {
  const EDITOR = { id: 'yo', permissions: ['entity:12000000-0000-0000-0000-000000000000:record:edit_all'] };
  function montarCon(user = EDITOR) {
    return mount(IntakeChat, {
      props: { user },
      global: { stubs: {
        teleport: true, BotForm: true, DoctoProSearch: true,
        MessageContent: { props: ['content'], template: '<div class="mc">{{ content }}</div>' },
      } },
    });
  }
  const opcion = (w, v) => w.findAll('.iderivado .psel-opt').find((b) => b.text() === v);
  const quitar = (w) => w.find('.iderivado .psel-clear');

  it('muestra la prioridad actual de la consulta, con la guía en el tooltip', async () => {
    preparar({ episodio: { estado: 'en_curso', prioridad: 'Preferente' } });
    const w = await abrir(montarCon());
    expect(w.findAll('.iderivado .psel-opt').map((b) => b.text())).toEqual(['Urgente', 'Preferente', 'Programada']);
    expect(opcion(w, 'Preferente').attributes('aria-pressed')).toBe('true');
    expect(opcion(w, 'Preferente').classes()).toContain('on');
    expect(opcion(w, 'Urgente').attributes('aria-pressed')).toBe('false');
    expect(opcion(w, 'Urgente').attributes('title')).toContain('Situaciones orientadoras: erupción con compromiso general');
    expect(opcion(w, 'Urgente').attributes('title')).toContain('Conducta: valoración inmediata por el supervisor');
    expect(opcion(w, 'Urgente').classes()).toContain('prio-urgente');
    expect(quitar(w).attributes('disabled')).toBeUndefined();
  });

  it('elegir guarda directo en la consulta por el grupo g_prioridad y avisa a la lista', async () => {
    preparar({ episodio: { estado: 'en_curso' } });
    api.guardarGrupoFicha.mockResolvedValue({ ok: true, completitud: 40 });
    const conf = vi.spyOn(window, 'confirm');
    const w = await abrir(montarCon());
    expect(quitar(w).attributes('disabled')).toBeDefined();     // sin prioridad: nada que quitar
    await opcion(w, 'Urgente').trigger('click');
    await flushPromises();
    expect(conf).not.toHaveBeenCalled();
    expect(api.guardarGrupoFicha).toHaveBeenCalledWith({ groupId: 'g_prioridad', data: { prioridad: 'Urgente' }, episodeId: 'ep2', patientId: P });
    expect(opcion(w, 'Urgente').attributes('aria-pressed')).toBe('true');
    expect(w.emitted('respondida')).toHaveLength(1);
    conf.mockRestore();
  });

  it('«✕» quita la prioridad elegida y vuelve a la de por defecto (Programada)', async () => {
    preparar({ episodio: { estado: 'en_curso', prioridad: 'Programada' } });
    api.clearEpisodePriority.mockResolvedValue({ ok: true });
    const w = await abrir(montarCon());
    await quitar(w).trigger('click');
    await flushPromises();
    expect(api.clearEpisodePriority).toHaveBeenCalledWith('ep2');
    expect(api.guardarGrupoFicha).not.toHaveBeenCalled();
    expect(w.findAll('.iderivado .psel-opt.on').map((b) => b.text())).toEqual(['Programada']);
    expect(w.emitted('respondida')).toHaveLength(1);
  });

  it('mientras guarda queda gris; si falla lo dice en el chat y no avisa a la lista', async () => {
    preparar({ episodio: { estado: 'en_curso' } });
    let fallar;
    api.guardarGrupoFicha.mockReturnValue(new Promise((_, rej) => { fallar = rej; }));
    const w = await abrir(montarCon());
    await opcion(w, 'Preferente').trigger('click');
    await flushPromises();
    expect(opcion(w, 'Programada').attributes('disabled')).toBeDefined();
    expect(opcion(w, 'Programada').attributes('title')).toBe('Guardando…');
    fallar(new Error('sin red'));
    await flushPromises();
    expect(opcion(w, 'Programada').attributes('disabled')).toBeUndefined();
    expect(w.emitted('respondida')).toBeUndefined();
    expect(turnos(w).some((t) => t.includes('No se pudo guardar la prioridad: sin red'))).toBe(true);
  });

  it('de alta: las opciones se ven grises con el motivo', async () => {
    preparar({ episodio: { estado: 'alta', prioridad: 'Urgente' } });
    const w = await abrir(montarCon());
    expect(opcion(w, 'Programada').attributes('disabled')).toBeDefined();
    expect(opcion(w, 'Programada').attributes('title')).toBe('El paciente está de alta: si vuelve, abre una consulta nueva');
    expect(opcion(w, 'Urgente').attributes('aria-pressed')).toBe('true');   // el valor se sigue viendo
    expect(quitar(w).attributes('disabled')).toBeDefined();
  });

  it('mientras carga el episodio, gris con «Cargando…»', async () => {
    preparar({ episodio: { estado: 'en_curso' } });
    api.obtenerEntidad.mockReturnValue(new Promise(() => {}));
    const w = await abrir(montarCon());
    expect(opcion(w, 'Urgente').attributes('disabled')).toBeDefined();
    expect(opcion(w, 'Urgente').attributes('title')).toBe('Cargando el estado de la consulta…');
  });

  it('si falla la lectura del estado, se reintenta sola hasta tenerlo (PAPER §44)', async () => {
    vi.useFakeTimers();
    try {
      preparar({ episodio: { estado: 'en_curso' } });
      api.obtenerEntidad.mockRejectedValue(new Error('sin red'));
      const w = await abrir(montarCon());
      expect(opcion(w, 'Urgente').attributes('title')).toBe('Cargando el estado de la consulta…');
      await vi.advanceTimersByTimeAsync(2100);          // sigue fallando: reintento a los 4 s
      expect(opcion(w, 'Urgente').attributes('disabled')).toBeDefined();
      api.obtenerEntidad.mockResolvedValue({ id: 'ep2', data: { estado: 'en_curso' } });
      await vi.advanceTimersByTimeAsync(4100);
      expect(opcion(w, 'Urgente').attributes('disabled')).toBeUndefined();
      w.unmount();
    } finally { vi.useRealTimers(); }
  });

  it('sin consulta no hay franja; sin permiso de editar episodios el selector no está', async () => {
    preparar({ hilo: [], activacion: { session_id: 's1', bookmarks: [], active_episode_id: null } });
    let w = await abrir(montarCon());
    expect(w.find('.psel').exists()).toBe(false);
    preparar({ episodio: { estado: 'en_curso' } });
    w = await abrir(montarCon({ id: 'yo', permissions: [] }));
    expect(w.find('.iderivado').exists()).toBe(true);
    expect(w.find('.psel').exists()).toBe(false);
  });
});

describe('IntakeChat — cerrar la consulta (PAPER §43.5)', () => {
  const EDITOR = { id: 'yo', permissions: ['entity:12000000-0000-0000-0000-000000000000:record:edit_all'] };
  const montarCon = (user = EDITOR) => mount(IntakeChat, {
    props: { user },
    global: { stubs: {
      teleport: true, BotForm: true, DoctoProSearch: true,
      MessageContent: { props: ['content'], template: '<div class="mc">{{ content }}</div>' },
    } },
  });
  const cerrar = (w) => w.find('[data-test="cerrar-consulta"]');

  it('está en la barra de «Revisado» y cierra sin confirmar: avisa, relee y recarga la lista', async () => {
    api.cerrarConsulta.mockResolvedValue({ ok: true });
    const conf = vi.spyOn(window, 'confirm');
    const w = await abrir(montarCon());
    expect(cerrar(w).exists()).toBe(true);
    expect(cerrar(w).element.closest('.iderivado')).not.toBeNull();
    expect(cerrar(w).attributes('disabled')).toBeUndefined();
    api.obtenerEntidad.mockResolvedValue({ id: 'ep2', data: { estado: 'cerrado' } });
    await cerrar(w).trigger('click');
    await flushPromises();
    expect(conf).not.toHaveBeenCalled();
    expect(api.cerrarConsulta).toHaveBeenCalledWith('ep2');
    expect(turnos(w).join(' ')).toContain('Consulta cerrada');
    expect(w.emitted('respondida')).toHaveLength(1);
    // Ya cerrada: el botón sigue, gris y con el motivo.
    expect(cerrar(w).attributes('disabled')).toBeDefined();
    expect(cerrar(w).attributes('title')).toBe('Esta consulta ya está cerrada');
    conf.mockRestore();
  });

  it('respondida se puede cerrar; de alta, gris con el motivo', async () => {
    preparar({ episodio: { estado: 'respondida' } });
    let w = await abrir(montarCon());
    expect(cerrar(w).attributes('disabled')).toBeUndefined();
    preparar({ episodio: { estado: 'alta' } });
    w = await abrir(montarCon());
    expect(cerrar(w).attributes('disabled')).toBeDefined();
    expect(cerrar(w).attributes('title')).toContain('de alta');
  });

  it('si falla lo dice en el chat y no recarga la lista', async () => {
    api.cerrarConsulta.mockRejectedValue(new Error('sin red'));
    const w = await abrir(montarCon());
    await cerrar(w).trigger('click');
    await flushPromises();
    expect(turnos(w).join(' ')).toContain('No se pudo cerrar la consulta: sin red');
    expect(w.emitted('respondida')).toBeUndefined();
  });

  it('a quien no puede editar consultas no se le muestra (excepción por permisos)', async () => {
    const w = await abrir(montarCon({ id: 'yo', permissions: [] }));
    expect(cerrar(w).exists()).toBe(false);
  });
});

describe('IntakeChat — el hilo como registro del caso (PAPER §46)', () => {
  const EVENTO = {
    kind: 'evento', id: 'c1', type: 'observacion', ts: '2026-10-08T12:30:00Z', author_id: 'u3', author_name: 'Dra. Vázquez',
    self: false, episode_id: 'ep2', evolution_id: 'ev9', title: 'escribió una observación en la evolución', body: 'Comentario de la tratante',
    fields: [], link: { section: 'evolucion', episode_id: 'ep2', evolution_id: 'ev9' },
  };
  const PARTICIPANTES = [
    { id: 'u3', name: 'Dra. Vázquez', roles: ['escribió una observación'], last_at: '2026-10-08T12:30:00Z' },
    { id: 'u2', name: 'Dra. Colega', roles: ['escribió en el chat'], last_at: '2026-10-08T12:00:00Z' },
  ];

  it('la observación sale como tarjeta firmada, y su enlace pide abrir la fila', async () => {
    api.getPatientThread.mockResolvedValue({ messages: [...HILO, EVENTO], participants: PARTICIPANTES });
    const w = await abrir();
    const ev = w.find('[data-test="evento"]');
    expect(ev.text()).toContain('Dra. Vázquez');
    expect(ev.text()).toContain('Comentario de la tratante');
    await ev.find('[data-test="evento-link"]').trigger('click');
    expect(w.emitted('enlace')[0][0]).toEqual({ section: 'evolucion', episode_id: 'ep2', evolution_id: 'ev9' });
  });

  it('el evento propio nombra al autor con «(tú)», no «Tú derivó»', async () => {
    api.getPatientThread.mockResolvedValue({ messages: [...HILO, { ...EVENTO, self: true, author_name: 'Dr. Primario', type: 'derivacion', title: 'derivó la consulta a Dra. Vázquez' }] });
    const w = await abrir();
    const t = w.find('[data-test="evento"]').text();
    expect(t).toContain('Dr. Primario (tú) derivó la consulta');
    expect(t).not.toContain('Tú derivó');
  });

  it('el evento no se come la etiqueta del siguiente mensaje del mismo autor', async () => {
    api.getPatientThread.mockResolvedValue({ messages: [...HILO, { ...EVENTO, author_id: 'u2' }, msg('y además', { author_id: 'u2', author_name: 'Dra. Colega' })] });
    const w = await abrir();
    expect(w.findAll('.iturn-sender').map((s) => s.text())).toContain('Dra. Colega');
    expect(w.findAll('.iturn-sender').length).toBeGreaterThanOrEqual(3);
  });

  it('participantes y presencia: quién lo tiene abierto va primero, con «viendo ahora»', async () => {
    api.getPatientThread.mockResolvedValue({ messages: HILO, participants: PARTICIPANTES });
    api.getPresence.mockResolvedValue({ ok: true, viewing: [{ id: 'u2', name: 'Dra. Colega' }], online: [{ id: 'u2', name: 'Dra. Colega' }] });
    const w = await abrir();
    await flushPromises();
    expect(api.reportPresence).toHaveBeenCalledWith(P);
    const chips = w.findAll('.ipart-chip');
    expect(chips.map((c) => c.text())).toEqual(['Dra. Colegaviendo ahora', 'Dra. Vázquez']);
    expect(chips[0].classes()).toContain('online');
    await chips[1].trigger('click');
    expect(w.find('[data-test="participante-detalle"]').text()).toContain('escribió una observación');
  });

  it('al desmontarse dice que ya no tiene al paciente abierto', async () => {
    const w = await abrir();
    await flushPromises();
    api.reportPresence.mockClear();
    w.unmount();
    expect(api.reportPresence).toHaveBeenCalledWith(null);
  });
});
