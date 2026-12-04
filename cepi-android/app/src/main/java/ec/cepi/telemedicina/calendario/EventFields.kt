package ec.cepi.telemedicina.calendario

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimePicker
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.material3.AlertDialog
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import ec.cepi.telemedicina.api.MiembroGrupo
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale

private val SURGEON_PURPLE = Color(0xFF9333EA)
private val DATE_TEXT = DateTimeFormatter.ofPattern("EEE d MMM yyyy", Locale.forLanguageTag("es"))

/**
 * Los campos comunes de una cita o cirugía (PAPER §40.5, `EventFields.vue`): tipo, fecha, hora,
 * duración, médicos, motivo y notas. Sin «Lugar». Los usan el formulario del Calendario y cada
 * fila de «Agendar citas y cirugías» en Evolución.
 */
@Composable
fun EventFields(
    row: EventRow,
    onChange: (EventRow) -> Unit,
    members: List<MiembroGrupo>,
    membersLoading: Boolean,
    membersError: String?,
    /** Reprogramar no cambia el tipo (el PATCH no lo acepta). */
    kindLocked: Boolean = false,
    enabled: Boolean = true,
) {
    var doctorFilter by remember { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Picker(
                label = "Tipo",
                value = row.kind.label,
                options = EventKind.entries.map { it.label },
                enabled = enabled && !kindLocked,
                reason = if (kindLocked) "Al reprogramar no se cambia el tipo: cancela y agenda otro" else null,
                modifier = Modifier.weight(1f),
            ) { i -> onChange(CalendarEvents.withKind(row, EventKind.entries[i])) }
            val durations = CalendarEvents.durations(row.duration)
            Picker(
                label = "Duración",
                value = CalendarEvents.durationText(row.duration),
                options = durations.map(CalendarEvents::durationText),
                enabled = enabled,
                modifier = Modifier.weight(1f),
            ) { i -> onChange(row.copy(duration = durations[i])) }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            DateField("Fecha", row.date, enabled, Modifier.weight(1.4f)) { onChange(row.copy(date = it)) }
            TimeField("Hora", row.time, enabled, Modifier.weight(1f)) { onChange(row.copy(time = it)) }
        }

        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Médicos", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
                if (row.kind == EventKind.Surgery) {
                    Text(
                        "  (el primero que marques es el cirujano)",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
            OutlinedTextField(
                value = doctorFilter,
                onValueChange = { doctorFilter = it },
                placeholder = { Text("Filtrar por nombre") },
                singleLine = true,
                enabled = enabled,
                modifier = Modifier.fillMaxWidth(),
            )
            when {
                membersLoading -> Hint("Cargando médicos…")
                membersError != null -> Hint(membersError, MaterialTheme.colorScheme.error)
            }
            val t = CalendarBoard.normalize(doctorFilter)
            // Los marcados siempre se ven, aunque el filtro no los nombre.
            val visible = members.filter { m ->
                t.isEmpty() || m.usuario in row.doctors || CalendarBoard.normalize("${m.nombre.orEmpty()} ${m.email.orEmpty()}").contains(t)
            }
            Column(
                Modifier
                    .fillMaxWidth()
                    .heightIn(max = 180.dp)
                    .border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(6.dp))
                    .verticalScroll(rememberScrollState()),
            ) {
                visible.forEach { m ->
                    val checked = m.usuario in row.doctors
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(if (checked) MaterialTheme.colorScheme.primary.copy(alpha = 0.08f) else Color.Transparent)
                            .clickable(enabled = enabled) { onChange(CalendarEvents.toggleDoctor(row, m.usuario)) }
                            .padding(end = 8.dp),
                    ) {
                        Checkbox(checked = checked, onCheckedChange = { onChange(CalendarEvents.toggleDoctor(row, m.usuario)) }, enabled = enabled)
                        Text(
                            m.nombre?.takeIf { it.isNotBlank() } ?: m.email ?: m.usuario,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f),
                        )
                        if (row.kind == EventKind.Surgery && row.doctors.firstOrNull() == m.usuario) {
                            Text(
                                "cirujano",
                                style = MaterialTheme.typography.labelSmall,
                                color = Color.White,
                                modifier = Modifier
                                    .background(SURGEON_PURPLE, RoundedCornerShape(50))
                                    .padding(horizontal = 6.dp),
                            )
                        }
                    }
                }
                if (visible.isEmpty() && !membersLoading) {
                    Hint("Ningún médico coincide", modifier = Modifier.padding(8.dp))
                }
            }
        }

        OutlinedTextField(
            value = row.reason,
            onValueChange = { onChange(row.copy(reason = it.take(200))) },
            label = { Text(row.kind.reasonLabel) },
            placeholder = { Text(row.kind.reasonPlaceholder) },
            singleLine = true,
            enabled = enabled,
            modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(
            value = row.notes,
            onValueChange = { onChange(row.copy(notes = it.take(2000))) },
            label = { Text("Notas") },
            minLines = 2,
            enabled = enabled,
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

@Composable
private fun Hint(text: String, color: Color = MaterialTheme.colorScheme.onSurfaceVariant, modifier: Modifier = Modifier) {
    Text(text, style = MaterialTheme.typography.bodySmall, color = color, modifier = modifier)
}

/** Un selector de una lista corta con su etiqueta encima. */
@Composable
fun Picker(
    label: String,
    value: String,
    options: List<String>,
    enabled: Boolean,
    modifier: Modifier = Modifier,
    reason: String? = null,
    onSelect: (Int) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    Column(modifier) {
        Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Box {
            OutlinedButton(
                onClick = { open = true },
                enabled = enabled,
                modifier = Modifier
                    .fillMaxWidth()
                    .semantics { if (reason != null) contentDescription = "$label: $value. $reason" },
            ) {
                Text(value, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                Icon(Icons.Filled.ArrowDropDown, contentDescription = null)
            }
            DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                options.forEachIndexed { i, o ->
                    DropdownMenuItem(text = { Text(o) }, onClick = {
                        open = false
                        onSelect(i)
                    })
                }
            }
        }
        reason?.let { Hint(it) }
    }
}

/** Fecha con el selector del sistema. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DateField(label: String, date: LocalDate?, enabled: Boolean, modifier: Modifier = Modifier, onChange: (LocalDate) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Column(modifier) {
        Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        OutlinedButton(onClick = { open = true }, enabled = enabled, modifier = Modifier.fillMaxWidth()) {
            Text(date?.let { DATE_TEXT.format(it).replace(".", "") } ?: "Elegir fecha", maxLines = 1)
        }
    }
    if (open) {
        // El DatePicker trabaja en milisegundos UTC; el día no tiene zona.
        val state = rememberDatePickerState(
            initialSelectedDateMillis = (date ?: LocalDate.now()).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli(),
        )
        DatePickerDialog(
            onDismissRequest = { open = false },
            confirmButton = {
                TextButton(onClick = {
                    state.selectedDateMillis?.let { onChange(Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate()) }
                    open = false
                }) { Text("Aceptar") }
            },
            dismissButton = { TextButton(onClick = { open = false }) { Text("Cancelar") } },
        ) { DatePicker(state) }
    }
}

/** Hora (24 h) con el selector del sistema. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TimeField(label: String, time: LocalTime?, enabled: Boolean, modifier: Modifier = Modifier, onChange: (LocalTime) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Column(modifier) {
        Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        OutlinedButton(onClick = { open = true }, enabled = enabled, modifier = Modifier.fillMaxWidth()) {
            Text(CalendarEvents.hourText(time))
        }
    }
    if (open) {
        val state = rememberTimePickerState(initialHour = time?.hour ?: 9, initialMinute = time?.minute ?: 0, is24Hour = true)
        AlertDialog(
            onDismissRequest = { open = false },
            confirmButton = {
                TextButton(onClick = {
                    onChange(LocalTime.of(state.hour, state.minute))
                    open = false
                }) { Text("Aceptar") }
            },
            dismissButton = { TextButton(onClick = { open = false }) { Text("Cancelar") } },
            text = { TimePicker(state) },
        )
    }
}
