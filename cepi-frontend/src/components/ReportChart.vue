<template>
  <!-- Gráfico de Reportes (PAPER §41.3): SVG propio, sin dependencias. Barras horizontales
       para categorías, columnas para meses; con series, apiladas. Siempre con su tabla. -->
  <figure class="rc" ref="rootEl">
    <figcaption class="rc-head">
      <span class="rc-title" :id="titleId">{{ title }}</span>
      <button type="button" class="rc-toggle" data-test="toggle-tabla" :aria-pressed="showTable ? 'true' : 'false'"
              @click="showTable = !showTable">{{ showTable ? '📊 Ver gráfico' : '▦ Ver tabla' }}</button>
    </figcaption>

    <ul v-if="stacked" class="rc-legend" data-test="leyenda">
      <li v-for="(s, i) in series" :key="s.key"><span class="rc-swatch" :style="{ background: colorOf(s.key, i) }" />{{ s.label }}</li>
    </ul>

    <table v-if="showTable" class="rc-table" data-test="tabla">
      <thead>
        <tr>
          <th scope="col">{{ groupLabel }}</th>
          <th v-for="s in (stacked ? series : [])" :key="s.key" scope="col" class="num">{{ s.label }}</th>
          <th scope="col" class="num">{{ unitLabel }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="g in groups" :key="g.key">
          <th scope="row">{{ g.label }}</th>
          <td v-for="s in (stacked ? series : [])" :key="s.key" class="num">{{ subCount(g, s.key) }}</td>
          <td class="num">{{ fmt(g.count) }}</td>
        </tr>
      </tbody>
    </table>

    <div v-else class="rc-scroll" @mouseleave="tip = null">
      <!-- Barras horizontales: nombre arriba, barra debajo, valor en la punta. -->
      <svg v-if="kind === 'bars'" class="rc-svg" :width="width" :height="barsHeight" role="group" :aria-labelledby="titleId" data-test="svg-barras">
        <g v-for="(g, gi) in groups" :key="g.key" class="rc-mark" tabindex="0" role="img"
           :aria-label="ariaOf(g)" :data-group="g.key"
           @mouseenter="showTip(g, 8, gi * ROW + LABEL_H)" @focus="showTip(g, 8, gi * ROW + LABEL_H)" @blur="tip = null">
          <title>{{ ariaOf(g) }}</title>
          <rect class="rc-hit" x="0" :y="gi * ROW" :width="width" :height="ROW" />
          <text class="rc-label" x="0" :y="gi * ROW + 12">{{ clip(g.label, labelChars) }}</text>
          <path v-for="seg in barSegments(g)" :key="seg.key" :d="seg.d" :fill="seg.color" class="rc-bar" />
          <text class="rc-value" :x="barLength(g.count) + 6" :y="gi * ROW + LABEL_H + BAR_H - 3">{{ fmt(g.count) }}</text>
        </g>
      </svg>

      <!-- Columnas: el tiempo en el eje horizontal. -->
      <svg v-else class="rc-svg" :width="colsWidth" :height="COL_PLOT + COL_AXIS + COL_TOP" role="group" :aria-labelledby="titleId" data-test="svg-columnas">
        <g class="rc-grid">
          <g v-for="t in scale.ticks" :key="t">
            <line :x1="AXIS_W" :x2="colsWidth" :y1="yOf(t)" :y2="yOf(t)" :class="t === 0 ? 'rc-baseline' : 'rc-gridline'" />
            <text class="rc-tick" :x="AXIS_W - 6" :y="yOf(t) + 4" text-anchor="end">{{ fmt(t) }}</text>
          </g>
        </g>
        <g v-for="(g, gi) in groups" :key="g.key" class="rc-mark" tabindex="0" role="img"
           :aria-label="ariaOf(g)" :data-group="g.key"
           @mouseenter="showTip(g, colX(gi), yOf(g.count))" @focus="showTip(g, colX(gi), yOf(g.count))" @blur="tip = null">
          <title>{{ ariaOf(g) }}</title>
          <rect class="rc-hit" :x="AXIS_W + gi * slot" :y="COL_TOP" :width="slot" :height="COL_PLOT" />
          <path v-for="seg in colSegments(g, gi)" :key="seg.key" :d="seg.d" :fill="seg.color" class="rc-bar" />
          <text v-if="groups.length <= 12 && g.count > 0" class="rc-value" :x="colX(gi)" :y="yOf(g.count) - 5" text-anchor="middle">{{ fmt(g.count) }}</text>
          <text v-if="gi % labelEvery === 0" class="rc-tick" :x="colX(gi)" :y="COL_TOP + COL_PLOT + 16" text-anchor="middle">{{ shortLabel(g.label) }}</text>
        </g>
      </svg>

      <div v-if="tip" class="rc-tip" :style="{ left: `${tip.x}px`, top: `${tip.y}px` }" role="presentation">
        <strong>{{ fmt(tip.count) }}</strong> {{ unitLabel.toLowerCase() }}<br />
        <span>{{ tip.label }}</span>
        <ul v-if="tip.sub && tip.sub.length" class="rc-tip-sub">
          <li v-for="s in tip.sub" :key="s.key"><span class="rc-key" :style="{ background: s.color }" /><strong>{{ fmt(s.count) }}</strong> {{ s.label }}</li>
        </ul>
      </div>
    </div>
  </figure>
</template>

<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import { niceScale } from '../reportes.js';

const props = defineProps({
  groups: { type: Array, required: true },
  series: { type: Array, default: () => [] },
  unit: { type: String, default: 'consultas' },
  kind: { type: String, default: 'bars' }, // 'bars' | 'columns'
  title: { type: String, default: '' },
  groupLabel: { type: String, default: 'Grupo' },
});

// Paleta categórica validada (skill dataviz, 7 ranuras, claro y oscuro). El color sigue
// a la clave de la serie, nunca a su posición en un grupo; «Otros» y «Sin dato» en gris.
const SLOTS = 7;
const ROW = 42; const LABEL_H = 18; const BAR_H = 16;
const COL_PLOT = 180; const COL_AXIS = 26; const COL_TOP = 18; const AXIS_W = 36;

const rootEl = ref(null);
const width = ref(320);
const showTable = ref(false);
const tip = ref(null);
const titleId = `rc-${Math.random().toString(36).slice(2, 9)}`;

let observer = null;
onMounted(() => {
  // clientWidth incluye el padding de la tarjeta: sin restarlo, el SVG desborda y sale
  // una barra de scroll horizontal debajo del gráfico.
  const measure = () => {
    const el = rootEl.value;
    if (!el?.clientWidth) return;
    const cs = typeof getComputedStyle === 'function' ? getComputedStyle(el) : null;
    const pad = cs ? (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0) : 0;
    width.value = Math.max(280, el.clientWidth - pad);
  };
  measure();
  if (typeof ResizeObserver !== 'undefined' && rootEl.value) {
    observer = new ResizeObserver(measure);
    observer.observe(rootEl.value);
  }
});
onBeforeUnmount(() => observer?.disconnect());

const stacked = computed(() => props.series.length > 0);
const unitLabel = computed(() => (props.unit === 'pacientes' ? 'Pacientes' : 'Consultas'));
const maxCount = computed(() => Math.max(0, ...props.groups.map((g) => g.count)));
const fmt = (n) => Number(n || 0).toLocaleString('es-EC');

function colorOf(key, index) {
  if (key === '__otros') return 'var(--rc-otros)';
  if (key === '') return 'var(--rc-sindato)';
  return `var(--rc-s${(index % SLOTS) + 1})`;
}
const seriesIndex = computed(() => new Map(props.series.map((s, i) => [s.key, i])));
function subCount(g, key) { return fmt((g.sub || []).find((x) => x.key === key)?.count ?? 0); }
function ariaOf(g) {
  const parts = (g.sub || []).map((s) => `${s.label}: ${fmt(s.count)}`);
  return `${g.label}: ${fmt(g.count)} ${unitLabel.value.toLowerCase()}${parts.length ? ` (${parts.join(', ')})` : ''}`;
}
function showTip(g, x, y) {
  tip.value = {
    x: Math.min(x, width.value - 180), y: Math.max(0, y - 8), label: g.label, count: g.count,
    sub: (g.sub || []).map((s) => ({ ...s, color: colorOf(s.key, seriesIndex.value.get(s.key) ?? 0) })),
  };
}
const labelChars = computed(() => Math.max(16, Math.floor(width.value / 7)));
function clip(s, n) { return s.length > n ? `${s.slice(0, n - 1)}…` : s; }

/** Trazo de una barra: esquinas de 4px en la punta, cuadrada en la base. */
function roundedRight(x, y, w, h, r = 4) {
  const rr = Math.min(r, w / 2, h / 2);
  return `M${x},${y}h${w - rr}a${rr},${rr} 0 0 1 ${rr},${rr}v${h - 2 * rr}a${rr},${rr} 0 0 1 -${rr},${rr}h-${w - rr}z`;
}
function roundedTop(x, y, w, h, r = 4) {
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h}v-${h - rr}a${rr},${rr} 0 0 1 ${rr},-${rr}h${w - 2 * rr}a${rr},${rr} 0 0 1 ${rr},${rr}v${h - rr}z`;
}
const rect = (x, y, w, h) => `M${x},${y}h${w}v${h}h-${w}z`;

// Barras: el 82% del ancho como máximo, el resto para el valor en la punta.
const barsHeight = computed(() => props.groups.length * ROW);
function barLength(count) { return maxCount.value ? (count / maxCount.value) * width.value * 0.82 : 0; }

/** Segmentos de una barra: una sola, o apilada con 2px de separación. */
function segmentsOf(g) {
  if (!stacked.value) return [{ key: 'all', count: g.count, color: 'var(--rc-s1)' }];
  return (g.sub || []).filter((s) => s.count > 0)
    .map((s) => ({ key: s.key, count: s.count, color: colorOf(s.key, seriesIndex.value.get(s.key) ?? 0) }));
}
function barSegments(g) {
  const gi = props.groups.indexOf(g);
  const y = gi * ROW + LABEL_H;
  const total = barLength(g.count);
  const segs = segmentsOf(g);
  const sum = segs.reduce((a, s) => a + s.count, 0) || 1;
  let x = 0;
  return segs.map((s, i) => {
    const last = i === segs.length - 1;
    const full = (s.count / sum) * total;
    const w = Math.max(0, last ? full : full - 2);
    const d = last ? roundedRight(x, y, Math.max(w, 1), BAR_H) : rect(x, y, w, BAR_H);
    x += full;
    return { key: s.key, d, color: s.color };
  });
}

// Columnas
const scale = computed(() => niceScale(maxCount.value));
const slot = computed(() => Math.max(28, (width.value - AXIS_W) / Math.max(1, props.groups.length)));
const colsWidth = computed(() => AXIS_W + slot.value * props.groups.length);
const colW = computed(() => Math.min(24, slot.value * 0.6));
const labelEvery = computed(() => Math.max(1, Math.ceil(40 / slot.value)));
function yOf(v) { return COL_TOP + COL_PLOT - (v / scale.value.max) * COL_PLOT; }
function colX(gi) { return AXIS_W + gi * slot.value + slot.value / 2; }
function colSegments(g, gi) {
  const x = colX(gi) - colW.value / 2;
  const segs = segmentsOf(g);
  let base = COL_TOP + COL_PLOT;
  return segs.map((s, i) => {
    const last = i === segs.length - 1;
    const full = (s.count / scale.value.max) * COL_PLOT;
    const h = Math.max(0, last ? full : full - 2);
    const top = base - h;
    const d = last ? roundedTop(x, top, colW.value, Math.max(h, 1)) : rect(x, top, colW.value, h);
    base -= full;
    return { key: s.key, d, color: s.color };
  });
}
/** «nov 2026» → «nov» salvo enero (y la primera), que llevan el año. */
function shortLabel(label) {
  const [m, y] = String(label).split(' ');
  return y && (m === 'ene' || label === props.groups[0]?.label) ? `${m} ${y.slice(2)}` : m;
}
</script>

<style scoped>
.rc {
  --rc-s1: #257de0; --rc-s2: #f47230; --rc-s3: #00b894; --rc-s4: #f2a600;
  --rc-s5: #ee7fac; --rc-s6: #008a17; --rc-s7: #6a4ce2;
  --rc-otros: #8a94a3; --rc-sindato: #c9d1db;
  --rc-grid: #e7e7e7; --rc-axis: #c2c2c2; --rc-ink: var(--text); --rc-ink2: var(--text-muted); --rc-surface: var(--bot-bg, #fff);
  position: relative; margin: 0; padding: 10px 12px 12px; background: var(--rc-surface);
  border: 1px solid var(--border); border-radius: 12px;
}
:global(html[data-theme="dark"]) .rc {
  --rc-s1: #338ced; --rc-s2: #e76624; --rc-s3: #00a888; --rc-s4: #d28e05;
  --rc-s5: #e24d8b; --rc-s6: #0aac23; --rc-s7: #9887ef;
  --rc-otros: #6b7280; --rc-sindato: #475569; --rc-grid: #303030; --rc-axis: #474747;
}
.rc-head { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
.rc-title { flex: 1; font-size: 14px; font-weight: 700; color: var(--rc-ink); }
.rc-toggle { padding: 4px 10px; font-size: 13px; color: var(--text); background: var(--bg); border: 1px solid var(--border); border-radius: 8px; cursor: pointer; }
.rc-legend { display: flex; flex-wrap: wrap; gap: 4px 12px; margin: 0 0 8px; padding: 0; list-style: none; font-size: 12px; color: var(--rc-ink2); }
.rc-legend li { display: inline-flex; align-items: center; gap: 5px; }
.rc-swatch { width: 10px; height: 10px; border-radius: 3px; }
.rc-scroll { position: relative; overflow-x: auto; }
.rc-svg { display: block; overflow: visible; font-family: inherit; }
.rc-hit { fill: transparent; }
.rc-mark:focus { outline: none; }
.rc-mark:focus .rc-hit, .rc-mark:hover .rc-hit { fill: var(--bg); }
.rc-label { font-size: 12px; fill: var(--rc-ink); }
.rc-value { font-size: 12px; font-weight: 600; fill: var(--rc-ink); font-variant-numeric: tabular-nums; }
.rc-tick { font-size: 11px; fill: var(--rc-ink2); font-variant-numeric: tabular-nums; }
.rc-gridline { stroke: var(--rc-grid); stroke-width: 1; }
.rc-baseline { stroke: var(--rc-axis); stroke-width: 1; }
.rc-tip {
  position: absolute; z-index: 2; min-width: 120px; max-width: 220px; padding: 6px 8px; font-size: 12px; line-height: 1.35;
  color: var(--rc-ink); background: var(--rc-surface); border: 1px solid var(--border); border-radius: 8px;
  box-shadow: 0 4px 14px rgb(0 0 0 / 12%); pointer-events: none; transform: translateY(-100%);
}
.rc-tip-sub { margin: 4px 0 0; padding: 0; list-style: none; }
.rc-tip-sub li { display: flex; align-items: center; gap: 5px; }
.rc-key { display: inline-block; width: 10px; height: 2px; border-radius: 1px; }
.rc-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.rc-table th, .rc-table td { padding: 5px 6px; text-align: left; border-bottom: 1px solid var(--border); }
.rc-table thead th { font-size: 12px; color: var(--rc-ink2); }
.rc-table .num { text-align: right; font-variant-numeric: tabular-nums; }
@media (forced-colors: active) { .rc-bar { fill: CanvasText; } }
</style>
