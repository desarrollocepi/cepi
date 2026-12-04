package ec.cepi.telemedicina.ficha

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.heightIn
import ec.cepi.telemedicina.api.CepiApi
import ec.cepi.telemedicina.api.ClinicalPriority
import ec.cepi.telemedicina.api.Registro
import ec.cepi.telemedicina.api.Usuario
import ec.cepi.telemedicina.app.color

/**
 * La prioridad clínica en la franja del chat (PAPER §34), igual que `PrioritySelector.vue` y
 * `priorityReason` de `IntakeChat.vue`. Sin UI, para poder probarlo.
 */
object EpisodePriority {
    private val EDIT_PERMISSIONS = listOf(
        "entity:edit",
        "entity:${CepiApi.DEFINICION_EPISODIO}:record:edit_all",
        "entity:${CepiApi.DEFINICION_EPISODIO}:record:edit_own",
    )

    /** Quien no puede editar episodios no ve el selector (la excepción de permisos). */
    fun canEdit(user: Usuario?): Boolean = user != null && EDIT_PERMISSIONS.any(user::puede)

    /**
     * Por qué no se puede cambiar ahora, o `null` si se puede. `episode` es el registro del
     * episodio activo (`null` mientras carga); `isActive`: el elegido en el navegador es el activo.
     */
    fun disabledReason(activeEpisodeId: String?, isActive: Boolean, episode: Registro?, busy: Boolean): String? = when {
        activeEpisodeId == null -> "Elige un paciente con una consulta abierta"
        !isActive -> "Es una consulta anterior (solo lectura): la prioridad se cambia en la vigente"
        episode == null -> "Cargando el estado de la consulta…"
        episode["estado"] == "alta" -> "El paciente está de alta: si vuelve, abre una consulta nueva"
        busy -> "Espera a que termine la respuesta en curso"
        else -> null
    }

    /** El texto del «✕»: quitarla vuelve a la de por defecto. */
    fun clearHint(saved: ClinicalPriority?): String =
        if (saved != null) {
            "Volver a la prioridad por defecto (${ClinicalPriority.DEFAULT.value})"
        } else {
            "Sin prioridad elegida: cuenta como ${ClinicalPriority.DEFAULT.value}"
        }
}

/**
 * «Prioridad  Urgente · Preferente · Programada · ✕». Siempre se ven; grises cuando no aplican,
 * con el motivo en la franja (nunca ocultes un botón). Sin valor guardado se marca Programada.
 */
@Composable
fun EpisodePrioritySelector(
    saved: ClinicalPriority?,
    disabledReason: String?,
    saving: Boolean,
    textColor: Color,
    onSelect: (ClinicalPriority?) -> Unit,
) {
    val current = saved ?: ClinicalPriority.DEFAULT
    val enabled = disabledReason == null && !saving
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        modifier = Modifier.horizontalScroll(rememberScrollState()),
    ) {
        Text("Prioridad", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold, color = textColor)
        ClinicalPriority.entries.forEach { level ->
            val on = level == current
            OutlinedButton(
                onClick = { if (level != saved) onSelect(level) },
                enabled = enabled,
                shape = RoundedCornerShape(50),
                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 0.dp),
                border = BorderStroke(1.dp, if (on) level.color else textColor.copy(alpha = 0.5f)),
                colors = ButtonDefaults.outlinedButtonColors(
                    containerColor = if (on) level.color else Color.Transparent,
                    contentColor = if (on) Color.White else textColor,
                    disabledContainerColor = if (on) level.color.copy(alpha = 0.7f) else Color.Transparent,
                    disabledContentColor = if (on) Color.White else textColor.copy(alpha = 0.5f),
                ),
                modifier = Modifier
                    .heightIn(min = 32.dp)
                    .semantics {
                        contentDescription = disabledReason ?: if (saving) "Guardando…" else "${level.value}: ${level.guide}"
                    },
            ) {
                Text(level.value, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold)
            }
        }
        OutlinedButton(
            onClick = { onSelect(null) },
            enabled = enabled && saved != null,
            shape = RoundedCornerShape(50),
            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
            border = BorderStroke(1.dp, textColor.copy(alpha = 0.5f)),
            colors = ButtonDefaults.outlinedButtonColors(contentColor = textColor, disabledContentColor = textColor.copy(alpha = 0.4f)),
            modifier = Modifier
                .heightIn(min = 32.dp)
                .padding(end = 4.dp)
                .semantics {
                    contentDescription = disabledReason ?: if (saving) "Guardando…" else "Quitar la prioridad. " + EpisodePriority.clearHint(saved)
                },
        ) { Text("✕") }
    }
}
