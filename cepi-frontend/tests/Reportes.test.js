import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';

const push = vi.fn();
vi.mock('vue-router', () => ({ useRouter: () => ({ push }) }));
vi.mock('../src/api.js', () => ({ getReport: vi.fn(), getReportDiagnoses: vi.fn(), getReportCities: vi.fn(), listGroupMembers: vi.fn(), listarPacientesBusqueda: vi.fn() }));
import * as api from '../src/api.js';
import Reportes from '../src/components/Reportes.vue';
import ReportChart from '../src/components/ReportChart.vue';
import MultiSelectSearch from '../src/components/MultiSelectSearch.vue';
import { toCsv, groupsCsv, sortPatients, niceScale, defaultRange, patientOption, memberOption } from '../src/reportes.js';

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

const miembros = [
  { user_id: 'u1', name: 'Dra. Gaby', email: 'gaby@cepi.ec' },
  { user_id: 'u2', name: 'Dr. Paco', email: 'paco@cepi.ec' },
  { user_id: 'u3', name: 'Dra. Ñusta', email: 'nusta@cepi.ec' },
];
const pacientesErp = [
  { id: 'p1', nombre: 'Ana', apellidos: 'Pérez', cedula: '0102' },
  { id: 'p2', nombre: 'Beto', apellidos: 'Álvarez', cedula: '0203' },
];
/** Elige en un selector múltiple: enfoca, escribe y pulsa la opción. */
async function elegir(w, campo, texto, value) {
  const input = w.find(`[data-test="${campo}"] [data-test="ms-input"]`);
  await input.trigger('focus');
  await input.setValue(texto);
  await new Promise((r) => setTimeout(r, 300));
  await flushPromises();
  await w.find(`[data-test="${campo}"] [data-test="ms-option"][data-value="${value}"]`).trigger('mousedown');
}

const user = { id: 'u1', org_id: 'o1', orgs: [{ id: 'o1', name: 'Consultorio', features: ['drpro'] }] };
const montar = (u = user) => mount(Reportes, { props: { user: u }, attachTo: document.body });

let csvs;
beforeEach(() => {
  push.mockReset();
  api.getReport.mockReset();
  api.getReport.mockImplementation(async (p) => (p.mode === 'patients' ? pacientes : grupos));
  api.listGroupMembers.mockReset();
  api.listGroupMembers.mockResolvedValue({ data: miembros });
  api.getReportCities.mockReset();
  api.getReportCities.mockResolvedValue({ data: [{ value: 'quito', label: 'Quito', count: 2 }, { value: 'cumbaya', label: 'Cumbayá', count: 1 }] });
  api.getReportDiagnoses.mockReset();
  api.getReportDiagnoses.mockResolvedValue({ data: [
    { value: 'L40.0', label: 'L40.0 · Psoriasis vulgar', count: 3 },
    { value: 't:queratosis seborreica', label: 'Queratosis seborreica', count: 1 },
  ] });
  api.listarPacientesBusqueda.mockReset();
  api.listarPacientesBusqueda.mockImplementation(async ({ q }) => ({
    data: pacientesErp.filter((x) => !q || `${x.nombre} ${x.apellidos} ${x.cedula}`.toLowerCase().includes(q.toLowerCase())),
  }));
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
    await elegir(w, 'f-paciente', '0102', 'p1');
    await elegir(w, 'f-paciente', 'beto', 'p2');
    await w.find('[data-test="f-sexo"]').setValue('F');
    await w.find('[data-test="f-edad-min"]').setValue('18');
    await w.find('[data-test="f-estado"]').setValue('cerrado');
    await w.find('[data-test="f-origen"]').setValue('drpro');
    await elegir(w, 'f-medico', 'gaby', 'u1');
    await elegir(w, 'f-medico', 'paco', 'u2');
    await w.find('[data-test="group-by"]').setValue('sexo');
    await w.find('[data-test="then-by"]').setValue('edad');
    await w.find('[data-test="unit-pacientes"]').setValue(true);
    await w.find('[data-test="f-from"]').setValue('');
    await w.find('[data-test="filtros"]').trigger('submit');
    await flushPromises();
    const p = api.getReport.mock.calls.at(-1)[0];
    expect(p).toMatchObject({ mode: 'groups', paciente_ids: 'p1,p2', sexo: 'F', edad_min: 18, estado: 'cerrado', origen: 'drpro', medico_ids: 'u1,u2', group_by: 'sexo', then_by: 'edad', unit: 'pacientes' });
    expect(api.listarPacientesBusqueda).toHaveBeenCalledWith({ q: '0102', limit: 30 });
    expect(w.findAll('[data-test="f-medico"] [data-test="ms-chip"]').map((c) => c.text())).toEqual(['Dra. Gaby×', 'Dr. Paco×']);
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

  it('PAPER §43.6: asertividad del primario arriba y los dos Dg en la fila y en el CSV', async () => {
    api.getReport.mockImplementation(async () => ({
      ...grupos, concordance: { comparables: 4, coinciden: 3 },
      rows: [{ ...grupos.rows[0], diagnostico_primario: 'D22.5 — Nevus', diagnostico_especialista: 'C43.5 — Melanoma' }, grupos.rows[1]],
    }));
    const w = montar();
    await flushPromises();
    expect(w.find('[data-test="concordancia"]').text()).toBe('Asertividad del primario: 75 % (3 de 4)');
    const dobles = w.findAll('[data-test="dx-doble"]');
    expect(dobles).toHaveLength(1);
    expect(dobles[0].text()).toBe('Primario: D22.5 — Nevus · Especialista: C43.5 — Melanoma');
    await w.find('[data-test="csv-filas"]').trigger('click');
    const csv = await blobText(csvs.at(-1));
    expect(csv).toContain('Dg del primario');
    expect(csv).toContain('D22.5 — Nevus');
    w.unmount();
  });

  it('PAPER §43.6: sin consultas comparables la asertividad lo dice, no muestra 0 %', async () => {
    const w = montar();
    await flushPromises();
    expect(w.find('[data-test="concordancia"]').text()).toContain('sin consultas respondidas con los dos diagnósticos');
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
    expect(f).toContain('2026-11-10;Ana Pérez;0102;F;36;Psoriasis;L40.0;;;Dra. Gaby');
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

describe('Reportes — Buscar lleva al resultado (obs. del 15/12)', () => {
  it('la carga inicial no mueve la pantalla; Buscar baja al resultado, también en el Listado', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const w = montar();
    await flushPromises();
    expect(scroll).not.toHaveBeenCalled();
    await w.find('[data-test="filtros"]').trigger('submit');
    await flushPromises();
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll.mock.contexts[0].classList.contains('rep-cuerpo')).toBe(true);
    await w.find('[data-test="tab-listado"]').trigger('click');
    await flushPromises();
    expect(scroll).toHaveBeenCalledTimes(1);
    await w.find('[data-test="filtros"]').trigger('submit');
    await flushPromises();
    expect(scroll).toHaveBeenCalledTimes(2);
    expect(scroll.mock.contexts[1].querySelector('[data-test="kpis-listado"]')).not.toBeNull();
    w.unmount();
  });

  it('con error no baja; «Ver las consultas» lleva a la lista y sin consultas queda gris con el motivo', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const w = montar();
    await flushPromises();
    api.getReport.mockRejectedValueOnce(new Error('caído'));
    await w.find('[data-test="filtros"]').trigger('submit');
    await flushPromises();
    expect(scroll).not.toHaveBeenCalled();
    await w.find('[data-test="filtros"]').trigger('submit');
    await flushPromises();
    scroll.mockClear();
    await w.find('[data-test="ir-consultas"]').trigger('click');
    expect(scroll.mock.contexts[0].textContent).toContain('Consultas');
    api.getReport.mockResolvedValueOnce({ ...grupos, total: 0, patients: 0, groups: [], rows: [] });
    await w.find('[data-test="filtros"]').trigger('submit');
    await flushPromises();
    const ir = w.find('[data-test="ir-consultas"]');
    expect(ir.attributes('disabled')).toBeDefined();
    expect(ir.attributes('title')).toContain('Ninguna consulta');
    w.unmount();
  });

  it('Buscar está en una barra pegada abajo, siempre a la vista', async () => {
    const w = montar();
    await flushPromises();
    expect(w.find('.rep-buscar-fijo [data-test="buscar"]').exists()).toBe(true);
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

describe('Reportes — pacientes y médicos múltiples, prioridad por defecto', () => {
  it('el listado y su CSV usan los mismos pacientes y médicos elegidos; limpiar los quita', async () => {
    const w = montar();
    await flushPromises();
    expect(api.listGroupMembers).toHaveBeenCalledWith('todos');
    await elegir(w, 'f-medico', 'ñusta', 'u3');
    await elegir(w, 'f-paciente', 'ana', 'p1');
    await w.find('[data-test="tab-listado"]').trigger('click');
    await flushPromises();
    expect(api.getReport.mock.calls.at(-1)[0]).toMatchObject({ mode: 'patients', paciente_ids: 'p1', medico_ids: 'u3' });
    await w.find('[data-test="limpiar"]').trigger('click');
    expect(w.findAll('[data-test="ms-chip"]')).toHaveLength(0);
    await w.find('[data-test="filtros"]').trigger('submit');
    await flushPromises();
    const p = api.getReport.mock.calls.at(-1)[0];
    expect(p.paciente_ids).toBeUndefined();
    expect(p.medico_ids).toBeUndefined();
    w.unmount();
  });

  it('el diagnóstico se elige de los que existen en la base, varios a la vez', async () => {
    const w = montar();
    await flushPromises();
    expect(api.getReportDiagnoses).toHaveBeenCalledTimes(1);
    await elegir(w, 'f-diagnostico', 'psoriasis', 'L40.0');
    await elegir(w, 'f-diagnostico', 'querat', 't:queratosis seborreica');
    await w.find('[data-test="filtros"]').trigger('submit');
    await flushPromises();
    expect(api.getReport.mock.calls.at(-1)[0]).toMatchObject({ diagnosticos: 'L40.0,t:queratosis seborreica' });
    expect(api.getReport.mock.calls.at(-1)[0].diagnostico).toBeUndefined();
    w.unmount();
  });

  it('la ciudad se elige de las que existen en la base, varias a la vez', async () => {
    const w = montar();
    await flushPromises();
    await elegir(w, 'f-ciudad', 'quito', 'quito');
    await elegir(w, 'f-ciudad', 'cumba', 'cumbaya');
    await w.find('[data-test="filtros"]').trigger('submit');
    await flushPromises();
    expect(api.getReport.mock.calls.at(-1)[0]).toMatchObject({ ciudades: 'quito,cumbaya' });
    expect(api.getReport.mock.calls.at(-1)[0].ciudad).toBeUndefined();
    w.unmount();
  });

  it('sin la lista de diagnósticos el selector dice por qué', async () => {
    api.getReportDiagnoses.mockRejectedValueOnce(new Error('Forbidden'));
    const w = montar();
    await flushPromises();
    await w.find('[data-test="f-diagnostico"] [data-test="ms-input"]').trigger('focus');
    expect(w.find('[data-test="f-diagnostico"] [data-test="ms-error"]').text()).toContain('No se pudieron cargar los diagnósticos');
    w.unmount();
  });

  it('sin la lista de médicos el selector dice por qué', async () => {
    api.listGroupMembers.mockRejectedValueOnce(new Error('Forbidden'));
    const w = montar();
    await flushPromises();
    await w.find('[data-test="f-medico"] [data-test="ms-input"]').trigger('focus');
    expect(w.find('[data-test="f-medico"] [data-test="ms-error"]').text()).toContain('No se pudieron cargar los médicos');
    w.unmount();
  });

  it('el filtro de prioridad está a la vista y «Programada» dice que incluye las sin prioridad; las filas la muestran', async () => {
    api.getReport.mockResolvedValue({ ...grupos, rows: [{ ...grupos.rows[0], prioridad: null }, { ...grupos.rows[1], prioridad: 'Urgente' }] });
    const w = montar();
    await flushPromises();
    const sel = w.find('[data-test="f-prioridad"]');
    expect(sel.isVisible()).toBe(true);
    expect(sel.findAll('option').map((o) => o.text())).toContain('Programada (incluye sin prioridad)');
    await sel.setValue('Programada');
    await w.find('[data-test="filtros"]').trigger('submit');
    await flushPromises();
    expect(api.getReport.mock.calls.at(-1)[0]).toMatchObject({ prioridad: 'Programada' });
    expect(w.find('[data-episode="e1"]').text()).toContain('Prioridad Programada');
    expect(w.find('[data-episode="e2"]').text()).toContain('Prioridad Urgente');
    await w.find('[data-test="csv-filas"]').trigger('click');
    const f = await blobText(csvs[0]);
    expect(f.split('\r\n')[0]).toMatch(/;Prioridad$/);
    expect(f).toContain('Dra. Gaby;Programada');
    w.unmount();
  });

  it('opciones a partir de las filas del ERP y de los miembros', () => {
    expect(patientOption({ id: 'p9', data: { nombre: 'Lía', apellidos: 'Mora', cedula: '09' } })).toEqual({ value: 'p9', label: 'Lía Mora', hint: '09' });
    expect(patientOption({ id: 'p8', title: 'Sin campos' })).toEqual({ value: 'p8', label: 'Sin campos' });
    expect(memberOption({ user_id: 'u1', name: 'Dra. Gaby', email: 'g@x' })).toEqual({ value: 'u1', label: 'Dra. Gaby', hint: 'g@x' });
    expect(memberOption({ name: 'sin id' })).toBeNull();
  });
});

describe('MultiSelectSearch', () => {
  const opciones = [
    { value: 'a', label: 'Ana Pérez' },
    { value: 'b', label: 'Beto Álvarez', hint: '0203' },
    { value: 'c', label: 'Caro Lema' },
  ];
  /** Monta con v-model de verdad: cada update vuelve como prop. */
  function montarMs(props = {}) {
    const w = mount(MultiSelectSearch, {
      props: { modelValue: [], options: opciones, label: 'Pacientes', 'onUpdate:modelValue': (v) => w.setProps({ modelValue: v }), ...props },
      attachTo: document.body,
    });
    return w;
  }
  const chips = (w) => w.findAll('[data-test="ms-chip"]').map((c) => c.attributes('data-value'));

  it('filtra al escribir sin tildes, elige varias, y las elegidas quedan marcadas', async () => {
    const w = montarMs();
    const input = w.find('[data-test="ms-input"]');
    expect(w.find('[data-test="ms-list"]').exists()).toBe(false);
    await input.trigger('focus');
    expect(w.findAll('[data-test="ms-option"]')).toHaveLength(3);
    await input.setValue('alva');
    expect(w.findAll('[data-test="ms-option"]').map((o) => o.attributes('data-value'))).toEqual(['b']);
    await input.setValue('0203');
    expect(w.findAll('[data-test="ms-option"]').map((o) => o.attributes('data-value'))).toEqual(['b']);
    await w.find('[data-test="ms-option"]').trigger('mousedown');
    await input.setValue('');
    await w.find('[data-value="c"][data-test="ms-option"]').trigger('mousedown');
    expect(chips(w)).toEqual(['b', 'c']);
    expect(w.find('[data-value="b"][data-test="ms-option"]').attributes('aria-selected')).toBe('true');
    // Pulsar una elegida la quita.
    await w.find('[data-value="b"][data-test="ms-option"]').trigger('mousedown');
    expect(chips(w)).toEqual(['c']);
    await input.setValue('zzz');
    expect(w.find('[data-test="ms-empty"]').exists()).toBe(true);
    w.unmount();
  });

  it('chip con ✕, «Quitar todos» deshabilitado sin elegidos, teclado', async () => {
    const w = montarMs({ modelValue: [{ value: 'a', label: 'Ana Pérez' }, { value: 'c', label: 'Caro Lema' }] });
    expect(w.find('[data-test="ms-clear"]').attributes('disabled')).toBeUndefined();
    await w.find('[data-test="ms-chip-remove"]').trigger('click');
    expect(chips(w)).toEqual(['c']);
    await w.find('[data-test="ms-clear"]').trigger('click');
    expect(chips(w)).toEqual([]);
    const clear = w.find('[data-test="ms-clear"]');
    expect(clear.attributes('disabled')).toBeDefined();
    expect(clear.attributes('title')).toMatch(/No hay nada elegido/);
    const input = w.find('[data-test="ms-input"]');
    await input.trigger('focus');
    await input.trigger('keydown', { key: 'ArrowDown' });
    await input.trigger('keydown', { key: 'Enter' });
    expect(chips(w)).toEqual(['b']);
    await input.trigger('keydown', { key: 'Backspace' });
    expect(chips(w)).toEqual([]);
    await input.trigger('keydown', { key: 'Escape' });
    expect(w.find('[data-test="ms-list"]').exists()).toBe(false);
    w.unmount();
  });

  it('búsqueda remota: al abrir y al escribir (con espera); error a la vista', async () => {
    const search = vi.fn(async (q) => opciones.filter((o) => o.label.toLowerCase().includes(q.toLowerCase())));
    const w = montarMs({ options: [], search, debounceMs: 5 });
    const input = w.find('[data-test="ms-input"]');
    await input.trigger('focus');
    await flushPromises();
    expect(search).toHaveBeenCalledWith('');
    expect(w.findAll('[data-test="ms-option"]')).toHaveLength(3);
    await input.setValue('caro');
    await new Promise((r) => setTimeout(r, 20));
    await flushPromises();
    expect(search).toHaveBeenLastCalledWith('caro');
    expect(w.findAll('[data-test="ms-option"]').map((o) => o.attributes('data-value'))).toEqual(['c']);
    search.mockRejectedValueOnce(new Error('caído'));
    await input.setValue('x');
    await new Promise((r) => setTimeout(r, 20));
    await flushPromises();
    expect(w.find('[data-test="ms-error"]').text()).toContain('caído');
    w.unmount();
  });
});
