import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';

vi.mock('../src/api.js', () => ({ uploadAttachment: vi.fn(), saveLesionPhotos: vi.fn() }));
import * as api from '../src/api.js';
import SubirFotoLesion from '../src/components/SubirFotoLesion.vue';

const montar = (props = {}) => mount(SubirFotoLesion, {
  props: { patientId: 'p1', episodeId: 'ep1', episodeDate: '2026-11-20', ...props },
});
async function elegir(w, files) {
  const input = w.find('input[type=file]');
  Object.defineProperty(input.element, 'files', { value: files, configurable: true });
  await input.trigger('change');
  await flushPromises();
}

beforeEach(() => { vi.clearAllMocks(); });

describe('SubirFotoLesion (Imágenes del paciente, PAPER §31.3)', () => {
  it('muestra «Subir foto de lesión» habilitado y dice a qué consulta se liga', () => {
    const w = montar();
    expect(w.text()).toContain('📷 Subir foto de lesión');
    expect(w.text()).toContain('Se guardan en la consulta del 2026-11-20');
    expect(w.find('input[type=file]').attributes('disabled')).toBeUndefined();
  });

  it('sin consulta el botón está, deshabilitado, y dice por qué', () => {
    const w = montar({ episodeId: '' });
    expect(w.find('input[type=file]').attributes('disabled')).toBeDefined();
    expect(w.find('.lesion-subir').attributes('title')).toContain('no tiene ninguna consulta');
    expect(w.text()).toContain('Sin consulta abierta');
  });

  it('mientras cargan las consultas queda deshabilitado', () => {
    const w = montar({ loadingEpisodes: true });
    expect(w.find('input[type=file]').attributes('disabled')).toBeDefined();
    expect(w.find('.lesion-subir').attributes('title')).toContain('Espera');
  });

  it('sube los archivos, los registra en la consulta y avisa', async () => {
    api.uploadAttachment.mockResolvedValueOnce({ id: 'a1' }).mockResolvedValueOnce({ id: 'a2' });
    api.saveLesionPhotos.mockResolvedValue({
      ok: true, created: 2, ids: ['ci1', 'ci2'],
      notes: ['2 fotos guardadas; la revisión de calidad corre en segundo plano.'],
    });
    const w = montar();
    const f1 = new File(['x'], '1.jpg', { type: 'image/jpeg' });
    const f2 = new File(['y'], '2.jpg', { type: 'image/jpeg' });
    await elegir(w, [f1, f2]);
    expect(api.uploadAttachment).toHaveBeenCalledTimes(2);
    expect(api.saveLesionPhotos).toHaveBeenCalledWith({ patientId: 'p1', episodeId: 'ep1', attachmentIds: ['a1', 'a2'] });
    // La revisión de calidad ya no bloquea: corre después (PAPER §42).
    expect(w.find('.lesion-aviso').text()).toBe('2 fotos guardadas. La revisión de calidad corre en segundo plano.');
    expect(w.findAll('.lesion-notas li')).toHaveLength(0);
    expect(w.emitted('saved')).toHaveLength(1);
  });

  it('una sola foto: «Guardada. La revisión de calidad corre en segundo plano.»; los errores se listan', async () => {
    api.uploadAttachment.mockResolvedValueOnce({ id: 'a1' }).mockResolvedValueOnce({ id: 'a2' });
    api.saveLesionPhotos.mockResolvedValue({
      ok: true, created: 1, ids: ['ci1'], errors: ['sin permiso'],
      notes: ['2 fotos guardadas; la revisión de calidad corre en segundo plano.'],
    });
    const w = montar();
    await elegir(w, [new File(['x'], '1.jpg', { type: 'image/jpeg' }), new File(['y'], '2.jpg', { type: 'image/jpeg' })]);
    expect(w.find('.lesion-aviso').text()).toBe('Guardada. La revisión de calidad corre en segundo plano.');
    expect(w.findAll('.lesion-notas li').map((li) => li.text())).toEqual(['No se pudo guardar una foto: sin permiso']);
  });

  it('si el guardado falla lo dice y no emite', async () => {
    api.uploadAttachment.mockResolvedValue({ id: 'a1' });
    api.saveLesionPhotos.mockRejectedValue(new Error('No se guardó ninguna foto: borrosa'));
    const w = montar();
    await elegir(w, [new File(['x'], '1.jpg', { type: 'image/jpeg' })]);
    expect(w.find('.lesion-aviso').classes()).toContain('lesion-error');
    expect(w.find('.lesion-aviso').text()).toContain('No se guardó ninguna foto: borrosa');
    expect(w.emitted('saved')).toBeUndefined();
  });
});
