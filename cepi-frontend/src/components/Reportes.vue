<template>
  <!-- Reportes (PAPER §41): consultas filtradas por fecha, diagnóstico, paciente y datos
       demográficos, agrupadas en gráficos; y el listado de pacientes (§41.4). -->
  <section class="rep" :class="{ imprimiendo: printing }">
    <header class="rep-head">
      <h2 class="rep-titulo">📊 Reportes</h2>
      <div class="rep-tabs" role="tablist">
        <button type="button" role="tab" class="rep-tab" :class="{ on: tab === 'graficos' }" :aria-selected="tab === 'graficos' ? 'true' : 'false'"
                data-test="tab-graficos" @click="setTab('graficos')">Gráficos</button>
        <button type="button" role="tab" class="rep-tab" :class="{ on: tab === 'listado' }" :aria-selected="tab === 'listado' ? 'true' : 'false'"
                data-test="tab-listado" @click="setTab('listado')">Listado de pacientes</button>
      </div>
    </header>

    <form class="rep-filtros" data-test="filtros" @submit.prevent="searchAndReveal">
      <div class="rep-fila">
        <label class="rep-campo"><span>Desde</span><input v-model="f.from" type="date" data-test="f-from" /></label>
        <label class="rep-campo"><span>Hasta</span><input v-model="f.to" type="date" data-test="f-to" /></label>
      </div>
      <!-- Solo los diagnósticos que existen en las consultas de la org (PAPER §41). -->
      <div class="rep-campo rep-ancho rep-multi"><span>Diagnósticos</span>
        <MultiSelectSearch v-model="f.diagnosticos" :options="diagnosisOptions" :loading="diagnosesLoading" :error="diagnosesError"
                           label="Diagnósticos" placeholder="Buscar por código CIE-10 o nombre" loading-text="Cargando diagnósticos…"
                           empty-text="Ningún diagnóstico registrado coincide" data-test="f-diagnostico" />
      </div>
      <div class="rep-fila">
        <!-- Selección múltiple (PAPER §41): OR entre los elegidos, AND con los demás filtros. -->
        <div class="rep-campo rep-multi"><span>Pacientes</span>
          <MultiSelectSearch v-model="f.pacientes" :search="searchPatients" label="Pacientes" placeholder="Buscar por nombre o cédula"
                             empty-text="Ningún paciente coincide" data-test="f-paciente" />
        </div>
        <div class="rep-campo rep-multi"><span>Médicos</span>
          <MultiSelectSearch v-model="f.medicos" :options="doctorOptions" :loading="membersLoading" :error="membersError"
                             label="Médicos" placeholder="Buscar por nombre" loading-text="Cargando médicos…"
                             empty-text="Ningún médico coincide" data-test="f-medico" />
        </div>
      </div>
      <div class="rep-fila">
        <label class="rep-campo"><span>Sexo</span>
          <select v-model="f.sexo" data-test="f-sexo">
            <option value="">Todos</option><option value="F">Femenino</option><option value="M">Masculino</option><option value="Otro">Otro</option>
          </select>
        </label>
        <label class="rep-campo rep-corto"><span>Edad mín.</span><input v-model="f.edadMin" type="number" min="0" max="149" inputmode="numeric" data-test="f-edad-min" /></label>
        <label class="rep-campo rep-corto"><span>Edad máx.</span><input v-model="f.edadMax" type="number" min="0" max="149" inputmode="numeric" data-test="f-edad-max" /></label>
      </div>
      <div class="rep-fila">
        <div class="rep-campo rep-multi"><span>Ciudad / sector</span>
          <MultiSelectSearch v-model="f.ciudades" :options="cityOptions" :loading="citiesLoading" :error="citiesError"
                             label="Ciudad / sector" placeholder="Buscar ciudad o sector" loading-text="Cargando ciudades…"
                             empty-text="Ninguna ciudad registrada coincide" data-test="f-ciudad" />
        </div>
        <label class="rep-campo"><span>Etnia</span>
          <select v-model="f.etnia" data-test="f-etnia">
            <option value="">Todas</option><option v-for="e in ETNIAS" :key="e" :value="e">{{ e }}</option>
          </select>
        </label>
      </div>
      <div class="rep-fila">
        <label class="rep-campo"><span>Estado</span>
          <select v-model="f.estado" data-test="f-estado">
            <option value="">Todos</option><option v-for="e in ESTADOS" :key="e" :value="e">{{ e.replace(/_/g, ' ') }}</option>
          </select>
        </label>
        <label class="rep-campo"><span>Prioridad</span>
          <select v-model="f.prioridad" data-test="f-prioridad">
            <option value="">Todas</option>
            <option v-for="p in PRIORIDADES" :key="p" :value="p">{{ p === DEFAULT_PRIORITY ? `${p} (incluye sin prioridad)` : p }}</option>
          </select>
        </label>
        <label class="rep-campo"><span>Origen</span>
          <!-- Sin espejo de DrPro hay un solo origen: el selector queda a la vista, deshabilitado. -->
          <select v-model="f.origen" :disabled="!hasDrpro" data-test="f-origen"
                  :title="hasDrpro ? 'Dónde se capturó la consulta' : 'Esta organización no importa consultas de otro sistema'">
            <option value="">Todos</option><option value="drpro">Importados de DrPro</option><option value="cepi">Capturados aquí</option>
          </select>
        </label>
      </div>

      <div v-if="tab === 'graficos'" class="rep-fila rep-agrupar">
        <label class="rep-campo"><span>Agrupar por</span>
          <select v-model="groupBy" data-test="group-by">
            <option v-for="d in DIMENSIONES" :key="d.key" :value="d.key">{{ d.label }}</option>
          </select>
        </label>
        <label class="rep-campo"><span>y luego por</span>
          <select v-model="thenBy" data-test="then-by">
            <option value="">— nada —</option>
            <option v-for="d in DIMENSIONES" :key="d.key" :value="d.key" :disabled="d.key === groupBy || d.key === 'mes'">{{ d.label }}</option>
          </select>
        </label>
        <fieldset class="rep-campo rep-contar">
          <legend>Contar</legend>
          <label><input v-model="unit" type="radio" value="consultas" data-test="unit-consultas" /> Consultas</label>
          <label><input v-model="unit" type="radio" value="pacientes" data-test="unit-pacientes" /> Pacientes</label>
        </fieldset>
      </div>

      <!-- Buscar queda pegado abajo mientras se ven los filtros (PAPER §41.3, 2026-12-16). -->
      <div class="rep-acciones rep-buscar-fijo">
        <button type="submit" class="rep-btn primario" :disabled="loading" data-test="buscar">{{ loading ? 'Buscando…' : 'Buscar' }}</button>
        <button type="button" class="rep-btn" :disabled="loading" data-test="limpiar" @click="limpiar">Limpiar filtros</button>
      </div>
    </form>

    <p v-if="error" class="rep-error" data-test="error">{{ error }} <button type="button" class="rep-link" @click="buscar">Reintentar</button></p>
    <p v-if="result && result.truncated" class="rep-aviso" data-test="truncado">
      Hay más consultas de las que entran en un reporte: se usaron las {{ fmt(result.scanned) }} más recientes. Acota el rango de fechas para verlas todas.
    </p>

    <!-- GRÁFICOS -->
    <div v-if="tab === 'graficos'" ref="resultsEl" class="rep-cuerpo" :aria-busy="loading ? 'true' : 'false'">
      <p v-if="loading && !result" class="rep-estado">Cargando reporte…</p>
      <template v-else-if="result">
        <p class="rep-kpis" data-test="kpis">
          <span><strong>{{ fmt(result.total) }}</strong> consultas</span>
          <span><strong>{{ fmt(result.patients) }}</strong> pacientes únicos</span>
          <!-- PAPER §43.6: asertividad de atención primaria. Siempre visible; sin casos
               comparables lo dice en vez de mostrar un 0 %. -->
          <span data-test="concordancia" :title="concordanceTitle">{{ concordanceText }}</span>
          <button type="button" class="rep-link" :disabled="!result.rows.length"
                  :title="result.rows.length ? 'Bajar a la lista de consultas: cada una abre la ficha del paciente' : 'Ninguna consulta coincide con los filtros'"
                  data-test="ir-consultas" @click="reveal(rowsEl)">Ver las consultas ↓</button>
        </p>
        <p v-if="!result.total" class="rep-estado" data-test="vacio">Ninguna consulta coincide con los filtros.</p>
        <template v-else>
          <ReportChart :class="{ refrescando: loading }" :groups="result.groups" :series="result.series || []" :unit="result.unit"
                       :kind="result.group_by === 'mes' ? 'columns' : 'bars'" :title="chartTitle" :group-label="dimLabel(result.group_by)" />
          <div class="rep-acciones">
            <button type="button" class="rep-btn" data-test="csv-grupos" @click="exportGroups">⬇ Exportar CSV del agrupado</button>
            <button type="button" class="rep-btn" data-test="csv-filas" @click="exportRows">⬇ Exportar CSV de las consultas</button>
          </div>
          <h3 ref="rowsEl" class="rep-sub">Consultas <small v-if="result.rows_total > result.rows.length">(las {{ result.rows.length }} más recientes de {{ fmt(result.rows_total) }}; el CSV lleva las mismas)</small></h3>
          <ul class="rep-lista" data-test="filas">
            <li v-for="r in result.rows" :key="r.episode_id">
              <button type="button" class="rep-fila-caso" :disabled="!r.patient_id" :data-episode="r.episode_id"
                      :title="r.patient_id ? 'Abrir la ficha del paciente' : 'La consulta no tiene paciente'" @click="abrirFicha(r.patient_id)">
                <span class="rep-fecha">{{ r.fecha || '—' }}</span>
                <span class="rep-info">
                  <strong>{{ r.paciente || 'Paciente sin nombre' }}</strong>
                  <span v-if="r.cedula" class="rep-meta">{{ r.cedula }}</span>
                  <span class="rep-dx">{{ r.diagnostico || r.codigo_cie10 || 'Sin diagnóstico' }}</span>
                  <span v-if="r.diagnostico_primario || r.diagnostico_especialista" class="rep-meta" data-test="dx-doble">Primario: {{ r.diagnostico_primario || 'sin diagnóstico' }} · Especialista: {{ r.diagnostico_especialista || 'sin diagnóstico' }}</span>
                  <span class="rep-meta">{{ [r.sexo, r.edad !== null && r.edad !== undefined ? `${r.edad} años` : null, r.medico, rowPriority(r)].filter(Boolean).join(' · ') }}</span>
                </span>
              </button>
            </li>
          </ul>
        </template>
      </template>
    </div>

    <!-- LISTADO DE PACIENTES -->
    <div v-else ref="listEl" class="rep-cuerpo" :aria-busy="loading ? 'true' : 'false'">
      <p v-if="loading && !list" class="rep-estado">Cargando listado…</p>
      <template v-else-if="list">
        <div class="rep-list-bar">
          <p class="rep-kpis" data-test="kpis-listado">
            <span><strong>{{ fmt(list.data.length) }}</strong> pacientes</span>
            <span><strong>{{ fmt(list.total) }}</strong> consultas</span>
          </p>
          <label class="rep-campo rep-orden"><span>Ordenar por</span>
            <select v-model="sort" data-test="sort">
              <option v-for="o in ORDENES" :key="o.key" :value="o.key">{{ o.label }}</option>
            </select>
          </label>
          <span class="rep-acciones">
            <button type="button" class="rep-btn" :disabled="!list.data.length" :title="list.data.length ? 'Descargar la lista completa' : 'No hay pacientes que exportar'"
                    data-test="csv-listado" @click="exportList">⬇ Exportar CSV</button>
            <button type="button" class="rep-btn" :disabled="!list.data.length" :title="list.data.length ? 'Imprimir la lista completa' : 'No hay pacientes que imprimir'"
                    data-test="imprimir" @click="imprimir">🖨 Imprimir</button>
          </span>
        </div>
        <p v-if="!list.data.length" class="rep-estado" data-test="vacio-listado">Ningún paciente tiene consultas con estos filtros.</p>
        <template v-else>
          <p class="rep-print-only rep-print-head">Listado de pacientes · {{ rangoTexto }} · {{ fmt(list.data.length) }} pacientes</p>
          <div class="rep-tabla-wrap">
            <table class="rep-tabla" data-test="tabla-listado">
              <thead>
                <tr>
                  <th scope="col">Paciente</th><th scope="col">Cédula</th><th scope="col">Sexo</th><th scope="col" class="num">Edad</th>
                  <th scope="col">Celular</th><th scope="col" class="num">Consultas</th><th scope="col">Primera</th><th scope="col">Última</th>
                  <th scope="col">Último diagnóstico</th><th scope="col">Médico</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="p in visiblePatients" :key="p.patient_id" class="rep-tr" tabindex="0" :data-patient="p.patient_id"
                    title="Abrir la ficha del paciente" @click="abrirFicha(p.patient_id)" @keydown.enter="abrirFicha(p.patient_id)">
                  <th scope="row">{{ displayName(p) }}</th>
                  <td>{{ p.cedula || '—' }}</td>
                  <td>{{ p.sexo || '—' }}</td>
                  <td class="num">{{ p.edad ?? '—' }}</td>
                  <td>{{ p.celular || '—' }}</td>
                  <td class="num">{{ p.consultas }}</td>
                  <td>{{ p.primera || '—' }}</td>
                  <td>{{ p.ultima || '—' }}</td>
                  <td>{{ p.ultimo_diagnostico || '—' }}</td>
                  <td>{{ p.ultimo_medico || '—' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <nav class="rep-paginas" aria-label="Páginas del listado">
            <button type="button" class="rep-btn" :disabled="page === 0" :title="page === 0 ? 'Ya estás en la primera página' : 'Página anterior'" data-test="pag-ant" @click="page--">‹ Anterior</button>
            <span data-test="pag-info">{{ page * PAGE + 1 }}–{{ Math.min((page + 1) * PAGE, sortedPatients.length) }} de {{ fmt(sortedPatients.length) }}</span>
            <button type="button" class="rep-btn" :disabled="(page + 1) * PAGE >= sortedPatients.length" :title="(page + 1) * PAGE >= sortedPatients.length ? 'Ya estás en la última página' : 'Página siguiente'" data-test="pag-sig" @click="page++">Siguiente ›</button>
          </nav>
        </template>
      </template>
    </div>
  </section>
</template>

<script setup>
import { ref, reactive, computed, watch, onMounted, nextTick } from 'vue';
import { useRouter } from 'vue-router';
import { getReport, getReportDiagnoses, getReportCities, listGroupMembers, listarPacientesBusqueda } from '../api.js';
import ReportChart from './ReportChart.vue';
import MultiSelectSearch from './MultiSelectSearch.vue';
import { toCsv, groupsCsv, downloadCsv, sortPatients, defaultRange, patientOption, memberOption, DEFAULT_PRIORITY } from '../reportes.js';

const props = defineProps({ user: { type: Object, default: null } });
const router = useRouter();

const DIMENSIONES = [
  { key: 'diagnostico', label: 'Diagnóstico (CIE-10)' },
  { key: 'capitulo', label: 'Capítulo CIE-10' },
  { key: 'sexo', label: 'Sexo' },
  { key: 'edad', label: 'Grupo etario' },
  { key: 'mes', label: 'Mes' },
  { key: 'medico', label: 'Médico' },
  { key: 'origen', label: 'Origen' },
  { key: 'estado', label: 'Estado' },
  { key: 'prioridad', label: 'Prioridad' },
  { key: 'ciudad', label: 'Ciudad / sector' },
  { key: 'etnia', label: 'Etnia' },
];
const ORDENES = [
  { key: 'apellido', label: 'Apellido (A–Z)' },
  { key: 'nombre', label: 'Nombre (A–Z)' },
  { key: 'ultima', label: 'Última consulta' },
  { key: 'consultas', label: 'Número de consultas' },
  { key: 'edad', label: 'Edad' },
];
const ESTADOS = ['agendado', 'en_curso', 'cerrado', 'enviada', 'en_triage', 'respondida', 'derivada', 'alta'];
const PRIORIDADES = ['Urgente', 'Preferente', 'Programada'];
const ETNIAS = ['mestiza', 'blanco', 'afro', 'otra'];
const PAGE = 100;

function emptyFilters() {
  return { ...defaultRange(), diagnosticos: [], pacientes: [], medicos: [], sexo: '', edadMin: '', edadMax: '', ciudades: [], etnia: '', estado: '', prioridad: '', origen: '' };
}
const f = reactive(emptyFilters());
const tab = ref('graficos');
const groupBy = ref('diagnostico');
const thenBy = ref('');
const unit = ref('consultas');
const sort = ref('apellido');
const page = ref(0);
const loading = ref(false);
const error = ref('');
const result = ref(null);
const list = ref(null);
const printing = ref(false);
let seq = 0;

const activeOrg = computed(() => (props.user?.orgs || []).find((o) => o.id === props.user?.org_id) || null);
const hasDrpro = computed(() => (activeOrg.value?.features || []).includes('drpro'));
watch(groupBy, (g) => { if (thenBy.value === g) thenBy.value = ''; });

// Opciones de los selectores: pacientes de la org activa (búsqueda en el ERP, que ya acota
// por organización) y médicos = miembros de la org (la misma lista que el calendario).
async function searchPatients(q) {
  const r = await listarPacientesBusqueda({ q, limit: 30 });
  return (r?.data || []).map(patientOption);
}
const members = ref([]);
const membersLoading = ref(false);
const membersError = ref('');
const doctorOptions = computed(() => members.value.map(memberOption).filter(Boolean));
async function loadMembers() {
  membersLoading.value = true; membersError.value = '';
  try {
    const r = await listGroupMembers('todos');
    members.value = r?.data || [];
  } catch (e) {
    membersError.value = `No se pudieron cargar los médicos: ${e?.message || 'sin conexión'}`;
  } finally {
    membersLoading.value = false;
  }
}
const diagnosisOptions = ref([]);
const diagnosesLoading = ref(false);
const diagnosesError = ref('');
async function loadDiagnoses() {
  diagnosesLoading.value = true; diagnosesError.value = '';
  try {
    const r = await getReportDiagnoses();
    diagnosisOptions.value = (r?.data || []).map((d) => ({ value: d.value, label: d.label, hint: `${d.count} consulta${d.count === 1 ? '' : 's'}` }));
  } catch (e) {
    diagnosesError.value = `No se pudieron cargar los diagnósticos: ${e?.message || 'sin conexión'}`;
  } finally {
    diagnosesLoading.value = false;
  }
}
const cityOptions = ref([]);
const citiesLoading = ref(false);
const citiesError = ref('');
async function loadCities() {
  citiesLoading.value = true; citiesError.value = '';
  try {
    const r = await getReportCities();
    cityOptions.value = (r?.data || []).map((c) => ({ value: c.value, label: c.label, hint: `${c.count} paciente${c.count === 1 ? '' : 's'}` }));
  } catch (e) {
    citiesError.value = `No se pudieron cargar las ciudades: ${e?.message || 'sin conexión'}`;
  } finally {
    citiesLoading.value = false;
  }
}
const rowPriority = (r) => `Prioridad ${r.prioridad || DEFAULT_PRIORITY}`;
const ids = (list) => list.map((o) => o.value).join(',');

const fmt = (n) => Number(n || 0).toLocaleString('es-EC');
const dimLabel = (k) => DIMENSIONES.find((d) => d.key === k)?.label || 'Grupo';
const chartTitle = computed(() => {
  const r = result.value;
  if (!r) return '';
  const u = r.unit === 'pacientes' ? 'Pacientes únicos' : 'Consultas';
  return `${u} por ${dimLabel(r.group_by).toLowerCase()}${r.then_by ? ` y ${dimLabel(r.then_by).toLowerCase()}` : ''}`;
});
const rangoTexto = computed(() => (f.from || f.to ? `${f.from || 'inicio'} a ${f.to || 'hoy'}` : 'todo el histórico'));

/** Los parámetros del endpoint: solo los que tienen valor. */
function params(mode) {
  const p = {
    mode, from: f.from, to: f.to, diagnosticos: ids(f.diagnosticos), paciente_ids: ids(f.pacientes), medico_ids: ids(f.medicos),
    sexo: f.sexo, edad_min: f.edadMin, edad_max: f.edadMax, ciudades: ids(f.ciudades), etnia: f.etnia,
    estado: f.estado, prioridad: f.prioridad, origen: hasDrpro.value ? f.origen : '',
  };
  if (mode === 'patients') p.sort = sort.value;
  else Object.assign(p, { group_by: groupBy.value, then_by: thenBy.value, unit: unit.value });
  return Object.fromEntries(Object.entries(p).filter(([, v]) => v !== '' && v !== null && v !== undefined));
}

const resultsEl = ref(null);
const rowsEl = ref(null);
const listEl = ref(null);

function reveal(el) {
  el?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
}

// Buscar a mano lleva al resultado: en el teléfono queda varias pantallas debajo de los
// filtros (obs. del Dr. Palacios, 2026-12-15). La carga inicial no mueve la pantalla.
async function searchAndReveal() {
  await buscar();
  if (error.value) return;
  await nextTick();
  reveal(tab.value === 'listado' ? listEl.value : resultsEl.value);
}

async function buscar() {
  const mode = tab.value === 'listado' ? 'patients' : 'groups';
  const my = ++seq;
  loading.value = true;
  error.value = '';
  try {
    const r = await getReport(params(mode));
    if (my !== seq) return;
    if (mode === 'patients') { list.value = r; page.value = 0; } else result.value = r;
  } catch (e) {
    if (my !== seq) return;
    error.value = e?.status === 403
      ? 'Tu rol no puede leer consultas o pacientes de esta organización.'
      : `No se pudo cargar el reporte: ${e?.message || e}`;
  } finally {
    if (my === seq) loading.value = false;
  }
}

function setTab(t) {
  if (tab.value === t) return;
  tab.value = t;
  if (t === 'listado' ? !list.value : !result.value) buscar();
}
function limpiar() { Object.assign(f, emptyFilters()); }

function abrirFicha(patientId) {
  if (!patientId) return;
  router.push({ name: 'chat-paciente', params: { patientId, seccion: 'ficha' } });
}

// Listado: ordenado en el cliente (el mismo orden del bot) y paginado de a 100.
const sortedPatients = computed(() => (list.value ? sortPatients(list.value.data, sort.value) : []));
const visiblePatients = computed(() => (printing.value ? sortedPatients.value : sortedPatients.value.slice(page.value * PAGE, (page.value + 1) * PAGE)));
watch(sort, () => { page.value = 0; });
function displayName(p) {
  if (p.apellidos && p.nombre) return `${p.apellidos}, ${p.nombre}`;
  return p.paciente || p.apellidos || p.nombre || 'Paciente sin nombre';
}

const stamp = () => new Date().toISOString().slice(0, 10);
function exportGroups() {
  const r = result.value;
  downloadCsv(`reporte-${r.group_by}${r.then_by ? `-${r.then_by}` : ''}-${stamp()}.csv`, groupsCsv(r.groups, r.series, dimLabel(r.group_by)));
}
// PAPER §43.6: de las consultas con Dg del primario y del especialista, cuántas coinciden.
const concordanceText = computed(() => {
  const c = result.value?.concordance;
  if (!c || !c.comparables) return 'Asertividad del primario: sin consultas respondidas con los dos diagnósticos';
  return `Asertividad del primario: ${Math.round((100 * c.coinciden) / c.comparables)} % (${fmt(c.coinciden)} de ${fmt(c.comparables)})`;
});
const concordanceTitle = 'Consultas en las que el diagnóstico del primario coincide con el del especialista (mismo código CIE-10, o mismo texto). Las que el primario envió sin diagnóstico no cuentan.';

function exportRows() {
  downloadCsv(`reporte-consultas-${stamp()}.csv`, toCsv(result.value.rows, [
    { label: 'Fecha', value: (r) => r.fecha },
    { label: 'Paciente', value: (r) => r.paciente },
    { label: 'Cédula', value: (r) => r.cedula },
    { label: 'Sexo', value: (r) => r.sexo },
    { label: 'Edad', value: (r) => r.edad },
    { label: 'Diagnóstico', value: (r) => r.diagnostico },
    { label: 'CIE-10', value: (r) => r.codigo_cie10 },
    { label: 'Dg del primario', value: (r) => r.diagnostico_primario },
    { label: 'Dg del especialista', value: (r) => r.diagnostico_especialista },
    { label: 'Médico', value: (r) => r.medico },
    { label: 'Prioridad', value: (r) => r.prioridad || DEFAULT_PRIORITY },
  ]));
}
function exportList() {
  downloadCsv(`listado-pacientes-${stamp()}.csv`, toCsv(sortedPatients.value, [
    { label: 'Apellidos', value: (p) => p.apellidos },
    { label: 'Nombre', value: (p) => p.nombre || (!p.apellidos ? p.paciente : '') },
    { label: 'Cédula', value: (p) => p.cedula },
    { label: 'Sexo', value: (p) => p.sexo },
    { label: 'Edad', value: (p) => p.edad },
    { label: 'Celular', value: (p) => p.celular },
    { label: 'Consultas', value: (p) => p.consultas },
    { label: 'Primera consulta', value: (p) => p.primera },
    { label: 'Última consulta', value: (p) => p.ultima },
    { label: 'Último diagnóstico', value: (p) => p.ultimo_diagnostico },
    { label: 'Médico de la última consulta', value: (p) => p.ultimo_medico },
  ]));
}

/** Imprime la lista COMPLETA: mientras dura, la tabla deja de paginar y se esconde lo demás. */
async function imprimir() {
  printing.value = true;
  document.body.classList.add('rep-printing');
  await nextTick();
  try { window.print(); } finally {
    document.body.classList.remove('rep-printing');
    printing.value = false;
  }
}

onMounted(() => { buscar(); loadMembers(); loadDiagnoses(); loadCities(); });
</script>

<style scoped>
.rep { display: flex; flex-direction: column; height: 100%; min-height: 0; overflow-y: auto; }
.rep-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 10px 14px; border-bottom: 1px solid var(--border); }
.rep-titulo { flex: 1; margin: 0; font-size: 1.05rem; color: var(--accent); }
.rep-tabs { display: flex; gap: 4px; }
.rep-tab { padding: 6px 12px; font-size: 14px; color: var(--text); background: var(--bg); border: 1px solid var(--border); border-radius: 999px; cursor: pointer; }
.rep-tab.on { color: #fff; background: var(--accent); border-color: var(--accent); }

.rep-filtros { display: flex; flex-direction: column; gap: 8px; padding: 10px 14px; border-bottom: 1px solid var(--border); }
.rep-fila { display: flex; flex-wrap: wrap; gap: 8px; }
.rep-campo { display: flex; flex: 1 1 140px; flex-direction: column; gap: 2px; min-width: 0; font-size: 12px; color: var(--text-muted); }
.rep-campo.rep-corto { flex: 0 1 90px; }
.rep-campo.rep-ancho { flex-basis: 100%; }
.rep-campo input, .rep-campo select, .rep-campo :deep(input) {
  width: 100%; box-sizing: border-box; padding: 7px 8px; font-size: 14px; color: var(--text);
  background: var(--bot-bg, #fff); border: 1px solid var(--border); border-radius: 8px;
}
.rep-campo select:disabled { opacity: .6; cursor: not-allowed; }
.rep-contar { margin: 0; padding: 0; border: 0; flex-direction: row; flex-wrap: wrap; align-items: center; gap: 10px; }
.rep-contar legend { width: 100%; padding: 0; margin-bottom: 4px; }
.rep-contar label { display: inline-flex; align-items: center; gap: 4px; font-size: 14px; color: var(--text); }
.rep-acciones { display: flex; flex-wrap: wrap; gap: 8px; }
.rep-buscar-fijo { position: sticky; bottom: 0; z-index: 2; margin: 0 -14px -10px; padding: 8px 14px; background: var(--bg); border-top: 1px solid var(--border); }
.rep-btn { padding: 7px 12px; font-size: 14px; color: var(--text); background: var(--bg); border: 1px solid var(--border); border-radius: 8px; cursor: pointer; }
.rep-btn.primario { font-weight: 600; color: #fff; background: var(--accent); border-color: var(--accent); }
.rep-btn:disabled { opacity: .5; cursor: not-allowed; }

.rep-error { margin: 0; padding: 8px 14px; color: #b91c1c; font-size: 14px; }
.rep-aviso { margin: 0; padding: 8px 14px; color: #92400e; background: #fffbeb; font-size: 14px; }
.rep-link { font-size: 13px; color: #0369a1; background: none; border: 0; text-decoration: underline; cursor: pointer; }
.rep-link:disabled { color: var(--text-muted); text-decoration: none; cursor: not-allowed; }
.rep-estado { padding: 16px; margin: 0; text-align: center; color: #94a3b8; }

.rep-cuerpo { display: flex; flex-direction: column; gap: 12px; padding: 12px 14px 20px; }
.rep-kpis { display: flex; flex-wrap: wrap; gap: 6px 18px; margin: 0; font-size: 14px; color: var(--text-muted); }
.rep-kpis strong { font-size: 1.4rem; color: var(--text); }
.refrescando { opacity: .55; transition: opacity .15s; }
.rep-sub { margin: 4px 0 0; font-size: 14px; }
.rep-sub small { font-weight: 400; color: var(--text-muted); }
.rep-lista { display: flex; flex-direction: column; gap: 6px; margin: 0; padding: 0; list-style: none; }
.rep-fila-caso { display: grid; grid-template-columns: 88px 1fr; gap: 10px; width: 100%; padding: 8px 10px; text-align: left; color: var(--text); background: var(--bot-bg, #fff); border: 1px solid var(--border); border-radius: 10px; cursor: pointer; }
.rep-fila-caso:hover:not(:disabled) { border-color: var(--accent); }
.rep-fila-caso:disabled { opacity: .6; cursor: not-allowed; }
.rep-fecha { font-size: 13px; font-weight: 600; font-variant-numeric: tabular-nums; }
.rep-info { display: flex; flex-direction: column; gap: 2px; min-width: 0; font-size: 14px; }
.rep-dx { overflow-wrap: anywhere; }
.rep-meta { font-size: 12px; color: var(--text-muted); }

.rep-list-bar { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 10px; }
.rep-orden { flex: 0 1 200px; }
.rep-tabla-wrap { overflow-x: auto; border: 1px solid var(--border); border-radius: 10px; }
.rep-tabla { width: 100%; min-width: 760px; border-collapse: collapse; font-size: 13px; background: var(--bot-bg, #fff); }
.rep-tabla th, .rep-tabla td { padding: 6px 8px; text-align: left; vertical-align: top; border-bottom: 1px solid var(--border); }
.rep-tabla thead th { position: sticky; top: 0; font-size: 12px; color: var(--text-muted); background: var(--bot-bg, #fff); }
.rep-tabla tbody th { font-weight: 600; }
.rep-tabla .num { text-align: right; font-variant-numeric: tabular-nums; }
.rep-tr { cursor: pointer; }
.rep-tr:hover, .rep-tr:focus { background: var(--bg); outline: none; }
.rep-paginas { display: flex; align-items: center; justify-content: center; gap: 10px; font-size: 13px; color: var(--text-muted); }
.rep-print-only { display: none; }

@media print {
  :global(body.rep-printing .topbar), :global(body.rep-printing .notif-toast) { display: none !important; }
  .rep.imprimiendo { height: auto; overflow: visible; }
  .rep.imprimiendo .rep-head, .rep.imprimiendo .rep-filtros, .rep.imprimiendo .rep-list-bar,
  .rep.imprimiendo .rep-paginas, .rep.imprimiendo .rep-aviso, .rep.imprimiendo .rep-error { display: none; }
  .rep.imprimiendo .rep-print-only { display: block; margin: 0 0 6px; font-size: 12px; }
  .rep.imprimiendo .rep-tabla-wrap { overflow: visible; border: 0; }
  .rep.imprimiendo .rep-tabla { min-width: 0; font-size: 10px; color: #000; background: #fff; }
  .rep.imprimiendo .rep-tabla thead { display: table-header-group; }
  .rep.imprimiendo .rep-tabla tr { break-inside: avoid; }
}
</style>
