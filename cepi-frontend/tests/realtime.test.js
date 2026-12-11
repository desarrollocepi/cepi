/**
 * Cliente de avisos en vivo (PAPER §43.2): parseo del stream SSE, reconexión con
 * `resync`, filtro `touches` y agrupado de ráfagas.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

function sseResponse(chunks) {
  const enc = new TextEncoder();
  let i = 0;
  const body = new ReadableStream({
    pull(ctrl) {
      if (i < chunks.length) ctrl.enqueue(enc.encode(chunks[i++]));
      else ctrl.close();
    },
  });
  return { ok: true, status: 200, body };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('realtime.js', () => {
  let mod;
  beforeEach(async () => {
    vi.resetModules();
    localStorage.setItem('cepi.jwt', 'tok');
    mod = await import('../src/realtime.js');
  });
  afterEach(() => {
    mod.stopLive();
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('touches: reconoce el id, el ancla, el padre y los refs; resync siempre', () => {
    const ids = ['P', 'E'];
    expect(mod.touches({ k: 'record', id: 'P' }, ids)).toBe(true);
    expect(mod.touches({ k: 'chatter', id: 'x', e: 'E' }, ids)).toBe(true);
    expect(mod.touches({ k: 'record', id: 'x', parent: 'P' }, ids)).toBe(true);
    expect(mod.touches({ k: 'record', id: 'x', refs: ['z', 'P'] }, ids)).toBe(true);
    expect(mod.touches({ k: 'record', id: 'x', refs: ['z'] }, ids)).toBe(false);
    expect(mod.touches({ k: 'resync' }, [])).toBe(true);
    expect(mod.touches({ k: 'record', id: 'P' }, [null, undefined])).toBe(false);
  });

  it('debounce agrupa una ráfaga en una sola llamada y respeta maxWait', () => {
    vi.useFakeTimers();
    const fn = vi.fn();
    const d = mod.debounce(fn, 100, 1000);
    d(); d(); d();
    vi.advanceTimersByTime(99);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledTimes(1);
    // Avisos cada 50 ms durante 1,2 s: igual corre a más tardar al segundo.
    fn.mockClear();
    for (let t = 0; t < 1200; t += 50) { d(); vi.advanceTimersByTime(50); }
    expect(fn.mock.calls.length).toBeGreaterThanOrEqual(1);
  });

  it('abre el stream con Authorization, marca on y reparte los cambios', async () => {
    const fetchMock = vi.fn().mockResolvedValue(sseResponse([
      'retry: 3000\n',
      'event: hello\ndata: {"user_id":"U1","org_id":"O"}\n\n',
      ': ping\n\n',
      'event: change\ndata: {"k":"record","id":"R1"}\n\nevent: change\nda',
      'ta: {"k":"chatter","id":"C1","e":"R1"}\n\n',
    ]));
    vi.stubGlobal('fetch', fetchMock);
    const got = [];
    mod.onLiveChange((ev) => got.push(ev));
    mod.startLive();
    for (let i = 0; i < 10; i++) await flush();
    expect(fetchMock).toHaveBeenCalledWith('/api/events', expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer tok' }),
    }));
    expect(mod.liveUserId()).toBe('U1');
    expect(got.map((e) => e.id)).toEqual(['R1', 'C1']);
  });

  it('al cortarse reconecta y emite resync', async () => {
    vi.useFakeTimers();
    const hello = 'event: hello\ndata: {"user_id":"U1"}\n\n';
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(sseResponse([hello]))
      .mockResolvedValueOnce(sseResponse([hello, 'event: change\ndata: {"k":"record","id":"R2"}\n\n']))
      .mockResolvedValue(new Promise(() => {}));
    vi.stubGlobal('fetch', fetchMock);
    const got = [];
    mod.onLiveChange((ev) => got.push(ev.k === 'resync' ? 'resync' : ev.id));
    mod.startLive();
    await vi.advanceTimersByTimeAsync(10);
    expect(document.documentElement.dataset.realtime).toBe('off'); // el primer stream terminó
    await vi.advanceTimersByTimeAsync(1100);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(got).toEqual(['resync', 'R2']);
  });

  it('sin datos en 60 s da la conexión por muerta y reconecta', async () => {
    vi.useFakeTimers();
    const hello = 'event: hello\ndata: {"user_id":"U1"}\n\n';
    // Un stream que saluda y después calla, pero no se cierra (red cambiada).
    const mudo = (signal) => {
      const enc = new TextEncoder();
      let sent = false;
      return { ok: true, status: 200, body: new ReadableStream({
        pull(c) { if (!sent) { sent = true; c.enqueue(enc.encode(hello)); return; } return new Promise((_, rej) => signal.addEventListener('abort', () => rej(new Error('abort')))); },
      }) };
    };
    const fetchMock = vi.fn((_, init) => Promise.resolve(mudo(init.signal)));
    vi.stubGlobal('fetch', fetchMock);
    mod.startLive();
    await vi.advanceTimersByTimeAsync(10);
    expect(document.documentElement.dataset.realtime).toBe('on');
    await vi.advanceTimersByTimeAsync(59_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2_000 + 1_100);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('offline corta; online reabre al momento sin esperar el reintento', async () => {
    vi.useFakeTimers();
    const hello = 'event: hello\ndata: {"user_id":"U1"}\n\n';
    const abierto = (signal) => {
      const enc = new TextEncoder();
      let sent = false;
      return { ok: true, status: 200, body: new ReadableStream({
        pull(c) { if (!sent) { sent = true; c.enqueue(enc.encode(hello)); return; } return new Promise((_, rej) => signal.addEventListener('abort', () => rej(new Error('abort')))); },
      }) };
    };
    const fetchMock = vi.fn((_, init) => Promise.resolve(abierto(init.signal)));
    vi.stubGlobal('fetch', fetchMock);
    const got = [];
    mod.onLiveChange((ev) => got.push(ev.k));
    mod.startLive();
    await vi.advanceTimersByTimeAsync(10);
    window.dispatchEvent(new Event('offline'));
    await vi.advanceTimersByTimeAsync(10);
    expect(document.documentElement.dataset.realtime).toBe('off');
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(10);
    expect(document.documentElement.dataset.realtime).toBe('on');
    expect(got).toContain('resync');
  });

  it('sin sesión no abre nada; stopLive deja de escuchar', async () => {
    localStorage.removeItem('cepi.jwt');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    mod.startLive();
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
    mod.stopLive();
    expect(mod.isLive()).toBe(false);
  });

  it('fallbackPoll: sondea rápido sin stream y espaciado con él', () => {
    vi.useFakeTimers();
    const fn = vi.fn();
    const stop = mod.fallbackPoll(fn, 1000, 5000);
    vi.advanceTimersByTime(3000);
    expect(fn).toHaveBeenCalledTimes(3);
    stop();
  });
});
