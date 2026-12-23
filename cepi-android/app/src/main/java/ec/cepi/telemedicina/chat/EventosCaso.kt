package ec.cepi.telemedicina.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.AssistChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import ec.cepi.telemedicina.api.EnlaceEvento
import ec.cepi.telemedicina.api.Fechas
import ec.cepi.telemedicina.api.MensajeHilo
import ec.cepi.telemedicina.api.Participante
import ec.cepi.telemedicina.api.Presencia
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/** Lo que alguien hizo en la ficha o la evolución, firmado y con enlace (PAPER §46.2). */
@Composable
fun TarjetaEvento(evento: MensajeHilo, alEnlace: (EnlaceEvento) -> Unit) {
    val tarjeta = !evento.cuerpo.isNullOrBlank() || evento.campos.isNotEmpty()
    val acento = when (evento.tipo) {
        "observacion" -> Color(0xFFF59E0B)
        "respuesta" -> Color(0xFF16A34A)
        else -> Color(0xFF0EA5E9)
    }
    val modificador = if (tarjeta) {
        Modifier
            .fillMaxWidth()
            .background(acento.copy(alpha = 0.08f), RoundedCornerShape(8.dp))
            .border(1.dp, acento.copy(alpha = 0.35f), RoundedCornerShape(8.dp))
            .padding(10.dp)
    } else {
        Modifier.fillMaxWidth().padding(horizontal = 4.dp)
    }
    Column(modificador, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.Top) {
            Text(
                buildAnnotatedString {
                    append(ICONO[evento.tipo] ?: "•")
                    append(" ")
                    withStyle(SpanStyle(fontWeight = FontWeight.Bold)) {
                        append(firmaEvento(evento))
                    }
                    append(" ")
                    append(evento.titulo.orEmpty())
                },
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.weight(1f),
            )
            Text(
                hora(evento.ts),
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.outline,
                modifier = Modifier.padding(start = 6.dp),
            )
        }
        evento.cuerpo?.takeIf { it.isNotBlank() }?.let {
            SelectionContainer { Text(it, style = MaterialTheme.typography.bodyMedium) }
        }
        evento.campos.forEach { campo ->
            Text(
                buildAnnotatedString {
                    withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append("${campo.label}: ") }
                    append(campo.value)
                },
                style = MaterialTheme.typography.bodySmall,
            )
        }
        evento.enlace?.let { enlace ->
            TextButton(onClick = { alEnlace(enlace) }, contentPadding = androidx.compose.foundation.layout.PaddingValues(0.dp)) {
                Text(if (enlace.section == "evolucion") "Ver en la evolución →" else "Ver en la ficha →")
            }
        }
    }
}

/**
 * «Participan:» quién hizo algo en el caso, quién está en línea (punto verde) y quién lo tiene
 * abierto ahora. Tocar a alguien dice qué hizo (PAPER §46.4).
 */
@Composable
fun FranjaParticipantes(participantes: List<Participante>, presencia: Presencia, yoId: String?) {
    var detalle by remember { mutableStateOf<Participante?>(null) }
    val enLinea = presencia.online.map { it.id }.toSet()
    val viendo = presencia.viewing.map { it.id }.toSet()
    val lista = (
        participantes + presencia.viewing.filter { v -> participantes.none { it.id == v.id } }
            .map { Participante(it.id, it.name, listOf("tiene abierto este paciente")) }
        ).sortedWith(
        compareByDescending<Participante> { it.id in viendo }
            .thenByDescending { it.id in enLinea }
            .thenByDescending { it.ultimo.orEmpty() },
    )
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        modifier = Modifier
            .fillMaxWidth()
            .horizontalScroll(rememberScrollState())
            .padding(horizontal = 10.dp, vertical = 2.dp),
    ) {
        Text("Participan:", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold)
        if (lista.isEmpty()) Text("nadie más todavía", style = MaterialTheme.typography.labelMedium)
        lista.forEach { p ->
            AssistChip(
                onClick = { detalle = p },
                label = {
                    Text(
                        (if (p.id == yoId) "Tú" else p.name) + if (p.id in viendo && p.id != yoId) " · viendo ahora" else "",
                        style = MaterialTheme.typography.labelMedium,
                    )
                },
                leadingIcon = {
                    Box(
                        Modifier
                            .size(8.dp)
                            .background(if (p.id in enLinea) Color(0xFF16A34A) else Color(0xFFCBD5E1), CircleShape),
                    )
                },
            )
        }
    }
    detalle?.let { p ->
        val estado = when {
            p.id in viendo -> "Tiene abierto este paciente"
            p.id in enLinea -> "En línea"
            else -> "Desconectado"
        }
        AlertDialog(
            onDismissRequest = { detalle = null },
            confirmButton = { TextButton(onClick = { detalle = null }) { Text("Cerrar") } },
            title = { Text(if (p.id == yoId) "Tú" else p.name) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(estado, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    p.roles.forEach { Text("• $it") }
                    p.ultimo?.let { Text("Última actividad: ${hora(it)}", style = MaterialTheme.typography.bodySmall) }
                }
            },
        )
    }
}

/**
 * Quién firma el evento. El título va en tercera persona («derivó», «agregó»): el autor propio
 * se nombra igual, con «(tú)», para no escribir «Tú derivó».
 */
fun firmaEvento(evento: MensajeHilo): String {
    val nombre = evento.autorNombre ?: "Alguien"
    return if (evento.propio) "$nombre (tú)" else nombre
}

private val ICONO = mapOf(
    "evolucion" to "📈", "observacion" to "📝", "respuesta" to "✅",
    "cambio" to "✏️", "derivacion" to "↪️", "revisado" to "☑️",
)
private val FORMATO = DateTimeFormatter.ofPattern("d MMM, HH:mm", Locale.forLanguageTag("es-EC"))

private fun hora(ts: String?): String =
    Fechas.iso(ts)?.atZone(ZoneId.systemDefault())?.format(FORMATO).orEmpty()
