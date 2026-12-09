package net.wizardfactory.todayweather.ui.shell

import androidx.compose.ui.unit.IntSize
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlinx.coroutines.test.runTest
import net.wizardfactory.todayweather.core.domain.shell.Strip
import org.junit.Test

/**
 * The shell's report of its strip to the banner alone (CODEX-3396-9): what it grants ([ShellBanner.place]'s reserved
 * strip) at each event of the strip's layout passes, with the reservation kept.
 */
class StripReportTest {
    private val strip = Strip(352, 50)
    private val window = StripReport.Measured(IntSize(1080, 1900), 168)

    /**
     * A strip laid out at A, a pass at B that fails BA-7 (withdrawn), and back at A: the pass at A grants only once it
     * has placed the strip, not at its measure step from the record of the earlier placement.
     */
    @Test
    fun aWithdrawnStripIsGrantedAgainOnlyByItsNewLayout() = runTest {
        val reservation = StripReservation(backgroundScope, strip)
        val sent = mutableListOf<Strip?>()
        val report = StripReport(reservation, BannerCovers()) { window }
        report.banner = ShellBanner(wanted = true, shown = false, heightDp = { 50 }, place = { _, reserved, _ -> sent += reserved }) {}
        report.slot = strip
        report.plannedIn = window
        report.laidOut(strip)
        assertEquals(strip, sent.last(), "laid out at A")
        report.checked(false)
        assertNull(sent.last(), "withdrawn at B")
        // Back at A: the pass's measure step keeps BA-7, before the pass places the strip.
        report.checked(true)
        assertNull(sent.last(), "nothing granted before the new layout places the strip")
        report.laidOut(strip)
        assertEquals(strip, sent.last(), "granted by the new layout")
    }
}
