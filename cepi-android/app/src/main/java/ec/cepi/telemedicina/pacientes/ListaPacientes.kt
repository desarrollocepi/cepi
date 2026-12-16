package ec.cepi.telemedicina.pacientes

import androidx.activity.compose.ReportDrawnWhen
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Clear
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.currentStateAsState
import ec.cepi.telemedicina.R
import ec.cepi.telemedicina.api.ApiError
import ec.cepi.telemedicina.api.CepiApi
import ec.cepi.telemedicina.api.Debouncer
import ec.cepi.telemedicina.api.LiveStream
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import ec.cepi.telemedicina.app.Aviso
import ec.cepi.telemedicina.app.Sesion
import kotlinx.coroutines.delay
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import kotlinx.coroutines.launch

/** Lista de pacientes con búsqueda local. Equivale a ChatList.vue y a `PacientesView.swift`. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ListaPacientes(
    sesion: Sesion,
    /** Los avisos en vivo (PAPER §43.2): la lista se relee cuando otro cambia algo. */
    live: LiveStream,
    modelo: PacientesModelo,
    relleno: PaddingValues,
    /** El paciente y la sección en la que abre: 0 chat, 1 ficha, 2 imágenes. */
    alAbrir: (String, Int) -> Unit,
    alFallar: (String) -> Unit,
) {
    val alcance = rememberCoroutineScope()
    val portapapeles = LocalClipboardManager.current
    var busqueda by rememberSaveable { mutableStateOf("") }
    var refrescando by remember { mutableStateOf(false) }
    var aBorrar by remember { mutableStateOf<FilaPaciente?>(null) }
    /** El paciente cuyo seguimiento está abierto (PAPER §38.7). */
    var followUp by remember { mutableStateOf<FilaPaciente?>(null) }
    var estadoElegido by rememberSaveable { mutableStateOf<EstadoFicha?>(null) }
    // PAPER §39: la lista arranca en «Mis pacientes».
    var scope by rememberSaveable { mutableStateOf(PatientScope.Mine) }
    // «Sin leer» (PAPER §43.4): solo los pacientes con movimiento de otros que no vi.
    var onlyUnread by rememberSaveable { mutableStateOf(false) }
    val puedeBorrar = sesion.usuario?.puede(CepiApi.PERMISO_BORRAR_PACIENTE) == true

    // Recarga al volver a primer plano y al cambiar de organización. Con el stream en vivo
    // (PAPER §43.2) se relee al momento cuando otro cambia algo; el sondeo de 20 s queda de
    // respaldo y, con el stream conectado, se espacia a 60 s por si un aviso se perdió.
    val ciclo by LocalLifecycleOwner.current.lifecycle.currentStateAsState()
    val visible = ciclo.isAtLeast(Lifecycle.State.RESUMED)
    val organizacion = sesion.usuario?.orgActiva
    LaunchedEffect(visible, organizacion) {
        modelo.usarOrganizacion(organizacion)
        if (!visible) return@LaunchedEffect
        // Al volver a la lista siempre se relee: con un paciente abierto la lista no escuchaba.
        modelo.cargar(sesion.api)
        while (true) {
            delay(20_000)
            if (!live.connected || System.currentTimeMillis() - modelo.lastLoadAt >= 60_000) modelo.cargar(sesion.api)
        }
    }
    LaunchedEffect(visible, organizacion) {
        if (!visible) return@LaunchedEffect
        val reload = Debouncer(this, waitMs = 400) { modelo.cargar(sesion.api) }
        try {
            live.changes.collect { reload.trigger() }
        } finally {
            reload.cancel()
        }
    }
    // El arranque en frío termina cuando la lista está a la vista (PAPER §25.5).
    ReportDrawnWhen { modelo.cargado }

    val filas = remember(modelo.filas, modelo.asignaciones, modelo.mine, modelo.unread, busqueda, estadoElegido, scope, onlyUnread) {
        modelo.filtradas(busqueda, estadoElegido, scope = scope, onlyUnread = onlyUnread)
    }
    val unreadCount = remember(modelo.filas, modelo.mine, modelo.unread, scope) { modelo.unreadCount(scope) }
    // Sin nada por leer, el chip se suelta solo: la lista no se queda vacía por un filtro gris.
    LaunchedEffect(unreadCount) { if (unreadCount == 0) onlyUnread = false }
    val conteo = remember(modelo.filas, modelo.asignaciones, modelo.mine, scope) { modelo.conteoPorEstado(scope) }
    val scopeCounts = remember(modelo.filas, modelo.mine) { modelo.scopeCounts() }

    Column(
        Modifier
            .padding(relleno)
            .fillMaxSize(),
    ) {
        OutlinedTextField(
            value = busqueda,
            onValueChange = { busqueda = it },
            placeholder = { Text("Buscar paciente o cédula") },
            leadingIcon = { Icon(Icons.Filled.Search, contentDescription = null) },
            trailingIcon = {
                IconButton(onClick = { busqueda = "" }, enabled = busqueda.isNotEmpty()) {
                    Icon(Icons.Filled.Clear, contentDescription = "Borrar búsqueda")
                }
            },
            singleLine = true,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search, autoCorrectEnabled = false),
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 8.dp),
        )

        ScopeFilter(
            selected = scope,
            counts = scopeCounts,
            enabled = modelo.cargado,
            onSelect = { scope = it },
        )
        UnreadFilter(
            count = unreadCount,
            selected = onlyUnread,
            enabled = modelo.cargado,
            onToggle = { onlyUnread = !onlyUnread },
        )
        FiltroEstados(
            elegido = estadoElegido,
            conteo = conteo,
            total = conteo.values.sum(),
            habilitado = modelo.cargado,
            alElegir = { estadoElegido = it },
        )

        Box(
            Modifier
                .weight(1f)
                .fillMaxWidth(),
        ) {
            PullToRefreshBox(
                isRefreshing = refrescando,
                onRefresh = {
                    refrescando = true
                    alcance.launch {
                        modelo.cargar(sesion.api)
                        refrescando = false
                    }
                },
                modifier = Modifier.fillMaxSize(),
            ) {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 8.dp)) {
                    items(filas, key = { it.id }) { fila ->
                        FilaPacienteVista(
                            fila = fila,
                            revision = modelo.revision[fila.id],
                            unread = modelo.unread[fila.id] ?: 0,
                            asignacion = modelo.asignaciones[fila.id],
                            estado = modelo.estado(fila.id),
                            puedeBorrar = puedeBorrar,
                            alAbrir = { seccion -> alAbrir(fila.id, seccion) },
                            alCopiarCedula = { fila.cedula?.let { portapapeles.setText(AnnotatedString(it)) } },
                            alBorrar = { aBorrar = fila },
                            alSeguimiento = { followUp = fila },
                        )
                    }
                }
            }

            val error = modelo.error
            when {
                sesion.cambiandoOrganizacion -> Espera("Cambiando de organización…")
                !modelo.cargado && error != null -> Surface(Modifier.fillMaxSize()) {
                    Aviso(
                        icono = rememberVectorPainter(Icons.Filled.Warning),
                        titulo = "No se pudo cargar la lista",
                        descripcion = error,
                    ) {
                        TextButton(onClick = { alcance.launch { modelo.cargar(sesion.api) } }) { Text("Reintentar") }
                    }
                }
                !modelo.cargado -> Espera("Cargando pacientes…")
                // PAPER §39: sin pacientes míos, «Mis pacientes · 0» sigue elegible y lo dice.
                filas.isEmpty() && busqueda.isBlank() && scope == PatientScope.Mine &&
                    (scopeCounts[PatientScope.Mine] ?: 0) == 0 -> Aviso(
                    icono = painterResource(R.drawable.ic_grupo),
                    titulo = "Sin pacientes a tu cargo",
                    descripcion = "Todavía no tienes pacientes a tu cargo. Mira «Todos».",
                )
                filas.isEmpty() && estadoElegido != null && busqueda.isBlank() -> Aviso(
                    icono = rememberVectorPainter(Icons.Filled.Search),
                    titulo = "Ningún paciente en «${estadoElegido?.etiqueta}»",
                    descripcion = "Elige otro estado o «Cualquier estado».",
                )
                // Todos los que hay están de alta desde antes de hoy (PAPER §35).
                filas.isEmpty() && busqueda.isBlank() && modelo.filas.isNotEmpty() -> Aviso(
                    icono = painterResource(R.drawable.ic_grupo),
                    titulo = "Ningún paciente activo",
                    descripcion = "Los dados de alta y las consultas cerradas están en los filtros «Alta» y «Cerrada», o buscándolos.",
                )
                filas.isEmpty() && busqueda.isBlank() -> Aviso(
                    icono = painterResource(R.drawable.ic_grupo),
                    titulo = "No hay pacientes",
                    descripcion = "Crea el primero con el botón de alta.",
                )
                filas.isEmpty() -> Aviso(
                    icono = rememberVectorPainter(Icons.Filled.Search),
                    titulo = "Sin resultados",
                    descripcion = "Ningún paciente coincide con «${busqueda.trim()}».",
                )
            }
        }
    }

    followUp?.let { fila ->
        FollowUpDialog(
            nombre = fila.nombre,
            asignacion = modelo.asignaciones[fila.id],
            onDismiss = { followUp = null },
            onOpen = {
                followUp = null
                alAbrir(fila.id, PAGE_CHAT)
            },
        )
    }

    aBorrar?.let { fila ->
        AlertDialog(
            onDismissRequest = { aBorrar = null },
            title = { Text("¿Archivar a ${fila.nombre}?") },
            text = {
                Text(
                    "El paciente deja de aparecer en las listas. Su historia clínica se conserva, y si " +
                        "se lo crea de nuevo con la misma cédula vuelve con lo que tenía.",
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    aBorrar = null
                    alcance.launch {
                        try {
                            sesion.api.eliminarPaciente(fila.id)
                            modelo.cargar(sesion.api)
                        } catch (e: ApiError) {
                            alFallar("No se pudo archivar a ${fila.nombre}: ${e.mensaje}")
                        }
                    }
                }) { Text("Archivar") }
            },
            dismissButton = { TextButton(onClick = { aBorrar = null }) { Text("Cancelar") } },
        )
    }
}

/**
 * Espera a pantalla completa. El `Surface` tapa y además bloquea los toques: mientras cambia de
 * org, la lista de la anterior no se puede tocar.
 */
@Composable
private fun Espera(texto: String) {
    Surface(color = MaterialTheme.colorScheme.background.copy(alpha = 0.9f), modifier = Modifier.fillMaxSize()) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically),
        ) {
            CircularProgressIndicator()
            Text(texto, style = MaterialTheme.typography.bodyMedium)
        }
    }
}

/**
 * El alcance de la lista (PAPER §39): «Mis pacientes» o «Todos», con su cuenta. Uno siempre está
 * elegido; «Mis pacientes · 0» sigue elegible.
 */
@Composable
private fun ScopeFilter(
    selected: PatientScope,
    counts: Map<PatientScope, Int>,
    enabled: Boolean,
    onSelect: (PatientScope) -> Unit,
) {
    Row(
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        modifier = Modifier
            .fillMaxWidth()
            .horizontalScroll(rememberScrollState())
            .padding(horizontal = 16.dp),
    ) {
        PatientScope.entries.forEach { option ->
            FilterChip(
                selected = selected == option,
                onClick = { onSelect(option) },
                enabled = enabled,
                label = { Text("${option.label} · ${counts[option] ?: 0}") },
            )
        }
    }
}

/**
 * «Sin leer · N» (PAPER §43.4): lo que otros movieron desde que lo abrí, independiente del
 * estado. Con N = 0 queda gris y lo dice; nunca se esconde.
 */
@Composable
private fun UnreadFilter(count: Int, selected: Boolean, enabled: Boolean, onToggle: () -> Unit) {
    val reason = if (count > 0) "Ver solo los pacientes con movimiento que no viste" else "Nada nuevo: ya viste todo lo que otros movieron"
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp),
    ) {
        FilterChip(
            selected = selected,
            onClick = onToggle,
            enabled = enabled && (count > 0 || selected),
            leadingIcon = { Box(Modifier.size(8.dp).background(UNREAD_BLUE, CircleShape)) },
            label = { Text("Sin leer · $count") },
            modifier = Modifier.semantics { contentDescription = "Sin leer · $count. $reason" },
        )
    }
}

/**
 * Los estados de la ficha como filtro, debajo del buscador. Cada chip lleva su LED y cuántos
 * pacientes hay: es también la leyenda de los colores. Un estado sin pacientes se ve gris, no se
 * esconde (nunca ocultes un botón). Tocar el elegido lo suelta.
 */
@Composable
private fun FiltroEstados(
    elegido: EstadoFicha?,
    conteo: Map<EstadoFicha, Int>,
    total: Int,
    habilitado: Boolean,
    alElegir: (EstadoFicha?) -> Unit,
) {
    Row(
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        modifier = Modifier
            .fillMaxWidth()
            .horizontalScroll(rememberScrollState())
            .padding(horizontal = 16.dp),
    ) {
        FilterChip(
            selected = elegido == null,
            onClick = { alElegir(null) },
            enabled = habilitado,
            label = { Text("Cualquier estado · $total") },
        )
        EstadoFicha.entries.forEach { estado ->
            val cuantos = conteo[estado] ?: 0
            FilterChip(
                selected = elegido == estado,
                onClick = { alElegir(if (elegido == estado) null else estado) },
                enabled = habilitado && (cuantos > 0 || elegido == estado),
                leadingIcon = { LedEstado(estado, tamano = 10.dp) },
                label = { Text("${estado.etiqueta} · $cuantos") },
            )
        }
    }
}
