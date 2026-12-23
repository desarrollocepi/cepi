import Foundation

/// Los endpoints que usa la app, con tipos. Contrato completo en PAPER §24.4.
struct CEPIAPI: Sendable {
    static let definicionPaciente = "11000000-0000-0000-0000-000000000000"
    static let definicionEpisodio = "12000000-0000-0000-0000-000000000000"

    let cliente: APIClient

    // MARK: Sesión

    func login(email: String, password: String) async throws -> SesionRespuesta {
        try await cliente.post("/api/auth/login", json: ["email": email, "password": password])
    }

    /// Cambia el ID token de Google por la sesión de CEPI (cuenta nueva → rol pendiente).
    func loginGoogle(idToken: String) async throws -> SesionRespuesta {
        try await cliente.post("/api/auth/google", json: ["credential": idToken])
    }

    func yo() async throws -> SesionRespuesta {
        try await cliente.get("/api/auth/me")
    }

    /// Acepta los términos de uso en la versión mostrada (PAPER §37); reemite el token.
    func acceptTerms(version: String) async throws -> SesionRespuesta {
        try await cliente.post("/api/auth/me/terms", json: ["version": version])
    }

    func cambiarOrganizacion(_ id: String) async throws -> TokenRespuesta {
        try await cliente.post("/api/orgs/switch", json: ["org_id": id])
    }

    /// Borra la cuenta propia (App Store 5.1.1(v)). Sin `confirm: true` en el cuerpo el
    /// backend no borra nada. Las historias clínicas se conservan (PAPER §24.7).
    func eliminarCuenta() async throws {
        let _: Confirmacion = try await cliente.delete("/api/auth/me", json: ["confirm": true])
    }

    // MARK: Pacientes

    /// Todos de una vez, como `listPatients` en la web: 500 filas son pocas para una `List`
    /// y así la búsqueda es local e instantánea. La PII llega redactada según el rol.
    func pacientes(limite: Int = 500) async throws -> [Registro] {
        let lista: Lista<Registro> = try await cliente.get("/api/entities", query: [
            URLQueryItem(name: "type", value: "business"),
            URLQueryItem(name: "entity_id", value: Self.definicionPaciente),
            URLQueryItem(name: "limit", value: String(limite)),
        ])
        return lista.data
    }

    /// Alta mínima; `title` = "Nombre Apellidos" para que sea ubicable por nombre en el ERP.
    /// El celular va en `telefono` (PAPER §36.1); el email solo si se escribió.
    func crearPaciente(nombre: String, apellidos: String, cedula: String, celular: String, email: String = "") async throws -> Registro {
        var data = ["nombre": nombre, "apellidos": apellidos, "cedula": cedula, "telefono": celular]
        if !email.isEmpty { data["email"] = email }
        let alta = AltaRegistro(
            definicion: Self.definicionPaciente,
            title: "\(nombre) \(apellidos)".trimmingCharacters(in: .whitespaces),
            data: data
        )
        let creado: Uno<Registro> = try await cliente.post("/api/entities", json: alta)
        return creado.data
    }

    func colaRevision() async throws -> [String: PendienteRevision] {
        let cola: ColaRevision = try await cliente.get("/api/review-queue")
        return cola.porPaciente
    }

    /// A cargo de cada paciente y los «míos» (PAPER §39).
    func asignaciones() async throws -> Asignaciones {
        try await cliente.get("/api/patient-assignments")
    }

    // MARK: Hilo y chat

    /// El hilo del paciente: los mensajes de todos los profesionales y del bot, en orden.
    func hilo(paciente: String) async throws -> [MensajeHilo] {
        try await hiloDelCaso(paciente: paciente).mensajes
    }

    /// El hilo con los eventos del caso (con enlace) y sus participantes (PAPER §46).
    func hiloDelCaso(paciente: String) async throws -> HiloRespuesta {
        try await cliente.get("/api/patient-thread", query: [
            URLQueryItem(name: "patient_id", value: paciente),
            URLQueryItem(name: "events", value: "1"),
        ])
    }

    /// Qué paciente tengo abierto (`nil` al salir), cada 30 s (PAPER §46.4).
    func reportarPresencia(_ entidad: String?) async throws {
        let _: RespuestaOk = try await cliente.post("/api/presence", json: ["entity_id": entidad])
    }

    func presencia(_ entidad: String) async throws -> Presencia {
        try await cliente.get("/api/presence", query: [URLQueryItem(name: "entity_id", value: entidad)])
    }

    func sesionesBot(paciente: String) async throws -> [SesionBot] {
        let respuesta: SesionesBot = try await cliente.get("/api/bot/sessions", query: [
            URLQueryItem(name: "patient_id", value: paciente),
        ])
        return respuesta.sesiones
    }

    /// `explicito`: lo disparó el usuario desde un botón (derivar, enviar caso…), así que el
    /// bot lo ejecuta sin pedir sí/no.
    /// `silencio`: el toggle 🤖 está apagado; el bot guarda en la ficha sin hacer preguntas.
    func chat(_ mensaje: String, sesion: String?, explicito: Bool = false, silencio: Bool = false) async throws -> RespuestaChat {
        try await cliente.post(
            "/api/bot/chat",
            json: TurnoChat(message: mensaje, sessionId: sesion, formulario: nil, explicit: explicito, quiet: silencio),
        )
    }

    /// Un envío estructurado (`ficha_grp_*`, `ficha_goto`, `ficha_save`): no lleva texto, es la
    /// acción explícita del usuario y el bot la guarda sin pedir sí/no.
    func enviarFormulario(
        _ formId: String, datos: [String: JSONValor], sesion: String?, episodio: String? = nil
    ) async throws -> RespuestaChat {
        let envio = EnvioFormulario(formId: formId, data: datos, episodeId: episodio)
        return try await cliente.post("/api/bot/chat", json: TurnoChat(message: "", sessionId: sesion, formulario: envio))
    }

    /// La ficha editable (PAPER §24.2.1): los grupos en orden con su formulario prellenado.
    /// Hace falta al menos uno de los dos ids; sin consulta salen solo los datos del paciente.
    func fullFicha(episode: String?, patient: String?) async throws -> FullFicha {
        var query: [URLQueryItem] = []
        if let episode { query.append(URLQueryItem(name: "episode_id", value: episode)) }
        if let patient { query.append(URLQueryItem(name: "patient_id", value: patient)) }
        return try await cliente.get("/api/bot/ficha", query: query)
    }

    /// Guarda un grupo de la ficha desde la sección Ficha. Acción explícita: sin gate. Un 400
    /// (campo desconocido, grupo de fotos) llega como `APIError` con el motivo del bot.
    func saveFichaGroup(_ save: FichaGroupSave) async throws -> FichaGroupSaveResult {
        try await cliente.post("/api/bot/ficha/grupo", json: save)
    }

    /// Guarda las observaciones de una ficha desde la evolución (PAPER §28.3). Un fallo llega
    /// como `APIError` con el mensaje del bot.
    func saveObservations(episodio: String, paciente: String, texto: String) async throws {
        let _: Confirmacion = try await cliente.post(
            "/api/bot/ficha/grupo",
            json: ObservationsSave(episodio: episodio, paciente: paciente, texto: texto),
        )
    }

    /// Agrega una evolución (cita) a la ficha (PAPER §28.4). Acción explícita: sin gate. Un
    /// 400 (sin contenido) o 409 (ficha de alta) llega como `APIError` con el motivo del bot.
    func addEvolution(_ evolution: EvolutionCreate) async throws -> EvolutionCreateResult {
        try await cliente.post("/api/bot/episodio/evolucion", json: evolution)
    }

    /// Edita las observaciones de una evolución registrada (PAPER §28.4). La fila armada (sin
    /// `evolution_id`) sigue por `saveObservations` (`g_7`).
    func editEvolution(id: String, observaciones: String) async throws {
        try await editEvolution(EvolutionEdit(evolutionId: id, observaciones: observaciones))
    }

    /// Guarda el formulario de una evolución (PAPER §28.4.1). Acción explícita: sin gate. Un 400
    /// (ficha de alta con próximo control, fecha inválida) llega como `APIError` con el motivo
    /// del bot en español.
    @discardableResult
    func editEvolution(_ edit: EvolutionEdit) async throws -> EvolutionCreateResult {
        try await cliente.post("/api/bot/evolucion/editar", json: edit)
    }

    /// El especialista responde la interconsulta (PAPER §30.2). Acción explícita: sin gate.
    /// Un 400/409 llega como `APIError` con el motivo del bot en español.
    func answerInterconsulta(_ respuesta: InterconsultaAnswer) async throws -> InterconsultaAnswerResult {
        try await cliente.post("/api/bot/interconsulta/responder", json: respuesta)
    }

    /// «Dar de alta» (PAPER §35.2). Acción explícita: sin gate. Un 409 (ya estaba de alta)
    /// llega como `APIError` con el motivo del bot en español.
    func dischargePatient(_ alta: PatientDischargeRequest) async throws {
        let _: Confirmacion = try await cliente.post("/api/bot/episodio/alta", json: alta)
    }

    // MARK: Consentimientos

    /// Las fotos firmadas del consentimiento informado y del de privacidad (PAPER §31.2).
    func consents(patient: String) async throws -> ConsentList {
        try await cliente.get("/api/bot/consentimientos", query: [
            URLQueryItem(name: "patient_id", value: patient),
        ])
    }

    /// Registra fotos ya subidas (`subirImagen`) como consentimiento del paciente. Sin gate.
    func saveConsents(patient: String, type: ConsentType, attachmentIds: [String]) async throws -> ConsentSaveResult {
        try await cliente.post(
            "/api/bot/consentimientos",
            json: ConsentSave(patientId: patient, type: type, attachmentIds: attachmentIds),
        )
    }

    // MARK: Derivar

    func grupos() async throws -> [GrupoDerivacion] {
        let lista: Lista<GrupoDerivacion> = try await cliente.get("/api/groups")
        return lista.data
    }

    func miembros(grupo slug: String) async throws -> [MiembroGrupo] {
        let lista: Lista<MiembroGrupo> = try await cliente.get("/api/groups/\(slug)/members")
        return lista.data
    }

    /// A quién está derivado el episodio ahora mismo (pendientes) y quién ya marcó
    /// «Revisado» en la derivación vigente (PAPER §38.1).
    func derivaciones(episodio id: String) async throws -> Derivaciones {
        try await cliente.get("/api/review-queue/entity/\(id)")
    }

    /// «Revisado» (PAPER §38.1): cierra solo la revisión abierta de quien llama; los demás
    /// revisores siguen pendientes. Acción explícita: sin gate. Sin revisión propia abierta
    /// responde ok con `cleared = 0`.
    @discardableResult
    func markReviewed(episode id: String) async throws -> ReviewCompleteResult {
        let r: Uno<ReviewCompleteResult> = try await cliente.post(
            "/api/entities/\(id)/complete_review", json: ReviewCompleteRequest(onlyMine: true)
        )
        return r.data
    }

    /// «🙋 Revisar» (PAPER §38.6): anota en el chatter «En revisión por X.». No cambia el
    /// responsable, ni el estado, ni las revisiones o derivaciones de otros. Sin gate.
    @discardableResult
    func startReview(episode id: String) async throws -> ReviewStartResult {
        let r: Uno<ReviewStartResult> = try await cliente.post("/api/entities/\(id)/start_review", json: EmptyBody())
        return r.data
    }

    /// Reclamar (PAPER §38.3): quien llama queda a cargo de la consulta. Ya no lo usa
    /// «🙋 Revisar» (§38.6); queda para el comando `reclamar`. Acción explícita:
    /// sin gate. Un 409 (la tiene otro y no se puede reasignar) llega como `APIError` con el
    /// motivo del backend.
    @discardableResult
    func claim(episode id: String, _ request: ClaimRequest) async throws -> ClaimResult {
        let r: Uno<ClaimResult> = try await cliente.post("/api/entities/\(id)/claim", json: request)
        return r.data
    }

    // MARK: Turnos (PAPER §32)

    /// Los turnos del grupo que tocan `[from, to]` y el «hoy» del servidor.
    func shifts(group slug: String, from: String, to: String) async throws -> ShiftList {
        try await cliente.get("/api/groups/\(slug)/shifts", query: [
            URLQueryItem(name: "from", value: from),
            URLQueryItem(name: "to", value: to),
        ])
    }

    /// Asigna a alguien al grupo entre dos días (`groups:manage_shifts`). Un 400/403/404 llega
    /// como `APIError` con el motivo del backend.
    func createShift(group slug: String, _ shift: ShiftCreate) async throws -> Shift {
        let creado: Uno<Shift> = try await cliente.post("/api/groups/\(slug)/shifts", json: shift)
        return creado.data
    }

    func deleteShift(group slug: String, id: String) async throws {
        let _: Confirmacion = try await cliente.delete("/api/groups/\(slug)/shifts/\(id)")
    }

    // MARK: Registros

    func entidad(_ id: String) async throws -> Registro {
        let uno: Uno<Registro> = try await cliente.get("/api/entities/\(id)")
        return uno.data
    }

    /// Las consultas del paciente, de la más nueva a la más vieja.
    func episodios(paciente: String) async throws -> [Registro] {
        let lista: Lista<Registro> = try await cliente.get("/api/entities", query: [
            URLQueryItem(name: "type", value: "business"),
            URLQueryItem(name: "entity_id", value: Self.definicionEpisodio),
            URLQueryItem(name: "limit", value: "100"),
            URLQueryItem(name: "filter[patient_id]", value: paciente),
        ])
        return lista.data.sorted { ($0["fecha"] ?? "") > ($1["fecha"] ?? "") }
    }

    /// Ficha de evolución (PAPER §28.4): una fila por evolución de cada ficha, fichas de la más
    /// nueva a la más vieja y, dentro, evoluciones de la más nueva a la más vieja. Con
    /// `episodio`, solo esa ficha.
    func evolucion(paciente: String, episodio: String? = nil) async throws -> [FilaEvolucion] {
        var query = [URLQueryItem(name: "patient_id", value: paciente)]
        if let episodio { query.append(URLQueryItem(name: "episode_id", value: episodio)) }
        let lista: Lista<FilaEvolucion> = try await cliente.get("/api/patient-evolution", query: query)
        return lista.data
    }

    /// Búsqueda de texto en una definición, paginada (campo `entity_search`).
    func buscar(definicion: String, texto: String, desde: Int, limite: Int) async throws -> [Registro] {
        let lista: Lista<Registro> = try await cliente.get("/api/entities", query: [
            URLQueryItem(name: "type", value: "business"),
            URLQueryItem(name: "entity_id", value: definicion),
            URLQueryItem(name: "q", value: texto),
            URLQueryItem(name: "limit", value: String(limite)),
            URLQueryItem(name: "offset", value: String(desde)),
        ])
        return lista.data
    }

    func buscarCIE10(_ texto: String) async throws -> [ResultadoCIE] {
        let respuesta: BusquedaCIE = try await cliente.get("/api/icd10/search", query: [
            URLQueryItem(name: "q", value: texto),
        ])
        return respuesta.results
    }

    // MARK: Controles (PAPER §33)

    /// Los próximos controles de los pacientes (por defecto 30 días atrás a 90 adelante) y el
    /// «hoy» del servidor. El alcance por organización y la PII los pone TodoERP con el JWT.
    func controls(from: String? = nil, to: String? = nil) async throws -> ControlList {
        var query: [URLQueryItem] = []
        if let from { query.append(URLQueryItem(name: "from", value: from)) }
        if let to { query.append(URLQueryItem(name: "to", value: to)) }
        return try await cliente.get("/api/bot/controles", query: query)
    }

    // MARK: Prioridad clínica (PAPER §34)

    /// Elige la prioridad del episodio por el mismo camino que el grupo `g_prioridad` de la ficha.
    func setEpisodePriority(_ priority: ClinicalPriority, episode: String, patient: String?) async throws {
        _ = try await saveFichaGroup(FichaGroupSave(
            groupId: "g_prioridad", data: ["prioridad": .texto(priority.rawValue)],
            episodeId: episode, patientId: patient
        ))
    }

    /// «✕»: el guardado por grupo descarta un vacío, así que se escribe `null` directo.
    func clearEpisodePriority(episode: String) async throws {
        let _: EntityUpdated = try await cliente.put("/api/entities/\(episode)", json: EpisodePriorityClear())
    }

    // MARK: Calendario (PAPER §40)

    /// Eventos que tocan `[from, to]` (tope 92 días).
    func calendarEvents(
        from: String, to: String, kind: String? = nil, userId: String? = nil, entityId: String? = nil
    ) async throws -> CalendarEventList {
        var query: [URLQueryItem] = []
        if let entityId { query.append(URLQueryItem(name: "entity_id", value: entityId)) }
        query.append(URLQueryItem(name: "from", value: from))
        query.append(URLQueryItem(name: "to", value: to))
        if let kind { query.append(URLQueryItem(name: "kind", value: kind)) }
        if let userId { query.append(URLQueryItem(name: "user_id", value: userId)) }
        return try await cliente.get("/api/calendar/events", query: query)
    }

    func createCalendarEvent(_ payload: CalendarEventPayload) async throws {
        let _: CalendarSaved = try await cliente.post("/api/calendar/events", json: payload)
    }

    /// Reprograma (`participants` reemplaza la lista). El tipo no cambia: va sin `kind`.
    func updateCalendarEvent(id: String, _ payload: CalendarEventPayload) async throws {
        var patch = payload
        patch.kind = nil
        let _: CalendarSaved = try await cliente.patch("/api/calendar/events/\(id)", json: patch)
    }

    /// «Marcar realizada» / «Volver a agendada».
    func setCalendarEventStatus(id: String, done: Bool) async throws {
        let _: CalendarSaved = try await cliente.patch(
            "/api/calendar/events/\(id)", json: CalendarStatusPatch(status: done ? "done" : "scheduled")
        )
    }

    func cancelCalendarEvent(id: String, reason: String) async throws {
        let _: CalendarSaved = try await cliente.post(
            "/api/calendar/events/\(id)/cancel", json: CalendarCancelBody(reason: reason)
        )
    }

    /// Pacientes por id, en lote: el nombre visible de los eventos.
    func patients(ids: [String]) async throws -> [Registro] {
        guard !ids.isEmpty else { return [] }
        let lista: Lista<Registro> = try await cliente.get("/api/entities", query: [
            URLQueryItem(name: "type", value: "business"),
            URLQueryItem(name: "entity_id", value: Self.definicionPaciente),
            URLQueryItem(name: "ids", value: ids.joined(separator: ",")),
            URLQueryItem(name: "active", value: "all"),
            URLQueryItem(name: "limit", value: String(ids.count)),
        ])
        return lista.data
    }

    // MARK: Reportes (PAPER §41)

    /// `mode=groups` con los parámetros de `ReportQuery.items`.
    func report(_ query: [URLQueryItem]) async throws -> ReportResult {
        try await cliente.get("/api/bot/reportes", query: query)
    }

    /// `mode=patients`.
    func reportPatients(_ query: [URLQueryItem]) async throws -> ReportPatientList {
        try await cliente.get("/api/bot/reportes", query: query)
    }

    func reportDiagnoses() async throws -> [ReportFilterOption] {
        let lista: Lista<ReportFilterOption> = try await cliente.get("/api/bot/reportes/diagnosticos")
        return lista.data
    }

    func reportCities() async throws -> [ReportFilterOption] {
        let lista: Lista<ReportFilterOption> = try await cliente.get("/api/bot/reportes/ciudades")
        return lista.data
    }

    // MARK: Fotos de la lesión (PAPER §31.3)

    /// Registra fotos ya subidas en la consulta (mismo alta que el grupo 4.7). Sin gate.
    func saveLesionPhotos(patient: String, episode: String, attachmentIds: [String]) async throws -> LesionPhotosResult {
        try await cliente.post(
            "/api/bot/imagenes-lesion",
            json: LesionPhotosSave(patientId: patient, episodeId: episode, attachmentIds: attachmentIds)
        )
    }

    // MARK: Galería

    /// Imágenes clínicas de la organización activa, con búsqueda por texto (paciente, cédula,
    /// diagnóstico, CIE-10 o fecha) y, opcionalmente, de un solo paciente (PAPER §24.2.1).
    func galeria(
        texto: String = "", paciente: String? = nil, limite: Int = 60, desde: Int = 0
    ) async throws -> RespuestaGaleria {
        var query = [
            URLQueryItem(name: "limit", value: String(limite)),
            URLQueryItem(name: "offset", value: String(desde)),
        ]
        let buscado = texto.trimmingCharacters(in: .whitespaces)
        if !buscado.isEmpty { query.append(URLQueryItem(name: "q", value: buscado)) }
        if let paciente { query.append(URLQueryItem(name: "patient_id", value: paciente)) }
        return try await cliente.get("/api/bot/galeria", query: query)
    }

    /// Borrado suave del paciente (D-Aux-23): solo lo permite el backend a quien tiene el
    /// permiso. La historia clínica no se pierde y el registro reaparece si se crea de nuevo.
    func eliminarPaciente(_ id: String) async throws {
        let _: Confirmacion = try await cliente.delete("/api/entities/\(id)")
    }

    func subirImagen(_ jpeg: Data, nombre: String) async throws -> Adjunto {
        try await cliente.subir("/api/attachments", archivo: jpeg, nombre: nombre, mime: "image/jpeg")
    }

    func archivo(adjunto id: String) async throws -> Data {
        try await cliente.datos("/api/attachments/\(id)/file")
    }
}

private struct TurnoChat: Encodable, Sendable {
    let message: String
    let sessionId: String?
    let formulario: EnvioFormulario?
    var explicit: Bool = false
    var quiet: Bool = false

    enum CodingKeys: String, CodingKey {
        case message, explicit, quiet
        case sessionId = "session_id"
        case formulario = "form_submission"
    }

    // `quiet` solo viaja cuando es `true`, como en la web.
    func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(message, forKey: .message)
        try c.encodeIfPresent(sessionId, forKey: .sessionId)
        try c.encodeIfPresent(formulario, forKey: .formulario)
        try c.encode(explicit, forKey: .explicit)
        if quiet { try c.encode(true, forKey: .quiet) }
    }
}

private struct EnvioFormulario: Encodable, Sendable {
    let formId: String
    let data: [String: JSONValor]
    let episodeId: String?

    enum CodingKeys: String, CodingKey {
        case data
        case formId = "form_id"
        case episodeId = "episode_id"
    }
}

private struct AltaRegistro: Encodable, Sendable {
    let definicion: String
    let title: String
    let data: [String: String]

    enum CodingKeys: String, CodingKey {
        case recordType = "record_type"
        case definicion = "entity_id"
        case title, data, active
    }

    func encode(to encoder: any Encoder) throws {
        var contenedor = encoder.container(keyedBy: CodingKeys.self)
        try contenedor.encode("business", forKey: .recordType)
        try contenedor.encode(definicion, forKey: .definicion)
        try contenedor.encode(title, forKey: .title)
        try contenedor.encode(data, forKey: .data)
        try contenedor.encode(true, forKey: .active)
    }
}
