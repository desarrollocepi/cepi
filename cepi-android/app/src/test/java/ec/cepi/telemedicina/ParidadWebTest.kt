package ec.cepi.telemedicina

import ec.cepi.telemedicina.ServidorFalso.Respuesta
import ec.cepi.telemedicina.api.CepiApi
import ec.cepi.telemedicina.api.ClinicalPriority
import ec.cepi.telemedicina.api.Credenciales
import ec.cepi.telemedicina.api.GroupsReport
import ec.cepi.telemedicina.api.ImagenGaleria
import ec.cepi.telemedicina.api.LesionPhotosResult
import ec.cepi.telemedicina.api.Organizacion
import ec.cepi.telemedicina.api.PatientReportRow
import ec.cepi.telemedicina.api.PatientsReport
import ec.cepi.telemedicina.api.Recordatorio
import ec.cepi.telemedicina.api.Registro
import ec.cepi.telemedicina.api.ReportGroup
import ec.cepi.telemedicina.api.ReportBucket
import ec.cepi.telemedicina.api.ReportSeries
import ec.cepi.telemedicina.api.Usuario
import ec.cepi.telemedicina.api.jsonCepi
import ec.cepi.telemedicina.ficha.ConsentSheet
import ec.cepi.telemedicina.ficha.EpisodePriority
import ec.cepi.telemedicina.galeria.LesionUpload
import ec.cepi.telemedicina.notificaciones.BandejaModelo
import ec.cepi.telemedicina.reportes.Choice
import ec.cepi.telemedicina.reportes.Dimension
import ec.cepi.telemedicina.reportes.PatientSort
import ec.cepi.telemedicina.reportes.ReportQuery
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.LocalDate

/** Paridad con la web del 2026-12-03: prioridad, bot en silencio, avisos, fotos, reportes. */
class ParidadWebTest {
    private inline fun <reified T> decodificar(json: String): T = jsonCepi.decodeFromString(json)
    private fun d(s: String) = LocalDate.parse(s)

    // 1 · Prioridad por defecto

    @Test
    fun prioridadEfectiva() {
        assertEquals(ClinicalPriority.Scheduled, ClinicalPriority.DEFAULT)
        assertEquals(ClinicalPriority.Scheduled, ClinicalPriority.effective(null))
        assertEquals(ClinicalPriority.Scheduled, ClinicalPriority.effective(""))
        assertEquals(ClinicalPriority.Scheduled, ClinicalPriority.effective("rara"))
        assertEquals(ClinicalPriority.entries.first { it.value.equals("Urgente", true) }, ClinicalPriority.effective(" urgente "))
    }

    // 2 · Selector de prioridad en la franja

    @Test
    fun cuerposDeLaPrioridad() {
        val body = CepiApi.priorityGroupBody("e1", "p1", ClinicalPriority.Scheduled)
        assertEquals("g_prioridad", body["group_id"]?.jsonPrimitive?.content ?: body["grupo"]?.jsonPrimitive?.content)
        assertTrue(body.toString().contains("\"prioridad\":\"${ClinicalPriority.Scheduled.value}\""))
        assertTrue(body.toString().contains("\"e1\""))
        assertEquals("""{"record_type":"business","data":{"prioridad":null}}""", CepiApi.clearPriorityBody().toString())
    }

    @Test
    fun guardarYQuitarLaPrioridad() = runBlocking {
        val s = ServidorFalso().apply {
            fijar("POST /api/bot/ficha/grupo", Respuesta.Http(200, """{"ok":true}"""))
            fijar("PUT /api/entities/e1", Respuesta.Http(200, """{"ok":true,"data":{"id":"e1","data":{}}}"""))
        }
        val api = s.api(Credenciales(AlmacenMemoria("t")))
        api.setEpisodePriority("e1", "p1", ClinicalPriority.Scheduled)
        api.setEpisodePriority("e1", "p1", null)
        assertEquals(listOf("POST /api/bot/ficha/grupo", "PUT /api/entities/e1"), s.pedidos)
        assertEquals("""{"record_type":"business","data":{"prioridad":null}}""", s.cuerpo("PUT /api/entities/e1"))
    }

    @Test
    fun motivosDelSelectorGris() {
        val ep = Registro(id = "e1", data = mapOf("estado" to JsonPrimitive("en_curso")))
        val alta = Registro(id = "e1", data = mapOf("estado" to JsonPrimitive("alta")))
        assertEquals("Elige un paciente con una consulta abierta", EpisodePriority.disabledReason(null, true, null, false))
        assertEquals(
            "Es una consulta anterior (solo lectura): la prioridad se cambia en la vigente",
            EpisodePriority.disabledReason("e1", false, ep, false),
        )
        assertEquals("Cargando el estado de la consulta…", EpisodePriority.disabledReason("e1", true, null, false))
        assertEquals("El paciente está de alta: si vuelve, abre una consulta nueva", EpisodePriority.disabledReason("e1", true, alta, false))
        assertEquals("Espera a que termine la respuesta en curso", EpisodePriority.disabledReason("e1", true, ep, true))
        assertNull(EpisodePriority.disabledReason("e1", true, ep, false))
    }

    @Test
    fun quienVeElSelector() {
        fun u(vararg p: String) = Usuario(id = "u", email = "x@cepi.ec", permissions = p.toList())
        assertTrue(EpisodePriority.canEdit(u("entity:edit")))
        assertTrue(EpisodePriority.canEdit(u("entity:${CepiApi.DEFINICION_EPISODIO}:record:edit_own")))
        assertTrue(EpisodePriority.canEdit(u("*:*:*:*")))
        assertFalse(EpisodePriority.canEdit(u("entity:read")))
        assertFalse(EpisodePriority.canEdit(null))
    }

    // 9 · Bot en silencio

    @Test
    fun botEnSilencio() {
        assertEquals("""{"message":"hola","session_id":"s1","quiet":true}""", CepiApi.chatBody("hola", "s1", quiet = true).toString())
        assertFalse(CepiApi.chatBody("hola", "s1").containsKey("quiet"))
    }

    // 10 · Campana: el recordatorio previo no se ve hasta que vence

    @Test
    fun recordatorioPrevioOcultoHastaVencer() {
        val now = Instant.parse("2026-12-04T15:00:00Z")
        val lista = decodificar<List<Recordatorio>>(
            """[
            {"id":"r1","title":"Cita mañana","due_at":"2026-12-05T13:00:00.000Z","status":"pending","created_at":"2026-12-01T10:00:00Z","calendar_event_id":"ev1"},
            {"id":"r2","title":"Cita hoy","due_at":"2026-12-04T14:00:00.000Z","status":"pending","created_at":"2026-12-02T10:00:00Z","calendar_event_id":"ev2"},
            {"id":"r3","title":"Derivación","due_at":"2026-12-09T14:00:00.000Z","status":"pending","created_at":"2026-12-03T10:00:00Z"}
            ]""",
        )
        assertEquals("ev1", lista[0].calendarEventId)
        assertTrue(lista[0].notDueYet(now))
        assertFalse(lista[1].notDueYet(now))
        // Sin evento del calendario se ve siempre, aunque venza después.
        assertFalse(lista[2].notDueYet(now))
        assertEquals(listOf("r3", "r2"), BandejaModelo.visibles(lista, now).map { it.id })
    }

    // 6 · Fotos de lesión y su revisión de calidad

    @Test
    fun etiquetaDeCalidad() {
        fun img(json: String) = decodificar<ImagenGaleria>("""{"id":"i","attachment_id":"a"$json}""")
        assertEquals("⏳ Revisando calidad", img(""","inspeccion_estado":"pendiente"""").qualityBadge!!.first)
        val noApta = img(""","inspeccion_estado":"no_apta","calidad_motivos":"desenfocada"""").qualityBadge!!
        assertEquals("⚠️ No apta", noApta.first)
        assertEquals("No apta: desenfocada. Conviene subir otra.", noApta.second)
        assertEquals("Sin revisar", img(""","inspeccion_estado":"error"""").qualityBadge!!.first)
        assertNull(img(""","inspeccion_estado":"apta"""").qualityBadge)
        assertNull(img("").qualityBadge)
    }

    @Test
    fun subirFotoDeLesion() = runBlocking {
        val r = decodificar<LesionPhotosResult>(
            """{"ok":true,"created":1,"ids":["x1"],"notes":["• La revisión de calidad corre en segundo plano.","• Se ligó a la consulta"],"errors":["a9: no existe"]}""",
        )
        assertEquals("Guardada. La revisión de calidad corre en segundo plano.", LesionUpload.notice(r))
        assertEquals(listOf("Se ligó a la consulta", "No se pudo guardar una foto: a9: no existe"), LesionUpload.notes(r))
        assertEquals("3 fotos guardadas. La revisión de calidad corre en segundo plano.", LesionUpload.notice(r.copy(created = 3)))
        assertEquals("Espera a que carguen las consultas del paciente", LesionUpload.disabledReason(true, null, false))
        assertEquals(
            "El paciente no tiene ninguna consulta: abre una desde el Chat para ligarle la foto",
            LesionUpload.disabledReason(false, null, false),
        )
        assertNull(LesionUpload.disabledReason(false, "e1", false))
        assertEquals("Se guardan en la consulta del 2026-12-01", LesionUpload.target("e1", "2026-12-01"))

        val s = ServidorFalso().apply { fijar("POST /api/bot/imagenes-lesion", Respuesta.Http(200, """{"ok":true,"created":2,"ids":["a","b"]}""")) }
        val res = s.api(Credenciales(AlmacenMemoria("t"))).saveLesionPhotos("p1", "e1", listOf("a1", "a2"))
        assertEquals(2, res.created)
        assertEquals("""{"patient_id":"p1","episode_id":"e1","attachment_ids":["a1","a2"]}""", s.cuerpo("POST /api/bot/imagenes-lesion"))
    }

    // 8 · Consentimiento para imprimir

    @Test
    fun datosDelConsentimiento() {
        val data = ConsentSheet.data(
            mapOf("nombre" to JsonPrimitive("Ana"), "apellidos" to JsonPrimitive("Mora")),
            emptyMap(),
            "Dra. Paz",
            today = d("2026-12-04"),
        )
        assertEquals("2026-12-04", data["fecha_hoy"]!!.jsonPrimitive.content)
        assertEquals("Dra. Paz", data["medico_explica"]!!.jsonPrimitive.content)
        assertEquals("Ana Mora", data["nombre"]!!.jsonPrimitive.content)
        assertEquals("consentimiento.html", ConsentSheet.PAGE)
    }

    @Test
    fun organizacionConFunciones() {
        val o = decodificar<Organizacion>("""{"id":"o1","name":"Consultorio","features":["drpro"]}""")
        assertEquals(listOf("drpro"), o.features)
        assertTrue(decodificar<Organizacion>("""{"id":"o1","name":"X"}""").features.isEmpty())
    }

    // 5 · Reportes

    @Test
    fun parametrosDelReporte() {
        val f = ReportQuery.emptyFilters(d("2026-12-04")).copy(
            diagnoses = listOf(Choice("L70", "Acné"), Choice("D22", "Nevus")),
            sex = "F",
            ageMin = " 18 ",
            origin = "drpro",
        )
        assertEquals(d("2025-12-05"), f.from)
        assertEquals(
            listOf(
                "mode" to "groups", "from" to "2025-12-05", "to" to "2026-12-04", "diagnosticos" to "L70,D22",
                "sexo" to "F", "edad_min" to "18", "group_by" to "mes", "then_by" to "sexo", "unit" to "pacientes",
            ),
            ReportQuery.params(f, patientsMode = false, hasDrpro = false, groupBy = Dimension.Month, thenBy = Dimension.Sex, countPatients = true),
        )
        val pacientes = ReportQuery.params(f, patientsMode = true, hasDrpro = true, sort = PatientSort.Visits)
        assertTrue("origen" to "drpro" in pacientes)
        assertTrue("sort" to "consultas" in pacientes)
        assertFalse(pacientes.any { it.first == "group_by" })
        // «Luego por» igual a «Agrupar por» no se manda.
        assertFalse(ReportQuery.params(f, false, false, Dimension.Sex, Dimension.Sex).any { it.first == "then_by" })
    }

    @Test
    fun ordenYNombres() {
        val rows = listOf(
            PatientReportRow("p1", apellidos = "Zapata", nombre = "Ana", consultas = 1, edad = 30, ultima = "2026-01-01"),
            PatientReportRow("p2", apellidos = "Álvarez", nombre = "Luis", consultas = 5, edad = 50, ultima = "2026-11-01"),
            PatientReportRow("p3", paciente = "Sin Apellido", consultas = 2),
        )
        assertEquals(listOf("p2", "p3", "p1"), ReportQuery.sortPatients(rows, PatientSort.Surname).map { it.patientId })
        assertEquals(listOf("p2", "p3", "p1"), ReportQuery.sortPatients(rows, PatientSort.Visits).map { it.patientId })
        assertEquals(listOf("p2", "p1", "p3"), ReportQuery.sortPatients(rows, PatientSort.Last).map { it.patientId })
        assertEquals("Álvarez, Luis", ReportQuery.displayName(rows[1]))
        assertEquals("Sin Apellido", ReportQuery.displayName(rows[2]))
        assertEquals("Programada (incluye sin prioridad)", ReportQuery.priorityLabel(ClinicalPriority.DEFAULT.value).replace(ClinicalPriority.DEFAULT.value, "Programada"))
    }

    @Test
    fun csvYEscala() {
        val csv = ReportQuery.groupsCsv(
            listOf(ReportGroup("L70", "Acné; vulgar", 3, listOf(ReportBucket("F", "Femenino", 2)))),
            listOf(ReportSeries("F", "Femenino")),
            "Diagnóstico",
        )
        assertTrue(csv.startsWith("﻿"))
        val lines = csv.removePrefix("﻿").split("\r\n")
        assertTrue(lines[0].startsWith("Diagnóstico;Femenino;"))
        assertEquals("\"Acné; vulgar\";2;3", lines[1])
        assertEquals(10 to listOf(0, 5, 10), ReportQuery.niceScale(7, ticks = 2))
        assertEquals(1 to listOf(0, 1), ReportQuery.niceScale(0))
        assertEquals("Consultas por diagnóstico (cie-10) y sexo", ReportQuery.chartTitle("consultas", "diagnostico", "sexo"))
    }

    @Test
    fun contratoDeReportes() = runBlocking {
        val g = decodificar<GroupsReport>(
            """{"ok":true,"unit":"consultas","group_by":"diagnostico","then_by":null,"total":4,"patients":3,"scanned":10,"truncated":false,
            "series":[],"groups":[{"key":"L70","label":"Acné","count":4,"sub":[]}],
            "rows":[{"episode_id":"e1","patient_id":"p1","paciente":"Ana","fecha":"2026-11-01","prioridad":null}],"rows_total":1}""",
        )
        assertEquals(4, g.total)
        assertEquals("Acné", g.groups[0].label)
        assertEquals("Prioridad ${ClinicalPriority.DEFAULT.value}", ReportQuery.rowPriority(g.rows[0]))
        val p = decodificar<PatientsReport>("""{"ok":true,"total":1,"patients":1,"scanned":2,"truncated":true,"data":[{"patient_id":"p1","consultas":2}]}""")
        assertTrue(p.truncated)
        assertEquals(2, p.data[0].consultas)

        val s = ServidorFalso().apply {
            fijar("GET /api/bot/reportes/diagnosticos", Respuesta.Http(200, """{"ok":true,"data":[{"value":"L70","label":"Acné","count":4}]}"""))
            fijar("GET /api/bot/reportes", Respuesta.Http(403, """{"ok":false,"error":"Tu rol no puede leer consultas o pacientes de esta organización."}"""))
        }
        val api = s.api(Credenciales(AlmacenMemoria("t")))
        assertEquals("L70", api.reportDiagnoses()[0].value)
        val err = runCatching { api.reportGroups(listOf("mode" to "groups")) }.exceptionOrNull()
        assertTrue(err is ec.cepi.telemedicina.api.ApiError)
        assertEquals("Tu rol no puede leer consultas o pacientes de esta organización.", (err as ec.cepi.telemedicina.api.ApiError).mensaje)
    }
}
