import SwiftUI

/// Aviso de versión nueva (PAPER §44): `app-versions.json` de la web dice la que cada canal ya
/// ofrece. No bloquea: «✕» lo oculta hasta volver a abrir la app.
@MainActor
@Observable
final class AppUpdate {
    enum Channel: String {
        case appStore, testFlight

        /// TestFlight instala con un recibo de pruebas.
        static var current: Channel {
            Bundle.main.appStoreReceiptURL?.lastPathComponent == "sandboxReceipt" ? .testFlight : .appStore
        }

        var url: URL {
            switch self {
            case .appStore: URL(string: "https://apps.apple.com/app/cepi-telemedicina/id6812936715")!
            case .testFlight: URL(string: "itms-beta://beta.itunes.apple.com/v1/app/6812936715")!
            }
        }
    }

    static let checkEvery: TimeInterval = 30 * 60

    /// La versión que se puede instalar, si es mayor que esta y no se descartó.
    private(set) var available: String?
    let channel: Channel
    private let installed: String
    private let source: () async -> Data?
    private var dismissed = false
    private var checkedAt: Date?

    init(
        installed: String = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "",
        channel: Channel = .current,
        source: @escaping () async -> Data? = AppUpdate.fetch
    ) {
        self.installed = installed
        self.channel = channel
        self.source = source
    }

    /// Al volver a primer plano; como mucho cada 30 min. Un fallo de red se reintenta la próxima vez.
    func check(now: Date = .now) async {
        if dismissed { return }
        if let checkedAt, now.timeIntervalSince(checkedAt) < Self.checkEvery { return }
        guard let data = await source(), let latest = Self.parse(data, channel: channel) else { return }
        checkedAt = now
        available = Self.isNewer(latest, than: installed) ? latest : nil
    }

    func dismiss() {
        dismissed = true
        available = nil
    }

    /// Compara por números: 1.10 es mayor que 1.9. Lo que no es una versión no avisa.
    nonisolated static func isNewer(_ latest: String, than installed: String) -> Bool {
        func parts(_ text: String) -> [Int]? {
            let all = text.split(separator: ".", omittingEmptySubsequences: false).map { Int($0) }
            return all.contains(nil) ? nil : all.compactMap { $0 }
        }
        guard let a = parts(latest), let b = parts(installed) else { return false }
        for i in 0..<max(a.count, b.count) {
            let x = i < a.count ? a[i] : 0, y = i < b.count ? b[i] : 0
            if x != y { return x > y }
        }
        return false
    }

    nonisolated static func parse(_ data: Data, channel: Channel) -> String? {
        let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        return (json?["ios"] as? [String: Any])?[channel.rawValue] as? String
    }

    nonisolated static func fetch() async -> Data? {
        var request = URLRequest(url: Config.webBase.appending(path: "app-versions.json"))
        request.cachePolicy = .reloadIgnoringLocalCacheData
        request.timeoutInterval = 10
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return data
    }
}

struct UpdateBar: View {
    let version: String
    let onUpdate: () -> Void
    let onDismiss: () -> Void

    var body: some View {
        HStack(spacing: 10) {
            Text("Hay una versión nueva (\(version)). Actualiza para que todo funcione bien.")
                .frame(maxWidth: .infinity, alignment: .leading)
            Button("Actualizar", action: onUpdate)
                .buttonStyle(.borderedProminent)
                .controlSize(.small)
                .accessibilityIdentifier("version.actualizar")
            Button(action: onDismiss) { Image(systemName: "xmark") }
                .accessibilityLabel("Más tarde")
        }
        .font(.footnote.weight(.semibold))
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .background(Color.yellow.opacity(0.22))
    }
}
