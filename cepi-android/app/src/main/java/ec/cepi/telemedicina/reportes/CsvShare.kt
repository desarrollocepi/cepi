package ec.cepi.telemedicina.reportes

import android.content.Context
import android.content.Intent
import androidx.core.content.FileProvider
import java.io.File

/**
 * «⬇ Exportar CSV» en el teléfono: el archivo se escribe en la caché y se comparte con la hoja
 * del sistema (correo, Drive, WhatsApp…). La web lo descarga; aquí no hay carpeta de descargas
 * que el usuario vea sin buscarla.
 */
object CsvShare {
    fun share(context: Context, fileName: String, text: String) {
        val dir = File(context.cacheDir, "reportes").apply { mkdirs() }
        // Solo el último: el anterior ya se compartió o se descartó.
        dir.listFiles()?.forEach { it.delete() }
        val file = File(dir, fileName)
        file.writeText(text, Charsets.UTF_8)
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fotos", file)
        val send = Intent(Intent.ACTION_SEND)
            .setType("text/csv")
            .putExtra(Intent.EXTRA_STREAM, uri)
            .putExtra(Intent.EXTRA_SUBJECT, fileName)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        context.startActivity(Intent.createChooser(send, "Compartir $fileName").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
}
