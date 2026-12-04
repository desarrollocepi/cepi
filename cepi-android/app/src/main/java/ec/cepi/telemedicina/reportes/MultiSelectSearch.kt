package ec.cepi.telemedicina.reportes

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.InputChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import ec.cepi.telemedicina.api.ApiError
import kotlinx.coroutines.delay

/**
 * Selección múltiple con búsqueda (`MultiSelectSearch.vue`): los elegidos como chips que se
 * quitan con ✕ y «Elegir…» abre la lista con su buscador. Con `options` filtra en local; con
 * `search`, pregunta al servidor desde 2 letras. OR entre los elegidos, AND con lo demás.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun MultiSelectSearch(
    label: String,
    selected: List<Choice>,
    onChange: (List<Choice>) -> Unit,
    placeholder: String,
    emptyText: String,
    options: List<Choice>? = null,
    loading: Boolean = false,
    loadingText: String = "Cargando…",
    error: String? = null,
    search: (suspend (String) -> List<Choice>)? = null,
) {
    var open by remember { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (selected.isNotEmpty()) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                selected.forEach { c ->
                    InputChip(
                        selected = true,
                        onClick = { onChange(selected - c) },
                        label = { Text(c.label, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                        trailingIcon = { Text("✕") },
                    )
                }
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            OutlinedButton(onClick = { open = true }, modifier = Modifier.weight(1f)) {
                Text(if (selected.isEmpty()) "Todos · Elegir…" else "Elegir más…", maxLines = 1)
            }
            TextButton(onClick = { onChange(emptyList()) }, enabled = selected.isNotEmpty()) { Text("Quitar todos") }
        }
        error?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.error) }
    }
    if (open) {
        var query by remember { mutableStateOf("") }
        var remote by remember { mutableStateOf<List<Choice>>(emptyList()) }
        var searching by remember { mutableStateOf(false) }
        var searchError by remember { mutableStateOf<String?>(null) }
        if (search != null) {
            LaunchedEffect(query) {
                val t = query.trim()
                if (t.length < 2) {
                    remote = emptyList()
                    return@LaunchedEffect
                }
                delay(300)
                searching = true
                searchError = null
                try {
                    remote = search(t)
                } catch (e: ApiError) {
                    searchError = "No se pudo buscar: ${e.mensaje}"
                } finally {
                    searching = false
                }
            }
        }
        val t = ReportQuery.normalize(query)
        val shown = if (search != null) {
            remote
        } else {
            options.orEmpty().filter { t.isEmpty() || ReportQuery.normalize("${it.label} ${it.value} ${it.hint.orEmpty()}").contains(t) }
        }
        val chosenIds = selected.map { it.value }.toSet()
        AlertDialog(
            onDismissRequest = { open = false },
            title = { Text(label) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    OutlinedTextField(
                        value = query,
                        onValueChange = { query = it },
                        placeholder = { Text(placeholder) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    when {
                        search == null && loading -> Status(loadingText)
                        searching -> Status("Buscando…")
                        searchError != null -> Status(searchError!!)
                        search != null && query.trim().length < 2 -> Status("Escribe al menos 2 letras")
                        shown.isEmpty() -> Status(emptyText)
                    }
                    LazyColumn(Modifier.heightIn(max = 360.dp)) {
                        items(shown, key = { it.value }) { c ->
                            val on = c.value in chosenIds
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable { onChange(if (on) selected.filter { it.value != c.value } else selected + c) },
                            ) {
                                Checkbox(checked = on, onCheckedChange = null, modifier = Modifier.padding(8.dp))
                                Column(Modifier.weight(1f)) {
                                    Text(c.label)
                                    c.hint?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                                }
                            }
                        }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { open = false }) { Text("Listo") } },
        )
    }
}

@Composable
private fun Status(text: String) {
    Text(text, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
}
