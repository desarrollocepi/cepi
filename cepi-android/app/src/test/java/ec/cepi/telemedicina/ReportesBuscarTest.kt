package ec.cepi.telemedicina

import ec.cepi.telemedicina.reportes.ReportQuery
import org.junit.Assert.assertEquals
import org.junit.Test

/** Buscar lleva al resultado y «Ver las consultas» a la lista (PAPER §41.3, obs. del 15/12). */
class ReportesBuscarTest {
    @Test
    fun elResultadoVieneDespuesDePestanasYFiltros() {
        assertEquals(2, ReportQuery.resultIndex(hasError = false, truncated = false))
        assertEquals(3, ReportQuery.resultIndex(hasError = false, truncated = true))
        assertEquals(4, ReportQuery.resultIndex(hasError = true, truncated = true))
    }

    @Test
    fun lasConsultasVienenDespuesDeCifrasGraficoYCsv() {
        assertEquals(5, ReportQuery.rowsIndex(hasError = false, truncated = false))
        assertEquals(6, ReportQuery.rowsIndex(hasError = false, truncated = true))
    }
}
