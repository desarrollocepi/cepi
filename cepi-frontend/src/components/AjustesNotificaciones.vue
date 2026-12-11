<template>
  <section class="avisos">
    <header class="avisos-head">
      <h2>Notificaciones</h2>
      <p class="avisos-sub">
        Algunas te llegan siempre: cuando el caso te nombra (te lo derivan, lo enviaste, eres el
        responsable). Además puedes elegir enterarte de lo demás, de tus pacientes o de toda la
        organización.
      </p>
    </header>

    <p v-if="cargando" class="avisos-muted">Cargando…</p>
    <p v-else-if="error" class="avisos-error">
      {{ error }} <button type="button" @click="cargar">Reintentar</button>
    </p>
    <p v-else-if="!orgId" class="avisos-muted">
      Elige una organización arriba: los avisos se configuran para cada una.
    </p>

    <ul v-else class="avisos-lista">
      <li v-for="e in eventos" :key="e.event" class="aviso" :data-event="e.event">
        <div class="aviso-txt">
          <strong>{{ e.label }}</strong>
          <span v-if="e.always" class="aviso-oblig" data-test="siempre">🔒 {{ e.always_reason }}</span>
          <span v-else-if="e.mandatory_reason" class="aviso-oblig">{{ e.mandatory_reason }}</span>
          <span v-else class="aviso-oblig">Solo si te suscribes.</span>
        </div>
        <div class="aviso-ctl">
          <label class="aviso-switch" :title="tituloSwitch(e)">
            <input
              type="checkbox" data-test="suscribir"
              :checked="e.always || e.subscribed" :disabled="e.always || !e.subscribable || !!guardando[e.event]"
              @change="alternar(e, $event.target.checked)"
            />
            <span>{{ e.always ? 'Siempre' : (e.subscribed ? 'Suscrito' : 'Suscribirme') }}</span>
          </label>
          <select
            class="aviso-scope" data-test="alcance" :value="e.scope || alcancePorDefecto"
            :disabled="e.always || !e.subscribed || !!guardando[e.event]"
            :title="e.subscribed ? 'De quiénes te llega' : 'Suscríbete para elegir de quiénes te llega'"
            @change="cambiarAlcance(e, $event.target.value)"
          >
            <option v-for="s in alcances" :key="s.scope" :value="s.scope">{{ s.label }}</option>
          </select>
        </div>
        <p v-if="fallo[e.event]" class="avisos-error">{{ fallo[e.event] }}</p>
      </li>
    </ul>
  </section>
</template>

<script setup>
// Configuración de avisos (PAPER §43.3): los obligatorios se ven grises con el motivo; los
// demás, con su interruptor y de quiénes (mis pacientes / toda la organización).
import { ref, reactive, computed, onMounted } from 'vue';
import { getNotificationSettings, setNotificationSubscription } from '../api.js';

const cargando = ref(true);
const error = ref('');
const orgId = ref(null);
const eventos = ref([]);
const alcances = ref([]);
const guardando = reactive({});
const fallo = reactive({});
const alcancePorDefecto = computed(() => (alcances.value.some((s) => s.scope === 'mis_pacientes') ? 'mis_pacientes' : alcances.value[0]?.scope || ''));

function tituloSwitch(e) {
  if (e.always) return e.always_reason;
  if (!e.subscribable) return 'A este aviso no se puede suscribir';
  return e.subscribed ? 'Dejar de recibirlo cuando no te nombra' : 'Recibirlo aunque no te nombre';
}

async function cargar() {
  cargando.value = true;
  error.value = '';
  try {
    const r = await getNotificationSettings();
    orgId.value = r?.org_id || null;
    eventos.value = Array.isArray(r?.events) ? r.events : [];
    alcances.value = Array.isArray(r?.scopes) ? r.scopes : [];
  } catch (e) {
    error.value = `No se pudo leer la configuración: ${e?.message || 'error de red'}`;
  } finally {
    cargando.value = false;
  }
}

async function guardar(e, subscribed, scope) {
  guardando[e.event] = true;
  fallo[e.event] = '';
  try {
    const r = await setNotificationSubscription(e.event, { subscribed, scope });
    e.subscribed = !!r?.subscribed;
    e.scope = r?.scope || null;
  } catch (err) {
    fallo[e.event] = `No se guardó: ${err?.message || 'error de red'}`;
  } finally {
    guardando[e.event] = false;
  }
}
function alternar(e, on) { return guardar(e, on, e.scope || alcancePorDefecto.value); }
function cambiarAlcance(e, scope) { return guardar(e, true, scope); }

onMounted(cargar);
</script>

<style scoped>
.avisos { max-width: 720px; margin: 0 auto; padding: 16px; }
.avisos-head h2 { margin: 0 0 6px; }
.avisos-sub { margin: 0 0 14px; color: #475569; font-size: 14px; }
.avisos-muted { color: #64748b; }
.avisos-error { color: #b91c1c; font-size: 13px; margin: 4px 0 0; }
.avisos-lista { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.aviso { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 10px 12px; border: 1px solid #e2e8f0; border-radius: 10px; background: #fff; }
.aviso-txt { flex: 1 1 260px; display: flex; flex-direction: column; gap: 2px; }
.aviso-oblig { font-size: 12px; color: #64748b; }
.aviso-ctl { display: flex; align-items: center; gap: 8px; }
.aviso-switch { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; cursor: pointer; }
.aviso-switch input:disabled + span { color: #94a3b8; }
.aviso-scope { font-size: 13px; padding: 4px 6px; border-radius: 6px; border: 1px solid #cbd5e1; }
.aviso-scope:disabled { color: #94a3b8; background: #f8fafc; }
.aviso .avisos-error { flex-basis: 100%; }
</style>
