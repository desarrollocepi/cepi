<template>
  <!-- Selector múltiple con búsqueda: se escribe para filtrar, se eligen varias opciones,
       las elegidas quedan como chips que se quitan una a una o todas a la vez.
       Opciones fijas (`options`, filtradas aquí) o remotas (`search(q)`, con espera). -->
  <div ref="root" class="ms" :class="{ abierto: isOpen, deshabilitado: disabled }" @focusout="onFocusOut">
    <div class="ms-box" @click="focusInput">
      <span v-for="o in modelValue" :key="o.value" class="ms-chip" data-test="ms-chip" :data-value="o.value">
        <span class="ms-chip-txt">{{ o.label }}</span>
        <button type="button" class="ms-chip-x" :disabled="disabled" :aria-label="`Quitar ${o.label}`" :title="`Quitar ${o.label}`"
                data-test="ms-chip-remove" @click.stop="remove(o)">×</button>
      </span>
      <input ref="input" v-model="query" type="search" class="ms-input" role="combobox" autocomplete="off"
             :aria-label="label" :aria-expanded="isOpen ? 'true' : 'false'" :aria-controls="listId"
             :aria-activedescendant="isOpen && visible[active] ? `${listId}-${active}` : undefined"
             :placeholder="modelValue.length ? '' : placeholder" :disabled="disabled" data-test="ms-input"
             @focus="openList" @input="onInput" @keydown="onKeydown" />
    </div>
    <button type="button" class="ms-clear" :disabled="disabled || !modelValue.length"
            :title="modelValue.length ? 'Quitar todos los elegidos' : 'No hay nada elegido'"
            data-test="ms-clear" @click="clear">Quitar todos</button>
    <ul v-if="isOpen" :id="listId" class="ms-list" role="listbox" aria-multiselectable="true" data-test="ms-list">
      <li v-if="busy" class="ms-state">{{ loadingText }}</li>
      <li v-else-if="shownError" class="ms-state ms-error" data-test="ms-error">{{ shownError }}</li>
      <li v-else-if="!visible.length" class="ms-state" data-test="ms-empty">{{ emptyText }}</li>
      <template v-else>
        <li v-for="(o, i) in visible" :id="`${listId}-${i}`" :key="o.value" role="option" class="ms-opt"
            :class="{ activa: i === active, elegida: isSelected(o) }" :aria-selected="isSelected(o) ? 'true' : 'false'"
            data-test="ms-option" :data-value="o.value" @mousedown.prevent="toggle(o)" @mouseenter="active = i">
          <span class="ms-check" aria-hidden="true">{{ isSelected(o) ? '✓' : '' }}</span>
          <span class="ms-opt-txt">{{ o.label }}<small v-if="o.hint" class="ms-hint">{{ o.hint }}</small></span>
        </li>
      </template>
    </ul>
  </div>
</template>

<script setup>
import { ref, computed, watch, onBeforeUnmount } from 'vue';

const props = defineProps({
  /** Elegidos: [{ value, label, hint? }]. Guardan su etiqueta para mostrarse sin las opciones. */
  modelValue: { type: Array, default: () => [] },
  /** Opciones fijas; se filtran aquí por etiqueta y pista. */
  options: { type: Array, default: () => [] },
  /** Búsqueda remota: (q) => Promise<[{ value, label, hint? }]>. Si está, manda sobre `options`. */
  search: { type: Function, default: null },
  label: { type: String, default: '' },
  placeholder: { type: String, default: 'Buscar…' },
  loading: { type: Boolean, default: false },
  error: { type: String, default: '' },
  disabled: { type: Boolean, default: false },
  emptyText: { type: String, default: 'Sin coincidencias' },
  loadingText: { type: String, default: 'Buscando…' },
  maxOptions: { type: Number, default: 50 },
  debounceMs: { type: Number, default: 250 },
});
const emit = defineEmits(['update:modelValue']);

const listId = `ms-${Math.random().toString(36).slice(2, 10)}`;
const root = ref(null);
const input = ref(null);
const query = ref('');
const isOpen = ref(false);
const active = ref(0);
const remote = ref([]);
const searching = ref(false);
const searchError = ref('');
let timer = null;
let seq = 0;

function normalizeText(s) {
  return String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

const busy = computed(() => (props.search ? searching.value : props.loading));
const shownError = computed(() => (props.search ? searchError.value : props.error));
const visible = computed(() => {
  if (props.search) return remote.value.slice(0, props.maxOptions);
  const t = normalizeText(query.value);
  const list = t ? props.options.filter((o) => normalizeText(`${o.label} ${o.hint || ''}`).includes(t)) : props.options;
  return list.slice(0, props.maxOptions);
});
watch(visible, () => { if (active.value >= visible.value.length) active.value = 0; });

const selectedSet = computed(() => new Set(props.modelValue.map((o) => o.value)));
const isSelected = (o) => selectedSet.value.has(o.value);

async function runSearch() {
  if (!props.search) return;
  const my = ++seq;
  searching.value = true;
  searchError.value = '';
  try {
    const r = await props.search(query.value.trim());
    if (my !== seq) return;
    remote.value = Array.isArray(r) ? r : [];
  } catch (e) {
    if (my !== seq) return;
    remote.value = [];
    searchError.value = `No se pudo buscar: ${e?.message || 'sin conexión'}`;
  } finally {
    if (my === seq) searching.value = false;
  }
}

function openList() {
  if (props.disabled || isOpen.value) return;
  isOpen.value = true;
  active.value = 0;
  if (props.search) runSearch();
}
function close() { isOpen.value = false; }
function focusInput() { if (!props.disabled) input.value?.focus(); }
function onInput() {
  if (!isOpen.value) openList();
  active.value = 0;
  if (!props.search) return;
  clearTimeout(timer);
  timer = setTimeout(runSearch, props.debounceMs);
}

function toggle(o) {
  if (props.disabled) return;
  const next = isSelected(o)
    ? props.modelValue.filter((x) => x.value !== o.value)
    : [...props.modelValue, { value: o.value, label: o.label, ...(o.hint ? { hint: o.hint } : {}) }];
  emit('update:modelValue', next);
}
function remove(o) { emit('update:modelValue', props.modelValue.filter((x) => x.value !== o.value)); }
function clear() { emit('update:modelValue', []); query.value = ''; }

function onKeydown(e) {
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (!isOpen.value) return openList();
    if (visible.value.length) active.value = (active.value + 1) % visible.value.length;
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (visible.value.length) active.value = (active.value - 1 + visible.value.length) % visible.value.length;
  } else if (e.key === 'Enter') {
    // Enter elige la opción activa; nunca envía el formulario que lo contiene.
    if (isOpen.value) {
      e.preventDefault();
      const o = visible.value[active.value];
      if (o) toggle(o);
    }
  } else if (e.key === 'Escape') {
    if (isOpen.value) { e.preventDefault(); close(); }
  } else if (e.key === 'Backspace' && !query.value && props.modelValue.length) {
    remove(props.modelValue[props.modelValue.length - 1]);
  }
}
function onFocusOut(e) {
  if (root.value && e.relatedTarget && root.value.contains(e.relatedTarget)) return;
  close();
}

onBeforeUnmount(() => clearTimeout(timer));
</script>

<style scoped>
.ms { position: relative; display: flex; align-items: flex-start; gap: 6px; }
.ms-box {
  display: flex; flex: 1; flex-wrap: wrap; align-items: center; gap: 4px; min-width: 0; min-height: 34px;
  box-sizing: border-box; padding: 3px 6px; background: var(--bot-bg, #fff); border: 1px solid var(--border); border-radius: 8px; cursor: text;
}
.ms.abierto .ms-box { border-color: var(--accent); }
.ms.deshabilitado .ms-box { opacity: .6; cursor: not-allowed; }
.ms-box input.ms-input {
  flex: 1 1 80px; width: auto; min-width: 80px; padding: 4px 2px; font-size: 14px; color: var(--text);
  background: transparent; border: 0; border-radius: 0; outline: none;
}
.ms-chip {
  display: inline-flex; align-items: center; gap: 2px; max-width: 100%; padding: 2px 4px 2px 8px; font-size: 13px;
  color: var(--text); background: var(--bg); border: 1px solid var(--border); border-radius: 999px;
}
.ms-chip-txt { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ms-chip-x { padding: 0 4px; font-size: 15px; line-height: 1; color: var(--text-muted); background: none; border: 0; cursor: pointer; }
.ms-chip-x:disabled { cursor: not-allowed; }
.ms-clear {
  flex: 0 0 auto; padding: 7px 8px; font-size: 12px; color: var(--text); background: var(--bg);
  border: 1px solid var(--border); border-radius: 8px; cursor: pointer;
}
.ms-clear:disabled { opacity: .5; cursor: not-allowed; }
.ms-list {
  position: absolute; top: calc(100% + 2px); left: 0; right: 0; z-index: 20; max-height: 260px; overflow-y: auto;
  margin: 0; padding: 4px 0; list-style: none; background: var(--bot-bg, #fff); border: 1px solid var(--border);
  border-radius: 8px; box-shadow: 0 6px 18px rgba(0, 0, 0, .12);
}
.ms-opt { display: flex; align-items: baseline; gap: 6px; padding: 6px 10px; font-size: 14px; color: var(--text); cursor: pointer; }
.ms-opt.activa { background: var(--bg); }
.ms-opt.elegida { font-weight: 600; }
.ms-check { flex: 0 0 14px; color: var(--accent); }
.ms-opt-txt { display: flex; flex-direction: column; min-width: 0; }
.ms-hint { font-size: 12px; font-weight: 400; color: var(--text-muted); }
.ms-state { padding: 8px 10px; font-size: 13px; color: var(--text-muted); }
.ms-error { color: #b91c1c; }
</style>
