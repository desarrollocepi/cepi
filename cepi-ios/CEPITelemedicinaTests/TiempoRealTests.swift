import Foundation
import Testing
@testable import CEPITelemedicina

/// PAPER §43 en iOS, paridad con la web: avisos en vivo (§43.2), no leídos (§43.4), «Cerrar»
/// (§43.5), configuración de notificaciones (§43.3) y Dg primario / especialista (§43.6).
@MainActor
struct TiempoRealTests {
    private func api(_ servidor: ServidorFalso) -> CEPIAPI {
        let red = URLSessionConfiguration.ephemeral
        red.protocolClasses = [ProtocoloFalso.self]
        let base = URL(string: "https://\(servidor.host)")!
        let credenciales = Credenciales(cuenta: "prueba-\(UUID().uuidString)")
        return CEPIAPI(cliente: APIClient(base: base, baseBot: base, credenciales: credenciales, configuracion: red))
    }

    private func json(_ servidor: ServidorFalso, _ clave: String) throws -> [String: Any] {
        let cuerpo = try #require(servidor.cuerpo(de: clave))
        return try #require(try JSONSerialization.jsonObject(with: cuerpo) as? [String: Any])
    }

    private func registro(_ id: String, _ nombre: String) throws -> Registro {
        try JSONDecoder().decode(Registro.self, from: Data(#"{"id":"\#(id)","data":{"nombre":"\#(nombre)"}}"#.utf8))
    }

    // MARK: §43.2 Avisos en vivo

    @Test func elParserArmaHelloYChangeAunqueLinesSeSalteLasVacias() {
        var parser = SSELineParser()
        #expect(parser.feed(": ping") == nil)
        #expect(parser.feed("event: hello") == nil)
        #expect(parser.feed(#"data: {"user_id":"u1"}"#) == .init(event: "hello", data: #"{"user_id":"u1"}"#))
        // Sin la línea vacía entre bloques (AsyncBytes.lines no la entrega).
        #expect(parser.feed("event: change") == nil)
        #expect(parser.feed("data:{\"k\":\"entity_change\"}\r") == .init(event: "change", data: #"{"k":"entity_change"}"#))
        // Un `data:` sin `event:` antes es `message`.
        #expect(parser.feed(#"data: {"x":1}"#)?.event == "message")
        #expect(parser.feed("") == nil)
        #expect(parser.feed("id: 7") == nil)
    }

    @Test func elAvisoSeLeeDelJSONDelServidor() throws {
        let json = #"{"k":"entity_change","op":"update","id":"ep1","def":"12000000","org":"o1","e":null,"parent":"p1","refs":["p1",null,"u2"]}"#
        let change = try JSONDecoder().decode(LiveChange.self, from: Data(json.utf8))
        #expect(change.k == "entity_change")
        #expect(change.id == "ep1")
        #expect(change.e == nil)
        #expect(change.refs == ["p1", "u2"])
        #expect(!change.isRead)
        let minimo = try JSONDecoder().decode(LiveChange.self, from: Data(#"{"k":"entity_reads"}"#.utf8))
        #expect(minimo.isRead)
        #expect(minimo.refs.isEmpty)
    }

    @Test func touchesComoEnLaWeb() {
        let ev = LiveChange(k: "entity_change", id: "a", e: "b", parent: "c", refs: ["d"])
        #expect(ev.touches(["a"]))
        #expect(ev.touches(["b"]))
        #expect(ev.touches(["c"]))
        #expect(ev.touches(["x", "d"]))
        #expect(!ev.touches(["x"]))
        #expect(!ev.touches([String]()))
        #expect(!ev.touches([""]))
        let ids: [String?] = [nil, "c"]
        #expect(ev.touches(ids))
        // El resync toca todo, incluso sin ids.
        #expect(LiveChange.resync.touches([String]()))
    }

    @Test func reintentoCreceHasta15sY401Espera15() {
        #expect(LiveFeed.retryDelay(failures: 1, unauthorized: false) == .seconds(1))
        #expect(LiveFeed.retryDelay(failures: 2, unauthorized: false) == .seconds(2))
        #expect(LiveFeed.retryDelay(failures: 3, unauthorized: false) == .seconds(4))
        #expect(LiveFeed.retryDelay(failures: 4, unauthorized: false) == .seconds(8))
        #expect(LiveFeed.retryDelay(failures: 5, unauthorized: false) == .seconds(15))
        #expect(LiveFeed.retryDelay(failures: 40, unauthorized: false) == .seconds(15))
        #expect(LiveFeed.retryDelay(failures: 1, unauthorized: true) == .seconds(15))
        #expect(LiveFeed.watchdog == .seconds(60))
    }

    @Test func cadaOyenteRecibeLosAvisos() async {
        let feed = LiveFeed()
        let uno = feed.changes()
        let dos = feed.changes()
        feed.emit(LiveChange(k: "entity_change", id: "a"))
        var i1 = uno.makeAsyncIterator()
        var i2 = dos.makeAsyncIterator()
        #expect(await i1.next()?.id == "a")
        #expect(await i2.next()?.id == "a")
    }

    @Test func elDebouncerAgrupaLaRafaga() async throws {
        let runs = Counter()
        let d = LiveDebouncer(delay: .milliseconds(50), maxWait: .seconds(5)) { runs.value += 1 }
        for _ in 0..<5 { d.call() }
        try await Task.sleep(for: .milliseconds(300))
        #expect(runs.value == 1)
        d.call()
        d.cancel()
        try await Task.sleep(for: .milliseconds(150))
        #expect(runs.value == 1)
    }

    // MARK: §43.4 No leídos

    @Test func sinLeerSubeDentroDeSuEstadoDespuesDeRevisar() throws {
        let filas = try ["a", "b", "c", "d"].map { FilaPaciente(try registro($0, $0)) }
        let asignaciones = [
            "a": Asignacion(estado: "en_curso"), "b": Asignacion(estado: "en_curso"),
            "c": Asignacion(estado: "en_curso"), "d": Asignacion(estado: "derivada"),
        ]
        let revision = ["a": PendienteRevision(pendientes: 1, vence: "2026-12-01T10:00:00Z")]
        let unread = ["c": 2, "d": 1]
        let orden = PacientesModelo.prioritizeUnread(
            PacientesModelo.ordenar(filas, revision: revision, asignaciones: asignaciones),
            revision: revision, assignments: asignaciones, unread: unread, activeId: nil
        ).map(\.id)
        // `d` (derivada) va antes por estado; dentro de en_curso: revisar (`a`), sin leer (`c`), el resto.
        #expect(orden == ["d", "a", "c", "b"])
        // El abierto no cuenta como sin leer: no sube.
        let conAbierto = PacientesModelo.prioritizeUnread(
            PacientesModelo.ordenar(filas, revision: revision, asignaciones: asignaciones),
            revision: revision, assignments: asignaciones, unread: unread, activeId: "c"
        ).map(\.id)
        #expect(conAbierto == ["d", "a", "b", "c"])
    }

    @Test func filtroSinLeerYConteoEnElAlcance() throws {
        let filas = try ["a", "b", "c"].map { FilaPaciente(try registro($0, $0)) }
        let asignaciones = ["a": Asignacion(estado: "en_curso"), "b": Asignacion(estado: "en_curso"), "c": Asignacion(estado: "en_curso")]
        let unread = ["a": 3, "c": 1]
        let ids = PacientesModelo.filter(
            filas, query: "", scope: .all, state: nil, mine: [], assignments: asignaciones, today: "2026-12-11",
            unreadOnly: true, unread: unread, activeId: nil
        ).map(\.id)
        #expect(ids == ["a", "c"])
        #expect(PacientesModelo.unreadCount(filas, scope: .all, mine: [], unread: unread, activeId: nil) == 2)
        #expect(PacientesModelo.unreadCount(filas, scope: .mine, mine: ["a"], unread: unread, activeId: nil) == 1)
        #expect(PacientesModelo.unreadCount(filas, scope: .all, mine: [], unread: unread, activeId: "a") == 1)
        #expect(PacientesModelo.newCount("a", unread: unread, activeId: "a") == 0)
        #expect(PacientesModelo.newCount("b", unread: unread, activeId: nil) == 0)
    }

    @Test func noLeidosContraElBackend() async throws {
        let servidor = ServidorFalso()
        defer { servidor.retirar() }
        servidor.fijar("POST /api/reads/unread", .http(200, #"{"ok":true,"counts":{"p1":4}}"#))
        servidor.fijar("POST /api/reads/p1", .http(200, #"{"ok":true,"entity_id":"p1","seen_at":"2026-12-11T10:00:00Z"}"#))
        let api = api(servidor)
        #expect(try await api.unread(ids: ["p1", "p2"]) == ["p1": 4])
        #expect(try json(servidor, "POST /api/reads/unread")["ids"] as? [String] == ["p1", "p2"])
        try await api.markSeen("p1")
        #expect(servidor.pedidos.contains("POST /api/reads/p1"))
        // Sin ids no se pregunta.
        #expect(try await api.unread(ids: []).isEmpty)
    }

    @Test func abrirUnPacienteApagaSuNumeroYLoMarcaVisto() async throws {
        let servidor = ServidorFalso()
        defer { servidor.retirar() }
        servidor.fijar("GET /api/review-queue", .http(200, #"{"ok":true,"by_patient":{}}"#))
        servidor.fijar("GET /api/entities", .http(200, #"{"ok":true,"data":[{"id":"p1","data":{"nombre":"Ana"}},{"id":"p2","data":{"nombre":"Beto"}}]}"#))
        servidor.fijar("GET /api/patient-assignments", .http(200, #"{"ok":true,"assignments":{}}"#))
        servidor.fijar("POST /api/reads/unread", .http(200, #"{"ok":true,"counts":{"p1":2,"p2":1}}"#))
        servidor.fijar("POST /api/reads/p1", .http(200, #"{"ok":true}"#))
        let api = api(servidor)
        let modelo = PacientesModelo()
        await modelo.cargar(api: api)
        #expect(modelo.newCount("p1") == 2)
        #expect(modelo.unreadCount(scope: .all) == 2)
        modelo.open("p1", api: api)
        #expect(modelo.newCount("p1") == 0)
        #expect(modelo.unreadCount(scope: .all) == 1)
        try await Task.sleep(for: .milliseconds(200))
        #expect(servidor.pedidos.contains("POST /api/reads/p1"))
    }

    // MARK: §43.5 Cerrar

    @Test func motivosDeCerrarEnElOrdenDeLaWeb() {
        #expect(CloseEpisode.blockReason(episode: nil, viewingActive: true, episodeLoaded: true, episodeStatus: nil)
            == "Elige un paciente con una consulta abierta")
        #expect(CloseEpisode.blockReason(episode: "e", viewingActive: false, episodeLoaded: true, episodeStatus: "en_curso")
            == "Es una consulta anterior: solo se cierra la vigente")
        #expect(CloseEpisode.blockReason(episode: "e", viewingActive: true, episodeLoaded: false, episodeStatus: nil)
            == "Cargando el estado de la consulta…")
        #expect(CloseEpisode.blockReason(episode: "e", viewingActive: true, episodeLoaded: true, episodeStatus: "cerrado")
            == "Esta consulta ya está cerrada")
        #expect(CloseEpisode.blockReason(episode: "e", viewingActive: true, episodeLoaded: true, episodeStatus: "alta")
            == "El paciente está de alta: la consulta ya terminó")
        // Respondida se puede cerrar: responder no archiva.
        #expect(CloseEpisode.blockReason(episode: "e", viewingActive: true, episodeLoaded: true, episodeStatus: "respondida") == nil)
    }

    @Test func cerrarVaAlBotConElEpisodio() async throws {
        let servidor = ServidorFalso()
        defer { servidor.retirar() }
        servidor.fijar("POST /api/bot/episodio/cerrar",
                       .http(200, #"{"ok":true}"#),
                       .http(409, #"{"ok":false,"error":"Esta consulta ya está cerrada"}"#))
        let api = api(servidor)
        try await api.closeEpisode("ep9")
        #expect(try json(servidor, "POST /api/bot/episodio/cerrar")["episode_id"] as? String == "ep9")
        await #expect(throws: APIError.self) { try await api.closeEpisode("ep9") }
        do {
            try await api.closeEpisode("ep9")
        } catch let error as APIError {
            #expect(error.status == 409)
            #expect(error.mensaje == "Esta consulta ya está cerrada")
        }
    }

    // MARK: §43.3 Notificaciones

    static let settingsJSON = """
    {"ok":true,"org_id":"o1",
     "scopes":[{"scope":"toda_la_org","label":"Toda la organización"},{"scope":"mis_pacientes","label":"Mis pacientes"}],
     "events":[
      {"event":"derivacion_recibida","label":"Te derivan un caso","subscribable":true,
       "mandatory_reason":"Te llega siempre que te lo derivan.","always":false,"always_reason":null,"subscribed":false,"scope":null},
      {"event":"cirugia_programada","label":"Cirugía programada","subscribable":true,"mandatory_reason":"Por tu permiso.",
       "always":true,"always_reason":"Tu permiso lo vuelve obligatorio.","subscribed":false,"scope":null},
      {"event":"prioridad_cambiada","label":"Cambia la prioridad","subscribable":true,"mandatory_reason":null,
       "always":false,"always_reason":null,"subscribed":true,"scope":"toda_la_org"},
      {"event":"solo_info","label":"Informativo","subscribable":false}
     ]}
    """

    @Test func configuracionDeAvisosDelBackend() throws {
        let s = try JSONDecoder().decode(NotificationSettings.self, from: Data(Self.settingsJSON.utf8))
        #expect(s.orgId == "o1")
        #expect(s.events.count == 4)
        #expect(NotificationSettingsLogic.defaultScope(s.scopes) == "mis_pacientes")
        #expect(NotificationSettingsLogic.defaultScope([NotificationScope(scope: "x", label: "X")]) == "x")

        let derivacion = s.events[0], cirugia = s.events[1], prioridad = s.events[2], info = s.events[3]
        #expect(NotificationSettingsLogic.detail(derivacion) == "Te llega siempre que te lo derivan.")
        #expect(NotificationSettingsLogic.switchLabel(derivacion) == "Suscribirme")
        #expect(NotificationSettingsLogic.switchEnabled(derivacion, saving: false))
        #expect(!NotificationSettingsLogic.switchEnabled(derivacion, saving: true))
        #expect(!NotificationSettingsLogic.scopeEnabled(derivacion, saving: false))
        #expect(NotificationSettingsLogic.scopeHint(derivacion) == "Suscríbete para elegir de quiénes te llega")

        // Obligatorio por permiso: encendido, gris y con el candado.
        #expect(NotificationSettingsLogic.detail(cirugia) == "🔒 Tu permiso lo vuelve obligatorio.")
        #expect(NotificationSettingsLogic.switchLabel(cirugia) == "Siempre")
        #expect(!NotificationSettingsLogic.switchEnabled(cirugia, saving: false))
        #expect(!NotificationSettingsLogic.scopeEnabled(cirugia, saving: false))

        #expect(NotificationSettingsLogic.detail(prioridad) == "Solo si te suscribes.")
        #expect(NotificationSettingsLogic.switchLabel(prioridad) == "Suscrito")
        #expect(NotificationSettingsLogic.scopeEnabled(prioridad, saving: false))
        #expect(NotificationSettingsLogic.switchHint(prioridad) == "Dejar de recibirlo cuando no te nombra")

        #expect(!NotificationSettingsLogic.switchEnabled(info, saving: false))
        #expect(NotificationSettingsLogic.switchHint(info) == "A este aviso no se puede suscribir")
    }

    @Test func suscribirYDesuscribirContraElBackend() async throws {
        let servidor = ServidorFalso()
        defer { servidor.retirar() }
        servidor.fijar("GET /api/notifications/settings", .http(200, Self.settingsJSON))
        servidor.fijar("PUT /api/notifications/settings/derivacion_recibida",
                       .http(200, #"{"ok":true,"event":"derivacion_recibida","subscribed":true,"scope":"mis_pacientes"}"#),
                       .http(200, #"{"ok":true,"event":"derivacion_recibida","subscribed":false,"scope":null}"#))
        let api = api(servidor)
        #expect(try await api.notificationSettings().events.count == 4)
        let on = try await api.setNotificationSubscription("derivacion_recibida", subscribed: true, scope: "mis_pacientes")
        #expect(on == NotificationSubscription(subscribed: true, scope: "mis_pacientes"))
        let cuerpo = try json(servidor, "PUT /api/notifications/settings/derivacion_recibida")
        #expect(cuerpo["subscribed"] as? Bool == true)
        #expect(cuerpo["scope"] as? String == "mis_pacientes")
        let off = try await api.setNotificationSubscription("derivacion_recibida", subscribed: false, scope: nil)
        #expect(off == NotificationSubscription(subscribed: false, scope: nil))
    }

    // MARK: §43.6 Dg primario / especialista

    @Test func asertividadDelPrimario() {
        #expect(ReportQuery.concordanceText(ReportConcordance())
            == "Asertividad del primario: sin consultas respondidas con los dos diagnósticos")
        #expect(ReportQuery.concordanceText(ReportConcordance(comparables: 3, coinciden: 2))
            == "Asertividad del primario: 67 % (2 de 3)")
        #expect(ReportQuery.concordanceText(ReportConcordance(comparables: 4, coinciden: 4))
            == "Asertividad del primario: 100 % (4 de 4)")
    }

    @Test func reporteTraeConcordanciaYDgDoble() throws {
        let json = """
        {"ok":true,"total":1,"patients":1,"scanned":1,"truncated":false,"concordance":{"comparables":2,"coinciden":1},
         "series":[],"groups":[],"rows_total":1,
         "rows":[{"episode_id":"e1","patient_id":"p1","paciente":"Ana","diagnostico":"Psoriasis","codigo_cie10":"L40.0",
                  "medico":"Dra. Gaby","prioridad":null,"diagnostico_primario":"Dermatitis","diagnostico_especialista":"Psoriasis"}]}
        """
        let r = try JSONDecoder().decode(ReportResult.self, from: Data(json.utf8))
        #expect(r.concordance == ReportConcordance(comparables: 2, coinciden: 1))
        #expect(r.rows[0].primaryDiagnosis == "Dermatitis")
        #expect(ReportQuery.doubleDiagnosis(primary: r.rows[0].primaryDiagnosis, specialist: r.rows[0].specialistDiagnosis)
            == "Primario: Dermatitis · Especialista: Psoriasis")
        #expect(ReportCSV.rows(r.rows).contains("Dg del primario;Dg del especialista"))
        #expect(ReportCSV.rows(r.rows).contains("Psoriasis;L40.0;Dra. Gaby;Programada;Dermatitis;Psoriasis"))
        // Un bot viejo sin `concordance`: sin casos comparables.
        let viejo = try JSONDecoder().decode(ReportResult.self, from: Data(#"{"ok":true,"rows":[]}"#.utf8))
        #expect(viejo.concordance.comparables == 0)
    }

    @Test func dgDobleEnLaEvolucionYEnLaFicha() throws {
        let fila = try JSONDecoder().decode(FilaEvolucion.self, from: Data("""
        {"episode_id":"e1","es_inicial":true,"diagnostico":"Psoriasis","diagnostico_primario":"Dermatitis","diagnostico_especialista":null}
        """.utf8))
        #expect(fila.doubleDiagnosis == "Primario: Dermatitis · Especialista: sin diagnóstico")
        #expect(fila.with(observations: "x").doubleDiagnosis == fila.doubleDiagnosis)
        let sin = try JSONDecoder().decode(FilaEvolucion.self, from: Data(#"{"episode_id":"e2"}"#.utf8))
        #expect(sin.doubleDiagnosis == nil)

        let episodio = try JSONDecoder().decode(Registro.self, from: Data("""
        {"id":"e1","data":{"recomendacion":"Control","diagnostico_primario":"Dermatitis","diagnostico_especialista":"Psoriasis"}}
        """.utf8))
        #expect(FichaLogic.specialistAnswer(episodio)?.doubleDiagnosis
            == "Dg del primario: Dermatitis · Dg del especialista: Psoriasis")
        let soloRespuesta = try JSONDecoder().decode(Registro.self, from: Data(#"{"id":"e2","data":{"recomendacion":"Control"}}"#.utf8))
        #expect(FichaLogic.specialistAnswer(soloRespuesta)?.doubleDiagnosis == nil)
    }
}

@MainActor
private final class Counter {
    var value = 0
}
