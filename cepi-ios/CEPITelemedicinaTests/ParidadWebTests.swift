import Foundation
import Testing
@testable import CEPITelemedicina

/// Paridad con la web (2026-12-04): prioridad por defecto y su selector, calendario, agenda del
/// paciente, reportes, fotos de lesión, etiqueta de calidad, consentimiento imprimible y 🤖.
@MainActor
struct ParidadWebTests {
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

    private var guayaquil: Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "America/Guayaquil")!
        return c
    }

    // MARK: Prioridad (PAPER §34)

    @Test func sinPrioridadCuentaComoProgramada() {
        #expect(ClinicalPriority.effective(nil) == .scheduled)
        #expect(ClinicalPriority.effective("") == .scheduled)
        #expect(ClinicalPriority.effective("rara") == .scheduled)
        #expect(ClinicalPriority.effective("urgente") == .urgent)
        #expect(ClinicalPriority.effective("Preferente") == .preferred)
        #expect(ClinicalPriority.isKnown("PROGRAMADA"))
        #expect(!ClinicalPriority.isKnown(nil))
    }

    @Test func laFilaMuestraProgramadaPorDefecto() throws {
        let json = #"{"assignments":{"p1":{"assignee_name":"Ana","source":"responsable","estado":"en_curso","prioridad":null},"p2":{"prioridad":"Urgente"}},"mine":[]}"#
        let a = try JSONDecoder().decode(Asignaciones.self, from: Data(json.utf8))
        let p1 = try #require(a.porPaciente["p1"])
        #expect(p1.effectivePriority == .scheduled)
        #expect(p1.hasDefaultPriority)
        let p2 = try #require(a.porPaciente["p2"])
        #expect(p2.effectivePriority == .urgent)
        #expect(!p2.hasDefaultPriority)
    }

    @Test func motivosDelSelectorDePrioridad() {
        #expect(PrioritySelection.blockReason(episode: nil, viewingActive: true, episodeLoaded: true, episodeStatus: nil, busy: false)
            == "Elige un paciente con una consulta abierta")
        #expect(PrioritySelection.blockReason(episode: "e1", viewingActive: false, episodeLoaded: true, episodeStatus: nil, busy: false)?
            .hasPrefix("Es una consulta anterior") == true)
        #expect(PrioritySelection.blockReason(episode: "e1", viewingActive: true, episodeLoaded: false, episodeStatus: nil, busy: false)
            == "Cargando el estado de la consulta…")
        #expect(PrioritySelection.blockReason(episode: "e1", viewingActive: true, episodeLoaded: true, episodeStatus: "alta", busy: false)?
            .hasPrefix("El paciente está de alta") == true)
        #expect(PrioritySelection.blockReason(episode: "e1", viewingActive: true, episodeLoaded: true, episodeStatus: "en_curso", busy: true)
            == "Espera a que termine la respuesta en curso")
        #expect(PrioritySelection.blockReason(episode: "e1", viewingActive: true, episodeLoaded: true, episodeStatus: "en_curso", busy: false) == nil)
        #expect(PrioritySelection.canEdit(permissions: ["entity:\(CEPIAPI.definicionEpisodio):record:edit_own"]))
        #expect(PrioritySelection.canEdit(permissions: ["*:*:*:*"]))
        #expect(!PrioritySelection.canEdit(permissions: ["entity:read"]))
        #expect(PrioritySelection.clearHint(current: nil) == "Sin prioridad elegida: cuenta como Programada")
        #expect(PrioritySelection.clearHint(current: "Urgente") == "Volver a la prioridad por defecto (Programada)")
    }

    @Test func guardaYQuitaLaPrioridad() async throws {
        let servidor = ServidorFalso()
        defer { servidor.retirar() }
        servidor.fijar("POST /api/bot/ficha/grupo", .http(200, #"{"ok":true,"completitud":40}"#))
        servidor.fijar("PUT /api/entities/e1", .http(200, #"{"ok":true,"data":{"id":"e1"}}"#))
        let cepi = api(servidor)

        try await cepi.setEpisodePriority(.preferred, episode: "e1", patient: "p1")
        let grupo = try json(servidor, "POST /api/bot/ficha/grupo")
        #expect(grupo["group_id"] as? String == "g_prioridad")
        #expect(grupo["episode_id"] as? String == "e1")
        #expect((grupo["data"] as? [String: Any])?["prioridad"] as? String == "Preferente")

        try await cepi.clearEpisodePriority(episode: "e1")
        let put = try json(servidor, "PUT /api/entities/e1")
        #expect(put["record_type"] as? String == "business")
        let data = try #require(put["data"] as? [String: Any])
        #expect(data["prioridad"] is NSNull)
    }

    // MARK: 🤖 en silencio

    @Test func elBotEnSilencioViajaComoQuiet() async throws {
        let servidor = ServidorFalso()
        defer { servidor.retirar() }
        servidor.fijar("POST /api/bot/chat", .http(200, #"{"ok":true,"session_id":"s1","text":"Anotado"}"#))
        let cepi = api(servidor)
        _ = try await cepi.chat("tiene prurito", sesion: "s1", silencio: true)
        #expect(try json(servidor, "POST /api/bot/chat")["quiet"] as? Bool == true)
        _ = try await cepi.chat("tiene prurito", sesion: "s1")
        #expect(try json(servidor, "POST /api/bot/chat")["quiet"] == nil)
    }

    @Test func preferenciaDelBotPorUsuario() throws {
        let defaults = try #require(UserDefaults(suiteName: "bot-quiet-\(UUID().uuidString)"))
        #expect(BotQuietPreference.key(userId: "u1") == "cepi.bot_quiet.u1")
        #expect(!BotQuietPreference.isQuiet(userId: "u1", defaults: defaults))
        BotQuietPreference.set(true, userId: "u1", defaults: defaults)
        #expect(BotQuietPreference.isQuiet(userId: "u1", defaults: defaults))
        #expect(!BotQuietPreference.isQuiet(userId: "u2", defaults: defaults))
    }

    // MARK: Calendario (PAPER §40)

    static let eventos = """
    {"ok":true,"from":"2026-11-30","to":"2027-01-10","today":"2026-12-04","data":[
      {"id":"ev1","kind":"cirugia","title":"Cirugía: extirpación de nevus","starts_at":"2026-12-04T13:00:00.000Z",
       "ends_at":"2026-12-04T15:00:00.000Z","location":null,"notes":"Ayuno","entity_id":"p1","status":"scheduled",
       "data":{"motivo":"extirpación de nevus","episode_id":"e1"},"created_by":"u9","created_by_name":"Dra. Ana",
       "cancel_reason":null,"cancelled_at":null,"entity_title":"Ana Pérez",
       "participants":[{"user_id":"u2","role":"medico","name":"Dr. Luis"},{"user_id":"u1","role":"cirujano","name":"Dra. Ana"}]},
      {"id":"ev2","kind":"cita","title":"Cita: control","starts_at":"2026-12-04T14:00:00.000Z","ends_at":"2026-12-04T14:30:00.000Z",
       "entity_id":null,"status":"cancelled","data":{},"participants":[]}]}
    """

    @Test func decodificaLosEventos() throws {
        let lista = try JSONDecoder().decode(CalendarEventList.self, from: Data(Self.eventos.utf8))
        #expect(lista.today == "2026-12-04")
        #expect(lista.data.count == 2)
        let e = lista.data[0]
        #expect(e.kind == "cirugia")
        #expect(e.reason == "extirpación de nevus")
        #expect(e.participantNames == "Dr. Luis, Dra. Ana (cirujano)")
        #expect(e.createdByName == "Dra. Ana")
        #expect(lista.data[1].isCancelled)
        #expect(lista.data[1].reason == "control")
    }

    @Test func filaNuevaYCambioDeTipo() {
        var row = EventRow(kind: .appointment, day: "2026-12-04", myId: "u1", calendar: guayaquil)
        #expect(row.doctors == ["u1"])
        #expect(row.duration == 30)
        #expect(CalendarDates.time(row.start, calendar: guayaquil) == "09:00")
        row.setKind(.surgery, calendar: guayaquil)
        #expect(row.duration == 120)
        #expect(CalendarDates.time(row.start, calendar: guayaquil) == "08:00")
        // Lo cambiado a mano se respeta.
        row.duration = 45
        row.setKind(.appointment, calendar: guayaquil)
        #expect(row.duration == 45)
        #expect(EventRow(kind: .surgery, day: "2026-12-04", myId: "u1").doctors.isEmpty)
        #expect(EventRow.durationText(90) == "1 h 30 min")
        #expect(EventRow.durationText(120) == "2 h")
        #expect(EventRow.durationText(45) == "45 min")
    }

    @Test func validaYArmaElPayload() throws {
        var row = EventRow(kind: .surgery, day: "2026-12-04", calendar: guayaquil)
        #expect(row.validate() == ["Elige al menos un médico (el primero es el cirujano).", "Escribe el procedimiento."])
        row.toggleDoctor("u1")
        row.toggleDoctor("u2")
        row.reason = "  extirpación "
        row.notes = ""
        #expect(row.validate().isEmpty)
        let p = row.payload(entityId: "p1", extraData: ["episode_id": .texto("e1")])
        #expect(p.kind == "cirugia")
        #expect(p.title == "Cirugía: extirpación")
        #expect(p.startsAt == "2026-12-04T13:00:00.000Z")
        #expect(p.endsAt == "2026-12-04T15:00:00.000Z")
        #expect(p.notes == nil)
        #expect(p.location == nil)
        #expect(p.data["motivo"] == .texto("extirpación"))
        #expect(p.data["episode_id"] == .texto("e1"))
        #expect(p.participants == [CalendarParticipantInput(userId: "u1", role: "cirujano"),
                                   CalendarParticipantInput(userId: "u2", role: "medico")])
    }

    @Test func reprogramarPoneAlCirujanoPrimero() throws {
        let lista = try JSONDecoder().decode(CalendarEventList.self, from: Data(Self.eventos.utf8))
        let row = EventRow(event: lista.data[0])
        #expect(row.eventId == "ev1")
        #expect(row.kind == .surgery)
        #expect(row.duration == 120)
        #expect(row.doctors == ["u1", "u2"])
        #expect(row.reason == "extirpación de nevus")
        #expect(row.notes == "Ayuno")
    }

    @Test func creaReprogramaYCancelaEventos() async throws {
        let servidor = ServidorFalso()
        defer { servidor.retirar() }
        servidor.fijar("POST /api/calendar/events", .http(201, #"{"ok":true,"data":{"id":"ev9"}}"#))
        servidor.fijar("PATCH /api/calendar/events/ev1", .http(200, #"{"ok":true,"data":{"id":"ev1"}}"#))
        servidor.fijar("POST /api/calendar/events/ev1/cancel", .http(200, #"{"ok":true,"data":{"id":"ev1"}}"#))
        let cepi = api(servidor)
        var row = EventRow(kind: .appointment, day: "2026-12-04", myId: "u1")
        row.reason = "control"
        try await cepi.createCalendarEvent(row.payload(entityId: "p1"))
        #expect(try json(servidor, "POST /api/calendar/events")["kind"] as? String == "cita")
        try await cepi.updateCalendarEvent(id: "ev1", row.payload(entityId: "p1"))
        let patch = try json(servidor, "PATCH /api/calendar/events/ev1")
        #expect(patch["kind"] == nil)
        #expect(patch["title"] as? String == "Cita: control")
        try await cepi.setCalendarEventStatus(id: "ev1", done: true)
        #expect(try json(servidor, "PATCH /api/calendar/events/ev1")["status"] as? String == "done")
        try await cepi.cancelCalendarEvent(id: "ev1", reason: "el paciente no puede")
        #expect(try json(servidor, "POST /api/calendar/events/ev1/cancel")["reason"] as? String == "el paciente no puede")
    }

    @Test func fechasDeLaGrilla() {
        #expect(CalendarDates.gridRange(month: "2026-12") == ("2026-11-30", "2027-01-03"))
        #expect(CalendarDates.gridDays(month: "2026-12").count == 35)
        // Febrero de 2027 empieza en lunes y termina en domingo: 4 semanas justas.
        #expect(CalendarDates.gridRange(month: "2027-02") == ("2027-02-01", "2027-02-28"))
        #expect(CalendarDates.addMonths("2026-12", 1) == "2027-01")
        #expect(CalendarDates.addMonths("2026-01", -1) == "2025-12")
        #expect(CalendarDates.monthTitle("2026-12") == "Diciembre 2026")
        #expect(CalendarDates.longDate("2026-12-04") == "viernes 4 de diciembre 2026")
        #expect(CalendarDates.longDate("2026-12-06") == "domingo 6 de diciembre 2026")
        #expect(CalendarDates.day(iso: "2026-12-05T03:00:00.000Z", calendar: guayaquil) == "2026-12-04")
    }

    @Test func filtrosDelCalendario() throws {
        let lista = try JSONDecoder().decode(CalendarEventList.self, from: Data(Self.eventos.utf8))
        let control = PatientControl(
            episodeId: "e5", patientId: "p5", patientName: "Luis Mora", controlDate: "2026-12-04",
            reason: "ver biopsia", doctor: "Dra. Ána", status: .today
        )
        let all = Set(CalendarItem.Kind.allCases)
        let items = CalendarFiltering.items(
            events: lista.data, controls: [control], filters: all, onlyMine: false,
            myId: "u1", myName: "Dra. Ana", patientName: { $0.entityTitle }, calendar: guayaquil
        )
        // La cancelada no sale; el control (todo el día) va primero.
        #expect(items.map(\.id) == ["ctl-e5", "ev-ev1"])
        #expect(items[1].timeText == "08:00–10:00")
        #expect(items[1].patient == "Ana Pérez")
        // «Solo míos»: participante del evento, o el médico que indicó el control (sin tildes).
        let mine = CalendarFiltering.items(
            events: lista.data, controls: [control], filters: all, onlyMine: true,
            myId: "u3", myName: "Dra. Ana", patientName: { $0.entityTitle }, calendar: guayaquil
        )
        #expect(mine.map(\.id) == ["ctl-e5"])
        let onlyControls = CalendarFiltering.items(
            events: lista.data, controls: [control], filters: [.control], onlyMine: false,
            myId: "u1", myName: nil, patientName: { _ in nil }, calendar: guayaquil
        )
        #expect(onlyControls.map(\.kind) == [.control])
        #expect(CalendarFiltering.cellItems(items, day: "2026-12-04").map(\.id) == ["ev-ev1", "ctl-e5"])
        #expect(CalendarFiltering.emptyText(filters: [], onlyMine: false) == "Activa al menos un tipo para ver eventos")
        #expect(CalendarFiltering.emptyText(filters: all, onlyMine: true) == "Nada tuyo agendado este día")
    }

    @Test func elModeloCargaElMesYLosTurnos() async throws {
        let servidor = ServidorFalso()
        defer { servidor.retirar() }
        servidor.fijar("GET /api/groups", .http(200, TurnosContratoTests.grupos))
        servidor.fijar("GET /api/groups/dermatologia/members", .http(200, TurnosContratoTests.miembros))
        servidor.fijar("GET /api/groups/dermatologia/shifts", .http(200, """
        {"ok":true,"data":[{"id":"s1","user_id":"u1","user_name":"Dra. Ana","starts_on":"2026-11-30","ends_on":"2026-12-06"}],"today":"2026-12-04"}
        """))
        servidor.fijar("GET /api/calendar/events", .http(200, Self.eventos))
        servidor.fijar("GET /api/bot/controles", .http(403, #"{"ok":false,"error":"Sin permiso"}"#))
        servidor.fijar("GET /api/entities", .http(200, #"{"ok":true,"data":[{"id":"p1","data":{"nombre":"Ana","apellidos":"Pérez Ruiz"}}]}"#))
        let cepi = api(servidor)
        let modelo = CalendarModel(today: "2026-12-04")
        await modelo.loadGroups(api: cepi)
        await modelo.load(api: cepi)
        #expect(modelo.events.count == 2)
        #expect(modelo.controls.isEmpty)
        // Una fuente que falla no tapa a las otras.
        #expect(modelo.errors == ["No se pudieron cargar los controles: Sin permiso"])
        #expect(modelo.onCallTodayText == "Dra. Ana")
        #expect(modelo.patientName(modelo.events[0]) == "Ana Pérez Ruiz")
        modelo.move(1)
        #expect(modelo.month == "2027-01")
        #expect(modelo.selectedDay == "2027-01-01")
        modelo.go(to: "2026-12-10")
        #expect(modelo.month == "2026-12")
        #expect(modelo.selectedDay == "2026-12-10")
    }

    @Test func guardarSinPacienteNoLlamaAlServidor() async {
        let servidor = ServidorFalso()
        defer { servidor.retirar() }
        let modelo = CalendarModel(today: "2026-12-04")
        let row = EventRow(kind: .appointment, day: "2026-12-04", myId: "u1")
        let errors = await modelo.save(row, patientId: nil, api: api(servidor))
        #expect(errors == ["Elige el paciente.", "Escribe el motivo de la cita."])
        #expect(servidor.pedidos.isEmpty)
    }

    // MARK: Agenda del paciente (PAPER §40.5)

    @Test func agendaDelPacienteQuitaLasFilasGuardadas() async throws {
        let servidor = ServidorFalso()
        defer { servidor.retirar() }
        servidor.fijar("POST /api/calendar/events",
                       .http(201, #"{"ok":true,"data":{"id":"ev9"}}"#),
                       .http(400, #"{"ok":false,"error":"Médico fuera de la organización"}"#))
        servidor.fijar("GET /api/calendar/events", .http(200, Self.eventos))
        let cepi = api(servidor)
        let modelo = PatientAgendaModel(patientId: "p1")
        modelo.addRow(myId: "u1", today: "2026-12-04")
        modelo.addRow(myId: "u1", today: "2026-12-04")
        #expect(modelo.rows.count == 2)
        #expect(await modelo.schedule(episodeId: "e1", api: cepi) == false)
        #expect(modelo.notice == "Revisa las filas marcadas en rojo.")
        #expect(modelo.rows.allSatisfy { $0.error != nil })
        for i in modelo.rows.indices { modelo.rows[i].reason = "control" }
        #expect(await modelo.schedule(episodeId: "e1", api: cepi) == false)
        #expect(modelo.rows.count == 1)
        #expect(modelo.rows[0].error == "No se pudo agendar: Médico fuera de la organización")
        #expect(modelo.notice?.hasPrefix("No se pudieron agendar 1 de 2") == true)
        let body = try json(servidor, "POST /api/calendar/events")
        #expect((body["data"] as? [String: Any])?["episode_id"] as? String == "e1")
        // Las próximas: sin canceladas.
        #expect(modelo.upcoming.map(\.id) == ["ev1"])
    }

    // MARK: Reportes (PAPER §41)

    @Test func rangoPorDefectoYParametros() {
        let hoy = guayaquil.date(from: DateComponents(year: 2026, month: 12, day: 4))!
        #expect(ReportFilters.defaultRange(today: hoy, calendar: guayaquil) == ("2025-12-05", "2026-12-04"))
        var f = ReportFilters(today: hoy, calendar: guayaquil)
        f.diagnoses = [ReportChoice(value: "L40.0", label: "Psoriasis"), ReportChoice(value: "C44", label: "Cáncer")]
        f.doctors = [ReportChoice(value: "u1", label: "Ana")]
        f.ageMin = " 18 "
        f.priority = "Programada"
        f.origin = "drpro"
        let groups = ReportQuery.items(f, mode: .groups, groupBy: "sexo", thenBy: "", unit: "pacientes")
        let dict = Dictionary(uniqueKeysWithValues: groups.map { ($0.name, $0.value ?? "") })
        #expect(dict == [
            "mode": "groups", "from": "2025-12-05", "to": "2026-12-04", "diagnosticos": "L40.0,C44",
            "medico_ids": "u1", "edad_min": "18", "prioridad": "Programada", "group_by": "sexo", "unit": "pacientes",
        ])
        // «Origen» solo con DrPro; el listado lleva el orden y no el agrupado.
        let patients = ReportQuery.items(f, mode: .patients, sort: "edad", hasDrpro: true)
        let names = patients.map(\.name)
        #expect(names.contains("origen"))
        #expect(names.contains("sort"))
        #expect(!names.contains("group_by"))
    }

    static let reporte = """
    {"ok":true,"mode":"groups","unit":"consultas","group_by":"diagnostico","then_by":"sexo","from":"2025-12-05","to":"2026-12-04",
     "sort":"apellido","total":3,"patients":2,"scanned":3,"truncated":false,
     "series":[{"key":"F","label":"Femenino"},{"key":"M","label":"Masculino"}],
     "groups":[{"key":"L40","label":"L40 · Psoriasis","count":2,"sub":[{"key":"F","label":"Femenino","count":2}]},
               {"key":"C44","label":"C44 · Cáncer; piel","count":1,"sub":[{"key":"M","label":"Masculino","count":1}]}],
     "rows":[{"episode_id":"e1","patient_id":"p1","paciente":"Ana Pérez","cedula":"0102","fecha":"2026-11-02",
              "diagnostico":"Psoriasis","codigo_cie10":"L40","sexo":"F","edad":34.0,"medico":"Dr. Luis","prioridad":"Programada"}],
     "rows_total":3}
    """

    @Test func decodificaElReporteYArmaElCSV() throws {
        let r = try JSONDecoder().decode(ReportResult.self, from: Data(Self.reporte.utf8))
        #expect(r.thenBy == "sexo")
        #expect(r.groups[0].count(of: "F") == 2)
        #expect(r.groups[0].count(of: "M") == 0)
        #expect(r.rows[0].edad == 34)
        #expect(r.rowsTotal == 3)
        #expect(ReportQuery.chartTitle(r) == "Consultas por diagnóstico (cie-10) y sexo")
        let csv = ReportCSV.groups(r)
        #expect(csv.hasPrefix("\u{FEFF}Diagnóstico (CIE-10);Femenino;Masculino;Total"))
        #expect(csv.contains("\r\n\"C44 · Cáncer; piel\";0;1;1"))
        #expect(ReportCSV.rows(r.rows).contains("2026-11-02;Ana Pérez;0102;F;34;Psoriasis;L40;Dr. Luis;Programada"))
        #expect(ReportCSV.cell("dice \"hola\"") == "\"dice \"\"hola\"\"\"")
    }

    @Test func listadoYOrden() throws {
        let json = """
        {"ok":true,"total":5,"patients":3,"data":[
          {"patient_id":"p1","apellidos":"Zapata","nombre":"Ana","consultas":1,"ultima":"2026-01-01","edad":30},
          {"patient_id":"p2","apellidos":"Álvarez","nombre":"Luis","consultas":3,"ultima":"2026-05-01","edad":null},
          {"patient_id":"p3","apellidos":null,"nombre":null,"paciente":"Carla Mena","consultas":1,"ultima":"2026-05-01","edad":50}]}
        """
        let list = try JSONDecoder().decode(ReportPatientList.self, from: Data(json.utf8))
        #expect(list.total == 5)
        #expect(ReportSorting.sort(list.data, by: "apellido").map(\.patientId) == ["p2", "p3", "p1"])
        #expect(ReportSorting.sort(list.data, by: "consultas").map(\.patientId) == ["p2", "p3", "p1"])
        #expect(ReportSorting.sort(list.data, by: "edad").map(\.patientId) == ["p3", "p1", "p2"])
        #expect(ReportSorting.sort(list.data, by: "ultima").map(\.patientId) == ["p2", "p3", "p1"])
        #expect(list.data[0].displayName == "Zapata, Ana")
        #expect(list.data[2].displayName == "Carla Mena")
        #expect(ReportCSV.patients([list.data[2]]).contains("\r\n;Carla Mena;"))
    }

    @Test func opcionesDeLosFiltros() async throws {
        let servidor = ServidorFalso()
        defer { servidor.retirar() }
        servidor.fijar("GET /api/bot/reportes/diagnosticos", .http(200, #"{"ok":true,"data":[{"value":"L40.0","label":"L40.0 · Psoriasis","count":1}],"scanned":1,"truncated":false}"#))
        servidor.fijar("GET /api/bot/reportes/ciudades", .http(200, #"{"ok":true,"data":[{"value":"cuenca","label":"Cuenca","count":4}]}"#))
        servidor.fijar("GET /api/groups/todos/members", .http(200, TurnosContratoTests.miembros))
        servidor.fijar("GET /api/bot/reportes", .http(403, #"{"ok":false,"error":"Forbidden"}"#))
        let cepi = api(servidor)
        let modelo = ReportsModel()
        await modelo.loadOptions(api: cepi)
        #expect(modelo.diagnosisOptions == [ReportChoice(value: "L40.0", label: "L40.0 · Psoriasis", hint: "1 consulta")])
        #expect(modelo.cityOptions == [ReportChoice(value: "cuenca", label: "Cuenca", hint: "4 pacientes")])
        #expect(modelo.doctorOptions.map(\.value) == ["u1", "u2"])
        await modelo.search(api: cepi, hasDrpro: false)
        #expect(modelo.error == "Tu rol no puede leer consultas o pacientes de esta organización.")
    }

    @Test func laOrgDiceSiImportaDeDrPro() throws {
        let org = try JSONDecoder().decode(Organizacion.self, from: Data(#"{"id":"o1","name":"Consultorio","features":["drpro"]}"#.utf8))
        #expect(org.features == ["drpro"])
        let sin = try JSONDecoder().decode(Organizacion.self, from: Data(#"{"id":"o2","name":"Telemedicina"}"#.utf8))
        #expect(sin.features.isEmpty)
    }

    // MARK: Imágenes (PAPER §31.3, §42)

    @Test func etiquetaDeLaRevisionDeCalidad() throws {
        let json = """
        {"ok":true,"total":3,"data":[
          {"id":"i1","attachment_id":"a1","patient_id":"p1","paciente":"Ana","inspeccion_estado":"pendiente","calidad_motivos":null},
          {"id":"i2","attachment_id":"a2","patient_id":null,"paciente":"Sin vínculo","inspeccion_estado":"no_apta","calidad_motivos":"borrosa"},
          {"id":"i3","attachment_id":"a3","inspeccion_estado":"apta"}]}
        """
        let r = try JSONDecoder().decode(RespuestaGaleria.self, from: Data(json.utf8))
        #expect(r.data[0].inspectionStatus == "pendiente")
        #expect(QualityBadge(status: r.data[0].inspectionStatus, reasons: nil)?.text == "⏳ Revisando calidad")
        let noApta = try #require(QualityBadge(status: r.data[1].inspectionStatus, reasons: r.data[1].qualityReasons))
        #expect(noApta.text == "⚠️ No apta")
        #expect(noApta.detail == "No apta: borrosa. Conviene subir otra.")
        #expect(QualityBadge(status: "error", reasons: "")?.text == "Sin revisar")
        #expect(QualityBadge(status: "apta", reasons: nil) == nil)
        #expect(QualityBadge(status: nil, reasons: nil) == nil)
    }

    @Test func subeFotosDeLesion() async throws {
        #expect(LesionUploadModel.blockReason(episode: nil, loadingEpisodes: true, uploading: false)
            == "Espera a que carguen las consultas del paciente")
        #expect(LesionUploadModel.blockReason(episode: nil, loadingEpisodes: false, uploading: false)?
            .hasPrefix("El paciente no tiene ninguna consulta") == true)
        #expect(LesionUploadModel.blockReason(episode: "e1", loadingEpisodes: false, uploading: true) == "Subiendo…")
        #expect(LesionUploadModel.blockReason(episode: "e1", loadingEpisodes: false, uploading: false) == nil)

        let servidor = ServidorFalso()
        defer { servidor.retirar() }
        servidor.fijar("POST /api/bot/imagenes-lesion", .http(200, """
        {"ok":true,"created":2,"ids":["c1","c2"],"notes":["• La revisión de calidad corre en segundo plano.","• Región: brazo"],"errors":[]}
        """))
        let r = try await api(servidor).saveLesionPhotos(patient: "p1", episode: "e1", attachmentIds: ["a1", "a2"])
        #expect(r.notice == "2 fotos guardadas. La revisión de calidad corre en segundo plano.")
        #expect(r.extraNotes == ["Región: brazo"])
        let body = try json(servidor, "POST /api/bot/imagenes-lesion")
        #expect(body["attachment_ids"] as? [String] == ["a1", "a2"])
        #expect(body["episode_id"] as? String == "e1")
        let una = try JSONDecoder().decode(LesionPhotosResult.self, from: Data(#"{"ok":true,"ids":["c1"]}"#.utf8))
        #expect(una.notice == "Guardada. La revisión de calidad corre en segundo plano.")
    }

    @Test func soloElConsentimientoInformado() {
        #expect(PatientConsentsView.shownTypes == [.informado])
    }

    @Test func datosDeLaHojaDeConsentimiento() {
        let now = ISO8601DateFormatter().date(from: "2026-12-05T02:00:00Z")!
        let data = ConsentSheet.data(
            patient: ["nombre": .texto("Ana"), "apellidos": .texto("Pérez"), "cedula": .texto("0102")],
            episode: ["ficha_num": .texto("F-12")], doctorName: "Dr. Luis", now: now
        )
        #expect(data["nombre"] == .texto("Ana Pérez"))
        #expect(data["ficha_num"] == .texto("F-12"))
        #expect(data["medico_explica"] == .texto("Dr. Luis"))
        // A las 21:00 del 4 en Ecuador ya es 5 en UTC: la hoja dice el día de Ecuador.
        #expect(data["fecha_hoy"] == .texto("2026-12-04"))
    }
}
