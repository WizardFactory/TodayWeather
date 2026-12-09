package net.wizardfactory.todayweather.ui.shell

import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import net.wizardfactory.todayweather.core.domain.shell.Strip
import org.junit.Test

/**
 * The shell's report of its strip to the banner alone (CODEX-3396-9): what it grants ([ShellBanner.place]'s reserved
 * strip) at each event of the strip's layout passes and the shell's plans. Only a pass that places the strip grants it.
 */
class StripReportTest {
    private val strip = Strip(352, 50)
    private val a = StripLayoutPlan(1080, 1900, 168)
    private val b = StripLayoutPlan(1152, 1900, 224)

    private class Reported(val report: StripReport, val sent: MutableList<Strip?>)

    /** [strip] reserved and the shell's plan for layout [planned], nothing laid out yet. */
    private fun TestScope.reported(planned: StripLayoutPlan? = a): Reported {
        val reservation = StripReservation(backgroundScope, strip)
        val sent = mutableListOf<Strip?>()
        val report = StripReport(reservation, BannerCovers())
        report.banner = ShellBanner(wanted = true, shown = false, heightDp = { 50 }, place = { _, reserved, _ -> sent += reserved }) {}
        report.slot = strip
        report.planned = planned
        report.send()
        return Reported(report, sent)
    }

    /**
     * A strip laid out at A, a pass at B that fails BA-7 (withdrawn), and back at A: the plan of A grants nothing; the pass
     * at A grants once it has placed the strip.
     */
    @Test
    fun aWithdrawnStripIsGrantedAgainOnlyByItsNewLayout() = runTest {
        val (report, sent) = reported().let { it.report to it.sent }
        assertNull(sent.last(), "the plan alone grants nothing")
        report.placed(strip, a)
        assertEquals(strip, sent.last(), "laid out at A")
        report.planned = b
        report.send()
        assertNull(sent.last(), "the plan of B no longer matches A's layout")
        report.withdraw()
        assertNull(sent.last(), "withdrawn at B")
        report.planned = a
        report.send()
        assertNull(sent.last(), "the plan of A again: nothing granted before the new layout places the strip")
        report.placed(strip, a)
        assertEquals(strip, sent.last(), "granted by the new layout")
    }

    /** A pass that fails while the plan is unchanged (BA-7 at the same plan) withdraws; the plan keeps it withdrawn. */
    @Test
    fun aFailedPassWithdrawsAndNoPlanRestoresIt() = runTest {
        val (report, sent) = reported().let { it.report to it.sent }
        report.placed(strip, a)
        report.withdraw()
        assertNull(sent.last())
        report.send()
        report.send()
        assertNull(sent.last(), "the same plan again restores nothing")
        report.placed(strip, a)
        assertEquals(strip, sent.last())
    }

    /** A placement for a layout other than the plan's, or a strip other than the reserved one, grants nothing. */
    @Test
    fun aPlacementGrantsOnlyTheReservedStripInThePlannedLayout() = runTest {
        val (report, sent) = reported().let { it.report to it.sent }
        report.placed(strip, b)
        assertNull(sent.last(), "another layout")
        report.placed(Strip(360, 56), a)
        assertNull(sent.last(), "another strip")
        report.placed(strip, a)
        assertEquals(strip, sent.last())
    }

    /** Before the window and the menu are measured nothing is sent; a placement then is no grant once a plan comes. */
    @Test
    fun noGrantBeforeAPlan() = runTest {
        val (report, sent) = reported(planned = null).let { it.report to it.sent }
        sent.clear()
        report.placed(strip, a)
        assertEquals(emptyList(), sent, "nothing told before a plan")
        report.planned = a
        report.send()
        assertNull(sent.last(), "the plan grants nothing on an earlier placement")
        report.placed(strip, a)
        assertEquals(strip, sent.last())
    }

    /** The strip's box leaves (a page over the tabs, a recreation): the next plan grants nothing until a new placement. */
    @Test
    fun aDetachedStripIsGrantedAgainOnlyByItsNewLayout() = runTest {
        val (report, sent) = reported().let { it.report to it.sent }
        report.placed(strip, a)
        report.detached()
        report.send()
        assertNull(sent.last())
        report.placed(strip, a)
        assertEquals(strip, sent.last())
    }
}
