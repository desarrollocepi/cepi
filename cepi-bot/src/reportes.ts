/**
 * Reportes (PAPER §41): consultas filtradas por fecha, diagnóstico, paciente y datos
 * demográficos, agrupadas por una o dos dimensiones; y el listado de pacientes (§41.4).
 *
 * Todo sale de `GET /api/entities` con el JWT del caller: el alcance por organización y la
 * redacción de PII los pone TodoERP. Los filtros del episodio van al ERP; los del paciente
 * (sexo, edad, ciudad, etnia) se aplican acá, porque el ERP no filtra un registro por un
 * campo de otro. Sin N+1: páginas de episodios, pacientes y médicos por lotes de ids.
 */
import type { ErpClient } from './erp.js';
import { EPISODE_ENTITY_ID, PATIENT_ENTITY_ID, nombreCompleto } from './galeria.js';

const USER_ENTITY_ID = 'e1000000-0000-0000-0000-000000000000';

/** Tope de consultas leídas del ERP por reporte (las más recientes). */
export const READ_CAP = 5000;
/** El listado de pacientes recorre más historia: un paciente puede tener una sola visita vieja. */
export const READ_CAP_PATIENTS = 20000;
export const PAGE_SIZE = 1000;
export const ID_BATCH = 200;
export const PATIENT_MATCH_CAP = 200;
export const ROWS_LIMIT = 200;
export const MAX_GROUPS = 15;
export const MAX_SERIES = 7;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const REDACTED = '<REDACTED>';

export const DIMENSIONS = [
  'diagnostico', 'capitulo', 'sexo', 'edad', 'mes', 'medico',
  'origen', 'estado', 'prioridad', 'ciudad', 'etnia',
] as const;
export type Dimension = typeof DIMENSIONS[number];
export type Unit = 'consultas' | 'pacientes';
export type PatientSort = 'apellido' | 'nombre' | 'ultima' | 'consultas' | 'edad';
export const PATIENT_SORTS: PatientSort[] = ['apellido', 'nombre', 'ultima', 'consultas', 'edad'];

export interface ReportOptions {
  mode: 'groups' | 'patients';
  from?: string;
  to?: string;
  diagnostico?: string;
  paciente?: string;
  /** Pacientes elegidos en el selector múltiple: el episodio es de cualquiera de ellos. */
  patientIds?: string[];
  estado?: string;
  prioridad?: string;
  origen?: 'drpro' | 'cepi';
  medico?: string;
  /** Médicos elegidos (user ids de la org): el episodio es de cualquiera de ellos. */
  doctorIds?: string[];
  /** Diagnósticos elegidos de la lista de los que existen (`diagnosisKey`): cualquiera de ellos. */
  diagnosisKeys?: string[];
  sexo?: 'F' | 'M' | 'Otro';
  edadMin?: number;
  edadMax?: number;
  ciudad?: string;
  /** Ciudades elegidas de la lista de las que existen (texto normalizado): cualquiera de ellas. */
  cityKeys?: string[];
  etnia?: string;
  groupBy: Dimension;
  thenBy?: Dimension;
  unit: Unit;
  sort: PatientSort;
  /** 'YYYY-MM-DD' de hoy, para la edad del listado. Inyectable en tests. */
  today?: string;
}

export interface Bucket { key: string; label: string; count: number }
export interface Group extends Bucket { sub?: Bucket[] }

export interface ReportRow {
  episode_id: string;
  patient_id: string | null;
  paciente: string | null;
  cedula: string | null;
  fecha: string | null;
  diagnostico: string | null;
  codigo_cie10: string | null;
  sexo: string | null;
  edad: number | null;
  medico: string | null;
  prioridad: string;
  /** PAPER §43.6: el Dg que tenía el primario y el que respondió el especialista. */
  diagnostico_primario: string | null;
  diagnostico_especialista: string | null;
}

export interface PatientRow {
  patient_id: string;
  apellidos: string | null;
  nombre: string | null;
  paciente: string | null;
  cedula: string | null;
  sexo: string | null;
  edad: number | null;
  celular: string | null;
  consultas: number;
  primera: string | null;
  ultima: string | null;
  ultimo_diagnostico: string | null;
  ultimo_medico: string | null;
}

// ── helpers de lectura ─────────────────────────────────────────────────────────

function campo(fila: any, clave: string): any {
  const v = fila?.[clave];
  if (v !== undefined && v !== null) return v;
  return fila?.data?.[clave] ?? null;
}
/** Texto o null. Un valor redactado por el ERP cuenta como sin dato. */
function texto(v: any): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === '' || s === REDACTED ? null : s;
}
function soloFecha(v: any): string | null {
  const s = texto(v);
  const m = s ? /^(\d{4}-\d{2}-\d{2})/.exec(s) : null;
  return m ? m[1] : null;
}
/** Minúsculas, sin tildes ni espacios de más: para comparar y agrupar texto libre. */
export function normalize(s: any): string {
  return String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();
}
function capitalize(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/** El código CIE-10 con que empieza un texto («L40.0 — Psoriasis» → «L40.0»), o null. */
export function extractIcdCode(s: any): string | null {
  const m = /^\s*([A-Za-z]\d{2}(?:\.\d{1,2})?)\b/.exec(String(s ?? ''));
  return m ? m[1].toUpperCase() : null;
}

/** Código CIE-10 del episodio: la columna, o el código con que empieza el diagnóstico. */
function episodeIcd(e: any): string | null {
  return extractIcdCode(texto(campo(e, 'codigo_cie10'))) || extractIcdCode(texto(campo(e, 'diagnostico')));
}

const CHAPTERS: Array<[string, string, string, string]> = [
  // [desde, hasta, capítulo, nombre]
  ['A00', 'B99', 'I', 'Infecciosas y parasitarias'],
  ['C00', 'D48', 'II', 'Neoplasias'],
  ['D50', 'D89', 'III', 'Sangre e inmunidad'],
  ['E00', 'E90', 'IV', 'Endocrinas y metabólicas'],
  ['F00', 'F99', 'V', 'Trastornos mentales'],
  ['G00', 'G99', 'VI', 'Sistema nervioso'],
  ['H00', 'H59', 'VII', 'Ojo y anexos'],
  ['H60', 'H95', 'VIII', 'Oído'],
  ['I00', 'I99', 'IX', 'Circulatorio'],
  ['J00', 'J99', 'X', 'Respiratorio'],
  ['K00', 'K93', 'XI', 'Digestivo'],
  ['L00', 'L99', 'XII', 'Piel y tejido subcutáneo'],
  ['M00', 'M99', 'XIII', 'Osteomuscular'],
  ['N00', 'N99', 'XIV', 'Genitourinario'],
  ['O00', 'O99', 'XV', 'Embarazo y parto'],
  ['P00', 'P96', 'XVI', 'Perinatal'],
  ['Q00', 'Q99', 'XVII', 'Malformaciones congénitas'],
  ['R00', 'R99', 'XVIII', 'Síntomas y hallazgos anormales'],
  ['S00', 'T98', 'XIX', 'Traumatismos y envenenamientos'],
  ['U00', 'U99', 'XXII', 'Códigos especiales'],
  ['V01', 'Y98', 'XX', 'Causas externas'],
  ['Z00', 'Z99', 'XXI', 'Factores que influyen en la salud'],
];

/** Capítulo CIE-10 de un código («L40.0» → XII · Piel…), o null. */
export function icdChapter(code: string | null): { key: string; label: string } | null {
  if (!code) return null;
  const c3 = code.slice(0, 3).toUpperCase();
  for (const [a, b, rom, name] of CHAPTERS) {
    if (c3 >= a && c3 <= b) return { key: rom, label: `${rom} · ${name} (${a}–${b})` };
  }
  return null;
}

/** Años cumplidos a una fecha, leyendo las partes (sin pasar por zonas horarias). */
export function ageAt(birth: string | null, at: string | null): number | null {
  const b = birth ? /^(\d{4})-(\d{2})-(\d{2})/.exec(birth) : null;
  const d = at ? /^(\d{4})-(\d{2})-(\d{2})/.exec(at) : null;
  if (!b || !d) return null;
  let age = Number(d[1]) - Number(b[1]);
  if (Number(d[2]) < Number(b[2]) || (d[2] === b[2] && Number(d[3]) < Number(b[3]))) age--;
  return age >= 0 && age < 150 ? age : null;
}

export const AGE_BUCKETS: Array<{ key: string; min: number; max: number }> = [
  { key: '0-11', min: 0, max: 11 },
  { key: '12-17', min: 12, max: 17 },
  { key: '18-29', min: 18, max: 29 },
  { key: '30-44', min: 30, max: 44 },
  { key: '45-59', min: 45, max: 59 },
  { key: '60+', min: 60, max: 200 },
];
export function ageBucket(age: number | null): string {
  if (age === null || age === undefined || !Number.isFinite(age)) return '';
  return AGE_BUCKETS.find((b) => age >= b.min && age <= b.max)?.key || '';
}
function ageBucketLabel(key: string): string {
  return key === '60+' ? '60 y más' : `${key.replace('-', '–')} años`;
}

export function normalizeSex(v: any): 'F' | 'M' | 'Otro' | null {
  const s = texto(v);
  if (!s) return null;
  if (/^f/i.test(s)) return 'F';
  if (/^m/i.test(s)) return 'M';
  return 'Otro';
}
const SEX_LABEL: Record<string, string> = { F: 'Femenino', M: 'Masculino', Otro: 'Otro' };

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
function monthLabel(ym: string): string {
  return `${MESES[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
}
function nextMonth(ym: string): string {
  let y = Number(ym.slice(0, 4)); let m = Number(ym.slice(5, 7)) + 1;
  if (m > 12) { m = 1; y++; }
  return `${y}-${String(m).padStart(2, '0')}`;
}

const PRIORITY_ORDER = ['Urgente', 'Preferente', 'Programada'];
/**
 * Un episodio sin prioridad cuenta como «Programada», el nivel mínimo (decisión del dueño,
 * 2026-12-04): no hay «Sin dato» en prioridad, ni al agrupar ni al filtrar.
 */
export const DEFAULT_PRIORITY = 'Programada';
const SEX_ORDER = ['F', 'M', 'Otro'];
const ORDINAL: Partial<Record<Dimension, (k: string) => number>> = {
  edad: (k) => AGE_BUCKETS.findIndex((b) => b.key === k),
  mes: () => 0, // ya ordenado por clave
  prioridad: (k) => PRIORITY_ORDER.indexOf(k),
  sexo: (k) => SEX_ORDER.indexOf(k),
};

// ── opciones ───────────────────────────────────────────────────────────────────

function str(v: any): string | undefined {
  const s = String(v ?? '').trim();
  return s ? s.slice(0, 200) : undefined;
}
function num(v: any): number | undefined {
  if (v === undefined || v === null || String(v).trim() === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n < 200 ? Math.floor(n) : undefined;
}
/** Claves de diagnóstico elegidas: el código CIE-10 completo o `t:<texto normalizado>`. */
function keyList(v: any): string[] | undefined {
  const raw = (Array.isArray(v) ? v : [v]).flatMap((x) => String(x ?? '').split(','));
  const keys = [...new Set(raw.map((x) => x.trim()).filter((x) => x && x.length <= 200))];
  return keys.length ? keys.slice(0, PATIENT_MATCH_CAP) : undefined;
}

/** Ids de un filtro múltiple: `a,b,c` o la clave repetida. Lo que no parece un id se descarta. */
export function idList(v: any): string[] | undefined {
  const raw = (Array.isArray(v) ? v : [v]).flatMap((x) => String(x ?? '').split(','));
  const ids = [...new Set(raw.map((x) => x.trim()).filter((x) => /^[\w-]{1,64}$/.test(x)))];
  return ids.length ? ids.slice(0, PATIENT_MATCH_CAP) : undefined;
}
function dim(v: any): Dimension | undefined {
  return (DIMENSIONS as readonly string[]).includes(String(v)) ? (String(v) as Dimension) : undefined;
}

/** Query de Express → opciones validadas. Lo inválido se ignora (no rompe el reporte). */
export function parseReportQuery(q: Record<string, any>): ReportOptions {
  const groupBy = dim(q.group_by) || 'diagnostico';
  let thenBy = dim(q.then_by);
  if (thenBy === groupBy || thenBy === 'mes') thenBy = undefined;
  const from = str(q.from); const to = str(q.to);
  const sexo = str(q.sexo);
  const origen = str(q.origen);
  const sort = str(q.sort) as PatientSort | undefined;
  return {
    mode: q.mode === 'patients' ? 'patients' : 'groups',
    from: from && DATE_RE.test(from) ? from : undefined,
    to: to && DATE_RE.test(to) ? to : undefined,
    diagnostico: str(q.diagnostico),
    paciente: str(q.paciente),
    patientIds: idList(q.paciente_ids),
    estado: str(q.estado),
    prioridad: str(q.prioridad),
    origen: origen === 'drpro' || origen === 'cepi' ? origen : undefined,
    medico: str(q.medico),
    doctorIds: idList(q.medico_ids),
    diagnosisKeys: keyList(q.diagnosticos),
    sexo: sexo === 'F' || sexo === 'M' || sexo === 'Otro' ? sexo : undefined,
    edadMin: num(q.edad_min),
    edadMax: num(q.edad_max),
    ciudad: str(q.ciudad),
    cityKeys: keyList(q.ciudades)?.map(normalize),
    etnia: str(q.etnia),
    groupBy,
    thenBy,
    unit: q.unit === 'pacientes' ? 'pacientes' : 'consultas',
    sort: sort && PATIENT_SORTS.includes(sort) ? sort : 'apellido',
  };
}

/** Los filtros que entiende el ERP, sobre el episodio. */
export function episodeParams(opts: ReportOptions, patientIds?: string[]): Record<string, string | number> {
  const p: Record<string, string | number> = { type: EPISODE_ENTITY_ID, sort: '-fecha' };
  if (opts.from) p['filter[fecha][gte]'] = opts.from;
  if (opts.to) p['filter[fecha][lte]'] = opts.to;
  if (opts.diagnostico) {
    // `q` acotado a las dos columnas: un ILIKE sobre cualquiera de ellas. Deja libre el
    // único grupo `filter_or` del ERP para la prioridad por defecto.
    p.q = extractIcdCode(opts.diagnostico) || opts.diagnostico;
    p.q_fields = 'codigo_cie10,diagnostico';
  }
  if (opts.estado) p['filter[estado][eq]'] = opts.estado;
  if (opts.prioridad === DEFAULT_PRIORITY) {
    // «Programada» incluye los episodios sin prioridad (DEFAULT_PRIORITY).
    p['filter_or[prioridad][eq]'] = DEFAULT_PRIORITY;
    p['filter_or[prioridad][empty]'] = 1;
  } else if (opts.prioridad) p['filter[prioridad][eq]'] = opts.prioridad;
  if (opts.origen === 'drpro') p['filter[drpro_cita_id][empty]'] = 0;
  if (opts.origen === 'cepi') p['filter[drpro_cita_id][empty]'] = 1;
  if (patientIds) p['filter[patient_id][in]'] = patientIds.join(',');
  return p;
}

// ── lectura del ERP ────────────────────────────────────────────────────────────

async function byIds(erp: ErpClient, type: string, ids: string[], extra: Record<string, string> = {}): Promise<Map<string, any>> {
  const map = new Map<string, any>();
  const unique = [...new Set(ids.filter(Boolean))];
  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += ID_BATCH) chunks.push(unique.slice(i, i + ID_BATCH));
  const pages = await Promise.all(chunks.map((c) =>
    erp.listar({ type, ids: c.join(','), limit: c.length, ...extra })));
  for (const { data } of pages) for (const f of data) map.set(String(f.id), f);
  return map;
}

/** Episodios que pasan los filtros del ERP, de a páginas, hasta `cap`. */
async function fetchEpisodes(erp: ErpClient, params: Record<string, string | number>, cap: number) {
  const out: any[] = [];
  let total: number | undefined;
  let lastFull = false;
  while (out.length < cap) {
    const limit = Math.min(PAGE_SIZE, cap - out.length);
    const page = await erp.listar({ ...params, limit, offset: out.length, ...(out.length === 0 ? { with_total: 1 } : {}) });
    if (out.length === 0 && typeof page.total === 'number') total = page.total;
    out.push(...page.data);
    lastFull = page.data.length === limit;
    if (!lastFull) break;
  }
  const truncated = typeof total === 'number' ? total > out.length : (out.length >= cap && lastFull);
  return { episodes: out, truncated };
}

// ── el registro de trabajo ─────────────────────────────────────────────────────

export interface Rec {
  episodeId: string;
  patientId: string | null;
  patientKey: string;
  fecha: string | null;
  code: string | null;
  diag: string | null;
  dxPrimario: string | null;
  dxEspecialista: string | null;
  sexo: 'F' | 'M' | 'Otro' | null;
  edad: number | null;
  ciudad: string | null;
  etnia: string | null;
  estado: string | null;
  prioridad: string;
  origen: 'drpro' | 'cepi';
  /** medico_id del episodio, o quien lo creó. */
  medicoId: string | null;
  medicoKey: string | null;
  medicoLabel: string | null;
  /** Alguno de los médicos elegidos marcó «Revisado» en esta consulta (PAPER §41, 2026-12-16). */
  reviewedByDoctor?: boolean;
  patient: any;
}

function dimensionValue(r: Rec, d: Dimension): { key: string; label: string; text?: string } {
  switch (d) {
    case 'diagnostico': {
      if (r.code) return { key: r.code.slice(0, 3), label: r.code.slice(0, 3), text: r.diag || undefined };
      if (r.diag) return { key: `t:${normalize(r.diag)}`, label: r.diag };
      return { key: '', label: 'Sin dato' };
    }
    case 'capitulo': {
      const c = icdChapter(r.code);
      return c ? c : { key: '', label: r.diag ? 'Sin código CIE-10' : 'Sin dato' };
    }
    case 'sexo': return r.sexo ? { key: r.sexo, label: SEX_LABEL[r.sexo] } : { key: '', label: 'Sin dato' };
    case 'edad': { const k = ageBucket(r.edad); return k ? { key: k, label: ageBucketLabel(k) } : { key: '', label: 'Sin dato' }; }
    case 'mes': return r.fecha ? { key: r.fecha.slice(0, 7), label: monthLabel(r.fecha.slice(0, 7)) } : { key: '', label: 'Sin dato' };
    case 'medico': return r.medicoKey ? { key: r.medicoKey, label: r.medicoLabel || 'Médico sin nombre' } : { key: '', label: 'Sin dato' };
    case 'origen': return r.origen === 'drpro' ? { key: 'drpro', label: 'Importados de DrPro' } : { key: 'cepi', label: 'Capturados aquí' };
    case 'estado': return r.estado ? { key: r.estado, label: capitalize(r.estado.replace(/_/g, ' ')) } : { key: '', label: 'Sin dato' };
    case 'prioridad': { const k = r.prioridad || DEFAULT_PRIORITY; return { key: k, label: k }; }
    case 'ciudad': return r.ciudad ? { key: normalize(r.ciudad), label: r.ciudad } : { key: '', label: 'Sin dato' };
    case 'etnia': return r.etnia ? { key: normalize(r.etnia), label: capitalize(r.etnia) } : { key: '', label: 'Sin dato' };
  }
}

function countOf(recs: Rec[], unit: Unit): number {
  return unit === 'pacientes' ? new Set(recs.map((r) => r.patientKey)).size : recs.length;
}

interface Bin { key: string; label: string; recs: Rec[]; texts: Map<string, number> }

function binBy(recs: Rec[], d: Dimension): Map<string, Bin> {
  const bins = new Map<string, Bin>();
  for (const r of recs) {
    const v = dimensionValue(r, d);
    let b = bins.get(v.key);
    if (!b) { b = { key: v.key, label: v.label, recs: [], texts: new Map() }; bins.set(v.key, b); }
    b.recs.push(r);
    if (v.text) b.texts.set(v.text, (b.texts.get(v.text) || 0) + 1);
  }
  // El código CIE-10 se etiqueta con el diagnóstico escrito más frecuente.
  if (d === 'diagnostico') {
    for (const b of bins.values()) {
      const top = [...b.texts].sort((x, y) => y[1] - x[1])[0];
      if (top) {
        const t = top[0].replace(/^\s*[A-Za-z]\d{2}(?:\.\d{1,2})?\s*[—–-]?\s*/, '').trim();
        if (t) b.label = `${b.key} — ${t}`;
      }
    }
  }
  return bins;
}

/** Ordena: ordinales en su orden, el resto por cantidad; «Sin dato» al final. */
function orderBins(bins: Bin[], d: Dimension, unit: Unit): Bin[] {
  const ord = ORDINAL[d];
  return [...bins].sort((a, b) => {
    if (!a.key !== !b.key) return a.key ? -1 : 1;
    if (d === 'mes') return a.key.localeCompare(b.key);
    if (ord) return ord(a.key) - ord(b.key);
    return countOf(b.recs, unit) - countOf(a.recs, unit) || a.label.localeCompare(b.label);
  });
}

/** Corta a `max` y junta el resto en «Otros» (solo para dimensiones sin orden propio). */
function foldBins(bins: Bin[], d: Dimension, max: number): Bin[] {
  if (ORDINAL[d] || bins.length <= max + 1) return bins;
  const withData = bins.filter((b) => b.key);
  const empty = bins.filter((b) => !b.key);
  if (withData.length <= max) return bins;
  const rest = withData.slice(max);
  const otros: Bin = { key: '__otros', label: `Otros (${rest.length})`, recs: rest.flatMap((b) => b.recs), texts: new Map() };
  return [...withData.slice(0, max), otros, ...empty];
}

function fillMonths(bins: Bin[]): Bin[] {
  const dated = bins.filter((b) => b.key);
  if (dated.length < 2) return bins;
  const byKey = new Map(dated.map((b) => [b.key, b]));
  const out: Bin[] = [];
  for (let m = dated[0].key; m <= dated[dated.length - 1].key; m = nextMonth(m)) {
    out.push(byKey.get(m) || { key: m, label: monthLabel(m), recs: [], texts: new Map() });
    if (out.length > 600) break;
  }
  return [...out, ...bins.filter((b) => !b.key)];
}

/** Agrupa los registros. Exportada para los tests. */
export function aggregate(recs: Rec[], groupBy: Dimension, thenBy: Dimension | undefined, unit: Unit): { groups: Group[]; series: Array<{ key: string; label: string }> } {
  let main = orderBins([...binBy(recs, groupBy).values()], groupBy, unit);
  main = foldBins(main, groupBy, MAX_GROUPS);
  if (groupBy === 'mes') main = fillMonths(main);

  let series: Array<{ key: string; label: string }> = [];
  let seriesKeys: Set<string> | null = null;
  if (thenBy) {
    const all = foldBins(orderBins([...binBy(recs, thenBy).values()], thenBy, unit), thenBy, MAX_SERIES);
    series = all.map((b) => ({ key: b.key, label: b.label }));
    seriesKeys = new Set(all.filter((b) => b.key !== '__otros').map((b) => b.key));
  }

  const groups = main.map((b): Group => {
    const g: Group = { key: b.key, label: b.label, count: countOf(b.recs, unit) };
    if (thenBy && seriesKeys) {
      const sub = new Map<string, Rec[]>();
      for (const r of b.recs) {
        const k0 = dimensionValue(r, thenBy).key;
        const k = seriesKeys.has(k0) ? k0 : '__otros';
        if (!sub.has(k)) sub.set(k, []);
        sub.get(k)!.push(r);
      }
      g.sub = series.filter((s) => sub.has(s.key))
        .map((s) => ({ key: s.key, label: s.label, count: countOf(sub.get(s.key)!, unit) }));
    }
    return g;
  });
  return { groups, series };
}

/**
 * La clave con la que se elige un diagnóstico en el filtro: el código CIE-10 completo, o
 * el texto normalizado cuando la consulta no trae código. La misma en la lista y al filtrar.
 */
export function diagnosisKey(code: string | null, diag: string | null): string {
  if (code) return code.toUpperCase();
  return diag ? `t:${normalize(diag)}` : '';
}

/**
 * Asertividad de atención primaria (PAPER §43.6): entre las consultas que tienen los dos
 * diagnósticos, en cuántas el del primario coincide con el del especialista (mismo código
 * CIE-10, o mismo texto si alguno no trae código). Sin Dg del primario no cuenta.
 */
export function concordance(recs: Pick<Rec, 'dxPrimario' | 'dxEspecialista'>[]): { comparables: number; coinciden: number } {
  let comparables = 0;
  let coinciden = 0;
  for (const r of recs) {
    if (!r.dxPrimario || !r.dxEspecialista) continue;
    comparables++;
    const a = extractIcdCode(r.dxPrimario);
    const b = extractIcdCode(r.dxEspecialista);
    const igual = a && b ? a.toUpperCase() === b.toUpperCase() : normalize(r.dxPrimario) === normalize(r.dxEspecialista);
    if (igual) coinciden++;
  }
  return { comparables, coinciden };
}

function passesDemographics(r: Rec, opts: ReportOptions): boolean {
  if (opts.diagnosisKeys?.length && !opts.diagnosisKeys.includes(diagnosisKey(r.code, r.diag))) return false;
  if (opts.sexo && r.sexo !== opts.sexo) return false;
  if (opts.edadMin !== undefined || opts.edadMax !== undefined) {
    if (r.edad === null) return false;
    if (opts.edadMin !== undefined && r.edad < opts.edadMin) return false;
    if (opts.edadMax !== undefined && r.edad > opts.edadMax) return false;
  }
  if (opts.ciudad && !normalize(r.ciudad).includes(normalize(opts.ciudad))) return false;
  if (opts.cityKeys?.length && !opts.cityKeys.includes(normalize(r.ciudad))) return false;
  if (opts.etnia && normalize(r.etnia) !== normalize(opts.etnia)) return false;
  // Médico: OR entre los elegidos por id y el texto libre (compatibilidad); AND con lo demás.
  if (opts.doctorIds?.length || opts.medico) {
    // Un médico también «tiene» las consultas que revisó, aunque no sean suyas.
    const byId = !!opts.doctorIds?.length && ((!!r.medicoId && opts.doctorIds.includes(r.medicoId)) || !!r.reviewedByDoctor);
    const byText = !!opts.medico && normalize(r.medicoLabel).includes(normalize(opts.medico));
    if (!byId && !byText) return false;
  }
  return true;
}

/** Apellido para ordenar: el campo, o la última palabra del nombre completo. */
function sortSurname(p: PatientRow): string {
  return normalize(p.apellidos || (p.paciente || '').split(' ').slice(-1)[0] || '');
}

export function sortPatients(rows: PatientRow[], sort: PatientSort): PatientRow[] {
  const bySurname = (a: PatientRow, b: PatientRow) =>
    sortSurname(a).localeCompare(sortSurname(b)) || normalize(a.nombre).localeCompare(normalize(b.nombre));
  const cmp: Record<PatientSort, (a: PatientRow, b: PatientRow) => number> = {
    apellido: bySurname,
    nombre: (a, b) => normalize(a.nombre || a.paciente).localeCompare(normalize(b.nombre || b.paciente)) || bySurname(a, b),
    ultima: (a, b) => String(b.ultima || '').localeCompare(String(a.ultima || '')) || bySurname(a, b),
    consultas: (a, b) => b.consultas - a.consultas || bySurname(a, b),
    // Sin edad conocida, al final.
    edad: (a, b) => (b.edad ?? -1) - (a.edad ?? -1) || bySurname(a, b),
  };
  return [...rows].sort(cmp[sort]);
}

function todayEcuador(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: process.env.SHIFTS_TIMEZONE || 'America/Guayaquil', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
}

/** Un paciente por fila (§41.4), sobre las consultas ya filtradas (vienen de la más reciente). */
export function patientList(recs: Rec[], sort: PatientSort, today: string): PatientRow[] {
  const byPatient = new Map<string, Rec[]>();
  for (const r of recs) {
    if (!r.patientId) continue;
    if (!byPatient.has(r.patientId)) byPatient.set(r.patientId, []);
    byPatient.get(r.patientId)!.push(r);
  }
  const rows: PatientRow[] = [];
  for (const [pid, list] of byPatient) {
    const sorted = [...list].sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));
    const last = sorted[0];
    const first = sorted[sorted.length - 1];
    const p = last.patient;
    const nombre = p ? texto(campo(p, 'nombre')) : null;
    const apellidos = p ? texto(campo(p, 'apellidos')) : null;
    const birth = p ? soloFecha(campo(p, 'fecha_nac')) : null;
    const edadCampo = p ? Number(texto(campo(p, 'edad'))) : NaN;
    rows.push({
      patient_id: pid,
      apellidos,
      nombre,
      paciente: p ? nombreCompleto(nombre, apellidos) || texto(p.title) : null,
      cedula: p ? texto(campo(p, 'cedula')) : null,
      sexo: p ? normalizeSex(campo(p, 'sexo')) : null,
      edad: ageAt(birth, today) ?? (Number.isFinite(edadCampo) && edadCampo > 0 ? edadCampo : null),
      celular: p ? texto(campo(p, 'telefono')) : null,
      consultas: list.length,
      primera: first.fecha,
      ultima: last.fecha,
      ultimo_diagnostico: last.diag || last.code,
      ultimo_medico: last.medicoLabel,
    });
  }
  return sortPatients(rows, sort);
}

// ── el reporte ─────────────────────────────────────────────────────────────────

export async function buildReport(erp: ErpClient, opts: ReportOptions) {
  const base = {
    ok: true as const, mode: opts.mode, unit: opts.unit, group_by: opts.groupBy, then_by: opts.thenBy || null,
    from: opts.from || null, to: opts.to || null, sort: opts.sort,
  };
  const empty = opts.mode === 'patients'
    ? { ...base, total: 0, patients: 0, scanned: 0, truncated: false, data: [] as PatientRow[] }
    : { ...base, total: 0, patients: 0, scanned: 0, truncated: false, series: [], groups: [] as Group[], rows: [] as ReportRow[], rows_total: 0 };

  // 1. Pacientes: los elegidos por id más los que encuentre el texto libre (OR entre ambos).
  let patientIds: string[] | undefined;
  if (opts.paciente || opts.patientIds?.length) {
    const ids = new Set(opts.patientIds || []);
    if (opts.paciente) {
      const { data } = await erp.listar({
        type: PATIENT_ENTITY_ID, q: opts.paciente, q_fields: 'title,nombre,apellidos,cedula',
        active: 'all', limit: PATIENT_MATCH_CAP,
      });
      for (const f of data) ids.add(String(f.id));
    }
    patientIds = [...ids];
    if (!patientIds.length) return empty;
  }

  // 2. Consultas que pasan los filtros del ERP.
  const cap = opts.mode === 'patients' ? READ_CAP_PATIENTS : READ_CAP;
  const { episodes, truncated } = await fetchEpisodes(erp, episodeParams(opts, patientIds), cap);
  if (!episodes.length) return { ...empty, truncated };

  // 3. Pacientes y médicos por lote. Sin permiso para leer `user`, el nombre del examinador.
  const medicoId = (e: any) => texto(campo(e, 'medico_id')) || texto(campo(e, 'created_by'));
  const [patients, users] = await Promise.all([
    byIds(erp, PATIENT_ENTITY_ID, episodes.map((e) => String(campo(e, 'patient_id') || '')), { active: 'all' }),
    byIds(erp, USER_ENTITY_ID, episodes.map((e) => medicoId(e) || ''))
      .catch((err: any) => {
        if (err?.status === 401 || err?.status === 403) return new Map<string, any>();
        throw err;
      }),
  ]);

  // 3b. Con médicos elegidos: las consultas que alguno de ellos marcó «Revisado».
  let reviewed = new Set<string>();
  if (opts.doctorIds?.length && erp.reviewedBy) {
    reviewed = new Set(await erp.reviewedBy(episodes.map((e) => String(e.id)), opts.doctorIds)
      .catch((err: any) => {
        if (err?.status === 401 || err?.status === 403 || err?.status === 404) return [] as string[];
        throw err;
      }));
  }

  const recs: Rec[] = [];
  for (const e of episodes) {
    const pid = texto(campo(e, 'patient_id'));
    const p = pid ? patients.get(pid) : null;
    const fecha = soloFecha(campo(e, 'fecha'));
    const birth = p ? soloFecha(campo(p, 'fecha_nac')) : null;
    const edadCampo = p ? Number(texto(campo(p, 'edad'))) : NaN;
    const mid = medicoId(e);
    const u = mid ? users.get(mid) : null;
    const examinador = texto(campo(e, 'examinador_nombre'));
    const medicoLabel = (u ? texto(campo(u, 'nombre')) || texto(u.title) || texto(campo(u, 'name')) : null) || examinador;
    const r: Rec = {
      episodeId: String(e.id),
      patientId: pid,
      patientKey: pid || `ep:${e.id}`,
      fecha,
      code: episodeIcd(e),
      diag: texto(campo(e, 'diagnostico')),
      dxPrimario: texto(campo(e, 'diagnostico_primario')),
      dxEspecialista: texto(campo(e, 'diagnostico_especialista')),
      sexo: p ? normalizeSex(campo(p, 'sexo')) : null,
      edad: ageAt(birth, fecha) ?? (Number.isFinite(edadCampo) && edadCampo > 0 ? edadCampo : null),
      ciudad: p ? texto(campo(p, 'sector_ciudad')) : null,
      etnia: p ? texto(campo(p, 'etnia')) : null,
      estado: texto(campo(e, 'estado')),
      prioridad: texto(campo(e, 'prioridad')) || DEFAULT_PRIORITY,
      origen: texto(campo(e, 'drpro_cita_id')) ? 'drpro' : 'cepi',
      medicoId: mid,
      medicoKey: (u ? mid : null) || (examinador ? `n:${normalize(examinador)}` : mid),
      medicoLabel,
      reviewedByDoctor: reviewed.has(String(e.id)),
      patient: p,
    };
    if (passesDemographics(r, opts)) recs.push(r);
  }

  const patientsCount = new Set(recs.map((r) => r.patientKey)).size;
  const stats = { total: recs.length, patients: patientsCount, scanned: episodes.length, truncated,
    concordance: concordance(recs) };

  if (opts.mode === 'patients') {
    return { ...base, ...stats, data: patientList(recs, opts.sort, opts.today || todayEcuador()) };
  }

  const { groups, series } = aggregate(recs, opts.groupBy, opts.thenBy, opts.unit);
  const rows = recs.slice(0, ROWS_LIMIT).map((r): ReportRow => ({
    episode_id: r.episodeId,
    patient_id: r.patientId,
    paciente: r.patient ? nombreCompleto(campo(r.patient, 'nombre'), campo(r.patient, 'apellidos')) || texto(r.patient.title) : null,
    cedula: r.patient ? texto(campo(r.patient, 'cedula')) : null,
    fecha: r.fecha,
    diagnostico: r.diag,
    codigo_cie10: r.code,
    sexo: r.sexo,
    edad: r.edad,
    medico: r.medicoLabel,
    prioridad: r.prioridad,
    diagnostico_primario: r.dxPrimario,
    diagnostico_especialista: r.dxEspecialista,
  }));
  return { ...base, ...stats, series, groups, rows, rows_total: recs.length };
}

/**
 * Los diagnósticos que existen en las consultas de la organización, para el filtro de
 * Reportes (PAPER §41): no tiene sentido buscar uno que no está. Uno por código CIE-10
 * completo (o por texto, sin código), con la etiqueta más frecuente y cuántas consultas.
 * Read-only con el JWT del caller: el ERP pone el alcance por organización.
 */
export async function listDiagnoses(erp: ErpClient) {
  const { episodes, truncated } = await fetchEpisodes(erp, { type: EPISODE_ENTITY_ID, sort: '-fecha' }, READ_CAP);
  const byKey = new Map<string, { value: string; code: string | null; count: number; labels: Map<string, number> }>();
  for (const e of episodes) {
    const code = episodeIcd(e);
    const diag = texto(campo(e, 'diagnostico'));
    const key = diagnosisKey(code, diag);
    if (!key) continue;
    const item = byKey.get(key) || { value: key, code: code ? code.toUpperCase() : null, count: 0, labels: new Map() };
    item.count++;
    if (diag) item.labels.set(diag, (item.labels.get(diag) || 0) + 1);
    byKey.set(key, item);
  }
  const data = [...byKey.values()].map((it) => {
    const text = [...it.labels.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
    const label = it.code ? (text && !text.toUpperCase().startsWith(it.code) ? `${it.code} · ${text}` : (text || it.code)) : text;
    return { value: it.value, label, count: it.count };
  }).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'es'));
  return { ok: true as const, data, scanned: episodes.length, truncated };
}

/**
 * Las ciudades / sectores que existen en los pacientes de la organización, para el filtro
 * de Reportes (PAPER §41). Una por texto normalizado, con la forma más frecuente y cuántos
 * pacientes. Read-only con el JWT del caller.
 */
export async function listCities(erp: ErpClient) {
  const { episodes: patients, truncated } = await fetchEpisodes(erp, { type: PATIENT_ENTITY_ID, active: 'all', sort: 'title' }, READ_CAP_PATIENTS);
  const byKey = new Map<string, { count: number; labels: Map<string, number> }>();
  for (const p of patients) {
    const city = texto(campo(p, 'sector_ciudad'));
    const key = normalize(city);
    if (!key) continue;
    const item = byKey.get(key) || { count: 0, labels: new Map() };
    item.count++;
    const shown = String(city).trim();
    item.labels.set(shown, (item.labels.get(shown) || 0) + 1);
    byKey.set(key, item);
  }
  const data = [...byKey.entries()].map(([value, it]) => ({
    value, label: [...it.labels.entries()].sort((a, b) => b[1] - a[1])[0][0], count: it.count,
  })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'es'));
  return { ok: true as const, data, scanned: patients.length, truncated };
}
