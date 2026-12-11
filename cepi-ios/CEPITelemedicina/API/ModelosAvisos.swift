import Foundation

// PAPER §43: avisos de cambio en vivo, «no leídos», cerrar la consulta y la configuración de
// las notificaciones. Los contratos son los mismos que usa la web (`cepi-frontend/src/api.js`).

/// `POST /api/reads/unread` → `{ok, counts: {id: n}}` (PAPER §43.4).
struct UnreadCounts: Decodable, Sendable {
    let counts: [String: Int]

    enum CodingKeys: String, CodingKey { case counts }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        counts = (try? c.decodeIfPresent([String: Int].self, forKey: .counts)) ?? [:]
    }
}

struct UnreadRequest: Encodable, Sendable {
    let ids: [String]
}

/// Un evento de la configuración de avisos (PAPER §43.3).
struct NotificationEventSetting: Decodable, Sendable, Hashable, Identifiable {
    let event: String
    let label: String
    let subscribable: Bool
    let mandatoryReason: String?
    /// Obligatorio por permiso: llega siempre, el interruptor va encendido y gris.
    let always: Bool
    let alwaysReason: String?
    var subscribed: Bool
    var scope: String?

    var id: String { event }

    enum CodingKeys: String, CodingKey {
        case event, label, subscribable, always, subscribed, scope
        case mandatoryReason = "mandatory_reason"
        case alwaysReason = "always_reason"
    }

    init(
        event: String, label: String, subscribable: Bool = true, mandatoryReason: String? = nil,
        always: Bool = false, alwaysReason: String? = nil, subscribed: Bool = false, scope: String? = nil
    ) {
        self.event = event
        self.label = label
        self.subscribable = subscribable
        self.mandatoryReason = mandatoryReason
        self.always = always
        self.alwaysReason = alwaysReason
        self.subscribed = subscribed
        self.scope = scope
    }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        event = try c.decode(String.self, forKey: .event)
        label = try c.decodeIfPresent(String.self, forKey: .label) ?? event
        subscribable = try c.decodeIfPresent(Bool.self, forKey: .subscribable) ?? false
        mandatoryReason = try c.decodeIfPresent(String.self, forKey: .mandatoryReason)
        always = try c.decodeIfPresent(Bool.self, forKey: .always) ?? false
        alwaysReason = try c.decodeIfPresent(String.self, forKey: .alwaysReason)
        subscribed = try c.decodeIfPresent(Bool.self, forKey: .subscribed) ?? false
        scope = try c.decodeIfPresent(String.self, forKey: .scope)
    }
}

struct NotificationScope: Decodable, Sendable, Hashable, Identifiable {
    let scope: String
    let label: String
    var id: String { scope }
}

/// `GET /api/notifications/settings`.
struct NotificationSettings: Decodable, Sendable {
    let orgId: String?
    let events: [NotificationEventSetting]
    let scopes: [NotificationScope]

    enum CodingKeys: String, CodingKey {
        case events, scopes
        case orgId = "org_id"
    }

    init(orgId: String?, events: [NotificationEventSetting], scopes: [NotificationScope]) {
        self.orgId = orgId
        self.events = events
        self.scopes = scopes
    }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        orgId = try c.decodeIfPresent(String.self, forKey: .orgId)
        events = try c.decodeIfPresent([NotificationEventSetting].self, forKey: .events) ?? []
        scopes = try c.decodeIfPresent([NotificationScope].self, forKey: .scopes) ?? []
    }
}

/// `PUT /api/notifications/settings/:event` → `{ok, event, subscribed, scope}`.
struct NotificationSubscription: Codable, Sendable, Equatable {
    let subscribed: Bool
    let scope: String?

    enum CodingKeys: String, CodingKey { case subscribed, scope }

    init(subscribed: Bool, scope: String?) {
        self.subscribed = subscribed
        self.scope = scope
    }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        subscribed = try c.decodeIfPresent(Bool.self, forKey: .subscribed) ?? false
        scope = try c.decodeIfPresent(String.self, forKey: .scope)
    }

    /// `scope: null` viaja explícito: el backend lo lee igual que ausente.
    func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(subscribed, forKey: .subscribed)
        try c.encode(scope, forKey: .scope)
    }
}

/// Las reglas de la pantalla «Notificaciones», como `AjustesNotificaciones.vue`.
enum NotificationSettingsLogic {
    static let intro = "Algunas te llegan siempre: cuando el caso te nombra (te lo derivan, lo enviaste, eres el responsable). Además puedes elegir enterarte de lo demás, de tus pacientes o de toda la organización."
    static let noOrg = "Elige una organización arriba: los avisos se configuran para cada una."

    /// `mis_pacientes` si existe; si no, el primero.
    static func defaultScope(_ scopes: [NotificationScope]) -> String {
        scopes.contains { $0.scope == "mis_pacientes" } ? "mis_pacientes" : (scopes.first?.scope ?? "")
    }

    /// La línea bajo el nombre del evento.
    static func detail(_ e: NotificationEventSetting) -> String {
        if e.always { return "🔒 \(e.alwaysReason ?? "Tu permiso lo vuelve obligatorio.")" }
        if let reason = e.mandatoryReason, !reason.isEmpty { return reason }
        return "Solo si te suscribes."
    }

    static func switchLabel(_ e: NotificationEventSetting) -> String {
        e.always ? "Siempre" : (e.subscribed ? "Suscrito" : "Suscribirme")
    }

    /// Por qué el interruptor está gris, o qué hace.
    static func switchHint(_ e: NotificationEventSetting) -> String {
        if e.always { return e.alwaysReason ?? "Tu permiso lo vuelve obligatorio." }
        if !e.subscribable { return "A este aviso no se puede suscribir" }
        return e.subscribed ? "Dejar de recibirlo cuando no te nombra" : "Recibirlo aunque no te nombre"
    }

    static func switchEnabled(_ e: NotificationEventSetting, saving: Bool) -> Bool {
        !e.always && e.subscribable && !saving
    }

    static func scopeEnabled(_ e: NotificationEventSetting, saving: Bool) -> Bool {
        !e.always && e.subscribed && !saving
    }

    static func scopeHint(_ e: NotificationEventSetting) -> String {
        e.subscribed ? "De quiénes te llega" : "Suscríbete para elegir de quiénes te llega"
    }
}

/// Cerrar la consulta (PAPER §43.5): sale de la lista; no es el alta del paciente.
enum CloseEpisode {
    static let hint = "Cerrar la consulta: sale de la lista de pacientes y se apagan las revisiones pendientes"
    static let confirmation = "Ya no sale en la lista de pacientes; se encuentra con el filtro «Cerrada» o buscándola."

    /// Por qué no se puede cerrar ahora, o `nil` si se puede. Mismo orden que `cerrarMotivo`
    /// en IntakeChat.vue.
    static func blockReason(
        episode: String?, viewingActive: Bool, episodeLoaded: Bool, episodeStatus: String?
    ) -> String? {
        if episode == nil { return "Elige un paciente con una consulta abierta" }
        if !viewingActive { return "Es una consulta anterior: solo se cierra la vigente" }
        if !episodeLoaded { return "Cargando el estado de la consulta…" }
        if episodeStatus == "cerrado" { return "Esta consulta ya está cerrada" }
        if episodeStatus == "alta" { return "El paciente está de alta: la consulta ya terminó" }
        return nil
    }
}
