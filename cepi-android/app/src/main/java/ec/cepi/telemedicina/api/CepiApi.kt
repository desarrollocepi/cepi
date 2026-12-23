package ec.cepi.telemedicina.api

import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import java.time.LocalDate

/** Los endpoints que usa la app, con tipos. Contrato completo en PAPER §24.4 y §25.4. */
class CepiApi(val cliente: ApiClient) {

    // Sesión

    suspend fun login(email: String, password: String): SesionRespuesta =
        cliente.post("/api/auth/login", buildJsonObject {
            put("email", email)
            put("password", password)
        })

    /** Cambia el ID token de Google por la sesión de CEPI (cuenta nueva → rol pendiente). */
    suspend fun loginGoogle(idToken: String): SesionRespuesta =
        cliente.post("/api/auth/google", buildJsonObject { put("credential", idToken) })

    suspend fun yo(): SesionRespuesta = cliente.get("/api/auth/me")

    /** Acepta los términos de uso en la versión mostrada (PAPER §37); reemite el token. */
    suspend fun acceptTerms(version: String): SesionRespuesta =
        cliente.post("/api/auth/me/terms", buildJsonObject { put("version", version) })

    suspend fun cambiarOrganizacion(id: String): TokenRespuesta =
        cliente.post("/api/orgs/switch", buildJsonObject { put("org_id", id) })

    /**
     * Borra la cuenta propia (Play y App Store lo exigen). Sin `confirm: true` en el cuerpo el
     * backend no borra nada. Las historias clínicas se conservan (PAPER §24.7).
     */
    suspend fun eliminarCuenta() {
        cliente.delete<Confirmacion>("/api/auth/me", buildJsonObject { put("confirm", true) })
    }

    // Pacientes

    /**
     * Todos de una vez, como `listPatients` en la web: 500 filas son pocas para una
     * `LazyColumn` y así la búsqueda es local e instantánea. La PII llega redactada según el rol.
     */
    suspend fun pacientes(limite: Int = 500): List<Registro> =
        cliente.get<Lista<Registro>>(
            "/api/entities",
            "type" to "business",
            "entity_id" to DEFINICION_PACIENTE,
            "limit" to limite.toString(),
        ).data

    /**
     * Alta mínima; `title` = "Nombre Apellidos" para que sea ubicable por nombre en el ERP. El
     * celular va en `telefono` (PAPER §36.1); el email solo si se escribió.
     */
    suspend fun crearPaciente(nombre: String, apellidos: String, cedula: String, celular: String, email: String = ""): Registro =
        cliente.post<Uno<Registro>>("/api/entities", buildJsonObject {
            put("record_type", "business")
            put("entity_id", DEFINICION_PACIENTE)
            put("title", "$nombre $apellidos".trim())
            putJsonObject("data") {
                put("nombre", nombre)
                put("apellidos", apellidos)
                put("cedula", cedula)
                put("telefono", celular)
                if (email.isNotBlank()) put("email", email)
            }
            put("active", true)
        }).data

    suspend fun colaRevision(): Map<String, PendienteRevision> =
        cliente.get<ColaRevision>("/api/review-queue").porPaciente

    suspend fun asignaciones(): Asignaciones = cliente.get("/api/patient-assignments")

    /**
     * Borrado suave del paciente (D-Aux-23): solo lo permite el backend a quien tiene el
     * permiso. La historia clínica no se pierde y el registro reaparece si se crea de nuevo.
     */
    suspend fun eliminarPaciente(id: String) {
        cliente.delete<Confirmacion>("/api/entities/$id")
    }

    // Hilo y chat

    /** El hilo del paciente: los mensajes de todos los profesionales y del bot, en orden. */
    suspend fun hilo(paciente: String): List<MensajeHilo> = hiloDelCaso(paciente).mensajes

    /** El hilo con los eventos del caso (con enlace) y sus participantes (PAPER §46). */
    suspend fun hiloDelCaso(paciente: String): HiloRespuesta =
        cliente.get("/api/patient-thread", "patient_id" to paciente, "events" to "1")

    /** Qué paciente tengo abierto (`null` al salir), cada 30 s (PAPER §46.4). */
    suspend fun reportarPresencia(entidad: String?) {
        cliente.post<Confirmacion>("/api/presence", buildJsonObject { put("entity_id", entidad) })
    }

    suspend fun presencia(entidad: String): Presencia = cliente.get("/api/presence", "entity_id" to entidad)

    suspend fun sesionesBot(paciente: String): List<SesionBot> =
        cliente.get<SesionesBot>("/api/bot/sessions", "patient_id" to paciente).sesiones

    /**
     * `explicito`: lo disparó el usuario desde un botón (derivar, enviar caso…), así que el
     * bot lo ejecuta sin pedir sí/no.
     */
    suspend fun chat(mensaje: String, sesion: String?, explicito: Boolean = false, quiet: Boolean = false): RespuestaChat =
        RespuestaChat.desde(cliente.post<JsonObject>("/api/bot/chat", chatBody(mensaje, sesion, explicito, quiet)))

    /**
     * Un envío estructurado (`ficha_grp_*`, `ficha_goto`, `ficha_save`): no lleva texto, es la
     * acción explícita del usuario y el bot la guarda sin pedir sí/no.
     */
    suspend fun enviarFormulario(
        formId: String,
        datos: JsonObject,
        sesion: String?,
        episodio: String? = null,
    ): RespuestaChat =
        RespuestaChat.desde(cliente.post<JsonObject>("/api/bot/chat", buildJsonObject {
            put("message", "")
            if (sesion != null) put("session_id", sesion)
            putJsonObject("form_submission") {
                put("form_id", formId)
                put("data", datos)
                if (episodio != null) put("episode_id", episodio)
            }
        }))

    /**
     * Guarda las observaciones de una ficha desde la sección Evolución (grupo `g_7`, PAPER §28).
     * Es un envío explícito del usuario: cepi-bot lo guarda sin pedir sí/no.
     */
    suspend fun saveObservations(paciente: String, episodio: String, texto: String) {
        cliente.post<Confirmacion>("/api/bot/ficha/grupo", observationsBody(paciente, episodio, texto))
    }

    /**
     * La ficha completa de un caso (pestaña Ficha, PAPER §24.2.1): los grupos en orden con lo que
     * tienen cargado. Sin episodio salen solo los grupos del paciente con dato.
     */
    suspend fun fullFicha(episodeId: String?, patientId: String?): FullFicha =
        cliente.get("/api/bot/ficha", "episode_id" to episodeId, "patient_id" to patientId)

    /**
     * Guarda UN grupo de la ficha desde la pestaña Ficha. Es el envío explícito del formulario:
     * cepi-bot lo guarda sin pedir sí/no, por el mismo camino que el chat (coerciones y campos
     * derivados iguales). Un payload inválido llega como `ApiError` 400 con el motivo.
     */
    suspend fun saveFichaGroup(groupId: String, data: JsonObject, episodeId: String?, patientId: String?): FichaGroupSaveResult =
        cliente.post("/api/bot/ficha/grupo", fichaGroupBody(groupId, data, episodeId, patientId))

    /**
     * Prioridad clínica de la consulta desde la franja del chat (PAPER §34). Un valor va por el
     * mismo camino que el grupo `g_prioridad` de la ficha (acción explícita, sin sí/no). `null`
     * («✕») escribe `prioridad: null` directo en el registro: el guardado por grupo descarta un
     * vacío y no borraría lo guardado.
     */
    suspend fun setEpisodePriority(episodeId: String, patientId: String?, value: ClinicalPriority?) {
        if (value != null) {
            cliente.post<FichaGroupSaveResult>("/api/bot/ficha/grupo", priorityGroupBody(episodeId, patientId, value))
        } else {
            cliente.put<JsonObject>("/api/entities/$episodeId", clearPriorityBody())
        }
    }

    /**
     * «Responder interconsulta» (PAPER §30.2). Acción explícita: cepi-bot la guarda sin pedir
     * sí/no. Un 409 (la consulta no espera especialista, o la envió quien responde) llega como
     * `ApiError` con el mensaje del servidor.
     */
    suspend fun answerConsultation(
        episodio: String,
        recomendacion: String,
        diagnostico: String,
        tratamiento: String,
        observaciones: String,
        prioridad: String,
    ): ConsultationAnswerResult =
        cliente.post(
            "/api/bot/interconsulta/responder",
            answerConsultationBody(episodio, recomendacion, diagnostico, tratamiento, observaciones, prioridad),
        )

    /**
     * «Dar de alta» (PAPER §35.2). Acción explícita: cepi-bot la guarda sin pedir sí/no. Un 409
     * (ya estaba de alta) llega como `ApiError` con el mensaje del servidor.
     */
    suspend fun dischargePatient(episodio: String, nota: String) {
        cliente.post<Confirmacion>("/api/bot/episodio/alta", dischargeBody(episodio, nota))
    }

    /**
     * «＋ Agregar evolución» a una ficha (PAPER §28.4). Acción explícita: cepi-bot la guarda sin
     * pedir sí/no. 400 si no trae hallazgos, diagnóstico, tratamiento ni observaciones; 409 si la
     * ficha está de alta. Ambos llegan como `ApiError` con el mensaje del servidor.
     */
    suspend fun addEvolution(
        episodeId: String,
        fecha: String?,
        hallazgos: String?,
        diagnostico: String?,
        tratamiento: String?,
        observaciones: String?,
        proximoControlFecha: String?,
        proximoControlMotivo: String?,
    ): AddEvolutionResult =
        cliente.post(
            "/api/bot/episodio/evolucion",
            addEvolutionBody(episodeId, fecha, hallazgos, diagnostico, tratamiento, observaciones, proximoControlFecha, proximoControlMotivo),
        )

    /** El ✏️ de observaciones de una evolución registrada (PAPER §28.4). */
    suspend fun editEvolution(evolutionId: String, observaciones: String) {
        cliente.post<Confirmacion>("/api/bot/evolucion/editar", editEvolutionBody(evolutionId, observaciones))
    }

    /**
     * Guarda el formulario de una evolución (PAPER §28.4.1): solo lo que cambió. Con
     * `evolutionId` nulo es la fila armada de una ficha sin evoluciones y va por `episode_id`.
     * Acción explícita: sin sí/no. Un 400 (fecha inválida, próximo control con la ficha de alta)
     * llega como `ApiError` con el motivo del servidor.
     */
    suspend fun editEvolution(evolutionId: String?, episodeId: String, changes: Map<String, String>): AddEvolutionResult =
        cliente.post("/api/bot/evolucion/editar", editEvolutionBody(evolutionId, episodeId, changes))

    /**
     * «🔒 Cerrar» la consulta (PAPER §43.5): estado `cerrado`, apaga las revisiones abiertas y sale
     * de la lista. No es el alta del paciente. Acción explícita: sin sí/no.
     */
    suspend fun closeConsultation(episodeId: String) {
        cliente.post<JsonObject>("/api/bot/episodio/cerrar", closeConsultationBody(episodeId))
    }

    // No leídos (PAPER §43.4)

    /** Abrir un paciente (o seguir mirándolo) lo da por visto. */
    suspend fun markSeen(entityId: String) {
        cliente.post<JsonObject>("/api/reads/$entityId", buildJsonObject { })
    }

    /** Por paciente, cuántos movimientos de otros desde que lo abrí; los que no tienen, no vienen. */
    suspend fun unread(ids: List<String>): Map<String, Int> =
        if (ids.isEmpty()) emptyMap() else cliente.post<UnreadCounts>("/api/reads/unread", unreadBody(ids)).counts

    // Configuración de avisos (PAPER §43.3)

    suspend fun notificationSettings(): NotificationSettings = cliente.get("/api/notifications/settings")

    suspend fun setNotificationSubscription(event: String, subscribed: Boolean, scope: String?): NotificationSubscription =
        cliente.put("/api/notifications/settings/$event", subscriptionBody(subscribed, scope))

    // Registros

    suspend fun entidad(id: String): Registro = cliente.get<Uno<Registro>>("/api/entities/$id").data

    /** Las consultas del paciente, de la más nueva a la más vieja. */
    suspend fun episodios(paciente: String): List<Registro> =
        cliente.get<Lista<Registro>>(
            "/api/entities",
            "type" to "business",
            "entity_id" to DEFINICION_EPISODIO,
            "limit" to "100",
            "filter[patient_id]" to paciente,
        ).data.sortedByDescending { it["fecha"].orEmpty() }

    /** Ficha de evolución: fecha, médico, diagnóstico y tratamiento de cada ficha (PAPER §28). */
    suspend fun evolucion(paciente: String): List<FilaEvolucion> =
        cliente.get<Lista<FilaEvolucion>>("/api/patient-evolution", "patient_id" to paciente).data

    /** Búsqueda de texto en una definición, paginada (campo `entity_search`). */
    suspend fun buscar(definicion: String, texto: String, desde: Int, limite: Int): List<Registro> =
        cliente.get<Lista<Registro>>(
            "/api/entities",
            "type" to "business",
            "entity_id" to definicion,
            "q" to texto,
            "limit" to limite.toString(),
            "offset" to desde.toString(),
        ).data

    suspend fun buscarCIE10(texto: String): List<ResultadoCIE> =
        cliente.get<BusquedaCIE>("/api/icd10/search", "q" to texto).results

    // Derivar

    suspend fun grupos(): List<GrupoDerivacion> = cliente.get<Lista<GrupoDerivacion>>("/api/groups").data

    suspend fun miembros(grupo: String): List<MiembroGrupo> =
        cliente.get<Lista<MiembroGrupo>>("/api/groups/$grupo/members").data

    // Turnos de un grupo (PAPER §32)

    /** Los turnos que tocan el rango `from`–`to` (ambos incluidos), con el «hoy» del servidor. */
    suspend fun shifts(group: String, from: LocalDate, to: LocalDate): ShiftList =
        cliente.get("/api/groups/$group/shifts", "from" to from.toString(), "to" to to.toString())

    /** Exige `groups:manage_shifts`; un 400/403/404 llega como `ApiError` con el mensaje del servidor. */
    suspend fun createShift(group: String, userId: String, startsOn: LocalDate, endsOn: LocalDate): Shift =
        cliente.post<Uno<Shift>>("/api/groups/$group/shifts", shiftBody(userId, startsOn, endsOn)).data

    suspend fun deleteShift(group: String, id: String) {
        cliente.delete<Confirmacion>("/api/groups/$group/shifts/$id")
    }

    /** A quién está derivado el episodio ahora mismo, y quién ya lo marcó revisado (PAPER §38). */
    suspend fun derivaciones(episodio: String): Derivaciones =
        cliente.get("/api/review-queue/entity/$episodio")

    /**
     * «Revisar» (PAPER §38.3): quien llama queda como responsable. Una consulta `enviada` pasa a
     * `en_triage`, como el comando `reclamar`; en otro estado no cambia. Un 409 (la tiene otro
     * y no puedes reasignar) llega como `ApiError` con el mensaje del servidor.
     */
    suspend fun claimConsultation(episode: String, status: String?): ClaimResult =
        cliente.post<Uno<ClaimResult>>("/api/entities/$episode/claim", claimBody(status)).data

    /**
     * «🙋 Revisar» (PAPER §38.6): solo anota «En revisión por X.» en el chatter. No cambia el
     * responsable, ni el estado, ni las revisiones de otros. Sin sí/no.
     */
    suspend fun startReview(episode: String): StartReviewResult =
        cliente.post<Uno<StartReviewResult>>("/api/entities/$episode/start_review", buildJsonObject { }).data

    /**
     * «Revisado» (PAPER §38.1): cierra solo la revisión abierta de quien llama; los demás
     * revisores siguen pendientes. Acción explícita: sin sí/no. Sin revisión propia abierta
     * responde ok con `cleared = 0`.
     */
    suspend fun markReviewed(episode: String): ReviewCompletion =
        cliente.post<Uno<ReviewCompletion>>("/api/entities/$episode/complete_review", markReviewedBody()).data

    // Galería y adjuntos

    /**
     * Imágenes clínicas de la organización activa, con búsqueda por texto (paciente, cédula,
     * diagnóstico, CIE-10 o fecha) y, opcionalmente, de un solo paciente (PAPER §24.2.1).
     */
    suspend fun galeria(texto: String = "", paciente: String? = null, limite: Int = 60, desde: Int = 0): RespuestaGaleria =
        cliente.get(
            "/api/bot/galeria",
            "limit" to limite.toString(),
            "offset" to desde.toString(),
            "q" to texto.trim().ifEmpty { null },
            "patient_id" to paciente,
        )

    suspend fun subirImagen(jpeg: ByteArray, nombre: String): Adjunto =
        cliente.subir("/api/attachments", jpeg, nombre, "image/jpeg")

    // Consentimientos del paciente (PAPER §31)

    suspend fun consents(paciente: String): ConsentList =
        cliente.get("/api/bot/consentimientos", "patient_id" to paciente)

    /**
     * Un registro `consent` por foto ya subida (`subirImagen`). Subir es la acción explícita del
     * usuario: cepi-bot lo guarda sin pedir sí/no. `tipo`: `informado` o `privacidad_datos`.
     */
    suspend fun saveConsents(paciente: String, tipo: String, adjuntos: List<String>): ConsentSaveResult =
        cliente.post("/api/bot/consentimientos", consentsBody(paciente, tipo, adjuntos))

    // Próximos controles de los pacientes (PAPER §33)

    /**
     * Los controles de la org activa. Sin rango, la ventana del servidor (atrasados y próximos 90
     * días); con `from`–`to`, los de esos días (el Calendario, PAPER §40).
     */
    suspend fun followUps(from: LocalDate? = null, to: LocalDate? = null): FollowUpList =
        cliente.get("/api/bot/controles", "from" to from?.toString(), "to" to to?.toString())

    // Calendario (PAPER §40)

    /** Eventos que tocan `from`–`to` (tope 92 días). Sin cancelados salvo que se pidan. */
    suspend fun calendarEvents(
        from: LocalDate,
        to: LocalDate,
        entityId: String? = null,
        kind: String? = null,
        userId: String? = null,
    ): CalendarEventList =
        cliente.get(
            "/api/calendar/events",
            "entity_id" to entityId,
            "from" to from.toString(),
            "to" to to.toString(),
            "kind" to kind,
            "user_id" to userId,
        )

    /** Exige `calendar:write`; avisa a los participantes. */
    suspend fun createCalendarEvent(payload: JsonObject): CalendarEvent =
        cliente.post<Uno<CalendarEvent>>("/api/calendar/events", payload).data

    /** Reprograma o edita; `participants` reemplaza la lista. También `status: done|scheduled`. */
    suspend fun updateCalendarEvent(id: String, patch: JsonObject): CalendarEvent =
        cliente.patch<Uno<CalendarEvent>>("/api/calendar/events/$id", patch).data

    suspend fun cancelCalendarEvent(id: String, reason: String) {
        cliente.post<JsonObject>("/api/calendar/events/$id/cancel", buildJsonObject {
            if (reason.isNotBlank()) put("reason", reason.trim())
        })
    }

    /** Pacientes por id (con los archivados), para poner nombre a los eventos del calendario. */
    suspend fun patientsByIds(ids: List<String>): List<Registro> {
        if (ids.isEmpty()) return emptyList()
        return cliente.get<Lista<Registro>>(
            "/api/entities",
            "type" to "business",
            "entity_id" to DEFINICION_PACIENTE,
            "ids" to ids.joinToString(","),
            "active" to "all",
            "limit" to ids.size.toString(),
        ).data
    }

    // Reportes (PAPER §41)

    /** Consultas agrupadas (`mode=groups`): cifras, grupos para el gráfico y las consultas. */
    suspend fun reportGroups(params: List<Pair<String, String>>): GroupsReport =
        cliente.get("/api/bot/reportes", *params.toTypedArray())

    /** El listado de pacientes (`mode=patients`). */
    suspend fun reportPatients(params: List<Pair<String, String>>): PatientsReport =
        cliente.get("/api/bot/reportes", *params.toTypedArray())

    /** Los diagnósticos que existen en las consultas de la org. */
    suspend fun reportDiagnoses(): List<ReportOption> = cliente.get<Lista<ReportOption>>("/api/bot/reportes/diagnosticos").data

    /** Las ciudades / sectores de los pacientes de la org. */
    suspend fun reportCities(): List<ReportOption> = cliente.get<Lista<ReportOption>>("/api/bot/reportes/ciudades").data

    // Fotos de la lesión desde Imágenes (PAPER §31.3)

    /** Registra fotos ya subidas en la consulta (mismo alta que el grupo 4.7 de la ficha). */
    suspend fun saveLesionPhotos(patientId: String, episodeId: String, attachmentIds: List<String>): LesionPhotosResult =
        cliente.post("/api/bot/imagenes-lesion", lesionPhotosBody(patientId, episodeId, attachmentIds))

    // Avisos y push

    /** La bandeja es personal: aunque el rol lea todos, se pide solo lo del usuario (como la web). */
    suspend fun recordatorios(usuario: String): List<Recordatorio> =
        cliente.get<Lista<Recordatorio>>("/api/reminders", "owner_user_id" to usuario).data

    suspend fun completarRecordatorio(id: String) {
        cliente.post<Confirmacion>("/api/reminders/$id/complete", buildJsonObject {})
    }

    suspend fun pacienteDeAviso(entidad: String): PacienteDeAviso = cliente.get("/api/review-queue/patient/$entidad")

    suspend fun registrarDispositivo(token: String) {
        cliente.post<Confirmacion>("/api/push/device-token", buildJsonObject {
            put("platform", "android")
            put("token", token)
        })
    }

    suspend fun olvidarDispositivo(token: String) {
        cliente.delete<Confirmacion>("/api/push/device-token", buildJsonObject { put("token", token) })
    }

    /** Dónde está el archivo de un adjunto; lo pide el cargador de imágenes con el token. */
    fun urlAdjunto(id: String): String = cliente.url("/api/attachments/$id/file").toString()

    companion object {
        const val DEFINICION_PACIENTE = "11000000-0000-0000-0000-000000000000"
        const val DEFINICION_EPISODIO = "12000000-0000-0000-0000-000000000000"
        const val PERMISO_BORRAR_PACIENTE = "entity:$DEFINICION_PACIENTE:record:delete"

        /** El cuerpo de `POST /api/bot/interconsulta/responder`. Sin red, para probarlo. */
        fun answerConsultationBody(
            episodio: String,
            recomendacion: String,
            diagnostico: String,
            tratamiento: String,
            observaciones: String,
            /** Vacío si no se eligió (PAPER §34): el backend no toca la prioridad. */
            prioridad: String = "",
        ): JsonObject = buildJsonObject {
            put("episode_id", episodio)
            put("recomendacion", recomendacion)
            put("diagnostico", diagnostico)
            put("tratamiento", tratamiento)
            put("observaciones", observaciones)
            put("prioridad", prioridad)
        }

        /**
         * El cuerpo de `POST /api/bot/chat`. `quiet`: bot en silencio (🤖), guarda en la ficha y
         * no pregunta. Sin red, para probarlo.
         */
        fun chatBody(mensaje: String, sesion: String?, explicito: Boolean = false, quiet: Boolean = false): JsonObject =
            buildJsonObject {
                put("message", mensaje)
                if (sesion != null) put("session_id", sesion)
                if (explicito) put("explicit", true)
                if (quiet) put("quiet", true)
            }

        /** El cuerpo de `POST /api/bot/ficha/grupo` para la prioridad de la franja. Sin red, para probarlo. */
        fun priorityGroupBody(episodeId: String, patientId: String?, value: ClinicalPriority): JsonObject =
            fichaGroupBody("g_prioridad", buildJsonObject { put("prioridad", value.value) }, episodeId, patientId)

        /** El cuerpo de `PUT /api/entities/:id` que quita la prioridad. Sin red, para probarlo. */
        fun clearPriorityBody(): JsonObject = buildJsonObject {
            put("record_type", "business")
            putJsonObject("data") { put("prioridad", JsonNull) }
        }

        /** El cuerpo de `POST /api/bot/imagenes-lesion`. Sin red, para probarlo. */
        fun lesionPhotosBody(patientId: String, episodeId: String, attachmentIds: List<String>): JsonObject = buildJsonObject {
            put("patient_id", patientId)
            put("episode_id", episodeId)
            putJsonArray("attachment_ids") { attachmentIds.forEach { add(JsonPrimitive(it)) } }
        }

        /** El cuerpo de `POST /api/entities/:id/complete_review` para «Revisado». Sin red, para probarlo. */
        fun markReviewedBody(): JsonObject = buildJsonObject { put("only_mine", true) }

        /** El cuerpo de `POST /api/entities/:id/claim`: solo una consulta `enviada` cambia de estado. */
        fun claimBody(status: String?): JsonObject = buildJsonObject {
            if (status == "enviada") put("status_value", "en_triage")
        }

        /** El cuerpo de `POST /api/bot/episodio/cerrar`. Sin red, para probarlo. */
        fun closeConsultationBody(episodeId: String): JsonObject = buildJsonObject { put("episode_id", episodeId) }

        /** El cuerpo de `POST /api/reads/unread`. Sin red, para probarlo. */
        fun unreadBody(ids: List<String>): JsonObject = buildJsonObject {
            putJsonArray("ids") { ids.forEach { add(JsonPrimitive(it)) } }
        }

        /** El cuerpo de `PUT /api/notifications/settings/:event`. Sin red, para probarlo. */
        fun subscriptionBody(subscribed: Boolean, scope: String?): JsonObject = buildJsonObject {
            put("subscribed", subscribed)
            if (scope != null) put("scope", scope)
        }

        /** El cuerpo de `POST /api/bot/episodio/alta`. Sin red, para probarlo. */
        fun dischargeBody(episodio: String, nota: String): JsonObject = buildJsonObject {
            put("episode_id", episodio)
            put("nota", nota.trim())
        }

        /**
         * El cuerpo de `POST /api/bot/episodio/evolucion`. Lo vacío no se manda: el backend pone
         * hoy en Ecuador si falta la fecha y solo vuelca al episodio lo que trae. Sin red, para
         * probarlo.
         */
        fun addEvolutionBody(
            episodeId: String,
            fecha: String?,
            hallazgos: String?,
            diagnostico: String?,
            tratamiento: String?,
            observaciones: String?,
            proximoControlFecha: String?,
            proximoControlMotivo: String?,
        ): JsonObject = buildJsonObject {
            put("episode_id", episodeId)
            listOf(
                "fecha" to fecha,
                "hallazgos" to hallazgos,
                "diagnostico" to diagnostico,
                "tratamiento" to tratamiento,
                "observaciones" to observaciones,
                "proximo_control_fecha" to proximoControlFecha,
                "proximo_control_motivo" to proximoControlMotivo,
            ).forEach { (key, value) -> value?.trim()?.takeIf { it.isNotEmpty() }?.let { put(key, it) } }
        }

        /** El cuerpo de `POST /api/bot/evolucion/editar`. Vacío borra las observaciones. */
        fun editEvolutionBody(evolutionId: String, observaciones: String): JsonObject = buildJsonObject {
            put("evolution_id", evolutionId)
            put("observaciones", observaciones.trim())
        }

        /**
         * El cuerpo de `POST /api/bot/evolucion/editar` desde el formulario: `evolution_id` si la
         * evolución está registrada, si no `episode_id`. Cada cambio va recortado; vacío borra el
         * campo. Sin red, para probarlo.
         */
        fun editEvolutionBody(evolutionId: String?, episodeId: String, changes: Map<String, String>): JsonObject =
            buildJsonObject {
                if (evolutionId != null) put("evolution_id", evolutionId) else put("episode_id", episodeId)
                changes.forEach { (key, value) -> put(key, value.trim()) }
            }

        /** El cuerpo de `POST /api/groups/:slug/shifts`. Sin red, para probarlo. */
        fun shiftBody(userId: String, startsOn: LocalDate, endsOn: LocalDate): JsonObject = buildJsonObject {
            put("user_id", userId)
            put("starts_on", startsOn.toString())
            put("ends_on", endsOn.toString())
        }

        /** El cuerpo de `POST /api/bot/consentimientos`. Sin red, para probarlo. */
        fun consentsBody(paciente: String, tipo: String, adjuntos: List<String>): JsonObject = buildJsonObject {
            put("patient_id", paciente)
            put("tipo", tipo)
            putJsonArray("attachment_ids") { adjuntos.forEach { add(JsonPrimitive(it)) } }
        }

        /** El cuerpo de `POST /api/bot/ficha/grupo` para las observaciones. Sin red, para probarlo. */
        fun observationsBody(paciente: String, episodio: String, texto: String): JsonObject =
            fichaGroupBody("g_7", buildJsonObject { put("observaciones", texto) }, episodio, paciente)

        /** El cuerpo de `POST /api/bot/ficha/grupo`. Sin red, para probarlo. */
        fun fichaGroupBody(groupId: String, data: JsonObject, episodeId: String?, patientId: String?): JsonObject =
            buildJsonObject {
                put("group_id", groupId)
                put("data", data)
                if (episodeId != null) put("episode_id", episodeId)
                if (patientId != null) put("patient_id", patientId)
            }
    }
}
