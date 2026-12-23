<template>
  <div class="ichat" @dragover="onDragOver" @drop="onDrop">
    <div v-if="patientName" class="ihead" ref="iheadEl">
      <button type="button" class="ihead-back" @click="$emit('back')" title="Volver a la lista" aria-label="Volver">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>
      </button>
      <span class="ihead-name">👤 {{ patientName }}</span>
      <button type="button" class="ihead-burger" @click="showMenu = !showMenu" aria-label="Opciones" :aria-expanded="showMenu">☰</button>
      <div class="ihead-actions" :class="{ open: showMenu }">
        <div class="ihead-sections">
          <!-- Lo que todavía no aplica se ve gris y el title dice por qué (nunca ocultes un botón). -->
          <button type="button" :disabled="busy || !bookmarks.length || !isActiveEpisode" @click="showSections = !showSections" :title="seccionesMotivo">▤ Secciones ▾</button>
          <button type="button" class="autoform-toggle" :class="{ on: autoForm }" :disabled="busy || !isActiveEpisode" @click="toggleAutoForm" :title="autoFormMotivo">{{ autoForm ? '🔁 Auto ✓' : '🔁 Auto ✕' }}</button>
          <div v-if="showSections && bookmarks.length" class="sections-panel" @click.self="showSections = false">
            <template v-for="(grp, gi) in bookmarkGroups" :key="'sg' + gi">
              <div v-if="grp.category" class="sections-cat">{{ grp.category }}</div>
              <button
                v-for="bm in grp.items" :key="bm.id" type="button" class="sections-item"
                :class="{ done: bm.done }" :disabled="busy" @click="openBookmark(bm)"
              ><span class="sec-check">{{ bm.done ? '✓' : '○' }}</span> {{ bm.label }}</button>
            </template>
          </div>
        </div>
        <button type="button" :disabled="busy || !currentPatientId" @click="openFicha()" title="Ver la ficha clínica completa">👁️ Ficha</button>
        <button
          type="button" :disabled="busy || !currentPatientId" @click="showEvolucion = true"
          :title="currentPatientId ? 'Fecha, médico, diagnóstico y tratamiento de todas las fichas del paciente' : 'Elige un paciente para ver su evolución'"
        >📈 Evolución</button>
        <button type="button" :disabled="busy" @click="openDerivar" title="Derivar el episodio a un círculo o a una persona">↪️ Derivar</button>
        <button
          type="button" class="ihead-responder" :disabled="busy || !!responderMotivo" @click="showResponder = true"
          :title="responderMotivo || 'Responder la interconsulta: queda en la ficha y le llega al médico que envió el caso'"
        >✅ Responder interconsulta</button>
        <button
          v-if="flujo.revisar" type="button" class="ihead-revisar"
          :disabled="busy || revisando || !!flujo.motivo" @click="tomarParaRevisar" :title="flujo.motivo || 'Empezar a revisar: no le quita la consulta ni la derivación a nadie'"
        >🙋 Revisar</button>
        <button
          v-if="flujo.marcar" type="button" class="ihead-marcar"
          :disabled="busy || revisando || !!flujo.motivoMarcar" @click="marcarRevisado" :title="flujo.motivoMarcar || 'Marcar que ya lo revisaste'"
        >☑️ Marcar revisado</button>
        <button
          type="button" class="ihead-alta" :disabled="busy || !!altaMotivo" @click="showAlta = true"
          :title="altaMotivo || 'Dar de alta: cierra el caso; si vuelve, es una consulta nueva'"
        >🏁 Dar de alta</button>
        <button type="button" :disabled="busy" @click="nuevaConsulta" title="Abrir una ficha nueva para OTRO motivo de consulta (la anterior queda en el historial). Para un control del mismo motivo, usa «＋ Agregar evolución» en la sección Evolución">＋ Nueva consulta</button>
        <button type="button" @click="showDoctoPro = true" title="Consultar pacientes en DoctoPro">🔎 DoctoPro</button>
      </div>
    </div>

    <!-- Las consultas se recorren con el navegador de episodios de arriba (ChatShell, PAPER
         §28.4.1); el chat muestra la del episodio elegido. -->
    <!-- Quién participa del caso y quién lo tiene abierto ahora (PAPER §46.4). -->
    <ParticipantesCaso
      v-if="patientName && currentPatientId"
      :participantes="participantes" :presencia="presencia" :yo-id="String(props.user?.id || props.user?.sub || '')"
    />
    <div v-if="patientName && !isActiveEpisode" class="ireadonly">👁️ Consulta anterior (solo lectura)</div>
    <!-- Quién tiene la consulta a cargo, a quién está derivada y el estado de cada uno
         (PAPER §38). Se ve siempre que haya una consulta. Tocar los nombres abre Derivar;
         «🙋 Revisar» y «Marcar revisado», ver abajo. -->
    <div v-if="patientName && activeEpisodeId" class="iderivado">
      <button type="button" class="iderivado-who" @click="openDerivar" title="Ver o cambiar la derivación">
        <span class="acargo-linea">{{ acargoTexto }}</span>
        <template v-if="derivados.length || revisados.length">
          <span class="sep">·</span> ↪️ Derivado a
          <span v-for="d in derivados" :key="'p' + d.user_id" class="rev-st pend" :title="`${d.name || d.email}: revisión pendiente`">{{ d.name || d.email }}</span>
          <span v-for="d in revisados" :key="'r' + d.user_id" class="rev-st ok" :title="`${d.name || d.email}: ya lo revisó`">✓ {{ d.name || d.email }}</span>
        </template>
      </button>
      <!-- Flujo de revisión (PAPER §38.5, §38.6): «🙋 Revisar» empieza tu revisión (sin quitarle
           la consulta a nadie) y aparece «Marcar revisado»; al marcarlo vuelve «🙋 Revisar» y,
           a la derecha, la etiqueta «✓ Revisado». -->
      <button
        v-if="flujo.revisar" type="button" class="iderivado-ok tomar"
        :disabled="busy || revisando || !!flujo.motivo" @click="tomarParaRevisar" :title="flujo.motivo || 'Empezar a revisar: no le quita la consulta ni la derivación a nadie'"
      >{{ revisando ? 'Guardando…' : '🙋 Revisar' }}</button>
      <button
        v-if="flujo.marcar" type="button" class="iderivado-ok"
        :disabled="busy || revisando || !!flujo.motivoMarcar" @click="marcarRevisado" :title="flujo.motivoMarcar || 'Marcar que ya lo revisaste'"
      >{{ revisando ? 'Guardando…' : '☑️ Marcar revisado' }}</button>
      <span v-if="flujo.revisadoAlgunaVez && !flujo.marcar" class="rev-label" :title="`Lo revisaste el ${fechaCorta(myReview.reviewed_at)}`">✓ Revisado</span>
      <!-- Cerrar la consulta (PAPER §43.5), al lado de «Revisado»: sale de la lista (filtro
           «Cerrada» o buscándola). Responder NO cierra. Gris con el motivo cuando no aplica;
           oculto solo a quien no puede editar consultas. -->
      <button
        v-if="canEditEpisodes" type="button" class="iderivado-cerrar" data-test="cerrar-consulta"
        :disabled="busy || cerrando || !!cerrarMotivo" @click="onCerrar"
        :title="cerrarMotivo || 'Cerrar la consulta: sale de la lista de pacientes y se apagan las revisiones pendientes'"
      >{{ cerrando ? 'Cerrando…' : '🔒 Cerrar' }}</button>
      <!-- Prioridad clínica de la consulta (PAPER §34): se elige acá mismo y se guarda directo
           (acción explícita, sin confirmación). Solo se oculta a quien no puede editar episodios. -->
      <PrioritySelector
        v-if="canEditEpisodes" class="iprioridad"
        :model-value="episodioInfo?.prioridad || ''" :disabled-reason="priorityReason" :saving="savingPriority"
        @select="setPriority"
      />
    </div>

    <div class="ifeed" ref="feedEl">
      <!-- Hasta que llega el hilo guardado se dice "Cargando…": el texto de bienvenida se
           leía como que el paciente no tenía nada. -->
      <div v-if="patientName && !cargado && !error" class="iwelcome"><p><span class="icarga-spin" />Cargando la información…</p></div>
      <div v-else-if="!visibleMessages.length && !busy" class="iwelcome">
        <p>Escribe o <b>pega un texto</b> con los datos del paciente y la IA los carga en la ficha.
           También puedes conversar normalmente; antes de guardar se pide confirmación.</p>
      </div>

      <template v-for="(m, i) in visibleMessages" :key="m.kind === 'evento' ? m.id : i">
        <!-- Lo que alguien hizo en la ficha o la evolución, con enlace a la fila (§46.2). -->
        <EventoCaso v-if="m.kind === 'evento'" :evento="m" @open="emit('enlace', $event)" />
        <div v-else :class="['iturn', m.self ? 'user' : (m.is_bot ? 'assistant' : 'other')]">
          <span v-if="senderLabel(i)" class="iturn-sender">{{ senderLabel(i) }}</span>
          <MessageContent :content="m.content" />
        </div>
      </template>
      <div v-if="busy && (cargado || !patientName)" class="iturn assistant"><span class="thinking">escribiendo…</span></div>

      <div v-if="botForm && !busy && isActiveEpisode" class="iform">
        <button type="button" class="iform-close" @click="closeForm" title="Cerrar sección">✕</button>
        <BotForm :key="botForm.id" :form="botForm" :busy="busy" @send="send" @submit="onFormSubmit" />
      </div>

      <div v-if="quickReplies.length && !busy" class="iquick">
        <button v-for="(q, i) in quickReplies" :key="i" type="button" class="iquick-btn" @click="onQuickReply(q)">{{ q.label }}</button>
      </div>

      <div v-if="pending" class="ipending">
        <p class="ipending-summary">{{ pending.summary }}</p>
        <div class="ipending-actions">
          <button class="ok" :disabled="busy" @click="send('sí')">✓ Confirmar</button>
          <button class="no" :disabled="busy" @click="send('no')">✗ Cancelar</button>
        </div>
      </div>

      <p v-if="error" class="ierror">{{ error }}</p>
    </div>

    <p v-if="pendingAttachment" class="iattached">
      📎 {{ pendingAttachment.original_name || pendingAttachment.filename }}
      <button type="button" @click="pendingAttachment = null">quitar</button>
    </p>

    <!-- Composer en dos filas: el textarea ocupa todo el ancho y las acciones van
         debajo. En fila única los 3 botones le comían el ancho al texto. -->
    <form v-if="isActiveEpisode" class="icomposer" @submit.prevent="onSubmit">
      <textarea
        ref="taEl"
        v-model="draft"
        rows="1"
        :placeholder="dictating ? 'Escuchando… habla y toca el micrófono para parar' : 'Escribe, dicta o pega texto o una imagen…'"
        @keydown="onKey"
        @paste="onPaste"
      ></textarea>
      <div class="icomposer-actions">
        <label class="iupload" :class="{ disabled: busy || uploading }" title="Adjuntar imagen">
          📎<input type="file" accept="image/*" :disabled="busy || uploading" @change="onFile" />
        </label>
        <button
          type="button"
          class="ibot"
          :class="{ off: botQuiet }"
          :aria-pressed="!botQuiet"
          :title="botQuiet ? 'Bot en silencio: guarda en la ficha lo que escribas, sin preguntar' : 'Bot activo: hace preguntas'"
          @click="toggleBotQuiet"
        >🤖</button>
        <button
          v-if="canDictate"
          type="button"
          class="imic"
          :class="{ on: dictating }"
          :disabled="busy"
          :title="dictating ? 'Detener dictado' : 'Dictar'"
          @click="toggleDictation"
        >{{ dictating ? '⏹ Parar' : '🎤 Dictar' }}</button>
        <button
          v-if="canDictate"
          type="button"
          class="iauto"
          :class="{ on: autoSend }"
          :aria-pressed="autoSend"
          :title="autoSend ? 'Envío automático activo: al terminar de hablar, el mensaje se envía solo' : 'Envío automático apagado: el dictado queda en el cuadro para revisarlo'"
          @click="toggleAutoSend"
        >⚡</button>
        <button type="submit" :disabled="busy || (!draft.trim() && !pendingAttachment)">
          {{ uploading ? '…' : 'Enviar' }}
        </button>
      </div>
    </form>
    <div v-else class="icomposer-ro">
      <span>Consulta anterior — solo lectura.</span>
      <button type="button" @click="backToActiveEpisode">Volver a la consulta actual</button>
    </div>

    <div v-if="showDerivar" class="derivar-modal" @click.self="showDerivar = false">
      <div class="derivar-panel">
        <div class="derivar-head">
          <strong>Derivar episodio</strong>
          <button type="button" @click="showDerivar = false">Cerrar</button>
        </div>
        <p class="derivar-hint">Escribe el motivo (opcional) y <b>elige un destino</b> para derivar — se ejecuta al instante.</p>
        <input v-model="derivarMotivo" class="derivar-motivo" type="text" placeholder="Motivo de la derivación (opcional)" />
        <button type="button" class="derivar-resp" :disabled="busy" @click="pickResponsable" title="Derivar a quien está de turno hoy en el círculo responsable (si nadie está de turno, a todo el círculo)">⭐ Al responsable de turno</button>

        <p v-if="derivarError" class="derivar-error">{{ derivarError }}</p>
        <p v-if="derivarLoading" class="derivar-muted">Cargando destinos…</p>
        <ul v-else class="derivar-list">
          <li v-if="!derivarGroups.length" class="derivar-muted">Ningún círculo tiene miembros en esta organización.</li>
          <li v-for="g in derivarGroups" :key="g.id" class="derivar-group">
            <div class="dg-row">
              <button
                type="button" class="dg-pick" :class="{ marcado: seleccion.includes('circulo:' + g.slug) }"
                @click="alternarSeleccion('circulo:' + g.slug)"
                :title="g.kind === 'all' ? 'Marcar toda la red' : 'Marcar el círculo ' + g.name"
              >
                <span class="dg-name">{{ seleccion.includes('circulo:' + g.slug) ? '☑' : '☐' }} {{ g.kind === 'all' ? '🌐' : '⭕' }} {{ g.name }}</span>
                <span class="dg-kind">{{ g.kind === 'all' ? 'toda la red' : g.kind }}</span>
              </button>
              <button type="button" class="dg-expand" @click="toggleMembers(g)" :title="g.kind === 'all' ? 'Ver a toda la gente de la organización' : 'Ver personas'">
                {{ expandedGroup === g.slug ? '▾' : '▸' }} 👤{{ g.member_count }}
              </button>
            </div>
            <ul v-if="expandedGroup === g.slug" class="derivar-members">
              <li v-if="!(groupMembers[g.slug] || []).length" class="derivar-muted">(sin miembros)</li>
              <li v-for="m in (groupMembers[g.slug] || [])" :key="m.user_id">
                <button
                  type="button" class="dm-pick"
                  :class="{ marcado: seleccion.includes('persona:' + m.user_id), yaderivado: derivadoIds.has(m.user_id) }"
                  :disabled="derivadoIds.has(m.user_id)"
                  @click="alternarSeleccion('persona:' + m.user_id)"
                  :title="derivadoIds.has(m.user_id) ? 'El caso ya está derivado a esta persona' : 'Marcar a ' + (m.name || m.email)"
                >
                  {{ derivadoIds.has(m.user_id) ? '✔' : (seleccion.includes('persona:' + m.user_id) ? '☑' : '☐') }}
                  👤 {{ m.name || m.email }}
                  <span v-if="m.role_in_group" class="dm-role">{{ m.role_in_group }}</span>
                </button>
              </li>
            </ul>
          </li>
        </ul>
        <p v-if="derivados.length" class="derivar-muted">
          Ahora está derivado a <b>{{ derivadosTexto }}</b>. Marca más destinos para sumar.
        </p>
        <button
          type="button" class="derivar-go" :disabled="busy || !seleccion.length"
          :title="seleccion.length ? 'Derivar a todo lo marcado de una vez' : 'Marcá al menos un destino'"
          @click="derivarSeleccion"
        >↪️ Derivar{{ seleccion.length ? ` a ${seleccion.length} destino(s)` : '' }}</button>
      </div>
    </div>

    <div v-if="showFicha" class="ficha-modal" @click.self="closeFicha">
      <div class="ficha-panel">
        <div class="ficha-head">
          <strong>Ficha clínica — {{ patientName || 'Paciente' }}</strong>
          <div class="ficha-head-actions">
            <button type="button" class="fh-save" @click="onSaveFicha">Guardar</button>
            <button type="button" @click="printFicha">Imprimir</button>
            <button type="button" @click="closeFicha">Cerrar</button>
          </div>
        </div>
        <div v-if="fichaEpisodes.length > 1" class="ficha-pager">
          <button type="button" :disabled="fichaIndex >= fichaEpisodes.length - 1" @click="fichaStep(1)">‹ Anterior</button>
          <span class="fp-label">{{ fichaPagerLabel }}</span>
          <button type="button" :disabled="fichaIndex <= 0" @click="fichaStep(-1)">Siguiente ›</button>
        </div>
        <iframe :key="fichaIndex" ref="fichaFrame" class="ficha-frame" src="/ficha.html" @load="onFichaLoad"></iframe>
      </div>
    </div>

    <VisorEvolucion
      v-if="showEvolucion && currentPatientId"
      :patient-id="currentPatientId" :episode-id="activeEpisodeId" :patient-name="patientName"
      @close="showEvolucion = false" @abrir="abrirFichaDesdeEvolucion"
    />

    <ResponderInterconsulta
      v-if="showResponder && activeEpisodeId"
      :episode-id="activeEpisodeId" :inicial="episodioInfo || {}"
      @close="showResponder = false" @respondida="onRespondida"
    />

    <DarDeAlta
      v-if="showAlta && activeEpisodeId"
      :episode-id="activeEpisodeId" :paciente="patientName"
      @close="showAlta = false" @alta="onAlta"
    />

    <DoctoProSearch v-if="showDoctoPro" @close="showDoctoPro = false" />
  </div>
</template>

<script setup>
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue';
import { chat, saveSessionId, uploadAttachment, listGroups, listGroupMembers, listEntityDerivations, markReviewed, startReview, listBotSessions, getPatientThread, reportPresence, getPresence, obtenerEntidad, guardarGrupoFicha, clearEpisodePriority, cerrarConsulta } from '../api.js';
import PrioritySelector from './PrioritySelector.vue';
import ResponderInterconsulta from './ResponderInterconsulta.vue';
import DarDeAlta from './DarDeAlta.vue';
import MessageContent from './MessageContent.vue';
import EventoCaso from './EventoCaso.vue';
import ParticipantesCaso from './ParticipantesCaso.vue';
import BotForm from './BotForm.vue';
import DoctoProSearch from './DoctoProSearch.vue';
import VisorEvolucion from './VisorEvolucion.vue';
import { createDictation, dictationSupported } from '../native/speech.js';
import { edadDesde } from '../edad.js';
import { onLiveChange, touches, debounce, fallbackPoll } from '../realtime.js';

const props = defineProps({ user: Object });
const emit = defineEmits(['closed', 'back', 'head', 'respondida', 'episodio', 'enlace']);

const draft = ref('');
const busy = ref(false);
const uploading = ref(false);
const error = ref('');
const sessionId = ref(null);             // the caller's OWN writable session for this patient
const pending = ref(null);
const quickReplies = ref([]);            // botones de respuesta rápida que devuelve el bot
const pendingAttachment = ref(null);
const patientName = ref('');
// Avisar arriba cuando el header del chat (con su burger) está activo, para que
// el topbar oculte SU burger y solo se vea uno a la vez.
watch(patientName, (v) => emit('head', !!v), { immediate: true });
const feedEl = ref(null);
const taEl = ref(null);

// ── Composer: el textarea crece con el texto en vez de scrollear ────────────
// `rows=1` fija la altura y el navegador mete scroll interno; acá la altura se
// recalcula contra scrollHeight en cada cambio. El tope lo pone max-height del
// CSS: pasado ese punto sí scrollea, si no el composer se comería el chat.
function autosize() {
  const ta = taEl.value;
  if (!ta) return;
  ta.style.height = 'auto';                 // sin esto nunca puede encoger
  ta.style.height = ta.scrollHeight + 'px';
}
watch(draft, () => nextTick(autosize));

// ── Dictado (STT) ───────────────────────────────────────────────────────────
// El texto dictado entra al mismo textarea que el tecleo: de ahí sigue por el
// pipeline normal (bot → extracción → form de la ficha). El médico ve lo que se
// transcribió y lo corrige antes de enviar.
const canDictate = dictationSupported;
const dictating = ref(false);
let session = null;
let dictBase = '';        // lo que había escrito antes de abrir el micrófono

// Envío automático: al cerrar el dictado, el texto sale solo. Se apoya en el
// modo NO continuo, donde el reconocedor cierra al detectar el fin de la frase
// — así hablás y el mensaje se manda sin tocar nada. Preferencia por dispositivo.
const AUTOSEND_KEY = 'cepi.stt.autosend';
const autoSend = ref(localStorage.getItem(AUTOSEND_KEY) === '1');
// Bot en silencio (toggle 🤖): el bot sigue llenando la ficha con lo que se escribe,
// pero no hace preguntas. Preferencia por usuario; por defecto, activo.
function botQuietKey() { return 'cepi.bot_quiet.' + (props.user?.id || 'anon'); }
function readBotQuiet() { try { return localStorage.getItem(botQuietKey()) === '1'; } catch { return false; } }
const botQuiet = ref(readBotQuiet());
watch(() => props.user?.id, () => { botQuiet.value = readBotQuiet(); });
function toggleBotQuiet() {
  botQuiet.value = !botQuiet.value;
  try { localStorage.setItem(botQuietKey(), botQuiet.value ? '1' : '0'); } catch { /* sin storage: dura la sesión */ }
}
function toggleAutoSend() {
  autoSend.value = !autoSend.value;
  localStorage.setItem(AUTOSEND_KEY, autoSend.value ? '1' : '0');
}

function endDictation() {
  dictating.value = false;
  if (session) { session.dispose(); session = null; }
}

// Manos libres: si el dictado se envió solo, volver a escuchar cuando el bot
// termina de contestar. Se re-arma únicamente tras un envío por voz — escribir a
// mano no enciende el micrófono. Y si el dictado sale vacío no hay envío, así que
// tampoco hay respuesta ni re-armado: el ciclo se corta solo.
let reArm = false;
let manualStop = false;   // el usuario tocó ⏹: no enviar solo ni reencadenar
watch(busy, (isBusy, wasBusy) => {
  if (!(wasBusy && !isBusy)) return;      // solo en el flanco "terminó de responder"
  if (!reArm) return;
  reArm = false;
  if (!autoSend.value || dictating.value || error.value || !isActiveEpisode.value) return;
  toggleDictation();
});

async function toggleDictation() {
  if (dictating.value) {
    // ⏹ es la salida de emergencia del modo manos libres: corta la escucha, deja
    // el texto para revisar y NO reencadena. Sin esto, con ⚡ encendido el ciclo
    // dictar→enviar→escuchar no se podría interrumpir desde el propio botón.
    manualStop = true;
    await session?.stop();
    return;
  }

  error.value = '';
  manualStop = false;
  dictBase = draft.value.trim();
  dictating.value = true;
  const withAutoSend = autoSend.value;   // fijado al arrancar: que el toggle no cambie a mitad

  session = createDictation({
    // onPartial trae SIEMPRE el acumulado de la sesión, no un delta: por eso se
    // reemplaza la cola en vez de concatenar (si no, el texto se duplica).
    onPartial: (text) => { draft.value = (dictBase ? dictBase + ' ' : '') + text; },
    onFinal:   (text) => {
      draft.value = ((dictBase ? dictBase + ' ' : '') + text).trim();
      if (withAutoSend && draft.value && !manualStop) { reArm = true; nextTick(onSubmit); }
    },
    onEnd:     endDictation,
    onError:   (e) => { error.value = e.message; endDictation(); },
  }, { continuous: !withAutoSend });

  try {
    await session.start();
  } catch (e) {
    error.value = e?.message || 'No se pudo iniciar el dictado.';
    endDictation();
  }
}

// ── Ficha: secciones (bookmarks) + form inline + visor ──────────────────────
const botForm = ref(null);               // form de la sección abierta (BotForm) o null
const bookmarks = ref([]);               // [{id,label,category,done}] de la ficha
const activeEpisodeId = ref(null);
const showSections = ref(false);         // dropdown de secciones
// Auto-form ON: el bot muestra el form del siguiente campo faltante tras abrir y
// tras cada guardado (sigue preguntando). OFF: solo muestra el form pedido en
// "Secciones", sin auto-avanzar al siguiente.
// Auto-form es intrínseco de ESTE chat (paciente): se guarda por paciente, no
// se propaga a otros. OFF por defecto.
const autoForm = ref(false);
function autoformKey() { return 'cepi.autoform.' + (currentPatientId.value || 'general'); }
function loadAutoForm() { autoForm.value = localStorage.getItem(autoformKey()) === '1'; }
function toggleAutoForm() {
  autoForm.value = !autoForm.value;
  localStorage.setItem(autoformKey(), autoForm.value ? '1' : '0');
  showMenu.value = false;                                   // cerrar el menú al accionar
  if (autoForm.value) {
    // Auto ON → disparar enseguida la siguiente sección pendiente de la ficha.
    const next = bookmarks.value.find(b => !b.done);
    if (next && !busy.value && isActiveEpisode.value) openBookmark(next);
  }
}
const seccionesMotivo = computed(() => {
  if (!bookmarks.value.length) return 'Secciones de la ficha: disponibles al abrir la consulta';
  if (!isActiveEpisode.value) return 'Secciones de la ficha: solo en la consulta actual';
  return 'Secciones de la ficha';
});
const autoFormMotivo = computed(() => {
  if (!isActiveEpisode.value) return 'Auto-form: solo en la consulta actual';
  return autoForm.value
    ? 'Auto-form ON: el bot pide el siguiente campo faltante'
    : 'Auto-form OFF: solo se muestra el form que abras en Secciones';
});
const showMenu = ref(false);             // burger de acciones (mobile)
const iheadEl = ref(null);               // header del chat (para cerrar el menú por blur)
const showFicha = ref(false);            // modal del visor de ficha
const showDoctoPro = ref(false);         // modal de consulta DoctoPro
const fichaEpisodes = ref([]);
const fichaIndex = ref(0);
const fichaFrame = ref(null);
const fichaInitial = ref('');            // snapshot del visor al cargar (para detectar cambios sin guardar)

// Secciones agrupadas por categoría para el dropdown.
const bookmarkGroups = computed(() => {
  const out = []; let cur = null;
  for (const bm of bookmarks.value) {
    if (!cur || cur.category !== bm.category) { cur = { category: bm.category, items: [] }; out.push(cur); }
    cur.items.push(bm);
  }
  return out;
});
const fichaPagerLabel = computed(() => {
  const total = fichaEpisodes.value.length;
  if (!total) return '';
  const ep = fichaEpisodes.value[fichaIndex.value]?.data || {};
  return `${ep.fecha || 's/f'} · episodio ${total - fichaIndex.value} de ${total}`;
});

// ── One group thread per patient (WhatsApp-style) ───────────────────────────
// `messages` is the merged, chronological, attributed feed of every clinician's
// messages + the bot for the active patient (backend /api/patient-thread). We
// write to our own session (sessionId, created lazily); after each send we
// reload the thread so the new message appears attributed.
const messages = ref([]);
const currentPatientId = ref(null);
// El hilo guardado llegó al menos una vez. Hasta entonces la pantalla dice "Cargando…".
const cargado = ref(false);

// ── Navegación por episodios (consultas) ────────────────────────────────────
// El hilo se muestra por episodio (un episodio por "página"); las flechas ‹ ›
// navegan los episodios del paciente. Cada turno trae su episode_id (sellado por
// el bot), así que agrupamos con precisión aun si una sesión abarcó varios.
const currentEpisodeId = ref(undefined);
const episodeOrder = computed(() => {       // episode_ids distintos, cronológico (viejo→nuevo)
  const seen = new Set(); const out = [];
  for (const m of messages.value) {
    const e = m.episode_id || null;
    if (!seen.has(e)) { seen.add(e); out.push(e); }
  }
  // El episodio activo (consulta nueva) puede no tener mensajes aún → igual debe
  // ser navegable como la página actual (vacía).
  const ae = activeEpisodeId.value;
  if (ae && !seen.has(ae)) { seen.add(ae); out.push(ae); }
  // El elegido en el navegador de episodios, aunque todavía no tenga mensajes.
  const ce = currentEpisodeId.value;
  if (ce && !seen.has(ce)) out.push(ce);
  return out;
});
const episodeIndex = computed(() => {
  const i = episodeOrder.value.indexOf(currentEpisodeId.value);
  return i >= 0 ? i : episodeOrder.value.length - 1;   // por defecto, el más nuevo
});
// El ack de activación del bot ("Paciente activo: … Continuamos la consulta … 📋
// Faltan N secciones…") es puramente informativo y el bot lo re-emite en CADA
// activación/reanudación, por lo que se acumula en el hilo. Mostrarlo una sola
// vez: dejamos únicamente la última aparición y filtramos las anteriores.
// (Solo este mensaje — el resto de los turnos del bot se muestran tal cual.)
function isActivationAck(m) {
  return !!m.is_bot && /^Paciente activo:/.test((m.content || '').trimStart());
}
const visibleMessages = computed(() => {
  const ord = episodeOrder.value;
  let list = ord.length <= 1
    ? messages.value
    : messages.value.filter(m => (m.episode_id || null) === ord[episodeIndex.value]);
  let lastAck = -1;
  for (let k = 0; k < list.length; k++) if (isActivationAck(list[k])) lastAck = k;
  if (lastAck !== -1) list = list.filter((m, k) => k === lastAck || !isActivationAck(m));
  return list;
});
const isActiveEpisode = computed(() => {
  const ord = episodeOrder.value;
  if (ord.length <= 1) return true;
  const active = activeEpisodeId.value || ord[ord.length - 1];
  return ord[episodeIndex.value] === active;
});
function backToActiveEpisode() { currentEpisodeId.value = activeEpisodeId.value; scrollEnd(); }

// Sender label above a left-side message, shown once per run of consecutive
// messages from the same author (like a WhatsApp group). '' = no label.
function senderLabel(i) {
  const list = visibleMessages.value;
  const m = list[i];
  if (!m || m.self) return '';
  const prev = list[i - 1];
  if (prev && prev.kind !== 'evento' && !prev.self && prev.author_id === m.author_id) return '';
  return m.is_bot ? '🤖 Asistente' : (m.author_name || 'Profesional');
}

// ── Derivar: picker of circles (user_groups) and their members ────────────────
const showDerivar    = ref(false);
const derivarGroups  = ref([]);
const derivarLoading = ref(false);
const derivarError   = ref('');
const derivarMotivo  = ref('');          // motivo opcional para la derivación
const expandedGroup  = ref('');          // slug currently expanded to show members
const groupMembers   = ref({});          // slug → members[] (cached)
// A quién está derivado el episodio activo (revisiones pendientes) y qué destinos marcó
// el usuario para la próxima derivación: `circulo:<slug>` o `persona:<uuid>`.
const derivados      = ref([]);
const revisados      = ref([]);          // quién ya marcó «Revisado» (PAPER §38)
const responsable    = ref(null);        // quién tiene la consulta a cargo (PAPER §38.3)
const canClaim       = ref(false);
const canReassign    = ref(false);
const seleccion      = ref([]);

const derivadosTexto = computed(() => {
  const nombres = derivados.value.map(d => d.name || d.email).filter(Boolean);
  return nombres.length > 3 ? `${nombres.slice(0, 3).join(', ')} +${nombres.length - 3}` : nombres.join(', ');
});
const derivadoIds = computed(() => new Set(derivados.value.map(d => d.user_id)));

function alternarSeleccion(token) {
  const i = seleccion.value.indexOf(token);
  if (i >= 0) seleccion.value = seleccion.value.filter(t => t !== token);
  else seleccion.value = [...seleccion.value, token];
}

async function cargarDerivados() {
  const epId = activeEpisodeId.value;
  const vaciar = () => {
    derivados.value = []; revisados.value = []; responsable.value = null;
    canClaim.value = false; canReassign.value = false;
    myReview.value = { started_at: null, reviewed_at: null };
  };
  if (!epId) { vaciar(); return; }
  try {
    const r = await listEntityDerivations(epId);
    if (activeEpisodeId.value !== epId) return;
    derivados.value = Array.isArray(r?.derivados) ? r.derivados : [];
    revisados.value = Array.isArray(r?.revisados) ? r.revisados : [];
    responsable.value = r?.responsable || null;
    canClaim.value = !!r?.can_claim;
    canReassign.value = !!r?.can_reassign;
    myReview.value = r?.my_review || { started_at: null, reviewed_at: null };
  } catch { vaciar(); }
}

// Flujo de revisión (PAPER §38.5, §38.6):
//   1. «🙋 Revisar» anota que empezaste a revisar (start_review) → aparece «Marcar revisado».
//      No le quita la consulta ni la derivación a nadie: varios médicos revisan a la vez.
//   2. «Marcar revisado» (complete_review only_mine) → etiqueta «✓ Revisado» y vuelve «🙋 Revisar».
//   3. La etiqueta queda siempre que lo hayas marcado al menos una vez en esta consulta.
//   Mientras se ve «Marcar revisado», «✓ Revisado» no se muestra.
// Estás «revisando» si empezaste después de tu última marca.
const revisando = ref(false);
const myReview = ref({ started_at: null, reviewed_at: null });
const nombreResp = computed(() => responsable.value?.name || responsable.value?.email || 'otro médico');
const acargoTexto = computed(() => {
  if (!responsable.value) return 'Sin responsable';
  return responsable.value.user_id === props.user?.id ? 'A cargo: tú' : `A cargo: ${nombreResp.value}`;
});
function fechaCorta(iso) {
  if (!iso) return '';
  try { return new Date(iso).toLocaleString('es-EC', { dateStyle: 'short', timeStyle: 'short' }); } catch { return String(iso); }
}
const flujo = computed(() => {
  const yo = props.user?.id;
  const abierta = !!yo && derivadoIds.value.has(yo);
  const { started_at: empezada, reviewed_at: marcada } = myReview.value || {};
  const enRevision = !!empezada && (!marcada || new Date(empezada) > new Date(marcada));
  let motivo = '';
  if (!activeEpisodeId.value) motivo = 'Elige un paciente con una consulta abierta';
  else if (!isActiveEpisode.value) motivo = 'Es una consulta anterior: solo se revisa la vigente';
  else if (!episodioInfo.value) motivo = 'Cargando el estado de la consulta…';
  else if (episodioInfo.value.estado === 'alta') motivo = 'El paciente está de alta: si vuelve, abre una consulta nueva';
  return {
    revisadoAlgunaVez: !!marcada,
    enRevision,
    // Revisa quien puede tomar casos o a quien se lo derivaron (excepción por permisos).
    revisar: (canClaim.value || abierta) && !enRevision,
    motivo,
    marcar: enRevision,
    motivoMarcar: motivo,
  };
});
async function tomarParaRevisar() {
  const epId = activeEpisodeId.value;
  if (!epId || flujo.value.motivo || revisando.value) return;
  revisando.value = true;
  showMenu.value = false;
  try {
    await startReview(epId);
    messages.value = [...messages.value, {
      role: 'assistant', is_bot: true, episode_id: epId,
      content: '🙋 Empezaste a revisar este paciente. Cuando termines, toca «Marcar revisado».',
    }];
    await cargarDerivados();
    emit('respondida');      // la lista se recarga: entra en «Mis pacientes»
  } catch (e) {
    messages.value = [...messages.value, {
      role: 'assistant', is_bot: true, episode_id: epId,
      content: `⚠️ No se pudo empezar la revisión: ${e?.message || 'error de red'}`,
    }];
  } finally {
    revisando.value = false;
  }
}
async function marcarRevisado() {
  const epId = activeEpisodeId.value;
  if (!epId || flujo.value.motivoMarcar || revisando.value) return;
  revisando.value = true;
  showMenu.value = false;
  try {
    await markReviewed(epId);
    messages.value = [...messages.value, {
      role: 'assistant', is_bot: true, episode_id: epId,
      content: '✓ Marcado como revisado. Se apagó tu «revisar»; los demás revisores siguen pendientes.',
    }];
    await cargarDerivados();
    emit('respondida');      // la lista se recarga: el paciente sale de «revisar»
  } catch (e) {
    messages.value = [...messages.value, {
      role: 'assistant', is_bot: true, episode_id: epId,
      content: `⚠️ No se pudo marcar como revisado: ${e?.message || 'error de red'}`,
    }];
  } finally {
    revisando.value = false;
  }
}

// Un solo envío para todo lo marcado: "derivar a <slug>, <uuid>, … [motivo]".
async function derivarSeleccion() {
  if (!seleccion.value.length) return;
  const destinos = seleccion.value.map(t => t.split(':')[1]).join(', ');
  const motivo = derivarMotivo.value.trim();
  showDerivar.value = false;
  derivarMotivo.value = '';
  seleccion.value = [];
  await send(`derivar a ${destinos}${motivo ? ' ' + motivo : ''}`, { explicit: true });
  if (!error.value) closeChat();
}

function prefillCommand(text) {
  draft.value = text;
  nextTick(() => {
    const ta = taEl.value;
    if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
  });
}

async function openDerivar() {
  showDerivar.value = true;
  showMenu.value = false;
  derivarError.value = '';
  expandedGroup.value = '';
  seleccion.value = [];
  cargarDerivados();
  if (derivarGroups.value.length) return;   // cached from a previous open
  derivarLoading.value = true;
  try {
    const r = await listGroups();
    // Exclude the on-call 'turno' roster — that's "enviar caso", not derivar.
    // A circle with nobody in this organization is not offered: deriving there reaches
    // no one and the backend rejects it.
    // Put the virtual "todos" (kind 'all') first for prominence.
    derivarGroups.value = (r?.data || [])
      .filter(g => g.kind !== 'roster' && Number(g.member_count) > 0)
      .sort((a, b) => (b.kind === 'all' ? 1 : 0) - (a.kind === 'all' ? 1 : 0));
  } catch (e) {
    derivarError.value = e?.message || 'No se pudieron cargar los destinos.';
  } finally {
    derivarLoading.value = false;
  }
}

async function toggleMembers(g) {
  if (expandedGroup.value === g.slug) { expandedGroup.value = ''; return; }
  expandedGroup.value = g.slug;
  if (groupMembers.value[g.slug]) return;   // cached
  try {
    const r = await listGroupMembers(g.slug);
    groupMembers.value = { ...groupMembers.value, [g.slug]: r?.data || [] };
  } catch {
    groupMembers.value = { ...groupMembers.value, [g.slug]: [] };
  }
}

// Derivar al responsable de turno (PAPER §32.2.1): el bot lo manda al círculo responsable,
// que avisa solo a quien está de turno hoy. Quien abrió la consulta es su responsable hasta
// que la deriva; derivarse a sí mismo no tendría sentido.
async function pickResponsable() {
  if (!activeEpisodeId.value) { derivarError.value = 'No hay episodio activo.'; return; }
  derivarError.value = '';
  const motivo = derivarMotivo.value.trim();
  showDerivar.value = false;
  derivarMotivo.value = '';
  await send(`derivar a responsable${motivo ? ' ' + motivo : ''}`, { explicit: true });
  if (!error.value) closeChat();
}

// Cierra el chat localmente (sin tocar el servidor) y avisa a ChatShell para
// deseleccionar el paciente — tras derivar, el médico pasa al siguiente.
function closeChat() {
  reset();
  patientName.value = '';
  emit('closed');
}

async function scrollEnd() {
  await nextTick();
  const el = feedEl.value;
  if (el) el.scrollTop = el.scrollHeight;
}

async function send(message, extra = {}) {
  const fs = extra.formSubmission || null;
  if ((!message || !message.trim()) && !fs) return;
  if (busy.value) return;
  const uuid = currentPatientId.value;
  busy.value = true;
  error.value = '';
  // Optimistic echo of my own text (not for form submissions); reloadThread() reconciles it.
  if (message && message.trim()) {
    // Con el episodio activo: sin él, en un paciente con varias consultas el eco caía en
    // otra página y lo enviado no se veía hasta que contestaba el bot.
    messages.value = [...messages.value, { role: 'user', content: message, self: true, is_bot: false, episode_id: activeEpisodeId.value }];
    await scrollEnd();
  }
  try {
    // Lazily create + bind my session on the first message (avoids spawning a
    // session just by browsing a patient).
    if (!sessionId.value && uuid) {
      const a = await chat('activar paciente ' + uuid, null);
      if (currentPatientId.value !== uuid) return;
      if (a?.session_id) { sessionId.value = a.session_id; saveSessionId(a.session_id); }
    }
    const r = await chat(message, sessionId.value, botQuiet.value ? { ...extra, quiet: true } : extra);
    if (currentPatientId.value !== uuid) return;            // patient switched → drop stale
    if (r?.session_id) { sessionId.value = r.session_id; saveSessionId(r.session_id); }
    if (typeof r?.pending_action !== 'undefined') pending.value = r.pending_action;
    quickReplies.value = Array.isArray(r?.quick_replies) ? r.quick_replies : [];
    captureFicha(r, !!extra._explicit);                    // form / bookmarks / episodio
    await reloadThread();
  } catch (e) {
    // The send failed: drop the optimistic echo by re-syncing with the server,
    // so the user never sees a phantom "sent" message alongside the error.
    if (currentPatientId.value === uuid) {
      error.value = e.message || String(e);
      await reloadThread();
    }
  } finally {
    if (currentPatientId.value === uuid) busy.value = false;
    await scrollEnd();
  }
}

// ── Ficha: secciones (dropdown), form inline y visor ────────────────────────
function captureFicha(r, explicit = false) {
  if (!r) return;
  // Con auto-form OFF, solo mostramos el form si fue pedido explícitamente
  // (Secciones); los forms "automáticos" (al abrir / tras guardar) se suprimen.
  if ('form' in r) botForm.value = (explicit || autoForm.value) ? (r.form || null) : null;
  if (Array.isArray(r.bookmarks)) bookmarks.value = r.bookmarks;
  if ('active_episode_id' in r) {
    activeEpisodeId.value = r.active_episode_id || null;
    currentEpisodeId.value = activeEpisodeId.value;   // abrir/enviar/nueva consulta → ver el episodio activo
  }
}
function onFormSubmit(payload) { send('', { formSubmission: payload }); }
function onQuickReply(q) { if (busy.value) return; quickReplies.value = []; send(q.send); }
function openBookmark(bm) {
  if (busy.value) return;
  showSections.value = false;
  showMenu.value = false;
  // _explicit: el form pedido en Secciones siempre se muestra (aunque auto-form esté OFF).
  send('', { formSubmission: { form_id: 'ficha_goto', data: { group: bm.id } }, _explicit: true });
}
function closeForm() { botForm.value = null; }

async function fetchEntity(id) {
  try {
    const res = await fetch(`/api/entities/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${localStorage.getItem('cepi.jwt') || ''}` } });
    if (!res.ok) return null;
    return (await res.json())?.data || null;
  } catch { return null; }
}
async function fetchEpisodes(patientId) {
  try {
    const params = new URLSearchParams({ type: 'business', entity_id: '12000000-0000-0000-0000-000000000000', 'filter[patient_id]': patientId, limit: '100' });
    const res = await fetch(`/api/entities?${params}`, { headers: { Authorization: `Bearer ${localStorage.getItem('cepi.jwt') || ''}` } });
    if (!res.ok) return [];
    const body = await res.json();
    const rows = Array.isArray(body?.data) ? body.data : [];
    rows.sort((a, b) => String(b?.data?.fecha || '').localeCompare(String(a?.data?.fecha || '')));
    return rows;
  } catch { return []; }
}
async function openFicha(episodeId = null) {
  if (!currentPatientId.value) return;
  showMenu.value = false;
  fichaEpisodes.value = []; fichaIndex.value = 0;
  const eps = await fetchEpisodes(currentPatientId.value);
  fichaEpisodes.value = eps;
  const i = eps.findIndex(e => e.id === (episodeId || activeEpisodeId.value));
  fichaIndex.value = i >= 0 ? i : 0;
  showFicha.value = true;
}
// Ficha de evolución (PAPER §28): tocar una fila abre esa ficha en el visor.
const showEvolucion = ref(false);

// ── Responder interconsulta (feedback de las dermatólogas, 2026-11-09) ──
// Estados en los que el caso espera a un especialista (igual que cepi-bot interconsulta.ts).
const ESTADOS_CON_INTERCONSULTA = ['enviada', 'en_triage', 'derivada', 'en_revisión_solicitada'];
const showResponder = ref(false);
const episodioInfo = ref(null);   // datos del episodio activo: estado, médico que envió, ficha
let infoRetryTimer = null;
async function cargarEpisodioInfo() {
  episodioInfo.value = null;
  await leerEpisodioInfo(2000);
}
// Sin datos los botones quedan grises con «Cargando…»: un fallo suelto de red los dejaba así
// hasta salir del paciente. Se reintenta mientras siga abierto (PAPER §44).
async function leerEpisodioInfo(retryMs) {
  clearTimeout(infoRetryTimer);
  const id = activeEpisodeId.value;
  if (!id) return;
  try {
    const r = await obtenerEntidad(id);
    if (activeEpisodeId.value === id) episodioInfo.value = r?.data || {};
  } catch {
    if (activeEpisodeId.value !== id || episodioInfo.value || infoUnmounted) return;
    clearTimeout(infoRetryTimer);
    infoRetryTimer = setTimeout(() => leerEpisodioInfo(Math.min(retryMs * 2, 30000)), retryMs);
  }
}
let infoUnmounted = false;
onUnmounted(() => { infoUnmounted = true; clearTimeout(infoRetryTimer); });
watch(activeEpisodeId, cargarEpisodioInfo);
// El botón está siempre; el motivo dice por qué hoy no aplica (nunca ocultes un botón).
const responderMotivo = computed(() => {
  if (!activeEpisodeId.value) return 'Elige un paciente con una consulta abierta';
  if (!episodioInfo.value) return 'Cargando el estado de la consulta…';
  const e = episodioInfo.value;
  if (e.estado === 'respondida') return 'Esta interconsulta ya fue respondida';
  if (e.estado === 'alta') return 'El paciente está de alta: si vuelve, abre una consulta nueva';
  // El responsable de turno del caso nuevo responde aunque no se haya enviado (PAPER §32).
  const esResponsable = !!props.user?.id && e.responsable_actual_id === props.user.id && e.estado !== 'cerrado';
  if (!ESTADOS_CON_INTERCONSULTA.includes(e.estado) && !esResponsable) return 'Esta consulta no tiene una interconsulta pendiente';
  const primario = e.medico_primario_id || e.medico_id;
  if (props.user?.id && primario === props.user.id) return 'Tú ingresaste este caso: lo responde el especialista responsable';
  return '';
});
// ── Prioridad clínica en la franja (PAPER §34) ──
// Se guarda en la consulta vigente por el mismo camino que el grupo g_prioridad de la
// ficha; quitarla escribe null directo (el guardado por grupo descarta un vacío).
const DEF_EPISODE = '12000000-0000-0000-0000-000000000000';
const canEditEpisodes = computed(() => {
  const perms = props.user?.permissions || [];
  return ['*:*:*:*', 'entity:edit', `entity:${DEF_EPISODE}:record:edit_all`, `entity:${DEF_EPISODE}:record:edit_own`]
    .some(p => perms.includes(p));
});
const savingPriority = ref(false);
const priorityReason = computed(() => {
  if (!activeEpisodeId.value) return 'Elige un paciente con una consulta abierta';
  if (!isActiveEpisode.value) return 'Es una consulta anterior (solo lectura): la prioridad se cambia en la vigente';
  if (!episodioInfo.value) return 'Cargando el estado de la consulta…';
  if (episodioInfo.value.estado === 'alta') return 'El paciente está de alta: si vuelve, abre una consulta nueva';
  if (busy.value) return 'Espera a que termine la respuesta en curso';
  return '';
});
async function setPriority(value) {
  const epId = activeEpisodeId.value;
  if (!epId || priorityReason.value || savingPriority.value) return;
  savingPriority.value = true;
  try {
    if (value) {
      await guardarGrupoFicha({ groupId: 'g_prioridad', data: { prioridad: value }, episodeId: epId, patientId: currentPatientId.value || null });
    } else {
      await clearEpisodePriority(epId);
    }
    if (activeEpisodeId.value === epId) episodioInfo.value = { ...(episodioInfo.value || {}), prioridad: value || null };
    emit('respondida');      // la lista se recarga: el chip muestra la prioridad nueva
  } catch (e) {
    messages.value = [...messages.value, {
      role: 'assistant', is_bot: true, episode_id: epId,
      content: `⚠️ No se pudo guardar la prioridad: ${e?.message || 'error de red'}`,
    }];
  } finally {
    savingPriority.value = false;
  }
}

// Alta (PAPER §35): siempre está el botón; gris con el motivo cuando no aplica.
const showAlta = ref(false);
const altaMotivo = computed(() => {
  if (!activeEpisodeId.value) return 'Elige un paciente con una consulta abierta';
  if (!episodioInfo.value) return 'Cargando el estado de la consulta…';
  if (episodioInfo.value.estado === 'alta') return 'Este paciente ya está de alta. Si vuelve, abre una consulta nueva';
  return '';
});
// Cerrar la consulta (PAPER §43.5). Acción explícita: sin gate.
const cerrando = ref(false);
const cerrarMotivo = computed(() => {
  if (!activeEpisodeId.value) return 'Elige un paciente con una consulta abierta';
  if (!isActiveEpisode.value) return 'Es una consulta anterior: solo se cierra la vigente';
  if (!episodioInfo.value) return 'Cargando el estado de la consulta…';
  if (episodioInfo.value.estado === 'cerrado') return 'Esta consulta ya está cerrada';
  if (episodioInfo.value.estado === 'alta') return 'El paciente está de alta: la consulta ya terminó';
  return '';
});
async function onCerrar() {
  const epId = activeEpisodeId.value;
  if (!epId || cerrarMotivo.value || cerrando.value) return;
  cerrando.value = true;
  try {
    await cerrarConsulta(epId);
    messages.value = [...messages.value, {
      role: 'assistant', is_bot: true, episode_id: epId,
      content: '🔒 Consulta cerrada. Ya no sale en la lista de pacientes; se encuentra con el filtro «Cerrada» o buscándola.',
    }];
    await Promise.all([cargarEpisodioInfo(), cargarDerivados()]);
    emit('respondida');
  } catch (e) {
    messages.value = [...messages.value, {
      role: 'assistant', is_bot: true, episode_id: epId,
      content: `⚠️ No se pudo cerrar la consulta: ${e?.message || 'error de red'}`,
    }];
  } finally {
    cerrando.value = false;
  }
}

function onAlta() {
  showAlta.value = false;
  messages.value = [...messages.value, {
    role: 'assistant', is_bot: true, episode_id: activeEpisodeId.value,
    content: '🏁 Alta registrada. Desde mañana el paciente no sale en la lista; si vuelve, abre una consulta nueva.',
  }];
  cargarEpisodioInfo();
  emit('respondida');
}
function onRespondida({ notificado }) {
  showResponder.value = false;
  messages.value = [...messages.value, {
    role: 'assistant', is_bot: true, episode_id: activeEpisodeId.value,
    content: notificado
      ? '✅ Interconsulta respondida: quedó en la ficha y en la evolución, y se avisó al médico que envió el caso.'
      : '✅ Interconsulta respondida: quedó en la ficha y en la evolución.',
  }];
  cargarEpisodioInfo();
  emit('respondida');
}
function abrirFichaDesdeEvolucion(episodeId) {
  showEvolucion.value = false;
  openFicha(episodeId);
}
function fichaStep(dir) {
  const n = fichaIndex.value + dir;
  if (n >= 0 && n < fichaEpisodes.value.length) fichaIndex.value = n;
}
async function onFichaLoad() {
  const frame = fichaFrame.value;
  if (!frame?.contentWindow?.fillFicha) return;
  let pdata = {};
  if (currentPatientId.value) { const p = await fetchEntity(currentPatientId.value); pdata = p?.data || {}; }
  const edata = fichaEpisodes.value[fichaIndex.value]?.data || {};
  const data = { ...pdata, ...edata };
  data.nombre = [pdata.nombre, pdata.apellidos].filter(Boolean).join(' ') || data.nombre;
  if (!data.edad && pdata.fecha_nac) {
    const a = edadDesde(pdata.fecha_nac);
    if (a !== null) data.edad = a;
  }
  try { frame.contentWindow.fillFicha(data); } catch { /* ficha API no lista */ }
  try {
    const cur = edata; const prev = fichaEpisodes.value[fichaIndex.value + 1]?.data; const changed = {};
    if (prev) {
      const SKIP = new Set(['id', 'fecha', 'medico_id', 'patient_id', 'estado', 'tipo', 'created_at', 'updated_at', 'ficha_num', 'examinador_nombre', 'gravedad_total', 'location']);
      const norm = v => (v === null || v === undefined || v === false || v === '') ? '' : String(v);
      for (const k of new Set([...Object.keys(cur), ...Object.keys(prev)])) {
        if (SKIP.has(k) || k.includes(':')) continue;
        if (norm(cur[k]) !== norm(prev[k])) changed[k] = prev[k];
      }
    }
    frame.contentWindow.markChanges?.(changed);
  } catch { /* diff best-effort */ }
  // Snapshot del estado cargado, para detectar ediciones sin guardar al cerrar.
  try { fichaInitial.value = JSON.stringify(frame.contentWindow.readFicha?.() || {}); } catch { fichaInitial.value = ''; }
}

// Cerrar el visor avisando si hay cambios sin guardar (el visor es editable).
function closeFicha() {
  let cur = '';
  try { cur = JSON.stringify(fichaFrame.value?.contentWindow?.readFicha?.() || {}); } catch { cur = ''; }
  if (cur && fichaInitial.value && cur !== fichaInitial.value
      && !confirm('Hay cambios sin guardar en la ficha. ¿Cerrar y descartarlos?')) return;
  showFicha.value = false;
}
function printFicha() { fichaFrame.value?.contentWindow?.print(); }
// Guardar lo editado en el visor: lee el iframe y persiste vía bot (ficha_save
// actualiza paciente + episodio). Sin esto, editar y cerrar descartaba sin aviso.
function onSaveFicha() {
  const frame = fichaFrame.value;
  if (!frame?.contentWindow?.readFicha) return;
  let data;
  try { data = frame.contentWindow.readFicha(); } catch { return; }
  const ep = fichaEpisodes.value[fichaIndex.value];
  showFicha.value = false;
  send('', { formSubmission: { form_id: 'ficha_save', episode_id: ep?.id || null, data } });
}

function onKey(ev) {
  if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); onSubmit(); }
}
function onSubmit() {
  if (dictating.value) session?.stop();     // enviar cierra el dictado en curso
  // Android compone mientras escribís (autocorrección, deslizamiento) y Vue
  // ignora los `input` con `composing=true`, así que `draft` puede ir atrasado
  // respecto de lo que se ve. El blur cierra la composición; leemos el DOM.
  const ta = taEl.value;
  if (ta) { ta.blur(); if (ta.value !== draft.value) draft.value = ta.value; }
  const t = draft.value.trim();
  let payload = t;
  if (pendingAttachment.value) {
    const a = pendingAttachment.value;
    payload = (t ? t + '\n' : '') + `[adjunto: ${a.original_name || a.filename} · ${a.id}]`;
  }
  draft.value = '';
  pendingAttachment.value = null;
  if (payload) send(payload);
}
async function onFile(ev) {
  const f = ev.target.files?.[0];
  ev.target.value = '';
  if (f) attachFile(f);
}
// Mismo camino para el botón 📎, pegar (Ctrl/Cmd+V) y soltar un archivo: un adjunto
// por mensaje, como el selector.
async function attachFile(f) {
  uploading.value = true;
  error.value = '';
  try { pendingAttachment.value = await uploadAttachment(f); }
  catch (e) { error.value = 'Subida falló: ' + (e.message || e); }
  finally { uploading.value = false; }
}
// Imágenes de un clipboardData o dataTransfer; lo que no es imagen se ignora.
function imageFiles(dt) {
  if (!dt) return [];
  let files = Array.from(dt.files || []);
  if (!files.length && dt.items) {
    files = Array.from(dt.items).filter((it) => it.kind === 'file').map((it) => it.getAsFile()).filter(Boolean);
  }
  return files.filter((f) => (f.type || '').startsWith('image/'));
}
// Una captura pegada llega como "image.png": le damos un nombre con la hora para que
// el adjunto se distinga en el hilo y en la galería.
function namePasted(f) {
  if (f.name && f.name !== 'image.png' && f.name !== 'image.jpeg') return f;
  const ext = (f.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
  return new File([f], `pegada-${stamp}.${ext}`, { type: f.type });
}
function canAttach() {
  return isActiveEpisode.value && !busy.value && !uploading.value;
}
function onPaste(ev) {
  const imgs = imageFiles(ev.clipboardData);
  if (!imgs.length) return;              // texto: el pegado normal sigue
  ev.preventDefault();
  if (!canAttach()) return;
  attachFile(namePasted(imgs[0]));
}
function onDragOver(ev) {
  if (!Array.from(ev.dataTransfer?.types || []).includes('Files')) return;
  ev.preventDefault();                   // sin esto el navegador abre la imagen
}
function onDrop(ev) {
  if (!Array.from(ev.dataTransfer?.types || []).includes('Files')) return;
  ev.preventDefault();
  const imgs = imageFiles(ev.dataTransfer);
  if (imgs.length && canAttach()) attachFile(imgs[0]);
}

function reset() {
  sessionId.value = null;
  localStorage.removeItem('cepi.session_id');
  messages.value = [];
  cargado.value = false;
  pending.value = null;
  quickReplies.value = [];
  pendingAttachment.value = null;
  error.value = '';
  currentPatientId.value = null;
  botForm.value = null;
  bookmarks.value = [];
  activeEpisodeId.value = null;
  currentEpisodeId.value = undefined;
  showSections.value = false;
}

// Botón "Nueva consulta": abre un episodio nuevo (cualquier médico). El anterior
// queda en el hilo del paciente. Reusa el comando server-side 'nuevo episodio'.
function nuevaConsulta() {
  if (busy.value) return;
  showSections.value = false;
  showMenu.value = false;
  // Es un botón: ya lo confirmó al tocarlo (el gate es para lo que el agente infiere).
  // `_explicit`: la primera pregunta de la ficha se muestra aunque «Auto» esté apagado.
  send('nuevo episodio', { explicit: true, _explicit: true });
}

// Fetch + render the patient's merged group thread. Does not toggle busy (the
// caller owns the busy/loading state across the whole open/send sequence).
async function reloadThread() {
  const uuid = currentPatientId.value;
  if (!uuid) { messages.value = []; return; }
  try {
    const r = await getPatientThread(uuid, { events: true });
    if (currentPatientId.value !== uuid) return;            // patient switched → drop
    messages.value = Array.isArray(r?.messages) ? r.messages : [];
    participantes.value = Array.isArray(r?.participants) ? r.participants : [];
    cargado.value = true;
    cargarDerivados();                                       // la barra de "derivado a…"
    await scrollEnd();                                       // al abrir/recargar, ir al último mensaje
  } catch (e) {
    if (currentPatientId.value === uuid) error.value = 'No se pudo cargar el hilo: ' + (e.message || e);
  }
}

// El hilo es de todos los que escriben sobre el paciente, y no todos escriben
// desde acá: un colega en su sesión, o el mismo médico por WhatsApp (PAPER §27.8).
// Sin esto, lo ajeno aparecía recién al mandar un mensaje propio. Se consulta
// cada pocos segundos con la pestaña a la vista y sin un envío en curso, y solo
// se repinta si de verdad cambió: no se le mueve el scroll a quien está leyendo.
const REFRESCO_HILO_MS = 5000;
function huellaDelHilo(list) {
  const u = list[list.length - 1];
  // Una evolución editada cambia su tarjeta sin sumar elementos: cuenta el texto de todas.
  const ev = list.reduce((n, m) => n + (m.kind === 'evento' ? (m.body || '').length + JSON.stringify(m.fields || []).length : 0), 0);
  return `${list.length}|${u?.ts || ''}|${(u?.content || u?.body || '').length}|${ev}`;
}
async function refrescarHilo() {
  const uuid = currentPatientId.value;
  if (!uuid || busy.value || document.hidden) return;
  try {
    const r = await getPatientThread(uuid, { events: true });
    if (currentPatientId.value !== uuid || busy.value) return;
    const nuevos = Array.isArray(r?.messages) ? r.messages : [];
    if (Array.isArray(r?.participants)) participantes.value = r.participants;
    cargado.value = true;                                   // si la primera carga falló, esta la repone
    if (huellaDelHilo(nuevos) === huellaDelHilo(messages.value)) return;
    messages.value = nuevos;
    await scrollEnd();
  } catch { /* el próximo intento lo recupera; un fallo de red no es un error del chat */ }
}
// Releer el episodio sin vaciarlo antes: la franja (prioridad, estado) no parpadea.
async function refrescarEpisodioInfo() {
  const id = activeEpisodeId.value;
  if (!id) return;
  try {
    const r = await obtenerEntidad(id);
    if (activeEpisodeId.value === id) episodioInfo.value = r?.data || {};
  } catch { /* se conserva lo que había */ }
}

// Avisos en vivo (PAPER §43.2): lo que otro hace sobre este paciente (un mensaje, la
// respuesta, «Revisado», la prioridad, una derivación) se ve al momento, sin esperar al
// sondeo. El sondeo queda de respaldo por si el stream se corta.
function idsDelPaciente() {
  return [currentPatientId.value, activeEpisodeId.value, sessionId.value, ...episodeOrder.value];
}
const refrescarEnVivo = debounce(() => {
  if (!currentPatientId.value) return;
  refrescarHilo();
  cargarDerivados();
  refrescarEpisodioInfo();
}, 300);
// Presencia (PAPER §46.4): cada 30 s se dice qué paciente tengo abierto (el servidor lo
// olvida a los 70 s) y se lee quién más lo tiene abierto. Al salir, `null`.
const participantes = ref([]);
const presencia = ref({ viewing: [], online: [] });
const PRESENCIA_MS = 30000;
let presenciaTimer = null;
let presenciaDe = null;
async function leerPresencia() {
  const uuid = currentPatientId.value;
  if (!uuid) { presencia.value = { viewing: [], online: [] }; return; }
  try {
    const r = await getPresence(uuid);
    if (currentPatientId.value === uuid) presencia.value = { viewing: r?.viewing || [], online: r?.online || [] };
  } catch { /* sin presencia no se rompe el chat */ }
}
async function anunciarPresencia() {
  const uuid = document.hidden ? null : currentPatientId.value;
  if (uuid === presenciaDe && uuid === null) return;
  presenciaDe = uuid;
  try { await reportPresence(uuid); } catch { /* el próximo intento */ }
  leerPresencia();
}
const leerPresenciaPronto = debounce(leerPresencia, 500);
watch(currentPatientId, () => { presencia.value = { viewing: [], online: [] }; participantes.value = []; anunciarPresencia(); });

let stopPollHilo = null;
let offLive = null;
function alVolverALaPestana() { if (!document.hidden) refrescarEnVivo(); anunciarPresencia(); }
onMounted(() => {
  stopPollHilo = fallbackPoll(refrescarHilo, REFRESCO_HILO_MS, 30000);
  offLive = onLiveChange((ev) => {
    if (ev?.k === 'presence') { if (ev.e && ev.e === currentPatientId.value) leerPresenciaPronto(); return; }
    if (touches(ev, idsDelPaciente())) refrescarEnVivo();
  });
  presenciaTimer = setInterval(anunciarPresencia, PRESENCIA_MS);
  document.addEventListener('visibilitychange', alVolverALaPestana);
});
onUnmounted(() => {
  stopPollHilo?.(); offLive?.(); refrescarEnVivo.cancel(); leerPresenciaPronto.cancel();
  clearInterval(presenciaTimer);
  if (presenciaDe) reportPresence(null).catch(() => {});
  document.removeEventListener('visibilitychange', alVolverALaPestana);
});

// Resume the caller's most-recent OPEN session for this patient (for writing).
// Returns its id, or null when none exists (one is then created lazily on the
// first message — so merely browsing a patient never spawns a session).
async function findMyOpenSession(uuid) {
  try {
    const r = await listBotSessions(uuid);
    const open = (r?.sessions || []).find(s => s.active_patient_id === uuid && s.estado === 'abierta');
    return open ? open.id : null;
  } catch { return null; }
}

// Driven by ChatShell: open a patient's group thread (or start a general chat).
// On open we (re)activate the patient — reusing the caller's open session if any,
// else creating one — so the bot greets and tells the user what's still pending
// in the ficha. Then we render the merged group thread.
async function openPatient(uuid, name) {
  if (!uuid) return;
  reset();
  patientName.value = name || '';
  currentPatientId.value = uuid;
  loadAutoForm();                          // estado auto-form propio de este paciente
  busy.value = true;
  // Lo guardado se pide ya, en paralelo con la activación del bot (que en producción
  // tarda): así se ve lo que hay en cuanto llega, sin esperar al saludo.
  const historial = reloadThread();
  try {
    const sid = await findMyOpenSession(uuid);
    if (currentPatientId.value !== uuid) return;            // switched mid-load → drop
    const r = await chat('activar paciente ' + uuid, sid); // server-side, no LLM
    if (currentPatientId.value !== uuid) return;
    if (r?.session_id) { sessionId.value = r.session_id; saveSessionId(r.session_id); }
    quickReplies.value = Array.isArray(r?.quick_replies) ? r.quick_replies : [];
    captureFicha(r);                                        // secciones (bookmarks) + episodio
    await historial;
    await reloadThread();
  } catch (e) {
    await historial;
    if (currentPatientId.value === uuid) error.value = e.message || String(e);
  } finally {
    if (currentPatientId.value === uuid) busy.value = false;
  }
}

function newGeneral() {
  reset();
  patientName.value = '';
  loadAutoForm();                          // chat general → su propio estado
}

// Cerrar el menú (burger) del chat al hacer click fuera del header.
function onDocClick(ev) {
  if (!showMenu.value && !showSections.value) return;
  if (iheadEl.value && !iheadEl.value.contains(ev.target)) {
    showMenu.value = false;
    showSections.value = false;
  }
}
onMounted(() => document.addEventListener('click', onDocClick));
onUnmounted(() => {
  document.removeEventListener('click', onDocClick);
  // Dejar el micrófono abierto al salir del chat es un bug de batería y de
  // privacidad, además de bloquear el recognizer para la próxima sesión.
  if (session) { session.stop(); session.dispose(); session = null; }
});
// El navegador entre episodios del paciente sigue al chat (PAPER §28.4.1).
watch(activeEpisodeId, (id) => { if (id) emit('episodio', id); });

/**
 * Otro episodio elegido en el navegador (PAPER §28.4.1): el chat muestra ya los mensajes de
 * ese episodio y el bot pasa a él en silencio (`episode_switch`, sin mensajes en el hilo).
 * Si el chat está ocupado, el cambio espera a que termine en vez de perderse.
 */
let episodioPendiente = null;
async function activarEpisodio(id) {
  if (!id || !currentPatientId.value) return;
  currentEpisodeId.value = id;
  if (id === activeEpisodeId.value) return;
  if (busy.value) { episodioPendiente = id; return; }
  await send('', { formSubmission: { form_id: 'episode_switch', data: { episode_id: id } } });
}
watch(busy, (ocupado) => {
  if (ocupado || !episodioPendiente) return;
  const id = episodioPendiente;
  episodioPendiente = null;
  activarEpisodio(id);
});

defineExpose({ openPatient, newGeneral, activarEpisodio });
</script>

<style scoped>
.ichat {
  display: flex; flex-direction: column;
  height: 100%; min-height: 0;
  background: #fff; border: 1px solid var(--border); border-radius: 12px;
  overflow: hidden;
}
.ihead {
  position: relative;
  flex-shrink: 0; padding: 8px 12px; font-weight: 700; font-size: 0.92rem;
  color: #fff; background: var(--accent-band, var(--accent)); border-bottom: 1px solid var(--border);
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
}
/* Burger de acciones — solo móvil. */
.ihead-burger {
  display: none; flex-shrink: 0;
  border: 1px solid rgba(255,255,255,.55); background: rgba(255,255,255,.15); color: #fff;
  border-radius: 8px; width: 32px; height: 30px; font-size: 1rem; line-height: 1; cursor: pointer;
}
.ihead-burger:hover { background: rgba(255,255,255,.3); }
@media (max-width: 768px) {
  .ihead-burger { display: inline-flex; align-items: center; justify-content: center; }
  /* Las acciones pasan a un menú desplegable (burger). `.ihead` para ganar
     especificidad sobre la regla base `.ihead-actions { display:flex }`. */
  .ihead .ihead-actions {
    display: none;
    position: absolute; top: calc(100% + 4px); right: 6px; z-index: 75;
    flex-direction: column; align-items: stretch; gap: 4px; flex-wrap: nowrap;
    background: #fff; border: 1px solid var(--border); border-radius: 10px;
    box-shadow: 0 12px 30px rgba(0,0,0,.28); padding: 6px; min-width: 200px; max-width: 84vw;
  }
  .ihead .ihead-actions.open { display: flex; }
  .ihead-actions .ihead-sections { display: block; width: 100%; }
  /* Botones del menú: texto oscuro sobre blanco (no la banda del header). */
  .ihead-actions.open > button,
  .ihead-actions.open .ihead-sections > button {
    color: var(--text); background: #fff; border: 1px solid var(--border);
    border-radius: 8px; text-align: left; width: 100%; padding: 8px 10px; font-weight: 600;
  }
  .ihead-actions.open button:hover:not(:disabled) { background: var(--bg); }
  .ihead-actions.open .autoform-toggle.on { background: var(--accent); color: #fff; border-color: var(--accent); }
  /* La lista de secciones se muestra inline dentro del menú (no panel flotante). */
  .ihead-actions.open .sections-panel {
    position: static; box-shadow: none; border: 0; border-top: 1px solid var(--border);
    border-radius: 0; width: auto; max-height: 40vh; margin-top: 4px; padding: 2px 0;
  }
}
.ihead-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* Botón "volver" dentro del header del chat — solo en móvil (en desktop la lista
   siempre está visible al lado). */
.ihead-back {
  display: none; flex-shrink: 0;
  border: 1px solid rgba(255,255,255,.55); background: rgba(255,255,255,.15); color: #fff;
  border-radius: 50%; width: 30px; height: 30px; font-size: 1.05rem; line-height: 1; cursor: pointer;
}
.ihead-back:hover { background: rgba(255,255,255,.3); }
@media (max-width: 768px) { .ihead-back { display: inline-flex; align-items: center; justify-content: center; } }
.autoform-toggle.on { background: rgba(255,255,255,.4); border-color: #fff; }
.ihead-actions { display: flex; gap: 6px; flex-shrink: 0; flex-wrap: wrap; justify-content: flex-end; }

/* Barra de navegación de episodios (consultas). */
.ireadonly {
  flex-shrink: 0; text-align: center; padding: 5px 10px; font-size: 0.8rem;
  background: #fef3c7; color: #92400e; border-bottom: 1px solid #fcd34d;
}
.icomposer-ro {
  flex-shrink: 0; display: flex; align-items: center; justify-content: center; gap: 12px;
  padding: 12px; border-top: 1px solid var(--border); background: var(--bg);
  color: var(--text-muted); font-size: 0.86rem;
}
.icomposer-ro button {
  border: 1px solid var(--accent); background: #fff; color: var(--accent);
  border-radius: 18px; padding: 6px 12px; font-weight: 700; font-size: 0.8rem; cursor: pointer;
}
.icomposer-ro button:hover { background: var(--accent); color: #fff; }
.ihead-actions button {
  border: 1px solid rgba(255,255,255,.55); background: rgba(255,255,255,.15); color: #fff;
  border-radius: 14px; padding: 4px 10px; font-size: 0.78rem; font-weight: 600; cursor: pointer;
  white-space: nowrap;
}
.ihead-actions button:hover:not(:disabled) { background: rgba(255,255,255,.28); }
.ihead-actions button:disabled { opacity: .5; cursor: not-allowed; }

/* Dropdown de secciones de la ficha. */
.ihead-sections { position: relative; display: inline-flex; }
.sections-panel {
  position: absolute; top: calc(100% + 6px); left: 0; z-index: 70;
  width: min(280px, 80vw); max-height: 60vh; overflow-y: auto;
  background: #fff; color: var(--text); border: 1px solid var(--border);
  border-radius: 10px; box-shadow: 0 10px 30px rgba(0,0,0,.25); padding: 4px 0;
}
.sections-panel .sections-cat { font-size: 0.68rem; font-weight: 800; text-transform: uppercase; letter-spacing: .04em; color: var(--text-muted); padding: 6px 12px 2px; }
/* qualified with .sections-panel to override .ihead-actions button (white text). */
.sections-panel .sections-item {
  width: 100%; text-align: left; border: 0; border-radius: 0; background: transparent;
  color: var(--text); white-space: normal;
  padding: 7px 12px; font-size: 0.84rem; font-weight: 500; cursor: pointer; display: flex; gap: 8px; align-items: center;
}
.sections-panel .sections-item:hover:not(:disabled) { background: var(--bg); }
.sections-panel .sections-item.done { color: var(--text-muted); }
.sections-panel .sections-item .sec-check { color: #16a34a; font-weight: 800; width: 12px; flex-shrink: 0; }
.sections-panel .sections-item:not(.done) .sec-check { color: var(--text-muted); }

/* Form inline de una sección de la ficha. */
.iform { position: relative; align-self: stretch; background: #fff; border: 1px solid var(--border); border-radius: 10px; padding: 10px; }
.iform-close { position: absolute; top: 6px; right: 8px; z-index: 2; border: 0; background: transparent; color: var(--text-muted); font-size: 1rem; cursor: pointer; }

/* Visor de ficha (iframe /ficha.html). */
.ficha-modal { position: fixed; inset: 0; z-index: 70; background: rgba(0,0,0,.5); display: flex; align-items: center; justify-content: center; padding: 16px; }
.ficha-panel { background: #fff; border-radius: 10px; overflow: hidden; width: min(840px, 96vw); height: min(96vh, 1200px); display: flex; flex-direction: column; box-shadow: 0 8px 30px rgba(0,0,0,.3); }
.ficha-head { display: flex; align-items: center; justify-content: space-between; padding: 8px 12px; border-bottom: 1px solid var(--border); font-size: 0.9rem; color: var(--text); }
.ficha-head-actions { display: flex; gap: 6px; }
.ficha-head button.fh-save { background: var(--accent); color: #fff; border-color: var(--accent); }
.ficha-head button.fh-save:hover { background: var(--accent-hover, var(--accent)); color: #fff; }
.ficha-head button { border: 1.5px solid var(--border); background: #f8fafc; color: var(--text); border-radius: 6px; padding: 4px 12px; cursor: pointer; font-weight: 600; font-size: 0.82rem; }
.ficha-head button:hover { border-color: var(--accent); color: var(--accent); }
.ficha-pager { display: flex; align-items: center; justify-content: center; gap: 14px; padding: 6px 12px; flex-shrink: 0; background: var(--bg); border-bottom: 1px solid var(--border); }
.ficha-pager button { border: 1.5px solid var(--border); background: #fff; color: var(--text); border-radius: 6px; padding: 3px 12px; cursor: pointer; font-weight: 600; font-size: 0.8rem; }
.ficha-pager button:hover:not(:disabled) { border-color: var(--accent); color: var(--accent); }
.ficha-pager button:disabled { opacity: .4; cursor: not-allowed; }
.fp-label { font-size: 0.82rem; color: var(--text-muted); font-weight: 600; }
.ficha-frame { flex: 1; width: 100%; border: 0; background: #e8e8e8; }

/* Group thread: sender label + distinct bubble for other clinicians (WhatsApp-style). */
.iturn-sender { display: block; font-size: 0.72rem; font-weight: 700; margin-bottom: 3px; opacity: .92; }
.iturn.other {
  align-self: flex-start;
  background: #f3e8ff; color: var(--text); border: 1px solid #e9d5ff;
  border-bottom-left-radius: 4px;
}
.iturn.other .iturn-sender { color: #7c3aed; }
.iturn.assistant .iturn-sender { color: #475569; }

/* Derivar picker modal. */
.derivar-modal {
  position: fixed; inset: 0; z-index: 60;
  background: rgba(0,0,0,.5); display: flex; align-items: center; justify-content: center; padding: 16px;
}
.derivar-panel {
  background: #fff; color: var(--text); border-radius: 10px;
  width: min(460px, 96vw); max-height: min(86vh, 760px);
  display: flex; flex-direction: column; overflow: hidden; box-shadow: 0 8px 30px rgba(0,0,0,.3);
}
.derivar-head {
  display: flex; align-items: center; justify-content: space-between;
  padding: 10px 14px; border-bottom: 1px solid var(--border); font-size: 0.95rem;
}
.derivar-head button {
  border: 1.5px solid var(--border); background: #f8fafc; color: var(--text);
  border-radius: 6px; padding: 4px 12px; cursor: pointer; font-weight: 600;
}
.derivar-head button:hover { border-color: var(--accent); color: var(--accent); }
.derivar-hint { margin: 10px 14px 4px; font-size: 0.82rem; color: var(--text-muted); }
.derivar-motivo {
  margin: 4px 14px 8px; width: calc(100% - 28px); box-sizing: border-box;
  padding: 8px 10px; border: 1px solid var(--border); border-radius: 7px;
  font-size: 0.88rem; background: var(--bg); color: var(--text); outline: none;
}
.derivar-motivo:focus { border-color: var(--accent); }
.derivar-resp {
  margin: 0 14px 8px; width: calc(100% - 28px); box-sizing: border-box;
  padding: 9px 10px; border: 1px solid var(--accent); border-radius: 8px;
  background: var(--accent-band, #eef6fb); color: var(--accent); font-weight: 700;
  font-size: 0.88rem; cursor: pointer; text-align: left;
}
.derivar-resp:hover:not(:disabled) { background: var(--accent); color: #fff; }
.derivar-resp:disabled { opacity: .5; cursor: not-allowed; }
.derivar-error { margin: 6px 14px; color: #c43d3d; font-size: 0.82rem; }
.iderivado {
  display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; width: 100%;
  padding: 4px 8px 4px 12px; border-bottom: 1px solid var(--border, #334155);
  background: #7c2d12; color: #fed7aa; font-size: 12px;
}
.iderivado-who {
  flex: 1; min-width: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px;
  text-align: left; padding: 2px 0; border: 0; background: none; color: inherit; font: inherit; cursor: pointer;
}
.rev-st { padding: 1px 7px; border-radius: 999px; font-weight: 700; white-space: nowrap; }
.rev-st.pend { background: rgba(249, 115, 22, .25); }
.rev-st.ok { background: rgba(34, 197, 94, .25); color: #bbf7d0; }
.iderivado-ok {
  flex-shrink: 0; padding: 4px 10px; border: 1px solid #fed7aa; border-radius: 999px;
  background: #f97316; color: #fff; font-size: 12px; font-weight: 700; cursor: pointer;
}
.iderivado-ok:disabled { background: transparent; color: #fed7aa; opacity: .55; cursor: not-allowed; }
.iderivado-ok.tomar:not(:disabled) { background: #0e7490; border-color: #a5f3fc; }
.iderivado-cerrar {
  flex-shrink: 0; padding: 4px 10px; border: 1px solid #cbd5e1; border-radius: 999px;
  background: #475569; color: #fff; font-size: 12px; font-weight: 700; cursor: pointer;
}
.iderivado-cerrar:disabled { background: transparent; color: #94a3b8; opacity: .6; cursor: not-allowed; }
.rev-label {
  flex-shrink: 0; padding: 3px 9px; border-radius: 999px; font-weight: 700; white-space: nowrap;
  background: rgba(34, 197, 94, .25); color: #bbf7d0; border: 1px solid #86efac;
}
.acargo-linea { font-weight: 700; }
.iderivado .sep { opacity: .6; }
.derivar-go {
  width: 100%; margin-top: 10px; padding: 10px; border-radius: 8px; border: 0;
  background: #6366f1; color: #fff; font-weight: 700; cursor: pointer;
}
.derivar-go:disabled { opacity: .5; cursor: not-allowed; }
.dg-pick.marcado, .dm-pick.marcado { outline: 2px solid #6366f1; }
.dm-pick.yaderivado { opacity: .6; cursor: not-allowed; }
.derivar-muted { color: var(--text-muted); font-size: 0.84rem; padding: 4px 6px; list-style: none; }
.derivar-list { list-style: none; margin: 6px 0 10px; padding: 0 8px; overflow-y: auto; }
.derivar-group { border-bottom: 1px solid var(--border); }
.dg-row { display: flex; align-items: stretch; gap: 6px; padding: 4px 0; }
.dg-pick {
  flex: 1; text-align: left; border: 1px solid var(--border); background: #f8fafc; color: var(--text);
  border-radius: 7px; padding: 8px 10px; cursor: pointer;
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
}
.dg-pick:hover { border-color: var(--accent); color: var(--accent); }
.dg-name { font-weight: 600; font-size: 0.9rem; }
.dg-kind { font-size: 0.7rem; color: var(--text-muted); text-transform: uppercase; letter-spacing: .04em; }
.dg-expand {
  border: 1px solid var(--border); background: #fff; color: var(--text);
  border-radius: 7px; padding: 0 10px; cursor: pointer; font-size: 0.8rem; white-space: nowrap;
}
.dg-expand:hover { border-color: var(--accent); color: var(--accent); }
.dg-allcount { display: flex; align-items: center; padding: 0 10px; font-size: 0.8rem; color: var(--text-muted); white-space: nowrap; }
.derivar-members { list-style: none; margin: 0 0 6px; padding: 0 0 0 14px; }
.derivar-members li { padding: 2px 0; }
.dm-pick {
  width: 100%; text-align: left; border: 1px dashed var(--border); background: transparent; color: var(--text);
  border-radius: 6px; padding: 6px 10px; cursor: pointer; font-size: 0.86rem;
  display: flex; align-items: center; gap: 8px;
}
.dm-pick:hover { border-color: var(--accent); color: var(--accent); border-style: solid; }
.dm-role { font-size: 0.68rem; color: var(--text-muted); text-transform: uppercase; }
.ifeed { flex: 1; min-height: 0; overflow-y: auto; padding: 14px; display: flex; flex-direction: column; gap: 10px; }
.iwelcome { margin: auto; max-width: 460px; text-align: center; color: var(--text-muted); font-size: 0.92rem; line-height: 1.6; }
.iturn { max-width: 82%; padding: 0.6rem 0.9rem; border-radius: var(--radius, 12px); font-size: 0.93rem; line-height: 1.5; word-break: break-word; }
.iturn.user { align-self: flex-end; background: var(--user-bg, #2596be); color: var(--user-text, #fff); border-bottom-right-radius: 4px; }
.iturn.assistant, .iturn.tool { align-self: flex-start; background: var(--bot-bg, #f1f5f9); color: var(--text); border: 1px solid var(--border); border-bottom-left-radius: 4px; }
.thinking { color: var(--text-muted); font-style: italic; }
.icarga-spin {
  display: inline-block; width: 14px; height: 14px; margin-right: 8px; vertical-align: -2px;
  border: 2px solid var(--border); border-top-color: var(--accent); border-radius: 50%;
  animation: icarga-gira .8s linear infinite;
}
@keyframes icarga-gira { to { transform: rotate(360deg); } }
.iquick { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 2px; }
.iquick-btn { border: 1.5px solid var(--accent); background: #fff; color: var(--accent); border-radius: 18px; padding: 8px 16px; font-weight: 700; font-size: 0.88rem; cursor: pointer; }
.iquick-btn:hover { background: var(--accent); color: #fff; }
.ipending { align-self: stretch; background: #fefce8; border: 2px solid #facc15; border-radius: 8px; padding: 12px; display: flex; flex-direction: column; gap: 8px; }
.ipending-summary { margin: 0; color: #422006; font-size: 0.9rem; }
.ipending-actions { display: flex; gap: 8px; }
.ipending-actions button { flex: 1; padding: 8px; border: none; border-radius: 4px; font-weight: 600; cursor: pointer; }
.ipending-actions .ok { background: #16a34a; color: #fff; }
.ipending-actions .no { background: #f1f5f9; color: #475569; border: 1px solid #cbd5e1; }
.ierror { color: #dc2626; font-size: 13px; }
.iattached { flex-shrink: 0; margin: 0; padding: 6px 14px; font-size: 13px; color: #3730a3; background: #eef2ff; border-top: 1px solid #c7d2fe; }
.iattached button { background: none; border: 0; color: #6366f1; text-decoration: underline; cursor: pointer; }
.icomposer { flex-shrink: 0; display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border-top: 1px solid var(--border); background: var(--bg); }
.icomposer-actions { display: flex; gap: 8px; align-items: center; }
/* Enviar a la derecha, adjuntar y dictar a la izquierda. */
.icomposer-actions button[type="submit"] { margin-left: auto; }
.icomposer textarea {
  /* El alto lo maneja autosize() por JS; max-height es el tope a partir del
     cual sí scrollea, para que el composer no se coma el feed. */
  flex: 1; resize: none; max-height: 40vh; min-height: 40px;
  overflow-y: auto;
  padding: 9px 12px; border: 1.5px solid var(--border); border-radius: 20px;
  font-size: 0.95rem; line-height: 1.35; font-family: inherit;
  background: #fff; color: #212121; outline: none;
}
.icomposer textarea:focus { border-color: var(--accent); }
.imic {
  flex-shrink: 0; height: 40px; padding: 0 .9rem;
  border: 1.5px solid var(--border); border-radius: 20px;
  background: #fff; color: #212121; font-size: .9rem; font-weight: 600;
  line-height: 1; cursor: pointer;
}
.imic:disabled { opacity: .55; cursor: not-allowed; }
.iauto {
  flex-shrink: 0; width: 40px; height: 40px; padding: 0;
  border: 1.5px solid var(--border); border-radius: 50%;
  background: #fff; font-size: 1rem; line-height: 1; cursor: pointer;
  filter: grayscale(1); opacity: .55;
}
.ibot {
  flex-shrink: 0; width: 40px; height: 40px; padding: 0;
  border: 1.5px solid var(--border); border-radius: 50%;
  background: #fff; font-size: 1rem; line-height: 1; cursor: pointer;
}
.ibot.off { filter: grayscale(1); opacity: .45; text-decoration: line-through; background: repeating-linear-gradient(135deg, #fff 0 6px, #f1f5f9 6px 8px); }
.iauto.on { filter: none; opacity: 1; border-color: #f59e0b; background: #fef3c7; }
.imic.on { border-color: #dc2626; background: #fee2e2; animation: imic-pulse 1.2s ease-in-out infinite; }
@keyframes imic-pulse { 50% { box-shadow: 0 0 0 6px rgba(220, 38, 38, .18); } }
@media (prefers-reduced-motion: reduce) { .imic.on { animation: none; } }
.iupload { display: flex; align-items: center; justify-content: center; width: 40px; height: 40px; flex-shrink: 0; border: 1.5px solid var(--border); border-radius: 50%; background: #fff; cursor: pointer; }
.iupload input { display: none; }
.iupload.disabled { opacity: .5; cursor: not-allowed; }
.icomposer button[type="submit"] { flex-shrink: 0; height: 40px; min-width: 78px; padding: 0 1rem; border: none; border-radius: 20px; background: var(--accent); color: #fff; font-weight: 700; cursor: pointer; }
.icomposer button[disabled] { opacity: .55; cursor: not-allowed; }
</style>
