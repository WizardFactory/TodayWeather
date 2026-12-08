package net.wizardfactory.todayweather.core.domain.shell

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * The banner strip's reservation (specs/issue-3246.md BA-3 to BA-6, BA-9, BA-10; #3259): the layout reserves or
 * releases the strip only at a stable transition, with no touch and no scroll in progress, so a fill, a failure or a
 * hide never moves the menu under a finger.
 */
class BannerStripTest {
    private val strip = Strip(328, 51)

    @Test
    fun BA_3_anEligibleBannerReservesItsStripAtOnceWhenNothingMoves() {
        val machine = BannerStrip()
        assertNull(machine.reserved)
        assertEquals(strip, machine.target(strip))
        assertTrue(machine.stable)
    }

    @Test
    fun BA_5_noTransitionWhileATouchIsDown() {
        val machine = BannerStrip()
        machine.touchDown()
        assertNull(machine.target(strip), "a touch is in progress")
        assertFalse(machine.stable)
        machine.touchUp()
        assertNull(machine.reserved, "a fling may follow the lift: wait for the quiet period")
        assertEquals(strip, machine.quiet())
    }

    @Test
    fun BA_5_noTransitionWhileAScrollGoesOn() {
        val machine = BannerStrip()
        machine.target(strip)
        machine.scrolled()
        assertEquals(strip, machine.target(null), "the release waits for the scroll to end")
        machine.scrolled()
        assertEquals(strip, machine.reserved)
        assertEquals(null, machine.quiet())
    }

    /**
     * #3297 design F, CODEX-3348-4: while a full-screen ad is presented no moment is stable: a release queued before it
     * waits, and runs at the first quiet period after it.
     */
    @Test
    fun aFullScreenAdHoldsEveryTransitionUntilItIsGone() {
        var ad = false
        val machine = BannerStrip(held = { ad })
        machine.target(strip)
        machine.touchDown()
        machine.target(null)
        machine.touchUp()
        // Presented just before the quiet period ends: read when it does (CODEX-3348-4).
        ad = true
        assertFalse(machine.stable)
        assertEquals(strip, machine.quiet(), "the ad is presented: the release waits")
        assertEquals(strip, machine.target(null))
        ad = false
        machine.scrolled()
        assertEquals(null, machine.quiet(), "after the ad, at the quiet period")
    }

    @Test
    fun BA_5_aQuietPeriodDuringATouchDoesNotCount() {
        val machine = BannerStrip()
        machine.scrolled()
        machine.touchDown()
        machine.target(strip)
        assertNull(machine.quiet(), "the finger is still down")
        assertNull(machine.reserved)
        machine.touchUp()
        assertEquals(strip, machine.quiet())
    }

    @Test
    fun BA_4_aNoFillReleasesTheStripAtTheNextStableTransition() {
        val machine = BannerStrip()
        machine.target(strip)
        machine.touchDown()
        // The load fails: the banner no longer wants the strip.
        assertEquals(strip, machine.target(null), "kept while the touch goes on")
        machine.touchUp()
        assertEquals(strip, machine.reserved)
        assertNull(machine.quiet())
    }

    @Test
    fun BA_5_aTargetThatReturnsBeforeTheTransitionChangesNothing() {
        val machine = BannerStrip()
        machine.target(strip)
        machine.touchDown()
        machine.target(null)
        machine.target(strip)
        machine.touchUp()
        assertEquals(strip, machine.quiet())
    }

    @Test
    fun BA_6_aHideIsAppliedAtTheStableMomentAfterTheUserActionThatCausedIt() {
        val machine = BannerStrip()
        machine.target(strip)
        // A tap opens a dialog: the lift comes first, then the dialog hides the banner.
        machine.touchDown()
        machine.touchUp()
        assertEquals(strip, machine.target(null))
        assertNull(machine.quiet())
        // The dialog closes: the strip returns at the next stable moment.
        assertEquals(strip, machine.target(strip))
    }

    @Test
    fun BA_9_aNewWidthIsATransitionToo() {
        val machine = BannerStrip()
        machine.target(strip)
        val wider = Strip(600, 90)
        machine.scrolled()
        assertEquals(strip, machine.target(wider))
        assertEquals(wider, machine.quiet())
    }

    /** #3270: a recreated activity keeps the strip it had until its layout asks for another, at a stable moment. */
    @Test
    fun BA_10_aRestoredStripStaysUntilTheLayoutAsksForAnother() {
        val machine = BannerStrip(strip)
        assertEquals(strip, machine.reserved)
        machine.touchDown()
        assertEquals(strip, machine.target(null), "kept under a finger")
        machine.touchUp()
        assertNull(machine.quiet())
    }

    /**
     * BA-6 (#3383): under a page over the tabs the release applies at once, under a finger or a fling, but not while a
     * full-screen ad holds the window; a reservation still waits for a stable moment.
     */
    @Test
    fun BA_6_aPageOverTheTabsReleasesTheStripAtOnce() {
        var ad = false
        val machine = BannerStrip(held = { ad })
        machine.target(strip)
        machine.touchDown()
        assertNull(machine.target(null, covered = true), "released under the finger")
        machine.touchUp()
        assertNull(machine.target(strip, covered = true), "a reservation waits for the quiet period")
        assertEquals(strip, machine.quiet())
        ad = true
        assertEquals(strip, machine.target(null, covered = true), "held by the ad")
        ad = false
        assertNull(machine.target(null, covered = true))
    }

    @Test
    fun BA_10_noTargetNoReservation() {
        val machine = BannerStrip()
        assertNull(machine.target(null))
        assertNull(machine.quiet())
    }
}
