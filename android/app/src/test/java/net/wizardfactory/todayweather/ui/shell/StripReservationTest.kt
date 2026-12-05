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
}
