import SwiftUI

/// Seguimiento de la consulta vigente (PAPER §38.7, obs. del Dr. Palacios del 16/12): en qué
/// estado está y quién lo dejó así, quién la tiene a cargo, a quién está derivada y quién ya
/// la revisó. Igual que `SeguimientoConsulta.vue`. Todo sale de la lista: no hace otra llamada.
struct FollowUpSheet: View {
    let nombre: String
    let asignacion: Asignacion?
    let onOpen: () -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                if let a = asignacion {
                    let estado = EstadoFicha(a.estado)
                    Section("Estado") {
                        HStack(spacing: 8) {
                            LedEstado(estado: estado)
                            Text(estado.etiqueta)
                        }
                        if let by = a.statusBy {
                            Text("Lo dejó \(by.name.isEmpty ? "alguien sin usuario" : by.name)\(Self.when(by.at).map { ", \($0)" } ?? "")")
                                .font(.subheadline).foregroundStyle(.secondary)
                        }
                    }
                    .accessibilityIdentifier("seguimiento.estado")
                    Section("Responsable") {
                        Text(a.nombre ?? "Sin responsable")
                        if let origen = Self.origin(a.origen) {
                            Text(origen).font(.subheadline).foregroundStyle(.secondary)
                        }
                    }
                    Section("Derivado a") {
                        if a.derivados.isEmpty {
                            Text("Sin derivaciones pendientes").foregroundStyle(.secondary)
                        } else {
                            ForEach(a.derivados, id: \.id) { Text("\($0.nombre) (pendiente)") }
                        }
                    }
                    Section("Revisado por") {
                        if a.reviewers.isEmpty {
                            Text("Nadie lo ha marcado «Revisado» todavía").foregroundStyle(.secondary)
                        } else {
                            ForEach(a.reviewers, id: \.id) { r in
                                HStack {
                                    Text("✓ \(r.name)")
                                    Spacer()
                                    Text(Self.when(r.at) ?? "").font(.subheadline).foregroundStyle(.secondary)
                                }
                            }
                        }
                    }
                    .accessibilityIdentifier("seguimiento.revisores")
                } else {
                    Text("Este paciente no tiene consultas en esta organización.").foregroundStyle(.secondary)
                }
            }
            .navigationTitle(nombre)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cerrar") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Abrir el paciente") { onOpen() } }
            }
        }
        .presentationDetents([.medium, .large])
    }

    static func origin(_ source: String?) -> String? {
        switch source {
        case "responsable": "La tomó"
        case "derivado": "Derivado, pendiente de revisión"
        case "derivado_grupo": "Derivado a un círculo, pendiente"
        case "creador": "Creó el caso"
        default: nil
        }
    }

    /// «16 dic, 12:40» en la hora del dispositivo, a partir del ISO del backend.
    static func when(_ iso: String?) -> String? {
        guard let iso else { return nil }
        let withFraction = ISO8601DateFormatter()
        withFraction.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard let date = withFraction.date(from: iso) ?? ISO8601DateFormatter().date(from: iso) else { return nil }
        return date.formatted(.dateTime.day().month(.abbreviated).hour().minute().locale(Locale(identifier: "es_EC")))
    }
}
