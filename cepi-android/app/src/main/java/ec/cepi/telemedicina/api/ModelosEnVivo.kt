package ec.cepi.telemedicina.api

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

// Tiempo real, no leídos y configuración de avisos (PAPER §43): el contrato de TodoERP.

/** `POST /api/reads/unread` → `{counts: {id: n}}`. */
@Serializable
data class UnreadCounts(val counts: Map<String, Int> = emptyMap())

/** Un evento de la configuración de avisos (`GET /api/notifications/settings`). */
@Serializable
data class NotificationEvent(
    val event: String,
    val label: String = "",
    /** Te llega siempre (obligatorio por permiso): interruptor encendido y gris. */
    val always: Boolean = false,
    @SerialName("always_reason") val alwaysReason: String? = null,
    /** Cuándo te llega aunque no te suscribas (el caso te nombra). */
    @SerialName("mandatory_reason") val mandatoryReason: String? = null,
    val subscribable: Boolean = true,
    val subscribed: Boolean = false,
    val scope: String? = null,
)

/** Un alcance de suscripción: `mis_pacientes` o `toda_la_org`. */
@Serializable
data class NotificationScope(val scope: String, val label: String = "")

@Serializable
data class NotificationSettings(
    @SerialName("org_id") val orgId: String? = null,
    val events: List<NotificationEvent> = emptyList(),
    val scopes: List<NotificationScope> = emptyList(),
)

/** `PUT /api/notifications/settings/:event` → lo que quedó guardado. */
@Serializable
data class NotificationSubscription(val subscribed: Boolean = false, val scope: String? = null)
