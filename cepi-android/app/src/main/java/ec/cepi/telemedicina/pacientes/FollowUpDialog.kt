package ec.cepi.telemedicina.pacientes

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import ec.cepi.telemedicina.api.Asignacion
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * Seguimiento de la consulta vigente (PAPER §38.7, obs. del Dr. Palacios del 16/12): en qué
 * estado está y quién lo dejó así, quién la tiene a cargo, a quién está derivada y quién ya la
 * revisó. Igual que `SeguimientoConsulta.vue` y `FollowUpSheet.swift`. Sale de la lista: no
 * hace otra llamada.
 */
@Composable
fun FollowUpDialog(nombre: String, asignacion: Asignacion?, onDismiss: () -> Unit, onOpen: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Seguimiento · $nombre") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (asignacion == null) {
                    Text("Este paciente no tiene consultas en esta organización.")
                    return@Column
                }
                val estado = EstadoFicha.de(asignacion.estado)
                Section("Estado") {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        LedEstado(estado)
                        Text(estado.etiqueta)
                    }
                    asignacion.statusBy?.let { by ->
                        Muted("Lo dejó ${by.name.ifEmpty { "alguien sin usuario" }}${followUpWhen(by.at)?.let { ", $it" } ?: ""}")
                    }
                }
                Section("Responsable") {
                    Text(asignacion.nombre ?: "Sin responsable")
                    followUpOrigin(asignacion.origen)?.let { Muted(it) }
                }
                Section("Derivado a") {
                    if (asignacion.derivados.isEmpty()) Muted("Sin derivaciones pendientes")
                    else asignacion.derivados.forEach { Text("${it.nombre} (pendiente)") }
                }
                Section("Revisado por") {
                    if (asignacion.reviewers.isEmpty()) Muted("Nadie lo ha marcado «Revisado» todavía")
                    else asignacion.reviewers.forEach { r ->
                        Text("✓ ${r.name}${followUpWhen(r.at)?.let { " · $it" } ?: ""}")
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onOpen) { Text("Abrir el paciente") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cerrar") } },
    )
}

@Composable
private fun Section(title: String, content: @Composable () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(title, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onSurfaceVariant)
        content()
    }
}

@Composable
private fun Muted(text: String) {
    Text(text, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

fun followUpOrigin(source: String?): String? = when (source) {
    "responsable" -> "La tomó"
    "derivado" -> "Derivado, pendiente de revisión"
    "derivado_grupo" -> "Derivado a un círculo, pendiente"
    "creador" -> "Creó el caso"
    else -> null
}

private val WHEN_FORMAT = DateTimeFormatter.ofPattern("d MMM, HH:mm", Locale.forLanguageTag("es-EC"))

/** «16 dic, 12:40» en la zona del dispositivo, a partir del ISO del backend; null si no se entiende. */
fun followUpWhen(iso: String?, zone: ZoneId = ZoneId.systemDefault()): String? =
    iso?.let { runCatching { WHEN_FORMAT.format(Instant.parse(it).atZone(zone)) }.getOrNull() }
