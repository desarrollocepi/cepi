import Foundation
import Observation
import SwiftUI

/// Las secciones de afuera del paciente (PAPER §24.2.1, §40, §41) y los saltos entre ellas:
/// «Ver en el calendario» desde la Evolución abre el Calendario en ese día.
@MainActor
@Observable
final class AppNavigation {
    enum Tab: Hashable { case patients, gallery, calendar, reports }

    var tab: Tab = .patients
    /// Día que el Calendario tiene que mostrar; lo consume al verlo.
    var calendarDay: String?

    func showCalendar(day: String) {
        calendarDay = day
        tab = .calendar
    }
}

/// Abre a un paciente desde una lista que no es la de Pacientes (Galería, Calendario,
/// Reportes): pide el registro al ERP y lo deja listo para la navegación.
@MainActor
@Observable
final class PatientOpener {
    /// El id que se está pidiendo.
    private(set) var opening: String?
    var opened: FilaPaciente?
    var error: String?

    func open(_ patientId: String?, name: String? = nil, api: CEPIAPI) async {
        guard let patientId, opening == nil else { return }
        opening = patientId
        error = nil
        defer { opening = nil }
        do {
            opened = FilaPaciente(try await api.entidad(patientId))
        } catch {
            guard !error.esCancelacion else { return }
            self.error = "No se pudo abrir a \(name ?? "este paciente"): \(error.localizedDescription)"
        }
    }
}

extension View {
    /// La navegación al paciente abierto con `PatientOpener`, en la sección pedida, y el aviso
    /// si no se pudo abrir.
    func patientDestination(
        _ opener: PatientOpener, section: Binding<PacienteView.Seccion>,
        onListChanged: @escaping () async -> Void = {}
    ) -> some View {
        modifier(PatientDestination(opener: opener, section: section, onListChanged: onListChanged))
    }
}

private struct PatientDestination: ViewModifier {
    @Bindable var opener: PatientOpener
    @Binding var section: PacienteView.Seccion
    let onListChanged: () async -> Void

    func body(content: Content) -> some View {
        content
            .navigationDestination(item: $opener.opened) { patient in
                PacienteView(fila: patient, seccion: $section, onListChanged: onListChanged) {
                    opener.opened = nil
                }
                .id(patient.id)
            }
            .alert("No se pudo abrir el paciente", isPresented: Binding(
                get: { opener.error != nil },
                set: { if !$0 { opener.error = nil } }
            )) {
                Button("Aceptar", role: .cancel) {}
            } message: {
                Text(opener.error ?? "")
            }
    }
}
