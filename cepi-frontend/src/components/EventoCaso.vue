<template>
  <!-- Un evento del caso en el hilo (PAPER §46.2): lo que alguien hizo en la ficha o en la
       evolución, firmado, con enlace a la fila de donde salió. -->
  <div :class="['ievento', `ievento-${evento.type}`, { tarjeta: esTarjeta }]" data-test="evento">
    <div class="ievento-head">
      <span class="ievento-icono" aria-hidden="true">{{ ICONO[evento.type] || '•' }}</span>
      <!-- El título va en tercera persona («derivó», «agregó»): el autor propio se nombra igual,
           con «(tú)», para no escribir «Tú derivó». -->
      <span><b>{{ evento.author_name || 'Alguien' }}</b><span v-if="evento.self" class="ievento-tu"> (tú)</span> {{ evento.title }}</span>
      <time class="ievento-hora" :datetime="evento.ts">{{ hora }}</time>
    </div>
    <p v-if="evento.body" class="ievento-body">{{ evento.body }}</p>
    <dl v-if="evento.fields?.length" class="ievento-campos">
      <template v-for="f in evento.fields" :key="f.label"><dt>{{ f.label }}</dt><dd>{{ f.value }}</dd></template>
    </dl>
    <button
      v-if="evento.link" type="button" class="ievento-link" data-test="evento-link"
      :title="evento.link.section === 'evolucion' ? 'Abrir la evolución en esta fila' : 'Abrir la ficha de esta consulta'"
      @click="$emit('open', evento.link)"
    >{{ evento.link.section === 'evolucion' ? 'Ver en la evolución →' : 'Ver en la ficha →' }}</button>
  </div>
</template>

<script setup>
import { computed } from 'vue';

const props = defineProps({ evento: { type: Object, required: true } });
defineEmits(['open']);

const ICONO = { evolucion: '📈', observacion: '📝', respuesta: '✅', cambio: '✏️', derivacion: '↪️', revisado: '☑️' };
const esTarjeta = computed(() => !!props.evento.body || !!props.evento.fields?.length);
const hora = computed(() => {
  const d = new Date(props.evento.ts);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('es-EC', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
});
</script>

<style scoped>
.ievento { align-self: stretch; margin: 4px 0; font-size: 13px; color: #475569; }
.ievento-head { display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; }
.ievento-hora { margin-left: auto; font-size: 11px; color: #94a3b8; }
.ievento.tarjeta { padding: 8px 10px; background: #f8fafc; border: 1px solid #e2e8f0; border-left: 3px solid #0ea5e9; border-radius: 8px; }
.ievento-observacion.tarjeta { border-left-color: #f59e0b; background: #fffbeb; }
.ievento-respuesta.tarjeta { border-left-color: #16a34a; background: #f0fdf4; }
.ievento-body { margin: 6px 0 0; white-space: pre-wrap; color: #0f172a; font-size: 14px; }
.ievento-campos { display: grid; grid-template-columns: max-content 1fr; gap: 2px 10px; margin: 6px 0 0; }
.ievento-campos dt { font-weight: 600; color: #64748b; }
.ievento-campos dd { margin: 0; color: #0f172a; white-space: pre-wrap; }
.ievento-link { margin-top: 6px; padding: 0; font: inherit; font-size: 12px; font-weight: 600; color: var(--accent, #2563eb); background: none; border: 0; cursor: pointer; }
.ievento:not(.tarjeta) .ievento-link { margin: 0 0 0 4px; }
.ievento:not(.tarjeta) { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px; padding: 2px 4px; }
.ievento:not(.tarjeta) .ievento-head { flex: 1; }
</style>
