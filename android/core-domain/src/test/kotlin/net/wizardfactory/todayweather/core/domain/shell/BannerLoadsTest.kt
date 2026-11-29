package net.wizardfactory.todayweather.core.domain.shell

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * The anchored banner's requests against the reserved strip (specs/issue-3246.md BA-3, BA-4, BA-7, BA-9; #3259 review
 * CODEX-3266-1..3): a request only for a reserved strip and at its width, loads 5 s apart, a waiting request dropped
 * when the strip goes, no second request at a width whose load failed, and a new width that may request again.
 */
class BannerLoadsTest {
    private val a = 328
    private val b = 600

    private fun loads() = BannerLoads(spacingMs = 5_000)

    @Test
    fun BA_3_noRequestWithoutAReservedStrip() {
        val loads = loads()
        assertEquals(BannerLoads.Action.None, loads.next(reserved = null, eligible = true, now = 0))
        assertTrue(loads.wantsStrip(slot = a), "an idle banner wants a strip")
        assertEquals(BannerLoads.Action.Request(a), loads.next(reserved = a, eligible = true, now = 0))
        assertEquals(BannerLoads.State.Loading(a), loads.state)
    }

    @Test
    fun BA_3_aLoadWithoutEligibilityIsNeverRequested() {
        val loads = loads()
        assertEquals(BannerLoads.Action.None, loads.next(reserved = a, eligible = false, now = 0))
        assertEquals(BannerLoads.State.Idle, loads.state)
    }

    @Test
    fun BA_4_aFailedWidthRequestsNoMoreAndStopsWantingItsStrip() {
        val loads = loads()
        loads.next(a, true, 0)
        loads.failed(a)
        assertFalse(loads.wantsStrip(slot = a))
        assertEquals(BannerLoads.Action.None, loads.next(a, true, 60_000), "no retry at the same width")
        assertEquals(BannerLoads.Action.None, loads.next(null, true, 60_000))
    }

    @Test
    fun BA_9_aNewWidthAfterANoFillMayRequest() {
        val loads = loads()
        loads.next(a, true, 0)
        loads.failed(a)
        loads.next(null, true, 1_000)
        assertTrue(loads.wantsStrip(slot = b), "a strip of another width is wanted again")
        assertEquals(BannerLoads.Action.Request(b), loads.next(b, true, 10_000))
    }

    @Test
    fun BA_9_aNewWidthReplacesALoadedBannerAfterTheSpacing() {
        val loads = loads()
        loads.next(a, true, 0)
        loads.loaded(a)
        assertEquals(BannerLoads.Action.Wait(b, 3_000), loads.next(b, true, 2_000), "the old banner goes, the new one waits")
        assertEquals(BannerLoads.State.Waiting(b), loads.state)
        assertEquals(BannerLoads.Action.Request(b), loads.next(b, true, 5_000))
    }

    @Test
    fun BA_7_aWaitingRequestIsDroppedWhenTheStripGoes() {
        val loads = loads()
        loads.next(a, true, 0)
        loads.loaded(a)
        loads.next(b, true, 2_000)
        // The window becomes too short: the strip is released before the wait ends.
        assertEquals(BannerLoads.Action.Cancel, loads.next(null, true, 3_000))
        assertEquals(BannerLoads.State.Idle, loads.state)
        assertEquals(BannerLoads.Action.None, loads.next(null, true, 5_000), "the timer finds nothing to request")
    }

    @Test
    fun BA_9_aWaitingRequestFollowsTheCurrentWidth() {
        val loads = loads()
        loads.next(a, true, 0)
        loads.loaded(a)
        loads.next(b, true, 1_000)
        assertEquals(BannerLoads.Action.Wait(a + 1, 3_000), loads.next(a + 1, true, 2_000))
        assertEquals(BannerLoads.Action.Request(a + 1), loads.next(a + 1, true, 5_000))
    }

    @Test
    fun aLoadingOrLoadedBannerOutlivesAReleasedStripAtItsWidth() {
        val loads = loads()
        loads.next(a, true, 0)
        assertEquals(BannerLoads.Action.None, loads.next(null, true, 100), "a keyboard hides it while it loads")
        loads.loaded(a)
        assertEquals(BannerLoads.Action.None, loads.next(a, true, 200), "the same strip comes back to the loaded banner")
        assertEquals(BannerLoads.State.Loaded(a), loads.state)
    }

    @Test
    fun ineligibilityDiscardsAndResetsTheFailure() {
        val loads = loads()
        loads.next(a, true, 0)
        loads.failed(a)
        assertEquals(BannerLoads.Action.Discard, loads.next(a, false, 1_000))
        assertTrue(loads.wantsStrip(slot = a), "a later eligibility starts afresh")
        assertEquals(BannerLoads.Action.Request(a), loads.next(a, true, 10_000))
    }

    @Test
    fun answersForAnotherWidthOrAfterADiscardCountForNothing() {
        val loads = loads()
        loads.next(a, true, 0)
        loads.next(a, false, 1)
        loads.loaded(a)
        assertEquals(BannerLoads.State.Idle, loads.state)
        loads.next(a, true, 10_000)
        loads.failed(b)
        assertEquals(BannerLoads.State.Loading(a), loads.state)
    }

    @Test
    fun aNewActivityStartsIdleButKeepsTheSpacing() {
        val loads = loads()
        loads.next(a, true, 0)
        loads.loaded(a)
        loads.reset()
        assertEquals(BannerLoads.State.Idle, loads.state)
        assertEquals(BannerLoads.Action.Wait(a, 3_000), loads.next(a, true, 2_000))
    }
}
