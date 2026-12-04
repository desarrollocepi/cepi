import Foundation
import Observation

/// Estado del Calendario (PAPER §40): el mes a la vista con citas, cirugías, controles y
/// turnos, el día elegido, los filtros y los cambios. Espejo de `Calendario.vue`. La vista
/// «Turnos por semana» reaprovecha `ShiftsModel`, que también tiene el grupo elegido.
@MainActor
@Observable
final class CalendarModel {
    let shifts = ShiftsModel()

    /// `YYYY-MM` a la vista.
    var month: String
    /// Día elegido (`YYYY-MM-DD`): su agenda va debajo de la grilla.
    var selectedDay: String
    private(set) var today: String

    var filters: Set<CalendarItem.Kind> = Set(CalendarItem.Kind.allCases)
    var onlyMine = false

    private(set) var events: [CalendarEvent] = []
    private(set) var controls: [PatientControl] = []
    /// Turnos del grupo elegido que tocan la grilla.
    private(set) var monthShifts: [Shift] = []
    /// Turnos de hoy (si hoy cae fuera de la grilla, se piden aparte).
    private(set) var todayShifts: [Shift] = []
    private(set) var loading = false
    private(set) var loadedOnce = false
    private(set) var errors: [String] = []
    private(set) var notice: String?
    private(set) var noticeIsError = false
    /// Nombre visible de cada paciente de los eventos (el título del registro no siempre lo es).
    private(set) var patientNames: [String: String] = [:]

    /// Miembros de la org (círculo virtual «todos»): los médicos del formulario.
    private(set) var members: [MiembroGrupo] = []
    private(set) var membersLoading = false
    private(set) var membersError: String?

    /// Guardando un cambio del detalle, del formulario o de un turno.
    private(set) var busy = false

    @ObservationIgnored private var request = 0

    init(today: String = CalendarDates.day(.now)) {
        self.today = today
        month = String(today.prefix(7))
        selectedDay = today
    }

    var monthTitle: String { CalendarDates.monthTitle(month) }
    var gridDays: [String] { CalendarDates.gridDays(month: month) }
    var isAtToday: Bool { month == String(today.prefix(7)) && selectedDay == today }

    func patientName(_ e: CalendarEvent) -> String? {
        e.entityId.flatMap { patientNames[$0] } ?? e.entityTitle
    }

    func items(myId: String?, myName: String?) -> [CalendarItem] {
        let names = patientNames
        return CalendarFiltering.items(
            events: events, controls: controls, filters: filters, onlyMine: onlyMine,
            myId: myId, myName: myName, patientName: { e in e.entityId.flatMap { names[$0] } ?? e.entityTitle }
        )
    }

    func visibleShifts(myId: String?) -> [Shift] {
        guard filters.contains(.shift) else { return [] }
        return onlyMine ? monthShifts.filter { $0.userId == myId } : monthShifts
    }

    /// «Responsable de turno hoy: …».
    var onCallTodayText: String {
        let names = ShiftCalendar.onCall(on: today, shifts: todayShifts)
        return names.isEmpty ? "nadie asignado (avisa a todo el grupo)" : names.joined(separator: ", ")
    }

    func clearNotice() {
        notice = nil
        noticeIsError = false
    }

    // MARK: Navegación

    func move(_ n: Int) {
        month = CalendarDates.addMonths(month, n)
        selectedDay = month == String(today.prefix(7)) ? today : "\(month)-01"
    }

    func goToToday(now: Date = .now) {
        today = CalendarDates.day(now)
        month = String(today.prefix(7))
        selectedDay = today
    }

    /// Abre el calendario en un día (desde Evolución: «Ver en el calendario»).
    func go(to day: String) {
        guard CalendarDates.date(day: day) != nil else { return }
        month = String(day.prefix(7))
        selectedDay = day
    }

    // MARK: Carga

    func loadGroups(api: CEPIAPI) async {
        await shifts.loadGroups(api: api)
    }

    /// Cada fuente por su lado: si una falla (o no hay permiso), las otras se ven igual.
    func load(api: CEPIAPI) async {
        request += 1
        let mine = request
        loading = true
        defer { if mine == request { loading = false } }
        let range = CalendarDates.gridRange(month: month)
        let group = shifts.selectedGroup
        let todayNow = today
        let todayInside = todayNow >= range.from && todayNow <= range.to

        async let eventsResult = Self.capture { try await api.calendarEvents(from: range.from, to: range.to) }
        async let controlsResult = Self.capture { try await api.controls(from: range.from, to: range.to) }
        async let shiftsResult = Self.capture { () -> ShiftList? in
            if group.isEmpty { return nil }
            return try await api.shifts(group: group, from: range.from, to: range.to)
        }
        async let todayResult = Self.capture { () -> ShiftList? in
            if group.isEmpty || todayInside { return nil }
            return try await api.shifts(group: group, from: todayNow, to: todayNow)
        }
        let (ev, ctl, sh, th) = await (eventsResult, controlsResult, shiftsResult, todayResult)
        guard mine == request else { return }

        var errs: [String] = []
        switch ev {
        case .success(let list): events = list.data
        case .failure(let e):
            events = []
            errs.append("No se pudieron cargar las citas y cirugías: \(e.localizedDescription)")
        }
        switch ctl {
        case .success(let list): controls = list.data
        case .failure(let e):
            controls = []
            errs.append("No se pudieron cargar los controles: \(e.localizedDescription)")
        }
        switch sh {
        case .success(let list):
            monthShifts = list?.data ?? []
        case .failure(let e):
            monthShifts = []
            errs.append("No se pudieron cargar los turnos: \(e.localizedDescription)")
        }
        if todayInside {
            todayShifts = monthShifts
        } else if case .success(let list) = th {
            todayShifts = list?.data ?? []
        } else {
            todayShifts = []
        }
        errors = errs
        loadedOnce = true
        await loadPatientNames(api: api)
    }

    private nonisolated static func capture<T: Sendable>(
        _ work: @Sendable () async throws -> T
    ) async -> Result<T, Error> {
        do { return .success(try await work()) } catch { return .failure(error) }
    }

    /// Los pacientes de los eventos en un lote, «nombre apellidos». Si falla, queda el título.
    private func loadPatientNames(api: CEPIAPI) async {
        let ids = Array(Set(events.compactMap(\.entityId).filter { patientNames[$0] == nil }))
        guard !ids.isEmpty, let registros = try? await api.patients(ids: ids) else { return }
        for r in registros {
            let nombre = [r["nombre"], r["apellidos"]].compactMap { $0 }.joined(separator: " ")
            if !nombre.isEmpty { patientNames[r.id] = nombre }
        }
    }

    func loadMembers(api: CEPIAPI) async {
        guard members.isEmpty, !membersLoading else { return }
        membersLoading = true
        membersError = nil
        defer { membersLoading = false }
        do {
            members = try await api.miembros(grupo: "todos")
        } catch {
            membersError = "No se pudieron cargar los médicos: \(error.localizedDescription)"
        }
    }

    // MARK: Cambios

    /// Guarda una fila nueva o reprogramada. Devuelve los errores (vacío = guardada).
    func save(_ row: EventRow, patientId: String?, api: CEPIAPI) async -> [String] {
        var errs = patientId == nil ? ["Elige el paciente."] : []
        errs += row.validate()
        guard errs.isEmpty, let patientId else { return errs }
        busy = true
        defer { busy = false }
        let payload = row.payload(entityId: patientId)
        do {
            if let id = row.eventId {
                try await api.updateCalendarEvent(id: id, payload)
            } else {
                try await api.createCalendarEvent(payload)
            }
        } catch {
            return ["No se pudo guardar: \(error.localizedDescription)"]
        }
        let day = CalendarDates.day(row.start)
        notice = "\(row.eventId == nil ? "Agendada" : "Reprogramada"): \(payload.title), \(CalendarDates.longDate(day)) a las \(CalendarDates.time(row.start))"
        noticeIsError = false
        // Que el evento se vea donde quedó.
        go(to: day)
        await load(api: api)
        return []
    }

    /// «Marcar realizada» / «Volver a agendada». Devuelve el error o `nil`.
    func toggleDone(_ e: CalendarEvent, api: CEPIAPI) async -> String? {
        let done = !e.isDone
        return await change(api: api, success: done ? "Marcada como realizada: \(e.title)" : "Vuelve a estar agendada: \(e.title)") {
            try await api.setCalendarEventStatus(id: e.id, done: done)
        }
    }

    func cancel(_ e: CalendarEvent, reason: String, api: CEPIAPI) async -> String? {
        await change(api: api, success: "Se canceló: \(e.title)") {
            try await api.cancelCalendarEvent(id: e.id, reason: reason.trimmingCharacters(in: .whitespacesAndNewlines))
        }
    }

    /// Asigna un turno desde el mes (por defecto, la semana del día elegido).
    func assignShift(userId: String, from: String, to: String, api: CEPIAPI) async -> String? {
        if userId.isEmpty { return "Elige a quién asignar." }
        if to < from { return "«Hasta» no puede ser antes de «Desde»." }
        let group = shifts.selectedGroup
        let name = shifts.members.first { $0.usuario == userId }.map(ShiftsModel.memberName) ?? ""
        let error = await change(api: api, success: "\(name) quedó de turno del \(ShiftCalendar.shortDay(from)) al \(ShiftCalendar.shortDay(to))") {
            _ = try await api.createShift(group: group, ShiftCreate(userId: userId, startsOn: from, endsOn: to))
        }
        if error == nil { await shifts.load(api: api) }
        return error
    }

    func removeShift(_ shift: Shift, api: CEPIAPI) async {
        let group = shifts.selectedGroup
        _ = await change(api: api, success: "Se quitó a \(shift.displayName) del turno") {
            try await api.deleteShift(group: group, id: shift.id)
        }
        await shifts.load(api: api)
    }

    private func change(api: CEPIAPI, success: String, _ action: () async throws -> Void) async -> String? {
        busy = true
        clearNotice()
        defer { busy = false }
        do {
            try await action()
        } catch {
            let message = "No se pudo guardar: \(error.localizedDescription)"
            noticeIsError = true
            notice = message
            return message
        }
        notice = success
        await load(api: api)
        return nil
    }
}
