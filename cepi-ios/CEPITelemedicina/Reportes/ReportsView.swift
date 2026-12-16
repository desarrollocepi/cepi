import Charts
import CoreTransferable
import SwiftUI
import UniformTypeIdentifiers

/// Reportes (PAPER §41): consultas filtradas por fecha, diagnóstico, paciente y datos
/// demográficos, agrupadas en gráficos; y el listado de pacientes (§41.4). Referencia de
/// comportamiento: Reportes.vue. Exportar CSV abre la hoja de compartir.
struct ReportsView: View {
    @Environment(Sesion.self) private var sesion
    @State private var model = ReportsModel()
    @State private var opener = PatientOpener()
    @State private var section: PacienteView.Seccion = .ficha
    @State private var showTable = false
    @State private var page = 0

    private static let pageSize = 100

    var body: some View {
        @Bindable var model = model
        NavigationStack {
            ScrollViewReader { proxy in
            Form {
                Picker("Vista", selection: Binding(
                    get: { model.tab },
                    set: { t in Task { await model.setTab(t, api: sesion.api, hasDrpro: hasDrpro) } }
                )) {
                    Text("Gráficos").tag(ReportsModel.Tab.charts)
                    Text("Listado de pacientes").tag(ReportsModel.Tab.patients)
                }
                .pickerStyle(.segmented)
                .listRowBackground(Color.clear)

                filtersSection
                if model.tab == .charts { groupingSection }

                Section {
                    Button("Limpiar filtros") { model.clearFilters() }
                        .disabled(model.loading)
                }

                if let error = model.error {
                    Section {
                        Text(error).foregroundStyle(.red)
                        Button("Reintentar") { Task { await model.search(api: sesion.api, hasDrpro: hasDrpro) } }
                    }
                }

                if model.tab == .charts { chartsBody(proxy) } else { patientsBody }
            }
            // Buscar queda fijo abajo y, al tocarlo, lleva al resultado: en el teléfono el
            // resultado queda varias pantallas debajo de los filtros (PAPER §41.3, 2026-12-16).
            .safeAreaInset(edge: .bottom) {
                Button {
                    page = 0
                    Task {
                        await model.search(api: sesion.api, hasDrpro: hasDrpro)
                        guard model.error == nil else { return }
                        withAnimation { proxy.scrollTo(model.tab == .charts ? Anchor.results : Anchor.patients, anchor: .top) }
                    }
                } label: {
                    Text(model.loading ? "Buscando…" : "Buscar").bold().frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.large)
                .disabled(model.loading)
                .accessibilityIdentifier("reportes.buscar")
                .padding(.horizontal)
                .padding(.vertical, 8)
                .background(.bar)
            }
            }
            .navigationTitle("📊 Reportes")
            .navigationBarTitleDisplayMode(.inline)
            .patientDestination(opener, section: $section)
        }
        // Otra org: otras opciones y otro reporte.
        .task(id: sesion.usuario?.orgActiva) {
            await model.loadOptions(api: sesion.api)
            await model.search(api: sesion.api, hasDrpro: hasDrpro)
        }
    }

    private var hasDrpro: Bool {
        let org = sesion.usuario?.orgs.first { $0.id == sesion.usuario?.orgActiva }
        return org?.features.contains("drpro") ?? false
    }

    private func open(_ patientId: String?, name: String?) {
        section = .ficha
        Task { await opener.open(patientId, name: name, api: sesion.api) }
    }

    // MARK: Filtros

    private var filtersSection: some View {
        @Bindable var model = model
        return Section("Filtros") {
            DatePicker("Desde", selection: dayBinding(\.from), displayedComponents: .date)
            DatePicker("Hasta", selection: dayBinding(\.to), displayedComponents: .date)
            MultiSelectField(
                title: "Diagnósticos", selection: $model.filters.diagnoses, options: model.diagnosisOptions,
                loading: model.diagnosesLoading, error: model.diagnosesError,
                prompt: "Buscar por código CIE-10 o nombre", emptyText: "Ningún diagnóstico registrado coincide"
            )
            MultiSelectField(
                title: "Pacientes", selection: $model.filters.patients,
                search: { text in try await model.searchPatients(text, api: sesion.api) },
                prompt: "Buscar por nombre o cédula", emptyText: "Ningún paciente coincide"
            )
            MultiSelectField(
                title: "Médicos", selection: $model.filters.doctors, options: model.doctorOptions,
                loading: model.membersLoading, error: model.membersError,
                prompt: "Buscar por nombre", emptyText: "Ningún médico coincide"
            )
            Picker("Sexo", selection: $model.filters.sex) {
                Text("Todos").tag("")
                ForEach(ReportQuery.sexes, id: \.value) { Text($0.label).tag($0.value) }
            }
            HStack {
                TextField("Edad mín.", text: $model.filters.ageMin).keyboardType(.numberPad)
                TextField("Edad máx.", text: $model.filters.ageMax).keyboardType(.numberPad)
            }
            MultiSelectField(
                title: "Ciudad / sector", selection: $model.filters.cities, options: model.cityOptions,
                loading: model.citiesLoading, error: model.citiesError,
                prompt: "Buscar ciudad o sector", emptyText: "Ninguna ciudad registrada coincide"
            )
            Picker("Etnia", selection: $model.filters.ethnicity) {
                Text("Todas").tag("")
                ForEach(ReportQuery.ethnicities, id: \.self) { Text($0).tag($0) }
            }
            Picker("Estado", selection: $model.filters.status) {
                Text("Todos").tag("")
                ForEach(ReportQuery.statuses, id: \.self) { Text($0.replacingOccurrences(of: "_", with: " ")).tag($0) }
            }
            Picker("Prioridad", selection: $model.filters.priority) {
                Text("Todas").tag("")
                ForEach(ClinicalPriority.allCases) { p in
                    Text(p == ClinicalPriority.defaultLevel ? "\(p.rawValue) (incluye sin prioridad)" : p.rawValue).tag(p.rawValue)
                }
            }
            // Sin espejo de DrPro hay un solo origen: el selector queda a la vista, deshabilitado.
            Picker("Origen", selection: $model.filters.origin) {
                Text("Todos").tag("")
                Text("Importados de DrPro").tag("drpro")
                Text("Capturados aquí").tag("cepi")
            }
            .disabled(!hasDrpro)
            if !hasDrpro {
                Text("Origen: esta organización no importa consultas de otro sistema")
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
    }

    private func dayBinding(_ key: WritableKeyPath<ReportFilters, String>) -> Binding<Date> {
        Binding(
            get: { CalendarDates.date(day: model.filters[keyPath: key]) ?? .now },
            set: { model.filters[keyPath: key] = CalendarDates.day($0) }
        )
    }

    private var groupingSection: some View {
        @Bindable var model = model
        return Section("Agrupar") {
            Picker("Agrupar por", selection: $model.groupBy) {
                ForEach(ReportQuery.dimensions, id: \.key) { Text($0.label).tag($0.key) }
            }
            Picker("y luego por", selection: $model.thenBy) {
                Text("— nada —").tag("")
                ForEach(ReportQuery.dimensions.filter { $0.key != model.groupBy && $0.key != "mes" }, id: \.key) {
                    Text($0.label).tag($0.key)
                }
            }
            Picker("Contar", selection: $model.unit) {
                Text("Consultas").tag("consultas")
                Text("Pacientes").tag("pacientes")
            }
            .pickerStyle(.segmented)
        }
    }

    // MARK: Gráficos

    private enum Anchor {
        static let results = "reportes.resultado"
        static let rows = "reportes.consultas"
        static let patients = "reportes.listado"
    }

    @ViewBuilder
    private func chartsBody(_ proxy: ScrollViewProxy) -> some View {
        if model.loading && model.result == nil {
            Section { HStack { ProgressView(); Text("Cargando reporte…").foregroundStyle(.secondary) } }
        } else if let r = model.result {
            Section {
                if r.truncated {
                    Text("Hay más consultas de las que entran en un reporte: se usaron las \(r.scanned.formatted()) más recientes. Acota el rango de fechas para verlas todas.")
                        .font(.caption).foregroundStyle(.orange)
                }
                HStack(spacing: 16) {
                    Text("\(Text(r.total.formatted()).bold()) consultas")
                    Text("\(Text(r.patients.formatted()).bold()) pacientes únicos")
                }
                .id(Anchor.results)
                // PAPER §43.6: siempre a la vista; sin casos comparables lo dice.
                Text(ReportQuery.concordanceText(r.concordance))
                    .font(.subheadline)
                    .help(ReportQuery.concordanceHint)
                    .accessibilityHint(ReportQuery.concordanceHint)
                    .accessibilityIdentifier("reportes.concordancia")
                if r.total == 0 {
                    Text("Ninguna consulta coincide con los filtros.").foregroundStyle(.secondary)
                }
                Button("Ver las consultas ↓") { withAnimation { proxy.scrollTo(Anchor.rows, anchor: .top) } }
                    .disabled(r.rows.isEmpty)
                    .accessibilityHint(r.rows.isEmpty ? "Ninguna consulta coincide con los filtros" : "Baja a la lista: cada consulta abre la ficha del paciente")
                    .accessibilityIdentifier("reportes.ir-consultas")
            }
            if r.total > 0 {
                Section {
                    Toggle("Ver como tabla", isOn: $showTable)
                    if showTable { ReportTable(result: r) } else { ReportChartView(result: r) }
                    ShareLink(
                        item: CSVExport(name: "reporte-\(r.groupBy)\(r.thenBy.map { "-\($0)" } ?? "")-\(Self.stamp).csv") { ReportCSV.groups(r) },
                        preview: SharePreview("CSV del agrupado")
                    ) { Label("Exportar CSV del agrupado", systemImage: "square.and.arrow.up") }
                    ShareLink(
                        item: CSVExport(name: "reporte-consultas-\(Self.stamp).csv") { ReportCSV.rows(r.rows) },
                        preview: SharePreview("CSV de las consultas")
                    ) { Label("Exportar CSV de las consultas", systemImage: "square.and.arrow.up") }
                } header: {
                    Text(ReportQuery.chartTitle(r))
                }
                Section {
                    ForEach(r.rows) { row in
                        Button { open(row.patientId, name: row.paciente) } label: {
                            VStack(alignment: .leading, spacing: 2) {
                                HStack {
                                    Text(row.paciente ?? "Paciente sin nombre").bold()
                                    Spacer()
                                    Text(row.fecha ?? "—").font(.caption).foregroundStyle(.secondary)
                                }
                                Text(row.diagnostico ?? row.codigoCIE10 ?? "Sin diagnóstico").font(.subheadline)
                                if let dx = ReportQuery.doubleDiagnosis(primary: row.primaryDiagnosis, specialist: row.specialistDiagnosis) {
                                    Text(dx).font(.caption).foregroundStyle(.secondary)
                                }
                                Text([row.cedula, row.sexo, row.edad.map { "\($0) años" }, row.medico, ReportQuery.rowPriority(row)]
                                    .compactMap { $0 }.joined(separator: " · "))
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                            .foregroundStyle(.primary)
                        }
                        .disabled(row.patientId == nil)
                        .accessibilityHint(row.patientId == nil ? "La consulta no tiene paciente" : "Abrir la ficha del paciente")
                        .accessibilityIdentifier("reportes.consulta")
                    }
                } header: {
                    Text(r.rowsTotal > r.rows.count
                         ? "Consultas (las \(r.rows.count) más recientes de \(r.rowsTotal.formatted()); el CSV lleva las mismas)"
                         : "Consultas")
                    .id(Anchor.rows)
                }
            }
        }
    }

    // MARK: Listado

    @ViewBuilder
    private var patientsBody: some View {
        @Bindable var model = model
        if model.loading && model.patientList == nil {
            Section { HStack { ProgressView(); Text("Cargando listado…").foregroundStyle(.secondary) } }
        } else if let list = model.patientList {
            let sorted = model.sortedPatients
            let start = min(page * Self.pageSize, sorted.count)
            let end = min(start + Self.pageSize, sorted.count)
            Section {
                HStack(spacing: 16) {
                    Text("\(Text(list.data.count.formatted()).bold()) pacientes")
                    Text("\(Text(list.total.formatted()).bold()) consultas")
                }
                .id(Anchor.patients)
                Picker("Ordenar por", selection: $model.sort) {
                    ForEach(ReportQuery.sorts, id: \.key) { Text($0.label).tag($0.key) }
                }
                .onChange(of: model.sort) { _, _ in page = 0 }
                ShareLink(
                    item: CSVExport(name: "listado-pacientes-\(Self.stamp).csv") { ReportCSV.patients(sorted) },
                    preview: SharePreview("Listado de pacientes")
                ) { Label("Exportar CSV", systemImage: "square.and.arrow.up") }
                .disabled(list.data.isEmpty)
                if list.data.isEmpty {
                    Text("Ningún paciente tiene consultas con estos filtros.").foregroundStyle(.secondary)
                }
            }
            if !sorted.isEmpty {
                Section {
                    ForEach(sorted[start..<end]) { p in
                        Button { open(p.patientId, name: p.displayName) } label: {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(p.displayName).bold()
                                Text([p.cedula, p.sexo, p.edad.map { "\($0) años" }, p.celular].compactMap { $0 }.joined(separator: " · "))
                                    .font(.caption).foregroundStyle(.secondary)
                                Text("\(p.consultas) consulta\(p.consultas == 1 ? "" : "s") · \(p.primera ?? "—") a \(p.ultima ?? "—")")
                                    .font(.caption)
                                Text([p.ultimoDiagnostico, p.ultimoMedico].compactMap { $0 }.joined(separator: " · "))
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                            .foregroundStyle(.primary)
                        }
                        .accessibilityHint("Abrir la ficha del paciente")
                        .accessibilityIdentifier("reportes.paciente")
                    }
                    HStack {
                        Button("‹ Anterior") { page -= 1 }.disabled(page == 0)
                        Spacer()
                        Text("\(start + 1)–\(end) de \(sorted.count.formatted())").font(.caption)
                        Spacer()
                        Button("Siguiente ›") { page += 1 }.disabled(end >= sorted.count)
                    }
                    .buttonStyle(.borderless)
                }
            }
        }
    }

    private static var stamp: String { CalendarDates.day(.now) }
}

/// Un CSV que se escribe recién al compartir.
struct CSVExport: Transferable {
    let name: String
    let make: @Sendable () -> String

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .commaSeparatedText) { file in
            SentTransferredFile(try ReportCSV.file(named: file.name, text: file.make()))
        }
    }
}

/// Barras horizontales; columnas por mes; apiladas con leyenda si hay «y luego por».
private struct ReportChartView: View {
    let result: ReportResult

    var body: some View {
        let isMonth = result.groupBy == "mes"
        let stacked = !result.series.isEmpty
        Chart {
            ForEach(result.groups) { g in
                if stacked {
                    ForEach(result.series) { s in
                        let n = g.count(of: s.key)
                        if isMonth {
                            BarMark(x: .value("Grupo", g.label), y: .value("Cantidad", n))
                                .foregroundStyle(by: .value("Serie", s.label))
                        } else {
                            BarMark(x: .value("Cantidad", n), y: .value("Grupo", g.label))
                                .foregroundStyle(by: .value("Serie", s.label))
                        }
                    }
                } else if isMonth {
                    BarMark(x: .value("Grupo", g.label), y: .value("Cantidad", g.count))
                        .annotation(position: .top) { Text("\(g.count)").font(.caption2) }
                } else {
                    BarMark(x: .value("Cantidad", g.count), y: .value("Grupo", g.label))
                        .annotation(position: .trailing) { Text("\(g.count)").font(.caption2) }
                }
            }
        }
        .chartLegend(stacked ? .visible : .hidden)
        .frame(height: isMonth ? 240 : CGFloat(max(160, result.groups.count * 30)))
        .padding(.vertical, 6)
    }
}

/// La misma información, en tabla.
private struct ReportTable: View {
    let result: ReportResult

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(ReportQuery.dimensionLabel(result.groupBy)).bold()
                Spacer()
                ForEach(result.series) { Text($0.label).bold().frame(width: 60, alignment: .trailing) }
                Text("Total").bold().frame(width: 50, alignment: .trailing)
            }
            .font(.caption)
            ForEach(result.groups) { g in
                HStack {
                    Text(g.label).lineLimit(2)
                    Spacer()
                    ForEach(result.series) { s in Text("\(g.count(of: s.key))").frame(width: 60, alignment: .trailing) }
                    Text("\(g.count)").frame(width: 50, alignment: .trailing)
                }
                .font(.caption)
            }
        }
    }
}
