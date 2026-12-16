<template>
  <!-- Seguimiento de la consulta vigente (PAPER §38.7, obs. del Dr. Palacios del 16/12): en
       qué estado está y quién lo dejó así, quién la tiene a cargo, a quién está derivada y
       quién ya la revisó. Todo sale de /api/patient-assignments: no hace otra llamada. -->
  <div class="seg-modal" role="dialog" aria-modal="true" aria-labelledby="seg-tit" data-test="seguimiento" @click.self="$emit('close')">
    <section class="seg-panel">
      <h3 id="seg-tit" class="seg-tit">Seguimiento · {{ nombre }}</h3>
      <p v-if="!asignacion" class="seg-vacio">Este paciente no tiene consultas en esta organización.</p>
      <dl v-else class="seg-dl">
        <dt>Estado</dt>
        <dd data-test="seg-estado">
          <span class="seg-led" :style="{ '--led': estado.color }" aria-hidden="true" />
          {{ estado.etiqueta }}
          <span v-if="asignacion.estado_por" class="seg-meta">
            — {{ asignacion.estado_por.name || 'alguien sin usuario' }}, {{ cuando(asignacion.estado_por.at) }}
          </span>
        </dd>

        <dt>Responsable</dt>
        <dd data-test="seg-responsable">{{ asignacion.assignee_name || 'Sin responsable' }}
          <span class="seg-meta">{{ origen }}</span>
        </dd>

        <dt>Derivado a</dt>
        <dd data-test="seg-derivados">
          <template v-if="derivados.length">{{ derivados.join(', ') }} <span class="seg-meta">(pendiente)</span></template>
          <span v-else class="seg-meta">Sin derivaciones pendientes</span>
        </dd>

        <dt>Revisado por</dt>
        <dd data-test="seg-revisores">
          <ul v-if="revisores.length" class="seg-lista">
            <li v-for="r in revisores" :key="r.id">✓ {{ r.name }} <span class="seg-meta">{{ cuando(r.at) }}</span></li>
          </ul>
          <span v-else class="seg-meta">Nadie lo ha marcado «Revisado» todavía</span>
        </dd>
      </dl>
      <div class="seg-botones">
        <button type="button" class="seg-btn" @click="$emit('close')">Cerrar</button>
        <button type="button" class="seg-btn primario" data-test="seg-abrir" @click="$emit('open')">💬 Abrir el paciente</button>
      </div>
    </section>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { estadoFicha } from '../estadoFicha.js';

const props = defineProps({
  nombre: { type: String, default: '' },
  /** La entrada del paciente en /api/patient-assignments, o null si no tiene consultas. */
  asignacion: { type: Object, default: null },
});
defineEmits(['close', 'open']);

const estado = computed(() => estadoFicha(props.asignacion?.estado));
const derivados = computed(() => (props.asignacion?.derivados || []).map((d) => d.name).filter(Boolean));
const revisores = computed(() => props.asignacion?.revisores || []);
const origen = computed(() => ({
  responsable: '(la tomó)',
  derivado: '(derivado, pendiente)',
  derivado_grupo: '(círculo, pendiente)',
  creador: '(creó el caso)',
}[props.asignacion?.source] || ''));

function cuando(at) {
  if (!at) return '';
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('es-EC', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}
</script>

<style scoped>
.seg-modal { position: fixed; inset: 0; z-index: 60; display: flex; align-items: flex-start; justify-content: center; padding: 16px; overflow-y: auto; background: rgba(15, 23, 42, .45); }
.seg-panel { display: flex; flex-direction: column; gap: 12px; width: 100%; max-width: 480px; margin-top: 8vh; padding: 16px; color: var(--text); background: var(--bg, #fff); border-radius: 12px; box-shadow: 0 10px 30px rgba(0,0,0,.25); }
.seg-tit { margin: 0; font-size: 1rem; }
.seg-dl { display: grid; grid-template-columns: max-content 1fr; gap: 8px 12px; margin: 0; font-size: 14px; }
.seg-dl dt { font-weight: 600; color: #64748b; }
.seg-dl dd { margin: 0; }
.seg-meta { color: #64748b; font-size: 13px; }
.seg-vacio { margin: 0; color: #64748b; }
.seg-led { display: inline-block; width: 10px; height: 10px; margin-right: 4px; border-radius: 50%; background: var(--led); vertical-align: middle; }
.seg-lista { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 2px; }
.seg-botones { display: flex; justify-content: flex-end; gap: 6px; }
.seg-btn { padding: 7px 12px; font: inherit; font-size: 14px; color: var(--text); background: var(--bg); border: 1px solid var(--border); border-radius: 6px; cursor: pointer; }
.seg-btn.primario { color: #fff; background: var(--accent); border-color: var(--accent); }
</style>
