import { describe, it, expect } from 'vitest';
import { fichaFieldCatalog, coerceRegions, coercePatch, BODY_REGION_KEYS } from '../src/flowV1.js';

describe('catálogo de campos para el agente (obs. 5: la ficha pegada se perdía)', () => {
  const c = fichaFieldCatalog();

  it('trae los campos que antes no estaban en el prompt', () => {
    for (const k of ['regiones_afectadas', 'notas_examen', 'diagnostico', 'lesion_placa', 'caract_descamacion',
      'topo_simetrico', 'antecedentes_personales', 'curso', 'picor', 'tratamiento_resumen', 'plan', 'anamnesis']) {
      expect(c).toContain(`${k} (`);
    }
  });

  it('separa paciente y consulta, cada uno con su id', () => {
    const iPac = c.indexOf('Campos del PACIENTE'), iCons = c.indexOf('Campos de la CONSULTA');
    expect(iPac).toBeGreaterThanOrEqual(0);
    expect(iCons).toBeGreaterThan(iPac);
    expect(c.indexOf('antecedentes_personales (')).toBeLessThan(iCons);   // del paciente
    expect(c.indexOf('motivo_consulta (')).toBeGreaterThan(iCons);         // de la consulta
  });

  it('dice las opciones válidas y el tipo sí/no', () => {
    expect(c).toContain('sexo (Sexo: M | F | Otro)');
    expect(c).toContain('curso (Curso: progresivo | regresivo | continuo | intermitente)');
    expect(c).toMatch(/lesion_placa \([^)]*: true\|false\)/);
  });

  it('marca los campos de texto, para que no les mande true', () => {
    expect(c).toContain('caract_eritema (Caract.: Eritema: texto)');
    expect(c).toContain('notas_examen (Notas del examen: texto)');
  });

  it('no ofrece imágenes ni campos que calcula el sistema', () => {
    for (const k of ['imagenes_lesion', 'imagen_consentimiento', 'blink_total', 'blink_resultado', 'gravedad_total']) {
      expect(c).not.toContain(`${k} (`);
    }
  });

  it('el prompt de DeepSeek lleva el catálogo', async () => {
    process.env.DEEPSEEK_API_KEY = 'test';
    const { DeepSeekLLMAdapter } = await import('../src/llmDeepSeek.js');
    const a = new DeepSeekLLMAdapter();
    expect((a as any).systemPrompt).toContain('regiones_afectadas (');
    expect((a as any).systemPrompt).toContain('Examen físico y diagnóstico van SEPARADOS');
    expect((a as any).systemPrompt).not.toMatch(/seguí/);
  });
});

describe('coerceRegions — regiones_afectadas como las guarda el mapa corporal', () => {
  it('acepta claves, nombres y listas, y deduplica', () => {
    expect(coerceRegions('torax, abdomen')).toBe('torax,abdomen');
    expect(coerceRegions(['codos', 'rodillas'])).toBe('brazo_der_post,brazo_izq_post,pierna_der_ant,pierna_izq_ant');
    expect(coerceRegions('Ala nasal; mejilla')).toBe('cabeza_ant');
    expect(coerceRegions('cuero cabelludo')).toBe('cabeza_post');
  });
  it('descarta lo que no mapea; sin nada válido, undefined', () => {
    expect(coerceRegions('torax, ombligo_inventado')).toBe('torax');
    expect(coerceRegions('zona rara')).toBeUndefined();
    expect(coerceRegions('')).toBeUndefined();
  });
  it('todas las claves del mapa corporal pasan tal cual', () => {
    expect(coerceRegions(BODY_REGION_KEYS.join(','))).toBe(BODY_REGION_KEYS.join(','));
  });
  it('coercePatch: true en un campo de texto se guarda como el nombre del hallazgo; false se omite', () => {
    expect(coercePatch({ caract_eritema: true, caract_descamacion: false, caract_exudacion: 'leve' }))
      .toEqual({ caract_eritema: 'Eritema', caract_exudacion: 'leve' });
    expect(coercePatch({ notas_examen: true })).toEqual({});
  });
  it('coercePatch la aplica y no tira el resto del patch', () => {
    expect(coercePatch({ regiones_afectadas: ['codos', 'xx'], notas_examen: 'placas', curso: 'Progresivo' }))
      .toEqual({ regiones_afectadas: 'brazo_der_post,brazo_izq_post', notas_examen: 'placas', curso: 'progresivo' });
    expect(coercePatch({ regiones_afectadas: 'nada', notas_examen: 'x' })).toEqual({ notas_examen: 'x' });
  });
});
