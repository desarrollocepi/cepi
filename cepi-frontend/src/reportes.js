/**
 * Utilidades de Reportes (PAPER §41): CSV, orden del listado y escalas del gráfico.
 * Funciones puras, para poder probarlas sin montar nada.
 */

/** Separador `;`: el Excel en español abre así el CSV en columnas (la coma es decimal). */
export const CSV_SEP = ';';

function csvCell(v) {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** `columns`: [{ label, value: (row) => any }]. Devuelve el texto con BOM para Excel. */
export function toCsv(rows, columns) {
  const lines = [columns.map((c) => csvCell(c.label)).join(CSV_SEP)];
  for (const r of rows) lines.push(columns.map((c) => csvCell(c.value(r))).join(CSV_SEP));
  return '﻿' + lines.join('\r\n');
}

/** CSV del agrupado: una fila por grupo, una columna por serie (si hay) y el total. */
export function groupsCsv(groups, series, groupLabel = 'Grupo') {
  const cols = [{ label: groupLabel, value: (g) => g.label }];
  for (const s of series || []) {
    cols.push({ label: s.label, value: (g) => (g.sub || []).find((x) => x.key === s.key)?.count ?? 0 });
  }
  cols.push({ label: 'Total', value: (g) => g.count });
  return toCsv(groups, cols);
}

export function downloadCsv(filename, text) {
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function normalize(s) {
  return String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

function surname(p) {
  return normalize(p.apellidos || String(p.paciente || '').split(' ').slice(-1)[0] || '');
}

/** El mismo orden que aplica el bot (§41.4); el desempate siempre por apellido. */
export function sortPatients(rows, sort = 'apellido') {
  const bySurname = (a, b) => surname(a).localeCompare(surname(b)) || normalize(a.nombre).localeCompare(normalize(b.nombre));
  const cmp = {
    apellido: bySurname,
    nombre: (a, b) => normalize(a.nombre || a.paciente).localeCompare(normalize(b.nombre || b.paciente)) || bySurname(a, b),
    ultima: (a, b) => String(b.ultima || '').localeCompare(String(a.ultima || '')) || bySurname(a, b),
    consultas: (a, b) => (b.consultas || 0) - (a.consultas || 0) || bySurname(a, b),
    edad: (a, b) => (b.edad ?? -1) - (a.edad ?? -1) || bySurname(a, b),
  }[sort] || bySurname;
  return [...rows].sort(cmp);
}

/** Máximo "redondo" del eje y sus marcas (0, 5, 10… / 0, 50, 100…). */
export function niceScale(max, ticks = 4) {
  if (!(max > 0)) return { max: 1, ticks: [0, 1] };
  const raw = max / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) || 10 * mag;
  const top = Math.ceil(max / step) * step;
  const out = [];
  for (let v = 0; v <= top + 1e-9; v += step) out.push(Math.round(v));
  return { max: top, ticks: out };
}

/** 'YYYY-MM-DD' local, sin pasar por UTC. */
export function isoDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Rango por defecto: los últimos 12 meses hasta hoy. */
export function defaultRange(today = new Date()) {
  const from = new Date(today.getFullYear() - 1, today.getMonth(), today.getDate() + 1);
  return { from: isoDate(from), to: isoDate(today) };
}
