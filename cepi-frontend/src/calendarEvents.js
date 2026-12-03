/**
 * Formulario común de citas y cirugías (PAPER §40.5): la misma fila sirve en el
 * Calendario y en Evolución. Una fila es un objeto plano que edita EventFields.vue; de
 * aquí salen sus valores por defecto, la validación y el payload de `/api/calendar/events`.
 */

export const EVENT_KINDS = [
  { key: 'cita', label: 'Cita', prefix: 'Cita', reasonLabel: 'Motivo', reasonPlaceholder: 'Ej.: control de nevus' },
  { key: 'cirugia', label: 'Cirugía', prefix: 'Cirugía', reasonLabel: 'Procedimiento', reasonPlaceholder: 'Ej.: extirpación de lesión' },
];
export const DURATIONS = [15, 30, 45, 60, 90, 120, 180, 240];
export const DEFAULT_DURATION = { cita: 30, cirugia: 120 };
export const DEFAULT_TIME = { cita: '09:00', cirugia: '08:00' };

export const kindInfo = (kind) => EVENT_KINDS.find((k) => k.key === kind) || EVENT_KINDS[0];

const pad = (n) => String(n).padStart(2, '0');
/** 'YYYY-MM-DD' local del dispositivo (toISOString daría el día UTC). */
export const localDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const localTime = (iso) => { const d = new Date(iso); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

let rowSeq = 0;

/**
 * Fila nueva. La cita propone a quien la crea (PAPER §40.4); la cirugía empieza sin
 * médicos para que el primero que se marque sea el cirujano.
 */
export function newEventRow(kind = 'cita', { date = localDate(), myId = '' } = {}) {
  return {
    key: `row-${++rowSeq}`, id: null, kind,
    date, time: DEFAULT_TIME[kind], duration: DEFAULT_DURATION[kind],
    doctors: kind === 'cita' && myId ? [myId] : [],
    location: '', reason: '', notes: '', error: '',
  };
}

/** Fila con los datos de un evento existente, para reprogramarlo. */
export function rowFromEvent(e) {
  const parts = [...(e.participants || [])]
    .sort((a, b) => (a.role === 'cirujano' ? -1 : 0) - (b.role === 'cirujano' ? -1 : 0));
  const start = new Date(e.starts_at);
  return {
    key: `row-${++rowSeq}`, id: e.id, kind: e.kind,
    date: localDate(start), time: localTime(e.starts_at),
    duration: Math.max(5, Math.round((new Date(e.ends_at) - start) / 60000)),
    doctors: parts.map((p) => p.user_id),
    location: e.location || '', reason: e.data?.motivo || String(e.title || '').replace(/^[^:]+:\s*/, ''),
    notes: e.notes || '', error: '',
  };
}

/**
 * Cambiar el tipo: la duración y la hora siguen al tipo nuevo mientras sean las de
 * por defecto del anterior; lo que el usuario ya cambió a mano se respeta.
 */
export function setRowKind(row, kind) {
  if (row.kind === kind) return;
  if (row.duration === DEFAULT_DURATION[row.kind]) row.duration = DEFAULT_DURATION[kind];
  if (row.time === DEFAULT_TIME[row.kind]) row.time = DEFAULT_TIME[kind];
  row.kind = kind;
}

/** Errores de la fila, en español; vacío = se puede guardar. */
export function validateRow(row) {
  const errs = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date || '')) errs.push('Pon la fecha.');
  if (!/^\d{2}:\d{2}$/.test(row.time || '')) errs.push('Pon la hora de inicio.');
  else if (Number.isNaN(new Date(`${row.date}T${row.time}`).getTime())) errs.push('La fecha o la hora no son válidas.');
  if (!row.doctors.length) errs.push(row.kind === 'cirugia' ? 'Elige al menos un médico (el primero es el cirujano).' : 'Elige al menos un médico.');
  if (!String(row.reason || '').trim()) errs.push(row.kind === 'cirugia' ? 'Escribe el procedimiento.' : 'Escribe el motivo de la cita.');
  return errs;
}

/** Payload de POST /api/calendar/events (PATCH: el mismo sin `kind`). */
export function buildEventPayload(row, { entityId, extraData = {} } = {}) {
  const start = new Date(`${row.date}T${row.time}`);
  const end = new Date(start.getTime() + row.duration * 60000);
  const reason = String(row.reason || '').trim();
  return {
    kind: row.kind,
    title: `${kindInfo(row.kind).prefix}: ${reason}`,
    starts_at: start.toISOString(),
    ends_at: end.toISOString(),
    location: String(row.location || '').trim() || null,
    notes: String(row.notes || '').trim() || null,
    entity_id: entityId,
    data: { motivo: reason, ...extraData },
    participants: row.doctors.map((userId, i) => ({
      user_id: userId, role: row.kind === 'cirugia' && i === 0 ? 'cirujano' : 'medico',
    })),
  };
}
