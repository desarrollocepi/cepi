// Aviso de versión nueva de la web (PAPER §44). El build emite `build.json` con el nombre del
// archivo de entrada, que lleva el hash del contenido: si no es el que cargó esta pestaña, hay
// otra versión desplegada. Un deploy que no cambia la web no avisa.
import { ref } from 'vue';

export const updateAvailable = ref(false);
export const BUILD_URL = '/build.json';
const CHECK_MS = 5 * 60_000;

/** El archivo de entrada con el que arrancó esta pestaña; null en desarrollo. */
export function loadedEntry(doc = document) {
  for (const s of doc.querySelectorAll('script[type="module"][src]')) {
    const m = s.getAttribute('src').match(/assets\/[^?#]+\.js/);
    if (m) return m[0];
  }
  return null;
}

export async function checkForUpdate(current = loadedEntry()) {
  if (!current || updateAvailable.value) return;
  try {
    const r = await fetch(BUILD_URL, { cache: 'no-store' });
    if (!r.ok) return;
    const { entry } = await r.json();
    if (entry && entry !== current) updateAvailable.value = true;
  } catch { /* sin red: se vuelve a mirar después */ }
}

/** Mira ahora, al volver a la pestaña y cada 5 min. Devuelve cómo pararlo. */
export function startUpdateCheck() {
  const onVisible = () => { if (document.visibilityState === 'visible') checkForUpdate(); };
  // El deploy borró el archivo que esta versión pedía: ya no puede abrir esa pantalla.
  const onPreloadError = () => { updateAvailable.value = true; };
  checkForUpdate();
  const timer = setInterval(onVisible, CHECK_MS);
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('vite:preloadError', onPreloadError);
  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('vite:preloadError', onPreloadError);
  };
}
