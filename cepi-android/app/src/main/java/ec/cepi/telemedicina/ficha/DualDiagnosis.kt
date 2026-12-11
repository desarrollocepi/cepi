package ec.cepi.telemedicina.ficha

import ec.cepi.telemedicina.api.Concordance
import kotlin.math.roundToInt

/**
 * Dg del primario y del especialista (PAPER §43.6), con los textos de la web
 * (`EvolucionPaciente.vue`, `FichaCompleta.vue`, `Reportes.vue`).
 */
object DualDiagnosis {
    private const val NONE = "sin diagnóstico"

    private fun clean(value: String?): String? = value?.trim()?.takeIf { it.isNotEmpty() }

    /** «Primario: X · Especialista: Y» (Evolución, Reportes); `null` si no hay ninguno. */
    fun short(primary: String?, specialist: String?): String? {
        val p = clean(primary)
        val e = clean(specialist)
        if (p == null && e == null) return null
        return "Primario: ${p ?: NONE} · Especialista: ${e ?: NONE}"
    }

    /** «Dg del primario: X · Dg del especialista: Y» (la respuesta en la Ficha); `null` si no hay ninguno. */
    fun long(primary: String?, specialist: String?): String? {
        val p = clean(primary)
        val e = clean(specialist)
        if (p == null && e == null) return null
        return "Dg del primario: ${p ?: NONE} · Dg del especialista: ${e ?: NONE}"
    }

    /** La línea de asertividad de Reportes: sin casos comparables lo dice en vez de mostrar 0 %. */
    fun concordanceText(c: Concordance?): String {
        if (c == null || c.comparables <= 0) {
            return "Asertividad del primario: sin consultas respondidas con los dos diagnósticos"
        }
        val pct = (100.0 * c.coinciden / c.comparables).roundToInt()
        return "Asertividad del primario: $pct % (${c.coinciden} de ${c.comparables})"
    }

    const val CONCORDANCE_HELP =
        "Consultas en las que el diagnóstico del primario coincide con el del especialista (mismo código " +
            "CIE-10, o mismo texto). Las que el primario envió sin diagnóstico no cuentan."
}
