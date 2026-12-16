/** Reportes (PAPER §41). */
import { describe, it, expect } from 'vitest';
import {
  buildReport, parseReportQuery, episodeParams, ageBucket, ageAt, extractIcdCode, icdChapter,
  sortPatients, READ_CAP, PAGE_SIZE, listDiagnoses, diagnosisKey, listCities, concordance,
} from '../src/reportes.js';

const EP = '12000000-0000-0000-0000-000000000000';
const PAT = '11000000-0000-0000-0000-000000000000';
const USR = 'e1000000-0000-0000-0000-000000000000';

/** ERP falso: entiende ids, patient_id in, rango de fecha, eq, filter_or like, q, paginado y total. */
function fakeErp(tablas: Record<string, any[]>, { denyUsers = false } = {}) {
  const llamadas: any[] = [];
  return {
    llamadas,
    async listar(p: Record<string, any>) {
      llamadas.push(p);
      if (denyUsers && p.type === USR) { const e: any = new Error('Forbidden'); e.status = 403; throw e; }
      let filas = [...(tablas[p.type] || [])];
      if (p.ids) { const s = new Set(String(p.ids).split(',')); filas = filas.filter((f) => s.has(f.id)); }
      if (p['filter[patient_id][in]']) { const s = new Set(String(p['filter[patient_id][in]']).split(',')); filas = filas.filter((f) => s.has(f.patient_id)); }
      if (p['filter[fecha][gte]']) filas = filas.filter((f) => f.fecha >= p['filter[fecha][gte]']);
      if (p['filter[fecha][lte]']) filas = filas.filter((f) => f.fecha <= p['filter[fecha][lte]']);
      if (p['filter[estado][eq]']) filas = filas.filter((f) => f.estado === p['filter[estado][eq]']);
      if (p['filter[prioridad][eq]']) filas = filas.filter((f) => f.prioridad === p['filter[prioridad][eq]']);
      if (p['filter_or[prioridad][eq]'] || p['filter_or[prioridad][empty]']) {
        filas = filas.filter((f) => (p['filter_or[prioridad][eq]'] && f.prioridad === p['filter_or[prioridad][eq]'])
          || (p['filter_or[prioridad][empty]'] === 1 && !f.prioridad));
      }
      if (p.q) {
        const t = String(p.q).toLowerCase();
        const cols = p.q_fields ? String(p.q_fields).split(',') : ['nombre', 'apellidos', 'cedula'];
        filas = filas.filter((f) => cols.some((c) => String(f[c] ?? '').toLowerCase().includes(t)));
      }
      if (p.sort === '-fecha') filas.sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
      const total = filas.length;
      const off = Number(p.offset || 0);
      filas = filas.slice(off, off + Number(p.limit || 50));
      return { data: filas, total: p.with_total ? total : undefined };
    },
  };
}

const pacientes = [
  { id: 'pA', nombre: 'Ana', apellidos: 'Pérez', cedula: '0102', sexo: 'F', fecha_nac: '1990-06-15', telefono: '0991', sector_ciudad: 'Quito' },
  { id: 'pB', nombre: 'Beto', apellidos: 'Álvarez', cedula: '0203', sexo: 'M', fecha_nac: '2015-01-01', sector_ciudad: 'quito ' },
  { id: 'pC', nombre: 'Caro', apellidos: 'Lema', sexo: '<REDACTED>', edad: 70 },
];
const episodios = [
  { id: 'e1', patient_id: 'pA', fecha: '2026-10-01', codigo_cie10: 'L40.0', diagnostico: 'Psoriasis vulgar', estado: 'cerrado', prioridad: 'Programada', medico_id: 'u1' },
  { id: 'e2', patient_id: 'pA', fecha: '2026-11-10', codigo_cie10: '', diagnostico: 'L40.1 — Psoriasis pustulosa', estado: 'en_curso', medico_id: 'u1' },
  { id: 'e3', patient_id: 'pB', fecha: '2026-08-20', codigo_cie10: 'L20.9', diagnostico: 'Dermatitis atópica', estado: 'cerrado', examinador_nombre: 'Interno Luis', drpro_cita_id: '77' },
  { id: 'e4', patient_id: 'pC', fecha: '2026-11-02', diagnostico: 'Queratosis seborreica', estado: 'cerrado', medico_id: 'u2' },
];
const usuarios = [{ id: 'u1', nombre: 'Dra. Gaby' }, { id: 'u2', nombre: 'Dr. Paco' }];
const tablas = () => ({ [EP]: episodios, [PAT]: pacientes, [USR]: usuarios });

describe('reportes — utilidades', () => {
  it('grupos etarios', () => {
    expect([0, 11, 12, 17, 18, 29, 30, 44, 45, 59, 60, 99].map(ageBucket))
      .toEqual(['0-11', '0-11', '12-17', '12-17', '18-29', '18-29', '30-44', '30-44', '45-59', '45-59', '60+', '60+']);
    expect(ageBucket(null)).toBe('');
  });
  it('edad a la fecha de la consulta', () => {
    expect(ageAt('1990-06-15', '2026-06-14')).toBe(35);
    expect(ageAt('1990-06-15', '2026-06-15')).toBe(36);
    expect(ageAt(null, '2026-06-15')).toBeNull();
  });
  it('código y capítulo CIE-10', () => {
    expect(extractIcdCode('l40.0 — Psoriasis')).toBe('L40.0');
    expect(extractIcdCode('Psoriasis')).toBeNull();
    expect(icdChapter('L40.0')?.key).toBe('XII');
    expect(icdChapter('D22.5')?.key).toBe('II');
    expect(icdChapter('T20')?.key).toBe('XIX');
  });
  it('query → opciones validadas', () => {
    const o = parseReportQuery({ group_by: 'sexo', then_by: 'sexo', unit: 'pacientes', from: 'ayer', to: '2026-12-01', sexo: 'X', edad_min: '18' });
    expect(o).toMatchObject({ groupBy: 'sexo', thenBy: undefined, unit: 'pacientes', from: undefined, to: '2026-12-01', sexo: undefined, edadMin: 18, mode: 'groups', sort: 'apellido' });
    expect(parseReportQuery({ group_by: 'nada', then_by: 'mes' })).toMatchObject({ groupBy: 'diagnostico', thenBy: undefined });
  });
  it('filtros → parámetros del ERP', () => {
    const p = episodeParams(parseReportQuery({ from: '2026-01-01', to: '2026-12-31', diagnostico: 'L40.0 — Psoriasis', estado: 'cerrado', prioridad: 'Urgente', origen: 'drpro' }), ['pA', 'pB']);
    expect(p).toMatchObject({
      type: EP, sort: '-fecha', 'filter[fecha][gte]': '2026-01-01', 'filter[fecha][lte]': '2026-12-31',
      q: 'L40.0', q_fields: 'codigo_cie10,diagnostico',
      'filter[estado][eq]': 'cerrado', 'filter[prioridad][eq]': 'Urgente', 'filter[drpro_cita_id][empty]': 0,
      'filter[patient_id][in]': 'pA,pB',
    });
    expect(episodeParams(parseReportQuery({ diagnostico: 'psoriasis' })).q).toBe('psoriasis');
  });
  it('filtros múltiples: ids separados por coma o la clave repetida; lo que no es id se descarta', () => {
    const o = parseReportQuery({ paciente_ids: 'pA, pB,pA', medico_ids: ['u1', 'u2,x y'] });
    expect(o.patientIds).toEqual(['pA', 'pB']);
    expect(o.doctorIds).toEqual(['u1', 'u2']);
    expect(parseReportQuery({ paciente_ids: '' }).patientIds).toBeUndefined();
  });
  it('prioridad «Programada» también pide los episodios sin prioridad', () => {
    const p = episodeParams(parseReportQuery({ prioridad: 'Programada', diagnostico: 'L40' }));
    expect(p).toMatchObject({ 'filter_or[prioridad][eq]': 'Programada', 'filter_or[prioridad][empty]': 1, q: 'L40' });
    expect(p['filter[prioridad][eq]']).toBeUndefined();
  });
});

describe('reportes — agrupado', () => {
  it('agrupa por diagnóstico (código de 3 caracteres) con el texto más frecuente y filas', async () => {
    const erp = fakeErp(tablas());
    const r: any = await buildReport(erp, parseReportQuery({ group_by: 'diagnostico' }));
    expect(r.total).toBe(4);
    expect(r.patients).toBe(3);
    expect(r.truncated).toBe(false);
    expect(r.groups[0]).toMatchObject({ key: 'L40', count: 2 });
    expect(r.groups[0].label).toMatch(/^L40 — Psoriasis/);
    expect(r.groups.map((g: any) => g.key)).toContain('t:queratosis seborreica');
    expect(r.rows[0]).toMatchObject({ episode_id: 'e2', paciente: 'Ana Pérez', cedula: '0102', codigo_cie10: 'L40.1', medico: 'Dra. Gaby', sexo: 'F', edad: 36 });
    // Sin N+1: una página de episodios, un lote de pacientes y uno de médicos.
    expect(erp.llamadas).toHaveLength(3);
  });

  it('pacientes únicos, sexo en orden fijo con «Sin dato» (PII redactada) al final', async () => {
    const r: any = await buildReport(fakeErp(tablas()), parseReportQuery({ group_by: 'sexo', unit: 'pacientes' }));
    expect(r.groups.map((g: any) => [g.key, g.count])).toEqual([['F', 1], ['M', 1], ['', 1]]);
  });

  it('mes cronológico con meses vacíos en cero, y segunda dimensión apilada', async () => {
    const r: any = await buildReport(fakeErp(tablas()), parseReportQuery({ group_by: 'mes', then_by: 'origen' }));
    expect(r.groups.map((g: any) => [g.key, g.count])).toEqual([['2026-08', 1], ['2026-09', 0], ['2026-10', 1], ['2026-11', 2]]);
    expect(r.series.map((s: any) => s.key)).toEqual(['cepi', 'drpro']);
    expect(r.groups[0].sub).toEqual([{ key: 'drpro', label: 'Importados de DrPro', count: 1 }]);
  });

  it('grupo etario y filtros demográficos en el bot', async () => {
    const r: any = await buildReport(fakeErp(tablas()), parseReportQuery({ group_by: 'edad', edad_min: '18' }));
    expect(r.groups.map((g: any) => [g.key, g.count])).toEqual([['30-44', 2], ['60+', 1]]);
    const q: any = await buildReport(fakeErp(tablas()), parseReportQuery({ group_by: 'ciudad', ciudad: 'QUITO' }));
    expect(q.groups).toEqual([expect.objectContaining({ key: 'quito', count: 3 })]);
    const s: any = await buildReport(fakeErp(tablas()), parseReportQuery({ sexo: 'M' }));
    expect(s.total).toBe(1);
  });

  it('médico: sin permiso para leer usuarios usa el examinador; filtro por médico', async () => {
    const r: any = await buildReport(fakeErp(tablas(), { denyUsers: true }), parseReportQuery({ group_by: 'medico' }));
    expect(r.groups.map((g: any) => g.label)).toContain('Interno Luis');
    const f: any = await buildReport(fakeErp(tablas()), parseReportQuery({ medico: 'gaby' }));
    expect(f.total).toBe(2);
  });

  it('varios pacientes por id: OR entre ellos, AND con los demás filtros; también en el listado', async () => {
    const erp = fakeErp(tablas());
    const r: any = await buildReport(erp, parseReportQuery({ paciente_ids: 'pA,pB' }));
    expect(r.rows.map((x: any) => x.episode_id)).toEqual(['e2', 'e1', 'e3']);
    // Sin búsqueda de texto: los ids van directo al ERP.
    expect(erp.llamadas.filter((c: any) => c.type === PAT && c.q)).toHaveLength(0);
    const y: any = await buildReport(fakeErp(tablas()), parseReportQuery({ paciente_ids: 'pA,pB', estado: 'cerrado' }));
    expect(y.rows.map((x: any) => x.episode_id)).toEqual(['e1', 'e3']);
    const l: any = await buildReport(fakeErp(tablas()), parseReportQuery({ mode: 'patients', paciente_ids: 'pB,pC' }));
    expect(l.data.map((x: any) => x.patient_id)).toEqual(['pB', 'pC']);
    // Ids y texto libre se suman.
    const t: any = await buildReport(fakeErp(tablas()), parseReportQuery({ paciente_ids: 'pC', paciente: '0203' }));
    expect(t.rows.map((x: any) => x.episode_id).sort()).toEqual(['e3', 'e4']);
  });

  it('varios médicos por id: OR entre ellos, AND con los demás filtros', async () => {
    const r: any = await buildReport(fakeErp(tablas()), parseReportQuery({ medico_ids: 'u1,u2' }));
    expect(r.rows.map((x: any) => x.episode_id)).toEqual(['e2', 'e4', 'e1']);
    const s: any = await buildReport(fakeErp(tablas()), parseReportQuery({ medico_ids: 'u1,u2', sexo: 'F' }));
    expect(s.total).toBe(2);
    const l: any = await buildReport(fakeErp(tablas()), parseReportQuery({ mode: 'patients', medico_ids: 'u2' }));
    expect(l.data.map((x: any) => x.patient_id)).toEqual(['pC']);
  });

  it('un médico también trae las consultas que marcó «Revisado» (obs. del 16/12)', async () => {
    const erp: any = fakeErp(tablas());
    const pedidos: any[] = [];
    erp.reviewedBy = async (entityIds: string[], userIds: string[]) => {
      pedidos.push({ entityIds, userIds });
      return userIds.includes('u2') ? ['e3'] : [];
    };
    const r: any = await buildReport(erp, parseReportQuery({ medico_ids: 'u2' }));
    expect(pedidos[0].userIds).toEqual(['u2']);
    expect(pedidos[0].entityIds.length).toBeGreaterThan(0);
    // e4 es suya; e3 no, pero la revisó.
    expect(r.rows.map((x: any) => x.episode_id)).toEqual(['e4', 'e3']);
    // Sin médicos elegidos no pregunta.
    pedidos.length = 0;
    await buildReport(erp, parseReportQuery({}));
    expect(pedidos).toEqual([]);
  });

  it('diagnósticos elegidos de la lista: código completo o texto sin código, OR entre ellos', async () => {
    const r: any = await buildReport(fakeErp(tablas()), parseReportQuery({ diagnosticos: 'L40.1,t:queratosis seborreica' }));
    expect(r.rows.map((x: any) => x.episode_id).sort()).toEqual(['e2', 'e4']);
    const s: any = await buildReport(fakeErp(tablas()), parseReportQuery({ diagnosticos: ['L40.0', 'L20.9'], sexo: 'M' }));
    expect(s.rows.map((x: any) => x.episode_id)).toEqual(['e3']);
  });

  it('listDiagnoses: los que existen en la base, con su etiqueta y cuántas consultas', async () => {
    const r = await listDiagnoses(fakeErp({ [EP]: [...episodios, { id: 'e5', patient_id: 'pB', fecha: '2026-11-11', codigo_cie10: 'L40.0', diagnostico: 'Psoriasis vulgar' }] }) as any);
    expect(r.data[0]).toEqual({ value: 'L40.0', label: 'L40.0 · Psoriasis vulgar', count: 2 });
    expect(r.data.map((d) => d.value)).toEqual(['L40.0', 'L20.9', 'L40.1', 't:queratosis seborreica']);
    expect(r.data.find((d) => d.value === 'L40.1')!.label).toBe('L40.1 — Psoriasis pustulosa');
    expect(diagnosisKey(null, '  Queratosis Seborréica ')).toBe('t:queratosis seborreica');
  });

  it('ciudades elegidas de la lista: texto normalizado, OR entre ellas', async () => {
    const r: any = await buildReport(fakeErp(tablas()), parseReportQuery({ ciudades: 'Quito' }));
    expect(r.rows.map((x: any) => x.episode_id).sort()).toEqual(['e1', 'e2', 'e3']);
    const c = await listCities(fakeErp(tablas()) as any);
    expect(c.data).toEqual([{ value: 'quito', label: 'Quito', count: 2 }]);
  });

  it('sin prioridad cuenta como «Programada»: al agrupar, al filtrar y en las filas', async () => {
    const r: any = await buildReport(fakeErp(tablas()), parseReportQuery({ group_by: 'prioridad' }));
    expect(r.groups.map((g: any) => [g.key, g.count])).toEqual([['Programada', 4]]);
    expect(r.rows.every((x: any) => x.prioridad === 'Programada')).toBe(true);
    const eps = [...episodios, { id: 'e5', patient_id: 'pB', fecha: '2026-11-20', diagnostico: 'Melanoma', prioridad: 'Urgente' }];
    const t = { [EP]: eps, [PAT]: pacientes, [USR]: usuarios };
    const g: any = await buildReport(fakeErp(t), parseReportQuery({ group_by: 'prioridad' }));
    expect(g.groups.map((x: any) => [x.key, x.count])).toEqual([['Urgente', 1], ['Programada', 4]]);
    const p: any = await buildReport(fakeErp(t), parseReportQuery({ prioridad: 'Programada' }));
    expect(p.total).toBe(4);
    const u: any = await buildReport(fakeErp(t), parseReportQuery({ prioridad: 'Urgente' }));
    expect(u.rows.map((x: any) => x.episode_id)).toEqual(['e5']);
  });

  it('búsqueda por paciente: sin coincidencias no lee episodios', async () => {
    const erp = fakeErp(tablas());
    const r: any = await buildReport(erp, parseReportQuery({ paciente: 'zzz' }));
    expect(r.total).toBe(0);
    expect(erp.llamadas).toHaveLength(1);
    const ok: any = await buildReport(fakeErp(tablas()), parseReportQuery({ paciente: '0203' }));
    expect(ok.rows.map((x: any) => x.episode_id)).toEqual(['e3']);
  });

  it('corta en el tope de lectura y lo dice', async () => {
    const muchos = Array.from({ length: READ_CAP + 10 }, (_, i) => ({
      id: `x${i}`, patient_id: 'pA', fecha: `2026-01-${String((i % 28) + 1).padStart(2, '0')}`, diagnostico: 'Acné',
    }));
    const erp = fakeErp({ [EP]: muchos, [PAT]: pacientes, [USR]: [] });
    const r: any = await buildReport(erp, parseReportQuery({}));
    expect(r.truncated).toBe(true);
    expect(r.scanned).toBe(READ_CAP);
    expect(r.rows).toHaveLength(200);
    expect(erp.llamadas.filter((c: any) => c.type === EP)).toHaveLength(READ_CAP / PAGE_SIZE);
  });

  it('una dimensión nominal larga se corta en 15 más «Otros»', async () => {
    const eps = Array.from({ length: 20 }, (_, i) => ({ id: `d${i}`, patient_id: 'pA', fecha: '2026-02-01', diagnostico: `Dx ${i}` }));
    const r: any = await buildReport(fakeErp({ [EP]: eps, [PAT]: pacientes, [USR]: [] }), parseReportQuery({}));
    expect(r.groups).toHaveLength(16);
    expect(r.groups[15]).toMatchObject({ key: '__otros', count: 5 });
  });
});

describe('reportes — asertividad de atención primaria (PAPER §43.6)', () => {
  it('cuenta solo las consultas con los dos Dg; compara por código CIE-10 o por texto', () => {
    expect(concordance([
      { dxPrimario: 'L40.0 — Psoriasis vulgar', dxEspecialista: 'L40.0 Psoriasis' },   // mismo código
      { dxPrimario: 'D22.5 — Nevus', dxEspecialista: 'C43.5 — Melanoma' },             // distinto
      { dxPrimario: 'Queratosis  seborreica', dxEspecialista: 'queratosis seborreica' }, // mismo texto
      { dxPrimario: null, dxEspecialista: 'L57.0' },                                    // el primario no puso Dg
      { dxPrimario: 'L57.0', dxEspecialista: null },                                    // sin respuesta con Dg
    ])).toEqual({ comparables: 3, coinciden: 2 });
  });

  it('el reporte trae la concordancia y los dos Dg por fila', async () => {
    const r: any = await buildReport(fakeErp(tablas()), parseReportQuery({ group_by: 'diagnostico' }));
    expect(r.concordance).toEqual({ comparables: 0, coinciden: 0 });
    expect(r.rows[0]).toHaveProperty('diagnostico_primario', null);
    expect(r.rows[0]).toHaveProperty('diagnostico_especialista', null);
  });
});

describe('reportes — listado de pacientes (§41.4)', () => {
  it('una fila por paciente, alfabético por apellido sin tildes', async () => {
    const r: any = await buildReport(fakeErp(tablas()), parseReportQuery({ mode: 'patients' }));
    expect(r.mode).toBe('patients');
    expect(r.data.map((p: any) => p.apellidos)).toEqual(['Álvarez', 'Lema', 'Pérez']);
    const ana = r.data.find((p: any) => p.patient_id === 'pA');
    expect(ana).toMatchObject({ consultas: 2, primera: '2026-10-01', ultima: '2026-11-10', celular: '0991', ultimo_medico: 'Dra. Gaby', ultimo_diagnostico: 'L40.1 — Psoriasis pustulosa', sexo: 'F' });
    const caro = r.data.find((p: any) => p.patient_id === 'pC');
    expect(caro).toMatchObject({ sexo: null, edad: 70 });
  });

  it('respeta filtros y orden por consultas / última / edad', async () => {
    const f: any = await buildReport(fakeErp(tablas()), parseReportQuery({ mode: 'patients', diagnostico: 'L40' }));
    expect(f.data.map((p: any) => p.patient_id)).toEqual(['pA']);
    const porCons: any = await buildReport(fakeErp(tablas()), parseReportQuery({ mode: 'patients', sort: 'consultas' }));
    expect(porCons.data[0].patient_id).toBe('pA');
    const rows: any[] = [
      { patient_id: '1', apellidos: 'Zea', nombre: 'Ana', consultas: 1, ultima: '2026-01-01', edad: null },
      { patient_id: '2', apellidos: 'Abad', nombre: 'Luis', consultas: 3, ultima: '2026-05-01', edad: 40 },
      { patient_id: '3', apellidos: 'Mora', nombre: 'Beto', consultas: 1, ultima: '2026-03-01', edad: 70 },
    ];
    expect(sortPatients(rows, 'apellido').map((p) => p.patient_id)).toEqual(['2', '3', '1']);
    expect(sortPatients(rows, 'nombre').map((p) => p.patient_id)).toEqual(['1', '3', '2']);
    expect(sortPatients(rows, 'ultima').map((p) => p.patient_id)).toEqual(['2', '3', '1']);
    expect(sortPatients(rows, 'edad').map((p) => p.patient_id)).toEqual(['3', '2', '1']);
  });

  it('usa el tope más alto', async () => {
    const muchos = Array.from({ length: READ_CAP + 10 }, (_, i) => ({ id: `x${i}`, patient_id: 'pA', fecha: '2026-01-01' }));
    const r: any = await buildReport(fakeErp({ [EP]: muchos, [PAT]: pacientes, [USR]: [] }), parseReportQuery({ mode: 'patients' }));
    expect(r.truncated).toBe(false);
    expect(r.data[0].consultas).toBe(READ_CAP + 10);
  });
});
