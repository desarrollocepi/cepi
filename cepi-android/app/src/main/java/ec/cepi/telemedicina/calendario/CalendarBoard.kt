package ec.cepi.telemedicina.calendario

import ec.cepi.telemedicina.api.CalendarEvent
import ec.cepi.telemedicina.api.FollowUp
import ec.cepi.telemedicina.api.Shift
import ec.cepi.telemedicina.turnos.ShiftCalendar
import java.text.Normalizer
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import java.time.temporal.TemporalAdjusters

/** Lo que se filtra y se pinta en el Calendario (PAPER §40). */
enum class CalendarType(val key: String, val singular: String, val plural: String) {
    Appointment("cita", "Cita", "Citas"),
    Surgery("cirugia", "Cirugía", "Cirugías"),
    FollowUp("control", "Control", "Controles"),
    Shift("turno", "Turno", "Turnos"),
    ;

    companion object {
        fun of(key: String): CalendarType = entries.firstOrNull { it.key == key } ?: Appointment
    }
}

/**
 * Una línea de la agenda o de una celda: una cita, una cirugía o un control. `order` vacío =
 * todo el día (los controles), que va antes en la agenda y después en la celda.
 */
data class AgendaItem(
    val key: String,
    val type: CalendarType,
    val date: LocalDate?,
    val order: String,
    val hour: String,
    val short: String,
    val patient: String?,
    val reason: String,
    val done: Boolean = false,
    val meta: String = "",
    val event: CalendarEvent? = null,
    val patientId: String? = null,
)

/** Un día de la grilla del mes. */
data class DayCell(val date: LocalDate, val inMonth: Boolean, val items: List<AgendaItem>, val shifts: List<Shift>)

/** Una semana de la vista «Turnos por semana». */
data class ShiftWeekRow(val start: LocalDate, val end: LocalDate, val current: Boolean, val shifts: List<Shift>)

/**
 * Las cuentas del Calendario sin Compose ni red, para probarlas en la JVM: la grilla del mes,
 * los items filtrados, la agenda del día y las semanas de turnos. Espejo de `Calendario.vue`.
 */
object CalendarBoard {
    const val SHIFT_WEEKS = 8
    val WEEKDAYS_SHORT = listOf("Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom")
    private val DAYS = listOf("lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo")
    private val MONTHS = listOf(
        "enero", "febrero", "marzo", "abril", "mayo", "junio",
        "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
    )

    fun mondayOf(day: LocalDate): LocalDate = day.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY))

    /** De lunes a domingo, la grilla que cubre el mes: 4 a 6 semanas. */
    fun gridRange(month: YearMonth): ClosedRange<LocalDate> {
        val from = mondayOf(month.atDay(1))
        val to = month.atEndOfMonth().with(TemporalAdjusters.nextOrSame(DayOfWeek.SUNDAY))
        return from..to
    }

    fun weeksRange(firstMonday: LocalDate): ClosedRange<LocalDate> = firstMonday..firstMonday.plusDays(7L * SHIFT_WEEKS - 1)

    /** «Diciembre 2026». */
    fun monthTitle(month: YearMonth): String = "${MONTHS[month.monthValue - 1].replaceFirstChar { it.uppercase() }} ${month.year}"

    /** «Turnos del 30 nov al 24 ene». */
    fun weeksTitle(firstMonday: LocalDate): String =
        "Turnos del ${ShiftCalendar.shortDay(firstMonday)} al ${ShiftCalendar.shortDay(firstMonday.plusDays(7L * SHIFT_WEEKS - 1))}"

    /** «viernes 4 de diciembre 2026». */
    fun longDate(d: LocalDate): String = "${DAYS[d.dayOfWeek.value - 1]} ${d.dayOfMonth} de ${MONTHS[d.monthValue - 1]} ${d.year}"

    fun normalize(s: String?): String =
        Normalizer.normalize(s.orEmpty(), Normalizer.Form.NFD).replace(Regex("\\p{M}+"), "").trim().lowercase()

    /**
     * Todo lo que no es turno, filtrado, como items. «Solo míos»: citas y cirugías donde soy uno
     * de los médicos; controles que indiqué (el bot trae el NOMBRE del médico: se compara por
     * nombre, sin tildes ni mayúsculas). Los cancelados no se ven.
     */
    fun items(
        events: List<CalendarEvent>,
        followUps: List<FollowUp>,
        filters: Set<CalendarType>,
        onlyMine: Boolean,
        myId: String?,
        myName: String?,
        patientName: (CalendarEvent) -> String?,
        zone: ZoneId = ZoneId.systemDefault(),
    ): List<AgendaItem> {
        val out = mutableListOf<AgendaItem>()
        for (e in events) {
            val type = CalendarType.of(e.kind)
            if (e.cancelled || type !in filters) continue
            if (onlyMine && e.participants.none { it.userId == myId }) continue
            val start = CalendarEvents.localTime(e.startsAt, zone)
            val patient = patientName(e)
            out += AgendaItem(
                key = "ev-${e.id}",
                type = type,
                date = CalendarEvents.localDay(e, zone),
                order = CalendarEvents.instant(e.startsAt)?.toString().orEmpty(),
                hour = "$start–${CalendarEvents.localTime(e.endsAt, zone)}",
                short = "$start ${patient ?: e.reason}",
                patient = patient,
                reason = e.reason,
                done = e.done,
                meta = listOfNotNull(CalendarEvents.participantNames(e).ifEmpty { null }, e.location?.takeIf { it.isNotBlank() })
                    .joinToString(" · "),
                event = e,
                patientId = e.entityId,
            )
        }
        if (CalendarType.FollowUp in filters) {
            val me = normalize(myName)
            for (c in followUps) {
                if (onlyMine && !(me.isNotEmpty() && normalize(c.medico) == me)) continue
                out += AgendaItem(
                    key = "ctl-${c.episodeId}",
                    type = CalendarType.FollowUp,
                    date = runCatching { LocalDate.parse(c.fechaControl.take(10)) }.getOrNull(),
                    order = "",
                    hour = "Todo el día",
                    short = c.paciente?.takeIf { it.isNotBlank() } ?: "Control",
                    patient = c.paciente,
                    reason = c.motivo?.takeIf { it.isNotBlank() } ?: "Sin indicación de qué hacer",
                    meta = listOfNotNull(c.medico?.takeIf { it.isNotBlank() }?.let { "indicó $it" }, "atrasado".takeIf { c.overdue })
                        .joinToString(" · "),
                    patientId = c.patientId,
                )
            }
        }
        // Primero lo de todo el día (controles), después por hora.
        return out.sortedBy { it.order }
    }

    fun visibleShifts(shifts: List<Shift>, filters: Set<CalendarType>, onlyMine: Boolean, myId: String?): List<Shift> = when {
        CalendarType.Shift !in filters -> emptyList()
        onlyMine -> shifts.filter { it.userId == myId }
        else -> shifts
    }

    fun shiftsOn(day: LocalDate, shifts: List<Shift>): List<Shift> = shifts.filter { ShiftCalendar.touches(it, day, day) }

    /**
     * Las celdas de la grilla. En la celda, lo que tiene hora va antes que los controles: con tres
     * controles el mismo día, la cirugía quedaba escondida en «+N».
     */
    fun cells(month: YearMonth, items: List<AgendaItem>, shifts: List<Shift>): List<DayCell> {
        val range = gridRange(month)
        val byDay = items.groupBy { it.date }
        val out = mutableListOf<DayCell>()
        var d = range.start
        while (!d.isAfter(range.endInclusive)) {
            val dayItems = byDay[d].orEmpty().sortedWith(compareBy<AgendaItem> { if (it.order.isEmpty()) 1 else 0 }.thenBy { it.order })
            out += DayCell(d, YearMonth.from(d) == month, dayItems, shiftsOn(d, shifts))
            d = d.plusDays(1)
        }
        return out
    }

    fun agenda(items: List<AgendaItem>, day: LocalDate): List<AgendaItem> = items.filter { it.date == day }

    fun emptyText(filters: Set<CalendarType>, onlyMine: Boolean): String = when {
        filters.isEmpty() -> "Activa al menos un tipo para ver eventos"
        onlyMine -> "Nada tuyo agendado este día"
        else -> "Nada agendado este día"
    }

    /** Quiénes están de turno hoy, o el aviso de que nadie. */
    fun onCallText(today: LocalDate, shifts: List<Shift>): String = ShiftCalendar.onCallText(today, shifts)

    fun shiftWeeks(firstMonday: LocalDate, today: LocalDate, shifts: List<Shift>): List<ShiftWeekRow> =
        (0 until SHIFT_WEEKS).map { i ->
            val start = firstMonday.plusWeeks(i.toLong())
            val end = start.plusDays(6)
            ShiftWeekRow(start, end, !today.isBefore(start) && !today.isAfter(end), shifts.filter { ShiftCalendar.touches(it, start, end) })
        }

    /** Por qué no se puede guardar un turno desde el mes; `null` = se puede. */
    fun assignError(userId: String?, from: LocalDate?, to: LocalDate?): String? = when {
        userId.isNullOrEmpty() -> "Elige a quién asignar."
        from == null || to == null -> "Pon las dos fechas."
        to.isBefore(from) -> "«Hasta» no puede ser antes de «Desde»."
        else -> null
    }
}
