package ec.cepi.telemedicina.calendario

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import ec.cepi.telemedicina.api.ApiError
import ec.cepi.telemedicina.api.CalendarEvent
import ec.cepi.telemedicina.api.CepiApi
import ec.cepi.telemedicina.api.MiembroGrupo
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import java.time.LocalDate

/**
 * «Agendar citas y cirugías» desde Evolución (PAPER §40.5, `AgendarEventos.vue` y la parte de
 * `EvolucionPaciente.vue`): validar las filas, crearlas y armar el aviso. Sin UI la parte que se
 * prueba.
 */
object EventScheduling {
    /** Las filas con su error puesto; `second` = todas válidas. */
    fun validateRows(rows: List<EventRow>): Pair<List<EventRow>, Boolean> {
        var ok = true
        val out = rows.map { r ->
            val errs = CalendarEvents.validate(r)
            if (errs.isNotEmpty()) ok = false
            r.copy(error = errs.joinToString(" "))
        }
        return out to ok
    }

    /** La fecha de una fila nueva: la de la fila anterior, o el próximo control, o hoy. */
    fun nextRowDate(previous: EventRow?, nextControl: LocalDate?, today: LocalDate = LocalDate.now()): LocalDate =
        previous?.date ?: nextControl ?: today

    /** El aviso tras agendar: cuántas salieron y qué hacer con las que no. */
    fun notice(total: Int, failed: Int, afterEvolution: Boolean): String {
        val prefix = if (afterEvolution) "La evolución se guardó. " else ""
        val ok = total - failed
        return if (failed > 0) {
            "${prefix}No se pudieron agendar $failed de $total: quedan abajo para volver a intentar con «Agendar»."
        } else {
            prefix + (if (ok == 1) "Se agendó 1 evento" else "Se agendaron $ok eventos") + " en el calendario."
        }
    }

    /**
     * Crea un evento por fila, en paralelo. Devuelve las que fallaron, con su error, para
     * reintentar. Nunca lanza: lo ya guardado no se pierde.
     */
    suspend fun schedule(api: CepiApi, rows: List<EventRow>, patientId: String, extraData: Map<String, String>): List<EventRow> =
        coroutineScope {
            rows.map { row ->
                async {
                    try {
                        api.createCalendarEvent(CalendarEvents.payload(row, patientId, extraData))
                        null
                    } catch (e: ApiError) {
                        row.copy(error = "No se pudo agendar: ${e.mensaje}")
                    }
                }
            }.mapNotNull { it.await() }
        }

    /** Las próximas citas y cirugías del paciente (90 días), sin canceladas, por hora. */
    suspend fun upcoming(api: CepiApi, patientId: String, today: LocalDate = LocalDate.now()): List<CalendarEvent> =
        api.calendarEvents(today, today.plusDays(90), entityId = patientId).data
            .filter { !it.cancelled }
            .sortedBy { it.startsAt }

    /** «Dr. A, Dra. B · realizada». */
    fun upcomingMeta(e: CalendarEvent): String =
        listOfNotNull(
            e.participants.mapNotNull { it.name?.takeIf(String::isNotBlank) }.joinToString(", ").ifEmpty { null },
            e.location?.takeIf { it.isNotBlank() },
            "realizada".takeIf { e.done },
        ).joinToString(" · ")
}

/**
 * Las filas del formulario común, cada una con su tipo, y «＋ Agregar otra» / «✕ Quitar». El
 * paciente es fijo (el de la evolución).
 */
@Composable
fun AgendarEventos(
    rows: List<EventRow>,
    onRowsChange: (List<EventRow>) -> Unit,
    onAdd: () -> Unit,
    members: List<MiembroGrupo>,
    membersLoading: Boolean,
    membersError: String?,
    busy: Boolean,
    hint: String? = null,
) {
    OutlinedCard(
        border = BorderStroke(1.dp, Color(0xFFBAE6FD)),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("Agendar citas y cirugías", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
            hint?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            rows.forEachIndexed { i, row ->
                OutlinedCard(
                    colors = CardDefaults.outlinedCardColors(
                        containerColor = if (row.error.isNotEmpty()) Color(0xFFFEF2F2) else MaterialTheme.colorScheme.surface,
                    ),
                    border = BorderStroke(1.dp, if (row.error.isNotEmpty()) Color(0xFFFCA5A5) else MaterialTheme.colorScheme.outlineVariant),
                ) {
                    Column(Modifier.padding(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text("${i + 1}. ${row.kind.label}", fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                            TextButton(
                                onClick = { onRowsChange(rows.filterIndexed { j, _ -> j != i }) },
                                enabled = !busy,
                                modifier = Modifier.semantics {
                                    contentDescription = if (busy) "Espera a que termine de guardar" else "Quitar esta fila"
                                },
                            ) { Text("✕ Quitar", color = if (busy) Color.Unspecified else MaterialTheme.colorScheme.error) }
                        }
                        EventFields(
                            row = row,
                            onChange = { changed -> onRowsChange(rows.mapIndexed { j, r -> if (j == i) changed.copy(error = "") else r }) },
                            members = members,
                            membersLoading = membersLoading,
                            membersError = membersError,
                            enabled = !busy,
                        )
                        if (row.error.isNotEmpty()) {
                            Text(row.error, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                        }
                    }
                }
            }
            OutlinedButton(
                onClick = onAdd,
                enabled = !busy,
                modifier = Modifier.semantics {
                    contentDescription = if (busy) "Espera a que termine de guardar" else "Agregar una cita o una cirugía más"
                },
            ) { Text(if (rows.isNotEmpty()) "＋ Agregar otra" else "＋ Agregar cita o cirugía") }
        }
    }
}
