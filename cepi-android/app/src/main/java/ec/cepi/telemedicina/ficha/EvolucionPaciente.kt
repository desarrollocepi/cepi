package ec.cepi.telemedicina.ficha

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import ec.cepi.telemedicina.R
import ec.cepi.telemedicina.api.ApiError
import ec.cepi.telemedicina.api.CepiApi
import ec.cepi.telemedicina.api.CampoFormulario
import ec.cepi.telemedicina.api.FilaEvolucion
import ec.cepi.telemedicina.api.CalendarEvent
import ec.cepi.telemedicina.api.MiembroGrupo
import ec.cepi.telemedicina.api.Usuario
import ec.cepi.telemedicina.calendario.AgendarEventos
import ec.cepi.telemedicina.calendario.CalendarEvents
import ec.cepi.telemedicina.calendario.CalendarType
import ec.cepi.telemedicina.calendario.EventKind
import ec.cepi.telemedicina.calendario.EventRow
import ec.cepi.telemedicina.calendario.EventScheduling
import ec.cepi.telemedicina.calendario.color
import androidx.compose.foundation.background
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.graphics.Color
import java.time.LocalDate
import kotlinx.coroutines.launch
import okhttp3.HttpUrl

/**
 * La edición en línea de las observaciones de UNA fila de la evolución (PAPER §28.1, §28.4), como
 * en `EvolucionPaciente.vue`. Sin UI, para poder probarla. Solo una a la vez: mientras se edita
 * una, el ✏️ de las demás queda deshabilitado con el motivo. Una evolución registrada guarda por
 * `/api/bot/evolucion/editar`; la fila armada de una ficha sin evoluciones, por `g_7`.
 */
data class ObservationEdit(
    val episodeId: String,
    /** La evolución registrada; `null` en la fila armada (guarda `g_7` del episodio). */
    val evolutionId: String?,
    /** `FilaEvolucion.rowKey` de la fila que se edita. */
    val rowKey: String,
    /** Lo guardado al empezar (sin recortar, como la web). */
    val original: String,
    val draft: String,
    val saving: Boolean = false,
    val error: String? = null,
) {
    /** Lo que se guarda: recortado. Vacío borra las observaciones. */
    val textToSave: String get() = draft.trim()

    val unchanged: Boolean get() = textToSave == original

    /** Por qué «Guardar» está deshabilitado; `null` si se puede. */
    val saveDisabledReason: String?
        get() = when {
            saving -> "Guardando…"
            unchanged -> "No hay cambios que guardar"
            else -> null
        }

    companion object {
        fun start(row: FilaEvolucion) =
            ObservationEdit(row.episodio, row.evolutionId, row.rowKey, row.observaciones.orEmpty(), row.observaciones.orEmpty())

        /** Por qué el ✏️ de esta fila está deshabilitado; `null` si se puede editar. */
        fun editDisabledReason(current: ObservationEdit?, row: FilaEvolucion, addingEvolution: Boolean = false): String? = when {
            addingEvolution -> "Termina primero la evolución que estás agregando"
            current == null -> null
            current.rowKey == row.rowKey -> "Ya la estás editando"
            else -> "Termina primero la otra observación"
        }

        /** Las filas con las observaciones recién guardadas, sin volver a pedirlas. */
        fun applySaved(rows: List<FilaEvolucion>, rowKey: String, text: String): List<FilaEvolucion> =
            rows.map { if (it.rowKey == rowKey) it.copy(observaciones = text.ifEmpty { null }) else it }
    }
}

/**
 * La ficha de evolución del paciente (PAPER §28) como sección propia: Chat · Ficha ·
 * **Evolución** · Imágenes (§24.2.1, §28.3). Nativa y adaptable, como `EvolucionPaciente.vue`
 * con `plegable=false` en el teléfono. Muestra las evoluciones de la **ficha abierta** (la de la
 * barra de episodios) con su cabecera —motivo, fecha de apertura, estado— y «＋ Agregar
 * evolución» (§28.4) al pie, después de «Próximo control». Otra ficha se elige en el navegador
 * de episodios del paciente, arriba (§28.4.1). Las evoluciones van en
 * orden de cita, la más nueva abajo y resaltada (§28.4.1). Cada una es una tarjeta con las
 * columnas de §28.1: tocarla abre su formulario (el de «＋ Agregar evolución», prellenado), y el
 * ✏️ edita las observaciones en línea (sin sí/no: son acciones explícitas). Tocar «Próximo
 * control» abre el formulario de la más nueva con el foco ahí. «Imprimir» abre el documento A4 (`evolucion.html`). Se pide cada vez que la página
 * queda a la vista: entre una vez y otra se pudo guardar un diagnóstico.
 */
@Composable
fun EvolutionPage(
    pacienteId: String,
    /** La ficha que muestra la sección Ficha: es la que se abre acá. */
    currentEpisode: String?,
    api: CepiApi,
    web: HttpUrl,
    /** La página está asentada en pantalla: se recarga cada vez que pasa a `true`. */
    visible: Boolean,
    /** Sube cuando otro cambia algo de este paciente (PAPER §43.2): se relee sin borrador abierto. */
    liveTick: Int = 0,
    /** Sesión: sus permisos deciden si se agenda (`calendar:write`) y si se ven las próximas citas. */
    user: Usuario? = null,
    /** «Ver en el calendario»: abre el Calendario en ese día. */
    onOpenCalendar: (LocalDate) -> Unit = {},
    /** Abrir la ficha en la sección Ficha (se va a esa sección). */
    onOpenEpisode: (String) -> Unit,
) {
    val scope = rememberCoroutineScope()
    // ── Agendar citas y cirugías (PAPER §40.5) ──
    val canSchedule = user?.puede(CalendarEvents.WRITE_PERMISSION) == true
    val canSeeAgenda = canSchedule || user?.puede(CalendarEvents.READ_PERMISSION) == true
    var agendaRows by remember(pacienteId) { mutableStateOf(emptyList<EventRow>()) }
    var scheduling by remember { mutableStateOf(false) }
    var agendaNotice by remember(pacienteId) { mutableStateOf<String?>(null) }
    var agendaNoticeError by remember { mutableStateOf(false) }
    var members by remember { mutableStateOf(emptyList<MiembroGrupo>()) }
    var membersLoading by remember { mutableStateOf(false) }
    var membersError by remember { mutableStateOf<String?>(null) }
    var upcoming by remember(pacienteId) { mutableStateOf(emptyList<CalendarEvent>()) }
    var upcomingLoading by remember { mutableStateOf(false) }
    var upcomingError by remember { mutableStateOf<String?>(null) }

    suspend fun loadUpcoming() {
        if (!canSeeAgenda) return
        upcomingLoading = true
        upcomingError = null
        try {
            upcoming = EventScheduling.upcoming(api, pacienteId)
        } catch (e: ApiError) {
            upcomingError = "No se pudieron cargar las citas y cirugías: ${e.mensaje}"
        } finally {
            upcomingLoading = false
        }
    }
    var rows by remember { mutableStateOf(emptyList<FilaEvolucion>()) }
    var loaded by remember { mutableStateOf(false) }
    var loading by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var edit by remember { mutableStateOf<ObservationEdit?>(null) }
    var draft by remember { mutableStateOf<EvolutionDraft?>(null) }
    var reloadCount by remember { mutableIntStateOf(0) }
    var printing by remember { mutableStateOf(false) }

    // Un aviso en vivo con un borrador abierto queda pendiente: se relee al cerrarlo.
    var appliedLiveTick by remember { mutableIntStateOf(liveTick) }
    val liveKey = if (edit == null && draft == null) liveTick else appliedLiveTick
    LaunchedEffect(pacienteId, visible, reloadCount, liveKey) {
        // Con una edición o un formulario abierto no se relee: se perdería el borrador.
        if (!visible || edit != null || draft != null) return@LaunchedEffect
        val silent = liveKey != appliedLiveTick && loaded
        appliedLiveTick = liveKey
        scope.launch { loadUpcoming() }
        loading = !silent
        try {
            rows = api.evolucion(pacienteId)
            loaded = true
            error = null
        } catch (e: ApiError) {
            error = "No se pudo cargar la evolución: ${e.mensaje}"
        } finally {
            loading = false
        }
    }

    val groups = remember(rows) { EvolutionGrouping.group(rows) }
    val open = EvolutionGrouping.openEpisode(groups, currentEpisode)
    val busy = edit != null || draft != null
    val addReason = EvolutionGrouping.addDisabledReason(open, loaded, busy)

    fun saveObservations(current: ObservationEdit) {
        edit = current.copy(saving = true, error = null)
        scope.launch {
            val text = current.textToSave
            edit = try {
                if (current.evolutionId != null) {
                    api.editEvolution(current.evolutionId, text)
                } else {
                    api.saveObservations(pacienteId, current.episodeId, text)
                }
                rows = ObservationEdit.applySaved(rows, current.rowKey, text)
                null
            } catch (e: ApiError) {
                current.copy(saving = false, error = "No se pudo guardar: ${e.mensaje}")
            }
        }
    }

    fun addAgendaRow() {
        val date = EventScheduling.nextRowDate(agendaRows.lastOrNull(), draft?.proximoControlFecha?.let { runCatching { LocalDate.parse(it) }.getOrNull() })
        agendaRows = agendaRows + CalendarEvents.newRow(EventKind.Appointment, date, user?.id)
        agendaNotice = null
        if (members.isEmpty() && !membersLoading) {
            scope.launch {
                membersLoading = true
                membersError = null
                try {
                    members = api.miembros("todos")
                } catch (e: ApiError) {
                    membersError = "No se pudieron cargar los médicos: ${e.mensaje}"
                } finally {
                    membersLoading = false
                }
            }
        }
    }

    /** Crea las filas; las que fallan se quedan con su error para reintentar con «Agendar». */
    suspend fun scheduleRows(episodeId: String?, evolutionId: String?, afterEvolution: Boolean) {
        val now = agendaRows
        if (now.isEmpty()) return
        scheduling = true
        agendaNotice = null
        agendaNoticeError = false
        val extra = buildMap {
            episodeId?.let { put("episode_id", it) }
            evolutionId?.let { put("evolution_id", it) }
        }
        val failed = EventScheduling.schedule(api, now, pacienteId, extra)
        agendaRows = failed
        agendaNoticeError = failed.isNotEmpty()
        agendaNotice = EventScheduling.notice(now.size, failed.size, afterEvolution)
        scheduling = false
        if (failed.size < now.size) loadUpcoming()
    }

    fun saveEvolution(current: EvolutionDraft) {
        // Las filas por agendar se revisan ANTES: si una está incompleta no se guarda nada.
        if (canSchedule && agendaRows.isNotEmpty()) {
            val (checked, ok) = EventScheduling.validateRows(agendaRows)
            agendaRows = checked
            if (!ok) {
                draft = current.copy(error = "Revisa las citas y cirugías por agendar (marcadas en rojo)")
                return
            }
        }
        draft = current.copy(saving = true, error = null)
        scope.launch {
            draft = try {
                val evolutionId = if (current.isEdit) {
                    // Solo lo que cambió (PAPER §28.4.1); la fila armada va por episode_id.
                    api.editEvolution(current.evolutionId, current.episodeId, current.changes)
                    current.evolutionId
                } else api.addEvolution(
                    episodeId = current.episodeId,
                    fecha = current.fecha,
                    hallazgos = current.hallazgos,
                    diagnostico = current.diagnostico,
                    tratamiento = current.tratamiento,
                    observaciones = current.observaciones,
                    proximoControlFecha = current.proximoControlFecha,
                    proximoControlMotivo = current.proximoControlMotivo,
                ).evolutionId
                // La evolución ya quedó guardada: lo que falle al agendar queda en sus filas.
                if (canSchedule) scheduleRows(current.episodeId, evolutionId, afterEvolution = true)
                // La primera evolución también guarda la cita inicial, y editar la más nueva
                // cambia lo vigente del episodio: se vuelve a pedir todo.
                reloadCount++
                null
            } catch (e: ApiError) {
                current.copy(saving = false, error = "No se pudo guardar la evolución: ${e.mensaje}")
            }
        }
    }

    Column(Modifier.fillMaxSize()) {
        Surface(tonalElevation = 2.dp) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 4.dp),
            ) {
                Column(Modifier.weight(1f)) {
                    Text("Evolución del paciente", style = MaterialTheme.typography.titleSmall)
                    Text(
                        when {
                            !loaded -> "las citas de cada ficha: hallazgos, diagnóstico, tratamiento y observaciones"
                            groups.size == 1 -> "1 ficha"
                            else -> "${groups.size} fichas"
                        },
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                TextButton(onClick = { reloadCount++ }, enabled = !loading && !busy) { Text("Actualizar") }
                TextButton(onClick = { printing = true }, enabled = rows.isNotEmpty()) {
                    Icon(painterResource(R.drawable.ic_imprimir), contentDescription = null, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.size(6.dp))
                    Text("Imprimir")
                }
            }
        }
        if (loading) LinearProgressIndicator(Modifier.fillMaxWidth())
        when {
            error != null && rows.isEmpty() -> Column(Modifier.padding(24.dp)) {
                Text(error!!, color = MaterialTheme.colorScheme.error)
                TextButton(onClick = { reloadCount++ }, enabled = !loading) { Text("Reintentar") }
            }
            !loaded -> Text("Cargando la evolución…", modifier = Modifier.padding(24.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
            else -> LazyColumn(
                contentPadding = PaddingValues(12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.weight(1f),
            ) {
                error?.let { item(key = "error") { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) } }
                item(key = "header") {
                    EpisodeHeader(
                        open = open,
                        onOpenInFicha = { open?.let { onOpenEpisode(it.episodeId) } },
                        enabled = !busy,
                    )
                }
                if (open == null) {
                    item(key = "empty") {
                        Text(
                            "Este paciente todavía no tiene fichas registradas. «Imprimir» se habilita con la primera.",
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                } else {
                    // De la más vieja a la más nueva, que queda justo encima de «Próximo control».
                    val latestKey = open.latest?.rowKey
                    items(open.chronological, key = { it.rowKey }) { row ->
                        val editing = draft?.takeIf { it.isEdit && it.rowKey == row.rowKey }
                        if (editing != null) {
                            EvolutionForm(
                                draft = editing,
                                motivo = open.motivo,
                                api = api,
                                onChange = { draft = it },
                                onSave = { saveEvolution(editing) },
                                onCancel = { draft = null },
                            )
                        } else {
                            EvolutionCard(
                                row = row,
                                current = row.rowKey == latestKey,
                                formDisabledReason = EvolutionGrouping.editDisabledReason(draft != null, edit != null),
                                onOpenForm = { draft = EvolutionDraft.edit(row, discharged = open.discharged) },
                                edit = edit?.takeIf { it.rowKey == row.rowKey },
                                editDisabledReason = ObservationEdit.editDisabledReason(edit, row, addingEvolution = draft != null),
                                onStartEdit = { edit = ObservationEdit.start(row) },
                                onDraft = { text -> edit = edit?.copy(draft = text) },
                                onSave = { edit?.let(::saveObservations) },
                                onCancel = { edit = null },
                            )
                        }
                    }
                }
                open?.let { o ->
                    item(key = "next-control") {
                        NextControlBlock(
                            next = NextControl.of(o),
                            disabledReason = NextControl.editDisabledReason(o, busy),
                            onOpen = {
                                o.latest?.let { draft = EvolutionDraft.edit(it, discharged = o.discharged, focusNextControl = true) }
                            },
                        )
                    }
                }
                // «＋ Agregar evolución» va al pie, después de «Próximo control» (PAPER §28.4.1).
                item(key = "add") {
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Button(
                            onClick = { open?.let { draft = EvolutionDraft.start(it.episodeId) } },
                            enabled = addReason == null,
                            modifier = Modifier.semantics { contentDescription = addReason ?: "Agregar una evolución a esta ficha" },
                        ) { Text("＋ Agregar evolución") }
                        Text(
                            addReason?.takeIf { draft == null && edit == null }
                                ?: "Para un control de este motivo. Para otro motivo de consulta, «＋ Nueva consulta» en el menú del paciente.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
                draft?.takeIf { !it.isEdit }?.let { current ->
                    item(key = "draft") {
                        EvolutionForm(
                            draft = current,
                            motivo = groups.firstOrNull { it.episodeId == current.episodeId }?.motivo,
                            api = api,
                            onChange = { draft = it },
                            onSave = { saveEvolution(current) },
                            onCancel = { draft = null },
                        )
                    }
                }
                // Citas y cirugías: con el formulario abierto se agendan al guardarlo; si no, con
                // «Agendar». Sin `calendar:write` no se agenda nunca: no se muestra (permisos).
                if (canSchedule) {
                    item(key = "agenda") {
                        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            AgendarEventos(
                                rows = agendaRows,
                                onRowsChange = { agendaRows = it },
                                onAdd = { addAgendaRow() },
                                members = members,
                                membersLoading = membersLoading,
                                membersError = membersError,
                                busy = scheduling || draft?.saving == true,
                                hint = if (draft != null) "Se agendan al guardar la evolución. Cada participante recibe el aviso." else null,
                            )
                            if (draft == null && agendaRows.isNotEmpty()) {
                                Button(
                                    onClick = {
                                        val (checked, ok) = EventScheduling.validateRows(agendaRows)
                                        agendaRows = checked
                                        if (!ok) {
                                            agendaNoticeError = true
                                            agendaNotice = "Revisa las filas marcadas en rojo."
                                        } else {
                                            scope.launch { scheduleRows(open?.episodeId, null, afterEvolution = false) }
                                        }
                                    },
                                    enabled = !scheduling,
                                    modifier = Modifier.semantics {
                                        contentDescription = if (scheduling) "Agendando…" else "Agendar estas citas y cirugías sin escribir una evolución"
                                    },
                                ) { Text(if (scheduling) "Agendando…" else "Agendar") }
                            }
                        }
                    }
                }
                agendaNotice?.let { n ->
                    item(key = "agenda-notice") {
                        Text(
                            n,
                            style = MaterialTheme.typography.bodySmall,
                            color = if (agendaNoticeError) MaterialTheme.colorScheme.error else Color(0xFF047857),
                        )
                    }
                }
                // Próximas citas y cirugías del paciente (calendar:read), con enlace al Calendario.
                if (canSeeAgenda) {
                    item(key = "upcoming") {
                        UpcomingEvents(upcoming, upcomingLoading, upcomingError, onOpenCalendar)
                    }
                }
            }
        }
    }

    if (printing) {
        PrintDialog(titulo = "Ficha de evolución", onClose = { printing = false }) {
            EvolutionDocument(
                pacienteId = pacienteId,
                currentEpisode = open?.episodeId ?: currentEpisode,
                api = api,
                web = web,
                visible = true,
                onOpenEpisode = { id ->
                    printing = false
                    onOpenEpisode(id)
                },
            )
        }
    }
}

/** «Próximas citas y cirugías» del paciente (90 días), cada una con «Ver en el calendario». */
@Composable
private fun UpcomingEvents(events: List<CalendarEvent>, loading: Boolean, error: String?, onOpenCalendar: (LocalDate) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text("Próximas citas y cirugías", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
        when {
            error != null -> Text(error, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
            events.isEmpty() -> Text(
                if (loading) "Cargando…" else "Sin citas ni cirugías agendadas en los próximos 90 días",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        events.forEach { e ->
            val type = CalendarType.of(e.kind)
            val day = CalendarEvents.localDay(e)
            Surface(
                color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f),
                shape = MaterialTheme.shapes.small,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(start = 8.dp)) {
                    Column(Modifier.weight(1f).padding(vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text(
                                type.singular,
                                style = MaterialTheme.typography.labelSmall,
                                color = Color.White,
                                modifier = Modifier
                                    .background(type.color, RoundedCornerShape(50))
                                    .padding(horizontal = 6.dp),
                            )
                            Text(
                                "${day ?: "—"} · ${CalendarEvents.localTime(e.startsAt)}–${CalendarEvents.localTime(e.endsAt)}",
                                style = MaterialTheme.typography.labelMedium,
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                        Text(e.reason.ifBlank { e.title }, style = MaterialTheme.typography.bodySmall)
                        EventScheduling.upcomingMeta(e).takeIf { it.isNotEmpty() }?.let {
                            Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                    TextButton(onClick = { day?.let(onOpenCalendar) }, enabled = day != null) { Text("Ver en el calendario") }
                }
            }
        }
    }
}

/** La cabecera de la ficha abierta: motivo, fecha de apertura y estado (PAPER §28.4). */
@Composable
private fun EpisodeHeader(open: EpisodeEvolutions?, onOpenInFicha: () -> Unit, enabled: Boolean) {
    Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer),
        border = BorderStroke(2.dp, MaterialTheme.colorScheme.primary),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text("Ficha abierta", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
            if (open == null) {
                Text("Sin fichas", style = MaterialTheme.typography.titleMedium)
                Text(
                    "Abre una consulta para empezar la primera ficha.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            } else {
                Text(open.motivo ?: "Sin motivo registrado", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                Text(
                    "Abierta el ${open.openedOn ?: "—"} · ${EpisodeEvolutions.estadoLabel(open.estado)} · " +
                        if (open.count == 1) "1 evolución" else "${open.count} evoluciones",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            TextButton(onClick = onOpenInFicha, enabled = enabled && open != null) {
                Text("Ver en la sección Ficha")
            }
            if (open == null) {
                Text("No hay ficha que abrir", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

/** El formulario de «＋ Agregar evolución» (PAPER §28.4). */
@Composable
private fun EvolutionForm(
    draft: EvolutionDraft,
    motivo: String?,
    api: CepiApi,
    onChange: (EvolutionDraft) -> Unit,
    onSave: () -> Unit,
    onCancel: () -> Unit,
) {
    val enabled = !draft.saving
    val nextControlFocus = remember { FocusRequester() }
    LaunchedEffect(draft.focusNextControl) {
        // Abierto desde «Próximo control»: el foco (y el desplazamiento) va a ese campo.
        if (draft.focusNextControl) runCatching { nextControlFocus.requestFocus() }
    }
    Card(
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.primary),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                if (draft.isEdit) "Editar evolución" else "Nueva evolución",
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.Bold,
            )
            motivo?.let { Text("Ficha: $it", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }

            Etiqueta("Fecha de la cita")
            CampoFecha(draft.fecha, { onChange(draft.copy(fecha = it)) }, enabled)
            TextoLargo("Hallazgos", draft.hallazgos, "Lo que se encontró en la cita", enabled) { onChange(draft.copy(hallazgos = it)) }
            Etiqueta("Diagnóstico")
            CampoCIE10(
                CampoFormulario(etiqueta = "Diagnóstico"),
                draft.diagnostico,
                { onChange(draft.copy(diagnostico = it)) },
                api,
                enabled,
            )
            TextoLargo("Tratamiento", draft.tratamiento, "Lo indicado en esta cita", enabled) { onChange(draft.copy(tratamiento = it)) }
            TextoLargo("Observaciones", draft.observaciones, "Resumen de lo más importante", enabled) { onChange(draft.copy(observaciones = it)) }
            Etiqueta("Próximo control")
            // Con la ficha de alta la fecha no se puede fijar: el campo se ve, gris, con el motivo.
            CampoFecha(draft.proximoControlFecha, { onChange(draft.copy(proximoControlFecha = it)) }, enabled && !draft.discharged)
            if (draft.discharged) {
                Text(
                    "Ficha de alta: abre una consulta nueva para otro control",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            OutlinedTextField(
                value = draft.proximoControlMotivo,
                onValueChange = { onChange(draft.copy(proximoControlMotivo = it)) },
                enabled = enabled,
                singleLine = true,
                placeholder = { Text("Qué hacer en el próximo control") },
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                modifier = Modifier
                    .fillMaxWidth()
                    .focusRequester(nextControlFocus)
                    .semantics { contentDescription = "Qué hacer en el próximo control" },
            )
            draft.error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = onSave, enabled = draft.saveDisabledReason == null) {
                    Text(if (draft.saving) "Guardando…" else "Guardar")
                }
                OutlinedButton(onClick = onCancel, enabled = enabled) { Text("Cancelar") }
            }
            draft.saveDisabledReason?.takeIf { !draft.saving }?.let {
                Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

@Composable
private fun Etiqueta(texto: String) {
    Text(texto, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
private fun TextoLargo(etiqueta: String, valor: String, placeholder: String, enabled: Boolean, onChange: (String) -> Unit) {
    Etiqueta(etiqueta)
    OutlinedTextField(
        value = valor,
        onValueChange = onChange,
        enabled = enabled,
        placeholder = { Text(placeholder) },
        minLines = 2,
        maxLines = 8,
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
        modifier = Modifier
            .fillMaxWidth()
            .semantics { contentDescription = etiqueta },
    )
}

@Composable
private fun EvolutionCard(
    row: FilaEvolucion,
    /** La vigente: la más nueva, la que define el próximo control. */
    current: Boolean,
    /** Por qué tocar la tarjeta no abre su formulario; `null` si se puede. */
    formDisabledReason: String?,
    onOpenForm: () -> Unit,
    edit: ObservationEdit?,
    editDisabledReason: String?,
    onStartEdit: () -> Unit,
    onDraft: (String) -> Unit,
    onSave: () -> Unit,
    onCancel: () -> Unit,
) {
    Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = if (current) {
            BorderStroke(2.dp, MaterialTheme.colorScheme.primary)
        } else {
            BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant)
        },
        modifier = Modifier
            .fillMaxWidth()
            .clickable(enabled = formDisabledReason == null && edit == null, onClickLabel = "Editar esta evolución", onClick = onOpenForm),
    ) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(row.fecha ?: "—", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                if (row.esInicial == true || row.evolutionId == null) {
                    Text("Primera cita", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
                }
                if (current) {
                    Text("Vigente", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.Bold)
                }
            }
            Dato("Atendió", row.medico ?: if (row.especialista == null) "—" else null, vacio = row.medico == null && row.especialista == null)
            row.especialista?.let { Text("Especialista: $it", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            // PAPER §43.6: en la consulta respondida, el Dg que tenía el primario y el del especialista.
            DualDiagnosis.short(row.diagnosticoPrimario, row.diagnosticoEspecialista)?.let {
                Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            row.hallazgos?.takeIf { it.isNotBlank() }?.let { Dato("Hallazgos", it, vacio = false) }
            Dato("Diagnóstico clínico", row.diagnostico ?: "Sin diagnóstico", vacio = row.diagnostico == null)
            Dato("Diagnóstico histopatológico", row.histopathology ?: "Sin biopsia", vacio = row.histopathology == null)
            Dato("Tratamiento", row.tratamiento ?: "Sin tratamiento", vacio = row.tratamiento == null)
            if (row.proximoControlFecha != null || row.proximoControlMotivo != null) {
                Dato(
                    "Próximo control",
                    listOfNotNull(row.proximoControlFecha, row.proximoControlMotivo?.takeIf { it.isNotBlank() }).joinToString(" · "),
                    vacio = false,
                )
            }

            Text("Observaciones", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            if (edit != null) {
                OutlinedTextField(
                    value = edit.draft,
                    onValueChange = onDraft,
                    enabled = !edit.saving,
                    placeholder = { Text("Resumen de lo más importante de esta cita") },
                    minLines = 3,
                    maxLines = 8,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                    modifier = Modifier
                        .fillMaxWidth()
                        .semantics { contentDescription = "Observaciones" },
                )
                edit.error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = onSave, enabled = edit.saveDisabledReason == null) {
                        Text(if (edit.saving) "Guardando…" else "Guardar")
                    }
                    OutlinedButton(onClick = onCancel, enabled = !edit.saving) { Text("Cancelar") }
                    if (edit.unchanged && !edit.saving) {
                        Text("No hay cambios que guardar", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            } else {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        row.observaciones ?: "Sin observaciones",
                        style = MaterialTheme.typography.bodyMedium,
                        color = if (row.observaciones == null) MaterialTheme.colorScheme.outline else MaterialTheme.colorScheme.onSurface,
                        modifier = Modifier.weight(1f),
                    )
                    TextButton(
                        onClick = onStartEdit,
                        enabled = editDisabledReason == null,
                        modifier = Modifier.semantics {
                            contentDescription = editDisabledReason ?: "Editar las observaciones de esta cita"
                        },
                    ) { Text("✏️") }
                }
                editDisabledReason?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            }
            if (edit == null) {
                Text(
                    formDisabledReason ?: "Toca la tarjeta para editar esta evolución",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

@Composable
private fun Dato(etiqueta: String, valor: String?, vacio: Boolean) {
    Column {
        Text(etiqueta, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        valor?.let {
            Text(it, style = MaterialTheme.typography.bodyMedium, color = if (vacio) MaterialTheme.colorScheme.outline else MaterialTheme.colorScheme.onSurface)
        }
    }
}

@Composable
private fun NextControlBlock(next: NextControl, disabledReason: String?, onOpen: () -> Unit) {
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(enabled = disabledReason == null, onClickLabel = "Editar el próximo control", onClick = onOpen),
    ) {
        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text("Próximo control", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
            if (next.date == null) {
                Text(next.emptyText.orEmpty(), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            } else {
                val status = next.status!!
                Text(
                    "${ec.cepi.telemedicina.controles.FollowUpSchedule.longDate(next.date)} · ${status.label}",
                    style = MaterialTheme.typography.bodyMedium,
                    color = if (status == NextControlStatus.Overdue) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
                    fontWeight = if (status == NextControlStatus.Overdue) FontWeight.Bold else null,
                )
            }
            next.motivo?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
            Text(
                disabledReason ?: "Toca para cambiar el próximo control",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}
