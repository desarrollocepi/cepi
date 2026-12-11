package ec.cepi.telemedicina.api

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

// Reportes (PAPER §41): el contrato de `cepi-bot/src/reportes.ts`.

/** Una opción de los filtros de diagnóstico y de ciudad: `count` = consultas o pacientes. */
@Serializable
data class ReportOption(val value: String, val label: String = "", val count: Int = 0)

/** Una barra del gráfico; con «y luego por», `sub` trae una cifra por serie. */
@Serializable
data class ReportGroup(
    val key: String,
    val label: String = "",
    val count: Int = 0,
    val sub: List<ReportBucket> = emptyList(),
)

@Serializable
data class ReportBucket(val key: String, val label: String = "", val count: Int = 0)

@Serializable
data class ReportSeries(val key: String, val label: String = "")

/** Una consulta de la lista de abajo del gráfico. `prioridad` ya viene con «Programada» por defecto. */
@Serializable
data class ReportRow(
    @SerialName("episode_id") val episodeId: String,
    @SerialName("patient_id") val patientId: String? = null,
    val paciente: String? = null,
    val cedula: String? = null,
    val fecha: String? = null,
    val diagnostico: String? = null,
    @SerialName("codigo_cie10") val codigoCie10: String? = null,
    val sexo: String? = null,
    val edad: Int? = null,
    val medico: String? = null,
    val prioridad: String? = null,
    /** El Dg que tenía el primario al derivar y el que respondió el especialista (PAPER §43.6). */
    @SerialName("diagnostico_primario") val diagnosticoPrimario: String? = null,
    @SerialName("diagnostico_especialista") val diagnosticoEspecialista: String? = null,
)

/**
 * Asertividad del primario (PAPER §43.6): de las consultas con los dos diagnósticos, cuántas
 * coinciden (mismo CIE-10 o mismo texto).
 */
@Serializable
data class Concordance(val comparables: Int = 0, val coinciden: Int = 0)

/** `mode=groups`. */
@Serializable
data class GroupsReport(
    val unit: String = "consultas",
    @SerialName("group_by") val groupBy: String = "diagnostico",
    @SerialName("then_by") val thenBy: String? = null,
    val total: Int = 0,
    val patients: Int = 0,
    val scanned: Int = 0,
    val truncated: Boolean = false,
    val series: List<ReportSeries> = emptyList(),
    val groups: List<ReportGroup> = emptyList(),
    val rows: List<ReportRow> = emptyList(),
    @SerialName("rows_total") val rowsTotal: Int = 0,
    val concordance: Concordance? = null,
)

/** Una fila del listado de pacientes. */
@Serializable
data class PatientReportRow(
    @SerialName("patient_id") val patientId: String,
    val apellidos: String? = null,
    val nombre: String? = null,
    val paciente: String? = null,
    val cedula: String? = null,
    val sexo: String? = null,
    val edad: Int? = null,
    val celular: String? = null,
    val consultas: Int = 0,
    val primera: String? = null,
    val ultima: String? = null,
    @SerialName("ultimo_diagnostico") val ultimoDiagnostico: String? = null,
    @SerialName("ultimo_medico") val ultimoMedico: String? = null,
)

/** `mode=patients`. */
@Serializable
data class PatientsReport(
    val total: Int = 0,
    val patients: Int = 0,
    val scanned: Int = 0,
    val truncated: Boolean = false,
    val data: List<PatientReportRow> = emptyList(),
)

/** `POST /api/bot/imagenes-lesion`: cuántas fotos se registraron y lo que no se pudo. */
@Serializable
data class LesionPhotosResult(
    val ok: Boolean = false,
    val created: Int = 0,
    val ids: List<String> = emptyList(),
    val notes: List<String> = emptyList(),
    val errors: List<String> = emptyList(),
)
