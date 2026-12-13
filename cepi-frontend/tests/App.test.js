import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createRouter, createMemoryHistory } from 'vue-router';
import { h, defineComponent } from 'vue';

vi.mock('../src/api.js', () => ({ whoami: vi.fn(), logout: vi.fn(), switchOrg: vi.fn(), obtenerEntidad: vi.fn(), acceptTerms: vi.fn() }));
vi.mock('../src/pwa.js', () => ({ enableWebPush: vi.fn() }));
vi.mock('../src/router.js', () => ({
  inicioSegunHost: () => (/^casos\./i.test(window.location.hostname) ? '/casos' : '/chat'),
  casosAllowedHere: () => true,
}));
import * as api from '../src/api.js';
import { enableWebPush } from '../src/pwa.js';
import App from '../src/App.vue';
import { updateAvailable } from '../src/appUpdate.js';
const TERMS_VERSION = '2026-11-15';

const doble = (name, emits = [], props = []) => defineComponent({ name, props, emits, render: () => h('div', { class: 'd-' + name }) });
const Login = doble('Login', ['logged-in', 'go-register']);
const Register = doble('Register', ['go-login', 'registered']);
const VerifyEmail = doble('VerifyEmail', ['done'], ['email']);
const PendingApproval = doble('PendingApproval', ['logout']);
const Notifications = doble('Notifications', ['open'], ['user']);
const Pantalla = doble('Pantalla', ['head', 'back', 'aviso', 'saved', 'logout'], ['user']);

const USUARIO = { id: 'u1', email: 'ana@cepi.ec', role: 'medico_primario', terms_version: TERMS_VERSION, org_id: 'o1', permissions: [], orgs: [{ id: 'o1', name: 'CEPI Telemedicina' }, { id: 'o2', name: 'CEPI Consultorio' }] };

async function montar({ ruta = '/chat', token = 'tok' } = {}) {
  if (token) localStorage.setItem('cepi.jwt', token);
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/chat', name: 'chat', component: Pantalla, meta: { marca: 'Telemedicina' } },
    { path: '/chat/:patientId', name: 'chat-paciente', component: Pantalla, meta: { marca: 'Telemedicina' } },
    { path: '/casos', name: 'casos', component: Pantalla, meta: { marca: 'Casos' } },
    { path: '/casos/caso/:episodeId', name: 'caso', component: Pantalla, meta: { marca: 'Casos' } },
    { path: '/galeria', name: 'galeria', component: Pantalla, meta: { marca: 'Galería' } },
    { path: '/calendario', name: 'calendario', component: Pantalla, meta: { marca: 'Calendario' } },
    { path: '/reportes', name: 'reportes', component: Pantalla, meta: { marca: 'Reportes' } },
    { path: '/perfil', name: 'perfil', component: Pantalla, meta: { marca: 'Mi perfil' } },
    { path: '/calificar', name: 'calificar', component: Pantalla, meta: { public: true } },
  ] });
  await router.push(ruta);
  const w = mount(App, { global: { plugins: [router], stubs: { Login, Register, VerifyEmail, PendingApproval, Notifications } } });
  await flushPromises();
  return { w, router };
}
const boton = (w, texto) => w.findAll('.user button').find((b) => b.text().includes(texto));

let recargas;
beforeEach(() => {
  vi.useFakeTimers();
  recargas = 0;
  Object.defineProperty(window, 'location', { value: { hostname: 'telemedicina.cepi.ec', protocol: 'https:', reload: () => { recargas++; } }, configurable: true, writable: true });
  // terminos.json dice la versión vigente (PAPER §37).
  globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ version: TERMS_VERSION }) });
  api.whoami.mockResolvedValue({ token: 'renovado', user: USUARIO });
  api.logout.mockImplementation(() => { localStorage.removeItem('cepi.jwt'); });
});
afterEach(() => { vi.useRealTimers(); });

describe('App — sesión', () => {
  it('una página pública (calificar por QR) se ve sin sesión, sin ingreso ni barra', async () => {
    const { w } = await montar({ ruta: '/calificar', token: null });
    expect(w.findComponent(Pantalla).exists()).toBe(true);
    expect(w.findComponent(Login).exists()).toBe(false);
    expect(w.find('.topbar').exists()).toBe(false);
  });


  it('sin token muestra el ingreso y no consulta al servidor', async () => {
    const { w } = await montar({ token: null });
    expect(w.findComponent(Login).exists()).toBe(true);
    expect(api.whoami).not.toHaveBeenCalled();
    expect(w.findComponent(Pantalla).exists()).toBe(false);
  });

  it('con token valida la sesión, guarda el token renovado y entra', async () => {
    const { w } = await montar();
    expect(localStorage.getItem('cepi.jwt')).toBe('renovado');
    expect(w.findComponent(Pantalla).props('user')).toEqual(USUARIO);
    expect(w.find('.user-id').text()).toBe('ana@cepi.ec · medico_primario');
    expect(w.find('.brand').text()).toBe('Telemedicina');
  });

  it('mientras valida NO pinta el ingreso: dice "Abriendo tu sesión…"', async () => {
    api.whoami.mockReturnValue(new Promise(() => {}));
    const { w } = await montar();
    expect(w.find('.sesion-estado').text()).toBe('Abriendo tu sesión…');
    expect(w.findComponent(Login).exists()).toBe(false);
  });

  it('un 401 cierra la sesión y lleva al ingreso', async () => {
    api.whoami.mockRejectedValue(Object.assign(new Error('expirada'), { status: 401 }));
    const { w } = await montar();
    expect(api.logout).toHaveBeenCalled();
    expect(w.findComponent(Login).exists()).toBe(true);
  });

  it('un fallo que no es 401 (sin red, 503) NO cierra la sesión: ofrece reintentar', async () => {
    api.whoami.mockRejectedValueOnce(Object.assign(new Error('HTTP 503'), { status: 503 }));
    const { w } = await montar();
    expect(api.logout).not.toHaveBeenCalled();
    expect(localStorage.getItem('cepi.jwt')).toBe('tok');
    expect(w.find('.sesion-estado').text()).toContain('No se pudo validar tu sesión: HTTP 503');
    expect(w.findComponent(Login).exists()).toBe(false);
    await w.find('.sesion-acciones button').trigger('click');
    await flushPromises();
    expect(w.findComponent(Pantalla).exists()).toBe(true);
  });

  it('al volver la red reintenta sola', async () => {
    api.whoami.mockRejectedValueOnce(new Error('Failed to fetch'));
    const { w } = await montar();
    window.dispatchEvent(new Event('online'));
    await flushPromises();
    expect(w.findComponent(Pantalla).exists()).toBe(true);
  });

  it('tras ingresar valida y entra; cerrar sesión vuelve al ingreso', async () => {
    const { w } = await montar({ token: null });
    localStorage.setItem('cepi.jwt', 'nuevo');
    w.findComponent(Login).vm.$emit('logged-in');
    await flushPromises();
    expect(w.findComponent(Pantalla).exists()).toBe(true);
    w.findComponent(Pantalla).vm.$emit('logout');
    await flushPromises();
    expect(api.logout).toHaveBeenCalled();
    expect(w.findComponent(Login).exists()).toBe(true);
  });

  it('una cuenta pendiente ve solo la pantalla de espera', async () => {
    api.whoami.mockResolvedValue({ user: { ...USUARIO, role: 'pendiente' } });
    const { w } = await montar();
    expect(w.findComponent(PendingApproval).exists()).toBe(true);
    expect(w.find('.topbar').exists()).toBe(false);
  });

  it('registro → verificación → ingreso', async () => {
    const { w } = await montar({ token: null });
    w.findComponent(Login).vm.$emit('go-register');
    await flushPromises();
    w.findComponent(Register).vm.$emit('registered', 'ana@cepi.ec');
    await flushPromises();
    expect(w.findComponent(VerifyEmail).props('email')).toBe('ana@cepi.ec');
    w.findComponent(VerifyEmail).vm.$emit('done');
    await flushPromises();
    expect(w.findComponent(Login).exists()).toBe(true);
  });
});

describe('App — organización', () => {
  it('con varias orgs hay selector; cambiar pide el cambio, bloquea la pantalla y recarga', async () => {
    api.switchOrg.mockResolvedValue({ token: 't2' });
    const { w } = await montar();
    const selector = w.find('.org-switch');
    expect(selector.findAll('option').map((o) => o.text())).toEqual(['🏥 CEPI Telemedicina', '🏥 CEPI Consultorio']);
    selector.element.value = 'o2';
    await selector.trigger('change');
    expect(w.find('.org-cambiando').text()).toBe('Cambiando de organización…');
    expect(w.find('.org-switch').element.disabled).toBe(true);
    await flushPromises();
    expect(api.switchOrg).toHaveBeenCalledWith('o2');
    expect(recargas).toBe(1);
  });

  it('si el cambio falla avisa y deja todo como estaba', async () => {
    api.switchOrg.mockRejectedValue(new Error('HTTP 403'));
    const { w } = await montar();
    w.find('.org-switch').element.value = 'o2';
    await w.find('.org-switch').trigger('change');
    await flushPromises();
    expect(recargas).toBe(0);
    expect(w.find('.org-cambiando').exists()).toBe(false);
    expect(w.find('.notif-toast').text()).toBe('No se pudo cambiar de organización.');
  });

  it('elegir la misma org no hace nada', async () => {
    const { w } = await montar();
    w.find('.org-switch').element.value = 'o1';
    await w.find('.org-switch').trigger('change');
    expect(api.switchOrg).not.toHaveBeenCalled();
  });

  it('con una sola org se muestra su nombre, sin selector', async () => {
    api.whoami.mockResolvedValue({ user: { ...USUARIO, orgs: [USUARIO.orgs[0]] } });
    const { w } = await montar();
    expect(w.find('.org-switch').exists()).toBe(false);
    expect(w.find('.org-chip').text()).toBe('🏥 CEPI Telemedicina');
  });
});

describe('App — menú', () => {
  it('Perfil, Casos y Galería navegan; la marca sigue a la ruta', async () => {
    const { w, router } = await montar();
    await boton(w, 'Casos').trigger('click'); await flushPromises();
    expect(router.currentRoute.value.path).toBe('/casos');
    expect(w.find('.brand').text()).toBe('Casos');
    await boton(w, 'Telemedicina').trigger('click'); await flushPromises();
    expect(router.currentRoute.value.path).toBe('/chat');
    await boton(w, 'Galería').trigger('click'); await flushPromises();
    expect(router.currentRoute.value.path).toBe('/galeria');
    await boton(w, 'Perfil').trigger('click'); await flushPromises();
    expect(router.currentRoute.value.path).toBe('/perfil');
    await boton(w, 'Volver').trigger('click'); await flushPromises();
    expect(router.currentRoute.value.path).toBe('/chat');
  });

  it('desde Galería, Calendario y Reportes «Pacientes» vuelve a la lista; en el chat no está', async () => {
    const { w, router } = await montar();
    expect(w.find('[data-test="ir-pacientes"]').exists()).toBe(false);
    for (const ruta of ['/galeria', '/calendario', '/reportes']) {
      await router.push(ruta); await flushPromises();
      await w.find('[data-test="ir-pacientes"]').trigger('click'); await flushPromises();
      expect(router.currentRoute.value.path).toBe('/chat');
    }
  });

  it('en casos.* el inicio es Casos: no se agrega «Pacientes»', async () => {
    window.location.hostname = 'casos.cepi.ec';
    const { w } = await montar({ ruta: '/reportes' });
    expect(w.find('[data-test="ir-pacientes"]').exists()).toBe(false);
    expect(boton(w, 'Casos')).toBeTruthy();
  });

  it('salir del chat con un paciente abierto devuelve el burger del topbar', async () => {
    const { w, router } = await montar();
    w.findComponent(Pantalla).vm.$emit('head', true);
    await flushPromises();
    expect(w.find('.top-burger').exists()).toBe(false);
    await router.push('/reportes'); await flushPromises();
    expect(w.find('.top-burger').exists()).toBe(true);
  });

  it('"Admin ↗" está siempre: gris con el motivo para quien no administra', async () => {
    const { w } = await montar();
    expect(boton(w, 'Admin').element.disabled).toBe(true);
    expect(boton(w, 'Admin').attributes('title')).toContain('Solo el superadministrador o el admin de una organización');
  });

  it('el admin de una org o el superadmin abren la consola del mismo dominio en otra pestaña', async () => {
    const abrir = vi.spyOn(window, 'open').mockImplementation(() => null);
    api.whoami.mockResolvedValue({ user: { ...USUARIO, orgs: [{ id: 'o1', name: 'X', role_in_org: 'admin' }] } });
    const { w } = await montar();
    await boton(w, 'Admin').trigger('click');
    expect(abrir).toHaveBeenCalledWith('https://console.cepi.ec', '_blank', 'noopener');
    api.whoami.mockResolvedValue({ user: { ...USUARIO, permissions: ['*:*:*:*'] } });
    window.location.hostname = 'localhost';
    const otra = await montar();
    await boton(otra.w, 'Admin').trigger('click');
    expect(abrir).toHaveBeenLastCalledWith('http://localhost:5175', '_blank', 'noopener');
  });

  it('con paciente abierto el chat toma el burger: el del topbar se retira', async () => {
    const { w } = await montar();
    expect(w.find('.top-burger').exists()).toBe(true);
    w.findComponent(Pantalla).vm.$emit('head', true);
    await flushPromises();
    expect(w.find('.top-burger').exists()).toBe(false);
  });

  describe('acciones del topbar que no caben', () => {
    // jsdom no mide: cada hijo del topbar ocupa 100 px y el topbar `width`.
    let width;
    beforeEach(() => {
      width = 3000;
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100);
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function () {
        return this.classList.contains('topbar') ? width : 0;
      });
    });
    afterEach(() => { vi.restoreAllMocks(); window.innerWidth = 1024; });

    it('en el teléfono van siempre al burger', async () => {
      window.innerWidth = 400;
      const { w } = await montar();
      expect(w.find('.topbar').classes()).toContain('compact');
    });

    it('en tablet pasan al burger si no caben y vuelven a la fila cuando hay sitio', async () => {
      window.innerWidth = 1024;
      const { w } = await montar();
      expect(w.find('.topbar').classes()).not.toContain('compact');
      width = 500;
      window.dispatchEvent(new Event('resize'));
      await flushPromises();
      expect(w.find('.topbar').classes()).toContain('compact');
      width = 3000;
      window.dispatchEvent(new Event('resize'));
      await flushPromises();
      expect(w.find('.topbar').classes()).not.toContain('compact');
    });
  });

  it('el perfil guardado actualiza el nombre en pantalla', async () => {
    const { w } = await montar({ ruta: '/perfil' });
    w.findComponent(Pantalla).vm.$emit('saved', { email: 'nueva@cepi.ec' });
    await flushPromises();
    expect(w.find('.user-id').text()).toBe('nueva@cepi.ec · medico_primario');
  });
});

describe('App — avisos y notificaciones', () => {
  it('un aviso de la pantalla se muestra y se va solo a los 7 s', async () => {
    const { w } = await montar();
    w.findComponent(Pantalla).vm.$emit('aviso', 'Ese paciente no existe');
    await flushPromises();
    expect(w.find('.notif-toast').text()).toBe('Ese paciente no existe');
    await vi.advanceTimersByTimeAsync(7000);
    expect(w.find('.notif-toast').exists()).toBe(false);
  });

  it('una push en primer plano se muestra como aviso', async () => {
    const { w } = await montar();
    window.dispatchEvent(new CustomEvent('cepi:push-en-primer-plano', { detail: { title: 'Derivación', body: 'Ana Pérez' } }));
    await flushPromises();
    expect(w.find('.notif-toast').text()).toBe('Derivación — Ana Pérez');
  });

  it('abrir un aviso de la campana lleva al paciente', async () => {
    const { w, router } = await montar();
    w.findComponent(Notifications).vm.$emit('open', { id: 'p7' });
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe('/chat/p7');
  });

  it('tocar una push abre lo que la originó: un episodio va al portal, un paciente a su chat', async () => {
    const { router } = await montar();
    api.obtenerEntidad.mockResolvedValue({ entity_id: '12000000-0000-0000-0000-000000000000' });
    window.dispatchEvent(new CustomEvent('cepi:open-entity', { detail: { entityId: 'e5' } }));
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe('/casos/caso/e5');
    api.obtenerEntidad.mockResolvedValue({ entity_id: '11000000-0000-0000-0000-000000000000' });
    window.dispatchEvent(new CustomEvent('cepi:open-entity', { detail: { entityId: 'p5' } }));
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe('/chat/p5');
  });

  it('una push de algo que no se puede resolver deja la app donde estaba', async () => {
    const { router } = await montar();
    api.obtenerEntidad.mockRejectedValue(new Error('HTTP 403'));
    window.dispatchEvent(new CustomEvent('cepi:open-entity', { detail: { entityId: 'x' } }));
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe('/chat');
  });

  it('"Activar" notificaciones pide el permiso y muestra el resultado', async () => {
    enableWebPush.mockResolvedValue('Notificaciones activadas ✔');
    const { w } = await montar();
    await boton(w, 'Activar').trigger('click');
    await flushPromises();
    expect(enableWebPush).toHaveBeenCalled();
    expect(w.find('.notif-toast').text()).toBe('Notificaciones activadas ✔');
  });
});

describe('App — instalar la app', () => {
  const uaOriginal = navigator.userAgent;
  const conUA = (ua) => Object.defineProperty(window.navigator, 'userAgent', { value: ua, configurable: true });
  afterEach(() => { conUA(uaOriginal); vi.restoreAllMocks(); });

  it('en Android abre la ficha de Play', async () => {
    conUA('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36');
    const abrir = vi.spyOn(window, 'open').mockImplementation(() => null);
    const { w } = await montar();
    await boton(w, 'Instalar app').trigger('click');
    expect(abrir).toHaveBeenCalledWith('https://play.google.com/store/apps/details?id=ec.cepi.telemedicina', '_blank', 'noopener');
  });

  it('en iPhone abre el App Store', async () => {
    conUA('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1');
    const abrir = vi.spyOn(window, 'open').mockImplementation(() => null);
    const { w } = await montar();
    await boton(w, 'Instalar app').trigger('click');
    expect(abrir).toHaveBeenCalledWith('https://apps.apple.com/app/cepi-telemedicina/id6812936715', '_blank', 'noopener');
  });

  it('en el escritorio sin PWA instalable no hay botón', async () => {
    conUA('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130 Safari/537.36');
    const { w } = await montar();
    expect(boton(w, 'Instalar app')).toBeUndefined();
  });
});


describe('App — términos y condiciones (PAPER §37)', () => {
  it('sin términos aceptados muestra solo el modal: ni barra ni pantalla', async () => {
    api.whoami.mockResolvedValue({ token: 'renovado', user: { ...USUARIO, terms_version: null } });
    const { w } = await montar();
    expect(w.find('.terminos').exists()).toBe(true);
    expect(w.find('.topbar').exists()).toBe(false);
    expect(w.findComponent(Pantalla).exists()).toBe(false);
  });

  it('con una versión vieja también lo pide, y avisa que cambiaron', async () => {
    api.whoami.mockResolvedValue({ token: 'renovado', user: { ...USUARIO, terms_version: '2000-01-01' } });
    const { w } = await montar();
    expect(w.find('.terminos').text()).toContain('cambiaron');
  });

  it('el usuario pendiente de aprobación también tiene que aceptarlos primero', async () => {
    api.whoami.mockResolvedValue({ token: 'renovado', user: { ...USUARIO, role: 'pendiente', terms_version: null } });
    const { w } = await montar();
    expect(w.find('.terminos').exists()).toBe(true);
    expect(w.findComponent(PendingApproval).exists()).toBe(false);
  });

  it('«Acepto» guarda la versión vigente y entra a la app', async () => {
    api.whoami.mockResolvedValue({ token: 'renovado', user: { ...USUARIO, terms_version: null } });
    api.acceptTerms.mockResolvedValue({ token: 't2', user: USUARIO });
    const { w } = await montar();
    const aceptar = w.find('.terminos .aceptar');
    expect(aceptar.attributes('disabled')).toBeDefined();
    await w.find('.terminos input[type=checkbox]').setValue(true);
    expect(aceptar.attributes('disabled')).toBeUndefined();
    await aceptar.trigger('click');
    await flushPromises();
    expect(api.acceptTerms).toHaveBeenCalledWith(TERMS_VERSION);
    expect(w.find('.terminos').exists()).toBe(false);
    expect(w.findComponent(Pantalla).exists()).toBe(true);
  });

  it('si no se puede guardar, sigue en el modal con el error', async () => {
    api.whoami.mockResolvedValue({ token: 'renovado', user: { ...USUARIO, terms_version: null } });
    api.acceptTerms.mockRejectedValue(new Error('HTTP 500'));
    const { w } = await montar();
    await w.find('.terminos input[type=checkbox]').setValue(true);
    await w.find('.terminos .aceptar').trigger('click');
    await flushPromises();
    expect(w.find('.terminos .error').text()).toContain('HTTP 500');
    expect(w.findComponent(Pantalla).exists()).toBe(false);
  });

  it('«No acepto» cierra la sesión y vuelve al ingreso', async () => {
    api.whoami.mockResolvedValue({ token: 'renovado', user: { ...USUARIO, terms_version: null } });
    const { w } = await montar();
    await w.find('.terminos .secundario').trigger('click');
    await flushPromises();
    expect(api.logout).toHaveBeenCalled();
    expect(localStorage.getItem('cepi.jwt')).toBeNull();
    expect(w.find('.terminos').exists()).toBe(false);
    expect(w.findComponent(Login).exists()).toBe(true);
  });

  it('una versión nueva en terminos.json vuelve a pedirlos y se guarda esa versión', async () => {
    globalThis.fetch.mockResolvedValue({ ok: true, json: async () => ({ version: '2027-01-01' }) });
    {
      api.acceptTerms.mockResolvedValue({ token: 't2', user: { ...USUARIO, terms_version: '2027-01-01' } });
      const { w } = await montar();
      expect(globalThis.fetch).toHaveBeenCalledWith('/terminos.json', { cache: 'no-store' });
      expect(w.find('.terminos').text()).toContain('cambiaron');
      await w.find('.terminos input[type=checkbox]').setValue(true);
      await w.find('.terminos .aceptar').trigger('click');
      await flushPromises();
      expect(api.acceptTerms).toHaveBeenCalledWith('2027-01-01');
      expect(w.findComponent(Pantalla).exists()).toBe(true);
    }
  });
});

describe('App — versión nueva (PAPER §44)', () => {
  afterEach(() => { updateAvailable.value = false; });
  it('muestra la franja; «Actualizar» recarga y «✕» la oculta', async () => {
    const { w } = await montar();
    expect(w.find('.update-bar').exists()).toBe(false);
    updateAvailable.value = true;
    await flushPromises();
    expect(w.find('.update-bar').text()).toContain('Hay una versión nueva');
    expect(recargas).toBe(0);
    await w.find('.update-go').trigger('click');
    expect(recargas).toBe(1);
    await w.find('.update-x').trigger('click');
    expect(w.find('.update-bar').exists()).toBe(false);
  });
});
