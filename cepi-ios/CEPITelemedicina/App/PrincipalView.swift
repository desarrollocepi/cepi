import SwiftUI

/// Lo que se ve con la sesión abierta: pacientes, galería, calendario y reportes
/// (PAPER §24.2.1, D-Aux-22, §40, §41). El Calendario reemplaza a Controles y absorbe Turnos
/// (§32.3, 2026-12-03). Dentro de un paciente hay otras secciones, esas sí deslizables
/// (`PacienteView`).
struct PrincipalView: View {
    @Environment(Sesion.self) private var sesion
    @Environment(\.scenePhase) private var phase
    @State private var navigation = AppNavigation()

    var body: some View {
        TabView(selection: $navigation.tab) {
            PacientesView()
                .tabItem { Label("Pacientes", systemImage: "person.2") }
                .tag(AppNavigation.Tab.patients)

            GaleriaView()
                .tabItem { Label("Galería", systemImage: "photo.on.rectangle.angled") }
                .tag(AppNavigation.Tab.gallery)

            CalendarView()
                .tabItem { Label("Calendario", systemImage: "calendar") }
                .tag(AppNavigation.Tab.calendar)

            ReportsView()
                .tabItem { Label("Reportes", systemImage: "chart.bar.xaxis") }
                .tag(AppNavigation.Tab.reports)
        }
        .environment(navigation)
        // Los avisos en vivo (PAPER §43.2): un solo stream, abierto en primer plano. Otra org
        // es otro token: la tarea se relanza y reconecta con el nuevo.
        .task(id: LiveKey(active: phase == .active, org: sesion.usuario?.orgActiva)) {
            guard phase == .active else { return }
            await sesion.live.run(api: sesion.api)
        }
    }
}

private struct LiveKey: Equatable {
    let active: Bool
    let org: String?
}
