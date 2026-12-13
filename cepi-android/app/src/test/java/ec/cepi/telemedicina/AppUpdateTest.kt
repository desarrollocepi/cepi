package ec.cepi.telemedicina

import ec.cepi.telemedicina.app.AppUpdate
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Aviso de versión nueva (PAPER §44). */
class AppUpdateTest {
    @Test fun comparaPorNumeros() {
        assertTrue(AppUpdate.isNewer("2.10.0", "2.9.0"))
        assertTrue(AppUpdate.isNewer("3", "2.9.0"))
        assertFalse(AppUpdate.isNewer("2.9.0", "2.9.0"))
        assertFalse(AppUpdate.isNewer("2.9", "2.9.0"))
        assertFalse(AppUpdate.isNewer("2.7.9", "2.9.0"))   // el tester va por delante de la tienda
        assertFalse(AppUpdate.isNewer("pronto", "2.9.0"))
    }

    @Test fun leeElJsonDeLaWeb() {
        assertEquals("2.7.9", AppUpdate.parse("""{"ios":{"appStore":"1.6","testFlight":"1.7"},"android":"2.7.9"}"""))
        assertNull(AppUpdate.parse("<!doctype html>"))
    }

    @Test fun avisaSeDescartaYNoInsiste() = runBlocking {
        var calls = 0
        val update = AppUpdate("2.9.0") { calls++; "2.10.0" }
        update.check(now = 0)
        assertEquals("2.10.0", update.available)
        update.check(now = 60_000)
        assertEquals(1, calls)
        update.dismiss()
        update.check(now = AppUpdate.CHECK_EVERY_MS * 2)
        assertNull(update.available)
        assertEquals(1, calls)
    }

    @Test fun sinRedNoAvisaYVuelveAMirar() = runBlocking {
        var latest: String? = null
        val update = AppUpdate("2.9.0") { latest }
        update.check(now = 0)
        assertNull(update.available)
        latest = "2.9.1"
        update.check(now = 1_000)
        assertEquals("2.9.1", update.available)
    }
}
