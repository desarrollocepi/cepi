import SwiftUI

/// «Notificaciones» (PAPER §43.3), como `AjustesNotificaciones.vue`: los avisos obligatorios
/// se ven encendidos y grises con el motivo; los demás, con su interruptor y de quiénes
/// (mis pacientes / toda la organización). Se configuran para la org activa.
struct NotificationSettingsView: View {
    @Environment(Sesion.self) private var sesion
    @Environment(\.dismiss) private var dismiss
    @State private var loading = true
    @State private var error: String?
    @State private var orgId: String?
    @State private var events: [NotificationEventSetting] = []
    @State private var scopes: [NotificationScope] = []
    @State private var saving: Set<String> = []
    @State private var failures: [String: String] = [:]

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Text(NotificationSettingsLogic.intro)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
                if loading {
                    Section { HStack { ProgressView(); Text("Cargando…").foregroundStyle(.secondary) } }
                } else if let error {
                    Section {
                        Text(error).foregroundStyle(.red)
                        Button("Reintentar") { Task { await load() } }
                    }
                } else if orgId == nil {
                    Section { Text(NotificationSettingsLogic.noOrg).foregroundStyle(.secondary) }
                } else {
                    Section {
                        ForEach(events) { event in row(event) }
                    }
                }
            }
            .navigationTitle("Notificaciones")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Listo") { dismiss() }
                }
            }
            .refreshable { await load() }
            .task { await load() }
        }
    }

    private func row(_ event: NotificationEventSetting) -> some View {
        let isSaving = saving.contains(event.event)
        return VStack(alignment: .leading, spacing: 6) {
            Toggle(isOn: Binding(
                get: { event.always || event.subscribed },
                set: { on in Task { await save(event, subscribed: on, scope: event.scope ?? defaultScope) } }
            )) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(event.label).font(.body.weight(.semibold))
                    Text(NotificationSettingsLogic.detail(event))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
            .disabled(!NotificationSettingsLogic.switchEnabled(event, saving: isSaving))
            .accessibilityHint(NotificationSettingsLogic.switchHint(event))
            .accessibilityIdentifier("avisos.suscribir.\(event.event)")

            HStack {
                Text(NotificationSettingsLogic.switchLabel(event))
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(event.always ? Color.secondary : Marca.acento)
                Spacer()
                Picker("De quiénes", selection: Binding(
                    get: { event.scope ?? defaultScope },
                    set: { scope in Task { await save(event, subscribed: true, scope: scope) } }
                )) {
                    ForEach(scopes) { Text($0.label).tag($0.scope) }
                }
                .pickerStyle(.menu)
                .disabled(!NotificationSettingsLogic.scopeEnabled(event, saving: isSaving))
                .accessibilityHint(NotificationSettingsLogic.scopeHint(event))
                .accessibilityIdentifier("avisos.alcance.\(event.event)")
            }
            if let failure = failures[event.event] {
                Text(failure).font(.caption).foregroundStyle(.red)
            }
        }
        .padding(.vertical, 2)
    }

    private var defaultScope: String { NotificationSettingsLogic.defaultScope(scopes) }

    private func load() async {
        loading = events.isEmpty
        error = nil
        do {
            let settings = try await sesion.api.notificationSettings()
            orgId = settings.orgId
            events = settings.events
            scopes = settings.scopes
        } catch {
            if error.esCancelacion { return }
            self.error = "No se pudo leer la configuración: \(error.localizedDescription)"
        }
        loading = false
    }

    private func save(_ event: NotificationEventSetting, subscribed: Bool, scope: String?) async {
        guard !saving.contains(event.event) else { return }
        saving.insert(event.event)
        failures[event.event] = nil
        defer { saving.remove(event.event) }
        do {
            let result = try await sesion.api.setNotificationSubscription(event.event, subscribed: subscribed, scope: scope)
            if let index = events.firstIndex(where: { $0.event == event.event }) {
                events[index].subscribed = result.subscribed
                events[index].scope = result.scope
            }
        } catch {
            failures[event.event] = "No se guardó: \(error.localizedDescription)"
        }
    }
}
