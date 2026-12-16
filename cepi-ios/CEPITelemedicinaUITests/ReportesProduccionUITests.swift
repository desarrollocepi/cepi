import XCTest

/// Reportes contra PRODUCCIÓN con la cuenta demo del revisor (solo la sandbox): elegir un
/// diagnóstico, buscar y abrir al paciente desde una consulta del resultado y desde el
/// Listado (PAPER §41.3, §41.4). Solo lee. Deja capturas como adjuntos del test.
///
/// Misma cuenta que la prueba de humo (`TEST_RUNNER_CEPI_HUMO_EMAIL`,
/// `TEST_RUNNER_CEPI_HUMO_PASSWORD`) y el diagnóstico a buscar en
/// `TEST_RUNNER_CEPI_HUMO_DIAGNOSTICO` (por defecto «Cefalea», que la sandbox tiene). Sin
/// cuenta se salta.
final class ReportesProduccionUITests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    @MainActor
    func testDiagnosticoLlevaAlPaciente() throws {
        let entorno = ProcessInfo.processInfo.environment
        guard let email = entorno["CEPI_HUMO_EMAIL"], let clave = entorno["CEPI_HUMO_PASSWORD"],
              !email.isEmpty, !clave.isEmpty else {
            throw XCTSkip("Sin la cuenta demo en el entorno")
        }
        let diagnostico = entorno["CEPI_HUMO_DIAGNOSTICO"].flatMap { $0.isEmpty ? nil : $0 } ?? "Cefalea"
        let app = XCUIApplication()
        app.launchEnvironment = ["CEPI_DEV_EMAIL": email, "CEPI_DEV_PASSWORD": clave]
        app.launch()
        StackLocal.descartarGuardarContrasena(en: app)
        StackLocal.aceptarTerminosSiAparecen(en: app)
        // En iPad vertical la lista de pacientes queda en la barra lateral: se espera la pestaña.
        let pestana = app.buttons["Reportes"].firstMatch
        XCTAssertTrue(pestana.waitForExistence(timeout: 60), "No entró a la app")

        // Reportes, y el diagnóstico elegido en su selector.
        pestana.tap()
        let buscar = app.buttons["reportes.buscar"]
        // En iPhone Buscar queda debajo de los filtros: se espera la barra de Reportes.
        let barra = app.navigationBars["📊 Reportes"]
        XCTAssertTrue(barra.waitForExistence(timeout: 30), "No abrió Reportes")
        captura(app, "1 reportes")
        let selector = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "Diagnósticos")).firstMatch
        XCTAssertTrue(selector.waitForExistence(timeout: 20), "No está el selector de diagnósticos")
        selector.tap()
        let campo = app.searchFields.firstMatch
        XCTAssertTrue(campo.waitForExistence(timeout: 20), "No abrió el buscador de diagnósticos")
        StackLocal.escribir(campo, diagnostico)
        let opcion = app.buttons.containing(NSPredicate(format: "label CONTAINS[c] %@", diagnostico)).firstMatch
        XCTAssertTrue(opcion.waitForExistence(timeout: 30), "El selector no ofrece «\(diagnostico)»")
        opcion.tap()
        captura(app, "2 diagnostico elegido")
        // Con el buscador activo no hay botón de volver: primero «Cancelar».
        for _ in 0..<3 where !barra.exists {
            let atras = app.navigationBars.buttons["📊 Reportes"]
            // «Cancelar» en iOS 26, «Cerrar» en iOS 27.
            for etiqueta in ["Cancelar", "Cerrar"] where app.navigationBars.buttons[etiqueta].exists {
                app.navigationBars.buttons[etiqueta].tap()
            }
            if atras.waitForExistence(timeout: 10) { atras.tap() }
            _ = barra.waitForExistence(timeout: 5)
        }

        // Buscar está fijo abajo y lleva al resultado; «Ver las consultas» baja a la lista.
        // Sin deslizar a mano: es lo que el Dr. Palacios no encontró (obs. del 15/12).
        XCTAssertTrue(barra.waitForExistence(timeout: 20), "No volvió a Reportes")
        XCTAssertTrue(buscar.waitForExistence(timeout: 10) && buscar.isHittable, "Buscar no está a la vista")
        buscar.tap()
        let irConsultas = app.buttons["reportes.ir-consultas"]
        XCTAssertTrue(esperarVisible(irConsultas, 60), "Buscar no llevó al resultado")
        irConsultas.tap()
        let consulta = app.buttons.matching(identifier: "reportes.consulta").firstMatch
        XCTAssertTrue(esperarVisible(consulta, 20), "«Ver las consultas» no llevó a la lista de «\(diagnostico)»")
        captura(app, "3 consultas del resultado")
        consulta.tap()
        XCTAssertTrue(app.buttons["Acciones"].waitForExistence(timeout: 60), "Tocar la consulta no abrió al paciente")
        RunLoop.current.run(until: .now.addingTimeInterval(3))
        captura(app, "4 paciente desde la consulta")
        volver(app)

        // Listado de pacientes con el mismo filtro.
        let listado = app.buttons["Listado de pacientes"].firstMatch
        bajarHasta(app, listado, "No está la pestaña «Listado de pacientes»", hacia: .abajo)
        listado.tap()
        XCTAssertTrue(buscar.isHittable, "Buscar no está a la vista en el Listado")
        buscar.tap()
        let paciente = app.buttons.matching(identifier: "reportes.paciente").firstMatch
        XCTAssertTrue(esperarVisible(paciente, 60), "Buscar no llevó al Listado de pacientes con «\(diagnostico)»")
        captura(app, "5 listado")
        paciente.tap()
        XCTAssertTrue(app.buttons["Acciones"].waitForExistence(timeout: 60), "Tocar el paciente del Listado no lo abrió")
        RunLoop.current.run(until: .now.addingTimeInterval(3))
        captura(app, "6 paciente desde el listado")
    }

    private enum Sentido { case arriba, abajo }

    /// Desliza hasta que el elemento se pueda tocar. `.arriba` baja por la pantalla (desliza
    /// hacia arriba); `.abajo` vuelve al principio.
    @MainActor
    private func bajarHasta(_ app: XCUIApplication, _ elemento: XCUIElement, _ motivo: String, hacia: Sentido = .arriba) {
        let limite = Date.now.addingTimeInterval(90)
        while !(elemento.exists && elemento.isHittable) {
            guard Date.now < limite else { return XCTFail(motivo) }
            if hacia == .arriba { app.swipeUp() } else { app.swipeDown() }
        }
    }

    /// Espera a que el elemento exista y se pueda tocar, sin deslizar.
    @MainActor
    private func esperarVisible(_ elemento: XCUIElement, _ segundos: TimeInterval) -> Bool {
        let limite = Date.now.addingTimeInterval(segundos)
        while Date.now < limite {
            if elemento.exists && elemento.isHittable { return true }
            RunLoop.current.run(until: .now.addingTimeInterval(0.5))
        }
        return false
    }

    /// El botón de volver de la barra de navegación visible.
    @MainActor
    private func volver(_ app: XCUIApplication) {
        let atras = app.navigationBars.buttons.element(boundBy: 0)
        XCTAssertTrue(atras.waitForExistence(timeout: 20), "No hay botón para volver")
        atras.tap()
    }

    @MainActor
    private func captura(_ app: XCUIApplication, _ nombre: String) {
        let adjunto = XCTAttachment(screenshot: app.screenshot())
        adjunto.name = nombre
        adjunto.lifetime = .keepAlways
        add(adjunto)
    }
}
