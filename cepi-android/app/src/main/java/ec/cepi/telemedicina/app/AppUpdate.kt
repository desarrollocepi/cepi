package ec.cepi.telemedicina.app

import android.content.Context
import android.content.Intent
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import ec.cepi.telemedicina.api.jsonCepi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.HttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request

/**
 * Aviso de versión nueva (PAPER §44): `app-versions.json` de la web dice la que Play ya ofrece.
 * No bloquea: «✕» lo oculta hasta volver a abrir la app.
 */
class AppUpdate(private val installed: String, private val source: suspend () -> String?) {
    /** La versión que se puede instalar, si es mayor que esta y no se descartó. */
    var available: String? by mutableStateOf(null)
        private set
    private var dismissed = false
    private var checkedAt: Long? = null

    /** Al volver a primer plano; como mucho cada 30 min. Un fallo de red se reintenta la próxima vez. */
    suspend fun check(now: Long = System.currentTimeMillis()) {
        if (dismissed || checkedAt?.let { now - it < CHECK_EVERY_MS } == true) return
        val latest = source() ?: return
        checkedAt = now
        available = latest.takeIf { isNewer(it, installed) }
    }

    fun dismiss() {
        dismissed = true
        available = null
    }

    companion object {
        const val CHECK_EVERY_MS = 30 * 60_000L

        /** Compara por números: 2.10.0 es mayor que 2.9.0. Lo que no es una versión no avisa. */
        fun isNewer(latest: String, installed: String): Boolean {
            val a = latest.split(".").map { it.toIntOrNull() ?: return false }
            val b = installed.split(".").map { it.toIntOrNull() ?: return false }
            for (i in 0 until maxOf(a.size, b.size)) {
                val diff = (a.getOrElse(i) { 0 }).compareTo(b.getOrElse(i) { 0 })
                if (diff != 0) return diff > 0
            }
            return false
        }

        fun parse(json: String): String? = runCatching {
            jsonCepi.parseToJsonElement(json).jsonObject["android"]?.jsonPrimitive?.contentOrNull
        }.getOrNull()
    }
}

suspend fun fetchLatestAppVersion(http: OkHttpClient, web: HttpUrl): String? = withContext(Dispatchers.IO) {
    runCatching {
        val request = Request.Builder()
            .url(web.newBuilder().addPathSegment("app-versions.json").build())
            .header("Cache-Control", "no-cache")
            .build()
        http.newCall(request).execute().use { r -> if (r.isSuccessful) AppUpdate.parse(r.body.string()) else null }
    }.getOrNull()
}

@Composable
fun UpdateBar(version: String, onUpdate: () -> Unit, onDismiss: () -> Unit) {
    Surface(color = MaterialTheme.colorScheme.tertiaryContainer) {
        Row(Modifier.fillMaxWidth().padding(start = 16.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                "Hay una versión nueva ($version). Actualiza para que todo funcione bien.",
                Modifier.weight(1f),
                style = MaterialTheme.typography.bodySmall,
            )
            TextButton(onClick = onUpdate) { Text("Actualizar") }
            TextButton(onClick = onDismiss) { Text("✕", Modifier.semantics { contentDescription = "Más tarde" }) }
        }
    }
}

/** Play abre este enlace en su app; sin Play, en el navegador. */
fun openStore(context: Context) {
    val url = "https://play.google.com/store/apps/details?id=ec.cepi.telemedicina".toUri()
    runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, url).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
}
