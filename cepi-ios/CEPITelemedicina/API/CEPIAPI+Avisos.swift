import Foundation

/// PAPER §43: no leídos, cerrar la consulta y configuración de avisos.
extension CEPIAPI {
    /// Marca el paciente como visto por quien consulta (PAPER §43.4).
    func markSeen(_ entityId: String) async throws {
        let ruta = "/api/reads/\(entityId)"
        let _: Confirmacion = try await cliente.post(ruta, json: [String: String]())
    }

    /// Por paciente, cuántos movimientos de otros desde que lo abrió quien consulta.
    func unread(ids: [String]) async throws -> [String: Int] {
        guard !ids.isEmpty else { return [:] }
        let r: UnreadCounts = try await cliente.post("/api/reads/unread", json: UnreadRequest(ids: ids))
        return r.counts
    }

    /// Cierra la consulta (PAPER §43.5): sale de la lista; no es el alta. Un 409 llega como
    /// `APIError` con el motivo del bot («Esta consulta ya está cerrada»).
    func closeEpisode(_ episodeId: String) async throws {
        let _: Confirmacion = try await cliente.post("/api/bot/episodio/cerrar", json: ["episode_id": episodeId])
    }

    /// La configuración de avisos de la org activa (PAPER §43.3).
    func notificationSettings() async throws -> NotificationSettings {
        try await cliente.get("/api/notifications/settings")
    }

    func setNotificationSubscription(
        _ event: String, subscribed: Bool, scope: String?
    ) async throws -> NotificationSubscription {
        let ruta = "/api/notifications/settings/\(event)"
        return try await cliente.put(ruta, json: NotificationSubscription(subscribed: subscribed, scope: scope))
    }
}
