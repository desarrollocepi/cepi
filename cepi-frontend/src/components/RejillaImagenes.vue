<template>
  <!-- Rejilla de imágenes clínicas. La usan la galería de la organización y la sección
       Imágenes del paciente: cambia qué se pide, no cómo se ve (PAPER §24.2.1). -->
  <div class="rej">
    <p v-if="!cargado && !error" class="rej-estado">Cargando imágenes…</p>
    <div v-else-if="error" class="rej-estado rej-error">
      No se pudieron cargar las imágenes: {{ error }}
      <br><button class="rej-btn" @click="recargar">Reintentar</button>
    </div>
    <p v-else-if="!visibles.length" class="rej-estado">
      {{ q.trim() ? `Sin resultados para «${q.trim()}»` : (episodeId && imagenes.length ? 'Este episodio no tiene fotos clínicas' : vacio) }}
    </p>

    <div v-else class="rej-grid">
      <div v-for="img in visibles" :key="img.id" class="rej-celda">
        <div class="rej-marco">
          <button type="button" class="rej-foto" :aria-label="`Ampliar ${pie(img) || 'imagen'}`" @click="abrir(img)">
            <img v-if="urls[img.attachment_id]" :src="urls[img.attachment_id]" :alt="pie(img)" loading="lazy" />
            <span v-else-if="rotas[img.attachment_id]" class="rej-ph">Imagen no disponible</span>
            <span v-else class="rej-ph">Cargando…</span>
          </button>
          <!-- Revisión de calidad asíncrona (PAPER §42). Apta o sin estado: nada. -->
          <span
            v-if="qualityBadge(img)" class="rej-calidad" :class="`rej-calidad-${img.inspeccion_estado}`"
            :title="qualityBadge(img).title"
          >{{ qualityBadge(img).text }}</span>
        </div>
        <!-- El nombre lleva a la ficha del paciente. Sin paciente el botón queda gris. -->
        <button
          v-if="mostrarPaciente && img.paciente" type="button" class="rej-nombre"
          :disabled="!img.patient_id"
          :title="img.patient_id ? `Abrir la ficha de ${img.paciente}` : 'Esta imagen no está vinculada a ningún paciente'"
          @click="openPatientRecord(img)"
        >{{ img.paciente }}</button>
        <span class="rej-pie">{{ pie(img) }}</span>
      </div>
    </div>

    <button v-if="hayMas" class="rej-mas" :disabled="cargando" @click="mas">
      {{ cargando ? 'Cargando…' : 'Ver más' }}
    </button>

    <VisorImagen
      :src="abierta ? urls[abierta.attachment_id] : ''"
      :pie="abierta ? [mostrarPaciente && abierta.paciente, pie(abierta)].filter(Boolean).join(' · ') : ''"
      @cerrar="abierta = null"
    />
  </div>
</template>

<script setup>
import { ref, computed, watch, onUnmounted } from 'vue';
import { useRouter } from 'vue-router';
import { galeria, fetchAttachmentObjectUrl } from '../api.js';
import VisorImagen from './VisorImagen.vue';

const props = defineProps({
  /** Solo las de este paciente; vacío = todas las de la organización activa. */
  patientId: { type: String, default: '' },
  /** Texto del buscador (paciente, cédula, diagnóstico, CIE-10 o fecha). */
  q: { type: String, default: '' },
  vacio: { type: String, default: 'Todavía no hay imágenes' },
  mostrarPaciente: { type: Boolean, default: true },
  /** Solo las fotos de este episodio (el navegador entre episodios, PAPER §28.4.1). */
  episodeId: { type: String, default: '' },
});
const emit = defineEmits(['cuenta']);
const router = useRouter();

const imagenes = ref([]);
const total = ref(null);
const urls = ref({});
const rotas = ref({});   // el archivo no está o no se pudo bajar
const cargando = ref(false);
const cargado = ref(false);
const error = ref('');
const abierta = ref(null);
let pedido = 0;
let espera = null;

const hayMas = computed(() => total.value != null && imagenes.value.length < total.value);

function pie(img) {
  const fecha = (img.fecha || '').slice(0, 10);
  const detalle = [img.codigo_cie10, img.diagnostico || img.body_region].filter(Boolean).join(' · ');
  return [fecha, detalle].filter(Boolean).join(' · ');
}

/**
 * Etiqueta de la revisión de calidad que corre en segundo plano tras subir la foto
 * (PAPER §42). `null` = no se muestra nada (apta, o foto anterior a la revisión).
 */
function qualityBadge(img) {
  const motivos = img.calidad_motivos || '';
  switch (img.inspeccion_estado) {
    case 'pendiente':
      return { text: '⏳ Revisando calidad', title: 'La revisión automática de calidad corre en segundo plano' };
    case 'no_apta':
      return { text: '⚠️ No apta', title: motivos ? `No apta: ${motivos}. Conviene subir otra.` : 'No apta. Conviene subir otra.' };
    case 'error':
      return { text: 'Sin revisar', title: motivos ? `No se pudo revisar la calidad: ${motivos}` : 'No se pudo revisar la calidad' };
    default:
      return null;
  }
}

// Sin el archivo no hay qué ampliar: la celda ya dice «Imagen no disponible».
function abrir(img) { if (urls.value[img.attachment_id]) abierta.value = img; }

/** El título de la foto lleva a la ficha de su paciente. */
function openPatientRecord(img) {
  if (!img.patient_id) return;
  router.push({ name: 'chat-paciente', params: { patientId: img.patient_id, seccion: 'ficha' } });
}

/**
 * Las fotos necesitan el token: se bajan con auth y se muestran como blob. De a tandas,
 * no una por una: en serie, una página de 60 tardaba en llenarse.
 */
async function cargarMiniaturas(filas) {
  const pendientes = filas.filter((f) => !urls.value[f.attachment_id] && !rotas.value[f.attachment_id]);
  const A_LA_VEZ = 6;
  for (let i = 0; i < pendientes.length; i += A_LA_VEZ) {
    await Promise.all(pendientes.slice(i, i + A_LA_VEZ).map(async (img) => {
      try {
        urls.value[img.attachment_id] = await fetchAttachmentObjectUrl(`/api/attachments/${img.attachment_id}/file`);
      } catch {
        // Una imagen que ya no está en disco no rompe la rejilla: se dice y se sigue.
        rotas.value[img.attachment_id] = true;
      }
    }));
  }
}

async function cargar(desde = 0) {
  const mia = ++pedido;
  cargando.value = true;
  try {
    const r = await galeria({ q: props.q, patientId: props.patientId, offset: desde });
    if (mia !== pedido) return;
    const filas = r?.data || [];
    imagenes.value = desde === 0 ? filas : imagenes.value.concat(filas);
    total.value = r?.total ?? null;
    error.value = '';
    cargado.value = true;
    await cargarMiniaturas(filas);
  } catch (e) {
    if (mia !== pedido) return;
    if (desde === 0) imagenes.value = [];
    error.value = e?.message || 'sin conexión con el servidor';
  } finally {
    if (mia === pedido) cargando.value = false;
  }
}

/** Las que se muestran: todas, o las del episodio elegido. */
const visibles = computed(() => (props.episodeId
  ? imagenes.value.filter((i) => i.episode_id === props.episodeId)
  : imagenes.value));
watch([imagenes, visibles], () => emit('cuenta', { todas: imagenes.value.length, visibles: visibles.value.length }));

function recargar() { cargar(0); }
// ChatShell la recarga tras subir una foto de lesión desde Imágenes.
defineExpose({ recargar });
function mas() { cargar(imagenes.value.length); }

// Cada tecla reinicia la espera: se busca cuando el texto se queda quieto.
watch(() => [props.q, props.patientId], () => {
  clearTimeout(espera);
  espera = setTimeout(() => cargar(0), 350);
}, { immediate: true });

onUnmounted(() => {
  clearTimeout(espera);
  for (const url of Object.values(urls.value)) URL.revokeObjectURL(url);
});
</script>

<style scoped>
.rej { display: flex; flex-direction: column; min-height: 0; overflow-y: auto; padding: 10px; }
.rej-estado { margin: auto; padding: 24px; font-size: 14px; color: #94a3b8; text-align: center; }
.rej-error { color: #b91c1c; }
.rej-btn { margin-top: 10px; padding: 6px 14px; font-weight: 600; color: #fff; background: #0ea5e9; border: 0; border-radius: 6px; cursor: pointer; }
.rej-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 8px; }
.rej-celda { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.rej-marco { position: relative; }
.rej-calidad { position: absolute; left: 6px; bottom: 6px; max-width: calc(100% - 12px); padding: 2px 7px; font-size: 11px; font-weight: 600; border-radius: 999px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; pointer-events: auto; cursor: help; }
.rej-calidad-pendiente { color: #075985; background: #e0f2fe; }
.rej-calidad-no_apta { color: #92400e; background: #fef3c7; }
.rej-calidad-error { color: #475569; background: #f1f5f9; }
.rej-foto { display: block; width: 100%; padding: 0; background: none; border: 0; cursor: pointer; }
.rej-celda img { width: 100%; height: 120px; object-fit: cover; background: #f1f5f9; border-radius: 8px; }
.rej-ph { display: grid; place-items: center; height: 120px; font-size: 12px; color: #94a3b8; background: #f1f5f9; border-radius: 8px; }
.rej-nombre { padding: 0; font: inherit; font-size: 12px; font-weight: 600; color: #0369a1; text-align: left; text-decoration: underline; text-underline-offset: 2px; background: none; border: 0; cursor: pointer; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.rej-nombre:hover { color: #075985; }
.rej-nombre:focus-visible { outline: 2px solid #0ea5e9; outline-offset: 2px; border-radius: 2px; }
.rej-nombre:disabled { color: #0f172a; text-decoration: none; cursor: default; }
.rej-pie { font-size: 11px; color: #64748b; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.rej-mas { align-self: center; margin: 12px 0; padding: 7px 16px; font-weight: 600; color: #0369a1; background: #e0f2fe; border: 0; border-radius: 999px; cursor: pointer; }
</style>
