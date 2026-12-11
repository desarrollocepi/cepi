import { describe, it, expect } from 'vitest';
import { buildAnswerBatch, ESTADOS_CON_INTERCONSULTA } from '../src/interconsulta.js';
import { canAnswer } from '../src/interconsulta.js';

const base = { episodeId: 'ep1', userId: 'derma1', today: '2026-11-09' };

describe('buildAnswerBatch — respuesta a la interconsulta', () => {
  it('guarda en la ficha, apaga la campana y avisa al primario', () => {
    const b = buildAnswerBatch({
      ...base, primarioId: 'prim1', recomendacion: ' Exéresis y control en 6 meses ',
      diagnostico: 'D22.5 — Nevus atípico', tratamiento: 'Exéresis completa', observaciones: 'Cambió de color',
    });
    expect(b.map((s) => s.tool)).toEqual(['entities.update', 'entities.complete_review', 'reminders.create']);
    expect(b[0].args).toEqual({ id: 'ep1', record_type: 'business', data: {
      recomendacion: 'Exéresis y control en 6 meses', recomendacion_por: 'derma1', recomendacion_at: '2026-11-09',
      estado: 'respondida', diagnostico: 'D22.5 — Nevus atípico', diagnostico_especialista: 'D22.5 — Nevus atípico', tratamiento_resumen: 'Exéresis completa',
      observaciones: 'Cambió de color',
    } });
    expect(b[1].args).toMatchObject({ entity_id: 'ep1' });
    expect(b[2].args).toMatchObject({ owner_user_id: 'prim1', title: 'Respuesta a tu teleconsulta' });
    expect(String(b[2].args.message)).toContain('Diagnóstico: D22.5 — Nevus atípico');
  });

  it('un campo vacío no borra lo que la ficha ya tenía', () => {
    const [upd] = buildAnswerBatch({ ...base, recomendacion: 'Ver en consulta', diagnostico: '  ', tratamiento: null });
    const data = upd.args.data as Record<string, unknown>;
    expect(data).not.toHaveProperty('diagnostico');
    expect(data).not.toHaveProperty('tratamiento_resumen');
    expect(data).not.toHaveProperty('observaciones');
  });

  it('PAPER §43.6: el Dg previo queda como el del primario y el nuevo como el del especialista', () => {
    const [upd] = buildAnswerBatch({ ...base, recomendacion: 'ok', diagnostico: 'C43.5 — Melanoma',
      current: { diagnostico: 'D22.5 — Nevus', diagnostico_primario: null } });
    expect(upd.args.data).toMatchObject({ diagnostico: 'C43.5 — Melanoma',
      diagnostico_primario: 'D22.5 — Nevus', diagnostico_especialista: 'C43.5 — Melanoma' });
  });

  it('PAPER §43.6: el Dg del primario se fija una vez; sin Dg previo queda vacío', () => {
    const [otra] = buildAnswerBatch({ ...base, recomendacion: 'ok', diagnostico: 'L57.0',
      current: { diagnostico: 'C43.5 — del primer especialista', diagnostico_primario: 'D22.5 — Nevus' } });
    expect(otra.args.data).not.toHaveProperty('diagnostico_primario');
    const [sinDg] = buildAnswerBatch({ ...base, recomendacion: 'ok', diagnostico: 'L57.0', current: { diagnostico: ' ' } });
    expect(sinDg.args.data).not.toHaveProperty('diagnostico_primario');
    // El especialista que no escribe Dg no deja uno vacío encima.
    const [sinNuevo] = buildAnswerBatch({ ...base, recomendacion: 'ok', current: { diagnostico: 'D22.5' } });
    expect(sinNuevo.args.data).toMatchObject({ diagnostico_primario: 'D22.5' });
    expect(sinNuevo.args.data).not.toHaveProperty('diagnostico_especialista');
  });

  it('sin primario no hay aviso, pero la campana se apaga igual', () => {
    const b = buildAnswerBatch({ ...base, recomendacion: 'ok' });
    expect(b.map((s) => s.tool)).toEqual(['entities.update', 'entities.complete_review']);
  });

  it('exige la respuesta', () => {
    expect(() => buildAnswerBatch({ ...base, recomendacion: '   ' })).toThrow(/respuesta/);
  });

  it('los estados que esperan especialista', () => {
    expect(ESTADOS_CON_INTERCONSULTA).toEqual(['enviada', 'en_triage', 'derivada', 'en_revisión_solicitada']);
  });
});

describe('canAnswer (PAPER §32)', () => {
  it('estado pendiente: cualquiera', () => {
    expect(canAnswer({ estado: 'derivada' }, 'u1')).toBe(true);
  });
  it('caso nuevo en curso: solo su responsable', () => {
    expect(canAnswer({ estado: 'en_curso', responsable_actual_id: 'u1' }, 'u1')).toBe(true);
    expect(canAnswer({ estado: 'en_curso', responsable_actual_id: 'u1' }, 'u2')).toBe(false);
    expect(canAnswer({ estado: 'en_curso' }, 'u1')).toBe(false);
  });
  it('respondida o cerrada: nadie', () => {
    expect(canAnswer({ estado: 'respondida', responsable_actual_id: 'u1' }, 'u1')).toBe(false);
    expect(canAnswer({ estado: 'cerrado', responsable_actual_id: 'u1' }, 'u1')).toBe(false);
    expect(canAnswer({ estado: 'alta', responsable_actual_id: 'u1' }, 'u1')).toBe(false);
  });
});

describe('prioridad en la respuesta (PAPER §34)', () => {
  it('se guarda si es una de las tres; un valor inventado se ignora', () => {
    const ok = buildAnswerBatch({ ...base, primarioId: null, recomendacion: 'x', prioridad: 'Preferente' });
    expect((ok[0].args as any).data.prioridad).toBe('Preferente');
    const mal = buildAnswerBatch({ ...base, primarioId: null, recomendacion: 'x', prioridad: 'altísima' });
    expect((mal[0].args as any).data.prioridad).toBeUndefined();
  });
});
