import SwiftUI

/// Lista de pacientes y, al elegir uno, su hilo. En iPhone es una pila; en iPad, lista y
/// detalle lado a lado. Equivale a ChatShell.vue + ChatList.vue.
struct PacientesView: View {
    @Environment(Sesion.self) private var sesion
    @Environment(\.scenePhase) private var fase
    @State private var modelo = PacientesModelo()
    @State private var seleccion: FilaPaciente.ID?
    @State private var seccion: PacienteView.Seccion = .chat
    /// La sección pedida desde el menú de la fila para el paciente que se está por abrir.
    @State private var seccionPedida: PacienteView.Seccion?
    @State private var busqueda = ""
    @State private var estadoElegido: EstadoFicha?
    /// El alcance (PAPER §39): al abrir la app, «Mis pacientes».
    @State private var scope: PatientScope = .mine
    /// «Sin leer» (PAPER §43.4): solo los pacientes con movimiento que no se vio.
    @State private var unreadOnly = false
    @State private var creando = false
    @State private var confirmarBorrado = false
    @State private var aBorrar: FilaPaciente?
    @State private var errorOrganizacion: String?
    @State private var showNotifications = false
    /// El paciente cuyo seguimiento está abierto (PAPER §38.7).
    @State private var followUp: FilaPaciente?

    var body: some View {
        NavigationSplitView {
            lista
                // En el iPad, la columna de la lista no baja de 340 pt: la fila necesita ese
                // ancho para el nombre, la cédula y la prioridad en una línea cada uno.
                .navigationSplitViewColumnWidth(min: 340, ideal: 380, max: 460)
        } detail: {
            if let id = seleccion, let fila = modelo.fila(id) {
                // `.id`: otro paciente es otro hilo, con su estado desde cero.
                PacienteView(fila: fila, seccion: $seccion, onListChanged: { await modelo.cargar(api: sesion.api) }) {
                    seleccion = nil
                }
                    .id(fila.id)
            } else {
                ContentUnavailableView(
                    "Elige un paciente",
                    systemImage: "person.text.rectangle",
                    description: Text("Su hilo y su ficha se abren aquí.")
                )
            }
        }
        // Recarga al volver a primer plano, al cambiar de organización y cada 20 s mientras
        // está visible: una derivación nueva sube con "revisar" sin tocar nada (ChatList.vue).
        .task(id: Recarga(activa: fase == .active, organizacion: sesion.usuario?.orgActiva)) {
            modelo.usarOrganizacion(sesion.usuario?.orgActiva)
            guard fase == .active else { return }
            while !Task.isCancelled {
                // Con el stream vivo (PAPER §43.2) los cambios llegan solos: el sondeo queda
                // de respaldo cada 60 s, por si se perdió un aviso.
                let recent = modelo.lastLoad.map { ContinuousClock.now - $0 < .seconds(60) } ?? false
                if !(sesion.live.isLive && recent) {
                    await modelo.cargar(api: sesion.api)
                }
                try? await Task.sleep(for: .seconds(20))
            }
        }
        // Lo que otros cambian llega en vivo y relee la lista (PAPER §43.2).
        .task(id: Recarga(activa: fase == .active, organizacion: sesion.usuario?.orgActiva)) {
            guard fase == .active else { return }
            await modelo.listen(api: sesion.api, live: sesion.live)
        }
        // El paciente abierto es de la org anterior: se cierra al cambiar.
        .onChange(of: sesion.usuario?.orgActiva) { seleccion = nil }
        // Otro paciente abre en el chat, salvo que el menú de la fila haya pedido otra sección.
        .onChange(of: seleccion) {
            seccion = seccionPedida ?? .chat
            seccionPedida = nil
            // Abrir un paciente lo marca visto (PAPER §43.4).
            modelo.open(seleccion, api: sesion.api)
        }
        // Sin nada por leer, el filtro «Sin leer» se suelta solo.
        .onChange(of: modelo.unreadCount(scope: scope)) { _, count in
            if count == 0 { unreadOnly = false }
        }
        .eliminarCuenta(confirmar: $confirmarBorrado)
        .alert("¿Archivar a \(aBorrar?.nombre ?? "")?", isPresented: Binding(
            get: { aBorrar != nil },
            set: { if !$0 { aBorrar = nil } }
        )) {
            Button("Archivar", role: .destructive) {
                if let fila = aBorrar { Task { await borrar(fila) } }
            }
            Button("Cancelar", role: .cancel) {}
        } message: {
            Text("El paciente deja de aparecer en las listas. Su historia clínica se conserva, y si se lo crea de nuevo con la misma cédula vuelve con lo que tenía.")
        }
        .alert("No se pudo cambiar de organización", isPresented: Binding(
            get: { errorOrganizacion != nil },
            set: { if !$0 { errorOrganizacion = nil } }
        )) {
            Button("Aceptar", role: .cancel) {}
        } message: {
            Text(errorOrganizacion ?? "")
        }
        .sheet(item: $followUp) { fila in
            FollowUpSheet(nombre: fila.nombre, asignacion: modelo.asignaciones[fila.id]) {
                followUp = nil
                abrir(fila, en: .chat)
            }
        }
        .sheet(isPresented: $showNotifications) {
            NotificationSettingsView()
                .environment(sesion)
        }
        .sheet(isPresented: $creando) {
            NuevoPacienteView { registro in
                modelo.insertar(registro)
                seleccion = registro.id
                await modelo.cargar(api: sesion.api)
            }
        }
        #if DEBUG
        // Solo Debug: `CEPI_DEV_PACIENTE=<id>` abre ese hilo al entrar, para probar en el
        // simulador sin tocar la pantalla (como el ingreso automático del login).
        .onAppear {
            if seleccion == nil { seleccion = ProcessInfo.processInfo.environment["CEPI_DEV_PACIENTE"] }
        }
        #endif
    }

    private var lista: some View {
        let filas = modelo.filtradas(por: busqueda, estado: estadoElegido, scope: scope, unreadOnly: unreadOnly)
        let scopeCounts = modelo.conteoPorAlcance()
        return List(filas, selection: $seleccion) { fila in
            PacienteFila(
                fila: fila,
                revision: modelo.revision[fila.id],
                asignacion: modelo.asignaciones[fila.id],
                estado: modelo.estado(fila.id),
                newCount: modelo.newCount(fila.id),
                puedeArchivar: puedeBorrarPacientes
            ) { accion in elegir(accion, fila) }
            // Archivar un paciente es de supermédico (D-Aux-23). Quien no puede, no lo ve: es
            // la excepción por permisos de la regla de no ocultar botones.
            .swipeActions(edge: .trailing) {
                if puedeBorrarPacientes {
                    Button("Archivar", systemImage: "archivebox") { aBorrar = fila }
                        .tint(.orange)
                }
            }
        }
        .overlay {
            if sesion.cambiandoOrganizacion {
                ProgressView("Cambiando de organización…")
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(.background.opacity(0.85))
            } else if !modelo.cargado {
                if let error = modelo.error {
                    ContentUnavailableView {
                        Label("No se pudo cargar la lista", systemImage: "exclamationmark.triangle")
                    } description: {
                        Text(error)
                    } actions: {
                        Button("Reintentar") { Task { await modelo.cargar(api: sesion.api) } }
                    }
                } else {
                    ProgressView("Cargando pacientes…")
                }
            } else if filas.isEmpty {
                if scope == .mine, busqueda.isEmpty, (scopeCounts[.mine] ?? 0) == 0, !modelo.filas.isEmpty {
                    // PAPER §39: sin pacientes míos, «Mis pacientes · 0» sigue elegible.
                    ContentUnavailableView(
                        "Sin pacientes a tu cargo",
                        systemImage: "person.crop.circle.badge.questionmark",
                        description: Text("Todavía no tienes pacientes a tu cargo. Mira «Todos».")
                    )
                } else if unreadOnly, busqueda.isEmpty {
                    ContentUnavailableView(
                        "Nada sin leer",
                        systemImage: "checkmark.circle",
                        description: Text("Ya viste todo lo que otros movieron.")
                    )
                } else if let estado = estadoElegido, busqueda.isEmpty {
                    ContentUnavailableView(
                        "Ningún paciente en «\(estado.etiqueta)»",
                        systemImage: "line.3.horizontal.decrease.circle",
                        description: Text("Elige otro estado o «Cualquier estado».")
                    )
                } else if busqueda.isEmpty, !modelo.filas.isEmpty {
                    // Todos los que hay están de alta desde antes de hoy (PAPER §35).
                    ContentUnavailableView(
                        "Ningún paciente activo",
                        systemImage: "person.2",
                        description: Text("Los dados de alta están en el filtro «Alta» o buscándolos.")
                    )
                } else if busqueda.isEmpty {
                    ContentUnavailableView(
                        "No hay pacientes",
                        systemImage: "person.2",
                        description: Text("Crea el primero con el botón de alta.")
                    )
                } else {
                    ContentUnavailableView.search(text: busqueda)
                }
            }
        }
        // Debajo del buscador: por eso el buscador va fijo arriba y no escondido al desplazar.
        .safeAreaInset(edge: .top, spacing: 0) {
            FiltroEstados(
                scope: $scope,
                elegido: $estadoElegido,
                unreadOnly: $unreadOnly,
                scopeCounts: scopeCounts,
                conteo: modelo.conteoPorEstado(scope: scope),
                unreadCount: modelo.unreadCount(scope: scope)
            )
            .disabled(!modelo.cargado)
        }
        .disabled(sesion.cambiandoOrganizacion)
        .searchable(
            text: $busqueda,
            placement: .navigationBarDrawer(displayMode: .always),
            prompt: "Buscar paciente o cédula"
        )
        .refreshable { await Task { await modelo.cargar(api: sesion.api) }.value }
        .navigationTitle("Pacientes")
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                MenuCuenta(
                    confirmarBorrado: $confirmarBorrado, errorOrganizacion: $errorOrganizacion,
                    showNotifications: $showNotifications
                )
            }
            ToolbarItem(placement: .primaryAction) {
                Button("Nuevo paciente", systemImage: "person.badge.plus") { creando = true }
            }
        }
    }
}

private extension PacientesView {
    /// El backend es quien manda; esto solo decide si se ofrece la acción.
    var puedeBorrarPacientes: Bool {
        let permisos = sesion.usuario?.permissions ?? []
        return permisos.contains("*:*:*:*")
            || permisos.contains("entity:\(CEPIAPI.definicionPaciente):record:delete")
    }

    func elegir(_ accion: PacienteFila.Accion, _ fila: FilaPaciente) {
        switch accion {
        case .chat: abrir(fila, en: .chat)
        case .ficha: abrir(fila, en: .ficha)
        case .imagenes: abrir(fila, en: .imagenes)
        case .copiarCedula: UIPasteboard.general.string = fila.cedula
        case .archivar: aBorrar = fila
        case .seguimiento: followUp = fila
        }
    }

    func abrir(_ fila: FilaPaciente, en destino: PacienteView.Seccion) {
        if seleccion == fila.id {
            seccion = destino
        } else {
            seccionPedida = destino
            seleccion = fila.id
        }
    }

    func borrar(_ fila: FilaPaciente) async {
        aBorrar = nil
        if seleccion == fila.id { seleccion = nil }
        do {
            try await sesion.api.eliminarPaciente(fila.id)
            await modelo.cargar(api: sesion.api)
        } catch {
            modelo.mostrarError("No se pudo archivar a \(fila.nombre): \(error.localizedDescription)")
        }
    }
}

/// Los filtros debajo del buscador, en dos filas independientes que se combinan (PAPER §39).
/// Fila 1, alcance: «Mis pacientes» o «Todos»; uno siempre está elegido. Fila 2, los estados de
/// la ficha: cada botón lleva su LED y cuántos pacientes hay dentro del alcance; es también la
/// leyenda de los colores. Un estado sin pacientes se ve gris, no se esconde (nunca ocultes un
/// botón). Tocar el estado elegido lo suelta.
private struct FiltroEstados: View {
    @Binding var scope: PatientScope
    @Binding var elegido: EstadoFicha?
    @Binding var unreadOnly: Bool
    let scopeCounts: [PatientScope: Int]
    /// Por estado, dentro del alcance elegido.
    let conteo: [EstadoFicha: Int]
    /// Pacientes del alcance con movimiento sin leer (PAPER §43.4).
    let unreadCount: Int

    var body: some View {
        VStack(spacing: 0) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    boton("Mis pacientes · \(scopeCounts[.mine] ?? 0)", led: nil, activo: scope == .mine, habilitado: true) {
                        scope = .mine
                    }
                    boton("Todos · \(scopeCounts[.all] ?? 0)", led: nil, activo: scope == .all, habilitado: true) {
                        scope = .all
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 8)
            }
            estados
        }
        .background(.bar)
    }

    private var estados: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                boton(
                    "Cualquier estado · \(conteo.values.reduce(0, +))", led: nil, activo: elegido == nil, habilitado: true
                ) {
                    elegido = nil
                }
                // Lo que otros movieron desde que lo abrí; se combina con el estado.
                boton(
                    "Sin leer · \(unreadCount)", led: nil, activo: unreadOnly,
                    habilitado: unreadCount > 0 || unreadOnly, punto: true
                ) {
                    unreadOnly.toggle()
                }
                .accessibilityHint(unreadCount > 0
                    ? "Ver solo los pacientes con movimiento que no viste"
                    : "Nada nuevo: ya viste todo lo que otros movieron")
                .accessibilityIdentifier("filtro.sinLeer")
                ForEach(EstadoFicha.allCases) { estado in
                    let cuantos = conteo[estado] ?? 0
                    boton(
                        "\(estado.etiqueta) · \(cuantos)",
                        led: estado,
                        activo: elegido == estado,
                        habilitado: cuantos > 0 || elegido == estado
                    ) {
                        elegido = elegido == estado ? nil : estado
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
        }
    }

    private func boton(
        _ titulo: String, led: EstadoFicha?, activo: Bool, habilitado: Bool, punto: Bool = false,
        accion: @escaping () -> Void
    ) -> some View {
        Button(action: accion) {
            HStack(spacing: 6) {
                if let led { LedEstado(estado: led, tamano: 10) }
                if punto { Circle().fill(Marca.unread).frame(width: 8, height: 8) }
                Text(titulo)
                    .font(.subheadline.weight(.medium))
                    .lineLimit(1)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
            .foregroundStyle(activo ? Color.white : Color.primary)
            .background(
                activo ? AnyShapeStyle(Marca.acento) : AnyShapeStyle(HierarchicalShapeStyle.quaternary),
                in: Capsule()
            )
        }
        .buttonStyle(.plain)
        .disabled(!habilitado)
        .opacity(habilitado ? 1 : 0.45)
        .accessibilityAddTraits(activo ? .isSelected : [])
    }
}

private struct Recarga: Equatable {
    let activa: Bool
    let organizacion: String?
}
