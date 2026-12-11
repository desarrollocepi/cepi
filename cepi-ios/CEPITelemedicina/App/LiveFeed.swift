import Foundation
import Observation

/// Un aviso de cambio (PAPER §43.2). Trae solo ids: quien escucha decide si le toca y relee
/// por la API lo que tiene a la vista. `resync` no viene del servidor: lo emite la app al
/// reconectar, porque en el corte se pudieron perder avisos.
struct LiveChange: Decodable, Sendable, Equatable {
    var k: String
    var op: String?
    var id: String?
    var def: String?
    var org: String?
    var e: String?
    var parent: String?
    var refs: [String]

    static let resync = LiveChange(k: "resync")

    init(
        k: String, op: String? = nil, id: String? = nil, def: String? = nil, org: String? = nil,
        e: String? = nil, parent: String? = nil, refs: [String] = []
    ) {
        self.k = k
        self.op = op
        self.id = id
        self.def = def
        self.org = org
        self.e = e
        self.parent = parent
        self.refs = refs
    }

    enum CodingKeys: String, CodingKey { case k, op, id, def, org, e, parent, refs }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        k = try c.decodeIfPresent(String.self, forKey: .k) ?? ""
        op = try? c.decodeIfPresent(String.self, forKey: .op)
        id = try? c.decodeIfPresent(String.self, forKey: .id)
        def = try? c.decodeIfPresent(String.self, forKey: .def)
        org = try? c.decodeIfPresent(String.self, forKey: .org)
        e = try? c.decodeIfPresent(String.self, forKey: .e)
        parent = try? c.decodeIfPresent(String.self, forKey: .parent)
        refs = ((try? c.decodeIfPresent([String?].self, forKey: .refs)) ?? []).compactMap { $0 }
    }

    var isResync: Bool { k == "resync" }
    /// Un «visto» propio o ajeno: solo cambia los no leídos, no el contenido.
    var isRead: Bool { k == "entity_reads" }

    /// ¿Toca alguno de estos ids? (el registro, su padre, su ancla o sus `*_id`). Un resync
    /// toca todo. Igual que `touches` en `cepi-frontend/src/realtime.js`.
    func touches(_ ids: some Sequence<String?>) -> Bool {
        touches(ids.compactMap { $0 })
    }

    func touches(_ ids: some Sequence<String>) -> Bool {
        if isResync { return true }
        let set = Set(ids.filter { !$0.isEmpty })
        guard !set.isEmpty else { return false }
        if let id, set.contains(id) { return true }
        if let e, set.contains(e) { return true }
        if let parent, set.contains(parent) { return true }
        return refs.contains { set.contains($0) }
    }
}

/// Lee el SSE línea por línea. `URLSession.AsyncBytes.lines` se salta las líneas vacías, así
/// que no se puede esperar al `\n\n` que cierra el bloque: el servidor manda cada aviso en una
/// sola línea `data:` (JSON sin saltos), y esa línea lo completa.
struct SSELineParser: Sendable {
    struct Message: Equatable, Sendable {
        let event: String
        let data: String
    }

    private var event = "message"

    /// Una línea del stream; devuelve el mensaje si esa línea lo completó.
    mutating func feed(_ rawLine: String) -> Message? {
        let line = rawLine.hasSuffix("\r") ? String(rawLine.dropLast()) : rawLine
        if line.isEmpty {
            event = "message"
            return nil
        }
        if line.hasPrefix(":") { return nil }   // `: ping`
        if line.hasPrefix("event:") {
            event = line.dropFirst(6).trimmingCharacters(in: .whitespaces)
            return nil
        }
        if line.hasPrefix("data:") {
            var data = line.dropFirst(5)
            if data.first == " " { data = data.dropFirst() }
            let message = Message(event: event, data: String(data))
            event = "message"
            return message
        }
        return nil
    }
}

/// Agrupa ráfagas (un guardado dispara varios avisos): corre una vez tras `delay` de calma, o
/// a lo más cada `maxWait` con avisos seguidos. Igual que `debounce` de realtime.js.
@MainActor
final class LiveDebouncer {
    private let delay: Duration
    private let maxWait: Duration
    private var pending: Task<Void, Never>?
    private var first: ContinuousClock.Instant?
    private let action: @MainActor () async -> Void

    init(delay: Duration = .milliseconds(300), maxWait: Duration = .seconds(2), action: @escaping @MainActor () async -> Void) {
        self.delay = delay
        self.maxWait = maxWait
        self.action = action
    }

    func call() {
        let now = ContinuousClock.now
        if first == nil { first = now }
        pending?.cancel()
        if let first, now - first >= maxWait {
            fire()
            return
        }
        pending = Task { [weak self, delay] in
            try? await Task.sleep(for: delay)
            guard !Task.isCancelled else { return }
            self?.fire()
        }
    }

    func cancel() {
        pending?.cancel()
        pending = nil
        first = nil
    }

    private func fire() {
        pending = nil
        first = nil
        Task { await action() }
    }
}

/// El stream de avisos en vivo de la sesión (PAPER §43.2): uno solo para toda la app. Lo abre
/// `PrincipalView` mientras la app está en primer plano y lo vuelve a abrir al cambiar de org
/// (el token cambia). Quien escucha pide `changes()` y relee lo suyo.
@MainActor
@Observable
final class LiveFeed {
    /// El stream está conectado: los sondeos de respaldo se espacian.
    private(set) var isLive = false
    /// El usuario según el servidor (llega en el `hello`).
    private(set) var userId: String?

    @ObservationIgnored private var listeners: [UUID: AsyncStream<LiveChange>.Continuation] = [:]
    @ObservationIgnored private var connectedOnce = false
    /// Cuándo llegó el último dato del stream, para el vigilante.
    @ObservationIgnored private var lastData = ContinuousClock.now

    /// Sin datos en este plazo, la conexión está muerta aunque el socket siga abierto (un
    /// teléfono que cambió de red): se reabre. El servidor manda `: ping` cada 25 s.
    nonisolated static let watchdog: Duration = .seconds(60)

    /// Los avisos desde ahora. Se deja de escuchar al cancelar la tarea que itera.
    func changes() -> AsyncStream<LiveChange> {
        let key = UUID()
        let (stream, continuation) = AsyncStream<LiveChange>.makeStream(bufferingPolicy: .bufferingNewest(64))
        listeners[key] = continuation
        continuation.onTermination = { [weak self] _ in
            Task { @MainActor in self?.listeners[key] = nil }
        }
        return stream
    }

    func emit(_ change: LiveChange) {
        for continuation in listeners.values { continuation.yield(change) }
    }

    /// Espera de reintento tras `failures` fallos seguidos: 1 s, 2 s, 4 s… hasta 15 s; con la
    /// sesión rechazada (401/403), 15 s de una.
    nonisolated static func retryDelay(failures: Int, unauthorized: Bool) -> Duration {
        if unauthorized { return .seconds(15) }
        let seconds = min(15, 1 << min(max(failures - 1, 0), 4))
        return .seconds(seconds)
    }

    /// Conecta y reconecta hasta que se cancele la tarea (la app pasó a segundo plano, cambió
    /// la org o se cerró la sesión).
    func run(api: CEPIAPI) async {
        var failures = 0
        defer { isLive = false }
        while !Task.isCancelled {
            var unauthorized = false
            do {
                try await connect(api: api) { failures = 0 }
            } catch let error as APIError where error.status == 401 || error.status == 403 {
                unauthorized = true
            } catch {}
            isLive = false
            guard !Task.isCancelled else { return }
            failures += 1
            try? await Task.sleep(for: Self.retryDelay(failures: failures, unauthorized: unauthorized))
        }
    }

    private func connect(api: CEPIAPI, onHello: () -> Void) async throws {
        let bytes = try await api.cliente.eventStream()
        let dataTask = bytes.task
        lastData = .now
        // El vigilante: sin datos en `watchdog`, corta el pedido y el bucle de abajo termina.
        let watchdog = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(10))
                guard let self, !Task.isCancelled else { return }
                if ContinuousClock.now - self.lastData > LiveFeed.watchdog {
                    dataTask.cancel()
                    return
                }
            }
        }
        defer {
            watchdog.cancel()
            dataTask.cancel()
        }
        var parser = SSELineParser()
        for try await line in bytes.lines {
            lastData = .now
            guard let message = parser.feed(line) else { continue }
            handle(message, onHello: onHello)
        }
    }

    private func handle(_ message: SSELineParser.Message, onHello: () -> Void) {
        switch message.event {
        case "hello":
            struct Hello: Decodable { let user_id: String? }
            userId = (try? JSONDecoder().decode(Hello.self, from: Data(message.data.utf8)))?.user_id
            isLive = true
            onHello()
            // Al reconectar se pudo perder algo: que todos relean.
            if connectedOnce { emit(.resync) }
            connectedOnce = true
        case "change":
            if let change = try? JSONDecoder().decode(LiveChange.self, from: Data(message.data.utf8)) {
                emit(change)
            }
        default:
            break
        }
    }
}
