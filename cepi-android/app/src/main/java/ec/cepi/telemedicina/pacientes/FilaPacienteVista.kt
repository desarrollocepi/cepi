package ec.cepi.telemedicina.pacientes

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Person
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import ec.cepi.telemedicina.R
import ec.cepi.telemedicina.api.Asignacion
import ec.cepi.telemedicina.api.ClinicalPriority
import ec.cepi.telemedicina.api.Fechas
import ec.cepi.telemedicina.api.PendienteRevision
import ec.cepi.telemedicina.app.Marca
import ec.cepi.telemedicina.app.color

/**
 * Una fila de la lista. El LED de la derecha es el estado de la ficha actual: va al costado y no
 * en una línea más, para que la fila no crezca. El «⋮» (y la pulsación larga) abre las acciones
 * del paciente, como el menú de ChatList.vue. Archivar es de supermédico (D-Aux-23); quien no
 * puede, no lo ve: es la excepción por permisos de la regla de no ocultar botones.
 */
@Composable
fun FilaPacienteVista(
    fila: FilaPaciente,
    revision: PendienteRevision?,
    /** Movimientos de otros desde que lo abrí (PAPER §43.4); 0 = nada nuevo. */
    unread: Int = 0,
    asignacion: Asignacion?,
    estado: EstadoFicha,
    puedeBorrar: Boolean,
    /** Abre al paciente en la sección dada: 0 chat, 1 ficha, 2 imágenes. */
    alAbrir: (Int) -> Unit,
    alCopiarCedula: () -> Unit,
    alBorrar: () -> Unit,
    /** Abre el seguimiento: estado y quién lo dejó, responsable, derivados y revisores (PAPER §38.7). */
    alSeguimiento: () -> Unit = {},
) {
    var menu by remember { mutableStateOf(false) }

    Box {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier
                .fillMaxWidth()
                .combinedClickable(
                    onClick = { alAbrir(PAGE_CHAT) },
                    onLongClick = { menu = true },
                    onLongClickLabel = "Acciones",
                )
                .padding(start = 16.dp, end = 12.dp, top = 6.dp, bottom = 6.dp),
        ) {
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier
                    .size(40.dp)
                    .background(MaterialTheme.colorScheme.primary, CircleShape)
                    .clearAndSetSemantics {},
            ) {
                Text(
                    fila.iniciales.ifEmpty { "?" },
                    color = MaterialTheme.colorScheme.onPrimary,
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.Bold,
                )
            }

            Column(Modifier.weight(1f)) {
                Text(
                    fila.nombre,
                    style = MaterialTheme.typography.bodyLarge,
                    fontWeight = if (unread > 0) FontWeight.ExtraBold else FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(
                        "CC: ${fila.cedula ?: "—"}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    // Prioridad clínica de la consulta (PAPER §34), como el chip `.prio` de ChatList.vue.
                    // Sin prioridad guardada cuenta como Programada (`effectivePriority` de la web).
                    asignacion?.let { ClinicalPriority.effective(it.prioridad) }?.let { prioridad ->
                        Text(
                            prioridad.value,
                            style = MaterialTheme.typography.labelSmall,
                            fontWeight = FontWeight.Bold,
                            color = Color.White,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier
                                .background(prioridad.color, RoundedCornerShape(50))
                                .padding(horizontal = 6.dp)
                                .semantics {
                                    contentDescription = "Prioridad clínica: ${prioridad.value}" +
                                        if (ClinicalPriority.of(asignacion.prioridad) == null) " (por defecto)" else ""
                                },
                        )
                    }
                }
                val fecha = Fechas.shortDay(asignacion?.fecha)
                val aCargo = asignacion?.aCargo
                if (fecha != null || aCargo != null) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        if (fecha != null) {
                            Text(
                                fecha,
                                style = MaterialTheme.typography.labelMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 1,
                                modifier = Modifier
                                    .padding(end = 4.dp)
                                    .semantics { contentDescription = "Consulta del $fecha" },
                            )
                        }
                        if (aCargo != null) {
                            Icon(
                                iconoACargo(asignacion.origen),
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.primary,
                                modifier = Modifier.size(14.dp),
                            )
                            Text(
                                aCargo,
                                style = MaterialTheme.typography.labelMedium,
                                color = MaterialTheme.colorScheme.primary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
            }

            if (unread > 0) {
                Text(
                    if (unread > 99) "99+" else "$unread",
                    color = Color.White,
                    style = MaterialTheme.typography.labelSmall,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier
                        .background(UNREAD_BLUE, RoundedCornerShape(50))
                        .padding(horizontal = 7.dp, vertical = 2.dp)
                        .semantics { contentDescription = "$unread movimiento(s) de otros desde que lo abriste" },
                )
            }
            if (revision != null) {
                Text(
                    "revisar",
                    color = Color.White,
                    style = MaterialTheme.typography.labelSmall,
                    fontWeight = FontWeight.Black,
                    modifier = Modifier
                        .background(Marca.revisar, RoundedCornerShape(50))
                        .padding(horizontal = 8.dp, vertical = 3.dp)
                        .semantics {
                            contentDescription = "${revision.pendientes} pendiente(s) de revisión derivadas a ti"
                        },
                )
            }

            Box {
                IconButton(onClick = { menu = true }) {
                    Icon(
                        Icons.Filled.MoreVert,
                        contentDescription = "Acciones de ${fila.nombre}",
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                    fun elegir(accion: () -> Unit) {
                        menu = false
                        accion()
                    }
                    DropdownMenuItem(text = { Text("Abrir el chat") }, onClick = { elegir { alAbrir(PAGE_CHAT) } })
                    DropdownMenuItem(text = { Text("Ver la ficha") }, onClick = { elegir { alAbrir(PAGE_FICHA) } })
                    DropdownMenuItem(text = { Text("Ver la evolución") }, onClick = { elegir { alAbrir(PAGE_EVOLUTION) } })
                    DropdownMenuItem(text = { Text("Ver las imágenes") }, onClick = { elegir { alAbrir(PAGE_IMAGES) } })
                    DropdownMenuItem(text = { Text("Seguimiento (quién revisó)") }, onClick = { elegir(alSeguimiento) })
                    DropdownMenuItem(
                        text = { Text(if (fila.cedula == null) "Copiar la cédula (no tiene)" else "Copiar la cédula") },
                        enabled = fila.cedula != null,
                        onClick = { elegir(alCopiarCedula) },
                    )
                    if (puedeBorrar) {
                        HorizontalDivider()
                        DropdownMenuItem(text = { Text("Archivar paciente") }, onClick = { elegir(alBorrar) })
                    }
                }
            }

            // Quién ya la revisó (PAPER §38.7): «✓ N» junto al LED. Tocar los dos abre el seguimiento.
            val reviewers = asignacion?.reviewers.orEmpty()
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
                modifier = Modifier
                    .clickable(onClickLabel = "Ver seguimiento") { alSeguimiento() }
                    .padding(vertical = 10.dp, horizontal = 2.dp)
                    .clearAndSetSemantics {
                        contentDescription = "Ficha: ${estado.etiqueta}" +
                            (if (reviewers.isEmpty()) "" else ", revisado por ${reviewers.joinToString(", ") { it.name }}") +
                            ". Ver seguimiento"
                    },
            ) {
                if (reviewers.isNotEmpty()) {
                    Text(
                        "✓ ${reviewers.size}",
                        style = MaterialTheme.typography.labelSmall,
                        fontWeight = FontWeight.Bold,
                        color = REVIEWED_GREEN,
                        maxLines = 1,
                        modifier = Modifier
                            .background(REVIEWED_BG, RoundedCornerShape(50))
                            .padding(horizontal = 6.dp),
                    )
                }
                LedEstado(estado)
            }
        }
    }
}

/** El verde de «✓ revisado», el mismo de la web (`#15803d` sobre `#dcfce7`). */
val REVIEWED_GREEN = Color(0xFF15803D)
val REVIEWED_BG = Color(0xFFDCFCE7)

/** El azul de «no leído», el mismo de la web (`#2563eb`). */
val UNREAD_BLUE = Color(0xFF2563EB)

/** Cómo quedó a cargo, como `acargoMeta` en ChatList.vue. */
@Composable
private fun iconoACargo(origen: String?): Painter = when (origen) {
    "derivado_grupo" -> painterResource(R.drawable.ic_grupo)
    "derivado" -> rememberVectorPainter(Icons.AutoMirrored.Filled.ArrowForward)
    "creador" -> rememberVectorPainter(Icons.Filled.Person)
    else -> painterResource(R.drawable.ic_maletin_medico)
}
