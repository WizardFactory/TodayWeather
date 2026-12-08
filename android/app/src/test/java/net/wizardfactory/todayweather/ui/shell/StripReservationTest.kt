package net.wizardfactory.todayweather.ui.shell

import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runTest
import net.wizardfactory.todayweather.core.domain.shell.Strip
import org.junit.Test

/**
 * The strip's reservation alone with a full-screen ad's presentation delivered as synchronous events (#3297,
 * CODEX-3348-4, -17, -18): while the ad is presented over the window of the last plan nothing is reserved or released;
 * its end starts a fresh quiet period, so the pending plan applies 300 ms after it, never sooner. Every order of the
 * events against the quiet timer.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class StripReservationTest {
    private val strip = Strip(352, 50)
    private val wide = Strip(600, 90)
    private val quiet = StripReservation.QUIET_MS

    /** [strip] reserved in window "w1", then a no-fill under a finger and the lift: the release is queued for [quiet] ms. */
    private fun TestScope.queuedRelease(): StripReservation {
        val reservation = StripReservation(backgroundScope, strip)
        reservation.target(strip, "w1")
        reservation.touchDown()
        reservation.target(null, "w1")
        reservation.touchUp()
        return reservation
    }

    @Test
    fun withoutAnAdTheReleaseRunsAtTheQuietMoment() = runTest {
        val reservation = queuedRelease()
        advanceTimeBy(quiet - 1)
        assertEquals(strip, reservation.reserved)
        advanceTimeBy(2)
        assertNull(reservation.reserved)
    }

    /** CODEX-3348-17: shown 50 ms after the lift, closed at 298 ms: the release waits 300 ms after the close. */
    @Test
    fun anAdBeforeTheTimerHoldsItAndItsEndStartsAFreshQuietPeriod() = runTest {
        val reservation = queuedRelease()
        advanceTimeBy(50)
        reservation.presentationStarted()
        advanceTimeBy(248)
        reservation.presentationEnded()
        advanceTimeBy(quiet - 1)
        assertEquals(strip, reservation.reserved, "less than 300 ms after the close")
        advanceTimeBy(2)
        assertNull(reservation.reserved)
    }

    /** CODEX-3348-4: shown at the timer's own moment, before it runs. */
    @Test
    fun anAdAtTheTimersMomentHoldsIt() = runTest {
        val reservation = queuedRelease()
        advanceTimeBy(quiet)
        reservation.presentationStarted()
        advanceTimeBy(10_000)
        assertEquals(strip, reservation.reserved)
        reservation.presentationEnded()
        advanceTimeBy(quiet - 1)
        assertEquals(strip, reservation.reserved)
        advanceTimeBy(2)
        assertNull(reservation.reserved)
    }

    /** After the timer the release has applied; a strip planned during the ad waits for its end and a quiet period. */
    @Test
    fun anAdAfterTheTimerHoldsLaterPlans() = runTest {
        val reservation = queuedRelease()
        advanceTimeBy(quiet + 1)
        assertNull(reservation.reserved)
        reservation.presentationStarted()
        reservation.target(strip, "w1")
        advanceTimeBy(10_000)
        assertNull(reservation.reserved, "nothing is reserved while the ad covers the window")
        reservation.presentationEnded()
        advanceTimeBy(quiet - 1)
        assertNull(reservation.reserved)
        advanceTimeBy(2)
        assertEquals(strip, reservation.reserved)
    }

    /**
     * CODEX-3348-18: shown at 298 ms and failed at 302 ms, with no plan between; later the window changes and a second ad
     * is shown over it, then the banner gets no fill there: the strip stays while the second ad is presented.
     */
    @Test
    fun aPresentationThatFailsInOneFrameLeavesNothingBehind() = runTest {
        val reservation = queuedRelease()
        advanceTimeBy(298)
        reservation.presentationStarted()
        advanceTimeBy(4)
        reservation.presentationEnded()
        advanceTimeBy(quiet - 1)
        assertEquals(strip, reservation.reserved)
        advanceTimeBy(2)
        assertNull(reservation.reserved)
        reservation.target(wide, "w2")
        assertEquals(wide, reservation.reserved, "the new window's strip, at once")
        reservation.presentationStarted()
        reservation.target(null, "w2")
        advanceTimeBy(10_000)
        assertEquals(wide, reservation.reserved, "the second ad covers the window: no release")
        reservation.presentationEnded()
        advanceTimeBy(quiet + 1)
        assertNull(reservation.reserved)
    }

    /** Two presentations in a row: the last end decides, 300 ms after it. */
    @Test
    fun twoPresentationsInARow() = runTest {
        val reservation = queuedRelease()
        advanceTimeBy(50)
        reservation.presentationStarted()
        advanceTimeBy(50)
        reservation.presentationEnded()
        advanceTimeBy(50)
        reservation.presentationStarted()
        advanceTimeBy(250)
        reservation.presentationEnded()
        advanceTimeBy(quiet - 1)
        assertEquals(strip, reservation.reserved)
        advanceTimeBy(2)
        assertNull(reservation.reserved)
    }

    /** CODEX-3348-14: a plan for another window during the ad follows the normal rules, and so do later ones. */
    @Test
    fun aPlanForAnotherWindowFollowsTheNormalRules() = runTest {
        val reservation = StripReservation(backgroundScope, strip)
        reservation.target(strip, "w1")
        reservation.presentationStarted()
        reservation.target(null, "w2")
        assertNull(reservation.reserved, "another window: at once")
        reservation.target(strip, "w1")
        assertEquals(strip, reservation.reserved, "and back: the viewport has changed anyway")
    }

    /**
     * CODEX-3348-19: the banner gets no fill while the ad covers the window and the ad closes; the end comes from the
     * presentation's owner whether or not the presenting activity resumed: the release applies 300 ms after it.
     */
    @Test
    fun aNoFillDuringTheAdIsReleasedAQuietPeriodAfterTheEnd() = runTest {
        val reservation = StripReservation(backgroundScope, strip)
        reservation.target(strip, "w1")
        reservation.presentationStarted()
        advanceTimeBy(1_000)
        reservation.target(null, "w1")
        advanceTimeBy(10_000)
        assertEquals(strip, reservation.reserved, "the ad covers the window")
        reservation.presentationEnded()
        advanceTimeBy(quiet - 1)
        assertEquals(strip, reservation.reserved)
        advanceTimeBy(2)
        assertNull(reservation.reserved)
    }

    /**
     * CODEX-3348-20: a no-fill under the finger, the lift, the ad at 50 ms and plans for another window at 70 ms (with
     * the strip, BA-7, then without): the lift's quiet period still holds with its deadline, exactly as without the ad
     * ([aPlanForAnotherWindowWithoutAnAdKeepsTheLiftsQuietPeriod]).
     */
    @Test
    fun aPlanForAnotherWindowDuringTheAdKeepsTheLiftsQuietPeriod() = runTest {
        val reservation = queuedRelease()
        advanceTimeBy(50)
        reservation.presentationStarted()
        advanceTimeBy(20)
        assertEquals(listOf(strip, strip, null), anotherWindowAfterTheLift(reservation))
    }

    /** The control of [aPlanForAnotherWindowDuringTheAdKeepsTheLiftsQuietPeriod]: the same steps without an ad. */
    @Test
    fun aPlanForAnotherWindowWithoutAnAdKeepsTheLiftsQuietPeriod() = runTest {
        val reservation = queuedRelease()
        advanceTimeBy(70)
        assertEquals(listOf(strip, strip, null), anotherWindowAfterTheLift(reservation))
    }

    /** 70 ms after the lift, plans for window "w2" with the strip, then without: the reservation at 71, 299 and 301 ms. */
    private fun TestScope.anotherWindowAfterTheLift(reservation: StripReservation): List<Strip?> {
        reservation.target(strip, "w2")
        reservation.target(null, "w2")
        advanceTimeBy(1)
        val seen = mutableListOf(reservation.reserved)
        advanceTimeBy(quiet - 72)
        seen += reservation.reserved
        advanceTimeBy(2)
        seen += reservation.reserved
        return seen
    }

    /** A reservation created while an ad is presented (a recreation under it): its plans follow the normal rules. */
    @Test
    fun aReservationCreatedUnderTheAdFollowsTheNormalRules() = runTest {
        val reservation = StripReservation(backgroundScope, strip)
        reservation.presentationOngoing()
        reservation.target(null, "w1")
        assertNull(reservation.reserved)
        reservation.presentationEnded()
        reservation.target(strip, "w1")
        advanceTimeBy(quiet + 1)
        assertEquals(strip, reservation.reserved)
    }

    /**
     * BA-6 (#3383, CODEX-3386-7): a page over the tabs holds the tab's strip whatever the plans say while it shows (the
     * page's hidden plan, a keyboard or picker in it, a wider strip, no banner), however long; its close with the plan
     * unchanged changes nothing.
     */
    @Test
    fun aPageOverTheTabsHoldsTheStripWhileItShows() = runTest {
        val reservation = StripReservation(backgroundScope, strip)
        reservation.target(strip, "w1")
        reservation.target(null, "w1", overTabs = true)
        assertEquals(strip, reservation.reserved, "the page's first plan")
        advanceTimeBy(60_000)
        reservation.target(wide, "w1", overTabs = true)
        reservation.target(null, "w1", overTabs = true)
        advanceTimeBy(60_000)
        assertEquals(strip, reservation.reserved, "a minute of plans under the page")
        reservation.target(strip, "w1")
        assertEquals(strip, reservation.reserved, "closed: the tab as it was")
        advanceTimeBy(10_000)
        assertEquals(strip, reservation.reserved)
    }

    /**
     * A plan that changed under the page (its banner no longer wanted) applies a quiet period after the close, as after an
     * ad's end, whether the close was a tap or came with no touch (Android back, a link).
     */
    @Test
    fun aPlanChangedUnderThePageAppliesAQuietPeriodAfterTheClose() = runTest {
        val reservation = StripReservation(backgroundScope, strip)
        reservation.target(strip, "w1")
        reservation.target(null, "w1", overTabs = true)
        advanceTimeBy(10_000)
        reservation.target(null, "w1")
        assertEquals(strip, reservation.reserved, "at the close")
        advanceTimeBy(quiet - 1)
        assertEquals(strip, reservation.reserved)
        advanceTimeBy(2)
        assertNull(reservation.reserved)
    }

    /** An ad presented over a page: its end leaves the page's hold; the close of the page then starts the quiet period. */
    @Test
    fun anAdOverAPageEndsUnderThePagesHold() = runTest {
        val reservation = StripReservation(backgroundScope, strip)
        reservation.target(strip, "w1")
        reservation.target(null, "w1", overTabs = true)
        reservation.presentationStarted()
        advanceTimeBy(5_000)
        reservation.presentationEnded()
        advanceTimeBy(quiet + 1)
        assertEquals(strip, reservation.reserved, "the page still covers the tab")
        reservation.target(null, "w1")
        advanceTimeBy(quiet - 1)
        assertEquals(strip, reservation.reserved)
        advanceTimeBy(2)
        assertNull(reservation.reserved)
    }

    /** A page closed under an ad (a link): the ad's hold goes on; its end starts the quiet period. */
    @Test
    fun aPageClosedUnderAnAdWaitsForTheAdsEnd() = runTest {
        val reservation = StripReservation(backgroundScope, strip)
        reservation.target(strip, "w1")
        reservation.target(null, "w1", overTabs = true)
        reservation.presentationStarted()
        reservation.target(null, "w1")
        advanceTimeBy(10_000)
        assertEquals(strip, reservation.reserved, "the ad still covers the tab")
        reservation.presentationEnded()
        advanceTimeBy(quiet - 1)
        assertEquals(strip, reservation.reserved)
        advanceTimeBy(2)
        assertNull(reservation.reserved)
    }

    /** CODEX-3386-6's order: the page's first plan just after the ad's end. The page's hold follows the ad's at once. */
    @Test
    fun aPageOpenedJustAfterTheAdsEndHoldsTheStrip() = runTest {
        val reservation = StripReservation(backgroundScope, strip)
        reservation.target(strip, "w1")
        reservation.presentationStarted()
        reservation.target(null, "w1")
        reservation.presentationEnded()
        advanceTimeBy(16)
        reservation.target(null, "w1", overTabs = true)
        advanceTimeBy(60_000)
        assertEquals(strip, reservation.reserved)
    }

    /**
     * As under an ad (CODEX-3348-14): a plan for another window while the page shows ends the page's protection, since
     * the viewport changed anyway, and the plans follow the rules as without it until the page closes.
     */
    @Test
    fun aNewWindowUnderThePageEndsItsProtection() = runTest {
        val reservation = StripReservation(backgroundScope, strip)
        reservation.target(strip, "w1")
        reservation.target(null, "w1", overTabs = true)
        reservation.target(null, "w2", overTabs = true)
        assertNull(reservation.reserved, "released as without a page, nothing moving")
        reservation.target(wide, "w2", overTabs = true)
        assertEquals(wide, reservation.reserved)
    }

    /**
     * CODEX-3386-8: a reservation created with a page already shown (a recreation with the saved route) holds nothing: its
     * saved strip was laid out in the window before, so its plans follow the rules as without the page, as a reservation
     * created under an ad does ([aReservationCreatedUnderTheAdFollowsTheNormalRules]).
     */
    @Test
    fun aReservationCreatedUnderAPageHoldsNothing() = runTest {
        val reservation = StripReservation(backgroundScope, wide)
        reservation.target(null, "w2", overTabs = true)
        assertNull(reservation.reserved, "the new window has no slot: released under the page")
        reservation.target(strip, "w2", overTabs = true)
        assertEquals(strip, reservation.reserved)
        reservation.target(strip, "w2")
        assertEquals(strip, reservation.reserved, "closed")
    }

    /**
     * CODEX-3386-9's order: the close is planned for the window the page held, and the next plan is for another window.
     * The close's quiet period kept the tab as it was left in its window; in another window it keeps nothing, so the new
     * plan applies at once, as without a page.
     */
    @Test
    fun aNewWindowJustAfterTheCloseAppliesAtOnce() = runTest {
        val reservation = StripReservation(backgroundScope, strip)
        reservation.target(strip, "w1")
        reservation.target(strip, "w1", overTabs = true)
        advanceTimeBy(10_000)
        reservation.target(strip, "w1")
        advanceTimeBy(16)
        reservation.target(wide, "w2")
        assertEquals(wide, reservation.reserved)
    }

    /** The close's own plan is for another window: nothing of the window the page held is kept after it. */
    @Test
    fun aCloseInAnotherWindowAppliesAtOnce() = runTest {
        val reservation = StripReservation(backgroundScope, strip)
        reservation.target(strip, "w1")
        reservation.target(strip, "w1", overTabs = true)
        advanceTimeBy(10_000)
        reservation.target(wide, "w2")
        assertEquals(wide, reservation.reserved)
    }

    /** BA-5 still applies after the close: a lift's quiet period holds a new window's plan as it does without a page. */
    @Test
    fun aLiftsQuietPeriodAfterTheCloseHoldsANewWindowAsWithoutAPage() = runTest {
        val reservation = StripReservation(backgroundScope, strip)
        reservation.target(strip, "w1")
        reservation.target(strip, "w1", overTabs = true)
        reservation.target(strip, "w1")
        reservation.touchDown()
        reservation.touchUp()
        reservation.target(wide, "w2")
        assertEquals(strip, reservation.reserved, "within the lift's quiet period")
        advanceTimeBy(quiet + 1)
        assertEquals(wide, reservation.reserved)
    }
}
