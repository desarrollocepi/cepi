<template>
  <!-- Subir fotos de la lesión desde Imágenes del paciente (PAPER §31.3). Mismo alta que el
       grupo 4.7 de la ficha: un clinical_image por foto ligado a la consulta elegida en el
       navegador. La revisión de calidad corre después, en segundo plano (PAPER §42). -->
  <section class="lesion" aria-label="Fotos de la lesión">
    <header class="lesion-cab">
      <div>
        <h3 class="lesion-titulo">Fotos de la lesión</h3>
        <p class="lesion-quien">{{ episodeId ? `Se guardan en la consulta${episodeDate ? ` del ${episodeDate}` : ''}` : 'Sin consulta abierta' }}</p>
      </div>
      <label class="lesion-subir" :class="{ 'lesion-subir-off': disabled }" :title="uploadReason">
        <input type="file" accept="image/*" multiple class="lesion-input"
               :disabled="disabled" aria-label="Subir foto de lesión"
               @change="upload" />
        {{ uploading ? 'Subiendo…' : '📷 Subir foto de lesión' }}
      </label>
    </header>
    <p v-if="notice" class="lesion-aviso" :class="{ 'lesion-error': noticeError }">{{ notice }}</p>
    <ul v-if="notes.length" class="lesion-notas">
      <li v-for="(n, i) in notes" :key="i">{{ n }}</li>
    </ul>
  </section>
</template>

<script setup>
import { ref, computed, watch } from 'vue';
import { uploadAttachment, saveLesionPhotos } from '../api.js';

const props = defineProps({
  patientId: { type: String, required: true },
  /** La consulta elegida en el navegador de episodios; sin ella no hay dónde ligar la foto. */
  episodeId: { type: String, default: '' },
  episodeDate: { type: String, default: '' },
  /** Mientras se piden las consultas del paciente. */
  loadingEpisodes: { type: Boolean, default: false },
});
const emit = defineEmits(['saved']);

const uploading = ref(false);
const notice = ref('');
const noticeError = ref(false);
const notes = ref([]);

const disabled = computed(() => uploading.value || props.loadingEpisodes || !props.episodeId);
const uploadReason = computed(() => {
  if (props.loadingEpisodes) return 'Espera a que carguen las consultas del paciente';
  if (!props.episodeId) return 'El paciente no tiene ninguna consulta: abre una desde el Chat para ligarle la foto';
  if (uploading.value) return 'Subiendo…';
  return 'Sube una o varias fotos de la lesión a la consulta elegida';
});

async function upload(ev) {
  const files = Array.from(ev.target?.files || []);
  if (ev.target) ev.target.value = '';
  if (!files.length || !props.episodeId) return;
  uploading.value = true;
  notice.value = '';
  noticeError.value = false;
  notes.value = [];
  try {
    const ids = [];
    for (const f of files) {
      const att = await uploadAttachment(f);
      if (att?.id) ids.push(att.id);
    }
    const r = await saveLesionPhotos({ patientId: props.patientId, episodeId: props.episodeId, attachmentIds: ids });
    const n = r?.created ?? r?.ids?.length ?? 0;
    notice.value = n === 1
      ? 'Guardada. La revisión de calidad corre en segundo plano.'
      : `${n} fotos guardadas. La revisión de calidad corre en segundo plano.`;
    // El aviso ya dice lo del segundo plano; quedan las notas de otra cosa y los errores.
    notes.value = (r?.notes || [])
      .map((x) => String(x).replace(/^\s*•\s*/, ''))
      .filter((x) => !/segundo plano/.test(x))
      .concat((r?.errors || []).map((e) => `No se pudo guardar una foto: ${e}`));
    emit('saved', r);
  } catch (e) {
    noticeError.value = true;
    notice.value = `No se pudo guardar: ${e?.message || 'error'}`;
  } finally {
    uploading.value = false;
  }
}

watch(() => props.patientId, () => { notice.value = ''; notes.value = []; });
</script>

<style scoped>
.lesion { display: flex; flex-direction: column; gap: 8px; padding: 10px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; }
.lesion-cab { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
.lesion-titulo { margin: 0; font-size: 14px; font-weight: 700; color: #0f172a; }
.lesion-quien { margin: 2px 0 0; font-size: 12px; color: #64748b; }
.lesion-subir { flex: none; position: relative; padding: 6px 12px; font-size: 13px; font-weight: 600; color: #fff; background: #0ea5e9; border-radius: 6px; cursor: pointer; }
.lesion-subir-off { background: #94a3b8; cursor: not-allowed; }
.lesion-input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: inherit; }
.lesion-aviso { margin: 0; font-size: 12px; color: #15803d; }
.lesion-error { color: #b91c1c; }
.lesion-notas { margin: 0; padding-left: 18px; font-size: 12px; color: #64748b; }
</style>
