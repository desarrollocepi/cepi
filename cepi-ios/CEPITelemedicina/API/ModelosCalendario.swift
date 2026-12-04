import Foundation

// MARK: - Calendario: citas y cirugías (PAPER §40)

/// Un médico de un evento. En una cirugía, `role = cirujano` es el primero.
struct CalendarParticipant: Decodable, Sendable, Hashable {
    let userId: String
    /// `medico` | `cirujano`
    let role: String?
    let name: String?

    enum CodingKeys: String, CodingKey {
        case userId = "user_id"
        case role, name
    }

    init(userId: String, role: String?, name: String?) {
        self.userId = userId
        self.role = role
        self.name = name
    }
}

/// Un evento de `GET /api/calendar/events`: cita o cirugía con hora, paciente y médicos.
struct CalendarEvent: Decodable, Sendable, Hashable, Identifiable {
    let id: String
    /// `cita` | `cirugia`
    let kind: String
    let title: String
    /// ISO 8601 en UTC («2026-12-04T14:00:00.000Z»).
    let startsAt: String
    let endsAt: String
    let location: String?
    let notes: String?
    /// El paciente.
    let entityId: String?
    let entityTitle: String?
    /// `scheduled` | `done` | `cancelled`
    let status: String
    let data: [String: JSONValor]
    let createdByName: String?
    let participants: [CalendarParticipant]

    enum CodingKeys: String, CodingKey {
        case id, kind, title, location, notes, status, data, participants
        case startsAt = "starts_at"
        case endsAt = "ends_at"
        case entityId = "entity_id"
        case entityTitle = "entity_title"
        case createdByName = "created_by_name"
    }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        kind = try c.decodeIfPresent(String.self, forKey: .kind) ?? "cita"
        title = try c.decodeIfPresent(String.self, forKey: .title) ?? ""
        startsAt = try c.decode(String.self, forKey: .startsAt)
        endsAt = try c.decodeIfPresent(String.self, forKey: .endsAt) ?? startsAt
        location = try c.decodeIfPresent(String.self, forKey: .location)
        notes = try c.decodeIfPresent(String.self, forKey: .notes)
        entityId = try c.decodeIfPresent(String.self, forKey: .entityId)
        entityTitle = try c.decodeIfPresent(String.self, forKey: .entityTitle)
        status = try c.decodeIfPresent(String.self, forKey: .status) ?? "scheduled"
        data = (try? c.decodeIfPresent([String: JSONValor].self, forKey: .data)) ?? [:]
        createdByName = try c.decodeIfPresent(String.self, forKey: .createdByName)
        participants = (try? c.decodeIfPresent([CalendarParticipant].self, forKey: .participants)) ?? []
    }

    var start: Date? { Fechas.iso(startsAt) }
    var end: Date? { Fechas.iso(endsAt) }
    var isDone: Bool { status == "done" }
    var isCancelled: Bool { status == "cancelled" }

    /// El motivo o procedimiento: `data.motivo`, o el título sin «Cita: ».
    var reason: String {
        if let motivo = data["motivo"]?.texto, !motivo.isEmpty { return motivo }
        guard let colon = title.firstIndex(of: ":") else { return title }
        return title[title.index(after: colon)...].trimmingCharacters(in: .whitespaces)
    }

    /// «Dra. Ana (cirujano), Dr. Luis».
    var participantNames: String {
        participants.compactMap { p in
            guard let name = p.name, !name.isEmpty else { return nil }
            return p.role == "cirujano" ? "\(name) (cirujano)" : name
        }.joined(separator: ", ")
    }
}

/// `GET /api/calendar/events`: los eventos que tocan `[from, to]`.
struct CalendarEventList: Decodable, Sendable {
    let data: [CalendarEvent]
    let today: String?

    enum CodingKeys: String, CodingKey { case data, today }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        data = try c.decodeIfPresent([CalendarEvent].self, forKey: .data) ?? []
        today = try c.decodeIfPresent(String.self, forKey: .today).map { String($0.prefix(10)) }
    }
}

/// Un participante en el cuerpo del POST/PATCH.
struct CalendarParticipantInput: Encodable, Sendable, Equatable {
    let userId: String
    let role: String

    enum CodingKeys: String, CodingKey {
        case userId = "user_id"
        case role
    }
}

/// Cuerpo de `POST /api/calendar/events`; sin `kind`, el de `PATCH` (reprogramar).
struct CalendarEventPayload: Encodable, Sendable, Equatable {
    var kind: String?
    let title: String
    let startsAt: String
    let endsAt: String
    let location: String?
    let notes: String?
    let entityId: String?
    let data: [String: JSONValor]
    let participants: [CalendarParticipantInput]

    enum CodingKeys: String, CodingKey {
        case kind, title, location, notes, data, participants
        case startsAt = "starts_at"
        case endsAt = "ends_at"
        case entityId = "entity_id"
    }

    func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(kind, forKey: .kind)
        try c.encode(title, forKey: .title)
        try c.encode(startsAt, forKey: .startsAt)
        try c.encode(endsAt, forKey: .endsAt)
        // `null` explícito: al reprogramar, borrar las notas también se guarda.
        try c.encode(location, forKey: .location)
        try c.encode(notes, forKey: .notes)
        try c.encode(entityId, forKey: .entityId)
        try c.encode(data, forKey: .data)
        try c.encode(participants, forKey: .participants)
    }
}

/// `PATCH` que solo cambia el estado (`done` | `scheduled`).
struct CalendarStatusPatch: Encodable, Sendable {
    let status: String
}

/// Cuerpo de `POST /api/calendar/events/:id/cancel`.
struct CalendarCancelBody: Encodable, Sendable {
    let reason: String?

    func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        if let reason, !reason.isEmpty { try c.encode(reason, forKey: .reason) }
    }

    enum CodingKeys: String, CodingKey { case reason }
}

/// `{ok, data: {...}}` del POST/PATCH/cancel: el evento guardado (solo interesa que llegó).
struct CalendarSaved: Decodable, Sendable {
    let ok: Bool?
}

// MARK: - Fotos de la lesión (PAPER §31.3, §42)

/// Cuerpo de `POST /api/bot/imagenes-lesion`.
struct LesionPhotosSave: Encodable, Sendable, Equatable {
    let patientId: String
    let episodeId: String
    let attachmentIds: [String]

    enum CodingKeys: String, CodingKey {
        case patientId = "patient_id"
        case episodeId = "episode_id"
        case attachmentIds = "attachment_ids"
    }
}

/// `{ok, created, ids, notes, errors}`.
struct LesionPhotosResult: Decodable, Sendable {
    let created: Int
    let notes: [String]
    let errors: [String]

    enum CodingKeys: String, CodingKey { case created, ids, notes, errors }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let ids = (try? c.decodeIfPresent([String].self, forKey: .ids)) ?? []
        created = (try? c.decodeIfPresent(Int.self, forKey: .created)) ?? ids.count
        notes = (try? c.decodeIfPresent([String].self, forKey: .notes)) ?? []
        errors = (try? c.decodeIfPresent([String].self, forKey: .errors)) ?? []
    }

    /// El aviso de la web: una o varias, y que la revisión de calidad corre aparte.
    var notice: String {
        created == 1
            ? "Guardada. La revisión de calidad corre en segundo plano."
            : "\(created) fotos guardadas. La revisión de calidad corre en segundo plano."
    }

    /// Notas que no repiten lo del segundo plano, más los errores.
    var extraNotes: [String] {
        notes.map { $0.replacingOccurrences(of: #"^\s*•\s*"#, with: "", options: .regularExpression) }
            .filter { !$0.contains("segundo plano") }
            + errors.map { "No se pudo guardar una foto: \($0)" }
    }
}

// MARK: - Prioridad del episodio (PAPER §34)

/// `PUT /api/entities/:id` con `prioridad: null`: el «✕» del selector.
struct EpisodePriorityClear: Encodable, Sendable {
    func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode("business", forKey: .recordType)
        var data = c.nestedContainer(keyedBy: DataKeys.self, forKey: .data)
        try data.encodeNil(forKey: .prioridad)
    }

    enum CodingKeys: String, CodingKey {
        case recordType = "record_type"
        case data
    }

    enum DataKeys: String, CodingKey { case prioridad }
}

/// Respuesta genérica de un `PUT /api/entities/:id`.
struct EntityUpdated: Decodable, Sendable {
    let ok: Bool?
}
