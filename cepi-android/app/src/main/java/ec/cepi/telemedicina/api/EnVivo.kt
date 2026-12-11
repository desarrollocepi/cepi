package ec.cepi.telemedicina.api

import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import okhttp3.HttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okio.BufferedSource
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * Un aviso de cambio del stream (PAPER §43.2): solo ids. Quien escucha decide si le toca
 * ([touches]) y relee por la API lo que tiene en pantalla. Espejo de `realtime.js`.
 */
@Serializable
data class LiveChange(
    val k: String? = null,
    val op: String? = null,
    val id: String? = null,
    val def: String? = null,
    val org: String? = null,
    val e: String? = null,
    val parent: String? = null,
    val refs: List<String> = emptyList(),
) {
    /** Tras un corte: se pudieron perder avisos y todos releen. */
    val isResync: Boolean get() = k == RESYNC_KIND

    /** ¿Toca alguno de estos ids? (el registro, su ancla, su padre o sus `*_id`). Un resync toca todo. */
    fun touches(ids: Collection<String?>): Boolean {
        if (isResync) return true
        val set = ids.filterNotNull().filter { it.isNotEmpty() }.toSet()
        if (set.isEmpty()) return false
        return (id != null && id in set) || (e != null && e in set) || (parent != null && parent in set) ||
            refs.any { it in set }
    }

    companion object {
        const val RESYNC_KIND = "resync"
        /** El tipo de los avisos de «visto» (los propios no mueven nada en pantalla). */
        const val READS_KIND = "entity_reads"
        /** El tipo de los recordatorios: la bandeja de la campana. */
        const val REMINDERS_KIND = "reminders"
        val RESYNC = LiveChange(k = RESYNC_KIND)
    }
}

/** Un mensaje SSE ya armado. */
data class SseMessage(val event: String, val data: String)

/**
 * Arma los mensajes SSE línea a línea: `event:` y `data:` se acumulan hasta una línea vacía.
 * Los comentarios (`: ping`) y `retry:` se ignoran; un mensaje sin `data` no se emite.
 */
class SseParser {
    private var event = "message"
    private val data = mutableListOf<String>()

    fun feed(rawLine: String): SseMessage? {
        val line = rawLine.removeSuffix("\r")
        if (line.isEmpty()) {
            val out = if (data.isEmpty()) null else SseMessage(event, data.joinToString("\n"))
            event = "message"
            data.clear()
            return out
        }
        when {
            line.startsWith(":") -> Unit
            line.startsWith("event:") -> event = line.removePrefix("event:").trim()
            line.startsWith("data:") -> data.add(line.removePrefix("data:").removePrefix(" "))
        }
        return null
    }
}

/**
 * El stream `GET /api/events` (PAPER §43.2): uno por app, abierto mientras está en primer plano
 * con la sesión iniciada ([run] corre hasta que se cancela la corrutina).
 *
 * - Reconecta con espera creciente (1 s → 15 s; 15 s tras un 401/403). Al volver, emite
 *   [LiveChange.RESYNC]: en el corte se pudieron perder avisos.
 * - El servidor manda `: ping` cada 25 s; 60 s sin datos (el `readTimeout`) = conexión muerta
 *   aunque el socket siga abierto (un teléfono que cambió de red): se reabre.
 * - El token se lee en cada conexión: un cambio de org o una renovación entran al reconectar.
 */
class LiveStream(
    private val base: HttpUrl,
    private val credenciales: Credenciales,
    http: OkHttpClient,
) {
    private val http = http.newBuilder()
        .readTimeout(WATCHDOG_MS, TimeUnit.MILLISECONDS)
        .callTimeout(0, TimeUnit.MILLISECONDS)
        .build()

    private val _changes = MutableSharedFlow<LiveChange>(extraBufferCapacity = 64)
    /** Los avisos, incluido el resync tras una reconexión. */
    val changes: SharedFlow<LiveChange> = _changes.asSharedFlow()

    /** ¿El stream está conectado? El sondeo de respaldo se espacia mientras lo esté. */
    var connected: Boolean by mutableStateOf(false)
        private set

    /** El usuario de la sesión según el servidor (llega en el `hello`). */
    @Volatile
    var userId: String? = null
        private set

    /** Corre hasta que se cancela: conecta, lee, y si se corta reintenta. */
    suspend fun run() = withContext(Dispatchers.IO) {
        var retryMs = 1000L
        var connectedOnce = false
        try {
            while (isActive) {
                val token = credenciales.token()
                if (token == null) {
                    delay(MAX_RETRY_MS)
                    continue
                }
                val request = Request.Builder()
                    .url(ApiClient.url(base, "/api/events", emptyList()))
                    .header("Authorization", "Bearer $token")
                    .header("Accept", "text/event-stream")
                    .header("Cache-Control", "no-store")
                    .build()
                val call = http.newCall(request)
                try {
                    coroutineScope {
                        // Cancelar la corrutina corta el pedido: la lectura bloqueante sale con IOException.
                        val cancelOnExit = launch { try { awaitCancellation() } finally { call.cancel() } }
                        try {
                            call.execute().use { response ->
                                if (!response.isSuccessful) {
                                    if (response.code == 401 || response.code == 403) retryMs = maxOf(retryMs, MAX_RETRY_MS)
                                    return@use
                                }
                                read(response.body.source()) { msg ->
                                    when (msg.event) {
                                        "hello" -> {
                                            userId = runCatching {
                                                jsonCepi.decodeFromString(Hello.serializer(), msg.data).userId
                                            }.getOrNull()
                                            retryMs = 1000L
                                            connected = true
                                            if (connectedOnce) _changes.tryEmit(LiveChange.RESYNC)
                                            connectedOnce = true
                                        }
                                        "change" -> runCatching {
                                            jsonCepi.decodeFromString(LiveChange.serializer(), msg.data)
                                        }.getOrNull()?.let { _changes.tryEmit(it) }
                                    }
                                }
                            }
                        } finally {
                            cancelOnExit.cancel()
                        }
                    }
                } catch (e: IOException) {
                    if (isActive) Log.i("envivo", "stream cortado: ${e.javaClass.simpleName}")
                }
                connected = false
                if (!isActive) break
                delay(retryMs)
                retryMs = minOf(retryMs * 2, MAX_RETRY_MS)
            }
        } finally {
            connected = false
        }
    }

    @Serializable
    private class Hello(@kotlinx.serialization.SerialName("user_id") val userId: String? = null)

    companion object {
        const val WATCHDOG_MS = 60_000L
        const val MAX_RETRY_MS = 15_000L

        /** Lee el cuerpo SSE hasta que se cierra, mensaje a mensaje. Sin red, para probarlo. */
        fun read(source: BufferedSource, onMessage: (SseMessage) -> Unit) {
            val parser = SseParser()
            while (true) {
                val line = source.readUtf8Line() ?: break
                parser.feed(line)?.let(onMessage)
            }
        }
    }
}

/**
 * Agrupa ráfagas: un guardado dispara varios avisos (registro, chatter, relaciones) y basta con
 * releer una vez. Con avisos seguidos igual corre cada `maxWaitMs` (no espera a que haya
 * silencio). Espejo de `debounce` en `realtime.js`.
 */
class Debouncer(
    private val scope: CoroutineScope,
    private val waitMs: Long = 300,
    private val maxWaitMs: Long = 2000,
    private val clock: () -> Long = System::currentTimeMillis,
    private val action: suspend () -> Unit,
) {
    /** La espera en curso; `null` mientras no hay o mientras ya corre la acción. */
    private var job: Job? = null
    private var first = 0L

    fun trigger() {
        val now = clock()
        if (first == 0L) first = now
        job?.cancel()
        val wait = if (now - first >= maxWaitMs) 0L else waitMs
        job = scope.launch {
            delay(wait)
            first = 0L
            // Ya corriendo, un aviso nuevo no la corta: arma la siguiente.
            job = null
            action()
        }
    }

    fun cancel() {
        job?.cancel()
        job = null
        first = 0L
    }
}
