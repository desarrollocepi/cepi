/* CEPI service worker — offline shell + Web Push (TELEMEDICINA.md §6C).
 * Dependency-free. Bump CACHE to invalidate the shell. */
const CACHE = 'cepi-shell-v4';
const SHELL = ['/', '/index.html', '/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/apple-touch-icon.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return; // never intercept API writes
  const url = new URL(req.url);
  // Dynamic backends must always hit the network.
  if (url.pathname.startsWith('/api') ||
      url.pathname.startsWith('/telegram') ||
      url.pathname.startsWith('/whatsapp')) return;
  // Los términos de uso y su versión vigente (PAPER §37): cacheados, una versión nueva
  // nunca se volvería a pedir.
  if (url.pathname.startsWith('/terminos')) return;
  // Lo que dice si hay una versión nueva (PAPER §44): cacheado, nunca avisaría.
  if (url.pathname === '/build.json' || url.pathname === '/app-versions.json') return;

  // App navigations: network-first, fall back to the cached shell when offline.
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(() => caches.match('/index.html')));
    return;
  }

  // Static assets: cache-first with runtime caching of same-origin responses.
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((resp) => {
        if (resp && resp.ok && url.origin === self.location.origin) {
          const copy = resp.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return resp;
      }).catch(() => cached);
    })
  );
});

// ── Web Push ────────────────────────────────────────────────────────────────
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; }
  catch { data = { title: 'CEPI', body: event.data ? event.data.text() : '' }; }
  const title = data.title || 'CEPI';
  // Con una pestaña de CEPI a la vista y enfocada, el aviso lo da la propia app (banner con
  // «Abrir», PAPER §46.3): la notificación del sistema sería un duplicado.
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cl) => {
    if (cl.some((c) => c.focused && c.visibilityState === 'visible')) return undefined;
    return mostrar();
  }));
  function mostrar() { return self.registration.showNotification(title, {
    body: data.body || '',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: data.reminder_id || data.entity_id || undefined,
    // Mismo patrón que el push nativo con la app abierta, para que el aviso se
    // sienta igual venga por donde venga. Android lo respeta; iOS lo ignora.
    vibrate: [120, 60, 120],
    data: { url: '/', entity_id: data.entity_id || null },
  }); }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cl) => {
      for (const c of cl) { if ('focus' in c) return c.focus(); }
      if (self.clients.openWindow) return self.clients.openWindow('/');
    })
  );
});
