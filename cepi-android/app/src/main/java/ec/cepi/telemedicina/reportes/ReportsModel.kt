package ec.cepi.telemedicina.reportes

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import ec.cepi.telemedicina.api.ApiError
import ec.cepi.telemedicina.api.CepiApi
import ec.cepi.telemedicina.api.GroupsReport
import ec.cepi.telemedicina.api.PatientsReport

/**
 * Estado de Reportes (PAPER §41): los filtros, la pestaña y lo que devolvió el bot. Vive en
 * `Principal` para que salir y volver no pierda los filtros ni el último resultado.
 */
class ReportsModel(private val api: CepiApi) {
    var filters: ReportFilters by mutableStateOf(ReportQuery.emptyFilters())
    var patientsTab: Boolean by mutableStateOf(false)
        private set
    var groupBy: Dimension by mutableStateOf(Dimension.Diagnosis)
        private set
    var thenBy: Dimension? by mutableStateOf(null)
    var countPatients: Boolean by mutableStateOf(false)
    var sort: PatientSort by mutableStateOf(PatientSort.Surname)
        private set
    var page: Int by mutableStateOf(0)

    var loading: Boolean by mutableStateOf(false)
        private set
    var error: String? by mutableStateOf(null)
        private set
    var result: GroupsReport? by mutableStateOf(null)
        private set
    var list: PatientsReport? by mutableStateOf(null)
        private set

    var diagnoses: List<Choice> by mutableStateOf(emptyList())
        private set
    var diagnosesLoading: Boolean by mutableStateOf(false)
        private set
    var diagnosesError: String? by mutableStateOf(null)
        private set
    var cities: List<Choice> by mutableStateOf(emptyList())
        private set
    var citiesLoading: Boolean by mutableStateOf(false)
        private set
    var citiesError: String? by mutableStateOf(null)
        private set
    var doctors: List<Choice> by mutableStateOf(emptyList())
        private set
    var doctorsLoading: Boolean by mutableStateOf(false)
        private set
    var doctorsError: String? by mutableStateOf(null)
        private set

    private var seq = 0
    private var started = false

    val sortedPatients get() = list?.let { ReportQuery.sortPatients(it.data, sort) }.orEmpty()

    fun chooseGroupBy(d: Dimension) {
        groupBy = d
        if (thenBy == d) thenBy = null
    }

    fun chooseSort(s: PatientSort) {
        sort = s
        page = 0
    }

    fun clear() {
        filters = ReportQuery.emptyFilters()
    }

    /** La primera vez que se abre: el reporte y las opciones de los selectores. */
    suspend fun start(hasDrpro: Boolean) {
        if (started) return
        started = true
        search(hasDrpro)
        loadOptions()
    }

    /** Otra org: todo de cero. */
    fun reset() {
        started = false
        result = null
        list = null
        diagnoses = emptyList()
        cities = emptyList()
        doctors = emptyList()
        filters = ReportQuery.emptyFilters()
    }

    suspend fun setTab(patients: Boolean, hasDrpro: Boolean) {
        if (patients == patientsTab) return
        patientsTab = patients
        if (if (patients) list == null else result == null) search(hasDrpro)
    }

    suspend fun search(hasDrpro: Boolean) {
        val mine = ++seq
        val patients = patientsTab
        loading = true
        error = null
        try {
            val params = ReportQuery.params(filters, patients, hasDrpro, groupBy, thenBy, countPatients, sort)
            if (patients) {
                val r = api.reportPatients(params)
                if (mine != seq) return
                list = r
                page = 0
            } else {
                val r = api.reportGroups(params)
                if (mine != seq) return
                result = r
            }
        } catch (e: ApiError) {
            if (mine != seq) return
            error = if (e.status == 403) {
                "Tu rol no puede leer consultas o pacientes de esta organización."
            } else {
                "No se pudo cargar el reporte: ${e.mensaje}"
            }
        } finally {
            if (mine == seq) loading = false
        }
    }

    private suspend fun loadOptions() {
        diagnosesLoading = true
        try {
            diagnoses = api.reportDiagnoses().map { Choice(it.value, it.label.ifEmpty { it.value }, ReportQuery.countHint(it.count, "consulta")) }
            diagnosesError = null
        } catch (e: ApiError) {
            diagnosesError = "No se pudieron cargar los diagnósticos: ${e.mensaje}"
        } finally {
            diagnosesLoading = false
        }
        citiesLoading = true
        try {
            cities = api.reportCities().map { Choice(it.value, it.label.ifEmpty { it.value }, ReportQuery.countHint(it.count, "paciente")) }
            citiesError = null
        } catch (e: ApiError) {
            citiesError = "No se pudieron cargar las ciudades: ${e.mensaje}"
        } finally {
            citiesLoading = false
        }
        doctorsLoading = true
        try {
            doctors = api.miembros("todos").map(ReportQuery::memberChoice)
            doctorsError = null
        } catch (e: ApiError) {
            doctorsError = "No se pudieron cargar los médicos: ${e.mensaje}"
        } finally {
            doctorsLoading = false
        }
    }

    /** Búsqueda de pacientes de la org para el selector (el ERP ya acota por organización). */
    suspend fun searchPatients(q: String): List<Choice> =
        api.buscar(CepiApi.DEFINICION_PACIENTE, q, 0, 30).map(ReportQuery::patientChoice)
}
