import Foundation

/// Cita o cirugía (PAPER §40). El valor crudo es el `kind` del backend.
enum EventKind: String, CaseIterable, Identifiable, Sendable {
    case appointment = "cita"
    case surgery = "cirugia"

    var id: String { rawValue }

    var label: String { self == .appointment ? "Cita" : "Cirugía" }
    var reasonLabel: String { self == .appointment ? "Motivo" : "Procedimiento" }
    var reasonPlaceholder: String { self == .appointment ? "Ej.: control de nevus" : "Ej.: extirpación de lesión" }
    var defaultDuration: Int { self == .appointment ? 30 : 120 }
    /// Hora de inicio por defecto, en minutos desde la medianoche (09:00 / 08:00).
    var defaultMinutes: Int { self == .appointment ? 9 * 60 : 8 * 60 }
}

/// Una fila del formulario común de citas y cirugías (PAPER §40.5): la misma sirve en el
/// Calendario y en Evolución. Espejo de `calendarEvents.js`. Sin campo «Lugar» (2026-12-04).
struct EventRow: Identifiable, Equatable, Sendable {
    let id = UUID()
    /// El evento que se reprograma; `nil` = nuevo.
    var eventId: String?
    var kind: EventKind
    /// Día e inicio, en la hora del dispositivo.
    var start: Date
    var duration: Int
    /// Médicos en orden: en una cirugía, el primero es el cirujano.
    var doctors: [String]
    var reason: String
    var notes: String
    var error: String?

    static let durations = [15, 30, 45, 60, 90, 120, 180, 240]

    /// Fila nueva. La cita propone a quien la crea (PAPER §40.4); la cirugía empieza sin
    /// médicos para que el primero que se marque sea el cirujano.
    init(kind: EventKind = .appointment, day: String, myId: String? = nil, calendar: Calendar = .current) {
        self.kind = kind
        start = CalendarDates.date(day: day, minutes: kind.defaultMinutes, calendar: calendar) ?? .now
        duration = kind.defaultDuration
        doctors = kind == .appointment ? [myId].compactMap { $0?.isEmpty == false ? $0 : nil } : []
        reason = ""
        notes = ""
    }

    /// Fila con los datos de un evento, para reprogramarlo. El cirujano va primero.
    init(event: CalendarEvent) {
        eventId = event.id
        kind = EventKind(rawValue: event.kind) ?? .appointment
        let begin = event.start ?? .now
        start = begin
        duration = max(5, Int(((event.end ?? begin).timeIntervalSince(begin) / 60).rounded()))
        doctors = event.participants
            .enumerated()
            .sorted { ($0.element.role == "cirujano" ? 0 : 1, $0.offset) < ($1.element.role == "cirujano" ? 0 : 1, $1.offset) }
            .map(\.element.userId)
        reason = event.reason
        notes = event.notes ?? ""
    }

    static func == (a: EventRow, b: EventRow) -> Bool {
        a.id == b.id && a.eventId == b.eventId && a.kind == b.kind && a.start == b.start && a.duration == b.duration
            && a.doctors == b.doctors && a.reason == b.reason && a.notes == b.notes && a.error == b.error
    }

    /// Las duraciones del selector: las fijas y la del evento si no es ninguna de ellas.
    var durationOptions: [Int] {
        Self.durations.contains(duration) ? Self.durations : (Self.durations + [duration]).sorted()
    }

    /// Cambiar el tipo: la duración y la hora siguen al tipo nuevo mientras sean las de por
    /// defecto del anterior; lo que el usuario ya cambió a mano se respeta.
    mutating func setKind(_ newKind: EventKind, calendar: Calendar = .current) {
        guard newKind != kind else { return }
        if duration == kind.defaultDuration { duration = newKind.defaultDuration }
        if CalendarDates.minutes(of: start, calendar: calendar) == kind.defaultMinutes,
           let moved = CalendarDates.date(day: CalendarDates.day(start, calendar: calendar),
                                         minutes: newKind.defaultMinutes, calendar: calendar) {
            start = moved
        }
        kind = newKind
    }

    mutating func toggleDoctor(_ userId: String) {
        if let i = doctors.firstIndex(of: userId) { doctors.remove(at: i) } else { doctors.append(userId) }
    }

    /// Errores en español; vacío = se puede guardar.
    func validate() -> [String] {
        var errors: [String] = []
        if doctors.isEmpty {
            errors.append(kind == .surgery ? "Elige al menos un médico (el primero es el cirujano)." : "Elige al menos un médico.")
        }
        if reason.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            errors.append(kind == .surgery ? "Escribe el procedimiento." : "Escribe el motivo de la cita.")
        }
        return errors
    }

    /// Cuerpo de `POST /api/calendar/events` (el PATCH es el mismo sin `kind`).
    func payload(entityId: String?, extraData: [String: JSONValor] = [:]) -> CalendarEventPayload {
        let trimmedReason = reason.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedNotes = notes.trimmingCharacters(in: .whitespacesAndNewlines)
        var data = extraData
        data["motivo"] = .texto(trimmedReason)
        return CalendarEventPayload(
            kind: kind.rawValue,
            title: "\(kind.label): \(trimmedReason)",
            startsAt: CalendarDates.isoString(start),
            endsAt: CalendarDates.isoString(start.addingTimeInterval(TimeInterval(duration * 60))),
            location: nil,
            notes: trimmedNotes.isEmpty ? nil : trimmedNotes,
            entityId: entityId,
            data: data,
            participants: doctors.enumerated().map { i, userId in
                CalendarParticipantInput(userId: userId, role: kind == .surgery && i == 0 ? "cirujano" : "medico")
            }
        )
    }

    /// «30 min», «1 h 30 min».
    static func durationText(_ minutes: Int) -> String {
        if minutes < 60 { return "\(minutes) min" }
        let h = minutes / 60, r = minutes % 60
        return r == 0 ? "\(h) h" : "\(h) h \(r) min"
    }
}

/// Fechas del calendario: días `YYYY-MM-DD` locales del dispositivo (como `localDate` de la web)
/// y la aritmética de la grilla del mes. Los turnos usan `ShiftCalendar`, que es la misma
/// aritmética sobre texto.
enum CalendarDates {
    static let weekdays = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"]
    static let shortWeekdays = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"]
    static let months = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto",
                         "septiembre", "octubre", "noviembre", "diciembre"]

    static func day(_ date: Date, calendar: Calendar = .current) -> String {
        let c = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }

    static func time(_ date: Date, calendar: Calendar = .current) -> String {
        let c = calendar.dateComponents([.hour, .minute], from: date)
        return String(format: "%02d:%02d", c.hour ?? 0, c.minute ?? 0)
    }

    static func minutes(of date: Date, calendar: Calendar = .current) -> Int {
        let c = calendar.dateComponents([.hour, .minute], from: date)
        return (c.hour ?? 0) * 60 + (c.minute ?? 0)
    }

    static func date(day: String, minutes: Int = 0, calendar: Calendar = .current) -> Date? {
        let p = day.prefix(10).split(separator: "-").compactMap { Int($0) }
        guard p.count == 3 else { return nil }
        return calendar.date(from: DateComponents(year: p[0], month: p[1], day: p[2], hour: minutes / 60, minute: minutes % 60))
    }

    /// El día local de un ISO del backend.
    static func day(iso: String, calendar: Calendar = .current) -> String? {
        Fechas.iso(iso).map { day($0, calendar: calendar) }
    }

    static func time(iso: String, calendar: Calendar = .current) -> String {
        Fechas.iso(iso).map { time($0, calendar: calendar) } ?? ""
    }

    /// `toISOString()`: UTC con milisegundos.
    static func isoString(_ date: Date) -> String {
        date.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true))
    }

    /// 0 = domingo, como `getUTCDay`.
    private static func weekdayIndex(_ day: String) -> Int {
        let monday = ShiftCalendar.monday(of: day)
        let offset = daysBetween(monday, day)
        return (offset + 1) % 7
    }

    /// Días de `from` a `to` (puede ser negativo).
    static func daysBetween(_ from: String, _ to: String) -> Int {
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = TimeZone(identifier: "UTC")!
        guard let a = date(day: from, calendar: utc), let b = date(day: to, calendar: utc) else { return 0 }
        return utc.dateComponents([.day], from: a, to: b).day ?? 0
    }

    /// «jueves 4 de diciembre 2026».
    static func longDate(_ day: String) -> String {
        let p = day.prefix(10).split(separator: "-").compactMap { Int($0) }
        guard p.count == 3, (1...12).contains(p[1]) else { return day }
        return "\(weekdays[weekdayIndex(day)]) \(p[2]) de \(months[p[1] - 1]) \(p[0])"
    }

    /// «Diciembre 2026» para `2026-12`.
    static func monthTitle(_ month: String) -> String {
        let p = month.split(separator: "-").compactMap { Int($0) }
        guard p.count >= 2, (1...12).contains(p[1]) else { return month }
        return "\(months[p[1] - 1].prefix(1).uppercased())\(months[p[1] - 1].dropFirst()) \(p[0])"
    }

    /// El mes `n` meses después de `month` (`YYYY-MM`).
    static func addMonths(_ month: String, _ n: Int) -> String {
        let p = month.split(separator: "-").compactMap { Int($0) }
        guard p.count >= 2 else { return month }
        let total = p[0] * 12 + (p[1] - 1) + n
        return String(format: "%04d-%02d", total / 12, total % 12 + 1)
    }

    /// Grilla de lunes a domingo que cubre el mes: 4 a 6 semanas.
    static func gridRange(month: String) -> (from: String, to: String) {
        let first = "\(month)-01"
        let from = ShiftCalendar.monday(of: first)
        let next = "\(addMonths(month, 1))-01"
        let last = ShiftCalendar.addDays(next, -1)
        let to = ShiftCalendar.addDays(ShiftCalendar.monday(of: last), 6)
        return (from, to)
    }

    /// Todos los días de la grilla, en orden.
    static func gridDays(month: String) -> [String] {
        let range = gridRange(month: month)
        let count = daysBetween(range.from, range.to)
        return (0...max(0, count)).map { ShiftCalendar.addDays(range.from, $0) }
    }
}

/// Un renglón de la agenda del día o de una celda del mes: cita, cirugía o control.
struct CalendarItem: Identifiable, Hashable, Sendable {
    enum Kind: String, Sendable, CaseIterable {
        case appointment = "cita", surgery = "cirugia", control, shift = "turno"

        var singular: String {
            switch self {
            case .appointment: "Cita"
            case .surgery: "Cirugía"
            case .control: "Control"
            case .shift: "Turno"
            }
        }

        var plural: String {
            switch self {
            case .appointment: "Citas"
            case .surgery: "Cirugías"
            case .control: "Controles"
            case .shift: "Turnos"
            }
        }
    }

    let id: String
    let kind: Kind
    let day: String
    /// Orden dentro del día: el ISO del inicio; `""` = todo el día (controles).
    let order: String
    let timeText: String
    let shortText: String
    let patient: String?
    let reason: String
    let meta: String
    let done: Bool
    let patientId: String?
    let event: CalendarEvent?
}

/// Lo que se ve según los filtros: espejo de `items`, `celdas` y `agenda` de Calendario.vue.
enum CalendarFiltering {
    static func normalize(_ s: String?) -> String {
        (s ?? "").folding(options: [.caseInsensitive, .diacriticInsensitive], locale: Locale(identifier: "es"))
            .trimmingCharacters(in: .whitespaces)
    }

    static func items(
        events: [CalendarEvent], controls: [PatientControl], filters: Set<CalendarItem.Kind>, onlyMine: Bool,
        myId: String?, myName: String?, patientName: (CalendarEvent) -> String?, calendar: Calendar = .current
    ) -> [CalendarItem] {
        var out: [CalendarItem] = []
        for e in events {
            guard !e.isCancelled, let kind = CalendarItem.Kind(rawValue: e.kind), filters.contains(kind) else { continue }
            if onlyMine && !e.participants.contains(where: { $0.userId == myId }) { continue }
            guard let day = CalendarDates.day(iso: e.startsAt, calendar: calendar) else { continue }
            let start = CalendarDates.time(iso: e.startsAt, calendar: calendar)
            let end = CalendarDates.time(iso: e.endsAt, calendar: calendar)
            let patient = patientName(e)
            out.append(CalendarItem(
                id: "ev-\(e.id)", kind: kind, day: day, order: e.startsAt,
                timeText: "\(start)–\(end)", shortText: "\(start) \(patient ?? e.reason)",
                patient: patient, reason: e.reason,
                meta: [e.participantNames, e.location ?? ""].filter { !$0.isEmpty }.joined(separator: " · "),
                done: e.isDone, patientId: e.entityId, event: e
            ))
        }
        if filters.contains(.control) {
            let me = normalize(myName)
            for c in controls {
                // «Míos» en un control = lo indiqué yo; el bot solo trae el nombre del médico.
                if onlyMine && !(!me.isEmpty && normalize(c.doctor) == me) { continue }
                out.append(CalendarItem(
                    id: "ctl-\(c.episodeId)", kind: .control, day: c.controlDate, order: "",
                    timeText: "Todo el día", shortText: c.patientName ?? "Control",
                    patient: c.patientName, reason: c.reason ?? "Sin indicación de qué hacer",
                    meta: [c.doctor.map { "indicó \($0)" }, c.status == .overdue ? "atrasado" : nil]
                        .compactMap { $0 }.joined(separator: " · "),
                    done: false, patientId: c.patientId, event: nil
                ))
            }
        }
        // Primero lo de todo el día (controles), después por hora.
        return out.sorted { $0.order < $1.order }
    }

    /// Los de una celda: lo que tiene hora antes que los controles, para que una cirugía no
    /// quede escondida en «+N».
    static func cellItems(_ items: [CalendarItem], day: String) -> [CalendarItem] {
        items.filter { $0.day == day }.sorted {
            let a = $0.order.isEmpty ? 1 : 0, b = $1.order.isEmpty ? 1 : 0
            return a != b ? a < b : $0.order < $1.order
        }
    }

    static func shifts(_ shifts: [Shift], on day: String) -> [Shift] {
        shifts.filter { $0.startsOn <= day && $0.endsOn >= day }
    }

    static func emptyText(filters: Set<CalendarItem.Kind>, onlyMine: Bool) -> String {
        if filters.isEmpty { return "Activa al menos un tipo para ver eventos" }
        return onlyMine ? "Nada tuyo agendado este día" : "Nada agendado este día"
    }
}
