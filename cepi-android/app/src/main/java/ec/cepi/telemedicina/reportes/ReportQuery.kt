package ec.cepi.telemedicina.reportes

import ec.cepi.telemedicina.api.ClinicalPriority
import ec.cepi.telemedicina.api.MiembroGrupo
import ec.cepi.telemedicina.api.PatientReportRow
import ec.cepi.telemedicina.api.Registro
import ec.cepi.telemedicina.api.ReportGroup
import ec.cepi.telemedicina.api.ReportRow
import ec.cepi.telemedicina.api.ReportSeries
import java.text.Normalizer
import java.text.NumberFormat
import java.time.LocalDate
import java.util.Locale
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.log10
import kotlin.math.pow

/** Una opción de un selector múltiple: el valor que viaja, lo que se lee y una pista gris. */
data class Choice(val value: String, val label: String, val hint: String? = null)

/** Por qué se agrupa (`DIMENSIONES` de `Reportes.vue`). */
enum class Dimension(val key: String, val label: String) {
    Diagnosis("diagnostico", "Diagnóstico (CIE-10)"),
    Chapter("capitulo", "Capítulo CIE-10"),
    Sex("sexo", "Sexo"),
    Age("edad", "Grupo etario"),
    Month("mes", "Mes"),
    Doctor("medico", "Médico"),
    Origin("origen", "Origen"),
    Status("estado", "Estado"),
    Priority("prioridad", "Prioridad"),
    City("ciudad", "Ciudad / sector"),
    Ethnicity("etnia", "Etnia"),
    ;

    companion object {
        fun of(key: String?): Dimension? = entries.firstOrNull { it.key == key }
        fun label(key: String?): String = of(key)?.label ?: "Grupo"
    }
}

/** El orden del listado de pacientes. */
enum class PatientSort(val key: String, val label: String) {
    Surname("apellido", "Apellido (A–Z)"),
    Name("nombre", "Nombre (A–Z)"),
    Last("ultima", "Última consulta"),
    Visits("consultas", "Número de consultas"),
    Age("edad", "Edad"),
}

/** Los filtros del formulario (`emptyFilters` de la web). Fechas `YYYY-MM-DD`; vacío = sin filtro. */
data class ReportFilters(
    val from: LocalDate?,
    val to: LocalDate?,
    val diagnoses: List<Choice> = emptyList(),
    val patients: List<Choice> = emptyList(),
    val doctors: List<Choice> = emptyList(),
    val sex: String = "",
    val ageMin: String = "",
    val ageMax: String = "",
    val cities: List<Choice> = emptyList(),
    val ethnicity: String = "",
    val status: String = "",
    val priority: String = "",
    val origin: String = "",
)

/**
 * Reportes (PAPER §41) sin Compose ni red: los parámetros del endpoint, el orden del listado, el
 * CSV y la escala del gráfico. Espejo de `reportes.js` y de `params()` en `Reportes.vue`.
 */
object ReportQuery {
    /**
     * Posición en la lista de Reportes del primer elemento del resultado (las cifras), para
     * que Buscar lleve ahí: antes van las pestañas, los filtros y, si los hay, el error y el
     * aviso de tope (PAPER §41.3, 2026-12-16).
     */
    fun resultIndex(hasError: Boolean, truncated: Boolean): Int = 2 + (if (hasError) 1 else 0) + (if (truncated) 1 else 0)

    /** Posición del título «Consultas»: después de las cifras, el gráfico y los CSV. */
    fun rowsIndex(hasError: Boolean, truncated: Boolean): Int = resultIndex(hasError, truncated) + 3

    val SEXES = listOf("" to "Todos", "F" to "Femenino", "M" to "Masculino", "Otro" to "Otro")
    val STATUSES = listOf("agendado", "en_curso", "cerrado", "enviada", "en_triage", "respondida", "derivada", "alta")
    val PRIORITIES = ClinicalPriority.entries.map { it.value }
    val ETHNICITIES = listOf("mestiza", "blanco", "afro", "otra")
    const val PAGE = 100
    const val CSV_SEP = ";"

    /** Rango por defecto: los últimos 12 meses hasta hoy. */
    fun defaultRange(today: LocalDate = LocalDate.now()): Pair<LocalDate, LocalDate> = today.minusYears(1).plusDays(1) to today

    fun emptyFilters(today: LocalDate = LocalDate.now()): ReportFilters =
        defaultRange(today).let { (f, t) -> ReportFilters(from = f, to = t) }

    /** «Programada (incluye sin prioridad)»: la mínima cuenta también lo que no tiene. */
    fun priorityLabel(p: String): String = if (p == ClinicalPriority.DEFAULT.value) "$p (incluye sin prioridad)" else p

    private fun ids(list: List<Choice>): String = list.joinToString(",") { it.value }

    /**
     * Los parámetros de `GET /api/bot/reportes`: solo los que tienen valor. `origen` solo si la
     * org importa de DrPro; `sort` en el listado, `group_by`/`then_by`/`unit` en los gráficos.
     */
    fun params(
        filters: ReportFilters,
        patientsMode: Boolean,
        hasDrpro: Boolean,
        groupBy: Dimension = Dimension.Diagnosis,
        thenBy: Dimension? = null,
        countPatients: Boolean = false,
        sort: PatientSort = PatientSort.Surname,
    ): List<Pair<String, String>> {
        val p = mutableListOf(
            "mode" to if (patientsMode) "patients" else "groups",
            "from" to filters.from?.toString().orEmpty(),
            "to" to filters.to?.toString().orEmpty(),
            "diagnosticos" to ids(filters.diagnoses),
            "paciente_ids" to ids(filters.patients),
            "medico_ids" to ids(filters.doctors),
            "sexo" to filters.sex,
            "edad_min" to filters.ageMin.trim(),
            "edad_max" to filters.ageMax.trim(),
            "ciudades" to ids(filters.cities),
            "etnia" to filters.ethnicity,
            "estado" to filters.status,
            "prioridad" to filters.priority,
            "origen" to if (hasDrpro) filters.origin else "",
        )
        if (patientsMode) {
            p += "sort" to sort.key
        } else {
            p += "group_by" to groupBy.key
            p += "then_by" to (thenBy?.takeIf { it != groupBy }?.key ?: "")
            p += "unit" to if (countPatients) "pacientes" else "consultas"
        }
        return p.filter { it.second.isNotEmpty() }
    }

    fun normalize(s: String?): String =
        Normalizer.normalize(s.orEmpty(), Normalizer.Form.NFD).replace(Regex("\\p{M}+"), "").lowercase().trim()

    private fun surname(p: PatientReportRow): String = normalize(p.apellidos ?: p.paciente?.split(" ")?.lastOrNull() ?: "")

    /** El mismo orden que aplica el bot (§41.4); el desempate siempre por apellido. */
    fun sortPatients(rows: List<PatientReportRow>, sort: PatientSort): List<PatientReportRow> {
        val bySurname = compareBy<PatientReportRow>({ surname(it) }, { normalize(it.nombre) })
        val cmp: Comparator<PatientReportRow> = when (sort) {
            PatientSort.Surname -> bySurname
            PatientSort.Name -> compareBy<PatientReportRow> { normalize(it.nombre ?: it.paciente) }.then(bySurname)
            PatientSort.Last -> compareByDescending<PatientReportRow> { it.ultima.orEmpty() }.then(bySurname)
            PatientSort.Visits -> compareByDescending<PatientReportRow> { it.consultas }.then(bySurname)
            PatientSort.Age -> compareByDescending<PatientReportRow> { it.edad ?: -1 }.then(bySurname)
        }
        return rows.sortedWith(cmp)
    }

    /** «Apellidos, Nombre», o lo que haya. */
    fun displayName(p: PatientReportRow): String = when {
        !p.apellidos.isNullOrBlank() && !p.nombre.isNullOrBlank() -> "${p.apellidos}, ${p.nombre}"
        else -> p.paciente ?: p.apellidos ?: p.nombre ?: "Paciente sin nombre"
    }

    fun rowPriority(r: ReportRow): String = "Prioridad ${r.prioridad?.takeIf { it.isNotBlank() } ?: ClinicalPriority.DEFAULT.value}"

    /** «Consultas por diagnóstico (cie-10) y sexo». */
    fun chartTitle(unit: String, groupBy: String, thenBy: String?): String {
        val u = if (unit == "pacientes") "Pacientes únicos" else "Consultas"
        return "$u por ${Dimension.label(groupBy).lowercase()}" + (thenBy?.let { " y ${Dimension.label(it).lowercase()}" } ?: "")
    }

    private val NUMBER = NumberFormat.getIntegerInstance(Locale.forLanguageTag("es-EC"))
    fun fmt(n: Int): String = NUMBER.format(n)

    /** Máximo «redondo» del eje y sus marcas (0, 5, 10… / 0, 50, 100…). */
    fun niceScale(max: Int, ticks: Int = 4): Pair<Int, List<Int>> {
        if (max <= 0) return 1 to listOf(0, 1)
        val raw = max.toDouble() / ticks
        val mag = 10.0.pow(floor(log10(raw)))
        val step = listOf(1.0, 2.0, 5.0, 10.0).map { it * mag }.firstOrNull { it >= raw } ?: (10 * mag)
        val top = ceil(max / step) * step
        val out = mutableListOf<Int>()
        var v = 0.0
        while (v <= top + 1e-9) {
            out += Math.round(v).toInt()
            v += step
        }
        return Math.round(top).toInt() to out
    }

    // ── CSV ──

    private fun cell(v: Any?): String {
        if (v == null) return ""
        val s = v.toString()
        return if (s.any { it == '"' || it == ';' || it == '\n' || it == '\r' }) "\"" + s.replace("\"", "\"\"") + "\"" else s
    }

    /** Separador `;` (el Excel en español abre así en columnas) y BOM para que lea UTF-8. */
    fun <T> toCsv(rows: List<T>, columns: List<Pair<String, (T) -> Any?>>): String {
        val lines = mutableListOf(columns.joinToString(CSV_SEP) { cell(it.first) })
        rows.forEach { r -> lines += columns.joinToString(CSV_SEP) { cell(it.second(r)) } }
        return "﻿" + lines.joinToString("\r\n")
    }

    /** El agrupado: una fila por grupo, una columna por serie (si hay) y el total. */
    fun groupsCsv(groups: List<ReportGroup>, series: List<ReportSeries>, groupLabel: String): String {
        val cols = mutableListOf<Pair<String, (ReportGroup) -> Any?>>(groupLabel to { it.label })
        series.forEach { s -> cols += s.label to { g -> g.sub.firstOrNull { it.key == s.key }?.count ?: 0 } }
        cols += "Total" to { it.count }
        return toCsv(groups, cols)
    }

    fun rowsCsv(rows: List<ReportRow>): String = toCsv(
        rows,
        listOf(
            "Fecha" to { it.fecha },
            "Paciente" to { it.paciente },
            "Cédula" to { it.cedula },
            "Sexo" to { it.sexo },
            "Edad" to { it.edad },
            "Diagnóstico" to { it.diagnostico },
            "CIE-10" to { it.codigoCie10 },
            "Dg del primario" to { it.diagnosticoPrimario },
            "Dg del especialista" to { it.diagnosticoEspecialista },
            "Médico" to { it.medico },
            "Prioridad" to { it.prioridad?.takeIf { p -> p.isNotBlank() } ?: ClinicalPriority.DEFAULT.value },
        ),
    )

    fun patientsCsv(rows: List<PatientReportRow>): String = toCsv(
        rows,
        listOf(
            "Apellidos" to { it.apellidos },
            "Nombre" to { it.nombre ?: if (it.apellidos == null) it.paciente else "" },
            "Cédula" to { it.cedula },
            "Sexo" to { it.sexo },
            "Edad" to { it.edad },
            "Celular" to { it.celular },
            "Consultas" to { it.consultas },
            "Primera consulta" to { it.primera },
            "Última consulta" to { it.ultima },
            "Último diagnóstico" to { it.ultimoDiagnostico },
            "Médico de la última consulta" to { it.ultimoMedico },
        ),
    )

    // ── opciones de los selectores ──

    /** Paciente del ERP → opción (nombre y, de pista, la cédula). */
    fun patientChoice(p: Registro): Choice {
        val name = listOfNotNull(p["nombre"], p["apellidos"]).joinToString(" ").trim()
        return Choice(p.id, name.ifEmpty { p.title ?: "Paciente sin nombre" }, p["cedula"])
    }

    /** Miembro de la org → opción del selector de médicos. */
    fun memberChoice(m: MiembroGrupo): Choice =
        Choice(m.usuario, m.nombre?.takeIf { it.isNotBlank() } ?: m.email ?: "Médico sin nombre", m.email?.takeIf { !m.nombre.isNullOrBlank() })

    fun countHint(n: Int, singular: String): String = "$n $singular" + if (n == 1) "" else "s"
}
