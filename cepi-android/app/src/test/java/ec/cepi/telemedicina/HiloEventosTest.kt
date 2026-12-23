package ec.cepi.telemedicina

import ec.cepi.telemedicina.api.HiloRespuesta
import ec.cepi.telemedicina.api.Presencia
import ec.cepi.telemedicina.api.jsonCepi
import ec.cepi.telemedicina.chat.Episodios
import ec.cepi.telemedicina.chat.firmaEvento
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * `GET /api/patient-thread?events=1` y `GET /api/presence` (PAPER §46), con cuerpos del stack
 * local. Los mismos que `HiloEventosTests.swift`.
 */
class HiloEventosTest {
    private val hilo = """
        {"ok":true,"patient_id":"11000000-0000-0000-1000-000000000023","me":{"id":"00000007-0000-0000-0000-000000000001"},
         "messages":[
          {"role":"user","content":"nota inicial","author_id":"00000007-0000-0000-0000-000000000001","author_name":"Dr. Primario Demo",
           "self":true,"is_bot":false,"ts":"2026-12-20T08:00:00.000Z","episode_id":"f14f7745-94b6-426e-8d11-19cd3b343302"},
          {"kind":"evento","id":"evo:bb622e6f-c082-4d2a-a06c-2b958650ded7","type":"evolucion","ts":"2026-11-11T16:46:20.117Z",
           "author_id":"00000007-0000-0000-0000-000000000001","author_name":"Dr. Primario Demo","self":true,
           "episode_id":"f14f7745-94b6-426e-8d11-19cd3b343302","evolution_id":"bb622e6f-c082-4d2a-a06c-2b958650ded7",
           "title":"agregó una evolución (2026-11-05)","body":"",
           "fields":[{"label":"Hallazgos","value":"Lesiones casi resueltas"},{"label":"Diagnóstico","value":"L20.8 — Otras dermatitis atópicas"}],
           "link":{"section":"evolucion","episode_id":"f14f7745-94b6-426e-8d11-19cd3b343302","evolution_id":"bb622e6f-c082-4d2a-a06c-2b958650ded7"}},
          {"kind":"evento","id":"7c1b","type":"observacion","ts":"2026-12-23T13:01:05.958Z",
           "author_id":"00000007-0000-0000-0000-000000000003","author_name":"Dr. Derma Uno","self":false,
           "episode_id":"f14f7745-94b6-426e-8d11-19cd3b343302","evolution_id":"8ae5dc64-1fa0-456b-9280-5099a7fbbd6b",
           "title":"escribió una observación en la evolución del 2026-10-08","body":"Sugiero biopsia si no mejora en 4 semanas","fields":[],
           "link":{"section":"evolucion","episode_id":"f14f7745-94b6-426e-8d11-19cd3b343302","evolution_id":"8ae5dc64-1fa0-456b-9280-5099a7fbbd6b"}},
          {"role":"user","content":"de acuerdo","author_id":"00000007-0000-0000-0000-000000000003","author_name":"Dr. Derma Uno",
           "self":false,"is_bot":false,"ts":"2026-12-23T13:02:00.000Z","episode_id":"f14f7745-94b6-426e-8d11-19cd3b343302"}
         ],
         "participants":[
          {"id":"00000007-0000-0000-0000-000000000003","name":"Dr. Derma Uno","roles":["escribió una observación","escribió en el chat"],"last_at":"2026-12-23T13:02:00.000Z"},
          {"id":"00000007-0000-0000-0000-000000000001","name":"Dr. Primario Demo","roles":["escribió en el chat","agregó una evolución"],"last_at":"2026-12-20T08:00:00.000Z"}
         ]}
    """

    @Test
    fun eventosConEnlaceYParticipantes() {
        val r = jsonCepi.decodeFromString<HiloRespuesta>(hilo)
        assertEquals(4, r.mensajes.size)
        val evolucion = r.mensajes[1]
        assertTrue(evolucion.esEvento)
        assertEquals("evolucion", evolucion.tipo)
        assertEquals(2, evolucion.campos.size)
        assertEquals("evolucion", evolucion.enlace?.section)
        assertEquals("bb622e6f-c082-4d2a-a06c-2b958650ded7", evolucion.enlace?.evolucion)
        val observacion = r.mensajes[2]
        assertEquals("Sugiero biopsia si no mejora en 4 semanas", observacion.cuerpo)
        assertFalse(r.mensajes[0].esEvento)
        assertEquals(listOf("Dr. Derma Uno", "Dr. Primario Demo"), r.participantes.map { it.name })
        assertEquals("2026-12-23T13:02:00.000Z", r.participantes[0].ultimo)
    }

    @Test
    fun unEventoNoSeComeLaEtiquetaDelMensajeSiguiente() {
        val r = jsonCepi.decodeFromString<HiloRespuesta>(hilo)
        // El mensaje de derma1 va después de su propia observación: igual lleva su nombre.
        assertEquals("Dr. Derma Uno", Episodios.autor(r.mensajes, 3))
    }

    @Test
    fun eventoPropioSeFirmaConTu() {
        val r = jsonCepi.decodeFromString<HiloRespuesta>(hilo)
        assertEquals("Dr. Primario Demo (tú)", firmaEvento(r.mensajes[1]))
        assertEquals("Dr. Derma Uno", firmaEvento(r.mensajes[2]))
    }

    @Test
    fun presencia() {
        val p = jsonCepi.decodeFromString<Presencia>(
            """{"ok":true,"viewing":[{"id":"00000007-0000-0000-0000-000000000003","name":"Dr. Derma Uno"}],
                "online":[{"id":"00000007-0000-0000-0000-000000000003","name":"Dr. Derma Uno"},{"id":"00000007-0000-0000-0000-000000000001","name":"Dr. Primario Demo"}]}""",
        )
        assertEquals(listOf("Dr. Derma Uno"), p.viewing.map { it.name })
        assertEquals(2, p.online.size)
    }
}
