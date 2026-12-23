import SwiftUI

/// Lo que alguien hizo en la ficha o la evolución, firmado y con enlace (PAPER §46.2).
struct TarjetaEvento: View {
    let evento: MensajeHilo
    let alEnlace: (EnlaceEvento) -> Void

    private var esTarjeta: Bool { !(evento.cuerpo ?? "").isEmpty || !evento.campos.isEmpty }
    private var acento: Color {
        switch evento.tipo {
        case "observacion": .orange
        case "respuesta": .green
        default: .blue
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline) {
                (Text(Self.icono[evento.tipo ?? ""] ?? "•") + Text(" ")
                    + Text(Self.firma(evento)).bold()
                    + Text(" " + (evento.titulo ?? "")))
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                Spacer(minLength: 6)
                Text(Self.hora(evento.ts)).font(.caption2).foregroundStyle(.tertiary)
            }
            if let cuerpo = evento.cuerpo, !cuerpo.isEmpty {
                Text(cuerpo).font(.callout).textSelection(.enabled)
            }
            ForEach(evento.campos, id: \.self) { campo in
                (Text(campo.label + ": ").bold() + Text(campo.value)).font(.footnote)
            }
            if let enlace = evento.enlace {
                Button(enlace.section == "evolucion" ? "Ver en la evolución →" : "Ver en la ficha →") { alEnlace(enlace) }
                    .font(.footnote.weight(.semibold))
                    .buttonStyle(.borderless)
            }
        }
        .padding(esTarjeta ? 10 : 2)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(esTarjeta ? acento.opacity(0.08) : .clear, in: RoundedRectangle(cornerRadius: 8))
        .overlay {
            if esTarjeta { RoundedRectangle(cornerRadius: 8).stroke(acento.opacity(0.35)) }
        }
    }

    private static let icono = [
        "evolucion": "📈", "observacion": "📝", "respuesta": "✅",
        "cambio": "✏️", "derivacion": "↪️", "revisado": "☑️",
    ]

    /// Quién firma el evento. El título va en tercera persona («derivó», «agregó»): el autor
    /// propio se nombra igual, con «(tú)», para no escribir «Tú derivó».
    nonisolated static func firma(_ evento: MensajeHilo) -> String {
        let nombre = evento.autorNombre ?? "Alguien"
        return evento.propio ? "\(nombre) (tú)" : nombre
    }

    nonisolated static func hora(_ ts: String?) -> String {
        guard let fecha = Fechas.iso(ts) else { return "" }
        return fecha.formatted(.dateTime.day().month(.abbreviated).hour().minute().locale(Locale(identifier: "es_EC")))
    }
}

/// «Participan:» quién hizo algo en el caso, quién está en línea (punto verde) y quién lo
/// tiene abierto ahora. Tocar a alguien dice qué hizo (PAPER §46.4).
struct FranjaParticipantes: View {
    let participantes: [Participante]
    let presencia: Presencia
    let yoId: String?
    @State private var detalle: Participante?

    nonisolated static func ordenados(_ participantes: [Participante], _ presencia: Presencia) -> [Participante] {
        let enLinea = Set(presencia.online.map(\.id))
        let viendo = Set(presencia.viewing.map(\.id))
        let extra = presencia.viewing.filter { v in !participantes.contains { $0.id == v.id } }
            .map { Participante(id: $0.id, name: $0.name, roles: ["tiene abierto este paciente"], ultimo: nil) }
        return (participantes + extra).sorted { a, b in
            if viendo.contains(a.id) != viendo.contains(b.id) { return viendo.contains(a.id) }
            if enLinea.contains(a.id) != enLinea.contains(b.id) { return enLinea.contains(a.id) }
            return (a.ultimo ?? "") > (b.ultimo ?? "")
        }
    }

    var body: some View {
        let enLinea = Set(presencia.online.map(\.id))
        let viendo = Set(presencia.viewing.map(\.id))
        let lista = Self.ordenados(participantes, presencia)
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                Text("Participan:").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                if lista.isEmpty { Text("nadie más todavía").font(.caption).foregroundStyle(.secondary) }
                ForEach(lista) { p in
                    Button { detalle = p } label: {
                        HStack(spacing: 4) {
                            Circle().fill(enLinea.contains(p.id) ? Color.green : Color.gray.opacity(0.4)).frame(width: 7, height: 7)
                            Text(p.id == yoId ? "Tú" : p.name).font(.caption)
                            if viendo.contains(p.id) && p.id != yoId {
                                Text("viendo ahora").font(.caption2.weight(.semibold)).foregroundStyle(.green)
                            }
                        }
                        .padding(.horizontal, 8).padding(.vertical, 3)
                        .overlay(Capsule().stroke(viendo.contains(p.id) ? Color.green : Color.gray.opacity(0.3)))
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("\(p.name), \(enLinea.contains(p.id) ? "en línea" : "desconectado")")
                }
            }
            .padding(.horizontal, 12).padding(.vertical, 4)
        }
        .alert(item: $detalle) { p in
            let estado = viendo.contains(p.id) ? "Tiene abierto este paciente" : (enLinea.contains(p.id) ? "En línea" : "Desconectado")
            let ultimo = p.ultimo.map { "\nÚltima actividad: " + TarjetaEvento.hora($0) } ?? ""
            return Alert(
                title: Text(p.id == yoId ? "Tú" : p.name),
                message: Text(estado + "\n" + p.roles.map { "• " + $0 }.joined(separator: "\n") + ultimo),
                dismissButton: .default(Text("Cerrar"))
            )
        }
    }
}
