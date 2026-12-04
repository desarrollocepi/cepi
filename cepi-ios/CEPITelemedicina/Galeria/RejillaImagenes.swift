import SwiftUI

/// Rejilla de imágenes clínicas. La usan la galería de la organización y la pestaña de
/// imágenes del paciente: cambia qué se pide, no cómo se ve. `header` va arriba de las fotos
/// y se desplaza con ellas (los consentimientos del paciente, PAPER §31.3).
struct RejillaImagenes<Header: View>: View {
    let modelo: GaleriaModelo
    /// Qué decir cuando no hay ninguna (con búsqueda vacía).
    let vacio: String
    /// Con el paciente abierto no hace falta repetir su nombre en cada foto.
    var mostrarPaciente = true
    /// Tocar el nombre bajo la foto abre al paciente (Galería). Sin esto el nombre es texto.
    var onOpenPatient: ((ImagenGaleria) -> Void)?
    let header: Header

    @Environment(Sesion.self) private var sesion
    @State private var abierta: ImagenGaleria?

    private let columnas = [GridItem(.adaptive(minimum: 110), spacing: 6)]

    init(
        modelo: GaleriaModelo, vacio: String, mostrarPaciente: Bool = true,
        onOpenPatient: ((ImagenGaleria) -> Void)? = nil, @ViewBuilder header: () -> Header
    ) {
        self.modelo = modelo
        self.vacio = vacio
        self.mostrarPaciente = mostrarPaciente
        self.onOpenPatient = onOpenPatient
        self.header = header()
    }

    /// Con cabecera el estado (cargando, vacío, error) va debajo de ella y no la tapa.
    private var hasHeader: Bool { Header.self != EmptyView.self }

    var body: some View {
        ScrollView {
            if hasHeader {
                header
                Text("Imágenes clínicas")
                    .font(.subheadline.weight(.bold))
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 6)
                    .padding(.top, 8)
                estado
                    .frame(maxWidth: .infinity)
                    .frame(minHeight: modelo.cargado && !modelo.visibles.isEmpty ? 0 : 220)
            }

            LazyVGrid(columns: columnas, spacing: 6) {
                ForEach(modelo.visibles) { imagen in
                    celda(imagen)
                    .onAppear {
                        // Al llegar al final de lo cargado se pide la página siguiente.
                        if imagen.id == modelo.visibles.last?.id {
                            Task { await modelo.siguientePagina(api: sesion.api) }
                        }
                    }
                }
            }
            .padding(6)

            if modelo.cargando && !modelo.imagenes.isEmpty {
                ProgressView().padding()
            }
        }
        .overlay {
            if !hasHeader { estado }
        }
        .fullScreenCover(item: $abierta) { imagen in
            VisorImagen(id: imagen.adjunto)
                .environment(sesion)
        }
    }

    @ViewBuilder
    private var estado: some View {
        if !modelo.cargado {
            if let error = modelo.error {
                ContentUnavailableView {
                    Label("No se pudieron cargar las imágenes", systemImage: "photo.badge.exclamationmark")
                } description: {
                    Text(error)
                } actions: {
                    Button("Reintentar") { Task { await modelo.recargar(api: sesion.api) } }
                }
            } else {
                ProgressView("Cargando imágenes…")
            }
        } else if modelo.visibles.isEmpty {
            if modelo.busqueda.isEmpty {
                ContentUnavailableView(vacio, systemImage: "photo.on.rectangle")
            } else {
                ContentUnavailableView.search(text: modelo.busqueda)
            }
        }
    }

    private func celda(_ imagen: ImagenGaleria) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Button { abierta = imagen } label: {
                ImagenAutenticada(id: imagen.adjunto, ladoMaximo: 420)
                    .frame(height: 110)
                    .frame(maxWidth: .infinity)
                    .clipped()
                    .background(.fill.tertiary)
                    .clipShape(RoundedRectangle(cornerRadius: 8))
                    .overlay(alignment: .bottomLeading) { qualityBadge(imagen) }
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Ampliar \(pie(imagen).isEmpty ? "imagen" : pie(imagen))")

            if mostrarPaciente, let paciente = imagen.paciente, !paciente.isEmpty {
                if let onOpenPatient {
                    // El nombre lleva a la ficha del paciente. Sin paciente el botón queda gris.
                    Button { onOpenPatient(imagen) } label: {
                        Text(paciente)
                            .font(.caption2.weight(.medium))
                            .underline(imagen.pacienteId != nil)
                            .lineLimit(1)
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(imagen.pacienteId != nil ? Color.accentColor : Color.primary)
                    .disabled(imagen.pacienteId == nil)
                    .accessibilityHint(imagen.pacienteId != nil
                        ? "Abrir la ficha de \(paciente)" : "Esta imagen no está vinculada a ningún paciente")
                } else {
                    Text(paciente)
                        .font(.caption2.weight(.medium))
                        .lineLimit(1)
                }
            }
            Text(pie(imagen))
                .font(.caption2)
                .foregroundStyle(.secondary)
                .lineLimit(1)
        }
    }

    /// La etiqueta de la revisión de calidad que corre en segundo plano (PAPER §42). Apta o
    /// sin estado: nada.
    @ViewBuilder
    private func qualityBadge(_ imagen: ImagenGaleria) -> some View {
        if let badge = QualityBadge(status: imagen.inspectionStatus, reasons: imagen.qualityReasons) {
            Text(badge.text)
                .font(.caption2.weight(.semibold))
                .lineLimit(1)
                .padding(.horizontal, 6)
                .padding(.vertical, 2)
                .foregroundStyle(badge.foreground)
                .background(badge.background, in: Capsule())
                .padding(5)
                .accessibilityLabel(badge.detail)
        }
    }

    /// Lo que identifica el caso de un vistazo: fecha y diagnóstico (o la región del cuerpo).
    private func pie(_ imagen: ImagenGaleria) -> String {
        let fecha = imagen.fecha.flatMap(Fechas.dia)
            .map { $0.formatted(.dateTime.day(.twoDigits).month(.abbreviated).locale(Locale(identifier: "es"))) }
            ?? String(imagen.fecha?.prefix(10) ?? "")
        let detalle = [imagen.codigoCIE10, imagen.diagnostico ?? imagen.region]
            .compactMap { $0 }
            .filter { !$0.isEmpty }
            .joined(separator: " · ")
        return [fecha, detalle].filter { !$0.isEmpty }.joined(separator: " · ")
    }
}

extension RejillaImagenes where Header == EmptyView {
    init(
        modelo: GaleriaModelo, vacio: String, mostrarPaciente: Bool = true,
        onOpenPatient: ((ImagenGaleria) -> Void)? = nil
    ) {
        self.init(modelo: modelo, vacio: vacio, mostrarPaciente: mostrarPaciente, onOpenPatient: onOpenPatient) { EmptyView() }
    }
}

/// Etiqueta de la revisión de calidad (PAPER §42), como `qualityBadge` de RejillaImagenes.vue.
struct QualityBadge: Equatable {
    let text: String
    /// Lo que dice el tooltip de la web.
    let detail: String
    let status: String

    init?(status: String?, reasons: String?) {
        let motivos = reasons?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        switch status {
        case "pendiente":
            text = "⏳ Revisando calidad"
            detail = "La revisión automática de calidad corre en segundo plano"
        case "no_apta":
            text = "⚠️ No apta"
            detail = motivos.isEmpty ? "No apta. Conviene subir otra." : "No apta: \(motivos). Conviene subir otra."
        case "error":
            text = "Sin revisar"
            detail = motivos.isEmpty ? "No se pudo revisar la calidad" : "No se pudo revisar la calidad: \(motivos)"
        default:
            return nil
        }
        self.status = status ?? ""
    }

    var foreground: Color {
        switch status {
        case "pendiente": Color(red: 0x07 / 255, green: 0x59 / 255, blue: 0x85 / 255)
        case "no_apta": Color(red: 0x92 / 255, green: 0x40 / 255, blue: 0x0E / 255)
        default: Color(red: 0x47 / 255, green: 0x55 / 255, blue: 0x69 / 255)
        }
    }

    var background: Color {
        switch status {
        case "pendiente": Color(red: 0xE0 / 255, green: 0xF2 / 255, blue: 0xFE / 255)
        case "no_apta": Color(red: 0xFE / 255, green: 0xF3 / 255, blue: 0xC7 / 255)
        default: Color(red: 0xF1 / 255, green: 0xF5 / 255, blue: 0xF9 / 255)
        }
    }
}
