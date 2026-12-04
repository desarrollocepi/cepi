import SwiftUI
import WebKit

/// La hoja del consentimiento informado para imprimir (2026-12-03): `consentimiento.html` de la
/// web, rellena con los datos del paciente, la consulta elegida, la fecha de hoy y quien la
/// imprime. Se imprime, se firma a mano y se sube la foto del firmado. Lo escrito en la hoja no
/// se guarda. Espejo del visor de ConsentimientosPaciente.vue.
struct ConsentPrintView: View {
    let patientId: String
    let episodeId: String?

    @Environment(Sesion.self) private var sesion
    @Environment(\.dismiss) private var dismiss
    @State private var controller = ControladorFicha()
    @State private var loading = true
    @State private var error: String?

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                Text("La hoja se imprime y se firma a mano; lo escrito aquí no se guarda. Sube la foto del firmado.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .padding(8)
                ConsentWebView(controller: controller)
                    .overlay { if loading { ProgressView() } }
                if let error {
                    Text(error).font(.footnote).foregroundStyle(.red).padding(8)
                }
            }
            .navigationTitle("Consentimiento informado")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cerrar") { dismiss() }
                }
                ToolbarItem(placement: .primaryAction) {
                    Button("Imprimir", systemImage: "printer", action: printSheet)
                        .disabled(loading)
                        .accessibilityHint(loading ? "Espera a que se rellene la hoja" : "Imprimir o guardar en PDF")
                }
            }
            .task { load() }
        }
    }

    private func load() {
        controller.alCargar = { Task { await fill() } }
        controller.cargar(Config.webBase.appending(path: "consentimiento.html"))
    }

    private func fill() async {
        let patient = (try? await sesion.api.entidad(patientId))?.data ?? [:]
        var episode: [String: JSONValor] = [:]
        if let episodeId { episode = (try? await sesion.api.entidad(episodeId))?.data ?? [:] }
        if patient.isEmpty { error = "No se pudieron cargar los datos del paciente." }
        let data = ConsentSheet.data(patient: patient, episode: episode, doctorName: sesion.usuario?.name)
        await controller.ejecutar("window.fillFicha && window.fillFicha(\(DatosFicha.javascript(data)))")
        loading = false
    }

    private func printSheet() {
        let printing = UIPrintInteractionController.shared
        let info = UIPrintInfo(dictionary: nil)
        info.jobName = "Consentimiento informado"
        printing.printInfo = info
        printing.printFormatter = controller.webView.viewPrintFormatter()
        printing.present(animated: true)
    }
}

/// Los datos que recibe `fillFicha` de la hoja: paciente + consulta, `fecha_hoy` (Ecuador) y
/// `medico_explica` (quien imprime).
enum ConsentSheet {
    static func data(
        patient: [String: JSONValor], episode: [String: JSONValor], doctorName: String?, now: Date = .now
    ) -> [String: JSONValor] {
        var data = DatosFicha.combinar(paciente: patient, episodio: episode, hoy: now)
        data["fecha_hoy"] = .texto(todayEcuador(now))
        data["medico_explica"] = .texto(doctorName ?? "")
        return data
    }

    static func todayEcuador(_ now: Date = .now) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/Guayaquil")!
        return CalendarDates.day(now, calendar: calendar)
    }
}

private struct ConsentWebView: UIViewRepresentable {
    let controller: ControladorFicha

    func makeUIView(context: Context) -> WKWebView { controller.webView }

    func updateUIView(_ uiView: WKWebView, context: Context) {}
}
