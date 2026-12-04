import Observation
import PhotosUI
import SwiftUI

/// «Subir foto de lesión» desde Imágenes del paciente (PAPER §31.3): mismo alta que el grupo
/// 4.7 de la ficha, un `clinical_image` por foto ligado a la consulta elegida en el navegador.
/// La revisión de calidad corre después, en segundo plano (§42). Espejo de SubirFotoLesion.vue.
@MainActor
@Observable
final class LesionUploadModel {
    let patient: String
    private(set) var uploading = false
    private(set) var notice: String?
    private(set) var noticeIsError = false
    private(set) var notes: [String] = []

    init(patient: String) {
        self.patient = patient
    }

    /// Por qué no se puede subir; `nil` = se puede. El botón nunca se oculta.
    static func blockReason(episode: String?, loadingEpisodes: Bool, uploading: Bool) -> String? {
        if loadingEpisodes { return "Espera a que carguen las consultas del paciente" }
        if episode == nil { return "El paciente no tiene ninguna consulta: abre una desde el Chat para ligarle la foto" }
        if uploading { return "Subiendo…" }
        return nil
    }

    /// Sube cada foto (JPEG sin metadatos) y las registra en la consulta. Devuelve si se guardó.
    @discardableResult
    func upload(_ images: [Data], episode: String, api: CEPIAPI) async -> Bool {
        guard !uploading, !images.isEmpty else { return false }
        uploading = true
        notice = nil
        noticeIsError = false
        notes = []
        defer { uploading = false }
        do {
            var ids: [String] = []
            for datos in images {
                guard let jpeg = await FotoClinica.jpeg(desde: datos) else {
                    throw APIError(status: -1, mensaje: "no se pudo leer la foto")
                }
                ids.append(try await api.subirImagen(jpeg, nombre: FotoClinica.nombreNuevo()).id)
            }
            let result = try await api.saveLesionPhotos(patient: patient, episode: episode, attachmentIds: ids)
            notice = result.notice
            notes = result.extraNotes
            return true
        } catch {
            noticeIsError = true
            notice = "No se pudo guardar: \(error.localizedDescription)"
            return false
        }
    }
}

/// El recuadro «Fotos de la lesión» con su botón «📷 Subir foto de lesión».
struct LesionUploadView: View {
    let model: LesionUploadModel
    let episode: String?
    let episodeDate: String?
    let loadingEpisodes: Bool
    /// Tras guardar: la rejilla se recarga.
    let onSaved: () async -> Void

    @Environment(Sesion.self) private var sesion
    @State private var pickedItems: [PhotosPickerItem] = []
    @State private var pickerShown = false
    @State private var cameraShown = false

    var body: some View {
        let reason = LesionUploadModel.blockReason(
            episode: episode, loadingEpisodes: loadingEpisodes, uploading: model.uploading
        )
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Fotos de la lesión").font(.subheadline.weight(.bold))
                    Text(episode == nil ? "Sin consulta abierta"
                         : "Se guardan en la consulta\(episodeDate.map { " del \($0)" } ?? "")")
                        .font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
                Menu {
                    Button { cameraShown = true } label: {
                        Label(CamaraView.disponible ? "Tomar foto" : "Tomar foto (este dispositivo no tiene cámara)",
                              systemImage: "camera")
                    }
                    .disabled(!CamaraView.disponible)
                    Button { pickerShown = true } label: {
                        Label("Elegir de la fototeca", systemImage: "photo.on.rectangle")
                    }
                } label: {
                    Text(model.uploading ? "Subiendo…" : "📷 Subir foto de lesión")
                        .font(.footnote.weight(.semibold))
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.small)
                .disabled(reason != nil)
                .accessibilityLabel("Subir foto de lesión")
                .accessibilityIdentifier("imagenes.subirLesion")
            }
            if let reason, !model.uploading {
                Text(reason).font(.caption2).foregroundStyle(.secondary)
            }
            if let notice = model.notice {
                Text(notice).font(.caption).foregroundStyle(model.noticeIsError ? .red : .green)
            }
            ForEach(model.notes, id: \.self) { note in
                Text("• \(note)").font(.caption).foregroundStyle(.secondary)
            }
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.fill.quaternary, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(.separator))
        .photosPicker(isPresented: $pickerShown, selection: $pickedItems, matching: .images)
        .onChange(of: pickedItems) { _, items in
            guard !items.isEmpty else { return }
            pickedItems = []
            Task {
                var images: [Data] = []
                for item in items {
                    if let datos = try? await item.loadTransferable(type: Data.self) { images.append(datos) }
                }
                await upload(images)
            }
        }
        .fullScreenCover(isPresented: $cameraShown) {
            CamaraView { imagen in
                guard let datos = imagen.jpegData(compressionQuality: 0.95) else { return }
                Task { await upload([datos]) }
            }
            .ignoresSafeArea()
        }
    }

    private func upload(_ images: [Data]) async {
        guard let episode else { return }
        if await model.upload(images, episode: episode, api: sesion.api) { await onSaved() }
    }
}
