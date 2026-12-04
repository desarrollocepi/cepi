package ec.cepi.telemedicina.galeria

import android.content.ContentResolver
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import ec.cepi.telemedicina.api.ApiError
import ec.cepi.telemedicina.api.CepiApi
import ec.cepi.telemedicina.api.LesionPhotosResult
import ec.cepi.telemedicina.chat.FotoClinica
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * «Subir foto de lesión» desde Imágenes (PAPER §31.3, `SubirFotoLesion.vue`): un clinical_image
 * por foto, ligado a la consulta elegida en el navegador. La revisión de calidad corre después,
 * en segundo plano (§42).
 */
class LesionUploadModel(private val api: CepiApi, val patientId: String) {
    var uploading: Boolean by mutableStateOf(false)
        private set
    var notice: String? by mutableStateOf(null)
        private set
    var noticeIsError: Boolean by mutableStateOf(false)
        private set
    var notes: List<String> by mutableStateOf(emptyList())
        private set

    /** Devuelve `true` si guardó al menos una (la rejilla se recarga). */
    suspend fun upload(uris: List<Uri>, episodeId: String?, resolver: ContentResolver): Boolean {
        if (uris.isEmpty() || episodeId == null || uploading) return false
        uploading = true
        notice = null
        noticeIsError = false
        notes = emptyList()
        return try {
            val ids = mutableListOf<String>()
            for (uri in uris) {
                val jpeg = withContext(Dispatchers.IO) { FotoClinica.jpeg(resolver, uri) } ?: continue
                ids += api.subirImagen(jpeg, FotoClinica.nombreNuevo()).id
            }
            if (ids.isEmpty()) {
                noticeIsError = true
                notice = "No se pudo leer la imagen"
                return false
            }
            val r = api.saveLesionPhotos(patientId, episodeId, ids)
            notice = LesionUpload.notice(r)
            notes = LesionUpload.notes(r)
            true
        } catch (e: ApiError) {
            noticeIsError = true
            notice = "No se pudo guardar: ${e.mensaje}"
            false
        } finally {
            uploading = false
        }
    }
}

object LesionUpload {
    fun notice(r: LesionPhotosResult): String {
        val n = if (r.created > 0) r.created else r.ids.size
        return if (n == 1) {
            "Guardada. La revisión de calidad corre en segundo plano."
        } else {
            "$n fotos guardadas. La revisión de calidad corre en segundo plano."
        }
    }

    /** El aviso ya dice lo del segundo plano; quedan las notas de otra cosa y los errores. */
    fun notes(r: LesionPhotosResult): List<String> =
        r.notes.map { it.replace(Regex("^\\s*•\\s*"), "") }.filterNot { it.contains("segundo plano") } +
            r.errors.map { "No se pudo guardar una foto: $it" }

    /** Por qué el botón está gris; `null` = se puede subir. */
    fun disabledReason(loadingEpisodes: Boolean, episodeId: String?, uploading: Boolean): String? = when {
        loadingEpisodes -> "Espera a que carguen las consultas del paciente"
        episodeId == null -> "El paciente no tiene ninguna consulta: abre una desde el Chat para ligarle la foto"
        uploading -> "Subiendo…"
        else -> null
    }

    fun target(episodeId: String?, episodeDate: String?): String = when {
        episodeId == null -> "Sin consulta abierta"
        !episodeDate.isNullOrBlank() -> "Se guardan en la consulta del $episodeDate"
        else -> "Se guardan en la consulta"
    }
}

@Composable
fun SubirFotoLesion(
    model: LesionUploadModel,
    episodeId: String?,
    episodeDate: String?,
    loadingEpisodes: Boolean,
    onSaved: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia()) { uris ->
        scope.launch { if (model.upload(uris, episodeId, context.contentResolver)) onSaved() }
    }
    val reason = LesionUpload.disabledReason(loadingEpisodes, episodeId, model.uploading)
    OutlinedCard(modifier.fillMaxWidth()) {
        Column(Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Column(Modifier.weight(1f)) {
                    Text("Fotos de la lesión", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                    Text(
                        LesionUpload.target(episodeId, episodeDate),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                Button(
                    onClick = { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
                    enabled = reason == null,
                    modifier = Modifier.semantics { contentDescription = reason ?: "Subir foto de lesión a la consulta elegida" },
                ) { Text(if (model.uploading) "Subiendo…" else "📷 Subir foto de lesión") }
            }
            if (reason != null && !model.uploading) {
                Text(reason, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            model.notice?.let {
                Text(
                    it,
                    style = MaterialTheme.typography.labelSmall,
                    color = if (model.noticeIsError) MaterialTheme.colorScheme.error else Color(0xFF15803D),
                )
            }
            model.notes.forEach {
                Text("• $it", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}
