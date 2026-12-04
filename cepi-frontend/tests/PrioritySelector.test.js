import { describe, it, expect } from 'vitest';
import { mount } from '@vue/test-utils';
import PrioritySelector from '../src/components/PrioritySelector.vue';

const opts = (w) => w.findAll('.psel-opt');

describe('PrioritySelector (PAPER §34)', () => {
  it('sin consulta: todo gris con el motivo', () => {
    const w = mount(PrioritySelector, { props: { modelValue: '', disabledReason: 'Elige un paciente con una consulta abierta' } });
    expect(opts(w).every((b) => b.attributes('disabled') !== undefined)).toBe(true);
    expect(opts(w)[0].attributes('title')).toBe('Elige un paciente con una consulta abierta');
    expect(w.find('.psel-clear').attributes('disabled')).toBeDefined();
  });

  it('emite el valor elegido; volver a tocar el actual no emite; «✕» emite null', async () => {
    const w = mount(PrioritySelector, { props: { modelValue: 'Programada' } });
    await opts(w)[0].trigger('click');
    await opts(w)[2].trigger('click');
    await w.find('.psel-clear').trigger('click');
    expect(w.emitted('select')).toEqual([['Urgente'], [null]]);
  });

  it('sin prioridad guardada marca Programada (la de por defecto) y tocarla la guarda', async () => {
    const w = mount(PrioritySelector, { props: { modelValue: '' } });
    expect(w.findAll('.psel-opt.on').map((b) => b.text())).toEqual(['Programada']);
    expect(w.find('.psel-clear').attributes('disabled')).toBeDefined();
    expect(w.find('.psel-clear').attributes('title')).toContain('cuenta como Programada');
    await opts(w)[2].trigger('click');
    expect(w.emitted('select')).toEqual([['Programada']]);
  });

  it('cada opción lleva el color del chip de la lista', () => {
    const w = mount(PrioritySelector);
    expect(opts(w).map((b) => b.classes().find((c) => c.startsWith('prio-')))).toEqual(['prio-urgente', 'prio-preferente', 'prio-programada']);
  });
});
