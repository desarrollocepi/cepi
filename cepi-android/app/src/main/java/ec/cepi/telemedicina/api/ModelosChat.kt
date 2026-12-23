package ec.cepi.telemedicina.api

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import java.time.Instant

/**
 * Un mensaje del hilo del paciente (`GET /api/patient-thread`): los turnos de todos los
 * profesionales y del asistente, en orden y con su autor.
 */
@Serializable
data class MensajeHilo(
    @SerialName("role") val rol: String = "assistant",
    @SerialName("content") val contenido: String = "",
    @SerialName("author_id") val autorId: String? = null,
    @SerialName("author_name") val autorNombre: String? = null,
    /** Lo escribió quien está usando la app. */
    @SerialName("self") val propio: Boolean = false,
    @SerialName("is_bot") val esBot: Boolean = false,
    val ts: String? = null,
    /** La consulta (episodio) del turno; la sella el bot. */
    @SerialName("episode_id") val episodio: String? = null,
    /** `"evento"`: algo que alguien hizo en la ficha o la evolución (PAPER §46.2). */
    val kind: String? = null,
    val id: String? = null,
    /** evolucion · observacion · respuesta · cambio · derivacion · revisado */
    @SerialName("type") val tipo: String? = null,
    @SerialName("title") val titulo: String? = null,
    /** El texto de la observación o la respuesta; vacío en una línea corta. */
    @SerialName("body") val cuerpo: String? = null,
    @SerialName("fields") val campos: List<CampoEvento> = emptyList(),
    @SerialName("link") val enlace: EnlaceEvento? = null,
) {
    val fecha: Instant? get() = Fechas.iso(ts)
    val esEvento: Boolean get() = kind == "evento"

    companion object {
        /**
         * Eco de lo que se acaba de enviar, visible mientras el bot responde; la relectura del
         * hilo lo reemplaza por el turno real. Va en la consulta activa para no desaparecer de
         * la página que se está mirando.
         */
        fun eco(contenido: String, episodio: String?) =
            MensajeHilo(rol = "user", contenido = contenido, propio = true, episodio = episodio)
    }
}

@Serializable
data class CampoEvento(val label: String = "", val value: String = "")

/** A dónde lleva un evento del hilo: la sección y la consulta (y la evolución) de donde salió. */
@Serializable
data class EnlaceEvento(
    val section: String = "ficha",
    @SerialName("episode_id") val episodio: String? = null,
    @SerialName("evolution_id") val evolucion: String? = null,
)

/** Quien participa en el caso: qué hizo y cuándo fue lo último (PAPER §46.4). */
@Serializable
data class Participante(
    val id: String,
    val name: String = "Sin nombre",
    val roles: List<String> = emptyList(),
    @SerialName("last_at") val ultimo: String? = null,
)

@Serializable
data class PersonaPresente(val id: String, val name: String = "")

/** `GET /api/presence`: quién tiene abierto el paciente y quién de la org está en línea. */
@Serializable
data class Presencia(
    val viewing: List<PersonaPresente> = emptyList(),
    val online: List<PersonaPresente> = emptyList(),
)

@Serializable
data class HiloRespuesta(
    @SerialName("messages") val mensajes: List<MensajeHilo> = emptyList(),
    @SerialName("participants") val participantes: List<Participante> = emptyList(),
)

/** Botón que propone el bot: al tocarlo se envía `send` como mensaje. */
@Serializable
data class RespuestaRapida(val label: String, val send: String)

/** Escritura inferida que espera el sí/no del usuario (PAPER §13.3.1). */
@Serializable
data class AccionPendiente(val summary: String)

/**
 * `POST /api/bot/chat`. Que una clave no venga no es lo mismo que venga en `null`:
 * `IntakeChat.vue` solo cambia el pendiente o la consulta activa cuando la clave está. Por eso
 * se arma a mano desde el objeto y no con un serializador.
 */
class RespuestaChat(
    val sessionId: String?,
    val texto: String?,
    val respuestasRapidas: List<RespuestaRapida>,
    val traePendiente: Boolean,
    val pendiente: AccionPendiente?,
    val traeEpisodioActivo: Boolean,
    val episodioActivo: String?,
    /** `form` presente (objeto o `null`) cambia el formulario activo; ausente, lo deja. */
    val traeFormulario: Boolean = false,
    val formulario: FormularioBot? = null,
    /** Secciones de la ficha; `null` si no vinieron. */
    val marcadores: List<Marcador>? = null,
) {
    companion object {
        fun desde(objeto: JsonObject): RespuestaChat {
            fun texto(clave: String) = (objeto[clave] as? JsonPrimitive)?.contentOrNull
            return RespuestaChat(
                sessionId = texto("session_id"),
                texto = texto("text"),
                respuestasRapidas = (objeto["quick_replies"] as? JsonArray)
                    ?.let { jsonCepi.decodeFromJsonElement<List<RespuestaRapida>>(it) }
                    .orEmpty(),
                traePendiente = "pending_action" in objeto,
                pendiente = (objeto["pending_action"] as? JsonObject)
                    ?.let { jsonCepi.decodeFromJsonElement<AccionPendiente>(it) },
                traeEpisodioActivo = "active_episode_id" in objeto,
                episodioActivo = texto("active_episode_id"),
                traeFormulario = "form" in objeto,
                formulario = (objeto["form"] as? JsonObject)?.let { jsonCepi.decodeFromJsonElement<FormularioBot>(it) },
                marcadores = (objeto["bookmarks"] as? JsonArray)?.let { jsonCepi.decodeFromJsonElement<List<Marcador>>(it) },
            )
        }
    }
}

/** `GET /api/bot/sessions`: las sesiones propias con el bot. */
@Serializable
data class SesionesBot(@SerialName("sessions") val sesiones: List<SesionBot> = emptyList())

@Serializable
data class SesionBot(
    val id: String,
    @SerialName("active_patient_id") val pacienteActivo: String? = null,
    val estado: String? = null,
)

/** La fila de `attachments` que devuelve `POST /api/attachments` al subir un archivo. */
@Serializable
data class Adjunto(
    val id: String,
    @SerialName("original_name") val nombreOriginal: String? = null,
    val filename: String? = null,
) {
    val nombre: String get() = nombreOriginal ?: filename ?: "imagen"
}

/**
 * Una imagen clínica en la galería: la foto más lo que hace falta para reconocer el caso sin
 * abrirlo (`GET /api/bot/galeria`, PAPER §24.2.1).
 */
@Serializable
data class ImagenGaleria(
    val id: String,
    @SerialName("attachment_id") val adjunto: String,
    @SerialName("patient_id") val pacienteId: String? = null,
    val paciente: String? = null,
    val cedula: String? = null,
    @SerialName("episode_id") val episodioId: String? = null,
    val fecha: String? = null,
    val diagnostico: String? = null,
    @SerialName("codigo_cie10") val codigoCIE10: String? = null,
    @SerialName("body_region") val region: String? = null,
    /** Revisión de calidad en segundo plano (PAPER §42): `pendiente`, `apta`, `no_apta`, `error`. */
    @SerialName("inspeccion_estado") val inspectionStatus: String? = null,
    @SerialName("calidad_motivos") val qualityReasons: String? = null,
) {
    /**
     * La etiqueta sobre la foto, como `qualityBadge` de `RejillaImagenes.vue`: texto y detalle.
     * `null` = no se muestra nada (apta, o foto anterior a la revisión).
     */
    val qualityBadge: Pair<String, String>?
        get() {
            val reasons = qualityReasons?.trim().orEmpty()
            return when (inspectionStatus) {
                "pendiente" -> "⏳ Revisando calidad" to "La revisión automática de calidad corre en segundo plano"
                "no_apta" -> "⚠️ No apta" to (if (reasons.isNotEmpty()) "No apta: $reasons. Conviene subir otra." else "No apta. Conviene subir otra.")
                "error" -> "Sin revisar" to (if (reasons.isNotEmpty()) "No se pudo revisar la calidad: $reasons" else "No se pudo revisar la calidad")
                else -> null
            }
        }
}

/** `GET /api/bot/galeria`: la página pedida y cuántas hay en total. */
@Serializable
data class RespuestaGaleria(val data: List<ImagenGaleria> = emptyList(), val total: Int? = null)

// Consentimientos del paciente (PAPER §31)

/**
 * Una foto de consentimiento firmado. `attachmentId` es `null` en los registros viejos cuya foto
 * no se pudo recuperar: se muestran como «Sin foto». `fecha` es `YYYY-MM-DD`, como texto.
 */
@Serializable
data class ConsentPhoto(
    val id: String,
    @SerialName("attachment_id") val attachmentId: String? = null,
    val fecha: String? = null,
    @SerialName("subido_por") val uploadedBy: String? = null,
)

/** `GET /api/bot/consentimientos`: las fotos de cada tipo, más nuevas primero. */
@Serializable
data class ConsentList(
    val informado: List<ConsentPhoto> = emptyList(),
    @SerialName("privacidad_datos") val privacidadDatos: List<ConsentPhoto> = emptyList(),
)

/** `POST /api/bot/consentimientos`: un registro por foto; `errors` trae lo que no se guardó. */
@Serializable
data class ConsentSaveResult(
    val ok: Boolean = false,
    val ids: List<String> = emptyList(),
    val errors: List<String> = emptyList(),
)
