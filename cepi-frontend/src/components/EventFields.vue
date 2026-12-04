<template>
  <!-- Campos comunes de una cita o cirugía (PAPER §40.5): los usa el formulario del
       Calendario y cada fila de «Agendar citas y cirugías» en Evolución. La fila es un
       objeto de calendarEvents.js que se edita en el lugar. -->
  <div class="evf">
    <div class="evf-fila3">
      <label class="evf-campo">Tipo
        <select :value="row.kind" data-test="tipo" :disabled="kindLocked"
                :title="kindLocked ? 'Al reprogramar no se cambia el tipo: cancela y agenda otro' : 'Cita o cirugía'"
                @change="setRowKind(row, $event.target.value)">
          <option v-for="k in EVENT_KINDS" :key="k.key" :value="k.key">{{ k.label }}</option>
        </select>
      </label>
      <label class="evf-campo">Fecha <input v-model="row.date" type="date" data-test="fecha" required /></label>
      <label class="evf-campo">Hora <input v-model="row.time" type="time" data-test="hora" required /></label>
      <label class="evf-campo">Duración
        <select v-model.number="row.duration" data-test="duracion">
          <option v-for="m in durations" :key="m" :value="m">{{ durationText(m) }}</option>
        </select>
      </label>
    </div>

    <div class="evf-campo">
      <span>Médicos <span v-if="row.kind === 'cirugia'" class="evf-gris">(el primero que marques es el cirujano)</span></span>
      <input v-model="doctorFilter" type="search" data-test="buscar-medico" placeholder="Filtrar por nombre" aria-label="Filtrar médicos" />
      <p v-if="membersLoading" class="evf-ayuda">Cargando médicos…</p>
      <p v-else-if="membersError" class="evf-ayuda evf-rojo">{{ membersError }}</p>
      <ul class="evf-medicos">
        <li v-for="m in visibleMembers" :key="m.user_id">
          <label class="evf-check" :class="{ on: row.doctors.includes(m.user_id) }">
            <input type="checkbox" :value="m.user_id" :checked="row.doctors.includes(m.user_id)" :data-medico="m.user_id"
                   @change="toggleDoctor(m.user_id)" />
            <span class="evf-nombre">{{ m.name || m.email }}</span>
            <span v-if="row.kind === 'cirugia' && row.doctors[0] === m.user_id" class="evf-tag">cirujano</span>
          </label>
        </li>
      </ul>
    </div>

    <label class="evf-campo">Lugar <input v-model="row.location" type="text" data-test="lugar" maxlength="200" placeholder="Consultorio, quirófano…" /></label>
    <label class="evf-campo">{{ info.reasonLabel }}
      <input v-model="row.reason" type="text" data-test="motivo" maxlength="200" required :placeholder="info.reasonPlaceholder" />
    </label>
    <label class="evf-campo">Notas <textarea v-model="row.notes" rows="2" data-test="notas" maxlength="2000" /></label>
  </div>
</template>

<script setup>
import { ref, computed } from 'vue';
import { EVENT_KINDS, DURATIONS, kindInfo, setRowKind } from '../calendarEvents.js';

const props = defineProps({
  row: { type: Object, required: true },
  /** Miembros de la org activa (círculo virtual «Todos»): `[{user_id, name, email}]`. */
  members: { type: Array, default: () => [] },
  membersLoading: { type: Boolean, default: false },
  membersError: { type: String, default: '' },
  /** Reprogramar no cambia el tipo (el PATCH no lo acepta). */
  kindLocked: { type: Boolean, default: false },
});

const doctorFilter = ref('');
const info = computed(() => kindInfo(props.row.kind));
const durations = computed(() => {
  const d = props.row.duration;
  return d && !DURATIONS.includes(d) ? [...DURATIONS, d].sort((a, b) => a - b) : DURATIONS;
});
const normalize = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
const visibleMembers = computed(() => {
  const t = normalize(doctorFilter.value);
  const chosen = new Set(props.row.doctors);
  // Los marcados siempre se ven, aunque el filtro no los nombre.
  return props.members.filter((m) => !t || chosen.has(m.user_id) || normalize(`${m.name} ${m.email}`).includes(t));
});

function durationText(m) {
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60); const r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}
function toggleDoctor(id) {
  const ds = props.row.doctors;
  const i = ds.indexOf(id);
  if (i >= 0) ds.splice(i, 1); else ds.push(id);
}
</script>

<style scoped>
.evf { display: flex; flex-direction: column; gap: 8px; }
.evf-fila3 { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
.evf-campo { display: flex; flex-direction: column; gap: 4px; min-width: 0; font-size: 13px; font-weight: 600; color: var(--text, #0f172a); }
.evf-campo input:not([type="checkbox"]), .evf-campo select, .evf-campo textarea { box-sizing: border-box; width: 100%; padding: 7px 9px; font: inherit; font-weight: 400; font-size: 14px; color: var(--text, #0f172a); background: var(--bg, #fff); border: 1px solid var(--border, #cbd5e1); border-radius: 6px; }
.evf-campo select:disabled { opacity: .6; cursor: not-allowed; }
.evf-ayuda { margin: 0; font-size: 12px; font-weight: 400; color: #64748b; }
.evf-rojo { color: #b91c1c; }
.evf-gris { font-weight: 400; color: #64748b; }
.evf-medicos { display: flex; flex-direction: column; max-height: 160px; margin: 0; padding: 0; overflow-y: auto; list-style: none; border: 1px solid var(--border, #cbd5e1); border-radius: 6px; }
.evf-check { display: flex; align-items: center; gap: 8px; padding: 6px 10px; font-size: 14px; font-weight: 400; text-align: left; cursor: pointer; }
.evf-check:hover { background: #f1f5f9; }
.evf-check.on { background: #eef2ff; }
.evf-check input { flex: none; width: 16px; height: 16px; margin: 0; }
.evf-nombre { flex: 1; min-width: 0; }
.evf-medicos li + li { border-top: 1px solid #eef2f7; }
.evf-tag { padding: 0 6px; font-size: 11px; color: #fff; background: #9333ea; border-radius: 999px; }
@media (max-width: 480px) { .evf-fila3 { grid-template-columns: 1fr 1fr; } }
</style>
