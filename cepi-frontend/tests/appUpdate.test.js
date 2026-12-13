import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { updateAvailable, loadedEntry, checkForUpdate, startUpdateCheck } from '../src/appUpdate.js';

const answer = (body, ok = true) => { globalThis.fetch = vi.fn().mockResolvedValue({ ok, json: async () => body }); };
const MINE = 'assets/index-AAA.js';
let stop = null;
beforeEach(() => { updateAvailable.value = false; document.head.innerHTML = ''; });
afterEach(() => { stop?.(); stop = null; vi.useRealTimers(); });

describe('aviso de versión nueva de la web (PAPER §44)', () => {
  it('reconoce el archivo de entrada con el que arrancó; en desarrollo no hay', () => {
    const doc = (src) => ({ querySelectorAll: () => [{ getAttribute: () => src }] });
    expect(loadedEntry(doc('/assets/index-AAA.js'))).toBe(MINE);
    expect(loadedEntry(doc('/src/main.js'))).toBeNull();
  });

  it('avisa solo si el desplegado es otro', async () => {
    answer({ entry: MINE });
    await checkForUpdate(MINE);
    expect(updateAvailable.value).toBe(false);
    answer({ entry: 'assets/index-BBB.js' });
    await checkForUpdate(MINE);
    expect(updateAvailable.value).toBe(true);
    expect(globalThis.fetch).toHaveBeenCalledWith('/build.json', { cache: 'no-store' });
  });

  it('sin red, con error o sin el dato, no avisa', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('sin red'));
    await checkForUpdate(MINE);
    answer({}, false); await checkForUpdate(MINE);
    answer({}); await checkForUpdate(MINE);
    expect(updateAvailable.value).toBe(false);
  });

  it('si el deploy borró una parte de la app, avisa al momento', () => {
    answer({ entry: MINE });
    stop = startUpdateCheck();
    window.dispatchEvent(new Event('vite:preloadError'));
    expect(updateAvailable.value).toBe(true);
  });
});
