/**
 * Rutas de la app médica.
 *
 * HASH Y NO HISTORY, a propósito: esto corre también como app nativa Android
 * (Capacitor), donde no hay servidor que reescriba las rutas — con `history` una
 * recarga o un enlace profundo darían 404. Con hash funciona igual en el navegador
 * y en el APK, y la URL sigue siendo compartible:
 *   https://casos.cepi.ec/#/casos/caso/<id>
 *
 * El portal de casos y telemedicina son dos superficies de la MISMA app (PAPER §22),
 * así que comparten router: `/chat` y `/casos` son ramas, no aplicaciones distintas.
 */
import { createRouter, createWebHashHistory } from 'vue-router';

// Importaciones DIRECTAS y no diferidas: con componentes async, Vue entra en su
// camino de hidratación y revienta con `locateNonHydratedAsyncRoot`. La app es
// pequeña y ya carga entera hoy; partir el bundle no vale una pantalla en blanco.
import ChatShell from './components/ChatShell.vue';
import CasosShell from './components/CasosShell.vue';
import Profile from './components/Profile.vue';
import AjustesNotificaciones from './components/AjustesNotificaciones.vue';
import Galeria from './components/Galeria.vue';
import Calendario from './components/Calendario.vue';
import Reportes from './components/Reportes.vue';
import CalificarAtencion from './components/CalificarAtencion.vue';

/**
 * Telemedicina y casos son plataformas distintas (decisión del dueño, 2026-11-09): desde
 * telemedicina.cepi.ec (y la app) no se entra al portal de casos. En local (localhost,
 * 127.0.0.1) siguen las dos para poder probarlas.
 */
export function casosAllowedHere(host = typeof location !== 'undefined' ? location.hostname : '') {
  return !/^telemedicina\./i.test(host);
}

/** Con qué arranca quien entra sin ruta: lo decide el dominio por el que llegó. */
export function inicioSegunHost() {
  const enCasos = typeof location !== 'undefined' && /^casos\./i.test(location.hostname);
  return enCasos ? '/casos' : '/chat';
}

const routes = [
  { path: '/', redirect: () => inicioSegunHost() },
  { path: '/chat', name: 'chat', component: ChatShell, meta: { auth: true, marca: 'Telemedicina' } },
  // El paciente abierto va en la URL (y la sección, salvo Chat que es la de entrada):
  //   #/chat/<uuid>   #/chat/<uuid>/ficha   #/chat/<uuid>/imagenes
  // Mismo componente que `/chat`: el router reutiliza la instancia y ChatShell pinta
  // lo que diga la ruta, igual que CasosShell.
  { path: '/chat/:patientId/:seccion(ficha|evolucion|imagenes)?', name: 'chat-paciente', component: ChatShell, meta: { auth: true, marca: 'Telemedicina' } },
  { path: '/casos', name: 'casos', component: CasosShell, meta: { auth: true, marca: 'Casos' } },
  // El caso y el paciente son la MISMA vista con distinto foco: el shell lee los
  // params. Rutas separadas y no una con query para que el enlace se lea solo.
  { path: '/casos/caso/:episodeId', name: 'caso', component: CasosShell, props: true, meta: { auth: true, marca: 'Casos' } },
  { path: '/casos/paciente/:patientId', name: 'paciente', component: CasosShell, props: true, meta: { auth: true, marca: 'Casos' } },
  { path: '/galeria', name: 'galeria', component: Galeria, meta: { auth: true, marca: 'Galería' } },
  // Los turnos (PAPER §32) se ven y se editan en el Calendario desde 2026-12-03 (§32.3).
  { path: '/turnos', redirect: '/calendario' },
  // Citas, cirugías, controles y turnos en un solo calendario (PAPER §40). Reemplaza a
  // Controles (§33): el enlace viejo sigue sirviendo.
  { path: '/calendario', name: 'calendario', component: Calendario, meta: { auth: true, marca: 'Calendario' } },
  { path: '/controles', redirect: '/calendario' },
  // Consultas filtradas y agrupadas en gráficos, y el listado de pacientes (PAPER §41).
  { path: '/reportes', name: 'reportes', component: Reportes, meta: { auth: true, marca: 'Reportes' } },
  { path: '/perfil', name: 'perfil', component: Profile, meta: { auth: true, marca: 'Mi perfil' } },
  { path: '/notificaciones', name: 'notificaciones', component: AjustesNotificaciones, meta: { auth: true, marca: 'Notificaciones' } },
  // Pública: la abre el QR impreso en la clínica, en el teléfono del paciente (PAPER §29).
  //   https://telemedicina.cepi.ec/#/calificar
  { path: '/calificar', name: 'calificar', component: CalificarAtencion, meta: { public: true, marca: 'Califica tu atención' } },
  // Sin sesión no hay ruta propia: el login lo pinta App.vue por encima de todo. Se
  // deja el catch-all para que una URL vieja o mal escrita no deje la pantalla vacía.
  { path: '/:pathMatch(.*)*', redirect: () => inicioSegunHost() },
];

export const router = createRouter({ history: createWebHashHistory(), routes });
router.beforeEach((to) => {
  if (String(to.path).startsWith('/casos') && !casosAllowedHere()) return '/chat';
  return true;
});
export default router;
