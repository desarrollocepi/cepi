import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';

const push = vi.fn();
vi.mock('vue-router', () => ({ useRouter: () => ({ push }) }));
vi.mock('../src/api.js', () => ({ getReport: vi.fn() }));
import * as api from '../src/api.js';
import Reportes from '../src/components/Reportes.vue';
import ReportChart from '../src/components/ReportChart.vue';
import { toCsv, groupsCsv, sortPatients, niceScale, defaultRange } from '../src/reportes.js';

const grupos = {
  ok: true, mode: 'groups', unit: 'consultas', group_by: 'diagnostico', then_by: null, total: 5, patients: 3,
  scanned: 5, truncated: false, series: [],
  groups: [
    { key: 'L40', label: 'L40 — Psoriasis', count: 3 },
    { key: 'L20', label: 'L20 — Dermatitis atópica', count: 2 },
  ],
  rows: [
    { episode_id: 'e1', patient_id: 'p1', paciente: 'Ana Pérez', cedula: '0102', fecha: '2026-11-10', diagnostico: 'Psoriasis', codigo_cie10: 'L40.0', sexo: 'F', edad: 36, medico: 'Dra. Gaby' },
    { episode_id: 'e2', patient_id: null, paciente: null, cedula: null, fecha: '2026-10-01', diagnostico: 'Dermatitis; "atópica"', codigo_cie10: 'L20', sexo: null, edad: null, medico: null },
  ],
  rows_total: 2,
};
const apilado = {
  ...grupos, group_by: 'mes', then_by: 'sexo',
  series: [{ key: 'F', label: 'Femenino' }, { key: 'M', label: 'Masculino' }],
  groups: [
    { key: '2026-10', label: 'oct 2026', count: 2, sub: [{ key: 'F', label: 'Femenino', count: 1 }, { key: 'M', label: 'Masculino', count: 1 }] },
    { key: '2026-11', label: 'nov 2026', count: 3, sub: [{ key: 'F', label: 'Femenino', count: 3 }] },
  ],
};
const pacientes = {
  ok: true, mode: 'patients', total: 6, patients: 3, scanned: 6, truncated: false, sort: 'apellido',
  data: [
    { patient_id: 'p1', apellidos: 'Pérez', nombre: 'Ana', paciente: 'Ana Pérez', cedula: '0102', sexo: 'F', edad: 36, celular: '0991', consultas: 2, primera: '2026-01-01', ultima: '2026-11-10', ultimo_diagnostico: 'Psoriasis', ultimo_medico: 'Dra. Gaby' },
    { patient_id: 'p2', apellidos: 'Álvarez', nombre: 'Beto', paciente: 'Beto Álvarez', cedula: '0203', sexo: 'M', edad: 11, celular: null, consultas: 3, primera: '2026-02-01', ultima: '2026-03-01', ultimo_diagnostico: 'Dermatitis', ultimo_medico: null },
    { patient_id: 'p3', apellidos: 'Lema', nombre: 'Caro', paciente: 'Caro Lema', cedula: null, sexo: null, edad: 70, celular: '0995', consultas: 1, primera: '2026-05-01', ultima: '2026-05-01', ultimo_diagnostico: null, ultimo_medico: 'Dr. Paco' },
  ],
};

const user = { id: 'u1', org_id: 'o1', orgs: [{ id: 'o1', name: 'Consultorio', features: ['drpro'] }] };
const montar = (u = user) => mount(Reportes, { props: { user: u }, attachTo: document.body });

let csvs;
beforeEach(() => {
  push.mockReset();
  api.getReport.mockReset();
  api.getReport.mockImplementation(async (p) => (p.mode === 'patients' ? pacientes : grupos));
  csvs = [];
  global.URL.createObjectURL = vi.fn((blob) => { csvs.push(blob); return 'blob:x'; });
  global.URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ''; });

const blobText = (b) => b.text();

describe('Reportes — gráficos', () => {
  it('al entrar pide los últimos 12 meses agrupados por diagnóstico', async () => {
    const w = montar();
    await flushPromises();
    const p = api.getReport.mock.calls[0][0];
    const r = defaultRange();
    expect(p).toEqual({ mode: 'groups', from: r.from, to: r.to, group_by: 'diagnostico', unit: 'consultas' });
    expect(w.find('[data-test="kpis"]').text()).toContain('5');
    expect(w.find('[data-test="kpis"]').text()).toContain('3 pacientes únicos');
    // Una barra por grupo, con su valor y nombre accesibles.
    const marcas = w.findAll('[data-test="svg-barras"] [data-group]');
    expect(marcas).toHaveLength(2);
    expect(marcas[0].attributes('aria-label')).toBe('L40 — Psoriasis: 3 consultas');
    w.unmount();
  });

  it('los filtros viajan al endpoint', async () => {
    const w = montar();
    await flushPromises();
    await w.find('[data-test="f-paciente"]').setValue('0102');
    await w.find('[data-test="f-sexo"]').setValue('F');
    await w.find('[data-test="f-edad-min"]').setValue('18');
    await w.find('[data-test="f-estado"]').setValue('cerrado');
    await w.find('[data-test="f-origen"]').setValue('drpro');
    await w.find('[data-test="f-medico"]').setValue('gaby');
    await w.find('[data-test="group-by"]').setValue('sexo');
    await w.find('[data-test="then-by"]').setValue('edad');
    await w.find('[data-test="unit-pacientes"]').setValue(true);
    await w.find('[data-test="f-from"]').setValue('');
    await w.find('[data-test="filtros"]').trigger('submit');
    await flushPromises();
    const p = api.getReport.mock.calls.at(-1)[0];
    expect(p).toMatchObject({ mode: 'groups', paciente: '0102', sexo: 'F', edad_min: 18, estado: 'cerrado', origen: 'drpro', medico: 'gaby', group_by: 'sexo', then_by: 'edad', unit: 'pacientes' });
    expect(p.from).toBeUndefined();
    w.unmount();
  });

  it('sin espejo DrPro el origen queda deshabilitado con el motivo y no se manda', async () => {
    const w = montar({ ...user, orgs: [{ id: 'o1', name: 'Telemedicina', features: [] }] });
    await flushPromises();
    const sel = w.find('[data-test="f-origen"]');
    expect(sel.attributes('disabled')).toBeDefined();
    expect(sel.attributes('title')).toMatch(/no importa/);
    w.unmount();
  });

  it('tabla del gráfico, filas que abren la ficha y fila sin paciente deshabilitada', async () => {
    const w = montar();
    await flushPromises();
    await w.find('[data-test="toggle-tabla"]').trigger('click');
    const filas = w.findAll('[data-test="tabla"] tbody tr').map((t) => t.text());
    expect(filas[0]).toContain('L40 — Psoriasis');
    expect(filas[0]).toContain('3');
    await w.find('[data-episode="e1"]').trigger('click');
    expect(push).toHaveBeenCalledWith({ name: 'chat-paciente', params: { patientId: 'p1', seccion: 'ficha' } });
    expect(w.find('[data-episode="e2"]').attributes('disabled')).toBeDefined();
    w.unmount();
  });

  it('meses en columnas apiladas con leyenda', async () => {
    api.getReport.mockResolvedValue(apilado);
    const w = montar();
    await flushPromises();
    expect(w.find('[data-test="svg-columnas"]').exists()).toBe(true);
    expect(w.find('[data-test="leyenda"]').text()).toContain('Femenino');
    expect(w.find('[data-group="2026-10"]').attributes('aria-label')).toBe('oct 2026: 2 consultas (Femenino: 1, Masculino: 1)');
    w.unmount();
  });

  it('exporta el CSV del agrupado y de las consultas', async () => {
    const w = montar();
    await flushPromises();
    await w.find('[data-test="csv-grupos"]').trigger('click');
    await w.find('[data-test="csv-filas"]').trigger('click');
    const g = await blobText(csvs[0]);
    expect(g.replace('﻿', '').split('\r\n')).toEqual(['Diagnóstico (CIE-10);Total', 'L40 — Psoriasis;3', 'L20 — Dermatitis atópica;2']);
    const f = await blobText(csvs[1]);
    expect(f).toContain('2026-11-10;Ana Pérez;0102;F;36;Psoriasis;L40.0;Dra. Gaby');
    expect(f).toContain('"Dermatitis; ""atópica"""');
    w.unmount();
  });

  it('vacío, error 403 y aviso de tope', async () => {
    api.getReport.mockResolvedValueOnce({ ...grupos, total: 0, patients: 0, groups: [], rows: [], truncated: true, scanned: 5000 });
    const w = montar();
    await flushPromises();
    expect(w.find('[data-test="vacio"]').exists()).toBe(true);
    expect(w.find('[data-test="truncado"]').text()).toContain((5000).toLocaleString('es-EC'));
    api.getReport.mockRejectedValueOnce(Object.assign(new Error('Forbidden'), { status: 403 }));
    await w.find('[data-test="filtros"]').trigger('submit');
    await flushPromises();
    expect(w.find('[data-test="error"]').text()).toContain('Tu rol no puede leer');
    w.unmount();
  });
});

describe('Reportes — listado de pacientes', () => {
  it('pide mode=patients, ordena por apellido y abre la ficha', async () => {
    const w = montar();
    await flushPromises();
    await w.find('[data-test="tab-listado"]').trigger('click');
    await flushPromises();
    expect(api.getReport.mock.calls.at(-1)[0]).toMatchObject({ mode: 'patients', sort: 'apellido' });
    const nombres = () => w.findAll('[data-test="tabla-listado"] tbody tr th').map((t) => t.text());
    expect(nombres()).toEqual(['Álvarez, Beto', 'Lema, Caro', 'Pérez, Ana']);
    await w.find('[data-test="sort"]').setValue('consultas');
    expect(nombres()).toEqual(['Álvarez, Beto', 'Pérez, Ana', 'Lema, Caro']);
    await w.find('[data-test="sort"]').setValue('edad');
    expect(nombres()[0]).toBe('Lema, Caro');
    await w.find('[data-patient="p1"]').trigger('click');
    expect(push).toHaveBeenCalledWith({ name: 'chat-paciente', params: { patientId: 'p1', seccion: 'ficha' } });
    w.unmount();
  });

  it('pagina de a 100 pero CSV e impresión llevan la lista completa', async () => {
    const muchos = Array.from({ length: 250 }, (_, i) => ({
      patient_id: `x${i}`, apellidos: `Ap${String(i).padStart(3, '0')}`, nombre: 'N', consultas: 1, ultima: '2026-01-01',
    }));
    api.getReport.mockImplementation(async (p) => (p.mode === 'patients' ? { ...pacientes, data: muchos } : grupos));
    const w = montar();
    await flushPromises();
    await w.find('[data-test="tab-listado"]').trigger('click');
    await flushPromises();
    expect(w.findAll('[data-test="tabla-listado"] tbody tr')).toHaveLength(100);
    expect(w.find('[data-test="pag-ant"]').attributes('disabled')).toBeDefined();
    await w.find('[data-test="pag-sig"]').trigger('click');
    expect(w.find('[data-test="pag-info"]').text()).toBe('101–200 de 250');

    await w.find('[data-test="csv-listado"]').trigger('click');
    const txt = await blobText(csvs[0]);
    expect(txt.split('\r\n')).toHaveLength(251);
    expect(txt.split('\r\n')[0]).toContain('Apellidos;Nombre;Cédula;Sexo;Edad;Celular;Consultas');

    let filasAlImprimir = 0;
    window.print = vi.fn(() => {
      filasAlImprimir = document.querySelectorAll('[data-test="tabla-listado"] tbody tr').length;
      expect(document.body.classList.contains('rep-printing')).toBe(true);
    });
    await w.find('[data-test="imprimir"]').trigger('click');
    await flushPromises();
    expect(window.print).toHaveBeenCalled();
    expect(filasAlImprimir).toBe(250);
    expect(document.body.classList.contains('rep-printing')).toBe(false);
    expect(w.findAll('[data-test="tabla-listado"] tbody tr')).toHaveLength(100);
    w.unmount();
  });

  it('listado vacío deja los botones a la vista, deshabilitados', async () => {
    api.getReport.mockImplementation(async (p) => (p.mode === 'patients' ? { ...pacientes, data: [] } : grupos));
    const w = montar();
    await flushPromises();
    await w.find('[data-test="tab-listado"]').trigger('click');
    await flushPromises();
    expect(w.find('[data-test="vacio-listado"]').exists()).toBe(true);
    expect(w.find('[data-test="csv-listado"]').attributes('disabled')).toBeDefined();
    expect(w.find('[data-test="imprimir"]').attributes('disabled')).toBeDefined();
    w.unmount();
  });
});

describe('Reportes — utilidades', () => {
  it('CSV con BOM, separador ; y comillas', () => {
    const t = toCsv([{ a: 'x;y', b: null }], [{ label: 'A', value: (r) => r.a }, { label: 'B', value: (r) => r.b }]);
    expect(t).toBe('﻿A;B\r\n"x;y";');
    expect(groupsCsv(apilado.groups, apilado.series, 'Mes').split('\r\n')).toEqual(['﻿Mes;Femenino;Masculino;Total', 'oct 2026;1;1;2', 'nov 2026;3;0;3']);
  });
  it('orden del listado y escala del eje', () => {
    expect(sortPatients(pacientes.data, 'ultima').map((p) => p.patient_id)).toEqual(['p1', 'p3', 'p2']);
    expect(sortPatients(pacientes.data, 'nombre').map((p) => p.patient_id)).toEqual(['p1', 'p2', 'p3']);
    expect(niceScale(37)).toEqual({ max: 40, ticks: [0, 10, 20, 30, 40] });
    expect(niceScale(0).max).toBe(1);
  });
  it('el gráfico pinta barras apiladas con un trazo por segmento', () => {
    const w = mount(ReportChart, { props: { groups: apilado.groups, series: apilado.series, kind: 'bars', title: 'T' } });
    expect(w.findAll('[data-group="2026-10"] path.rc-bar')).toHaveLength(2);
    expect(w.findAll('[data-group="2026-11"] path.rc-bar')).toHaveLength(1);
  });
});
