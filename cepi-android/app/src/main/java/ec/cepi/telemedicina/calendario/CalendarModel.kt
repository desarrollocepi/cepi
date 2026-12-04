package ec.cepi.telemedicina.calendario

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import ec.cepi.telemedicina.api.ApiError
import ec.cepi.telemedicina.api.CalendarEvent
import ec.cepi.telemedicina.api.CepiApi
import ec.cepi.telemedicina.api.Fechas
import ec.cepi.telemedicina.api.FollowUp
import ec.cepi.telemedicina.api.GrupoDerivacion
import ec.cepi.telemedicina.api.MiembroGrupo
import ec.cepi.telemedicina.api.Shift
import ec.cepi.telemedicina.turnos.ShiftCalendar
import ec.cepi.telemedicina.turnos.ShiftMember
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import java.time.LocalDate
import java.time.YearMonth

/**
 * Estado del Calendario (PAPER §40): citas y cirugías, los controles de la ficha (§33, solo
 * lectura) y los turnos (§32), que se gestionan aquí desde que Turnos dejó de ser una sección
 * aparte (§32.3). Vive en `Principal` para que cambiar de sección no lo pierda.
 */
class CalendarModel(private val api: CepiApi) {
    enum class View { Month, Shifts }

    var view: View by mutableStateOf(View.Month)
        private set
    var today: LocalDate by mutableStateOf(LocalDate.now())
        private set
    var month: YearMonth by mutableStateOf(YearMonth.now())
        private set
    var selectedDay: LocalDate by mutableStateOf(LocalDate.now())
        private set
    var weeksFrom: LocalDate by mutableStateOf(CalendarBoard.mondayOf(LocalDate.now()))
        private set

    var events: List<CalendarEvent> by mutableStateOf(emptyList())
        private set
    var followUps: List<FollowUp> by mutableStateOf(emptyList())
        private set
    var shifts: List<Shift> by mutableStateOf(emptyList())
        private set
    var todayShifts: List<Shift> by mutableStateOf(emptyList())
        private set
    var loading: Boolean by mutableStateOf(false)
        private set
    var loadedOnce: Boolean by mutableStateOf(false)
        private set
    var errors: List<String> by mutableStateOf(emptyList())
        private set
    var notice: String? by mutableStateOf(null)
    var noticeIsError: Boolean by mutableStateOf(false)

    var filters: Set<CalendarType> by mutableStateOf(CalendarType.entries.toSet())
    var onlyMine: Boolean by mutableStateOf(false)

    var groups: List<GrupoDerivacion> by mutableStateOf(emptyList())
        private set
    var group: String? by mutableStateOf(null)
        private set
    var loadingGroups: Boolean by mutableStateOf(false)
        private set
    var groupMembers: List<ShiftMember> by mutableStateOf(emptyList())
        private set

    /** Los miembros de la org («Todos»), para elegir médicos en el formulario. */
    var orgMembers: List<MiembroGrupo> by mutableStateOf(emptyList())
        private set
    var loadingMembers: Boolean by mutableStateOf(false)
        private set
    var membersError: String? by mutableStateOf(null)
        private set

    /** Nombre visible de cada paciente de los eventos («nombre apellidos»). */
    var patientNames: Map<String, String> by mutableStateOf(emptyMap())
        private set

    var busyShift: Boolean by mutableStateOf(false)
        private set

    private var request = 0
    private var canManageShifts = false

    val groupName: String get() = groups.firstOrNull { it.slug == group }?.nombre ?: group.orEmpty()

    val atToday: Boolean
        get() = if (view == View.Month) month == YearMonth.from(today) && selectedDay == today else weeksFrom == CalendarBoard.mondayOf(today)

    fun patientName(e: CalendarEvent): String? = e.entityId?.let { patientNames[it] } ?: e.entityTitle

    /** Al mostrarse la sección (o al cambiar de org). */
    suspend fun start(canManageShifts: Boolean) {
        this.canManageShifts = canManageShifts
        loadGroups()
        loadGroupMembers()
        load()
    }

    private suspend fun loadGroups() {
        loadingGroups = true
        groups = try {
            api.grupos().filter { it.tipo != "all" }
        } catch (_: ApiError) {
            emptyList()
        } finally {
            loadingGroups = false
        }
        val kept = group?.takeIf { slug -> groups.any { it.slug == slug } }
        // Si no se pudieron leer los grupos, se intenta igual con Dermatología.
        group = kept ?: (groups.firstOrNull { it.slug == ShiftCalendar.DEFAULT_GROUP } ?: groups.firstOrNull())?.slug
            ?: ShiftCalendar.DEFAULT_GROUP
    }

    private suspend fun loadGroupMembers() {
        val slug = group
        if (!canManageShifts || slug == null) {
            groupMembers = emptyList()
            return
        }
        groupMembers = try {
            ShiftCalendar.members(api.miembros(slug))
        } catch (_: ApiError) {
            emptyList()
        }
    }

    suspend fun loadOrgMembers() {
        if (orgMembers.isNotEmpty() || loadingMembers) return
        loadingMembers = true
        membersError = null
        try {
            orgMembers = api.miembros("todos")
        } catch (e: ApiError) {
            membersError = "No se pudieron cargar los médicos: ${e.mensaje}"
        } finally {
            loadingMembers = false
        }
    }

    suspend fun selectGroup(slug: String) {
        if (slug == group) return
        group = slug
        notice = null
        loadGroupMembers()
        load()
    }

    suspend fun setView(v: View) {
        if (v == view) return
        view = v
        load()
    }

    suspend fun move(step: Int) {
        if (view == View.Shifts) {
            weeksFrom = weeksFrom.plusWeeks(CalendarBoard.SHIFT_WEEKS.toLong() * step)
        } else {
            month = month.plusMonths(step.toLong())
            selectedDay = if (month == YearMonth.from(today)) today else month.atDay(1)
        }
        load()
    }

    suspend fun goToday() {
        today = LocalDate.now()
        val changed = month != YearMonth.from(today) || weeksFrom != CalendarBoard.mondayOf(today)
        month = YearMonth.from(today)
        selectedDay = today
        weeksFrom = CalendarBoard.mondayOf(today)
        if (changed) load()
    }

    /** Abrir el calendario en un día (desde Evolución): vista de mes, ese mes, ese día. */
    suspend fun goTo(day: LocalDate) {
        val reload = view != View.Month || YearMonth.from(day) != month
        view = View.Month
        month = YearMonth.from(day)
        selectedDay = day
        if (reload || !loadedOnce) load()
    }

    fun selectDay(day: LocalDate) {
        selectedDay = day
    }

    /** Los turnos del rango a la vista, y los de hoy si hoy queda fuera. Devuelve el error o `null`. */
    private suspend fun loadShifts(): String? {
        val slug = group ?: run {
            shifts = emptyList()
            todayShifts = emptyList()
            return null
        }
        val range = if (view == View.Month) CalendarBoard.gridRange(month) else CalendarBoard.weeksRange(weeksFrom)
        val todayInside = today in range
        return try {
            val list = api.shifts(slug, range.start, range.endInclusive)
            // «Hoy» de los turnos lo manda el servidor (su zona horaria). Si en la vista de
            // semanas cae en otra semana que la del teléfono, se vuelve a pedir desde la correcta.
            val serverToday = Fechas.dia(list.today)
            if (view == View.Shifts && serverToday != null && weeksFrom == CalendarBoard.mondayOf(today) &&
                CalendarBoard.mondayOf(serverToday) != weeksFrom
            ) {
                today = serverToday
                weeksFrom = CalendarBoard.mondayOf(serverToday)
                return loadShifts()
            }
            shifts = list.data
            todayShifts = if (todayInside) list.data else runCatching { api.shifts(slug, today, today).data }.getOrDefault(emptyList())
            null
        } catch (e: ApiError) {
            shifts = emptyList()
            "No se pudieron cargar los turnos: ${e.mensaje}"
        }
    }

    suspend fun load() {
        val mine = ++request
        loading = true
        val errs = mutableListOf<String>()
        if (view == View.Month) {
            val range = CalendarBoard.gridRange(month)
            // Cada fuente por su lado: si una falla (o no hay permiso), las otras se ven igual.
            coroutineScope {
                val ev = async { runCatching { api.calendarEvents(range.start, range.endInclusive) } }
                val ctl = async { runCatching { api.followUps(range.start, range.endInclusive) } }
                val tur = async { loadShifts() }
                val evR = ev.await()
                val ctlR = ctl.await()
                val turErr = tur.await()
                if (mine != request) return@coroutineScope
                evR.onSuccess { events = it.data }.onFailure {
                    events = emptyList()
                    errs += "No se pudieron cargar las citas y cirugías: ${message(it)}"
                }
                ctlR.onSuccess { followUps = it.data }.onFailure {
                    followUps = emptyList()
                    errs += "No se pudieron cargar los controles: ${message(it)}"
                }
                turErr?.let { errs += it }
            }
            if (mine != request) return
            loadPatientNames(events)
        } else {
            loadShifts()?.let { errs += it }
            if (mine != request) return
        }
        errors = errs
        loading = false
        loadedOnce = true
    }

    private fun message(t: Throwable): String = (t as? ApiError)?.mensaje ?: "sin conexión"

    /**
     * El backend devuelve el título del registro, que no siempre es el nombre: se piden los
     * pacientes en un lote y se arma «nombre apellidos». Si falla, queda el título.
     */
    private suspend fun loadPatientNames(evs: List<CalendarEvent>) {
        val ids = evs.mapNotNull { it.entityId }.distinct().filter { it !in patientNames }
        if (ids.isEmpty()) return
        try {
            val next = patientNames.toMutableMap()
            for (p in api.patientsByIds(ids)) {
                val name = listOfNotNull(p["nombre"], p["apellidos"]).joinToString(" ").trim()
                if (name.isNotEmpty()) next[p.id] = name
            }
            patientNames = next
        } catch (_: ApiError) {
            // queda el título del registro
        }
    }

    // ── cambios de turnos ──

    private suspend fun changeShift(okMessage: String, action: suspend () -> Unit): Boolean {
        if (busyShift) return false
        busyShift = true
        notice = null
        noticeIsError = false
        return try {
            action()
            notice = okMessage
            load()
            true
        } catch (e: ApiError) {
            noticeIsError = true
            notice = "No se pudo guardar: ${e.mensaje}"
            false
        } finally {
            busyShift = false
        }
    }

    suspend fun assignWeek(week: ShiftWeekRow, userId: String): Boolean {
        val slug = group ?: return false
        val name = groupMembers.firstOrNull { it.id == userId }?.name.orEmpty()
        return changeShift("$name quedó de turno la semana del ${ShiftCalendar.shortDay(week.start)} – ${ShiftCalendar.shortDay(week.end)}") {
            api.createShift(slug, userId, week.start, week.end)
        }
    }

    suspend fun assign(userId: String, from: LocalDate, to: LocalDate): Boolean {
        val slug = group ?: return false
        val name = groupMembers.firstOrNull { it.id == userId }?.name.orEmpty()
        return changeShift("$name quedó de turno del ${ShiftCalendar.shortDay(from)} al ${ShiftCalendar.shortDay(to)}") {
            api.createShift(slug, userId, from, to)
        }
    }

    suspend fun removeShift(shift: Shift): Boolean {
        val slug = group ?: return false
        return changeShift("Se quitó a ${shift.displayName} del turno") { api.deleteShift(slug, shift.id) }
    }

    // ── eventos ──

    /** Guarda una fila del formulario (nueva o reprogramada). Devuelve el error o `null`. */
    suspend fun save(row: EventRow, patientId: String): String? {
        return try {
            if (row.id != null) {
                api.updateCalendarEvent(row.id, CalendarEvents.payload(row, patientId, includeKind = false))
            } else {
                api.createCalendarEvent(CalendarEvents.payload(row, patientId))
            }
            val date = requireNotNull(row.date)
            notice = "${if (row.id != null) "Reprogramada" else "Agendada"}: ${CalendarEvents.title(row)}, " +
                "${CalendarBoard.longDate(date)} a las ${CalendarEvents.hourText(row.time)}"
            noticeIsError = false
            // Que el evento se vea donde quedó.
            month = YearMonth.from(date)
            selectedDay = date
            load()
            null
        } catch (e: ApiError) {
            "No se pudo guardar: ${e.mensaje}"
        }
    }

    /** Cancelar, marcar realizada o volver a agendada. Devuelve el error o `null`. */
    suspend fun cancel(e: CalendarEvent, reason: String): String? =
        detailAction("Se canceló: ${e.title}") { api.cancelCalendarEvent(e.id, reason) }

    suspend fun toggleDone(e: CalendarEvent): String? {
        val done = !e.done
        return detailAction(if (done) "Marcada como realizada: ${e.title}" else "Vuelve a estar agendada: ${e.title}") {
            api.updateCalendarEvent(e.id, kotlinx.serialization.json.buildJsonObject {
                put("status", kotlinx.serialization.json.JsonPrimitive(if (done) "done" else "scheduled"))
            })
        }
    }

    private suspend fun detailAction(okMessage: String, action: suspend () -> Unit): String? = try {
        action()
        notice = okMessage
        noticeIsError = false
        load()
        null
    } catch (e: ApiError) {
        "No se pudo guardar: ${e.mensaje}"
    }
}
