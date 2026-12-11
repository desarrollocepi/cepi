import Foundation

/// Una opción elegida en un selector múltiple (diagnóstico, paciente, médico, ciudad).
struct ReportChoice: Identifiable, Hashable, Sendable {
    let value: String
    let label: String
    var hint: String?

    var id: String { value }
}

/// Los filtros de Reportes (PAPER §41). Espejo de `emptyFilters` y `params` de Reportes.vue.
struct ReportFilters: Equatable, Sendable {
    var from: String
    var to: String
    var diagnoses: [ReportChoice] = []
    var patients: [ReportChoice] = []
    var doctors: [ReportChoice] = []
    var sex = ""
    var ageMin = ""
    var ageMax = ""
    var cities: [ReportChoice] = []
    var ethnicity = ""
    var status = ""
    var priority = ""
    var origin = ""

    /// Los últimos 12 meses hasta hoy.
    init(today: Date = .now, calendar: Calendar = .current) {
        let range = ReportFilters.defaultRange(today: today, calendar: calendar)
        from = range.from
        to = range.to
    }

    /// Del día siguiente al de hace un año, hasta hoy (`defaultRange` de reportes.js).
    static func defaultRange(today: Date = .now, calendar: Calendar = .current) -> (from: String, to: String) {
        let c = calendar.dateComponents([.year, .month, .day], from: today)
        let start = calendar.date(from: DateComponents(year: (c.year ?? 0) - 1, month: c.month, day: (c.day ?? 1) + 1)) ?? today
        return (CalendarDates.day(start, calendar: calendar), CalendarDates.day(today, calendar: calendar))
    }
}

enum ReportMode: String, Sendable { case groups, patients }

/// Constantes y armado del pedido de Reportes.
enum ReportQuery {
    static let dimensions: [(key: String, label: String)] = [
        ("diagnostico", "Diagnóstico (CIE-10)"),
        ("capitulo", "Capítulo CIE-10"),
        ("sexo", "Sexo"),
        ("edad", "Grupo etario"),
        ("mes", "Mes"),
        ("medico", "Médico"),
        ("origen", "Origen"),
        ("estado", "Estado"),
        ("prioridad", "Prioridad"),
        ("ciudad", "Ciudad / sector"),
        ("etnia", "Etnia"),
    ]
    static let sorts: [(key: String, label: String)] = [
        ("apellido", "Apellido (A–Z)"),
        ("nombre", "Nombre (A–Z)"),
        ("ultima", "Última consulta"),
        ("consultas", "Número de consultas"),
        ("edad", "Edad"),
    ]
    static let statuses = ["agendado", "en_curso", "cerrado", "enviada", "en_triage", "respondida", "derivada", "alta"]
    static let ethnicities = ["mestiza", "blanco", "afro", "otra"]
    static let sexes: [(value: String, label: String)] = [("F", "Femenino"), ("M", "Masculino"), ("Otro", "Otro")]

    static func dimensionLabel(_ key: String?) -> String {
        dimensions.first { $0.key == key }?.label ?? "Grupo"
    }

    /// Los parámetros de `GET /api/bot/reportes`: solo los que tienen valor. «Origen» solo
    /// cuenta si la org importa de DrPro.
    static func items(
        _ f: ReportFilters, mode: ReportMode, groupBy: String = "diagnostico", thenBy: String = "",
        unit: String = "consultas", sort: String = "apellido", hasDrpro: Bool = false
    ) -> [URLQueryItem] {
        func ids(_ list: [ReportChoice]) -> String { list.map(\.value).joined(separator: ",") }
        var pairs: [(String, String)] = [
            ("mode", mode.rawValue), ("from", f.from), ("to", f.to),
            ("diagnosticos", ids(f.diagnoses)), ("paciente_ids", ids(f.patients)), ("medico_ids", ids(f.doctors)),
            ("sexo", f.sex), ("edad_min", f.ageMin.trimmingCharacters(in: .whitespaces)),
            ("edad_max", f.ageMax.trimmingCharacters(in: .whitespaces)),
            ("ciudades", ids(f.cities)), ("etnia", f.ethnicity), ("estado", f.status),
            ("prioridad", f.priority), ("origen", hasDrpro ? f.origin : ""),
        ]
        if mode == .patients {
            pairs.append(("sort", sort))
        } else {
            pairs += [("group_by", groupBy), ("then_by", thenBy), ("unit", unit)]
        }
        return pairs.filter { !$0.1.isEmpty }.map { URLQueryItem(name: $0.0, value: $0.1) }
    }

    /// «Consultas por diagnóstico (cie-10) y sexo».
    static func chartTitle(_ r: ReportResult) -> String {
        let unit = r.unit == "pacientes" ? "Pacientes únicos" : "Consultas"
        let then = r.thenBy.map { " y \(dimensionLabel($0).lowercased())" } ?? ""
        return "\(unit) por \(dimensionLabel(r.groupBy).lowercased())\(then)"
    }

    /// PAPER §43.6: «Asertividad del primario: N % (x de y)». Sin casos comparables lo dice en
    /// vez de mostrar un 0 %.
    static func concordanceText(_ c: ReportConcordance) -> String {
        guard c.comparables > 0 else {
            return "Asertividad del primario: sin consultas respondidas con los dos diagnósticos"
        }
        let percent = Int((100 * Double(c.coinciden) / Double(c.comparables)).rounded())
        return "Asertividad del primario: \(percent) % (\(c.coinciden.formatted()) de \(c.comparables.formatted()))"
    }

    static let concordanceHint = "Consultas en las que el diagnóstico del primario coincide con el del especialista (mismo código CIE-10, o mismo texto). Las que el primario envió sin diagnóstico no cuentan."

    /// PAPER §43.6: «Primario: X · Especialista: Y», o nada si la consulta no tiene ninguno.
    static func doubleDiagnosis(primary: String?, specialist: String?) -> String? {
        let p = primary?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let e = specialist?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard !p.isEmpty || !e.isEmpty else { return nil }
        return "Primario: \(p.isEmpty ? "sin diagnóstico" : p) · Especialista: \(e.isEmpty ? "sin diagnóstico" : e)"
    }

    /// «Prioridad Programada» también cuando la consulta no tiene.
    static func rowPriority(_ r: ReportRow) -> String {
        "Prioridad \(ClinicalPriority.isKnown(r.prioridad) ? (r.prioridad ?? "") : ClinicalPriority.defaultLevel.rawValue)"
    }
}

/// CSV como lo baja la web: `;` (Excel en español) y BOM.
enum ReportCSV {
    static let separator = ";"

    static func cell(_ v: String?) -> String {
        guard let v else { return "" }
        if v.contains(where: { $0 == "\"" || $0 == ";" || $0 == "\n" || $0 == "\r" }) {
            return "\"\(v.replacingOccurrences(of: "\"", with: "\"\""))\""
        }
        return v
    }

    static func make(header: [String], rows: [[String?]]) -> String {
        let lines = [header.map(cell).joined(separator: separator)]
            + rows.map { $0.map(cell).joined(separator: separator) }
        return "\u{FEFF}" + lines.joined(separator: "\r\n")
    }

    /// Una fila por grupo, una columna por serie y el total.
    static func groups(_ r: ReportResult) -> String {
        make(
            header: [ReportQuery.dimensionLabel(r.groupBy)] + r.series.map(\.label) + ["Total"],
            rows: r.groups.map { g in [g.label] + r.series.map { String(g.count(of: $0.key)) } + [String(g.count)] }
        )
    }

    static func rows(_ rows: [ReportRow]) -> String {
        make(
            header: ["Fecha", "Paciente", "Cédula", "Sexo", "Edad", "Diagnóstico", "CIE-10", "Médico", "Prioridad",
                     "Dg del primario", "Dg del especialista"],
            rows: rows.map { r in
                [r.fecha, r.paciente, r.cedula, r.sexo, r.edad.map(String.init), r.diagnostico, r.codigoCIE10, r.medico,
                 ClinicalPriority.isKnown(r.prioridad) ? r.prioridad : ClinicalPriority.defaultLevel.rawValue,
                 r.primaryDiagnosis, r.specialistDiagnosis]
            }
        )
    }

    static func patients(_ list: [ReportPatient]) -> String {
        make(
            header: ["Apellidos", "Nombre", "Cédula", "Sexo", "Edad", "Celular", "Consultas", "Primera consulta",
                     "Última consulta", "Último diagnóstico", "Médico de la última consulta"],
            rows: list.map { p in
                [p.apellidos, p.nombre ?? (p.apellidos == nil ? p.paciente : nil), p.cedula, p.sexo, p.edad.map(String.init),
                 p.celular, String(p.consultas), p.primera, p.ultima, p.ultimoDiagnostico, p.ultimoMedico]
            }
        )
    }

    /// Escribe el CSV en un archivo temporal para compartirlo (hoja de compartir).
    static func file(named name: String, text: String) throws -> URL {
        let url = FileManager.default.temporaryDirectory.appending(path: name)
        try Data(text.utf8).write(to: url, options: .atomic)
        return url
    }
}

/// El orden del listado, el mismo del bot (§41.4); el desempate siempre por apellido.
enum ReportSorting {
    private static func norm(_ s: String?) -> String { CalendarFiltering.normalize(s) }

    private static func surname(_ p: ReportPatient) -> String {
        norm(p.apellidos ?? (p.paciente ?? "").split(separator: " ").last.map(String.init) ?? "")
    }

    static func sort(_ rows: [ReportPatient], by key: String) -> [ReportPatient] {
        func bySurname(_ a: ReportPatient, _ b: ReportPatient) -> Bool {
            let sa = surname(a), sb = surname(b)
            if sa != sb { return sa.compare(sb, locale: Locale(identifier: "es")) == .orderedAscending }
            return norm(a.nombre).compare(norm(b.nombre), locale: Locale(identifier: "es")) == .orderedAscending
        }
        func tie<T: Comparable>(_ a: T, _ b: T, _ pa: ReportPatient, _ pb: ReportPatient, descending: Bool) -> Bool {
            if a != b { return descending ? a > b : a < b }
            return bySurname(pa, pb)
        }
        return rows.sorted { a, b in
            switch key {
            case "nombre": tie(norm(a.nombre ?? a.paciente), norm(b.nombre ?? b.paciente), a, b, descending: false)
            case "ultima": tie(a.ultima ?? "", b.ultima ?? "", a, b, descending: true)
            case "consultas": tie(a.consultas, b.consultas, a, b, descending: true)
            case "edad": tie(a.edad ?? -1, b.edad ?? -1, a, b, descending: true)
            default: bySurname(a, b)
            }
        }
    }
}
