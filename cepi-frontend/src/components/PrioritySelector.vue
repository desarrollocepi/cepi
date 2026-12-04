<template>
  <!-- Prioridad clínica de la consulta (PAPER §34): tres opciones y «Quitar». Siempre se ven;
       grises con el motivo cuando no aplican (nunca ocultes un botón). -->
  <div class="psel" role="group" aria-label="Prioridad clínica" :title="disabledReason || undefined">
    <span class="psel-label">Prioridad</span>
    <button
      v-for="l in PRIORITY_LEVELS" :key="l.value" type="button"
      class="psel-opt" :class="[priorityClass(l.value), { on: current === l.value }]"
      :aria-pressed="current === l.value"
      :disabled="!!disabledReason || saving"
      :title="disabledReason || (saving ? 'Guardando…' : priorityHint(l))"
      @click="choose(l.value)"
    >{{ l.value }}</button>
    <button
      type="button" class="psel-clear"
      :disabled="!!disabledReason || saving || !modelValue"
      :title="disabledReason || (saving ? 'Guardando…' : (modelValue ? `Volver a la prioridad por defecto (${DEFAULT_PRIORITY})` : `Sin prioridad elegida: cuenta como ${DEFAULT_PRIORITY}`))"
      aria-label="Quitar la prioridad"
      @click="$emit('select', null)"
    >✕</button>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { PRIORITY_LEVELS, DEFAULT_PRIORITY, priorityHint, priorityClass, effectivePriority } from '../priority.js';

const props = defineProps({
  /** Prioridad actual de la consulta: 'Urgente' | 'Preferente' | 'Programada' | '' */
  modelValue: { type: String, default: '' },
  /** Si no aplica ahora, por qué (se muestra en el tooltip y deshabilita todo). */
  disabledReason: { type: String, default: '' },
  saving: { type: Boolean, default: false },
});
const emit = defineEmits(['select']);
// Sin prioridad guardada se marca la mínima: así cuenta en la lista y en Reportes.
const current = computed(() => effectivePriority(props.modelValue));

function choose(value) {
  if (value === props.modelValue) return;   // ya es la actual: nada que guardar
  emit('select', value);
}
</script>

<style scoped>
.psel { display: inline-flex; align-items: center; gap: 3px; flex-shrink: 0; }
.psel-label { font-weight: 700; margin-right: 2px; }
.psel-opt, .psel-clear {
  padding: 2px 8px; border-radius: 999px; border: 1px solid currentColor;
  background: transparent; font-size: 11.5px; font-weight: 700; line-height: 16px; cursor: pointer;
}
.psel-opt.prio-urgente { color: #fca5a5; }
.psel-opt.prio-preferente { color: #fcd34d; }
.psel-opt.prio-programada { color: #cbd5e1; }
.psel-opt.on { color: #fff; }
.psel-opt.on.prio-urgente { background: #dc2626; border-color: #dc2626; }
.psel-opt.on.prio-preferente { background: #d97706; border-color: #d97706; }
.psel-opt.on.prio-programada { background: #64748b; border-color: #64748b; }
.psel-clear { color: #fed7aa; padding: 2px 6px; }
.psel-opt:disabled, .psel-clear:disabled { opacity: .5; cursor: not-allowed; }
.psel-opt.on:disabled { opacity: .8; }
</style>
