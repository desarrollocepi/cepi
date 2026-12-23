import PhotosUI
import SwiftUI

/// El chat del paciente: los mensajes de todos en la consulta activa y el composer. Es la
/// primera sección de `PacienteView`, que es quien abre el hilo, tiene el menú de acciones y el
/// navegador de episodios (cambiar de episodio ahí activa ese episodio en el chat, PAPER
/// §28.4.1). Equivale a IntakeChat.vue.
struct HiloView: View {
    let fila: FilaPaciente
    /// El modelo lo crea `PacienteView`: la ficha y las acciones trabajan sobre el mismo.
    let modelo: HiloModelo
    /// Un evento del hilo lleva a su consulta y a su sección (PAPER §46.2).
    var alEnlace: (EnlaceEvento) -> Void = { _ in }

    @Environment(Sesion.self) private var sesion
    @State private var borrador = ""
    @State private var fotoElegida: PhotosPickerItem?
    @State private var camaraAbierta = false
    @State private var imagenAbierta: ImagenAbierta?

    private static let fin = "fin-del-hilo"

    var body: some View {
        let episodios = modelo.episodios
        let indice = episodios.indice(de: modelo.pagina)
        let visibles = episodios.visibles(modelo.mensajes, indice: indice)
        // El episodio elegido en el navegador cuenta como actual aunque el bot no lo confirmó.
        let enLaActual = episodios.esActiva(indice: indice, activo: modelo.episodioALaVista)

        feed(visibles, enLaActual: enLaActual)
        .safeAreaInset(edge: .top) {
            if modelo.cargado {
                FranjaParticipantes(participantes: modelo.participantes, presencia: modelo.presencia, yoId: sesion.usuario?.id)
                    .background(.bar)
            }
        }
        // Presencia (PAPER §46.4): cada 30 s mientras el paciente está abierto; al salir, nil.
        .task(id: modelo.pacienteId) {
            while !Task.isCancelled {
                await modelo.anunciarPresencia(api: sesion.api, abierto: true)
                try? await Task.sleep(for: .seconds(30))
            }
        }
        .onDisappear {
            let api = sesion.api
            Task { await modelo.anunciarPresencia(api: api, abierto: false) }
        }
        .safeAreaInset(edge: .bottom) {
            if enLaActual {
                Composer(
                    texto: $borrador,
                    ocupado: modelo.ocupado,
                    subiendo: modelo.subiendo,
                    adjunto: modelo.adjunto,
                    fotoElegida: $fotoElegida,
                    alTomarFoto: { camaraAbierta = true },
                    alQuitarAdjunto: { modelo.quitarAdjunto() },
                    botQuiet: modelo.botQuiet,
                    alAlternarBot: {
                        modelo.botQuiet.toggle()
                        BotQuietPreference.set(modelo.botQuiet, userId: sesion.usuario?.id)
                    },
                    alEnviar: enviarBorrador
                )
            } else {
                HStack {
                    Label("Consulta anterior — solo lectura", systemImage: "eye")
                        .font(.footnote.weight(.medium))
                    Spacer()
                    Button("Volver a la actual") { modelo.volverALaActual() }
                        .buttonStyle(.bordered)
                        .controlSize(.small)
                }
                .padding(12)
                .background(Color.yellow.opacity(0.18))
            }
        }
        // La preferencia 🤖 es de cada usuario.
        .task(id: sesion.usuario?.id) { modelo.botQuiet = BotQuietPreference.isQuiet(userId: sesion.usuario?.id) }
        .onChange(of: fotoElegida) { _, item in
            guard let item else { return }
            fotoElegida = nil
            Task {
                guard let datos = try? await item.loadTransferable(type: Data.self),
                      let jpeg = await FotoClinica.jpeg(desde: datos) else {
                    modelo.error = "No se pudo leer la foto elegida."
                    return
                }
                await modelo.subir(jpeg, nombre: FotoClinica.nombreNuevo(), api: sesion.api)
            }
        }
        .fullScreenCover(isPresented: $camaraAbierta) {
            CamaraView { imagen in
                Task {
                    guard let datos = imagen.jpegData(compressionQuality: 0.95),
                          let jpeg = await FotoClinica.jpeg(desde: datos) else { return }
                    await modelo.subir(jpeg, nombre: FotoClinica.nombreNuevo(), api: sesion.api)
                }
            }
            .ignoresSafeArea()
        }
        .fullScreenCover(item: $imagenAbierta) { imagen in
            VisorImagen(id: imagen.id)
                .environment(sesion)
        }
    }

    private func feed(_ visibles: [MensajeHilo], enLaActual: Bool) -> some View {
        ScrollViewReader { proxy in
            ScrollView {
                // VStack y no LazyVStack: el lazy estima las alturas de lo que todavía no midió,
                // y "ir al final" quedaba corto, con el último mensaje fuera de la pantalla
                // (medido con un UI test). Una página es una sola consulta: pocos mensajes, y las
                // imágenes tienen tamaño fijo.
                VStack(alignment: .leading, spacing: 10) {
                    if !modelo.cargado && modelo.error == nil {
                        ProgressView("Cargando la información…")
                            .frame(maxWidth: .infinity)
                            .padding(.top, 40)
                    } else if visibles.isEmpty && !modelo.ocupado {
                        Text("Escribe o pega un texto con los datos del paciente y la IA los carga en la ficha. También puedes conversar normalmente; antes de guardar se pide confirmación.")
                            .font(.callout)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                            .frame(maxWidth: .infinity)
                            .padding(.top, 40)
                    }
                    ForEach(visibles.indices, id: \.self) { indice in
                        if visibles[indice].esEvento {
                            TarjetaEvento(evento: visibles[indice], alEnlace: alEnlace)
                        } else {
                            BurbujaMensaje(
                                mensaje: visibles[indice],
                                autor: Episodios.autor(en: visibles, indice: indice)
                            ) { id in
                                imagenAbierta = ImagenAbierta(id: id)
                            }
                        }
                    }
                    if modelo.ocupado && modelo.cargado {
                        Text("escribiendo…")
                            .italic()
                            .foregroundStyle(.secondary)
                    }
                    if !modelo.respuestasRapidas.isEmpty && !modelo.ocupado {
                        botonesDeRespuesta
                    }
                    if let pendiente = modelo.pendiente {
                        tarjetaPendiente(pendiente)
                    }
                    if let error = modelo.error {
                        Text(error)
                            .font(.footnote)
                            .foregroundStyle(.red)
                    }
                    Color.clear
                        .frame(height: 1)
                        .id(Self.fin)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
            }
            .pegadoAlFinal()
            .scrollDismissesKeyboard(.interactively)
            .refreshable { await Task { await modelo.releer(api: sesion.api) }.value }
            .onChange(of: modelo.mensajes.count) { bajar(proxy) }
            .onChange(of: modelo.ocupado) { bajar(proxy) }
            .onChange(of: modelo.pagina) { bajar(proxy) }
        }
    }

    private var botonesDeRespuesta: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack {
                ForEach(modelo.respuestasRapidas, id: \.self) { respuesta in
                    Button(respuesta.label) {
                        Task { await modelo.enviar(respuesta.send, api: sesion.api) }
                    }
                    .buttonStyle(.bordered)
                    .buttonBorderShape(.capsule)
                }
            }
        }
    }

    private func tarjetaPendiente(_ pendiente: AccionPendiente) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(pendiente.summary)
                .font(.callout)
            HStack {
                Button("Confirmar", systemImage: "checkmark") {
                    Task { await modelo.enviar("sí", api: sesion.api) }
                }
                .buttonStyle(.borderedProminent)
                .tint(.green)
                Button("Cancelar", systemImage: "xmark") {
                    Task { await modelo.enviar("no", api: sesion.api) }
                }
                .buttonStyle(.bordered)
            }
            .disabled(modelo.ocupado)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.yellow.opacity(0.15), in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Color.yellow, lineWidth: 2))
    }

    /// El Composer ya vació su campo; acá solo se manda lo que tenía.
    private func enviarBorrador(_ texto: String) {
        Task { await modelo.enviar(texto, api: sesion.api) }
    }

    private func bajar(_ proxy: ScrollViewProxy) {
        withAnimation(.easeOut(duration: 0.2)) {
            proxy.scrollTo(Self.fin, anchor: .bottom)
        }
    }
}

struct ImagenAbierta: Identifiable {
    let id: String
}

private extension View {
    /// El hilo arranca en el último mensaje y, desde iOS 18, sigue ahí cuando el contenido cambia
    /// de tamaño (texto que se reacomoda, una imagen que termina de cargar).
    @ViewBuilder
    func pegadoAlFinal() -> some View {
        if #available(iOS 18.0, *) {
            defaultScrollAnchor(.bottom).defaultScrollAnchor(.bottom, for: .sizeChanges)
        } else {
            defaultScrollAnchor(.bottom)
        }
    }
}
