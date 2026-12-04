import SwiftUI

/// Lo que se ve con la sesión abierta: pacientes, galería, calendario y reportes
/// (PAPER §24.2.1, D-Aux-22, §40, §41). El Calendario reemplaza a Controles y absorbe Turnos
/// (§32.3, 2026-12-03). Dentro de un paciente hay otras secciones, esas sí deslizables
/// (`PacienteView`).
struct PrincipalView: View {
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
    }
}
