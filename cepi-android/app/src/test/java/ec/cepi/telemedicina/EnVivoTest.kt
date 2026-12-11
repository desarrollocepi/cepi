package ec.cepi.telemedicina

import ec.cepi.telemedicina.ServidorFalso.Respuesta
import ec.cepi.telemedicina.api.CepiApi
import ec.cepi.telemedicina.api.Concordance
import ec.cepi.telemedicina.api.Credenciales
import ec.cepi.telemedicina.api.Debouncer
import ec.cepi.telemedicina.api.FilaEvolucion
import ec.cepi.telemedicina.api.GroupsReport
import ec.cepi.telemedicina.api.LiveChange
import ec.cepi.telemedicina.api.LiveStream
import ec.cepi.telemedicina.api.NotificationEvent
import ec.cepi.telemedicina.api.NotificationScope
import ec.cepi.telemedicina.api.NotificationSettings
import ec.cepi.telemedicina.api.Recordatorio
import ec.cepi.telemedicina.api.Registro
import ec.cepi.telemedicina.api.SseMessage
import ec.cepi.telemedicina.api.SseParser
import ec.cepi.telemedicina.api.UnreadCounts
import ec.cepi.telemedicina.api.jsonCepi
import ec.cepi.telemedicina.ficha.ConsultationClose
import ec.cepi.telemedicina.ficha.DualDiagnosis
import ec.cepi.telemedicina.ficha.FullFichaLogic
import ec.cepi.telemedicina.notificaciones.NotificationSettingsModel
import ec.cepi.telemedicina.pacientes.FilaPaciente
import ec.cepi.telemedicina.pacientes.PacientesModelo
import ec.cepi.telemedicina.pacientes.PatientScope
import ec.cepi.telemedicina.pacientes.EstadoFicha
import ec.cepi.telemedicina.api.Asignacion
import ec.cepi.telemedicina.api.PendienteRevision
import ec.cepi.telemedicina.reportes.ReportQuery
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.take
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonPrimitive
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okio.Buffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.atomic.AtomicInteger

/**
 * PAPER §43 en Android: el stream en vivo (§43.2), los no leídos (§43.4), «Cerrar» (§43.5), la
 * configuración de avisos (§43.3) y el Dg del primario y del especialista (§43.6). Los JSON son
 * los que manda el backend real (`eventsRouter.ts`, `readsRouter.ts`, `notificationsRouter.ts`,
 * `reportes.ts`, `patientEvolutionRouter.ts`).
 */
class EnVivoTest {

    // ── SSE ──

    @Test
    fun elParserArmaHelloYChangeEIgnoraPingYRetry() {
        val parser = SseParser()
        val out = mutableListOf<SseMessage>()
        val stream = "retry: 3000\n" +
            "event: hello\ndata: {\"user_id\":\"u1\",\"org_id\":\"o1\"}\n\n" +
            ": ping\n\n" +
            "event: change\r\ndata: {\"k\":\"entity\",\"op\":\"UPDATE\",\"id\":\"ep1\"}\r\n\r\n" +
            "data: linea1\ndata: linea2\n\n"
        stream.split("\n").forEach { line -> parser.feed(line)?.let(out::add) }
        assertEquals(3, out.size)
        assertEquals("hello", out[0].event)
        assertEquals("""{"user_id":"u1","org_id":"o1"}""", out[0].data)
        assertEquals("change", out[1].event)
        assertEquals("""{"k":"entity","op":"UPDATE","id":"ep1"}""", out[1].data)
        assertEquals("message", out[2].event)
        assertEquals("linea1\nlinea2", out[2].data)
    }

    @Test
    fun leerElCuerpoHastaQueSeCierra() {
        val body = Buffer().writeUtf8("event: hello\ndata: {}\n\nevent: change\ndata: {\"k\":\"x\"}\n\n")
        val events = mutableListOf<String>()
        LiveStream.read(body) { events += it.event }
        assertEquals(listOf("hello", "change"), events)
    }

    @Test
    fun unAvisoRealSeDecodifica() {
        val ev = jsonCepi.decodeFromString(
            LiveChange.serializer(),
            """{"k":"entity","op":"UPDATE","id":"ep1","def":"12000000-0000-0000-0000-000000000000","org":"o1","e":null,"parent":"p1","refs":["u9","p1"],"extra":1}""",
        )
        assertEquals("entity", ev.k)
        assertEquals("ep1", ev.id)
        assertEquals("p1", ev.parent)
        assertEquals(listOf("u9", "p1"), ev.refs)
    }

    @Test
    fun touchesPorIdAnclaPadreYRefs() {
        val ids = listOf("p1", null, "ep1", "")
        assertTrue(LiveChange(id = "ep1").touches(ids))
        assertTrue(LiveChange(id = "chat9", e = "p1").touches(ids))
        assertTrue(LiveChange(id = "x", parent = "ep1").touches(ids))
        assertTrue(LiveChange(id = "x", refs = listOf("zz", "p1")).touches(ids))
        assertFalse(LiveChange(id = "otro", parent = "otro2", refs = listOf("z")).touches(ids))
        // Sin ids no toca nada, salvo el resync, que toca todo.
        assertFalse(LiveChange(id = "ep1").touches(emptyList()))
        assertTrue(LiveChange.RESYNC.touches(emptyList()))
        assertTrue(LiveChange.RESYNC.isResync)
    }

    @Test
    fun elStreamEmiteLosCambiosYTrasReconectarPideReleer() = runBlocking {
        val servidor = ServidorFalso()
        servidor.fijar(
            "GET /api/events",
            Respuesta.Http(200, "retry: 3000\nevent: hello\ndata: {\"user_id\":\"u1\"}\n\nevent: change\ndata: {\"k\":\"entity\",\"id\":\"ep1\"}\n\n"),
            // Al reconectar (tras ~1 s): otro hello, que debe emitir el resync.
            Respuesta.Http(200, "event: hello\ndata: {\"user_id\":\"u1\"}\n\n"),
        )
        val http = OkHttpClient.Builder().addInterceptor(servidor).build()
        val live = LiveStream("https://prueba.local".toHttpUrl(), Credenciales(AlmacenMemoria("tok")), http)
        val scope = CoroutineScope(Dispatchers.Default)
        val collected = mutableListOf<LiveChange>()
        val collector = scope.launch { live.changes.take(2).toList(collected) }
        delay(50)   // el colector ya escucha antes de abrir el stream
        val runner = scope.launch { live.run() }
        withTimeout(10_000) { collector.join() }
        runner.cancel()
        runner.join()
        assertEquals("ep1", collected[0].id)
        assertTrue(collected[1].isResync)
        assertEquals("u1", live.userId)
        assertFalse(live.connected)
        assertTrue(servidor.pedidos.count { it == "GET /api/events" } >= 2)
    }

    @Test
    fun elStreamMandaElTokenYPideEventStream() = runBlocking {
        val headers = mutableListOf<String>()
        val http = OkHttpClient.Builder()
            .addInterceptor { chain ->
                synchronized(headers) {
                    headers += chain.request().header("Authorization").orEmpty()
                    headers += chain.request().header("Accept").orEmpty()
                }
                chain.proceed(chain.request())
            }
            .addInterceptor(ServidorFalso().apply { fijar("GET /api/events", Respuesta.Http(200, "event: hello\ndata: {}\n\n")) })
            .build()
        val live = LiveStream("https://prueba.local".toHttpUrl(), Credenciales(AlmacenMemoria("tok")), http)
        val runner = CoroutineScope(Dispatchers.Default).launch { live.run() }
        withTimeout(5_000) { while (synchronized(headers) { headers.isEmpty() }) delay(10) }
        runner.cancel()
        assertEquals(listOf("Bearer tok", "text/event-stream"), synchronized(headers) { headers.take(2) })
    }

    @Test
    fun elDebouncerAgrupaRafagasYNoEsperaParaSiempre() = runBlocking {
        val runs = AtomicInteger(0)
        val d = Debouncer(this, waitMs = 100, maxWaitMs = 1000) { runs.incrementAndGet() }
        repeat(5) { d.trigger(); delay(20) }
        delay(250)
        assertEquals(1, runs.get())   // una ráfaga = una relectura

        // Avisos seguidos más allá de maxWait: igual corre sin esperar silencio.
        val runs2 = AtomicInteger(0)
        val d2 = Debouncer(this, waitMs = 100, maxWaitMs = 300) { runs2.incrementAndGet() }
        repeat(12) { d2.trigger(); delay(50) }
        assertTrue("corrió ${runs2.get()} veces", runs2.get() >= 1)
        d2.cancel()
        d.cancel()
    }

    // ── No leídos (§43.4) ──

    private fun fila(id: String) = FilaPaciente(Registro(id = id, data = mapOf("nombre" to JsonPrimitive(id))))

    @Test
    fun conteoSinLeerDecodificaYElCuerpoLlevaLosIds() {
        val r = jsonCepi.decodeFromString(UnreadCounts.serializer(), """{"ok":true,"counts":{"p1":3,"p2":1}}""")
        assertEquals(mapOf("p1" to 3, "p2" to 1), r.counts)
        assertEquals("""{"ids":["p1","p2"]}""", CepiApi.unreadBody(listOf("p1", "p2")).toString())
    }

    @Test
    fun loNoLeidoSubeDentroDeSuEstadoDespuesDeRevisar() {
        val filas = listOf("a", "b", "c", "d").map(::fila)
        val asignaciones = mapOf(
            "a" to Asignacion(estado = "en_curso"),
            "b" to Asignacion(estado = "en_curso"),
            "c" to Asignacion(estado = "en_curso"),
            "d" to Asignacion(estado = "respondida"),
        )
        val revision = mapOf("a" to PendienteRevision(1, null))
        val unread = mapOf("c" to 2, "d" to 0)
        // Respondida primero (orden de estados); dentro de En curso: revisar (a), no leído (c), resto (b).
        assertEquals(
            listOf("d", "a", "c", "b"),
            PacientesModelo.ordenar(filas, revision, asignaciones, unread).map { it.id },
        )
    }

    @Test
    fun soloSinLeerYConteoPorAlcance() {
        val filas = listOf("a", "b", "c").map(::fila)
        val unread = mapOf("a" to 1, "c" to 5)
        val mine = setOf("a", "b")
        assertEquals(2, PacientesModelo.countUnread(filas, mine, unread, PatientScope.All))
        assertEquals(1, PacientesModelo.countUnread(filas, mine, unread, PatientScope.Mine))
        val solo = PacientesModelo.filter(filas, emptyMap(), mine, "", null, PatientScope.All, "2026-12-11", unread, onlyUnread = true)
        assertEquals(listOf("a", "c"), solo.map { it.id })
        val todos = PacientesModelo.filter(filas, emptyMap(), mine, "", null, PatientScope.All, "2026-12-11", unread, onlyUnread = false)
        assertEquals(3, todos.size)
    }

    @Test
    fun laCargaTraeLosNoLeidosYAbrirApagaElNumero() = runBlocking {
        val servidor = ServidorFalso().apply {
            fijar("GET /api/review-queue", Respuesta.Http(200, """{"ok":true,"by_patient":{}}"""))
            fijar("GET /api/patient-assignments", Respuesta.Http(200, """{"ok":true,"assignments":{}}"""))
            fijar("GET /api/entities", Respuesta.Http(200, """{"ok":true,"data":[{"id":"p1","data":{"nombre":"Ana"}},{"id":"p2","data":{"nombre":"Beto"}}]}"""))
            fijar("POST /api/reads/unread", Respuesta.Http(200, """{"ok":true,"counts":{"p2":4}}"""))
        }
        val modelo = PacientesModelo()
        modelo.cargar(servidor.api(Credenciales(AlmacenMemoria("t"))))
        assertEquals(mapOf("p2" to 4), modelo.unread)
        assertEquals(listOf("p2", "p1"), modelo.filas.map { it.id })   // el no leído sube
        assertTrue(servidor.cuerpo("POST /api/reads/unread")!!.contains("\"p1\""))
        assertEquals(1, modelo.unreadCount())
        modelo.markSeenLocally("p2")
        assertEquals(0, modelo.unreadCount())
    }

    @Test
    fun siFallanLosNoLeidosLaListaIgualCarga() = runBlocking {
        val servidor = ServidorFalso().apply {
            fijar("GET /api/review-queue", Respuesta.Http(200, """{"ok":true,"by_patient":{}}"""))
            fijar("GET /api/patient-assignments", Respuesta.Http(200, """{"ok":true,"assignments":{}}"""))
            fijar("GET /api/entities", Respuesta.Http(200, """{"ok":true,"data":[{"id":"p1","data":{"nombre":"Ana"}}]}"""))
            fijar("POST /api/reads/unread", Respuesta.Http(500, """{"ok":false,"error":"x"}"""))
        }
        val modelo = PacientesModelo()
        modelo.cargar(servidor.api(Credenciales(AlmacenMemoria("t"))))
        assertTrue(modelo.cargado)
        assertNull(modelo.error)
        assertTrue(modelo.unread.isEmpty())
    }

    // ── Cerrar (§43.5) ──

    private fun episodio(estado: String) = Registro(id = "ep1", data = mapOf("estado" to JsonPrimitive(estado)))

    @Test
    fun cerrarSeDeshabilitaConSuMotivo() {
        assertEquals("Elige un paciente con una consulta abierta", ConsultationClose.disabledReason(null, true, null))
        assertEquals("Es una consulta anterior: solo se cierra la vigente", ConsultationClose.disabledReason("ep1", false, episodio("en_curso")))
        assertEquals("Cargando el estado de la consulta…", ConsultationClose.disabledReason("ep1", true, null))
        assertEquals("Esta consulta ya está cerrada", ConsultationClose.disabledReason("ep1", true, episodio("cerrado")))
        assertEquals("El paciente está de alta: la consulta ya terminó", ConsultationClose.disabledReason("ep1", true, episodio("alta")))
        // Respondida NO está cerrada: responder no archiva.
        assertNull(ConsultationClose.disabledReason("ep1", true, episodio("respondida")))
        assertNull(ConsultationClose.disabledReason("ep1", true, episodio("en_curso")))
    }

    @Test
    fun cerrarLlamaAlBotConElEpisodio() = runBlocking {
        val servidor = ServidorFalso().apply {
            fijar("POST /api/bot/episodio/cerrar", Respuesta.Http(200, """{"ok":true,"estado":"cerrado"}"""))
        }
        servidor.api(Credenciales(AlmacenMemoria("t"))).closeConsultation("ep1")
        assertEquals("""{"episode_id":"ep1"}""", servidor.cuerpo("POST /api/bot/episodio/cerrar"))
        assertEquals("""{"episode_id":"ep1"}""", CepiApi.closeConsultationBody("ep1").toString())
    }

    @Test
    fun laConsultaCerradaSaleDeLaListaSalvoConSuFiltroOBuscandola() {
        val filas = listOf("a", "b").map(::fila)
        val asignaciones = mapOf("a" to Asignacion(estado = "cerrado"), "b" to Asignacion(estado = "respondida"))
        fun ids(query: String, state: EstadoFicha?) =
            PacientesModelo.filter(filas, asignaciones, emptySet(), query, state, PatientScope.All, "2026-12-11").map { it.id }
        assertEquals(listOf("b"), ids("", null))
        assertEquals(listOf("a"), ids("", EstadoFicha.Cerrada))
        assertEquals(listOf("a"), ids("a", null))
        // Respondida sigue en la lista (responder no archiva).
        assertEquals(listOf("b"), ids("", EstadoFicha.Respondida))
    }

    // ── Avisos (§43.3) ──

    private val settingsJson = """
        {"ok":true,"org_id":"o1",
         "scopes":[{"scope":"mis_pacientes","label":"Mis pacientes"},{"scope":"toda_la_org","label":"Toda la organización"}],
         "events":[
           {"event":"derivacion_recibida","label":"Te derivan un caso","subscribable":true,"mandatory_reason":"Te llega siempre que te lo derivan.","always":false,"always_reason":null,"subscribed":false,"scope":null},
           {"event":"cirugia_programada","label":"Cirugía programada","subscribable":true,"mandatory_reason":"Tu permiso la vuelve obligatoria.","always":true,"always_reason":"Tu permiso la vuelve obligatoria.","subscribed":false,"scope":null},
           {"event":"prioridad_cambiada","label":"Cambia la prioridad","subscribable":true,"mandatory_reason":null,"always":false,"always_reason":null,"subscribed":true,"scope":"toda_la_org"}
         ]}
    """.trimIndent()

    @Test
    fun laConfiguracionRealSeDecodifica() {
        val s = jsonCepi.decodeFromString(NotificationSettings.serializer(), settingsJson)
        assertEquals("o1", s.orgId)
        assertEquals(3, s.events.size)
        assertEquals(listOf("mis_pacientes", "toda_la_org"), s.scopes.map { it.scope })
        assertTrue(s.events[1].always)
        assertEquals("toda_la_org", s.events[2].scope)
        assertEquals("mis_pacientes", NotificationSettingsModel.defaultScope(s.scopes))
        assertEquals("toda_la_org", NotificationSettingsModel.defaultScope(listOf(NotificationScope("toda_la_org"))))
    }

    @Test
    fun loObligatorioVaEncendidoYGrisConSuMotivo() {
        val always = NotificationEvent("c", always = true, alwaysReason = "Tu permiso la vuelve obligatoria.")
        assertEquals("🔒 Tu permiso la vuelve obligatoria.", NotificationSettingsModel.detail(always))
        assertEquals("Siempre", NotificationSettingsModel.switchLabel(always))
        assertFalse(NotificationSettingsModel.switchEnabled(always, saving = false))
        assertFalse(NotificationSettingsModel.scopeEnabled(always, saving = false))

        val off = NotificationEvent("p")
        assertEquals("Solo si te suscribes.", NotificationSettingsModel.detail(off))
        assertEquals("Suscribirme", NotificationSettingsModel.switchLabel(off))
        assertTrue(NotificationSettingsModel.switchEnabled(off, saving = false))
        assertFalse(NotificationSettingsModel.switchEnabled(off, saving = true))
        assertFalse(NotificationSettingsModel.scopeEnabled(off, saving = false))
        assertEquals("Suscríbete para elegir de quiénes te llega", NotificationSettingsModel.scopeHint(off))

        val on = off.copy(subscribed = true, scope = "mis_pacientes")
        assertEquals("Suscrito", NotificationSettingsModel.switchLabel(on))
        assertTrue(NotificationSettingsModel.scopeEnabled(on, saving = false))
        assertEquals("A este aviso no se puede suscribir", NotificationSettingsModel.switchHint(off.copy(subscribable = false)))
    }

    @Test
    fun suscribirseGuardaConElAlcancePorDefectoYCambiarloLoReemplaza() = runBlocking {
        val servidor = ServidorFalso().apply {
            fijar("GET /api/notifications/settings", Respuesta.Http(200, settingsJson))
            fijar("PUT /api/notifications/settings/derivacion_recibida", Respuesta.Http(200, """{"ok":true,"event":"derivacion_recibida","subscribed":true,"scope":"mis_pacientes"}"""))
            fijar("PUT /api/notifications/settings/prioridad_cambiada", Respuesta.Http(500, """{"ok":false,"error":"caído"}"""))
        }
        val model = NotificationSettingsModel(servidor.api(Credenciales(AlmacenMemoria("t"))))
        model.load()
        assertFalse(model.loading)
        model.toggle(model.events[0], true)
        assertEquals("""{"subscribed":true,"scope":"mis_pacientes"}""", servidor.cuerpo("PUT /api/notifications/settings/derivacion_recibida"))
        assertTrue(model.events[0].subscribed)
        assertEquals("mis_pacientes", model.events[0].scope)
        // Un fallo queda en su fila y no cambia el estado guardado.
        model.toggle(model.events[2], false)
        assertEquals("No se guardó: caído", model.failures["prioridad_cambiada"])
        assertTrue(model.events[2].subscribed)
        assertTrue(model.saving.isEmpty())
    }

    @Test
    fun sinOrgOConFalloLoDice() = runBlocking {
        val servidor = ServidorFalso().apply {
            fijar("GET /api/notifications/settings", Respuesta.Http(500, """{"ok":false,"error":"caído"}"""))
        }
        val model = NotificationSettingsModel(servidor.api(Credenciales(AlmacenMemoria("t"))))
        model.load()
        assertEquals("No se pudo leer la configuración: caído", model.error)
        assertEquals("""{"subscribed":false}""", CepiApi.subscriptionBody(false, null).toString())
    }

    @Test
    fun unAvisoPorEventoNoDiceDerivoYSentEsNueva() {
        val evento = jsonCepi.decodeFromString(
            Recordatorio.serializer(),
            """{"id":"r1","title":"Respondieron la interconsulta","status":"sent","created_by_name":"Dra. Gaby","event":"interconsulta_respondida"}""",
        )
        assertNull(evento.referredBy)
        assertEquals("nueva", evento.etiquetaEstado)
        val derivacion = jsonCepi.decodeFromString(Recordatorio.serializer(), """{"id":"r2","title":"Revisar","created_by_name":"Dr. P"}""")
        assertEquals("Dr. P", derivacion.referredBy)
    }

    // ── Dg primario / especialista (§43.6) ──

    @Test
    fun dgDobleEnEvolucionFichaYReportes() {
        val row = jsonCepi.decodeFromString(
            FilaEvolucion.serializer(),
            """{"episode_id":"e1","diagnostico":"L40.0","diagnostico_primario":"L20.9 Dermatitis","diagnostico_especialista":"L40.0 Psoriasis"}""",
        )
        assertEquals("Primario: L20.9 Dermatitis · Especialista: L40.0 Psoriasis", DualDiagnosis.short(row.diagnosticoPrimario, row.diagnosticoEspecialista))
        assertEquals("Primario: sin diagnóstico · Especialista: L40.0", DualDiagnosis.short(" ", "L40.0"))
        assertNull(DualDiagnosis.short(null, ""))
        assertEquals(
            "Dg del primario: A · Dg del especialista: sin diagnóstico",
            FullFichaLogic.dualDiagnosis(mapOf("diagnostico_primario" to JsonPrimitive("A"))),
        )
        assertNull(FullFichaLogic.dualDiagnosis(mapOf("recomendacion" to JsonPrimitive("x"))))
    }

    @Test
    fun asertividadDelPrimario() {
        val r = jsonCepi.decodeFromString(
            GroupsReport.serializer(),
            """{"ok":true,"total":3,"patients":2,"concordance":{"comparables":3,"coinciden":2},
               "rows":[{"episode_id":"e1","diagnostico":"L40.0","diagnostico_primario":"L20.9","diagnostico_especialista":"L40.0","medico":"Dra. Gaby"}]}""",
        )
        assertEquals(Concordance(3, 2), r.concordance)
        assertEquals("Asertividad del primario: 67 % (2 de 3)", DualDiagnosis.concordanceText(r.concordance))
        assertEquals("Asertividad del primario: sin consultas respondidas con los dos diagnósticos", DualDiagnosis.concordanceText(Concordance(0, 0)))
        assertEquals("Asertividad del primario: sin consultas respondidas con los dos diagnósticos", DualDiagnosis.concordanceText(null))
        val csv = ReportQuery.rowsCsv(r.rows)
        assertTrue(csv.lines().first().contains("CIE-10;Dg del primario;Dg del especialista;Médico"))
        assertTrue(csv.contains("L20.9;L40.0;Dra. Gaby"))
    }
}
