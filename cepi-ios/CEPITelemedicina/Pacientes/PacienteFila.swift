import SwiftUI

/// Una fila de la lista. El LED de la derecha es el estado de la ficha actual: va al costado
/// y no en una línea más, para que la fila no crezca.
struct PacienteFila: View {
    let fila: FilaPaciente
    let revision: PendienteRevision?
    let asignacion: Asignacion?
    let estado: EstadoFicha
    /// Movimientos de otros desde que se abrió (PAPER §43.4); el abierto, 0.
    var newCount = 0
    /// Solo quien tiene el permiso ve «Archivar» (D-Aux-23).
    var puedeArchivar = false
    /// La acción elegida en el menú «⋯» de la fila.
    var alElegir: (Accion) -> Void = { _ in }

    enum Accion { case chat, ficha, imagenes, copiarCedula, archivar, seguimiento }

    var body: some View {
        HStack(spacing: 12) {
            Text(fila.iniciales.isEmpty ? "?" : fila.iniciales)
                .font(.subheadline.weight(.bold))
                .foregroundStyle(.white)
                .frame(width: 40, height: 40)
                .background(Marca.acento, in: Circle())
                .accessibilityHidden(true)

            // En el iPad la lista va en una columna angosta (obs. del 16/12: el chip de
            // prioridad salía en vertical y el nombre se cortaba en dos letras). Por eso los
            // avisos van en la línea del nombre y a la derecha solo quedan «⋯» y el LED.
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(fila.nombre)
                        .font(.body.weight(newCount > 0 ? .heavy : .semibold))
                        .lineLimit(1)
                        // El círculo de iniciales también es texto: sin esto, quien lea la fila de
                        // afuera (los UI tests) se queda con "FS" en lugar del nombre.
                        .accessibilityIdentifier("paciente.nombre")
                    Spacer(minLength: 0)
                    if newCount > 0 {
                        Text(newCount > 99 ? "99+" : "\(newCount)")
                            .font(.caption2.weight(.bold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 6)
                            .frame(minWidth: 20, minHeight: 20)
                            .background(Marca.unread, in: Capsule())
                            .accessibilityLabel("\(newCount) movimiento(s) de otros desde que lo abriste")
                            .fixedSize()
                            .accessibilityIdentifier("paciente.sinLeer")
                    }
                    if let revision {
                        Text("revisar")
                            .font(.caption2.weight(.heavy))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .background(Marca.revisar, in: Capsule())
                            .fixedSize()
                            .accessibilityLabel("\(revision.pendientes) pendiente(s) de revisión derivadas a ti")
                    }
                }
                HStack(spacing: 6) {
                    Text("CC: \(fila.cedula ?? "—")")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                    // Prioridad clínica de la consulta (PAPER §34), como el chip `.prio` de ChatList.vue.
                    // Sin prioridad elegida sale «Programada» (por defecto, 2026-12-04).
                    if let asignacion {
                        let prioridad = asignacion.effectivePriority
                        Text(prioridad.rawValue)
                            .font(.caption2.weight(.bold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 1)
                            .background(prioridad.color, in: Capsule())
                            .fixedSize()
                            .accessibilityLabel("Prioridad clínica: \(prioridad.rawValue)\(asignacion.hasDefaultPriority ? " (por defecto)" : "")")
                    }
                }
                HStack(spacing: 6) {
                    if let fecha = Fechas.shortDay(asignacion?.fecha) {
                        Text(fecha)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                            .fixedSize()
                            .accessibilityLabel("Consulta del \(fecha)")
                            .accessibilityIdentifier("paciente.fecha")
                    }
                    if let nombre = asignacion?.aCargo {
                        Label(nombre, systemImage: iconoACargo)
                            .font(.caption.weight(.medium))
                            .foregroundStyle(Marca.acento)
                            .lineLimit(1)
                    }
                }
            }

            // Las acciones del paciente, como el «⋯» de ChatList.vue. `borderless`: sin él, en una
            // fila de List el toque del menú también selecciona la fila.
            Menu {
                Button("Abrir el chat", systemImage: "bubble.left") { alElegir(.chat) }
                Button("Ver la ficha", systemImage: "list.clipboard") { alElegir(.ficha) }
                Button("Ver las imágenes", systemImage: "photo.on.rectangle") { alElegir(.imagenes) }
                Button("Seguimiento (quién revisó)", systemImage: "checklist") { alElegir(.seguimiento) }
                Button(
                    fila.cedula == nil ? "Copiar la cédula (no tiene)" : "Copiar la cédula",
                    systemImage: "doc.on.doc"
                ) { alElegir(.copiarCedula) }
                    .disabled(fila.cedula == nil)
                if puedeArchivar {
                    Divider()
                    Button("Archivar paciente", systemImage: "archivebox") { alElegir(.archivar) }
                }
            } label: {
                Image(systemName: "ellipsis")
                    .font(.body.weight(.semibold))
                    .foregroundStyle(.secondary)
                    .frame(width: 32, height: 32)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.borderless)
            .accessibilityLabel("Acciones de \(fila.nombre)")
            .accessibilityIdentifier("paciente.acciones")

            // Quién ya la revisó (PAPER §38.7): «✓ N» junto al LED. Tocar los dos abre el
            // seguimiento: estado y quién lo dejó, responsable, derivados y revisores.
            Button { alElegir(.seguimiento) } label: {
                HStack(spacing: 4) {
                    if let n = asignacion?.reviewers.count, n > 0 {
                        Text("✓ \(n)")
                            .font(.caption2.weight(.bold))
                            .foregroundStyle(Color(red: 0.08, green: 0.5, blue: 0.24))
                            .padding(.horizontal, 6)
                            .padding(.vertical, 1)
                            .background(Color(red: 0.86, green: 0.99, blue: 0.91), in: Capsule())
                            .fixedSize()
                            .accessibilityIdentifier("paciente.revisados")
                    }
                    LedEstado(estado: estado)
                }
                .frame(minWidth: 24, minHeight: 32)
                .contentShape(Rectangle())
            }
            .buttonStyle(.borderless)
            .accessibilityLabel("Ficha: \(estado.etiqueta)\(revisadosTexto). Ver seguimiento")
            .accessibilityIdentifier("paciente.seguimiento")
        }
        .padding(.vertical, 2)
    }

    private var revisadosTexto: String {
        guard let r = asignacion?.reviewers, !r.isEmpty else { return "" }
        return ", revisado por \(r.map(\.name).joined(separator: ", "))"
    }

    /// Cómo quedó a cargo, como `acargoMeta` en ChatList.vue.
    private var iconoACargo: String {
        switch asignacion?.origen {
        case "derivado_grupo": "person.3"
        case "derivado": "arrow.turn.up.right"
        case "creador": "person"
        default: "stethoscope"
        }
    }
}
