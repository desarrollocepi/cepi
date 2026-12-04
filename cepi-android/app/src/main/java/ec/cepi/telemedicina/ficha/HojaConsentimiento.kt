package ec.cepi.telemedicina.ficha

import android.view.ViewGroup
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import ec.cepi.telemedicina.R
import ec.cepi.telemedicina.api.ApiError
import ec.cepi.telemedicina.api.CepiApi
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import okhttp3.HttpUrl
import java.time.LocalDate
import java.time.ZoneId

/**
 * Los datos de `consentimiento.html`, como `VisorFormato.vue` con el `extra` de
 * `ConsentimientosPaciente.vue`: paciente + consulta, la fecha de hoy en Ecuador y quién explica.
 */
object ConsentSheet {
    const val PAGE = "consentimiento.html"
    private val ECUADOR = ZoneId.of("America/Guayaquil")

    fun data(
        patient: Map<String, JsonElement>,
        episode: Map<String, JsonElement>,
        doctorName: String?,
        today: LocalDate = LocalDate.now(ECUADOR),
    ): Map<String, JsonElement> =
        DatosFicha.combinar(patient, episode, today) + mapOf(
            "fecha_hoy" to JsonPrimitive(today.toString()),
            "medico_explica" to JsonPrimitive(doctorName.orEmpty()),
        )
}

/**
 * «📄 Consentimiento para imprimir» (2026-12-03): la hoja de la web rellena con los datos del
 * paciente, a pantalla completa, con «Imprimir» (el diálogo del sistema ofrece guardar en PDF o
 * compartir). No se guarda: se imprime, se firma a mano y se sube la foto del firmado.
 */
@Composable
fun HojaConsentimiento(
    api: CepiApi,
    web: HttpUrl,
    patientId: String,
    episodeId: String?,
    doctorName: String?,
    patientName: String?,
    onClose: () -> Unit,
) {
    val context = LocalContext.current
    var loaded by remember { mutableIntStateOf(0) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    val controller = remember { ControladorFicha(context, web, ConsentSheet.PAGE) { loaded++ } }
    DisposableEffect(Unit) {
        controller.cargar()
        onDispose { controller.vista.destroy() }
    }
    LaunchedEffect(loaded) {
        if (loaded == 0) return@LaunchedEffect
        try {
            val patient = api.entidad(patientId).data
            val episode = episodeId?.let { runCatching { api.entidad(it).data }.getOrNull() }.orEmpty()
            val data = ConsentSheet.data(patient, episode, doctorName)
            controller.ejecutar("window.fillFicha && window.fillFicha(${DatosFicha.javascript(data)})")
            error = null
        } catch (e: ApiError) {
            error = "No se pudieron cargar los datos del paciente: ${e.mensaje}"
        } finally {
            loading = false
        }
    }

    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(Modifier.fillMaxSize()) {
            Column(Modifier.fillMaxSize()) {
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)) {
                    Text("Consentimiento informado", style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                    TextButton(onClick = onClose) { Text("✕ Cerrar") }
                }
                Text(
                    "Imprímelo, hazlo firmar, entrega una copia al paciente y sube la foto del firmado en Imágenes. Lo escrito aquí no se guarda.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(horizontal = 12.dp),
                )
                Box(Modifier.weight(1f)) {
                    AndroidView(
                        factory = {
                            (controller.vista.parent as? ViewGroup)?.removeView(controller.vista)
                            controller.vista
                        },
                        modifier = Modifier.fillMaxSize(),
                    )
                    if (loading) CircularProgressIndicator(Modifier.align(Alignment.Center))
                }
                error?.let {
                    Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(8.dp))
                }
                Surface(tonalElevation = 3.dp) {
                    Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                        Spacer(Modifier.weight(1f))
                        Button(
                            onClick = { controller.imprimir(context, "Consentimiento — ${patientName ?: "paciente"}") },
                            enabled = !loading,
                        ) {
                            Icon(painterResource(R.drawable.ic_imprimir), contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.size(6.dp))
                            Text("Imprimir o guardar PDF")
                        }
                    }
                }
            }
        }
    }
}
