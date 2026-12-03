<template>
  <!-- Calendario (PAPER §40): citas y cirugías (eventos con hora y médicos), los próximos
       controles de la ficha (§33, solo lectura) y los turnos (§32), que se gestionan aquí
       desde que Turnos dejó de ser una sección aparte (§32.3). -->
  <section class="cal">
    <header class="cal-head">
      <div class="cal-nav">
        <button type="button" class="cal-btn" :aria-label="vista === 'mes' ? 'Mes anterior' : 'Semanas anteriores'"
                :title="vista === 'mes' ? 'Mes anterior' : 'Las 8 semanas anteriores'" @click="mover(-1)">‹</button>
        <h2 class="cal-mes" data-test="mes">{{ vista === 'mes' ? tituloMes : tituloSemanas }}</h2>
        <button type="button" class="cal-btn" :aria-label="vista === 'mes' ? 'Mes siguiente' : 'Semanas siguientes'"
                :title="vista === 'mes' ? 'Mes siguiente' : 'Las 8 semanas siguientes'" @click="mover(1)">›</button>
        <button type="button" class="cal-btn" :disabled="enHoy" :title="enHoy ? 'Ya estás en hoy' : 'Ir a hoy'" @click="irAHoy">Hoy</button>
        <button type="button" class="cal-btn" :disabled="cargando" :title="cargando ? 'Cargando…' : 'Volver a cargar'"
                aria-label="Volver a cargar" @click="cargar">↻</button>
      </div>
      <div class="cal-vistas" role="tablist">
        <button type="button" role="tab" class="cal-vista" :class="{ on: vista === 'mes' }" data-vista="mes"
                :aria-selected="vista === 'mes' ? 'true' : 'false'" title="Mes con citas, cirugías, controles y turnos" @click="vista = 'mes'">Mes</button>
        <button type="button" role="tab" class="cal-vista" :class="{ on: vista === 'turnos' }" data-vista="turnos"
                :aria-selected="vista === 'turnos' ? 'true' : 'false'" title="Quién está de turno cada semana" @click="vista = 'turnos'">Turnos por semana</button>
      </div>
      <div v-if="vista === 'mes'" class="cal-filtros">
        <button v-for="t in TIPOS" :key="t.key" type="button" class="cal-chip" :class="[`cal-chip-${t.key}`, { on: filtros[t.key] }]"
                :aria-pressed="filtros[t.key] ? 'true' : 'false'" :data-filtro="t.key"
                :title="filtros[t.key] ? `Ocultar ${t.plural.toLowerCase()}` : `Mostrar ${t.plural.toLowerCase()}`"
                @click="filtros[t.key] = !filtros[t.key]">{{ t.plural }}</button>
        <label class="cal-mios" title="Citas y cirugías donde soy uno de los médicos, controles que indiqué y mis turnos">
          <input v-model="soloMios" type="checkbox" data-test="solo-mios" /> Solo míos
        </label>
        <span class="cal-acciones">
          <button v-if="puedeEscribir" type="button" class="cal-nuevo" data-test="nueva-cita" @click="abrirForm('cita')">＋ Cita</button>
          <button v-if="puedeEscribir" type="button" class="cal-nuevo" data-test="nueva-cirugia" @click="abrirForm('cirugia')">＋ Cirugía</button>
        </span>
      </div>
      <div class="cal-turnos-head">
        <label class="cal-grupo-l">Turnos de
          <select v-model="grupo" class="cal-grupo" data-test="grupo" aria-label="Grupo de los turnos" :disabled="!grupos.length"
                  :title="!grupos.length ? (cargandoGrupos ? 'Cargando grupos…' : 'No hay grupos con turnos') : 'Grupo cuyos turnos se ven y se editan'">
            <option v-if="!grupos.length" value="">{{ cargandoGrupos ? 'Cargando grupos…' : 'Sin grupos' }}</option>
            <option v-for="g in grupos" :key="g.slug" :value="g.slug">{{ g.name }}</option>
          </select>
        </label>
        <span class="cal-hoy-turno" data-test="de-turno-hoy">
          Responsable de turno hoy: <strong>{{ deTurnoHoy.length ? deTurnoHoy.join(', ') : 'nadie asignado (avisa a todo el grupo)' }}</strong>
        </span>
      </div>
    </header>

    <p v-for="e in errores" :key="e" class="cal-error">{{ e }} <button type="button" class="cal-link" @click="cargar">Reintentar</button></p>
    <p v-if="aviso" class="cal-aviso" :class="{ 'cal-aviso-error': avisoError }" data-test="aviso">{{ aviso }}</p>

    <!-- Vista de mes -->
    <div v-if="vista === 'mes'" class="cal-cuerpo">
      <div class="cal-grilla" role="grid" :aria-busy="cargando ? 'true' : 'false'">
        <div v-for="d in DIAS_CORTOS" :key="d" class="cal-dsem" role="columnheader">{{ d }}</div>
        <button v-for="c in celdas" :key="c.fecha" type="button" role="gridcell" class="cal-dia"
                :class="{ fuera: !c.delMes, hoy: c.fecha === hoy, sel: c.fecha === diaSel }"
                :data-dia="c.fecha" :aria-label="`${fechaLarga(c.fecha)}: ${c.items.length} eventos`"
                @click="diaSel = c.fecha">
          <span class="cal-num">{{ Number(c.fecha.slice(8)) }}</span>
          <span v-if="c.turnos.length" class="cal-banda" :title="`De turno: ${c.turnos.map((t) => t.user_name).join(', ')}`" />
          <span v-for="it in c.items.slice(0, 3)" :key="it.key" class="cal-item" :class="`cal-t-${it.tipo}`">{{ it.corto }}</span>
          <span v-if="c.items.length > 3" class="cal-mas">+{{ c.items.length - 3 }}</span>
        </button>
      </div>

      <section class="cal-agenda" data-test="agenda">
        <h3 class="cal-agenda-titulo">{{ fechaLarga(diaSel) }}</h3>
        <p v-if="cargando && !cargadoUnaVez" class="cal-estado">Cargando calendario…</p>
        <template v-else>
          <div v-if="filtros.turno" class="cal-turno">
            <span class="cal-turno-gente">
              De turno:
              <span v-if="!agendaTurnos.length" class="cal-gris">nadie asignado</span>
              <span v-for="t in agendaTurnos" :key="t.id" class="cal-persona" data-test="turno">
                <strong>{{ t.user_name }}</strong>
                <button v-if="puedeTurnos" type="button" class="cal-quitar" data-test="quitar-turno" :disabled="ocupadoTurno"
                        :title="ocupadoTurno ? 'Espera a que termine el cambio anterior' : `Quitar a ${t.user_name} de su turno (${diaCorto(t.starts_on)}–${diaCorto(t.ends_on)})`"
                        :aria-label="`Quitar a ${t.user_name}`" @click="quitarTurnoDe(t)">✕</button>
              </span>
            </span>
            <button v-if="puedeTurnos" type="button" class="cal-link" data-test="asignar-turno" :disabled="!grupo"
                    :title="grupo ? 'Asignar a alguien de turno' : 'Elige primero el grupo'" @click="abrirAsignar(diaSel)">Asignar turno</button>
          </div>
          <p v-if="!agenda.length" class="cal-estado">{{ vacioTexto }}</p>
          <ul v-else class="cal-lista">
            <li v-for="it in agenda" :key="it.key">
              <button type="button" class="cal-fila" :class="[`cal-borde-${it.tipo}`, { hecho: it.hecho }]"
                      :data-item="it.key" :disabled="it.tipo === 'control' && !it.patientId"
                      :title="it.tipo === 'control' ? (it.patientId ? 'Abrir la ficha del paciente' : 'El paciente ya no está disponible') : 'Ver el detalle'"
                      @click="tocar(it)">
                <span class="cal-hora">{{ it.hora }}</span>
                <span class="cal-info">
                  <span class="cal-linea1">
                    <span class="cal-badge" :class="`cal-t-${it.tipo}`">{{ etiqueta(it.tipo) }}</span>
                    <span v-if="it.hecho" class="cal-hecho">✓ Realizada</span>
                    <strong class="cal-paciente">{{ it.paciente || 'Sin paciente' }}</strong>
                  </span>
                  <span class="cal-motivo">{{ it.motivo || 'Sin motivo' }}</span>
                  <span v-if="it.meta" class="cal-meta">{{ it.meta }}</span>
                </span>
              </button>
            </li>
          </ul>
        </template>
      </section>
    </div>

    <!-- Vista de turnos por semana: lo que era la sección Turnos (PAPER §32.3) -->
    <ol v-else class="cal-semanas" data-test="semanas">
      <li v-if="cargando && !semanas.length" class="cal-estado">Cargando turnos…</li>
      <li v-for="s in semanas" :key="s.inicio" class="cal-semana" :class="{ actual: s.actual }" :data-semana="s.inicio">
        <div class="cal-sem-fechas">
          <span class="cal-sem-rango">{{ rango(s) }}</span>
          <span v-if="s.actual" class="cal-sem-chip">Esta semana</span>
        </div>
        <div class="cal-sem-gente">
          <span v-if="!s.turnos.length" class="cal-gris">Sin asignar</span>
          <span v-for="t in s.turnos" :key="t.id" class="cal-persona">
            {{ t.user_name }}<span v-if="parcial(t, s)" class="cal-gris"> ({{ diaCorto(t.starts_on) }}–{{ diaCorto(t.ends_on) }})</span>
            <button v-if="puedeTurnos" type="button" class="cal-quitar" data-test="quitar-turno" :disabled="ocupadoTurno"
                    :title="ocupadoTurno ? 'Espera a que termine el cambio anterior' : `Quitar a ${t.user_name} de este turno`"
                    :aria-label="`Quitar a ${t.user_name}`" @click="quitarTurnoDe(t)">✕</button>
          </span>
        </div>
        <div v-if="puedeTurnos" class="cal-sem-asignar">
          <select v-model="eleccion[s.inicio]" :aria-label="`Asignar semana del ${rango(s)}`" data-test="semana-miembro"
                  :disabled="ocupadoTurno || !libres(s).length"
                  :title="!libres(s).length ? (miembrosGrupo.length ? 'Todos los miembros del grupo ya están en esta semana' : 'El grupo no tiene miembros') : ''">
            <option value="">{{ libres(s).length ? 'Elegir…' : 'Sin miembros libres' }}</option>
            <option v-for="m in libres(s)" :key="m.id" :value="m.id">{{ m.name }}</option>
          </select>
          <button type="button" class="cal-btn" data-test="semana-asignar" :disabled="ocupadoTurno || !eleccion[s.inicio]"
                  :title="!eleccion[s.inicio] ? 'Elige a quién asignar' : 'Asignar de lunes a domingo'" @click="asignarSemana(s)">Asignar</button>
        </div>
      </li>
    </ol>

    <!-- Asignar un turno desde la vista de mes -->
    <div v-if="asignando" class="cal-modal" role="dialog" aria-modal="true" aria-labelledby="cal-asig-tit" @click.self="asignando = null">
      <form class="cal-panel" data-test="form-turno" novalidate @submit.prevent="guardarAsignacion">
        <h3 id="cal-asig-tit" class="cal-panel-tit">Asignar turno · {{ nombreGrupo }}</h3>
        <label class="cal-campo">Quién
          <select v-model="asignando.userId" data-test="turno-miembro" :disabled="!miembrosGrupo.length"
                  :title="miembrosGrupo.length ? '' : 'El grupo no tiene miembros'">
            <option value="">{{ miembrosGrupo.length ? 'Elegir…' : 'Sin miembros' }}</option>
            <option v-for="m in miembrosGrupo" :key="m.id" :value="m.id">{{ m.name }}</option>
          </select>
        </label>
        <div class="cal-fila2">
          <label class="cal-campo">Desde <input v-model="asignando.startsOn" type="date" data-test="turno-desde" /></label>
          <label class="cal-campo">Hasta <input v-model="asignando.endsOn" type="date" data-test="turno-hasta" /></label>
        </div>
        <p v-if="asignando.error" class="cal-error">{{ asignando.error }}</p>
        <div class="cal-botones">
          <button type="button" class="cal-btn" @click="asignando = null">Cancelar</button>
          <button type="submit" class="cal-btn primario" data-test="turno-guardar" :disabled="ocupadoTurno"
                  :title="ocupadoTurno ? 'Guardando…' : 'Asignar el turno'">{{ ocupadoTurno ? 'Guardando…' : 'Asignar' }}</button>
        </div>
      </form>
    </div>

    <!-- Detalle de una cita o cirugía -->
    <div v-if="detalle" class="cal-modal" role="dialog" aria-modal="true" aria-labelledby="cal-det-tit" @click.self="cerrarDetalle">
      <div class="cal-panel" data-test="detalle">
        <h3 id="cal-det-tit" class="cal-panel-tit">
          <span class="cal-badge" :class="`cal-t-${detalle.kind}`">{{ etiqueta(detalle.kind) }}</span> {{ detalle.title }}
        </h3>
        <dl class="cal-dl">
          <dt>Cuándo</dt><dd>{{ fechaLarga(localDate(new Date(detalle.starts_at))) }}, {{ localTime(detalle.starts_at) }}–{{ localTime(detalle.ends_at) }}</dd>
          <dt>Paciente</dt><dd>{{ pacienteDe(detalle) || 'Sin paciente' }}</dd>
          <dt>Médicos</dt><dd>{{ nombresParticipantes(detalle) || 'Sin médicos' }}</dd>
          <dt>Lugar</dt><dd>{{ detalle.location || '—' }}</dd>
          <dt v-if="detalle.notes">Notas</dt><dd v-if="detalle.notes">{{ detalle.notes }}</dd>
          <dt>Estado</dt><dd>{{ detalle.status === 'done' ? 'Realizada' : 'Agendada' }}</dd>
          <dt v-if="detalle.created_by_name">Agendó</dt><dd v-if="detalle.created_by_name">{{ detalle.created_by_name }}</dd>
        </dl>
        <div v-if="cancelando" class="cal-cancelar">
          <label class="cal-campo">Motivo de la cancelación (opcional)
            <input v-model="motivoCancel" type="text" data-test="motivo-cancel" maxlength="300" />
          </label>
          <div class="cal-botones">
            <button type="button" class="cal-btn" :disabled="ocupado" @click="cancelando = false">Volver</button>
            <button type="button" class="cal-btn peligro" data-test="confirmar-cancel" :disabled="ocupado"
                    :title="ocupado ? 'Cancelando…' : 'Cancelar el evento y avisar a los participantes'" @click="confirmarCancelar">
              {{ ocupado ? 'Cancelando…' : 'Confirmar cancelación' }}</button>
          </div>
        </div>
        <div v-else class="cal-botones">
          <button type="button" class="cal-btn" data-test="abrir-paciente" :disabled="!detalle.entity_id"
                  :title="detalle.entity_id ? 'Abrir la ficha del paciente' : 'Este evento no tiene paciente'"
                  @click="abrirPaciente(detalle.entity_id)">Abrir paciente</button>
          <template v-if="puedeEscribir">
            <button type="button" class="cal-btn" data-test="reprogramar" :disabled="ocupado" @click="editar(detalle)">Reprogramar</button>
            <button type="button" class="cal-btn" data-test="realizada" :disabled="ocupado"
                    :title="detalle.status === 'done' ? 'Volver a dejarla como agendada' : 'Marcar que ya se hizo'"
                    @click="alternarRealizada(detalle)">{{ detalle.status === 'done' ? 'Volver a agendada' : 'Marcar realizada' }}</button>
            <button type="button" class="cal-btn peligro" data-test="cancelar" :disabled="ocupado" @click="cancelando = true">Cancelar</button>
          </template>
          <button type="button" class="cal-btn" @click="cerrarDetalle">Cerrar</button>
        </div>
        <p v-if="errorDetalle" class="cal-error">{{ errorDetalle }}</p>
      </div>
    </div>

    <!-- Formulario de cita o cirugía (nueva o reprogramada): campos comunes de EventFields -->
    <div v-if="form" class="cal-modal" role="dialog" aria-modal="true" aria-labelledby="cal-form-tit" @click.self="cerrarForm">
      <form class="cal-panel" data-test="form" novalidate @submit.prevent="guardar">
        <h3 id="cal-form-tit" class="cal-panel-tit">{{ form.row.id ? 'Reprogramar' : 'Agendar' }} {{ form.row.kind === 'cirugia' ? 'cirugía' : 'cita' }}</h3>

        <div class="cal-campo">
          <span>Paciente</span>
          <div v-if="form.paciente" class="cal-pac-sel" data-test="paciente-elegido">
            <strong>{{ form.paciente.nombre }}</strong>
            <button type="button" class="cal-link" @click="form.paciente = null">Cambiar</button>
          </div>
          <template v-else>
            <input v-model="busqPac" type="search" data-test="buscar-paciente" placeholder="Nombre o cédula" aria-label="Buscar paciente" />
            <p v-if="buscandoPac" class="cal-ayuda">Buscando…</p>
            <p v-else-if="errorPac" class="cal-ayuda cal-rojo">{{ errorPac }}</p>
            <p v-else-if="busqPac.trim().length >= 2 && !resultadosPac.length" class="cal-ayuda">Ningún paciente con «{{ busqPac.trim() }}»</p>
            <ul v-if="resultadosPac.length" class="cal-opciones">
              <li v-for="p in resultadosPac" :key="p.id">
                <button type="button" class="cal-opcion" :data-paciente="p.id" @click="elegirPaciente(p)">
                  {{ nombrePaciente(p) }}<span v-if="p.cedula" class="cal-gris"> · {{ p.cedula }}</span>
                </button>
              </li>
            </ul>
          </template>
        </div>

        <EventFields :row="form.row" :members="miembros" :members-loading="cargandoMiembros" :members-error="errorMiembros"
                     :kind-locked="!!form.row.id" />

        <ul v-if="erroresForm.length" class="cal-error cal-errores" data-test="errores-form">
          <li v-for="e in erroresForm" :key="e">{{ e }}</li>
        </ul>
        <div class="cal-botones">
          <button type="button" class="cal-btn" @click="cerrarForm">Cancelar</button>
          <button type="submit" class="cal-btn primario" data-test="guardar" :disabled="guardando"
                  :title="guardando ? 'Guardando…' : 'Guardar y avisar a los participantes'">{{ guardando ? 'Guardando…' : 'Guardar' }}</button>
        </div>
      </form>
    </div>
  </section>
</template>

<script setup>
import { ref, reactive, computed, watch, onMounted, onUnmounted } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import {
  listCalendarEvents, createCalendarEvent, updateCalendarEvent, cancelCalendarEvent,
  listarControles, listarTurnos, asignarTurno, quitarTurno, listGroups, listGroupMembers, listarPacientesBusqueda, listarPacientes,
} from '../api.js';
import EventFields from './EventFields.vue';
import {
  newEventRow, rowFromEvent, validateRow, buildEventPayload, localDate, localTime,
} from '../calendarEvents.js';

const props = defineProps({ user: { type: Object, default: null } });
const router = useRouter();
const route = useRoute();

const DEFAULT_SHIFTS_GROUP = 'dermatologia';
const SHIFT_WEEKS = 8;
const TIPOS = [
  { key: 'cita', singular: 'Cita', plural: 'Citas' },
  { key: 'cirugia', singular: 'Cirugía', plural: 'Cirugías' },
  { key: 'control', singular: 'Control', plural: 'Controles' },
  { key: 'turno', singular: 'Turno', plural: 'Turnos' },
];
const DIAS_CORTOS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const etiqueta = (k) => TIPOS.find((t) => t.key === k)?.singular || k;

// ── permisos (lo que nunca se podrá hacer se oculta: excepción de permisos) ──
const permisos = computed(() => props.user?.permissions || []);
const tiene = (p) => permisos.value.includes(p) || permisos.value.includes('*:*:*:*');
const puedeEscribir = computed(() => tiene('calendar:write'));
const puedeTurnos = computed(() => tiene('groups:manage_shifts'));
const myId = computed(() => props.user?.id || '');

// ── fechas (YYYY-MM-DD) ──────────────────────────────────────────────────────
const pad = (n) => String(n).padStart(2, '0');
function sumarDias(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const diaSemanaDe = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay();
function lunesDe(iso) {
  const d = diaSemanaDe(iso);
  return sumarDias(iso, d === 0 ? -6 : 1 - d);
}
function fechaLarga(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${DIAS[diaSemanaDe(iso)]} ${Number(d)} de ${MESES[Number(m) - 1]} ${y}`;
}
function diaCorto(iso) {
  const [, m, d] = iso.split('-');
  return `${Number(d)} ${MESES[Number(m) - 1].slice(0, 3)}`;
}

const vista = ref('mes');                         // 'mes' | 'turnos'
const hoy = ref(localDate());
const diaInicial = DATE_RE.test(String(route?.query?.dia || '')) ? String(route.query.dia) : hoy.value;
const mes = ref(diaInicial.slice(0, 7));          // 'YYYY-MM' visible
const diaSel = ref(diaInicial);
const semanasDesde = ref(lunesDe(hoy.value));     // primer lunes de la vista de turnos
const enHoy = computed(() => (vista.value === 'mes'
  ? mes.value === hoy.value.slice(0, 7) && diaSel.value === hoy.value
  : semanasDesde.value === lunesDe(hoy.value)));
const tituloMes = computed(() => {
  const [y, m] = mes.value.split('-');
  return `${MESES[Number(m) - 1].replace(/^./, (c) => c.toUpperCase())} ${y}`;
});
const tituloSemanas = computed(() => `Turnos del ${diaCorto(semanasDesde.value)} al ${diaCorto(sumarDias(semanasDesde.value, 7 * SHIFT_WEEKS - 1))}`);

/** Grilla de lunes a domingo que cubre el mes: 4 a 6 semanas. */
const rangoGrilla = computed(() => {
  const primero = `${mes.value}-01`;
  const desde = lunesDe(primero);
  const [y, m] = mes.value.split('-').map(Number);
  const ultimo = localDate(new Date(y, m, 0));
  const diaU = diaSemanaDe(ultimo);
  return { desde, hasta: sumarDias(ultimo, diaU === 0 ? 0 : 7 - diaU) };
});
const rangoSemanas = computed(() => ({ desde: semanasDesde.value, hasta: sumarDias(semanasDesde.value, 7 * SHIFT_WEEKS - 1) }));

function mover(n) {
  if (vista.value === 'turnos') { semanasDesde.value = sumarDias(semanasDesde.value, 7 * SHIFT_WEEKS * n); return; }
  const [y, m] = mes.value.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  mes.value = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  diaSel.value = mes.value === hoy.value.slice(0, 7) ? hoy.value : `${mes.value}-01`;
}
function irAHoy() {
  hoy.value = localDate();
  mes.value = hoy.value.slice(0, 7);
  diaSel.value = hoy.value;
  semanasDesde.value = lunesDe(hoy.value);
}
function irADia(dia) {
  if (!DATE_RE.test(String(dia || ''))) return;
  vista.value = 'mes';
  mes.value = dia.slice(0, 7);
  diaSel.value = dia;
}
// Desde Evolución se abre el calendario en un día: /calendario?dia=YYYY-MM-DD.
watch(() => route?.query?.dia, (d) => irADia(String(d || '')));

// ── datos ─────────────────────────────────────────────────────────────────────
const eventos = ref([]);
const controles = ref([]);
const turnos = ref([]);
const turnosHoy = ref([]);
const cargando = ref(false);
const cargadoUnaVez = ref(false);
const errores = ref([]);
const aviso = ref('');
const avisoError = ref(false);
const filtros = reactive({ cita: true, cirugia: true, control: true, turno: true });
const soloMios = ref(false);

// Grupos de los turnos: el virtual «Todos» no tiene turnos.
const grupos = ref([]);
const grupo = ref('');
const cargandoGrupos = ref(false);
const miembrosGrupo = ref([]);
const nombreGrupo = computed(() => grupos.value.find((g) => g.slug === grupo.value)?.name || grupo.value);

async function cargarGrupos() {
  cargandoGrupos.value = true;
  try {
    const r = await listGroups();
    grupos.value = (r?.data || []).filter((g) => g.kind !== 'all');
  } catch {
    grupos.value = [];
  } finally {
    cargandoGrupos.value = false;
  }
  const def = grupos.value.find((g) => g.slug === DEFAULT_SHIFTS_GROUP) || grupos.value[0];
  // Si no se pudieron leer los grupos, se intenta igual con Dermatología.
  grupo.value = def?.slug || DEFAULT_SHIFTS_GROUP;
}

async function cargarMiembrosGrupo() {
  if (!puedeTurnos.value || !grupo.value) { miembrosGrupo.value = []; return; }
  try {
    const r = await listGroupMembers(grupo.value);
    miembrosGrupo.value = (r?.data || []).map((x) => ({ id: x.user_id || x.id, name: x.name || x.user_name || x.email }));
  } catch {
    miembrosGrupo.value = [];
  }
}

const msg = (r) => r.reason?.message || 'sin conexión';

/** Turnos del rango a la vista, y los de hoy si hoy queda fuera. Devuelve el error o ''. */
async function cargarTurnos() {
  if (!grupo.value) { turnos.value = []; turnosHoy.value = []; return ''; }
  const { desde, hasta } = vista.value === 'mes' ? rangoGrilla.value : rangoSemanas.value;
  const hoyDentro = hoy.value >= desde && hoy.value <= hasta;
  const [t, th] = await Promise.allSettled([
    listarTurnos(grupo.value, { from: desde, to: hasta }),
    hoyDentro ? Promise.resolve(null) : listarTurnos(grupo.value, { from: hoy.value, to: hoy.value }),
  ]);
  if (t.status === 'rejected') { turnos.value = []; return `No se pudieron cargar los turnos: ${msg(t)}`; }
  // «Hoy» de los turnos lo manda el servidor (su zona horaria). Si en la vista de semanas
  // cae en otra semana que la del dispositivo, se vuelve a pedir desde la correcta.
  const hoyServidor = t.value?.today;
  if (vista.value === 'turnos' && hoyServidor && semanasDesde.value === lunesDe(hoy.value) && lunesDe(hoyServidor) !== semanasDesde.value) {
    hoy.value = hoyServidor;
    semanasDesde.value = lunesDe(hoyServidor);
    return cargarTurnos();
  }
  turnos.value = t.value?.data || [];
  turnosHoy.value = hoyDentro ? turnos.value : (th.status === 'fulfilled' ? th.value?.data || [] : []);
  return '';
}

let cargaId = 0;
async function cargar() {
  const id = ++cargaId;
  cargando.value = true;
  const errs = [];
  if (vista.value === 'mes') {
    const { desde, hasta } = rangoGrilla.value;
    // Cada fuente por su lado: si una falla (o no hay permiso), las otras se ven igual.
    const [ev, ctl, tur] = await Promise.allSettled([
      listCalendarEvents({ from: desde, to: hasta }),
      listarControles({ from: desde, to: hasta }),
      cargarTurnos(),
    ]);
    if (id !== cargaId) return;              // llegó tarde: ya se pidió otra cosa
    if (ev.status === 'fulfilled') { eventos.value = ev.value?.data || []; void cargarNombresPacientes(eventos.value); }
    else { eventos.value = []; errs.push(`No se pudieron cargar las citas y cirugías: ${msg(ev)}`); }
    if (ctl.status === 'fulfilled') controles.value = ctl.value?.data || [];
    else { controles.value = []; errs.push(`No se pudieron cargar los controles: ${msg(ctl)}`); }
    if (tur.status === 'fulfilled' && tur.value) errs.push(tur.value);
  } else {
    const e = await cargarTurnos();
    if (id !== cargaId) return;
    if (e) errs.push(e);
  }
  errores.value = errs;
  cargando.value = false;
  cargadoUnaVez.value = true;
}

/**
 * Nombre visible de cada paciente de los eventos. El backend devuelve el título del
 * registro, que no siempre es el nombre: se piden los pacientes en un lote y se arma
 * «nombre apellidos», como en el resto de la app. Si falla, queda el título.
 */
const nombresPacientes = ref({});
async function cargarNombresPacientes(evs) {
  const ids = [...new Set(evs.map((e) => e.entity_id).filter((id) => id && !nombresPacientes.value[id]))];
  if (!ids.length) return;
  try {
    const r = await listarPacientes({ ids });
    const next = { ...nombresPacientes.value };
    for (const p of r?.data || []) {
      const d = p.data || p;
      const nombre = [d.nombre, d.apellidos].filter(Boolean).join(' ').trim();
      if (nombre) next[p.id] = nombre;
    }
    nombresPacientes.value = next;
  } catch { /* queda el título del registro */ }
}
const pacienteDe = (e) => (e.entity_id && nombresPacientes.value[e.entity_id]) || e.entity_title || null;

const normalizar = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
const nombresParticipantes = (e) => (e.participants || [])
  .map((p) => (p.role === 'cirujano' ? `${p.name} (cirujano)` : p.name)).filter(Boolean).join(', ');

/** Todo lo que no es turno, ya filtrado, como items de la agenda. */
const items = computed(() => {
  const out = [];
  const me = myId.value;
  const myName = normalizar(props.user?.name);
  for (const e of eventos.value) {
    if (e.status === 'cancelled' || !filtros[e.kind]) continue;
    if (soloMios.value && !(e.participants || []).some((p) => p.user_id === me)) continue;
    const motivo = e.data?.motivo || String(e.title || '').replace(/^[^:]+:\s*/, '');
    out.push({
      key: `ev-${e.id}`, tipo: e.kind, fecha: localDate(new Date(e.starts_at)), orden: e.starts_at,
      hora: `${localTime(e.starts_at)}–${localTime(e.ends_at)}`,
      corto: `${localTime(e.starts_at)} ${pacienteDe(e) || motivo}`,
      paciente: pacienteDe(e), motivo, hecho: e.status === 'done',
      meta: [nombresParticipantes(e), e.location].filter(Boolean).join(' · '),
      evento: e, patientId: e.entity_id,
    });
  }
  if (filtros.control) {
    for (const c of controles.value) {
      // «Míos» en un control = lo indiqué yo. El bot solo trae el NOMBRE del médico, así
      // que se compara por nombre (sin tildes ni mayúsculas).
      if (soloMios.value && !(myName && normalizar(c.medico) === myName)) continue;
      out.push({
        key: `ctl-${c.episode_id}`, tipo: 'control', fecha: c.fecha_control, orden: '',
        hora: 'Todo el día', corto: c.paciente || 'Control',
        paciente: c.paciente, motivo: c.motivo || 'Sin indicación de qué hacer',
        meta: [c.medico && `indicó ${c.medico}`, c.estado_control === 'atrasado' && 'atrasado'].filter(Boolean).join(' · '),
        patientId: c.patient_id,
      });
    }
  }
  // Primero lo de todo el día (controles), después por hora.
  return out.sort((a, b) => a.orden.localeCompare(b.orden));
});

const turnosVisibles = computed(() => {
  if (!filtros.turno) return [];
  return soloMios.value ? turnos.value.filter((t) => t.user_id === myId.value) : turnos.value;
});

const celdas = computed(() => {
  const { desde, hasta } = rangoGrilla.value;
  const porDia = new Map();
  for (const it of items.value) {
    if (!porDia.has(it.fecha)) porDia.set(it.fecha, []);
    porDia.get(it.fecha).push(it);
  }
  const out = [];
  for (let f = desde; f <= hasta; f = sumarDias(f, 1)) {
    // En la celda, lo que tiene hora (citas y cirugías) va antes que los controles: con
    // tres controles el mismo día, la cirugía quedaba escondida en «+N».
    const delDia = (porDia.get(f) || []).slice().sort((a, b) => (a.orden ? 0 : 1) - (b.orden ? 0 : 1) || a.orden.localeCompare(b.orden));
    out.push({
      fecha: f, delMes: f.startsWith(mes.value), items: delDia,
      turnos: turnosVisibles.value.filter((t) => t.starts_on <= f && t.ends_on >= f),
    });
  }
  return out;
});

const agenda = computed(() => items.value.filter((it) => it.fecha === diaSel.value));
const agendaTurnos = computed(() => turnosVisibles.value.filter((t) => t.starts_on <= diaSel.value && t.ends_on >= diaSel.value));
const deTurnoHoy = computed(() => [...new Set(turnosHoy.value
  .filter((t) => t.starts_on <= hoy.value && t.ends_on >= hoy.value).map((t) => t.user_name))]);
const vacioTexto = computed(() => {
  if (!TIPOS.some((t) => filtros[t.key])) return 'Activa al menos un tipo para ver eventos';
  return soloMios.value ? 'Nada tuyo agendado este día' : 'Nada agendado este día';
});

// ── vista de turnos por semana ───────────────────────────────────────────────
const eleccion = reactive({});
const semanas = computed(() => Array.from({ length: SHIFT_WEEKS }, (_, i) => {
  const inicio = sumarDias(semanasDesde.value, 7 * i);
  const fin = sumarDias(inicio, 6);
  return {
    inicio, fin, actual: hoy.value >= inicio && hoy.value <= fin,
    turnos: turnos.value.filter((t) => t.starts_on <= fin && t.ends_on >= inicio),
  };
}));
watch(semanas, (ss) => { for (const s of ss) if (eleccion[s.inicio] === undefined) eleccion[s.inicio] = ''; }, { immediate: true });
const rango = (s) => `${diaCorto(s.inicio)} – ${diaCorto(s.fin)}`;
const parcial = (t, s) => t.starts_on > s.inicio || t.ends_on < s.fin;
function libres(s) {
  const ya = new Set(s.turnos.map((t) => t.user_id));
  return miembrosGrupo.value.filter((m) => !ya.has(m.id));
}

// ── cambios de turnos ────────────────────────────────────────────────────────
const ocupadoTurno = ref(false);
const asignando = ref(null);

async function cambiarTurno(fn, okMsg) {
  ocupadoTurno.value = true;
  aviso.value = ''; avisoError.value = false;
  try {
    await fn();
    aviso.value = okMsg;
    await cargar();
    return true;
  } catch (e) {
    avisoError.value = true;
    aviso.value = `No se pudo guardar: ${e?.message || 'error'}`;
    return false;
  } finally {
    ocupadoTurno.value = false;
  }
}
function asignarSemana(s) {
  const userId = eleccion[s.inicio];
  const nombre = miembrosGrupo.value.find((m) => m.id === userId)?.name || '';
  return cambiarTurno(async () => {
    await asignarTurno(grupo.value, { userId, startsOn: s.inicio, endsOn: s.fin });
    eleccion[s.inicio] = '';
  }, `${nombre} quedó de turno la semana del ${rango(s)}`);
}
function quitarTurnoDe(t) {
  return cambiarTurno(() => quitarTurno(grupo.value, t.id), `Se quitó a ${t.user_name} del turno`);
}
/** Asignar desde el mes: por defecto la semana (lunes a domingo) del día elegido. */
function abrirAsignar(dia) {
  const inicio = lunesDe(dia || hoy.value);
  asignando.value = { userId: '', startsOn: inicio, endsOn: sumarDias(inicio, 6), error: '' };
}
async function guardarAsignacion() {
  const a = asignando.value;
  if (!a.userId) { a.error = 'Elige a quién asignar.'; return; }
  if (!DATE_RE.test(a.startsOn) || !DATE_RE.test(a.endsOn)) { a.error = 'Pon las dos fechas.'; return; }
  if (a.endsOn < a.startsOn) { a.error = '«Hasta» no puede ser antes de «Desde».'; return; }
  const nombre = miembrosGrupo.value.find((m) => m.id === a.userId)?.name || '';
  const ok = await cambiarTurno(() => asignarTurno(grupo.value, { userId: a.userId, startsOn: a.startsOn, endsOn: a.endsOn }),
    `${nombre} quedó de turno del ${diaCorto(a.startsOn)} al ${diaCorto(a.endsOn)}`);
  if (ok) asignando.value = null;
  else a.error = aviso.value;
}

function abrirPaciente(patientId) {
  if (!patientId) return;
  router.push({ name: 'chat-paciente', params: { patientId, seccion: 'ficha' } });
}
function tocar(it) {
  if (it.tipo === 'control') abrirPaciente(it.patientId);
  else abrirDetalle(it.evento);
}

// ── detalle ───────────────────────────────────────────────────────────────────
const detalle = ref(null);
const cancelando = ref(false);
const motivoCancel = ref('');
const ocupado = ref(false);
const errorDetalle = ref('');
function abrirDetalle(e) {
  detalle.value = e; cancelando.value = false; motivoCancel.value = ''; errorDetalle.value = '';
}
function cerrarDetalle() { detalle.value = null; }

async function accionDetalle(fn, okMsg) {
  ocupado.value = true; errorDetalle.value = '';
  try {
    await fn();
    detalle.value = null;
    aviso.value = okMsg; avisoError.value = false;
    await cargar();
  } catch (e) {
    errorDetalle.value = `No se pudo guardar: ${e?.message || 'error'}`;
  } finally {
    ocupado.value = false;
  }
}
function confirmarCancelar() {
  const e = detalle.value;
  return accionDetalle(() => cancelCalendarEvent(e.id, motivoCancel.value.trim()), `Se canceló: ${e.title}`);
}
function alternarRealizada(e) {
  const done = e.status !== 'done';
  return accionDetalle(() => updateCalendarEvent(e.id, { status: done ? 'done' : 'scheduled' }),
    done ? `Marcada como realizada: ${e.title}` : `Vuelve a estar agendada: ${e.title}`);
}

// ── formulario ────────────────────────────────────────────────────────────────
const form = ref(null);                  // { row, paciente }
const guardando = ref(false);
const erroresForm = ref([]);
const miembros = ref([]);
const cargandoMiembros = ref(false);
const errorMiembros = ref('');
const busqPac = ref('');
const resultadosPac = ref([]);
const buscandoPac = ref(false);
const errorPac = ref('');

async function cargarMiembros() {
  if (miembros.value.length || cargandoMiembros.value) return;
  cargandoMiembros.value = true; errorMiembros.value = '';
  try {
    const r = await listGroupMembers('todos');
    miembros.value = r?.data || [];
  } catch (e) {
    errorMiembros.value = `No se pudieron cargar los médicos: ${e?.message || 'sin conexión'}`;
  } finally {
    cargandoMiembros.value = false;
  }
}
function resetBusquedas() {
  busqPac.value = ''; resultadosPac.value = []; errorPac.value = ''; erroresForm.value = [];
}
/** «＋ Cita» y «＋ Cirugía» abren el mismo formulario con el tipo elegido; se puede cambiar. */
function abrirForm(kind) {
  resetBusquedas();
  form.value = { row: newEventRow(kind, { date: diaSel.value || hoy.value, myId: myId.value }), paciente: null };
  cargarMiembros();
}
function editar(e) {
  resetBusquedas();
  form.value = { row: rowFromEvent(e), paciente: e.entity_id ? { id: e.entity_id, nombre: pacienteDe(e) || 'Paciente' } : null };
  detalle.value = null;
  cargarMiembros();
}
function cerrarForm() { form.value = null; }

const nombrePaciente = (p) => [p.nombre, p.apellidos].filter(Boolean).join(' ').trim() || p.title || '(sin nombre)';
function elegirPaciente(p) {
  form.value.paciente = { id: p.id, nombre: nombrePaciente(p) };
  busqPac.value = ''; resultadosPac.value = [];
}

let timerPac = null;
let busqPacId = 0;
watch(busqPac, (q) => {
  clearTimeout(timerPac);
  const t = q.trim();
  if (t.length < 2) { resultadosPac.value = []; buscandoPac.value = false; return; }
  timerPac = setTimeout(async () => {
    const id = ++busqPacId;
    buscandoPac.value = true; errorPac.value = '';
    try {
      const r = await listarPacientesBusqueda({ q: t, limit: 8 });
      if (id === busqPacId) resultadosPac.value = r?.data || [];
    } catch (e) {
      if (id === busqPacId) { errorPac.value = `No se pudo buscar: ${e?.message || 'sin conexión'}`; resultadosPac.value = []; }
    } finally {
      if (id === busqPacId) buscandoPac.value = false;
    }
  }, 300);
});
onUnmounted(() => clearTimeout(timerPac));

async function guardar() {
  const { row, paciente } = form.value;
  const errs = paciente ? [] : ['Elige el paciente.'];
  erroresForm.value = [...errs, ...validateRow(row)];
  if (erroresForm.value.length) return;
  const payload = buildEventPayload(row, { entityId: paciente.id });
  guardando.value = true;
  try {
    if (row.id) {
      const { kind, ...patch } = payload;   // el tipo no cambia al reprogramar
      await updateCalendarEvent(row.id, patch);
    } else {
      await createCalendarEvent(payload);
    }
    aviso.value = `${row.id ? 'Reprogramada' : 'Agendada'}: ${payload.title}, ${fechaLarga(row.date)} a las ${row.time}`;
    avisoError.value = false;
    form.value = null;
    // Que el evento se vea donde quedó.
    mes.value = row.date.slice(0, 7);
    diaSel.value = row.date;
    await cargar();
  } catch (e) {
    erroresForm.value = [`No se pudo guardar: ${e?.message || 'error'}`];
  } finally {
    guardando.value = false;
  }
}

const listo = ref(false);
watch(rangoGrilla, (n, o) => { if (listo.value && vista.value === 'mes' && (n.desde !== o?.desde || n.hasta !== o?.hasta)) cargar(); });
watch(rangoSemanas, (n, o) => { if (listo.value && vista.value === 'turnos' && n.desde !== o?.desde) cargar(); });
watch(vista, () => { if (listo.value) cargar(); });
watch(grupo, (n, o) => {
  if (!listo.value || n === o) return;
  aviso.value = '';
  cargarMiembrosGrupo();
  cargar();
});
watch(puedeTurnos, () => { if (listo.value) cargarMiembrosGrupo(); });
onMounted(async () => {
  await cargarGrupos();
  listo.value = true;
  cargarMiembrosGrupo();
  await cargar();
});
</script>

<style scoped>
.cal { display: flex; flex-direction: column; height: 100%; min-height: 0; overflow-y: auto; }
.cal-head { display: flex; flex-direction: column; gap: 8px; padding: 10px 14px; border-bottom: 1px solid var(--border); }
.cal-nav { display: flex; align-items: center; gap: 6px; }
.cal-mes { flex: 1; margin: 0; font-size: 1.05rem; color: var(--accent); text-align: center; }
.cal-vistas { display: flex; gap: 0; align-self: flex-start; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; }
.cal-vista { padding: 5px 12px; font-size: 13px; color: var(--text); background: var(--bg); border: 0; cursor: pointer; }
.cal-vista.on { color: #fff; background: var(--accent); }
.cal-filtros { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.cal-acciones { display: flex; gap: 6px; margin-left: auto; }
.cal-turnos-head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; font-size: 13px; }
.cal-grupo-l { display: flex; align-items: center; gap: 6px; color: var(--text); }
.cal-grupo { padding: 4px 8px; font-size: 13px; color: var(--text); background: var(--bg); border: 1px solid var(--border); border-radius: 6px; }
.cal-hoy-turno { color: var(--text); }
.cal-btn { padding: 6px 10px; font-size: 14px; color: var(--text); background: var(--bg); border: 1px solid var(--border); border-radius: 8px; cursor: pointer; }
.cal-btn:disabled { opacity: .5; cursor: not-allowed; }
.cal-btn.primario { color: #fff; background: var(--accent); border-color: var(--accent); }
.cal-btn.peligro { color: #b91c1c; border-color: #fca5a5; }
.cal-nuevo { padding: 6px 12px; font-size: 14px; font-weight: 600; color: #fff; background: var(--accent); border: 0; border-radius: 8px; cursor: pointer; }
.cal-chip { padding: 4px 10px; font-size: 13px; color: #64748b; background: var(--bg); border: 1px solid var(--border); border-radius: 999px; cursor: pointer; }
.cal-chip.on { color: #fff; border-color: transparent; }
.cal-chip-cita.on { background: #0284c7; }
.cal-chip-cirugia.on { background: #9333ea; }
.cal-chip-control.on { background: #d97706; }
.cal-chip-turno.on { background: #059669; }
.cal-mios { display: flex; align-items: center; gap: 4px; font-size: 13px; color: var(--text); cursor: pointer; }

.cal-error { margin: 0; padding: 6px 14px; color: #b91c1c; font-size: 14px; }
.cal-aviso { margin: 0; padding: 6px 14px; color: #047857; font-size: 14px; }
.cal-aviso-error { color: #b91c1c; }
.cal-link { font-size: 13px; color: #0369a1; background: none; border: 0; text-decoration: underline; cursor: pointer; }
.cal-link:disabled { color: #94a3b8; cursor: not-allowed; }
.cal-estado { padding: 16px; margin: 0; text-align: center; color: #94a3b8; list-style: none; }
.cal-gris { color: #64748b; font-weight: 400; }

.cal-cuerpo { display: flex; flex-direction: column; gap: 10px; padding: 10px 8px 16px; }
.cal-grilla { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 2px; }
.cal-dsem { padding: 2px 0; font-size: 11px; font-weight: 700; color: #64748b; text-align: center; text-transform: uppercase; }
.cal-dia { position: relative; display: flex; flex-direction: column; gap: 2px; min-height: 64px; padding: 3px 3px 4px; overflow: hidden; text-align: left; color: var(--text); background: var(--bg); border: 1px solid var(--border); border-radius: 6px; cursor: pointer; }
.cal-dia.fuera { opacity: .45; }
.cal-dia.hoy .cal-num { color: #fff; background: var(--accent); }
.cal-dia.sel { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); }
.cal-num { align-self: flex-start; min-width: 20px; padding: 0 4px; font-size: 12px; font-weight: 700; line-height: 18px; text-align: center; border-radius: 999px; }
.cal-banda { height: 3px; background: #059669; border-radius: 2px; }
.cal-item { display: block; padding: 0 3px; font-size: 10px; line-height: 14px; color: #fff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; border-radius: 3px; }
.cal-mas { font-size: 10px; color: #64748b; }
.cal-t-cita { background: #0284c7; color: #fff; }
.cal-t-cirugia { background: #9333ea; color: #fff; }
.cal-t-control { background: #d97706; color: #fff; }
.cal-t-turno { background: #059669; color: #fff; }

.cal-agenda { display: flex; flex-direction: column; gap: 6px; }
.cal-agenda-titulo { margin: 0; font-size: 14px; font-weight: 700; color: var(--text); text-transform: capitalize; }
.cal-turno { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 8px; margin: 0; padding: 4px 8px; font-size: 13px; color: #065f46; background: #ecfdf5; border-radius: 6px; }
.cal-turno-gente { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; }
.cal-persona { display: inline-flex; align-items: center; gap: 4px; }
.cal-quitar { padding: 0 5px; font-size: 12px; color: #b91c1c; background: none; border: 1px solid #fca5a5; border-radius: 999px; cursor: pointer; }
.cal-quitar:disabled { opacity: .5; cursor: not-allowed; }
.cal-lista { display: flex; flex-direction: column; gap: 6px; margin: 0; padding: 0; list-style: none; }
.cal-fila { display: grid; grid-template-columns: 92px 1fr; gap: 10px; width: 100%; padding: 8px 10px; text-align: left; color: var(--text); background: var(--bg); border: 1px solid var(--border); border-left-width: 4px; border-radius: 10px; cursor: pointer; }
.cal-fila:hover:not(:disabled) { border-color: var(--accent); }
.cal-fila:disabled { opacity: .6; cursor: not-allowed; }
.cal-fila.hecho { opacity: .7; }
.cal-borde-cita { border-left-color: #0284c7; }
.cal-borde-cirugia { border-left-color: #9333ea; }
.cal-borde-control { border-left-color: #d97706; }
.cal-hora { font-size: 13px; font-weight: 600; }
.cal-info { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.cal-linea1 { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.cal-badge { padding: 1px 8px; font-size: 11px; font-weight: 600; border-radius: 999px; }
.cal-hecho { font-size: 11px; font-weight: 600; color: #047857; }
.cal-paciente { font-size: 14px; }
.cal-motivo { font-size: 14px; }
.cal-meta { font-size: 12px; color: #64748b; }

.cal-semanas { display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 10px 14px 16px; list-style: none; }
.cal-semana { display: grid; grid-template-columns: 150px 1fr auto; gap: 8px 12px; align-items: center; padding: 8px 12px; background: var(--bg); border: 1px solid var(--border); border-radius: 10px; }
.cal-semana.actual { border-left: 4px solid var(--accent); }
.cal-sem-fechas { display: flex; flex-direction: column; gap: 2px; font-size: 13px; font-weight: 600; }
.cal-sem-chip { align-self: flex-start; padding: 1px 8px; font-size: 11px; color: #fff; background: var(--accent); border-radius: 999px; }
.cal-sem-gente { display: flex; flex-wrap: wrap; gap: 4px 12px; font-size: 14px; }
.cal-sem-asignar { display: flex; gap: 6px; }
.cal-sem-asignar select { padding: 5px 8px; font-size: 13px; color: var(--text); background: var(--bg); border: 1px solid var(--border); border-radius: 6px; }

.cal-modal { position: fixed; inset: 0; z-index: 50; display: flex; align-items: flex-start; justify-content: center; padding: 16px; overflow-y: auto; background: rgba(15, 23, 42, .45); }
.cal-panel { display: flex; flex-direction: column; gap: 10px; width: 100%; max-width: 560px; padding: 16px; color: var(--text); background: var(--bg, #fff); border-radius: 12px; box-shadow: 0 10px 30px rgba(0,0,0,.25); }
.cal-panel-tit { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 0; font-size: 1rem; }
.cal-dl { display: grid; grid-template-columns: max-content 1fr; gap: 4px 12px; margin: 0; font-size: 14px; }
.cal-dl dt { font-weight: 600; color: #64748b; }
.cal-dl dd { margin: 0; }
.cal-botones { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 6px; }
.cal-cancelar { display: flex; flex-direction: column; gap: 8px; }
.cal-campo { display: flex; flex-direction: column; gap: 4px; font-size: 13px; font-weight: 600; color: var(--text); }
.cal-campo input, .cal-campo select { padding: 7px 9px; font: inherit; font-weight: 400; font-size: 14px; color: var(--text); background: var(--bg); border: 1px solid var(--border); border-radius: 6px; }
.cal-fila2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.cal-ayuda { margin: 0; font-size: 12px; font-weight: 400; color: #64748b; }
.cal-rojo { color: #b91c1c; }
.cal-pac-sel { display: flex; align-items: center; gap: 8px; font-weight: 400; }
.cal-opciones { display: flex; flex-direction: column; margin: 0; padding: 0; list-style: none; }
.cal-opcion { width: 100%; padding: 6px 8px; font-size: 14px; text-align: left; color: var(--text); background: none; border: 0; border-bottom: 1px solid var(--border); cursor: pointer; }
.cal-opcion:hover { background: rgba(2, 132, 199, .08); }
.cal-errores { padding-left: 28px; }

@media (max-width: 600px) {
  .cal-semana { grid-template-columns: 1fr; }
}
@media (max-width: 480px) {
  .cal-item { height: 5px; padding: 0; font-size: 0; }
  .cal-dia { min-height: 52px; }
  .cal-fila { grid-template-columns: 1fr; gap: 4px; }
}
@media (min-width: 1000px) {
  .cal-cuerpo { flex-direction: row; align-items: flex-start; }
  .cal-grilla { flex: 2; }
  .cal-dia { min-height: 92px; }
  .cal-agenda { flex: 1; position: sticky; top: 0; }
}
</style>
