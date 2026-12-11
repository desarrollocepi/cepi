/**
 * Avisos de cambio en vivo (PAPER §43.2).
 *
 * Un solo stream SSE por pestaña contra `GET /api/events`. Se abre con fetch y no con
 * EventSource porque EventSource no manda la cabecera Authorization (y el token en la
 * URL quedaría en los logs de nginx).
 *
 * Cada aviso trae solo ids: `{k, op, id, def, org, e, parent, refs}`. Quien escucha
 * decide si le toca (`touches`) y relee por la API lo que tiene en pantalla.
 *
 * Si el stream se corta, reconecta con espera creciente (1 s → 15 s) y, al volver,
 * emite `{k: 'resync'}`: en el corte se pudieron perder avisos y hay que releer todo.
 *
 * `document.documentElement.dataset.realtime` queda en `on` / `off`: la UI y los tests
 * e2e saben si la conexión está viva.
 */

const listeners = new Set();
let ctrl = null;
let running = false;
let retryMs = 1000;
let retryTimer = null;
let connectedOnce = false;
let myUserId = null;
let watchdog = null;
// El servidor manda un `: ping` cada 25 s. Sin ningún dato en este plazo, la conexión está
// muerta aunque el socket siga abierto (un teléfono que cambió de red): se reabre.
const WATCHDOG_MS = 60000;

function setState(s) {
  live = s === 'on';
  try { document.documentElement.dataset.realtime = s; } catch { /* sin DOM (tests) */ }
}

function emit(ev) {
  for (const fn of [...listeners]) {
    try { fn(ev); } catch (e) { console.error('[realtime] listener', e); }
  }
}

/** Escucha los avisos. Devuelve la función para dejar de escuchar. */
export function onLiveChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Id del usuario de la sesión según el servidor (llega en el `hello`). */
export function liveUserId() {
  return myUserId;
}

/** ¿El aviso toca alguno de estos ids? (el registro, su padre, su ancla o sus `*_id`). */
export function touches(ev, ids) {
  if (!ev) return false;
  if (ev.k === 'resync') return true;
  const set = ids instanceof Set ? ids : new Set((ids || []).filter(Boolean));
  if (!set.size) return false;
  if (ev.id && set.has(ev.id)) return true;
  if (ev.e && set.has(ev.e)) return true;
  if (ev.parent && set.has(ev.parent)) return true;
  return Array.isArray(ev.refs) && ev.refs.some((r) => set.has(r));
}

/**
 * Agrupa ráfagas: un guardado de la ficha dispara varios avisos (registro, chatter,
 * relaciones) y basta con releer una vez. `maxWait`: con avisos seguidos, igual relee
 * cada tanto (no se queda esperando a que haya silencio).
 */
export function debounce(fn, ms = 300, maxWait = 2000) {
  let t = null;
  let first = 0;
  const run = (args) => { clearTimeout(t); t = null; first = 0; fn(...args); };
  const wrapped = (...args) => {
    const now = Date.now();
    if (!first) first = now;
    clearTimeout(t);
    if (now - first >= maxWait) { run(args); return; }
    t = setTimeout(() => run(args), ms);
  };
  wrapped.cancel = () => { clearTimeout(t); t = null; first = 0; };
  return wrapped;
}

let live = false;
/** ¿El stream está conectado? Los sondeos de respaldo se espacian mientras lo esté. */
export function isLive() {
  return live;
}

/**
 * Sondeo de respaldo: corre `fn` cada `fastMs` sin stream, y cada `slowMs` con él
 * (por si un aviso se perdió). Devuelve la función que lo detiene.
 */
export function fallbackPoll(fn, fastMs, slowMs = 60000) {
  let last = Date.now();
  const id = setInterval(() => {
    const now = Date.now();
    if (live && now - last < slowMs) return;
    last = now;
    fn();
  }, fastMs);
  return () => clearInterval(id);
}

function parseBlock(block) {
  let event = 'message';
  const data = [];
  for (const line of block.split('\n')) {
    if (line.startsWith(':')) continue;
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
  }
  if (!data.length) return null;
  try { return { event, data: JSON.parse(data.join('\n')) }; } catch { return null; }
}

async function connect() {
  const jwt = localStorage.getItem('cepi.jwt');
  if (!jwt) { scheduleRetry(); return; }
  ctrl = new AbortController();
  const mine = ctrl;
  let res;
  try {
    res = await fetch('/api/events', {
      headers: { Authorization: `Bearer ${jwt}`, Accept: 'text/event-stream' },
      signal: ctrl.signal,
      cache: 'no-store',
    });
  } catch {
    if (ctrl !== mine) return;   // la abortó un reinicio: ya hay otra en curso
    setState('off');
    scheduleRetry();
    return;
  }
  if (ctrl !== mine) return;
  if (!res.ok || !res.body) {
    setState('off');
    // 401/403: la sesión no vale; se reintenta más lento por si vuelve a entrar.
    if (res.status === 401 || res.status === 403) retryMs = Math.max(retryMs, 15000);
    scheduleRetry();
    return;
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const arm = () => {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => { try { mine.abort(); } catch { /* ya cerrado */ } }, WATCHDOG_MS);
  };
  arm();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      arm();
      buf += dec.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const msg = parseBlock(block);
        if (!msg) continue;
        if (msg.event === 'hello') {
          myUserId = msg.data?.user_id || null;
          retryMs = 1000;
          setState('on');
          // Al reconectar se pudo perder algo: que todos relean.
          if (connectedOnce) emit({ k: 'resync' });
          connectedOnce = true;
        } else if (msg.event === 'change') {
          emit(msg.data);
        }
      }
    }
  } catch { /* abortado o red caída */ }
  if (ctrl !== mine) return;   // ya hay otra conexión en curso (reinicio)
  clearTimeout(watchdog);
  setState('off');
  scheduleRetry();
}

function scheduleRetry() {
  if (!running) return;
  clearTimeout(retryTimer);
  const wait = retryMs;
  retryMs = Math.min(retryMs * 2, 15000);
  retryTimer = setTimeout(() => { if (running) connect(); }, wait);
}

// Sin red, la conexión no sirve aunque el navegador no la haya cerrado; al volver la red
// se reabre al momento (sin esperar el reintento) y se relee todo.
function alPerderRed() {
  if (!running) return;
  try { ctrl?.abort(); } catch { /* ya cerrado */ }
  setState('off');
}
function alVolverRed() {
  if (!running) return;
  clearTimeout(retryTimer);
  retryMs = 1000;
  try { ctrl?.abort(); } catch { /* ya cerrado */ }
  ctrl = null;
  connect();
}

/** Abre el stream (idempotente). */
export function startLive() {
  if (running) return;
  running = true;
  retryMs = 1000;
  if (typeof window !== 'undefined') {
    window.addEventListener('offline', alPerderRed);
    window.addEventListener('online', alVolverRed);
  }
  connect();
}

/** Cierra el stream (logout). */
export function stopLive() {
  running = false;
  connectedOnce = false;
  myUserId = null;
  clearTimeout(retryTimer);
  clearTimeout(watchdog);
  if (typeof window !== 'undefined') {
    window.removeEventListener('offline', alPerderRed);
    window.removeEventListener('online', alVolverRed);
  }
  const c = ctrl;
  ctrl = null;
  try { c?.abort(); } catch { /* ya cerrado */ }
  setState('off');
}

/** Reabre con el token nuevo (cambio de org, login). */
export function restartLive() {
  stopLive();
  startLive();
}
