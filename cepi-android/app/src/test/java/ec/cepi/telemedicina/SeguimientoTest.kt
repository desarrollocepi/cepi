package ec.cepi.telemedicina

import ec.cepi.telemedicina.api.Asignaciones
import ec.cepi.telemedicina.api.jsonCepi
import ec.cepi.telemedicina.pacientes.followUpOrigin
import ec.cepi.telemedicina.pacientes.followUpWhen
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZoneId

/** Quién revisó y quién dejó el estado (PAPER §38.7): mismo JSON que el test de iOS. */
class SeguimientoTest {
    private val json = """
        {"ok":true,"assignments":{"p1":{"assignee_name":"Dr. Mora","estado":"respondida",
         "revisores":[{"id":"u3","name":"Dra. Tres","at":"2026-12-16T17:40:00.123Z"},{"id":"u2","name":"Dr. Dos","at":"2026-12-15T10:00:00Z"}],
         "estado_por":{"id":"u1","name":"Dra. Uno","at":"2026-12-14T09:00:00.000Z"}},
         "p2":{"estado":"en_curso","revisores":[],"estado_por":null},
         "p3":{"estado":"en_curso"}}}
    """.trimIndent()

    @Test
    fun decodificaRevisoresYEstadoPor() {
        val a = jsonCepi.decodeFromString(Asignaciones.serializer(), json).porPaciente
        assertEquals(listOf("Dra. Tres", "Dr. Dos"), a["p1"]!!.reviewers.map { it.name })
        assertEquals("Dra. Uno", a["p1"]!!.statusBy?.name)
        assertTrue(a["p2"]!!.reviewers.isEmpty())
        assertNull(a["p2"]!!.statusBy)
        // Servidor anterior, sin los campos: vacío, no error.
        assertTrue(a["p3"]!!.reviewers.isEmpty())
    }

    @Test
    fun fechaLegibleEnLaZonaDelDispositivo() {
        val gye = ZoneId.of("America/Guayaquil")
        assertEquals("16 dic, 12:40", followUpWhen("2026-12-16T17:40:00.123Z", gye)?.replace(".", ""))
        assertNull(followUpWhen("no es fecha", gye))
        assertNull(followUpWhen(null, gye))
        assertEquals("La tomó", followUpOrigin("responsable"))
    }
}
