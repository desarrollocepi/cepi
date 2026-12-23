package ec.cepi.telemedicina.pacientes

import android.content.Context
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.PrimaryTabRow
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import ec.cepi.telemedicina.api.ApiError
import ec.cepi.telemedicina.api.ClinicalPriority
import ec.cepi.telemedicina.ficha.EpisodePriority
import ec.cepi.telemedicina.ficha.EpisodePrioritySelector
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import ec.cepi.telemedicina.api.CaseReview
import ec.cepi.telemedicina.api.Fechas
import ec.cepi.telemedicina.api.MyReview
import ec.cepi.telemedicina.app.Marca
import ec.cepi.telemedicina.api.Derivado
import ec.cepi.telemedicina.api.Revisado
import ec.cepi.telemedicina.app.Entorno
import ec.cepi.telemedicina.chat.HiloModelo
import ec.cepi.telemedicina.chat.HiloVista
import ec.cepi.telemedicina.chat.PaginaHilo
import ec.cepi.telemedicina.chat.VisorImagen
import ec.cepi.telemedicina.api.Registro
import ec.cepi.telemedicina.ficha.ConsultationAnswer
import ec.cepi.telemedicina.ficha.ConsultationAnswerSheet
import ec.cepi.telemedicina.ficha.DerivarPantalla
import ec.cepi.telemedicina.ficha.DischargeDialog
import ec.cepi.telemedicina.ficha.EvolutionPage
import ec.cepi.telemedicina.ficha.FormularioHoja
import ec.cepi.telemedicina.ficha.PatientDischarge
import ec.cepi.telemedicina.ficha.SeccionesHoja
import ec.cepi.telemedicina.ficha.FichaPage
import ec.cepi.telemedicina.galeria.ConsentModel
import ec.cepi.telemedicina.galeria.GaleriaModelo
import ec.cepi.telemedicina.galeria.ImagenesPaciente
import ec.cepi.telemedicina.galeria.LesionUploadModel
import ec.cepi.telemedicina.ficha.HojaConsentimiento
import ec.cepi.telemedicina.ficha.ConsultationClose
import ec.cepi.telemedicina.api.Debouncer
import ec.cepi.telemedicina.api.LiveChange
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.currentStateAsState
import kotlinx.coroutines.delay
import java.time.LocalDate
import kotlinx.coroutines.launch
import java.time.ZoneId
import java.time.format.DateTimeFormatter

private val secciones = listOf("Chat", "Ficha", "Evolución", "Imágenes")

/** Índices de las páginas del paciente, en el orden de `secciones`. */
const val PAGE_CHAT = 0
const val PAGE_FICHA = 1
const val PAGE_EVOLUTION = 2
const val PAGE_IMAGES = 3

/**
 * Un paciente abierto: cuatro secciones que se pasan deslizando (PAPER §24.2.1, D-Aux-22).
 *
 *   Chat · Ficha · Evolución · Imágenes
 *
 * El modelo del hilo vive acá y no en el chat: el documento imprimible de la ficha guarda con
 * él (`ficha_save`); la Ficha editable guarda grupo a grupo por `/api/bot/ficha/grupo`. Todas
 * quedan compuestas (`beyondViewportPageCount`): volver a una no la recarga, salvo Evolución,
 * que se vuelve a pedir cada vez que queda a la vista (§28.3).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PacienteAbierto(
    entorno: Entorno,
    pacienteId: String,
    fila: FilaPaciente?,
    /** La sección en la que abre (`PAGE_*`): la elige el menú de la lista. */
    seccionInicial: Int = 0,
    /**
     * Se respondió la interconsulta o se dio el alta: la lista de pacientes se recarga (sale de
     * "revisar", o pasa a «Alta»).
     */
    onConsultationAnswered: () -> Unit = {},
    /** «Ver en el calendario» desde Evolución: abre el Calendario en ese día. */
    onOpenCalendar: (LocalDate) -> Unit = {},
    alVolver: () -> Unit,
) {
    val api = entorno.sesion.api
    val alcance = rememberCoroutineScope()
    val contexto = LocalContext.current
    // El auto-form es de cada paciente, como en iOS y en la web.
    val preferencias = remember { contexto.getSharedPreferences("cepi", Context.MODE_PRIVATE) }
    val modelo = remember(pacienteId) {
        // El 🤖 en silencio es preferencia de cada usuario, como `cepi.bot_quiet.<id>` en la web.
        val quietKey = "bot_quiet.${entorno.sesion.usuario?.id ?: "anon"}"
        HiloModelo(
            pacienteId,
            api,
            alcance,
            autoFormularioInicial = preferencias.getBoolean("autoform.$pacienteId", false),
            alCambiarAutoFormulario = { preferencias.edit().putBoolean("autoform.$pacienteId", it).apply() },
            botQuietInicial = preferencias.getBoolean(quietKey, false),
            onBotQuietChange = { preferencias.edit().putBoolean(quietKey, it).apply() },
        )
    }
    val imagenes = remember(pacienteId) { GaleriaModelo(api, paciente = pacienteId) }
    val consents = remember(pacienteId) { ConsentModel(api, pacienteId) }
    val lesion = remember(pacienteId) { LesionUploadModel(api, pacienteId) }
    var printableConsent by remember { mutableStateOf(false) }
    val paginas = rememberPagerState(initialPage = seccionInicial) { secciones.size }
    var fichaMostrada by rememberSaveable { mutableStateOf(false) }
    var imagenAbierta by remember { mutableStateOf<String?>(null) }
    var menu by remember { mutableStateOf(false) }
    var mostrarSecciones by remember { mutableStateOf(false) }
    var derivar by remember { mutableStateOf(false) }
    // El navegador de episodios del paciente (PAPER §28.4.1): el elegido vale para las cuatro
    // secciones. Los episodios van del más nuevo al más viejo.
    var episodes by remember(pacienteId) { mutableStateOf(emptyList<Registro>()) }
    var loadingEpisodes by remember(pacienteId) { mutableStateOf(true) }
    var episodesError by remember(pacienteId) { mutableStateOf<String?>(null) }
    var selectedEpisode by remember(pacienteId) { mutableStateOf<String?>(null) }
    val navigator = EpisodeNavigator(episodes, selectedEpisode, loadingEpisodes)
    val shownEpisode = navigator.current?.id
    val showEvolution = { alcance.launch { paginas.animateScrollToPage(PAGE_EVOLUTION) } }
    // El episodio activo (estado, quién lo envió, lo que ya tiene la ficha): decide si se puede
    // responder la interconsulta y precarga el formulario (PAPER §30).
    var activeEpisode by remember { mutableStateOf<Registro?>(null) }
    var episodeReload by remember { mutableIntStateOf(0) }
    var answering by remember { mutableStateOf(false) }
    var discharging by remember { mutableStateOf(false) }
    val snackbar = remember { SnackbarHostState() }
    // Abierto sin pasar por la lista (CEPI_DEV_PACIENTE, una notificación): el nombre se pide.
    var cabecera by remember(pacienteId) { mutableStateOf(fila) }

    LaunchedEffect(modelo) { modelo.abrir() }
    // El bot cambió el episodio activo (abrir, «＋ Nueva consulta», activar): el navegador va a
    // ese, y la lista se relee porque pudo nacer uno nuevo.
    LaunchedEffect(pacienteId, modelo.episodioActivo) {
        // Con un cambio en marcha, el elegido es el destino: una respuesta vieja no lo pisa.
        (modelo.episodioDestino ?: modelo.episodioActivo)?.let { selectedEpisode = it }
        loadingEpisodes = true
        try {
            episodes = api.episodios(pacienteId)
            episodesError = null
        } catch (e: ApiError) {
            episodesError = "No se pudieron listar los episodios: ${e.mensaje}"
        } finally {
            loadingEpisodes = false
        }
        if (episodes.none { it.id == selectedEpisode }) {
            selectedEpisode = modelo.episodioDestino ?: modelo.episodioActivo ?: episodes.firstOrNull()?.id
        }
    }
    // «Volver a la actual» en el chat también mueve el navegador.
    LaunchedEffect(modelo.pagina) {
        val id = (modelo.pagina as? PaginaHilo.Consulta)?.id ?: return@LaunchedEffect
        if (episodes.any { it.id == id }) selectedEpisode = id
    }
    // Imágenes muestra las fotos del episodio elegido; cambiarlo vuelve a filtrar.
    LaunchedEffect(shownEpisode) {
        imagenes.episodio = shownEpisode
        imagenes.verTodas = false
    }
    LaunchedEffect(modelo.episodioActivo, episodeReload) {
        val id = modelo.episodioActivo
        activeEpisode = null
        if (id == null) return@LaunchedEffect
        // Sin datos los botones quedan grises con «Cargando…»: un fallo suelto de red los dejaba
        // así hasta salir del paciente. Se reintenta mientras siga abierto (PAPER §44).
        var retryMs = 2_000L
        while (activeEpisode?.id != id) {
            try {
                activeEpisode = api.entidad(id)
            } catch (_: ApiError) {
                delay(retryMs)
                retryMs = (retryMs * 2).coerceAtMost(30_000)
            }
        }
    }
    var reviewing by remember { mutableStateOf(false) }
    // El flujo de revisión (PAPER §38.5, §38.6), con el estado del registro del episodio activo.
    val reviewFlow = CaseReview.flow(
        referrals = modelo.referrals,
        userId = entorno.sesion.usuario?.id,
        episodeId = modelo.episodioActivo,
        isActive = modelo.episodioActivo != null && shownEpisode == modelo.episodioActivo,
        status = activeEpisode?.takeIf { it.id == modelo.episodioActivo }?.get("estado"),
    )

    /**
     * Paso 1: «🙋 Revisar» empieza mi revisión, sin confirmación: no le quita la consulta ni la
     * derivación a nadie. Después se relee la franja y la lista (entra en «Mis pacientes»).
     */
    fun startReview() {
        val episode = modelo.episodioActivo ?: return
        if (reviewing || reviewFlow.startReason != null) return
        reviewing = true
        alcance.launch {
            try {
                api.startReview(episode)
                modelo.releerDerivaciones()
                onConsultationAnswered()
                snackbar.showSnackbar(CaseReview.STARTED)
            } catch (e: ApiError) {
                snackbar.showSnackbar("No se pudo empezar la revisión: ${e.mensaje}")
            } finally {
                reviewing = false
            }
        }
    }

    /**
     * Paso 2: «☑️ Marcar revisado» apaga mi «revisar» y deja la etiqueta «✓ Revisado». Después se
     * relee la franja y la lista (el paciente sale de «revisar»).
     */
    fun markReviewed() {
        val episode = modelo.episodioActivo ?: return
        if (reviewing || reviewFlow.markReason != null) return
        reviewing = true
        alcance.launch {
            try {
                api.markReviewed(episode)
                modelo.releerDerivaciones()
                onConsultationAnswered()
                snackbar.showSnackbar(CaseReview.MARKED)
            } catch (e: ApiError) {
                snackbar.showSnackbar("No se pudo marcar como revisado: ${e.mensaje}")
            } finally {
                reviewing = false
            }
        }
    }
    // Prioridad clínica en la franja (PAPER §34): se guarda directo, sin confirmación.
    var savingPriority by remember { mutableStateOf(false) }
    val priorityReason = EpisodePriority.disabledReason(
        activeEpisodeId = modelo.episodioActivo,
        isActive = shownEpisode == null || shownEpisode == modelo.episodioActivo,
        episode = activeEpisode?.takeIf { it.id == modelo.episodioActivo },
        busy = modelo.ocupado,
    )
    fun setPriority(value: ClinicalPriority?) {
        val episode = modelo.episodioActivo ?: return
        if (priorityReason != null || savingPriority) return
        savingPriority = true
        alcance.launch {
            try {
                api.setEpisodePriority(episode, pacienteId, value)
                if (modelo.episodioActivo == episode) {
                    activeEpisode = activeEpisode?.takeIf { it.id == episode }?.let { r ->
                        r.copy(data = r.data + ("prioridad" to (value?.let { JsonPrimitive(it.value) } ?: JsonNull)))
                    }
                }
                // La lista se recarga: el chip muestra la prioridad nueva.
                onConsultationAnswered()
            } catch (e: ApiError) {
                snackbar.showSnackbar("⚠️ No se pudo guardar la prioridad: ${e.mensaje}")
            } finally {
                savingPriority = false
            }
        }
    }
    val answerReason = ConsultationAnswer.disabledReason(modelo.episodioActivo, activeEpisode, entorno.sesion.usuario?.id)
    val dischargeReason = PatientDischarge.disabledReason(modelo.episodioActivo, activeEpisode)

    // «🔒 Cerrar» la consulta (PAPER §43.5): solo se oculta a quien no puede editar consultas.
    val canClose = EpisodePriority.canEdit(entorno.sesion.usuario)
    var closing by remember { mutableStateOf(false) }
    val closeReason = ConsultationClose.disabledReason(
        activeEpisodeId = modelo.episodioActivo,
        isActive = shownEpisode == null || shownEpisode == modelo.episodioActivo,
        episode = activeEpisode?.takeIf { it.id == modelo.episodioActivo },
    )
    fun closeConsultation() {
        val episode = modelo.episodioActivo ?: return
        if (closing || closeReason != null) return
        closing = true
        alcance.launch {
            try {
                api.closeConsultation(episode)
                episodeReload++
                modelo.releerDerivaciones()
                onConsultationAnswered()
                snackbar.showSnackbar(ConsultationClose.CONFIRMATION)
            } catch (e: ApiError) {
                snackbar.showSnackbar(ConsultationClose.failure(e.mensaje))
            } finally {
                closing = false
            }
        }
    }

    // ── En vivo (PAPER §43.2, §43.4) ──
    // Lo que otro hace sobre este paciente (un mensaje, la respuesta, «Revisado», la prioridad,
    // una derivación) se ve al momento: se relee el hilo, la franja y el registro del episodio, y
    // Ficha y Evolución reciben `liveTick`. Abrirlo lo da por visto, y lo que llega con él
    // abierto también.
    var liveTick by remember(pacienteId) { mutableIntStateOf(0) }
    val ciclo by LocalLifecycleOwner.current.lifecycle.currentStateAsState()
    val onScreen = ciclo.isAtLeast(Lifecycle.State.RESUMED)
    LaunchedEffect(pacienteId) { runCatching { api.markSeen(pacienteId) } }
    LaunchedEffect(pacienteId, onScreen) {
        if (!onScreen) return@LaunchedEffect
        val markSeenSoon = Debouncer(this, waitMs = 1500, maxWaitMs = 5000) {
            try { api.markSeen(pacienteId) } catch (_: ApiError) { }
        }
        val refresh = Debouncer(this, waitMs = 300) {
            if (!modelo.ocupado) modelo.releer() else modelo.releerDerivaciones()
            modelo.episodioActivo?.let { id ->
                // Sin vaciar antes: la franja (prioridad, estado) no parpadea.
                try {
                    val fresh = api.entidad(id)
                    if (modelo.episodioActivo == id) activeEpisode = fresh
                } catch (_: ApiError) { }
            }
            liveTick++
        }
        try {
            entorno.live.changes.collect { ev ->
                if (ev.k == LiveChange.READS_KIND) return@collect
                val ids = listOf(pacienteId, modelo.episodioActivo, selectedEpisode) + episodes.map { it.id }
                if (!ev.touches(ids)) return@collect
                refresh.trigger()
                if (!ev.isResync) markSeenSoon.trigger()
            }
        } finally {
            refresh.cancel()
            markSeenSoon.cancel()
        }
    }
    // Respaldo sin stream: el hilo se relee cada 30 s (como `fallbackPoll` de la web).
    LaunchedEffect(modelo, onScreen) {
        if (!onScreen) return@LaunchedEffect
        while (true) {
            delay(30_000)
            if (!entorno.live.connected && !modelo.ocupado && modelo.abierto) modelo.releer()
        }
    }
    LaunchedEffect(pacienteId) {
        if (cabecera == null) {
            cabecera = try {
                FilaPaciente(api.entidad(pacienteId))
            } catch (_: ApiError) {
                null
            }
        }
    }
    LaunchedEffect(paginas.currentPage) { if (paginas.currentPage == PAGE_FICHA) fichaMostrada = true }

    /**
     * Elegir otro episodio en el navegador. Estando en el Chat, el hilo cambia ya y el bot lo
     * activa en silencio (`episode_switch`); en las otras secciones el chat solo lo mira, y se
     * activa al entrar al Chat. Nunca se bloquea: con el chat ocupado el cambio queda pendiente.
     */
    fun selectEpisode(id: String) {
        selectedEpisode = id
        if (paginas.currentPage == PAGE_CHAT) modelo.cambiarEpisodio(id) else modelo.mirarConsulta(id)
    }
    // Entrar al Chat con otro episodio elegido lo activa (cuando la activación del paciente ya
    // terminó: antes, el elegido puede ser solo el más nuevo de la lista).
    LaunchedEffect(paginas.currentPage, modelo.abierto) {
        val id = selectedEpisode ?: return@LaunchedEffect
        if (paginas.currentPage == PAGE_CHAT && modelo.abierto && id != (modelo.episodioDestino ?: modelo.episodioActivo)) {
            modelo.cambiarEpisodio(id)
        }
    }

    Scaffold(
        snackbarHost = { SnackbarHost(snackbar) },
        topBar = {
            TopAppBar(
                title = {
                    Column {
                        Text(cabecera?.nombre ?: "Paciente", maxLines = 1, overflow = TextOverflow.Ellipsis)
                        cabecera?.cedula?.let { Text("CC: $it", style = MaterialTheme.typography.bodySmall) }
                    }
                },
                navigationIcon = {
                    IconButton(onClick = alVolver) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Volver")
                    }
                },
                actions = {
                    Box {
                        IconButton(onClick = { menu = true }) {
                            Icon(Icons.Filled.MoreVert, contentDescription = "Acciones")
                        }
                        Acciones(
                            abierto = menu,
                            modelo = modelo,
                            alCerrar = { menu = false },
                            alNuevaConsulta = {
                                alcance.launch {
                                    paginas.animateScrollToPage(PAGE_CHAT)
                                    modelo.enviar("nuevo episodio", accionExplicita = true)
                                }
                            },
                            alSecciones = {
                                alcance.launch { paginas.animateScrollToPage(PAGE_CHAT) }
                                mostrarSecciones = true
                            },
                            alAutoFormulario = { alcance.launch { modelo.alternarAutoFormulario() } },
                            alDerivar = { derivar = true },
                            alEvolucion = { showEvolution() },
                            answerReason = answerReason,
                            onAnswer = { answering = true },
                            dischargeReason = dischargeReason,
                            onDischarge = { discharging = true },
                            reviewFlow = reviewFlow,
                            reviewing = reviewing,
                            onStart = { startReview() },
                            onMarkReviewed = { markReviewed() },
                            showClose = canClose,
                            closeReason = if (closing) "Cerrando…" else closeReason,
                            onClose = { closeConsultation() },
                        )
                    }
                },
            )
        },
    ) { relleno ->
        Column(
            Modifier
                .padding(relleno)
                .consumeWindowInsets(relleno)
                .imePadding()
                .fillMaxSize(),
        ) {
            // La franja de la consulta activa (PAPER §38.5), siempre que haya una: quién la tiene
            // a cargo, a quién está derivada con el estado de cada revisor, la etiqueta
            // «✓ Revisado» y «🙋 Revisar» / «☑️ Marcar revisado». Tocar los nombres abre Derivar.
            if (modelo.episodioActivo != null) {
                ReviewStrip(
                    ownerLabel = CaseReview.ownerLabel(modelo.referrals.responsable, entorno.sesion.usuario?.id),
                    pending = modelo.derivados,
                    reviewed = modelo.revisados,
                    reviewFlow = reviewFlow,
                    myReview = modelo.referrals.myReview,
                    reviewing = reviewing,
                    onOpenReferral = { derivar = true },
                    onStart = { startReview() },
                    onMarkReviewed = { markReviewed() },
                    showClose = canClose,
                    closeReason = closeReason,
                    closing = closing,
                    onClose = { closeConsultation() },
                    extra = { color ->
                        // Solo se oculta a quien no puede editar episodios (permisos).
                        if (EpisodePriority.canEdit(entorno.sesion.usuario)) {
                            Column(Modifier.padding(start = 12.dp, end = 4.dp, bottom = 4.dp)) {
                                EpisodePrioritySelector(
                                    saved = ClinicalPriority.of(activeEpisode?.takeIf { it.id == modelo.episodioActivo }?.get("prioridad")),
                                    disabledReason = priorityReason,
                                    saving = savingPriority,
                                    textColor = color,
                                    onSelect = { setPriority(it) },
                                )
                                priorityReason?.let {
                                    Text(it, style = MaterialTheme.typography.bodySmall, color = color)
                                }
                            }
                        }
                    },
                )
            }
            PrimaryTabRow(selectedTabIndex = paginas.currentPage) {
                secciones.forEachIndexed { indice, titulo ->
                    Tab(
                        selected = paginas.currentPage == indice,
                        onClick = { alcance.launch { paginas.animateScrollToPage(indice) } },
                        text = { Text(titulo) },
                    )
                }
            }
            EpisodeBar(
                navigator = navigator,
                error = episodesError,
                activeInChat = shownEpisode != null && shownEpisode == modelo.episodioActivo,
                onPrevious = { navigator.previousId?.let(::selectEpisode) },
                onNext = { navigator.nextId?.let(::selectEpisode) },
            )
            HorizontalPager(
                state = paginas,
                beyondViewportPageCount = secciones.size - 1,
                modifier = Modifier.weight(1f),
            ) { pagina ->
                when (pagina) {
                    PAGE_CHAT -> HiloVista(
                        modelo = modelo,
                        yoId = entorno.sesion.usuario?.id,
                        // Un evento del hilo lleva a su consulta y a su sección (PAPER §46.2).
                        alEnlace = { enlace ->
                            enlace.episodio?.let(::selectEpisode)
                            if (enlace.section == "evolucion") {
                                alcance.launch { paginas.animateScrollToPage(PAGE_EVOLUTION) }
                            } else {
                                fichaMostrada = true
                                alcance.launch { paginas.animateScrollToPage(PAGE_FICHA) }
                            }
                        },
                    ) { imagenAbierta = it }
                    PAGE_FICHA -> FichaPage(
                        pacienteId = pacienteId,
                        nombre = cabecera?.nombre ?: "Paciente",
                        episodes = episodes,
                        loadingEpisodes = loadingEpisodes,
                        selectedEpisode = shownEpisode,
                        api = api,
                        web = entorno.config.webBase,
                        mostrada = fichaMostrada,
                        visible = paginas.settledPage == PAGE_FICHA && !paginas.isScrollInProgress,
                        liveTick = liveTick,
                        alGuardarDocumento = { datos, episodio -> modelo.enviarFormulario("ficha_save", datos, episodio) },
                    )
                    PAGE_EVOLUTION -> EvolutionPage(
                        pacienteId = pacienteId,
                        currentEpisode = shownEpisode,
                        api = api,
                        web = entorno.config.webBase,
                        visible = paginas.settledPage == PAGE_EVOLUTION && !paginas.isScrollInProgress,
                        liveTick = liveTick,
                        user = entorno.sesion.usuario,
                        onOpenCalendar = onOpenCalendar,
                        onOpenEpisode = { episodio ->
                            selectEpisode(episodio)
                            fichaMostrada = true
                            alcance.launch { paginas.animateScrollToPage(PAGE_FICHA) }
                        },
                    )
                    else -> ImagenesPaciente(
                        modelo = imagenes,
                        consents = consents,
                        episodeLabel = navigator.label,
                        lesion = lesion,
                        episodeDate = navigator.current?.get("fecha")?.take(10),
                        loadingEpisodes = loadingEpisodes,
                        onPrintableConsent = { printableConsent = true },
                    )
                }
            }
        }
    }

    imagenAbierta?.let { VisorImagen(it) { imagenAbierta = null } }
    if (printableConsent) {
        HojaConsentimiento(
            api = api,
            web = entorno.config.webBase,
            patientId = pacienteId,
            episodeId = shownEpisode,
            doctorName = entorno.sesion.usuario?.name,
            patientName = cabecera?.nombre,
        ) { printableConsent = false }
    }

    modelo.formulario?.let { formulario ->
        FormularioHoja(
            formulario = formulario,
            ocupado = modelo.ocupado,
            api = api,
            alEnviar = { datos -> alcance.launch { modelo.enviarFormulario(formulario.id, datos) } },
            alMandar = { mensaje -> alcance.launch { modelo.enviar(mensaje) } },
            alCerrar = { modelo.cerrarFormulario() },
        )
    }
    if (mostrarSecciones) {
        SeccionesHoja(
            marcadores = modelo.marcadores,
            alElegir = { marcador -> alcance.launch { modelo.abrirSeccion(marcador) } },
            alCerrar = { mostrarSecciones = false },
        )
    }
    val episodeToAnswer = activeEpisode
    if (answering && episodeToAnswer != null) {
        ConsultationAnswerSheet(
            api = api,
            episode = episodeToAnswer,
            onAnswered = { notified ->
                answering = false
                episodeReload++
                onConsultationAnswered()
                alcance.launch { snackbar.showSnackbar(ConsultationAnswer.confirmation(notified)) }
            },
            onClose = { answering = false },
        )
    }
    val episodeToDischarge = modelo.episodioActivo
    if (discharging && episodeToDischarge != null) {
        DischargeDialog(
            api = api,
            episodeId = episodeToDischarge,
            patientName = cabecera?.nombre,
            onDischarged = {
                discharging = false
                episodeReload++
                onConsultationAnswered()
                alcance.launch { snackbar.showSnackbar(PatientDischarge.CONFIRMATION) }
            },
            onClose = { discharging = false },
        )
    }
    if (derivar) {
        DerivarPantalla(
            api = api,
            alDerivar = { comando ->
                if (modelo.enviar(comando, accionExplicita = true)) {
                    // Derivado: el médico pasa al siguiente paciente.
                    derivar = false
                    alVolver()
                    null
                } else {
                    modelo.error ?: "No se pudo derivar."
                }
            },
            alCerrar = { derivar = false },
            yaDerivados = modelo.derivados,
        )
    }
}

/**
 * Las acciones del paciente. Lo que todavía no aplica se ve, gris y con la razón (CLAUDE.md:
 * nunca ocultes un botón).
 */
@Composable
private fun Acciones(
    abierto: Boolean,
    modelo: HiloModelo,
    alCerrar: () -> Unit,
    alNuevaConsulta: () -> Unit,
    alSecciones: () -> Unit,
    alAutoFormulario: () -> Unit,
    alDerivar: () -> Unit,
    alEvolucion: () -> Unit,
    /** Por qué no se puede responder la interconsulta; `null` si se puede. */
    answerReason: String?,
    onAnswer: () -> Unit,
    /** Por qué no se puede dar el alta; `null` si se puede (PAPER §35). */
    dischargeReason: String?,
    onDischarge: () -> Unit,
    /** «🙋 Revisar» y «☑️ Marcar revisado» (PAPER §38.5). */
    reviewFlow: CaseReview.Flow,
    reviewing: Boolean,
    onStart: () -> Unit,
    onMarkReviewed: () -> Unit,
    /** «🔒 Cerrar consulta» (PAPER §43.5); oculto solo sin permiso de editar consultas. */
    showClose: Boolean,
    closeReason: String?,
    onClose: () -> Unit,
) {
    val episodios = modelo.episodios
    val enLaActual = episodios.esActiva(episodios.indice(modelo.pagina), modelo.episodioActivo)
    val libre = !modelo.ocupado

    DropdownMenu(expanded = abierto, onDismissRequest = alCerrar) {
        DropdownMenuItem(
            // PAPER §28.4: una consulta nueva es otro motivo; un control es una evolución.
            text = { Explicado("＋ Nueva consulta", "Para otro motivo de consulta. Para un control, «＋ Agregar evolución» en Evolución") },
            enabled = libre,
            onClick = {
                alCerrar()
                alNuevaConsulta()
            },
        )
        HorizontalDivider()
        Text(
            "Ficha",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
        )
        DropdownMenuItem(
            text = {
                Explicado(
                    "Secciones de la ficha",
                    when {
                        modelo.marcadores.isEmpty() -> "Disponibles al abrir la consulta"
                        !enLaActual -> "Solo en la consulta actual"
                        else -> null
                    },
                )
            },
            enabled = libre && modelo.marcadores.isNotEmpty() && enLaActual,
            onClick = {
                alCerrar()
                alSecciones()
            },
        )
        DropdownMenuItem(
            text = {
                Explicado(
                    if (modelo.autoFormulario) "Auto-form encendido" else "Auto-form apagado",
                    when {
                        !enLaActual -> "Solo en la consulta actual"
                        modelo.autoFormulario -> "Pide la siguiente sección faltante"
                        else -> "Solo muestra la sección que abras"
                    },
                )
            },
            enabled = libre && enLaActual,
            onClick = {
                alCerrar()
                alAutoFormulario()
            },
        )
        HorizontalDivider()
        DropdownMenuItem(
            text = { Text("Evolución del paciente") },
            onClick = {
                alCerrar()
                alEvolucion()
            },
        )
        DropdownMenuItem(
            text = { Explicado("Responder interconsulta", answerReason) },
            enabled = libre && answerReason == null,
            onClick = {
                alCerrar()
                onAnswer()
            },
        )
        // Sin permiso de tomar casos ni derivación propia «🙋 Revisar» no se muestra (permisos).
        if (reviewFlow.showStart) {
            DropdownMenuItem(
                text = { Explicado("🙋 Revisar", if (reviewing) "Guardando…" else reviewFlow.startReason) },
                enabled = reviewFlow.startReason == null && !reviewing,
                onClick = {
                    alCerrar()
                    onStart()
                },
            )
        }
        if (reviewFlow.showMark) {
            DropdownMenuItem(
                text = { Explicado("☑️ Marcar revisado", if (reviewing) "Guardando…" else reviewFlow.markReason) },
                enabled = reviewFlow.markReason == null && !reviewing,
                onClick = {
                    alCerrar()
                    onMarkReviewed()
                },
            )
        }
        if (showClose) {
            DropdownMenuItem(
                text = { Explicado("🔒 Cerrar consulta", closeReason) },
                enabled = libre && closeReason == null,
                onClick = {
                    alCerrar()
                    onClose()
                },
            )
        }
        DropdownMenuItem(
            text = { Explicado("🏁 Dar de alta", dischargeReason) },
            enabled = libre && dischargeReason == null,
            onClick = {
                alCerrar()
                onDischarge()
            },
        )
        DropdownMenuItem(
            text = { Text("Derivar") },
            enabled = libre,
            onClick = {
                alCerrar()
                alDerivar()
            },
        )
    }
}

private val reviewedFormat = DateTimeFormatter.ofPattern("dd/MM/yy HH:mm")

/** Fecha corta local de un ISO 8601, como `fechaCorta` de la web; null si no se puede leer. */
private fun shortDate(iso: String?): String? =
    Fechas.iso(iso)?.atZone(ZoneId.systemDefault())?.format(reviewedFormat)

/** Una etiqueta en cápsula de la franja (no es un botón). */
@Composable
private fun ReviewBadge(text: String, background: Color, textColor: Color, description: String) {
    Surface(
        color = background,
        shape = MaterialTheme.shapes.extraLarge,
        modifier = Modifier.semantics { contentDescription = description },
    ) {
        Text(
            text,
            style = MaterialTheme.typography.labelMedium,
            fontWeight = FontWeight.Bold,
            color = textColor,
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
        )
    }
}

/**
 * La franja de la consulta activa (PAPER §38.5, §38.6): quién la tiene a cargo, los derivados
 * con su estado (pendiente o ✓ revisado) y, a la derecha, «🙋 Revisar» o «☑️ Marcar revisado» y
 * la etiqueta «✓ Revisado» (no es un botón). Un botón gris lleva su motivo debajo de los nombres.
 */
@Composable
private fun ReviewStrip(
    ownerLabel: String,
    pending: List<Derivado>,
    reviewed: List<Revisado>,
    reviewFlow: CaseReview.Flow,
    myReview: MyReview,
    reviewing: Boolean,
    onOpenReferral: () -> Unit,
    onStart: () -> Unit,
    onMarkReviewed: () -> Unit,
    /** «🔒 Cerrar» (PAPER §43.5): oculto solo a quien no puede editar consultas. */
    showClose: Boolean = false,
    closeReason: String? = null,
    closing: Boolean = false,
    onClose: () -> Unit = {},
    /** Debajo de la franja: el selector de prioridad (PAPER §34). */
    extra: @Composable (Color) -> Unit = {},
) {
    val pendingIds = pending.map { it.usuario }.toSet()
    val reviewers = pending.map { "${it.comoSeLlama} (pendiente)" } +
        reviewed.filter { it.usuario !in pendingIds }.map { "${it.comoSeLlama} (✓ revisado)" }
    // Los motivos de los botones que se ven, salvo mientras guarda (el botón muestra el progreso).
    val reasons = if (reviewing) {
        emptyList()
    } else {
        listOfNotNull(
            reviewFlow.startReason?.takeIf { reviewFlow.showStart },
            reviewFlow.markReason?.takeIf { reviewFlow.showMark },
            closeReason?.takeIf { showClose && !closing }?.let { "Cerrar: $it" },
        ).distinct()
    }
    val color = MaterialTheme.colorScheme.onTertiaryContainer
    Surface(color = MaterialTheme.colorScheme.tertiaryContainer, modifier = Modifier.fillMaxWidth()) {
      Column {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(
                Modifier
                    .weight(1f)
                    .clickable(onClick = onOpenReferral)
                    .padding(start = 16.dp, top = 6.dp, bottom = 6.dp, end = 8.dp),
            ) {
                Text(
                    ownerLabel,
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.Bold,
                    color = color,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (reviewers.isNotEmpty()) {
                    Text(
                        "↪ Derivado a " + reviewers.joinToString(", "),
                        style = MaterialTheme.typography.labelLarge,
                        color = color,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                reasons.forEach { Text(it, style = MaterialTheme.typography.bodySmall, color = color) }
            }
            // Sin permiso de tomar casos ni derivación propia «🙋 Revisar» no se muestra (permisos).
            if (reviewFlow.showStart) {
                TextButton(
                    onClick = onStart,
                    enabled = reviewFlow.startReason == null && !reviewing,
                    modifier = Modifier.semantics {
                        contentDescription = reviewFlow.startReason
                            ?: "Empezar a revisar: no le quita la consulta ni la derivación a nadie"
                    },
                ) {
                    if (reviewing) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp) else Text("🙋 Revisar")
                }
            }
            if (reviewFlow.showMark) {
                TextButton(
                    onClick = onMarkReviewed,
                    enabled = reviewFlow.markReason == null && !reviewing,
                    modifier = Modifier.semantics {
                        contentDescription = reviewFlow.markReason ?: "Marcar que ya lo revisaste"
                    },
                ) {
                    if (reviewing) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp) else Text("☑️ Marcar revisado")
                }
            }
            // La etiqueta, a la derecha de los botones: «✓ Revisado» si la marqué al menos una vez
            // y no se ve «Marcar revisado».
            when (reviewFlow.badge) {
                CaseReview.Badge.Reviewed -> ReviewBadge(
                    text = "✓ Revisado",
                    background = Color(0x4022C55E),
                    textColor = color,
                    description = shortDate(myReview.reviewedAt)?.let { "Lo revisaste el $it" } ?: "Ya lo revisaste",
                )
                null -> Unit
            }
            // Al lado de «Revisado»: cerrar la consulta (PAPER §43.5). Gris con el motivo.
            if (showClose) {
                TextButton(
                    onClick = onClose,
                    enabled = closeReason == null && !closing,
                    modifier = Modifier.semantics { contentDescription = closeReason ?: ConsultationClose.HINT },
                ) {
                    if (closing) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp) else Text("🔒 Cerrar")
                }
            }
        }
        extra(color)
      }
    }
}

/**
 * «Episodio N de M» con anterior / siguiente, debajo de las secciones del paciente (PAPER
 * §28.4.1). En los extremos los botones quedan grises y la línea de abajo dice por qué.
 */
@Composable
private fun EpisodeBar(
    navigator: EpisodeNavigator,
    error: String?,
    activeInChat: Boolean,
    onPrevious: () -> Unit,
    onNext: () -> Unit,
) {
    val previousReason = navigator.previousDisabledReason()
    val nextReason = navigator.nextDisabledReason()
    Surface(tonalElevation = 2.dp) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 4.dp, vertical = 2.dp),
        ) {
            TextButton(
                onClick = onPrevious,
                enabled = previousReason == null,
                modifier = Modifier.semantics { contentDescription = previousReason ?: "Episodio anterior" },
            ) { Text("‹ Anterior") }
            Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.weight(1f)) {
                Text(
                    navigator.title + (navigator.date?.let { " · $it" } ?: ""),
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                val detail = error ?: navigator.hint()
                    ?: if (activeInChat) "Activo en el chat" else "En el chat, «Activar este» para escribir en él"
                Text(
                    detail,
                    style = MaterialTheme.typography.bodySmall,
                    color = if (error != null) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 2,
                    textAlign = TextAlign.Center,
                )
            }
            TextButton(
                onClick = onNext,
                enabled = nextReason == null,
                modifier = Modifier.semantics { contentDescription = nextReason ?: "Episodio siguiente" },
            ) { Text("Siguiente ›") }
        }
    }
}

@Composable
private fun Explicado(titulo: String, detalle: String?) {
    Column {
        Text(titulo)
        detalle?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
    }
}
