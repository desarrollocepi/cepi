<template>
  <!-- «Agendar citas y cirugías» (PAPER §40.5): varias filas del formulario común, cada una
       con su tipo. El paciente es fijo (el de la evolución); quien lo usa decide cuándo se
       guardan (al guardar la evolución, o con «Agendar»). -->
  <fieldset class="age" data-test="agendar">
    <legend class="age-tit">Agendar citas y cirugías</legend>
    <p v-if="hint" class="age-ayuda">{{ hint }}</p>
    <div v-for="(row, i) in rows" :key="row.key" class="age-fila" :class="{ 'age-fila-error': row.error }" :data-fila="i">
      <div class="age-fila-head">
        <strong>{{ i + 1 }}. {{ row.kind === 'cirugia' ? 'Cirugía' : 'Cita' }}</strong>
        <button type="button" class="age-quitar" data-test="quitar-fila" :disabled="busy"
                :title="busy ? 'Espera a que termine de guardar' : 'Quitar esta fila'" @click="$emit('remove', i)">✕ Quitar</button>
      </div>
      <EventFields :row="row" :members="members" :members-loading="membersLoading" :members-error="membersError" />
      <p v-if="row.error" class="age-error" data-test="error-fila">{{ row.error }}</p>
    </div>
    <button type="button" class="age-agregar" data-test="agregar-fila" :disabled="busy"
            :title="busy ? 'Espera a que termine de guardar' : 'Agregar una cita o una cirugía más'"
            @click="$emit('add')">{{ rows.length ? '＋ Agregar otra' : '＋ Agregar cita o cirugía' }}</button>
  </fieldset>
</template>

<script setup>
import EventFields from './EventFields.vue';

defineProps({
  rows: { type: Array, required: true },
  members: { type: Array, default: () => [] },
  membersLoading: { type: Boolean, default: false },
  membersError: { type: String, default: '' },
  busy: { type: Boolean, default: false },
  hint: { type: String, default: '' },
});
defineEmits(['add', 'remove']);
</script>

<style scoped>
.age { display: flex; flex-direction: column; gap: 8px; min-width: 0; margin: 0; padding: 8px 10px 10px; border: 1px solid #bae6fd; border-radius: 8px; background: #fff; }
.age-tit { padding: 0 4px; font-size: 13px; font-weight: 700; color: #0f172a; }
.age-ayuda { margin: 0; font-size: 12px; color: #64748b; }
.age-fila { display: flex; flex-direction: column; gap: 6px; padding: 8px; border: 1px solid #e2e8f0; border-radius: 8px; background: #f8fafc; }
.age-fila-error { border-color: #fca5a5; background: #fef2f2; }
.age-fila-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 13px; }
.age-quitar { padding: 2px 8px; font-size: 12px; color: #b91c1c; background: #fff; border: 1px solid #fca5a5; border-radius: 6px; cursor: pointer; }
.age-quitar:disabled, .age-agregar:disabled { opacity: .5; cursor: not-allowed; }
.age-error { margin: 0; font-size: 12px; color: #b91c1c; }
.age-agregar { align-self: flex-start; padding: 6px 12px; font-size: 13px; font-weight: 600; color: #0369a1; background: #fff; border: 1px solid #bae6fd; border-radius: 6px; cursor: pointer; }
</style>
