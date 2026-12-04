package ec.cepi.telemedicina.api

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement

// Calendario (PAPER §40): citas y cirugías con hora y médicos. `GET /api/calendar/events`.

/** Un médico del evento; `role` es `cirujano` o `medico`. */
@Serializable
data class CalendarParticipant(
    @SerialName("user_id") val userId: String,
    val role: String? = null,
    val name: String? = null,
)

/**
 * Un evento. `startsAt` y `endsAt` son instantes ISO 8601 (UTC); se muestran en la hora del
 * teléfono. `entityId` es el paciente; `entityTitle`, el título del registro si quien consulta
 * lo puede ver. `status`: `scheduled`, `done` o `cancelled`.
 */
@Serializable
data class CalendarEvent(
    val id: String,
    val kind: String,
    val title: String = "",
    @SerialName("starts_at") val startsAt: String,
    @SerialName("ends_at") val endsAt: String,
    val location: String? = null,
    val notes: String? = null,
    @SerialName("entity_id") val entityId: String? = null,
    @SerialName("entity_title") val entityTitle: String? = null,
    val status: String = "scheduled",
    val data: Map<String, JsonElement> = emptyMap(),
    @SerialName("created_by") val createdBy: String? = null,
    @SerialName("created_by_name") val createdByName: String? = null,
    @SerialName("cancel_reason") val cancelReason: String? = null,
    val participants: List<CalendarParticipant> = emptyList(),
) {
    /** Lo que se agendó: `data.motivo`, o el título sin el «Cita: » del principio. */
    val reason: String get() = data["motivo"]?.texto()?.takeIf { it.isNotBlank() } ?: title.replace(Regex("^[^:]+:\\s*"), "")
    val done: Boolean get() = status == "done"
    val cancelled: Boolean get() = status == "cancelled"
}

/** `{from, to, today, data}`: el rango pedido y el «hoy» del servidor. */
@Serializable
data class CalendarEventList(
    val data: List<CalendarEvent> = emptyList(),
    val from: String? = null,
    val to: String? = null,
    val today: String? = null,
)
