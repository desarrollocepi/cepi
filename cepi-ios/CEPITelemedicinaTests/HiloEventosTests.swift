import Foundation
import Testing
@testable import CEPITelemedicina

/// `GET /api/patient-thread?events=1` y `GET /api/presence` (PAPER §46), con cuerpos del stack
/// local. Los mismos que `HiloEventosTest.kt`.
struct HiloEventosTests {
    private func decodificar<T: Decodable>(_ tipo: T.Type, _ json: String) throws -> T {
        try JSONDecoder().decode(tipo, from: Data(json.utf8))
    }

    private let hilo = """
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

    @Test func eventoPropioSeFirmaConTu() throws {
        let r = try decodificar(HiloRespuesta.self, hilo)
        #expect(TarjetaEvento.firma(r.mensajes[1]) == "Dr. Primario Demo (tú)")
        #expect(TarjetaEvento.firma(r.mensajes[2]) == "Dr. Derma Uno")
    }

    @Test func eventosConEnlaceYParticipantes() throws {
        let r = try decodificar(HiloRespuesta.self, hilo)
        #expect(r.mensajes.count == 4)
        let evolucion = r.mensajes[1]
        #expect(evolucion.esEvento)
        #expect(evolucion.tipo == "evolucion")
        #expect(evolucion.campos.count == 2)
        #expect(evolucion.enlace?.section == "evolucion")
        #expect(evolucion.enlace?.evolucion == "bb622e6f-c082-4d2a-a06c-2b958650ded7")
        #expect(r.mensajes[2].cuerpo == "Sugiero biopsia si no mejora en 4 semanas")
        #expect(!r.mensajes[0].esEvento)
        #expect(r.participantes.map(\.name) == ["Dr. Derma Uno", "Dr. Primario Demo"])
        #expect(r.participantes[0].ultimo == "2026-12-23T13:02:00.000Z")
    }

    @Test func unEventoNoSeComeLaEtiquetaDelMensajeSiguiente() throws {
        let r = try decodificar(HiloRespuesta.self, hilo)
        #expect(Episodios.autor(en: r.mensajes, indice: 3) == "Dr. Derma Uno")
    }

    @Test func presenciaYOrdenDeParticipantes() throws {
        let p = try decodificar(Presencia.self, """
        {"ok":true,"viewing":[{"id":"00000007-0000-0000-0000-000000000003","name":"Dr. Derma Uno"}],
                "online":[{"id":"00000007-0000-0000-0000-000000000003","name":"Dr. Derma Uno"},{"id":"00000007-0000-0000-0000-000000000001","name":"Dr. Primario Demo"}]}
        """)
        #expect(p.viewing.map(\.name) == ["Dr. Derma Uno"])
        #expect(p.online.count == 2)
        // Quien lo tiene abierto va primero; quien solo mira sin haber participado también sale.
        let solo = Presencia(viewing: [PersonaPresente(id: "x", name: "Dra. Nueva")], online: [PersonaPresente(id: "x", name: "Dra. Nueva")])
        let r = try decodificar(HiloRespuesta.self, hilo)
        #expect(FranjaParticipantes.ordenados(r.participantes, solo).map(\.name) == ["Dra. Nueva", "Dr. Derma Uno", "Dr. Primario Demo"])
    }
}
