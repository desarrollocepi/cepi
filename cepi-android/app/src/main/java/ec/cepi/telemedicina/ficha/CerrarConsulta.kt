package ec.cepi.telemedicina.ficha

import ec.cepi.telemedicina.api.Registro

/**
 * «🔒 Cerrar» la consulta (PAPER §43.5), al lado de «Revisado». Responder NO cierra: cerrar es
 * esta acción explícita (sin sí/no). La consulta cerrada sale de la lista: se la encuentra con el
 * filtro «Cerrada» o buscándola. Textos de `IntakeChat.vue`.
 */
object ConsultationClose {
    const val CONFIRMATION =
        "🔒 Consulta cerrada. Ya no sale en la lista de pacientes; se encuentra con el filtro «Cerrada» o buscándola."

    const val HINT = "Cerrar la consulta: sale de la lista de pacientes y se apagan las revisiones pendientes"

    fun failure(message: String): String = "⚠️ No se pudo cerrar la consulta: $message"

    /**
     * Por qué hoy no se puede cerrar, o `null` si se puede. `isActive`: el episodio elegido en el
     * navegador es el vigente; `episode`: su registro (`null` mientras carga).
     */
    fun disabledReason(activeEpisodeId: String?, isActive: Boolean, episode: Registro?): String? = when {
        activeEpisodeId == null -> "Elige un paciente con una consulta abierta"
        !isActive -> "Es una consulta anterior: solo se cierra la vigente"
        episode == null -> "Cargando el estado de la consulta…"
        episode["estado"] == "cerrado" -> "Esta consulta ya está cerrada"
        episode["estado"] == "alta" -> "El paciente está de alta: la consulta ya terminó"
        else -> null
    }
}
