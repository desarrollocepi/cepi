import Foundation

// MARK: - Reportes (PAPER §41): contrato de `cepi-bot/src/reportes.ts`

/// Un grupo (o sub-grupo) del agrupado.
struct ReportBucket: Decodable, Sendable, Hashable {
    let key: String
    let label: String
    let count: Int
}

struct ReportGroup: Decodable, Sendable, Hashable, Identifiable {
    let key: String
    let label: String
    let count: Int
    /// Con «y luego por»: el reparto por serie.
    let sub: [ReportBucket]

    var id: String { key }

    enum CodingKeys: String, CodingKey { case key, label, count, sub }

    init(key: String, label: String, count: Int, sub: [ReportBucket] = []) {
        self.key = key
        self.label = label
        self.count = count
        self.sub = sub
    }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        key = try c.decode(String.self, forKey: .key)
        label = try c.decodeIfPresent(String.self, forKey: .label) ?? key
        count = try c.decodeIfPresent(Int.self, forKey: .count) ?? 0
        sub = try c.decodeIfPresent([ReportBucket].self, forKey: .sub) ?? []
    }

    /// Lo que cuenta la serie en este grupo.
    func count(of series: String) -> Int { sub.first { $0.key == series }?.count ?? 0 }
}

struct ReportSeries: Decodable, Sendable, Hashable, Identifiable {
    let key: String
    let label: String
    var id: String { key }
}

/// Una consulta de la lista de abajo del gráfico.
struct ReportRow: Decodable, Sendable, Hashable, Identifiable {
    let episodeId: String
    let patientId: String?
    let paciente: String?
    let cedula: String?
    let fecha: String?
    let diagnostico: String?
    let codigoCIE10: String?
    let sexo: String?
    let edad: Int?
    let medico: String?
    let prioridad: String?
    /// PAPER §43.6: el Dg que tenía el primario al enviar y el que respondió el especialista.
    let primaryDiagnosis: String?
    let specialistDiagnosis: String?

    var id: String { episodeId }

    enum CodingKeys: String, CodingKey {
        case paciente, cedula, fecha, diagnostico, sexo, edad, medico, prioridad
        case episodeId = "episode_id"
        case patientId = "patient_id"
        case codigoCIE10 = "codigo_cie10"
        case primaryDiagnosis = "diagnostico_primario"
        case specialistDiagnosis = "diagnostico_especialista"
    }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        episodeId = try c.decode(String.self, forKey: .episodeId)
        patientId = try c.decodeIfPresent(String.self, forKey: .patientId)
        paciente = try c.decodeIfPresent(String.self, forKey: .paciente)
        cedula = try c.decodeIfPresent(String.self, forKey: .cedula)
        fecha = try c.decodeIfPresent(String.self, forKey: .fecha)
        diagnostico = try c.decodeIfPresent(String.self, forKey: .diagnostico)
        codigoCIE10 = try c.decodeIfPresent(String.self, forKey: .codigoCIE10)
        sexo = try c.decodeIfPresent(String.self, forKey: .sexo)
        edad = c.looseInt(.edad)
        medico = try c.decodeIfPresent(String.self, forKey: .medico)
        prioridad = try c.decodeIfPresent(String.self, forKey: .prioridad)
        primaryDiagnosis = try c.decodeIfPresent(String.self, forKey: .primaryDiagnosis)
        specialistDiagnosis = try c.decodeIfPresent(String.self, forKey: .specialistDiagnosis)
    }
}

/// PAPER §43.6: de las consultas con Dg del primario y del especialista, cuántas coinciden.
struct ReportConcordance: Decodable, Sendable, Hashable {
    var comparables = 0
    var coinciden = 0

    init(comparables: Int = 0, coinciden: Int = 0) {
        self.comparables = comparables
        self.coinciden = coinciden
    }

    enum CodingKeys: String, CodingKey { case comparables, coinciden }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        comparables = c.looseInt(.comparables) ?? 0
        coinciden = c.looseInt(.coinciden) ?? 0
    }
}

extension KeyedDecodingContainer {
    /// Un entero que puede venir como número con decimales (una edad cargada a mano).
    func looseInt(_ key: Key) -> Int? {
        if let v = try? decodeIfPresent(Int.self, forKey: key) { return v }
        if let v = try? decodeIfPresent(Double.self, forKey: key), v.isFinite { return Int(v) }
        return nil
    }
}

/// `mode=groups`.
struct ReportResult: Decodable, Sendable {
    let unit: String
    let groupBy: String
    let thenBy: String?
    let total: Int
    let patients: Int
    let scanned: Int
    let truncated: Bool
    let series: [ReportSeries]
    let groups: [ReportGroup]
    let rows: [ReportRow]
    let rowsTotal: Int
    /// PAPER §43.6. Ausente en un bot viejo: cuenta como sin casos comparables.
    let concordance: ReportConcordance

    enum CodingKeys: String, CodingKey {
        case unit, total, patients, scanned, truncated, series, groups, rows, concordance
        case groupBy = "group_by"
        case thenBy = "then_by"
        case rowsTotal = "rows_total"
    }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        unit = try c.decodeIfPresent(String.self, forKey: .unit) ?? "consultas"
        groupBy = try c.decodeIfPresent(String.self, forKey: .groupBy) ?? "diagnostico"
        thenBy = try c.decodeIfPresent(String.self, forKey: .thenBy)
        total = try c.decodeIfPresent(Int.self, forKey: .total) ?? 0
        patients = try c.decodeIfPresent(Int.self, forKey: .patients) ?? 0
        scanned = try c.decodeIfPresent(Int.self, forKey: .scanned) ?? 0
        truncated = try c.decodeIfPresent(Bool.self, forKey: .truncated) ?? false
        series = try c.decodeIfPresent([ReportSeries].self, forKey: .series) ?? []
        groups = try c.decodeIfPresent([ReportGroup].self, forKey: .groups) ?? []
        rows = try c.decodeIfPresent([ReportRow].self, forKey: .rows) ?? []
        rowsTotal = try c.decodeIfPresent(Int.self, forKey: .rowsTotal) ?? rows.count
        concordance = (try? c.decodeIfPresent(ReportConcordance.self, forKey: .concordance)) ?? ReportConcordance()
    }
}

/// Un paciente del listado (`mode=patients`).
struct ReportPatient: Decodable, Sendable, Hashable, Identifiable {
    let patientId: String
    let apellidos: String?
    let nombre: String?
    let paciente: String?
    let cedula: String?
    let sexo: String?
    let edad: Int?
    let celular: String?
    let consultas: Int
    let primera: String?
    let ultima: String?
    let ultimoDiagnostico: String?
    let ultimoMedico: String?

    var id: String { patientId }

    enum CodingKeys: String, CodingKey {
        case apellidos, nombre, paciente, cedula, sexo, edad, celular, consultas, primera, ultima
        case patientId = "patient_id"
        case ultimoDiagnostico = "ultimo_diagnostico"
        case ultimoMedico = "ultimo_medico"
    }

    init(
        patientId: String, apellidos: String? = nil, nombre: String? = nil, paciente: String? = nil,
        cedula: String? = nil, sexo: String? = nil, edad: Int? = nil, celular: String? = nil,
        consultas: Int = 0, primera: String? = nil, ultima: String? = nil,
        ultimoDiagnostico: String? = nil, ultimoMedico: String? = nil
    ) {
        self.patientId = patientId
        self.apellidos = apellidos
        self.nombre = nombre
        self.paciente = paciente
        self.cedula = cedula
        self.sexo = sexo
        self.edad = edad
        self.celular = celular
        self.consultas = consultas
        self.primera = primera
        self.ultima = ultima
        self.ultimoDiagnostico = ultimoDiagnostico
        self.ultimoMedico = ultimoMedico
    }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        patientId = try c.decode(String.self, forKey: .patientId)
        apellidos = try c.decodeIfPresent(String.self, forKey: .apellidos)
        nombre = try c.decodeIfPresent(String.self, forKey: .nombre)
        paciente = try c.decodeIfPresent(String.self, forKey: .paciente)
        cedula = try c.decodeIfPresent(String.self, forKey: .cedula)
        sexo = try c.decodeIfPresent(String.self, forKey: .sexo)
        edad = c.looseInt(.edad)
        celular = try c.decodeIfPresent(String.self, forKey: .celular)
        consultas = c.looseInt(.consultas) ?? 0
        primera = try c.decodeIfPresent(String.self, forKey: .primera)
        ultima = try c.decodeIfPresent(String.self, forKey: .ultima)
        ultimoDiagnostico = try c.decodeIfPresent(String.self, forKey: .ultimoDiagnostico)
        ultimoMedico = try c.decodeIfPresent(String.self, forKey: .ultimoMedico)
    }

    /// «Apellidos, Nombre», como la tabla de la web.
    var displayName: String {
        if let apellidos, !apellidos.isEmpty, let nombre, !nombre.isEmpty { return "\(apellidos), \(nombre)" }
        return paciente ?? apellidos ?? nombre ?? "Paciente sin nombre"
    }
}

struct ReportPatientList: Decodable, Sendable {
    let total: Int
    let data: [ReportPatient]

    enum CodingKeys: String, CodingKey { case total, data }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        total = try c.decodeIfPresent(Int.self, forKey: .total) ?? 0
        data = try c.decodeIfPresent([ReportPatient].self, forKey: .data) ?? []
    }
}

/// Una opción de `GET /api/bot/reportes/diagnosticos` o `/ciudades`.
struct ReportFilterOption: Decodable, Sendable, Hashable, Identifiable {
    let value: String
    let label: String
    let count: Int

    var id: String { value }

    enum CodingKeys: String, CodingKey { case value, label, count }

    init(value: String, label: String, count: Int = 0) {
        self.value = value
        self.label = label
        self.count = count
    }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        value = try c.decode(String.self, forKey: .value)
        label = try c.decodeIfPresent(String.self, forKey: .label) ?? value
        count = try c.decodeIfPresent(Int.self, forKey: .count) ?? 0
    }
}
