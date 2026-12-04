package ec.cepi.telemedicina

import ec.cepi.telemedicina.ServidorFalso.Respuesta
import ec.cepi.telemedicina.api.CalendarEventList
import ec.cepi.telemedicina.api.Credenciales
import ec.cepi.telemedicina.api.FollowUp
import ec.cepi.telemedicina.api.Shift
import ec.cepi.telemedicina.api.Usuario
import ec.cepi.telemedicina.api.jsonCepi
import ec.cepi.telemedicina.calendario.CalendarBoard
import ec.cepi.telemedicina.calendario.CalendarEvents
import ec.cepi.telemedicina.calendario.CalendarModel
import ec.cepi.telemedicina.calendario.CalendarType
import ec.cepi.telemedicina.calendario.EventKind
import ec.cepi.telemedicina.calendario.EventScheduling
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.LocalTime
import java.time.YearMonth
import java.time.ZoneId

/** Calendario (PAPER §40): contrato con TodoERP, el formulario común, la grilla y la carga. */
class CalendarioTest {
    private val ec = ZoneId.of("America/Guayaquil")
    private fun d(s: String) = LocalDate.parse(s)

    /** Lo que responde `GET /api/calendar/events` (calendarRouter.ts). */
    private val eventosJson = """
        {"ok":true,"from":"2026-11-30","to":"2027-01-03","today":"2026-12-04","data":[
        {"id":"ev1","kind":"cirugia","title":"Cirugía: extirpación de lesión","starts_at":"2026-12-07T13:00:00.000Z",
         "ends_at":"2026-12-07T15:00:00.000Z","location":null,"notes":"Ayuno","entity_id":"p1","status":"scheduled",
         "data":{"motivo":"extirpación de lesión","episode_id":"e1"},"created_by":"u1","created_by_name":"Dra. Ana",
         "cancel_reason":null,"cancelled_at":null,"created_at":"2026-12-01T10:00:00.000Z","updated_at":"2026-12-01T10:00:00.000Z",
         "participants":[{"user_id":"u2","role":"medico","name":"Dr. Luis"},{"user_id":"u1","role":"cirujano","name":"Dra. Ana"}],
         "entity_title":"Mora Luis"},
        {"id":"ev2","kind":"cita","title":"Cita: control de nevus","starts_at":"2026-12-07T14:30:00.000Z",
         "ends_at":"2026-12-07T15:00:00.000Z","location":"Consultorio 2","notes":null,"entity_id":null,"status":"done",
         "data":{},"created_by":"u2","created_by_name":null,"participants":[{"user_id":"u2","role":"medico","name":"Dr. Luis"}],
         "entity_title":null},
        {"id":"ev3","kind":"cita","title":"Cita: cancelada","starts_at":"2026-12-08T14:00:00.000Z",
         "ends_at":"2026-12-08T14:30:00.000Z","entity_id":"p2","status":"cancelled","data":{},"participants":[]}]}
    """

    private val lista: CalendarEventList get() = jsonCepi.decodeFromString(eventosJson)

    @Test
    fun contrato() {
        val r = lista
        assertEquals("2026-12-04", r.today)
        val cx = r.data[0]
        assertEquals("cirugia", cx.kind)
        assertEquals("extirpación de lesión", cx.reason)
        assertEquals("p1", cx.entityId)
        assertEquals("Mora Luis", cx.entityTitle)
        assertEquals("Dra. Ana", cx.createdByName)
        assertEquals(2, cx.participants.size)
        assertTrue(r.data[1].done)
        // Sin `data.motivo`, el motivo sale del título sin el prefijo.
        assertEquals("control de nevus", r.data[1].reason)
        assertTrue(r.data[2].cancelled)
        assertEquals("08:00", CalendarEvents.localTime(cx.startsAt, ec))
        assertEquals(d("2026-12-07"), CalendarEvents.localDay(cx, ec))
        assertEquals("Dr. Luis, Dra. Ana (cirujano)", CalendarEvents.participantNames(cx))
    }

    @Test
    fun filaNuevaPorTipo() {
        val cita = CalendarEvents.newRow(EventKind.Appointment, d("2026-12-10"), "u1")
        assertEquals(LocalTime.of(9, 0), cita.time)
        assertEquals(30, cita.duration)
        assertEquals(listOf("u1"), cita.doctors)
        val cx = CalendarEvents.newRow(EventKind.Surgery, d("2026-12-10"), "u1")
        assertEquals(LocalTime.of(8, 0), cx.time)
        assertEquals(120, cx.duration)
        // La cirugía empieza sin médicos: el primero que se marque es el cirujano.
        assertTrue(cx.doctors.isEmpty())
    }

    @Test
    fun cambiarDeTipoRespetaLoEditado() {
        val cita = CalendarEvents.newRow(EventKind.Appointment, d("2026-12-10"))
        val cx = CalendarEvents.withKind(cita, EventKind.Surgery)
        assertEquals(120, cx.duration)
        assertEquals(LocalTime.of(8, 0), cx.time)
        val editada = cita.copy(duration = 45, time = LocalTime.of(11, 15))
        val cx2 = CalendarEvents.withKind(editada, EventKind.Surgery)
        assertEquals(45, cx2.duration)
        assertEquals(LocalTime.of(11, 15), cx2.time)
    }

    @Test
    fun validacion() {
        val vacia = CalendarEvents.newRow(EventKind.Surgery, d("2026-12-10")).copy(time = null, date = null)
        assertEquals(
            listOf("Pon la fecha.", "Pon la hora de inicio.", "Elige al menos un médico (el primero es el cirujano).", "Escribe el procedimiento."),
            CalendarEvents.validate(vacia),
        )
        val cita = CalendarEvents.newRow(EventKind.Appointment, d("2026-12-10"))
        assertEquals(listOf("Elige al menos un médico.", "Escribe el motivo de la cita."), CalendarEvents.validate(cita))
        assertTrue(CalendarEvents.validate(cita.copy(doctors = listOf("u1"), reason = "control")).isEmpty())
    }

    @Test
    fun payloadDelFormulario() {
        val row = CalendarEvents.newRow(EventKind.Surgery, d("2026-12-10"))
            .copy(time = LocalTime.of(8, 30), duration = 90, reason = "  biopsia ", notes = " ", doctors = listOf("u2", "u1"))
        val p = CalendarEvents.payload(row, "p1", mapOf("episode_id" to "e1"), zone = ec)
        assertEquals("cirugia", p["kind"]!!.jsonPrimitive.content)
        assertEquals("Cirugía: biopsia", p["title"]!!.jsonPrimitive.content)
        // 08:30 en Ecuador (UTC−5) = 13:30Z; 90 minutos después.
        assertEquals("2026-12-10T13:30:00Z", p["starts_at"]!!.jsonPrimitive.content)
        assertEquals("2026-12-10T15:00:00Z", p["ends_at"]!!.jsonPrimitive.content)
        assertEquals("null", p["location"].toString())
        assertEquals("null", p["notes"].toString())
        assertEquals("p1", p["entity_id"]!!.jsonPrimitive.content)
        assertEquals("biopsia", p["data"]!!.jsonObject["motivo"]!!.jsonPrimitive.content)
        assertEquals("e1", p["data"]!!.jsonObject["episode_id"]!!.jsonPrimitive.content)
        val parts = p["participants"]!!.jsonArray.map { it.jsonObject }
        assertEquals("u2", parts[0]["user_id"]!!.jsonPrimitive.content)
        assertEquals("cirujano", parts[0]["role"]!!.jsonPrimitive.content)
        assertEquals("medico", parts[1]["role"]!!.jsonPrimitive.content)
        // Reprogramar: el mismo sin `kind`.
        assertFalse(CalendarEvents.payload(row, "p1", zone = ec, includeKind = false).containsKey("kind"))
    }

    @Test
    fun filaDesdeUnEvento() {
        val row = CalendarEvents.rowFromEvent(lista.data[0], ec)
        assertEquals("ev1", row.id)
        assertEquals(EventKind.Surgery, row.kind)
        assertEquals(d("2026-12-07"), row.date)
        assertEquals(LocalTime.of(8, 0), row.time)
        assertEquals(120, row.duration)
        // El cirujano primero.
        assertEquals(listOf("u1", "u2"), row.doctors)
        assertEquals("Ayuno", row.notes)
    }

    @Test
    fun duraciones() {
        assertEquals("15 min", CalendarEvents.durationText(15))
        assertEquals("1 h", CalendarEvents.durationText(60))
        assertEquals("1 h 30 min", CalendarEvents.durationText(90))
        assertEquals(CalendarEvents.DURATIONS, CalendarEvents.durations(30))
        assertTrue(50 in CalendarEvents.durations(50))
    }

    @Test
    fun grillaDelMes() {
        // Diciembre 2026: empieza martes y termina jueves.
        val r = CalendarBoard.gridRange(YearMonth.of(2026, 12))
        assertEquals(d("2026-11-30"), r.start)
        assertEquals(d("2027-01-03"), r.endInclusive)
        assertEquals(35, CalendarBoard.cells(YearMonth.of(2026, 12), emptyList(), emptyList()).size)
        assertEquals("Diciembre 2026", CalendarBoard.monthTitle(YearMonth.of(2026, 12)))
        assertEquals("lunes 7 de diciembre 2026", CalendarBoard.longDate(d("2026-12-07")))
        assertEquals("Turnos del 30 nov al 24 ene", CalendarBoard.weeksTitle(d("2026-11-30")))
    }

    private val controles = listOf(
        FollowUp(episodeId = "e9", patientId = "p9", paciente = "Eva Ruiz", fechaControl = "2026-12-07", motivo = "Control", medico = "Dra. Ána"),
        FollowUp(episodeId = "e8", patientId = null, paciente = "Sin Ficha", fechaControl = "2026-12-07", medico = "Otro", estadoControl = "atrasado"),
    )

    @Test
    fun itemsFiltrados() {
        val todos = CalendarType.entries.toSet()
        val items = CalendarBoard.items(lista.data, controles, todos, false, "u1", "Dra. Ana", { it.entityTitle }, ec)
        // El cancelado no se ve; los controles (todo el día) van primero.
        assertEquals(listOf("ctl-e9", "ctl-e8", "ev-ev1", "ev-ev2"), items.map { it.key })
        assertEquals("08:00–10:00", items[2].hour)
        assertEquals("08:00 Mora Luis", items[2].short)
        assertEquals("indicó Otro · atrasado", items[1].meta)
        assertEquals("Dr. Luis · Consultorio 2", items[3].meta)
        // Solo míos: soy participante, o indiqué el control (por nombre, sin tildes).
        val mios = CalendarBoard.items(lista.data, controles, todos, true, "u1", "Dra. Ana", { it.entityTitle }, ec)
        assertEquals(listOf("ctl-e9", "ev-ev1"), mios.map { it.key })
        // Sin cirugías ni controles.
        val citas = CalendarBoard.items(lista.data, controles, setOf(CalendarType.Appointment), false, "u1", null, { null }, ec)
        assertEquals(listOf("ev-ev2"), citas.map { it.key })
    }

    @Test
    fun enLaCeldaLoQueTieneHoraVaPrimero() {
        val items = CalendarBoard.items(lista.data, controles, CalendarType.entries.toSet(), false, null, null, { null }, ec)
        val cell = CalendarBoard.cells(YearMonth.of(2026, 12), items, emptyList()).first { it.date == d("2026-12-07") }
        assertEquals(listOf("ev-ev1", "ev-ev2", "ctl-e9", "ctl-e8"), cell.items.map { it.key })
    }

    @Test
    fun turnosYTextos() {
        val s = listOf(
            Shift(id = "s1", userId = "u1", userName = "Dra. Ana", startsOn = "2026-11-30", endsOn = "2026-12-06"),
            Shift(id = "s2", userId = "u2", userName = "Dr. Luis", startsOn = "2026-12-05", endsOn = "2026-12-09"),
        )
        assertEquals(listOf("s2"), CalendarBoard.visibleShifts(s, CalendarType.entries.toSet(), true, "u2").map { it.id })
        assertTrue(CalendarBoard.visibleShifts(s, setOf(CalendarType.Appointment), false, null).isEmpty())
        assertEquals("Dra. Ana, Dr. Luis", CalendarBoard.onCallText(d("2026-12-05"), s))
        assertEquals("nadie asignado (avisa a todo el grupo)", CalendarBoard.onCallText(d("2026-12-20"), s))
        val weeks = CalendarBoard.shiftWeeks(d("2026-11-30"), d("2026-12-04"), s)
        assertEquals(8, weeks.size)
        assertTrue(weeks[0].current)
        assertEquals(listOf("s1", "s2"), weeks[0].shifts.map { it.id })
        assertEquals(listOf("s2"), weeks[1].shifts.map { it.id })
        assertEquals("Activa al menos un tipo para ver eventos", CalendarBoard.emptyText(emptySet(), false))
        assertEquals("Nada tuyo agendado este día", CalendarBoard.emptyText(setOf(CalendarType.Appointment), true))
        assertEquals("Elige a quién asignar.", CalendarBoard.assignError(null, d("2026-12-01"), d("2026-12-07")))
        assertEquals("Pon las dos fechas.", CalendarBoard.assignError("u1", null, d("2026-12-07")))
        assertEquals("«Hasta» no puede ser antes de «Desde».", CalendarBoard.assignError("u1", d("2026-12-07"), d("2026-12-01")))
        assertNull(CalendarBoard.assignError("u1", d("2026-12-01"), d("2026-12-07")))
    }

    // Carga

    private fun servidor() = ServidorFalso().apply {
        fijar("GET /api/groups", Respuesta.Http(200, """{"ok":true,"data":[{"id":"g0","slug":"todos","name":"Todos","kind":"all"},{"id":"g2","slug":"dermatologia","name":"Dermatología","kind":"specialty"}]}"""))
        fijar("GET /api/groups/dermatologia/members", Respuesta.Http(200, """{"ok":true,"data":[{"user_id":"u1","name":"Dra. Ana"}]}"""))
        fijar("GET /api/groups/dermatologia/shifts", Respuesta.Http(200, """{"ok":true,"data":[],"today":"2026-12-04"}"""))
        fijar("GET /api/calendar/events", Respuesta.Http(200, eventosJson))
        fijar("GET /api/bot/controles", Respuesta.Http(200, """{"ok":true,"data":[{"episode_id":"e9","patient_id":"p9","paciente":"Eva Ruiz","fecha_control":"2026-12-07","estado_control":"proximo"}]}"""))
        fijar("GET /api/entities", Respuesta.Http(200, """{"ok":true,"data":[{"id":"p1","title":"x","data":{"nombre":"Luis","apellidos":"Mora Paz"}}]}"""))
    }

    @Test
    fun cargaCadaFuentePorSuLado() = runBlocking {
        val s = servidor()
        s.fijar("GET /api/bot/controles", Respuesta.Http(403, """{"ok":false,"error":"Sin permiso"}"""))
        val m = CalendarModel(s.api(Credenciales(AlmacenMemoria("t"))))
        m.start(canManageShifts = true)
        m.goTo(d("2026-12-07"))
        assertEquals("dermatologia", m.group)
        assertEquals(1, m.groupMembers.size)
        assertEquals(3, m.events.size)
        assertTrue(m.followUps.isEmpty())
        assertEquals(listOf("No se pudieron cargar los controles: Sin permiso"), m.errors)
        // El nombre del paciente sale del registro, no del título del ancla.
        assertEquals("Luis Mora Paz", m.patientName(m.events[0]))
        assertEquals(null, m.patientName(m.events[1]))
        assertTrue(m.loadedOnce)
        assertFalse(m.loading)
    }

    @Test
    fun guardarYCancelar() = runBlocking {
        val s = servidor()
        s.fijar("POST /api/calendar/events", Respuesta.Http(201, """{"ok":true,"data":${jsonEvento()}}"""))
        s.fijar("POST /api/calendar/events/ev1/cancel", Respuesta.Http(200, """{"ok":true,"data":{}}"""))
        s.fijar("PATCH /api/calendar/events/ev1", Respuesta.Http(409, """{"ok":false,"error":"The event is cancelled"}"""))
        val m = CalendarModel(s.api(Credenciales(AlmacenMemoria("t"))))
        val row = CalendarEvents.newRow(EventKind.Appointment, d("2027-01-15"), "u1").copy(reason = "control")
        assertNull(m.save(row, "p1"))
        assertEquals("Agendada: Cita: control, viernes 15 de enero 2027 a las 09:00", m.notice)
        assertEquals(YearMonth.of(2027, 1), m.month)
        val body = jsonCepi.decodeFromString<JsonObject>(s.cuerpo("POST /api/calendar/events")!!)
        assertEquals("cita", body["kind"]!!.jsonPrimitive.content)

        val ev = lista.data[0]
        assertNull(m.cancel(ev, " no vino "))
        assertEquals("""{"reason":"no vino"}""", s.cuerpo("POST /api/calendar/events/ev1/cancel"))
        assertEquals("No se pudo guardar: The event is cancelled", m.toggleDone(ev))
        assertEquals("""{"status":"done"}""", s.cuerpo("PATCH /api/calendar/events/ev1"))
    }

    private fun jsonEvento() =
        """{"id":"n1","kind":"cita","title":"Cita: control","starts_at":"2027-01-15T14:00:00.000Z","ends_at":"2027-01-15T14:30:00.000Z","status":"scheduled","participants":[]}"""

    // Agendar desde Evolución (PAPER §40.5)

    @Test
    fun agendarDesdeEvolucion() = runBlocking {
        assertEquals(d("2026-12-20"), EventScheduling.nextRowDate(null, d("2026-12-20"), d("2026-12-04")))
        assertEquals(d("2026-12-04"), EventScheduling.nextRowDate(null, null, d("2026-12-04")))
        val prev = CalendarEvents.newRow(EventKind.Appointment, d("2026-12-11"))
        assertEquals(d("2026-12-11"), EventScheduling.nextRowDate(prev, d("2026-12-20")))

        val (checked, ok) = EventScheduling.validateRows(listOf(prev))
        assertFalse(ok)
        assertEquals("Elige al menos un médico. Escribe el motivo de la cita.", checked[0].error)

        assertEquals("La evolución se guardó. Se agendó 1 evento en el calendario.", EventScheduling.notice(1, 0, true))
        assertEquals("Se agendaron 2 eventos en el calendario.", EventScheduling.notice(2, 0, false))
        assertEquals(
            "No se pudieron agendar 1 de 2: quedan abajo para volver a intentar con «Agendar».",
            EventScheduling.notice(2, 1, false),
        )

        val s = ServidorFalso()
        s.fijar("POST /api/calendar/events", Respuesta.Http(201, """{"ok":true,"data":${jsonEvento()}}"""), Respuesta.Http(400, """{"ok":false,"error":"participants must be a list"}"""))
        val api = s.api(Credenciales(AlmacenMemoria("t")))
        val a = prev.copy(doctors = listOf("u1"), reason = "uno")
        val b = prev.copy(key = "otra", doctors = listOf("u1"), reason = "dos")
        val failed = EventScheduling.schedule(api, listOf(a, b), "p1", mapOf("episode_id" to "e1"))
        assertEquals(1, failed.size)
        assertTrue(failed[0].error.startsWith("No se pudo agendar: "))
    }

    @Test
    fun proximasCitas() = runBlocking {
        val s = ServidorFalso().apply { fijar("GET /api/calendar/events", Respuesta.Http(200, eventosJson)) }
        val list = EventScheduling.upcoming(s.api(Credenciales(AlmacenMemoria("t"))), "p1", d("2026-12-04"))
        // Sin el cancelado, por hora.
        assertEquals(listOf("ev1", "ev2"), list.map { it.id })
        assertEquals("Dr. Luis · Consultorio 2 · realizada", EventScheduling.upcomingMeta(list[1]))
    }

    @Test
    fun permisos() {
        fun usuario(vararg p: String) = Usuario(id = "u", email = "x@cepi.ec", permissions = p.toList())
        assertTrue(usuario("calendar:write").puede(CalendarEvents.WRITE_PERMISSION))
        assertFalse(usuario("calendar:read").puede(CalendarEvents.WRITE_PERMISSION))
        assertTrue(usuario("*:*:*:*").puede(CalendarEvents.READ_PERMISSION))
    }
}
