package ec.cepi.telemedicina.calendario

import ec.cepi.telemedicina.api.CalendarEvent
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.concurrent.atomic.AtomicInteger

/** Cita o cirugía, con los textos del formulario (`EVENT_KINDS` de `calendarEvents.js`). */
enum class EventKind(
    val key: String,
    val label: String,
    val reasonLabel: String,
    val reasonPlaceholder: String,
    val defaultDuration: Int,
    val defaultTime: LocalTime,
) {
    Appointment("cita", "Cita", "Motivo", "Ej.: control de nevus", 30, LocalTime.of(9, 0)),
    Surgery("cirugia", "Cirugía", "Procedimiento", "Ej.: extirpación de lesión", 120, LocalTime.of(8, 0)),
    ;

    /** El prefijo del título: «Cita: …», «Cirugía: …». */
    val prefix: String get() = label

    companion object {
        fun of(key: String?): EventKind = entries.firstOrNull { it.key == key } ?: Appointment
    }
}

/**
 * Una fila del formulario común de citas y cirugías (PAPER §40.5): la misma en el Calendario y
 * en Evolución. Inmutable: Compose la reemplaza entera al editar. `doctors` en el orden en que se
 * marcaron; en una cirugía, el primero es el cirujano. Espejo de `calendarEvents.js`.
 */
data class EventRow(
    val key: String,
    /** Evento existente que se reprograma; `null` si es nuevo. */
    val id: String? = null,
    val kind: EventKind = EventKind.Appointment,
    val date: LocalDate?,
    val time: LocalTime?,
    val duration: Int,
    val doctors: List<String> = emptyList(),
    val reason: String = "",
    val notes: String = "",
    val error: String = "",
)

object CalendarEvents {
    val DURATIONS = listOf(15, 30, 45, 60, 90, 120, 180, 240)
    const val WRITE_PERMISSION = "calendar:write"
    const val READ_PERMISSION = "calendar:read"

    private val seq = AtomicInteger()
    private val HOUR = DateTimeFormatter.ofPattern("HH:mm")

    /**
     * Fila nueva. La cita propone a quien la crea (PAPER §40.4); la cirugía empieza sin médicos
     * para que el primero que se marque sea el cirujano.
     */
    fun newRow(kind: EventKind = EventKind.Appointment, date: LocalDate = LocalDate.now(), myId: String? = null): EventRow =
        EventRow(
            key = "row-${seq.incrementAndGet()}",
            kind = kind,
            date = date,
            time = kind.defaultTime,
            duration = kind.defaultDuration,
            doctors = if (kind == EventKind.Appointment && !myId.isNullOrEmpty()) listOf(myId) else emptyList(),
        )

    /** Fila con los datos de un evento existente, para reprogramarlo. El cirujano va primero. */
    fun rowFromEvent(e: CalendarEvent, zone: ZoneId = ZoneId.systemDefault()): EventRow {
        val start = localStart(e, zone)
        val end = instant(e.endsAt)?.atZone(zone)
        val minutes = if (start != null && end != null) Duration.between(start, end).toMinutes().toInt() else EventKind.of(e.kind).defaultDuration
        return EventRow(
            key = "row-${seq.incrementAndGet()}",
            id = e.id,
            kind = EventKind.of(e.kind),
            date = start?.toLocalDate(),
            time = start?.toLocalTime()?.withSecond(0)?.withNano(0),
            duration = maxOf(5, minutes),
            doctors = e.participants.sortedBy { if (it.role == "cirujano") 0 else 1 }.map { it.userId },
            reason = e.reason,
            notes = e.notes.orEmpty(),
        )
    }

    /**
     * Cambiar el tipo: la duración y la hora siguen al tipo nuevo mientras sean las de por defecto
     * del anterior; lo que el usuario ya cambió a mano se respeta.
     */
    fun withKind(row: EventRow, kind: EventKind): EventRow {
        if (row.kind == kind) return row
        return row.copy(
            kind = kind,
            duration = if (row.duration == row.kind.defaultDuration) kind.defaultDuration else row.duration,
            time = if (row.time == row.kind.defaultTime) kind.defaultTime else row.time,
        )
    }

    /** Marca o desmarca un médico, conservando el orden en que se marcaron. */
    fun toggleDoctor(row: EventRow, userId: String): EventRow =
        row.copy(doctors = if (userId in row.doctors) row.doctors - userId else row.doctors + userId)

    /** Errores de la fila, en español; vacío = se puede guardar. */
    fun validate(row: EventRow): List<String> = buildList {
        if (row.date == null) add("Pon la fecha.")
        if (row.time == null) add("Pon la hora de inicio.")
        if (row.doctors.isEmpty()) {
            add(if (row.kind == EventKind.Surgery) "Elige al menos un médico (el primero es el cirujano)." else "Elige al menos un médico.")
        }
        if (row.reason.isBlank()) add(if (row.kind == EventKind.Surgery) "Escribe el procedimiento." else "Escribe el motivo de la cita.")
    }

    fun title(row: EventRow): String = "${row.kind.prefix}: ${row.reason.trim()}"

    /**
     * El cuerpo de `POST /api/calendar/events` (el PATCH de reprogramar es el mismo sin `kind`).
     * Sin lugar: el formulario ya no lo pide. `extraData` se suma a `data` (episodio, evolución).
     */
    fun payload(
        row: EventRow,
        entityId: String?,
        extraData: Map<String, String> = emptyMap(),
        zone: ZoneId = ZoneId.systemDefault(),
        includeKind: Boolean = true,
    ): JsonObject {
        val start = ZonedDateTime.of(LocalDateTime.of(requireNotNull(row.date), requireNotNull(row.time)), zone).toInstant()
        val end = start.plusSeconds(row.duration * 60L)
        val reason = row.reason.trim()
        return buildJsonObject {
            if (includeKind) put("kind", row.kind.key)
            put("title", title(row))
            put("starts_at", start.toString())
            put("ends_at", end.toString())
            put("location", kotlinx.serialization.json.JsonNull)
            row.notes.trim().let { if (it.isEmpty()) put("notes", kotlinx.serialization.json.JsonNull) else put("notes", it) }
            if (entityId != null) put("entity_id", entityId) else put("entity_id", kotlinx.serialization.json.JsonNull)
            putJsonObject("data") {
                put("motivo", reason)
                extraData.forEach { (k, v) -> put(k, v) }
            }
            putJsonArray("participants") {
                row.doctors.forEachIndexed { i, userId ->
                    add(buildJsonObject {
                        put("user_id", userId)
                        put("role", if (row.kind == EventKind.Surgery && i == 0) "cirujano" else "medico")
                    })
                }
            }
        }
    }

    /** «15 min», «1 h», «1 h 30 min». */
    fun durationText(minutes: Int): String {
        if (minutes < 60) return "$minutes min"
        val h = minutes / 60
        val r = minutes % 60
        return if (r != 0) "$h h $r min" else "$h h"
    }

    /** Las duraciones del selector; una que no está (reprogramar) se suma en su lugar. */
    fun durations(current: Int): List<Int> = if (current in DURATIONS) DURATIONS else (DURATIONS + current).sorted()

    fun instant(iso: String?): Instant? = iso?.let { runCatching { OffsetDateTime.parse(it).toInstant() }.getOrNull() }

    fun localStart(e: CalendarEvent, zone: ZoneId = ZoneId.systemDefault()): ZonedDateTime? = instant(e.startsAt)?.atZone(zone)

    fun localEnd(e: CalendarEvent, zone: ZoneId = ZoneId.systemDefault()): ZonedDateTime? = instant(e.endsAt)?.atZone(zone)

    /** El día local del evento. */
    fun localDay(e: CalendarEvent, zone: ZoneId = ZoneId.systemDefault()): LocalDate? = localStart(e, zone)?.toLocalDate()

    /** «09:00» en la hora del teléfono. */
    fun localTime(iso: String?, zone: ZoneId = ZoneId.systemDefault()): String =
        instant(iso)?.atZone(zone)?.format(HOUR) ?: "--:--"

    fun hourText(time: LocalTime?): String = time?.format(HOUR) ?: "--:--"

    /** «Dr. A (cirujano), Dra. B». */
    fun participantNames(e: CalendarEvent): String =
        e.participants.mapNotNull { p -> p.name?.takeIf { it.isNotBlank() }?.let { if (p.role == "cirujano") "$it (cirujano)" else it } }
            .joinToString(", ")
}
