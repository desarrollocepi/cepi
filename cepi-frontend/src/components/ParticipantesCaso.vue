<template>
  <!-- Quién participa en el caso y quién está en línea (PAPER §46.4). -->
  <div class="iparticipantes" data-test="participantes">
    <span class="ipart-titulo">Participan:</span>
    <span v-if="!lista.length" class="ipart-vacio">nadie más todavía</span>
    <button
      v-for="p in lista" :key="p.id" type="button" class="ipart-chip"
      :class="{ online: p.online, viendo: p.viendo, yo: p.yo }" :data-test="`participante-${p.id}`"
      :title="tituloDe(p)" :aria-expanded="abierto === p.id" @click="abierto = abierto === p.id ? null : p.id"
    >
      <span class="ipart-punto" :aria-label="p.online ? 'en línea' : 'desconectado'" />
      {{ p.yo ? 'Tú' : p.name }}<span v-if="p.viendo && !p.yo" class="ipart-viendo">viendo ahora</span>
    </button>
    <div v-if="detalle" class="ipart-detalle" role="dialog" :aria-label="`Qué hizo ${detalle.name}`" data-test="participante-detalle">
      <b>{{ detalle.yo ? 'Tú' : detalle.name }}</b>
      <span class="ipart-estado">{{ detalle.viendo ? 'tiene abierto este paciente' : (detalle.online ? 'en línea' : 'desconectado') }}</span>
      <ul><li v-for="r in detalle.roles" :key="r">{{ r }}</li></ul>
      <small v-if="detalle.last_at">Última actividad: {{ cuando(detalle.last_at) }}</small>
      <button type="button" class="ipart-cerrar" @click="abierto = null">Cerrar</button>
    </div>
  </div>
</template>

<script setup>
import { ref, computed } from 'vue';

const props = defineProps({
  /** `participants` del hilo: [{id, name, roles, last_at}]. */
  participantes: { type: Array, default: () => [] },
  /** `GET /api/presence`: { viewing: [{id,name}], online: [{id,name}] }. */
  presencia: { type: Object, default: () => ({ viewing: [], online: [] }) },
  yoId: { type: String, default: '' },
});

const abierto = ref(null);
const lista = computed(() => {
  const online = new Set((props.presencia?.online || []).map((u) => u.id));
  const viendo = new Set((props.presencia?.viewing || []).map((u) => u.id));
  const out = props.participantes.map((p) => ({ ...p, online: online.has(p.id), viendo: viendo.has(p.id), yo: p.id === props.yoId }));
  // Quien lo está viendo sin haber participado todavía también cuenta.
  for (const u of props.presencia?.viewing || []) {
    if (!out.some((p) => p.id === u.id)) out.push({ ...u, roles: ['tiene abierto este paciente'], last_at: null, online: true, viendo: true, yo: u.id === props.yoId });
  }
  // Primero quien está viendo, luego en línea, luego por última actividad.
  return out.sort((a, b) => (Number(b.viendo) - Number(a.viendo)) || (Number(b.online) - Number(a.online))
    || String(b.last_at || '').localeCompare(String(a.last_at || '')));
});
const detalle = computed(() => lista.value.find((p) => p.id === abierto.value) || null);

function cuando(at) {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('es-EC', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}
function tituloDe(p) {
  const estado = p.viendo ? 'Tiene abierto este paciente' : (p.online ? 'En línea' : 'Desconectado');
  return `${estado}. ${(p.roles || []).join(', ')}${p.last_at ? ` — ${cuando(p.last_at)}` : ''}`;
}
</script>

<style scoped>
.iparticipantes { position: relative; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: 4px 10px; font-size: 12px; color: #64748b; border-bottom: 1px solid var(--border, #e2e8f0); }
.ipart-titulo { font-weight: 600; }
.ipart-vacio { font-style: italic; }
.ipart-chip { display: inline-flex; align-items: center; gap: 5px; padding: 2px 8px; font: inherit; color: var(--text, #0f172a); background: var(--bg, #fff); border: 1px solid var(--border, #e2e8f0); border-radius: 999px; cursor: pointer; }
.ipart-chip.viendo { border-color: #16a34a; }
.ipart-punto { width: 8px; height: 8px; border-radius: 50%; background: #cbd5e1; }
.ipart-chip.online .ipart-punto { background: #16a34a; }
.ipart-viendo { font-size: 11px; font-weight: 600; color: #15803d; }
.ipart-detalle { position: absolute; top: 100%; left: 10px; z-index: 20; display: flex; flex-direction: column; gap: 4px; min-width: 220px; max-width: 320px; padding: 10px; color: var(--text, #0f172a); background: var(--bg, #fff); border: 1px solid var(--border, #e2e8f0); border-radius: 8px; box-shadow: 0 8px 24px rgba(0,0,0,.15); }
.ipart-detalle ul { margin: 0; padding-left: 18px; }
.ipart-estado { color: #64748b; }
.ipart-cerrar { align-self: flex-end; padding: 2px 8px; font: inherit; background: none; border: 1px solid var(--border, #e2e8f0); border-radius: 6px; cursor: pointer; }
</style>
