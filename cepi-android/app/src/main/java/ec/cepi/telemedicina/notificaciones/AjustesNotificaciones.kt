package ec.cepi.telemedicina.notificaciones

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import ec.cepi.telemedicina.api.ApiError
import ec.cepi.telemedicina.api.CepiApi
import ec.cepi.telemedicina.api.NotificationEvent
import ec.cepi.telemedicina.api.NotificationScope
import kotlinx.coroutines.launch

/**
 * La configuración de avisos (PAPER §43.3), espejo de `AjustesNotificaciones.vue`: los
 * obligatorios por permiso se ven encendidos y grises con su motivo; los demás, con su
 * interruptor y de quiénes (mis pacientes / toda la organización).
 */
class NotificationSettingsModel(private val api: CepiApi) {
    var loading: Boolean by mutableStateOf(true)
        private set
    var error: String? by mutableStateOf(null)
        private set
    var orgId: String? by mutableStateOf(null)
        private set
    var events: List<NotificationEvent> by mutableStateOf(emptyList())
        private set
    var scopes: List<NotificationScope> by mutableStateOf(emptyList())
        private set
    /** Los eventos que se están guardando. */
    var saving: Set<String> by mutableStateOf(emptySet())
        private set
    /** El error de guardado de cada evento. */
    var failures: Map<String, String> by mutableStateOf(emptyMap())
        private set

    val defaultScope: String get() = defaultScope(scopes)

    suspend fun load() {
        loading = true
        error = null
        try {
            val r = api.notificationSettings()
            orgId = r.orgId
            events = r.events
            scopes = r.scopes
        } catch (e: ApiError) {
            error = "No se pudo leer la configuración: ${e.mensaje}"
        } finally {
            loading = false
        }
    }

    suspend fun save(event: NotificationEvent, subscribed: Boolean, scope: String?) {
        saving = saving + event.event
        failures = failures - event.event
        try {
            val r = api.setNotificationSubscription(event.event, subscribed, scope)
            events = events.map { if (it.event == event.event) it.copy(subscribed = r.subscribed, scope = r.scope) else it }
        } catch (e: ApiError) {
            failures = failures + (event.event to "No se guardó: ${e.mensaje}")
        } finally {
            saving = saving - event.event
        }
    }

    suspend fun toggle(event: NotificationEvent, on: Boolean) = save(event, on, event.scope ?: defaultScope)

    suspend fun changeScope(event: NotificationEvent, scope: String) = save(event, true, scope)

    companion object {
        const val MY_PATIENTS = "mis_pacientes"

        fun defaultScope(scopes: List<NotificationScope>): String =
            if (scopes.any { it.scope == MY_PATIENTS }) MY_PATIENTS else scopes.firstOrNull()?.scope.orEmpty()

        /** El texto de debajo del nombre del evento. */
        fun detail(e: NotificationEvent): String = when {
            e.always -> "🔒 ${e.alwaysReason.orEmpty()}"
            !e.mandatoryReason.isNullOrBlank() -> e.mandatoryReason
            else -> "Solo si te suscribes."
        }

        fun switchLabel(e: NotificationEvent): String = when {
            e.always -> "Siempre"
            e.subscribed -> "Suscrito"
            else -> "Suscribirme"
        }

        /** Lo que dice el interruptor a quien lo toca (el `title` de la web). */
        fun switchHint(e: NotificationEvent): String = when {
            e.always -> e.alwaysReason.orEmpty()
            !e.subscribable -> "A este aviso no se puede suscribir"
            e.subscribed -> "Dejar de recibirlo cuando no te nombra"
            else -> "Recibirlo aunque no te nombre"
        }

        fun switchEnabled(e: NotificationEvent, saving: Boolean): Boolean = !e.always && e.subscribable && !saving

        fun scopeEnabled(e: NotificationEvent, saving: Boolean): Boolean = !e.always && e.subscribed && !saving

        fun scopeHint(e: NotificationEvent): String =
            if (e.subscribed) "De quiénes te llega" else "Suscríbete para elegir de quiénes te llega"
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NotificationSettingsScreen(api: CepiApi, organization: String?, onClose: () -> Unit) {
    val model = remember(organization) { NotificationSettingsModel(api) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(model) { model.load() }

    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Scaffold(
            topBar = {
                TopAppBar(
                    title = { Text("Notificaciones") },
                    navigationIcon = {
                        IconButton(onClick = onClose) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Volver") }
                    },
                )
            },
        ) { padding ->
            LazyColumn(
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier
                    .padding(padding)
                    .fillMaxSize(),
            ) {
                item(key = "sub") {
                    Text(
                        "Algunas te llegan siempre: cuando el caso te nombra (te lo derivan, lo enviaste, eres el " +
                            "responsable). Además puedes elegir enterarte de lo demás, de tus pacientes o de toda la " +
                            "organización.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                val error = model.error
                when {
                    model.loading -> item(key = "loading") {
                        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { CircularProgressIndicator(Modifier.padding(16.dp)) }
                    }
                    error != null -> item(key = "error") {
                        Column {
                            Text(error, color = MaterialTheme.colorScheme.error)
                            TextButton(onClick = { scope.launch { model.load() } }) { Text("Reintentar") }
                        }
                    }
                    model.orgId == null -> item(key = "noorg") {
                        Text(
                            "Elige una organización arriba: los avisos se configuran para cada una.",
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    else -> items(model.events, key = { it.event }) { e ->
                        EventRow(
                            event = e,
                            scopes = model.scopes,
                            defaultScope = model.defaultScope,
                            saving = e.event in model.saving,
                            failure = model.failures[e.event],
                            onToggle = { on -> scope.launch { model.toggle(e, on) } },
                            onScope = { s -> scope.launch { model.changeScope(e, s) } },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun EventRow(
    event: NotificationEvent,
    scopes: List<NotificationScope>,
    defaultScope: String,
    saving: Boolean,
    failure: String?,
    onToggle: (Boolean) -> Unit,
    onScope: (String) -> Unit,
) {
    var menu by remember { mutableStateOf(false) }
    val currentScope = event.scope ?: defaultScope
    OutlinedCard(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(event.label.ifBlank { event.event }, fontWeight = FontWeight.Bold)
            Text(NotificationSettingsModel.detail(event), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Switch(
                    checked = event.always || event.subscribed,
                    onCheckedChange = onToggle,
                    enabled = NotificationSettingsModel.switchEnabled(event, saving),
                    modifier = Modifier.semantics { contentDescription = NotificationSettingsModel.switchHint(event) },
                )
                Text(NotificationSettingsModel.switchLabel(event), style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
                Box {
                    OutlinedButton(
                        onClick = { menu = true },
                        enabled = NotificationSettingsModel.scopeEnabled(event, saving),
                        modifier = Modifier.semantics { contentDescription = NotificationSettingsModel.scopeHint(event) },
                    ) {
                        Text(scopes.firstOrNull { it.scope == currentScope }?.label ?: currentScope)
                    }
                    DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                        scopes.forEach { s ->
                            DropdownMenuItem(
                                text = { Text(s.label) },
                                onClick = {
                                    menu = false
                                    if (s.scope != event.scope) onScope(s.scope)
                                },
                            )
                        }
                    }
                }
            }
            if (!event.subscribed && !event.always) {
                Text(NotificationSettingsModel.scopeHint(event), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            failure?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
        }
    }
}
