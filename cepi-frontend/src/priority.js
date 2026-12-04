// Prioridad clínica del episodio (PAPER §34): los tres niveles del documento
// «Teledermatología en atención primaria», p. 5, con su guía. La usan el selector de la
// franja del paciente (PrioritySelector.vue) y el chip de la lista (ChatList.vue).
export const PRIORITY_LEVELS = [
  {
    value: 'Urgente',
    situations: 'erupción con compromiso general; ampollas o erosiones extensas; sospecha de reacción grave a medicamentos; eritrodermia; púrpura de rápida progresión',
    conduct: 'valoración inmediata por el supervisor y atención presencial urgente; no esperar respuesta diferida',
  },
  {
    value: 'Preferente',
    situations: 'lesión sospechosa de cáncer; crecimiento rápido; ulceración o sangrado persistentes; duda relevante en paciente inmunosuprimido',
    conduct: 'contactar al médico responsable y activar la ruta prioritaria',
  },
  {
    value: 'Programada',
    situations: 'problema estable, sin alarma, con historia e imágenes suficientes; control de una enfermedad ya evaluada',
    conduct: 'interconsulta o seguimiento según plazo acordado, con instrucciones de alarma y control',
  },
];

/** Nivel por defecto: una consulta sin prioridad cuenta como Programada (dueño, 2026-12-04). */
export const DEFAULT_PRIORITY = 'Programada';

/** La prioridad con la que se muestra y se filtra una consulta: la suya o la mínima. */
export function effectivePriority(value) {
  const v = String(value || '').toLowerCase();
  return PRIORITY_LEVELS.find(l => l.value.toLowerCase() === v)?.value || DEFAULT_PRIORITY;
}

/** Texto del tooltip de un nivel: situaciones orientadoras y conducta. */
export function priorityHint(level) {
  return `${level.value}\nSituaciones orientadoras: ${level.situations}.\nConducta: ${level.conduct}.`;
}

/** Clase CSS del color (rojo / ámbar / gris), la misma del chip de la lista. */
export function priorityClass(value) {
  const v = String(value || '').toLowerCase();
  return PRIORITY_LEVELS.some(l => l.value.toLowerCase() === v) ? `prio-${v}` : '';
}
