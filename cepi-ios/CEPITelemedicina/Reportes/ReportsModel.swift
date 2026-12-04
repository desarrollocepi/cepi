import Foundation
import Observation

/// Estado de Reportes (PAPER §41): filtros, agrupado, listado y las opciones de los
/// selectores. Espejo de Reportes.vue.
@MainActor
@Observable
final class ReportsModel {
    enum Tab: Hashable { case charts, patients }

    var filters = ReportFilters()
    var tab: Tab = .charts
    var groupBy = "diagnostico" {
        didSet { if thenBy == groupBy { thenBy = "" } }
    }
    var thenBy = ""
    var unit = "consultas"
    var sort = "apellido"

    private(set) var loading = false
    private(set) var error: String?
    private(set) var result: ReportResult?
    private(set) var patientList: ReportPatientList?

    private(set) var diagnosisOptions: [ReportChoice] = []
    private(set) var diagnosesLoading = false
    private(set) var diagnosesError: String?
    private(set) var cityOptions: [ReportChoice] = []
    private(set) var citiesLoading = false
    private(set) var citiesError: String?
    private(set) var doctorOptions: [ReportChoice] = []
    private(set) var membersLoading = false
    private(set) var membersError: String?

    @ObservationIgnored private var request = 0

    var sortedPatients: [ReportPatient] {
        ReportSorting.sort(patientList?.data ?? [], by: sort)
    }

    func clearFilters() { filters = ReportFilters() }

    func loadOptions(api: CEPIAPI) async {
        async let d: Void = loadDiagnoses(api: api)
        async let c: Void = loadCities(api: api)
        async let m: Void = loadMembers(api: api)
        _ = await (d, c, m)
    }

    private func loadDiagnoses(api: CEPIAPI) async {
        diagnosesLoading = true
        diagnosesError = nil
        defer { diagnosesLoading = false }
        do {
            diagnosisOptions = try await api.reportDiagnoses().map {
                ReportChoice(value: $0.value, label: $0.label, hint: "\($0.count) consulta\($0.count == 1 ? "" : "s")")
            }
        } catch {
            diagnosesError = "No se pudieron cargar los diagnósticos: \(error.localizedDescription)"
        }
    }

    private func loadCities(api: CEPIAPI) async {
        citiesLoading = true
        citiesError = nil
        defer { citiesLoading = false }
        do {
            cityOptions = try await api.reportCities().map {
                ReportChoice(value: $0.value, label: $0.label, hint: "\($0.count) paciente\($0.count == 1 ? "" : "s")")
            }
        } catch {
            citiesError = "No se pudieron cargar las ciudades: \(error.localizedDescription)"
        }
    }

    private func loadMembers(api: CEPIAPI) async {
        membersLoading = true
        membersError = nil
        defer { membersLoading = false }
        do {
            doctorOptions = try await api.miembros(grupo: "todos").map {
                ReportChoice(
                    value: $0.usuario, label: $0.nombre ?? $0.email ?? "Médico sin nombre",
                    hint: $0.nombre != nil ? $0.email : nil
                )
            }
        } catch {
            membersError = "No se pudieron cargar los médicos: \(error.localizedDescription)"
        }
    }

    /// Pacientes de la org que coinciden con el texto (el ERP ya acota por organización).
    func searchPatients(_ text: String, api: CEPIAPI) async throws -> [ReportChoice] {
        try await api.buscar(definicion: CEPIAPI.definicionPaciente, texto: text, desde: 0, limite: 30).map { r in
            let fila = FilaPaciente(r)
            return ReportChoice(value: r.id, label: fila.nombre, hint: fila.cedula)
        }
    }

    func search(api: CEPIAPI, hasDrpro: Bool) async {
        let mode: ReportMode = tab == .patients ? .patients : .groups
        let query = ReportQuery.items(
            filters, mode: mode, groupBy: groupBy, thenBy: thenBy, unit: unit, sort: sort, hasDrpro: hasDrpro
        )
        request += 1
        let mine = request
        loading = true
        error = nil
        defer { if mine == request { loading = false } }
        do {
            if mode == .patients {
                let list = try await api.reportPatients(query)
                guard mine == request else { return }
                patientList = list
            } else {
                let r = try await api.report(query)
                guard mine == request else { return }
                result = r
            }
        } catch {
            guard mine == request, !error.esCancelacion else { return }
            self.error = (error as? APIError)?.status == 403
                ? "Tu rol no puede leer consultas o pacientes de esta organización."
                : "No se pudo cargar el reporte: \(error.localizedDescription)"
        }
    }

    /// Cambiar de pestaña pide lo suyo la primera vez.
    func setTab(_ t: Tab, api: CEPIAPI, hasDrpro: Bool) async {
        guard tab != t else { return }
        tab = t
        if (t == .patients ? patientList == nil : result == nil) { await search(api: api, hasDrpro: hasDrpro) }
    }
}
