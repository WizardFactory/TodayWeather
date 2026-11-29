package net.wizardfactory.todayweather.ads

import android.app.Activity
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertSame
import kotlin.test.assertTrue
import net.wizardfactory.todayweather.core.domain.ads.AllowanceDay
import net.wizardfactory.todayweather.core.domain.ads.AppOpenPolicy
import net.wizardfactory.todayweather.core.domain.ads.AppOpenSettings
import net.wizardfactory.todayweather.core.domain.ads.DailyAllowance
import org.junit.Test

/**
 * The App Open coordinator (#3258, specs/issue-3246.md "App Open") with fakes at the SDK boundary: loads, the clock,
 * the date, the draw, the stored allowance and the presenting activity are all the test's.
 */
class AppOpenAdsTest {
    private class Load(val loaded: (ReadyAppOpenAd) -> Unit, val failed: (Int) -> Unit)

    private class Ad : ReadyAppOpenAd {
        override fun show(activity: Activity, events: AppOpenEvents) = error("the host presents in these tests")
    }

    private class Presentation(val ad: ReadyAppOpenAd, val events: AppOpenEvents)

    private inner class Fixture(
        var settings: AppOpenSettings = AppOpenSettings(enabled = true, chance = 100, dailyCap = 1),
        stored: AllowanceDay? = null,
        val unitUsable: Boolean = true,
    ) {
        val loads = mutableListOf<Load>()
        val presented = mutableListOf<Presentation>()
        val events = mutableListOf<Pair<String, Map<String, Any?>>>()
        val listened = mutableListOf<String>()
        var disk: AllowanceDay? = stored
        var failWrites = false
        var today = A
        var clock = 0L
        var r = 0
        var draws = 0
        var setupDone = true
        var weatherHeld = false
        var hostAttached = true
        val allowance = DailyAllowance(load = { disk }, save = { day -> if (failWrites) false else { disk = day; true } })
        val host = AppOpenHost { ad, events -> presented += Presentation(ad, events) }
        val ads = AppOpenAds(
            request = { loaded, failed -> loads += Load(loaded, failed) },
            settings = { settings },
            allowance = allowance,
            today = { today },
            clock = { clock },
            draw = { draws++; r },
            track = { name, params -> events += name to params; true },
            unitUsable = unitUsable,
            setupDone = { setupDone },
            weatherHeld = { weatherHeld },
        ).also {
            it.listener = object : AppOpenAds.Listener {
                override fun presenting() { listened += "presenting" }
                override fun ended(failed: Boolean) { listened += "ended failed=$failed" }
                override fun clickedThrough() { listened += "clicked" }
            }
            it.attach(host)
        }

        fun lifecycle() = events.filter { it.first == "ad_lifecycle" }.map { it.second["action"] }

        /** Consent, the all-ads switch and the privacy form allow, and a loaded ad is ready. */
        fun ready(): Ad {
            ads.setAllowed(true)
            val ad = Ad()
            loads.last().loaded(ad)
            return ad
        }

        /** A warm app: the cold launch has passed (weather was ready before any ad loaded). */
        fun warm(): Fixture {
            ads.entry(opportunity = true)
            ads.weatherReady()
            return this
        }
    }

    private val A = 2026_334L
    private val B = 2026_335L

    // Remote Config gates.

    @Test fun RC_14_theSwitchOffMakesNoRequest() {
        val f = Fixture(settings = AppOpenSettings.DEFAULT)
        f.ads.setAllowed(true)
        f.warm().ads.entry(opportunity = true)
        assertTrue(f.loads.isEmpty())
        assertTrue(f.events.isEmpty())
        assertEquals(0, f.draws)
    }

    @Test fun RC_14_closedGatesReadNoSettings() {
        var reads = 0
        val f = Fixture()
        val ads = AppOpenAds({ _, _ -> error("no request") }, { reads++; f.settings }, f.allowance, { A }, { 0L }, { 0 }, { _, _ -> true },
            unitUsable = true, setupDone = { true }, weatherHeld = { false })
        ads.attach(f.host)
        ads.setAllowed(false)
        ads.refresh()
        ads.weatherReady()
        ads.entry(opportunity = true)
        ads.entry(opportunity = true)
        assertEquals(0, reads, "consent or the all-ads switch closed: the App Open values are not read")
        val unusable = AppOpenAds({ _, _ -> error("no request") }, { reads++; f.settings }, f.allowance, { A }, { 0L }, { 0 },
            { _, _ -> true }, unitUsable = false, setupDone = { true }, weatherHeld = { false })
        unusable.setAllowed(true)
        unusable.entry(opportunity = true)
        assertEquals(0, reads, "no usable unit: the App Open values are not read")
    }

    @Test fun RC_8_theAllAdsGateOrConsentClosedMakesNoRequest() {
        val f = Fixture()
        f.ads.setAllowed(false)
        f.warm().ads.entry(opportunity = true)
        assertTrue(f.loads.isEmpty())
        assertEquals(0, f.draws)
    }

    @Test fun anUnusableUnitMakesNoRequest() {
        val f = Fixture(unitUsable = false)
        f.ads.setAllowed(true)
        f.warm().ads.entry(opportunity = true)
        assertTrue(f.loads.isEmpty())
    }

    @Test fun RC_15_aLoadedAdIsDiscardedWhenConsentOrASwitchTurnsOffAndNeverShownLater() {
        for (turnOff in listOf("consent", "switch")) {
            val f = Fixture().warm()
            val first = f.ready()
            if (turnOff == "consent") f.ads.setAllowed(false) else {
                f.settings = f.settings.copy(enabled = false)
                f.ads.refresh()
            }
            f.ads.entry(opportunity = true)
            assertTrue(f.presented.isEmpty(), turnOff)
            // Re-enabling starts a new load; the discarded ad is never presented.
            f.settings = f.settings.copy(enabled = true)
            f.ads.setAllowed(true)
            assertEquals(2, f.loads.size, turnOff)
            f.ads.entry(opportunity = true)
            assertTrue(f.presented.isEmpty(), "$turnOff: no ad loaded yet")
            val second = Ad()
            f.loads.last().loaded(second)
            f.ads.entry(opportunity = true)
            assertEquals(1, f.presented.size, turnOff)
            assertSame(second, f.presented.single().ad)
            assertFalse(f.presented.any { it.ad === first })
        }
    }

    @Test fun RC_11_activatedValuesApplyAtTheNextOpportunity() {
        val f = Fixture(settings = AppOpenSettings(true, chance = 30, dailyCap = 2), stored = AllowanceDay(A, 1)).warm()
        f.ready()
        f.r = 30
        f.ads.entry(opportunity = true)
        assertTrue(f.presented.isEmpty())
        assertEquals(AllowanceDay(A, 1), f.disk)
        f.settings = f.settings.copy(chance = 100)
        f.ads.entry(opportunity = true)
        assertEquals(1, f.presented.size)
        assertEquals(AllowanceDay(A, 2), f.disk)
    }

    // Evaluation (AO).

    @Test fun AO_1_AO_2_AO_3_theDrawDecides() {
        for ((chance, r, shown) in listOf(Triple(0, 0, false), Triple(100, 99, true), Triple(30, 29, true), Triple(30, 30, false))) {
            val f = Fixture(settings = AppOpenSettings(true, chance, 1)).warm()
            f.ready()
            f.r = r
            f.ads.entry(opportunity = true)
            assertEquals(shown, f.presented.size == 1, "chance $chance r $r")
            assertEquals(1, f.draws)
        }
    }

    @Test fun AO_4_aReturnWithoutALoadedAdKeepsWeatherAndALaterLoadWaitsForALaterOpportunity() {
        val f = Fixture().warm()
        f.ads.setAllowed(true)
        f.ads.entry(opportunity = true)
        assertEquals(0, f.draws)
        f.loads.last().loaded(Ad())
        assertTrue(f.presented.isEmpty(), "a load after the evaluation shows nothing")
        f.ads.entry(opportunity = true)
        assertEquals(1, f.presented.size)
    }

    @Test fun AO_4a_PR_1_aColdLaunchLoadBeforeWeatherIsReadyIsEvaluatedAtTheLoad() {
        val f = Fixture()
        f.ads.setAllowed(true)
        f.ads.entry(opportunity = true)
        assertTrue(f.presented.isEmpty())
        f.loads.last().loaded(Ad())
        assertEquals(1, f.presented.size)
        assertEquals(listOf("presenting"), f.listened)
        f.ads.weatherReady()
        assertEquals(1, f.presented.size)
        assertEquals(1, f.draws)
    }

    @Test fun AO_5_anExpiredAdIsDiscardedAndReloadedAndThisOpportunityIsSkipped() {
        val f = Fixture().warm()
        f.ready()
        f.clock = AppOpenPolicy.MAX_AGE_MS
        f.ads.entry(opportunity = true)
        assertTrue(f.presented.isEmpty())
        assertEquals(0, f.draws)
        assertEquals(2, f.loads.size, "a new load replaces the expired ad")
        f.loads.last().loaded(Ad())
        assertTrue(f.presented.isEmpty())
        f.ads.entry(opportunity = true)
        assertEquals(1, f.presented.size)
    }

    @Test fun AO_6_weatherReadyBeforeTheLoadEndsTheColdOpportunity() {
        val f = Fixture()
        f.ads.setAllowed(true)
        f.ads.entry(opportunity = true)
        f.ads.weatherReady()
        f.loads.last().loaded(Ad())
        assertTrue(f.presented.isEmpty())
        assertEquals(0, f.draws)
    }

    @Test fun AO_6a_cachedWeatherReadyBeforeEntryThenALoadPresentsNothing() {
        val f = Fixture()
        f.ads.weatherReady()
        f.ads.setAllowed(true)
        f.ads.entry(opportunity = true)
        f.loads.last().loaded(Ad())
        assertTrue(f.presented.isEmpty())
        assertEquals(0, f.draws)
    }

    @Test fun AO_6a_weatherReadyThenALoadThenTheFirstEntryPresentsNothingAndKeepsTheAd() {
        val f = Fixture()
        f.ads.weatherReady()
        f.ads.setAllowed(true)
        f.loads.single().loaded(Ad())
        f.ads.entry(opportunity = true)
        assertTrue(f.presented.isEmpty(), "the cold opportunity closed when weather became ready")
        assertEquals(0, f.draws)
        assertNull(f.disk)
        // The ad serves the next entry.
        f.ads.entry(opportunity = true)
        assertEquals(1, f.presented.size)
        assertEquals(1, f.loads.size)
    }

    @Test fun PR_2_aReturnPresentsWithinTheEntryFromTheEnteringActivity() {
        val f = Fixture().warm()
        f.ready()
        val entering = mutableListOf<ReadyAppOpenAd>()
        f.ads.attach { ad, _ -> entering += ad }
        f.ads.entry(opportunity = true)
        assertEquals(1, entering.size, "presented during the entry call, by the host attached for it")
        assertTrue(f.presented.isEmpty(), "not by the earlier host")
    }

    /**
     * CODEX-3265-1: the repository holds the selected place's weather before the activity's collector reports it; the
     * load answering in between presents nothing, because the cold presentation reads the weather itself.
     */
    @Test fun AO_6a_weatherHeldBeforeTheCollectorReportsItEndsTheColdOpportunity() {
        val f = Fixture()
        f.ads.setAllowed(true)
        f.ads.entry(opportunity = true)
        f.weatherHeld = true
        f.loads.single().loaded(Ad())
        assertTrue(f.presented.isEmpty())
        assertEquals(0, f.draws)
        assertNull(f.disk)
        f.ads.weatherReady()
        f.ads.entry(opportunity = true)
        assertEquals(1, f.presented.size, "the ad serves the next entry")
    }

    @Test fun AO_6a_weatherHeldAtTheColdEntryEndsTheColdOpportunity() {
        val f = Fixture()
        f.weatherHeld = true
        f.ads.setAllowed(true)
        f.loads.single().loaded(Ad())
        f.ads.entry(opportunity = true)
        assertTrue(f.presented.isEmpty())
        assertEquals(0, f.draws)
    }

    @Test fun PR_1_aColdLaunchAdLoadedBeforeTheEntryCoversTheLoadingSurface() {
        val f = Fixture()
        f.ads.setAllowed(true)
        f.loads.single().loaded(Ad())
        f.ads.entry(opportunity = true)
        assertEquals(1, f.presented.size, "weather is not ready: the ad covers the loading surface")
        assertEquals(listOf("presenting"), f.listened)
    }

    @Test fun AO_7_aPendingLoadIsDiscardedWhenEligibilityDrops() {
        for (drop in listOf("consent", "switch", "privacy form")) {
            val f = Fixture()
            f.ads.setAllowed(true)
            f.ads.entry(opportunity = true)
            val pending = f.loads.single()
            when (drop) {
                "switch" -> { f.settings = f.settings.copy(enabled = false); f.ads.refresh() }
                else -> f.ads.setAllowed(false)
            }
            pending.loaded(Ad())
            assertTrue(f.presented.isEmpty(), drop)
            f.settings = f.settings.copy(enabled = true)
            f.ads.setAllowed(true)
            f.ads.weatherReady()
            f.ads.entry(opportunity = true)
            assertTrue(f.presented.isEmpty(), "$drop: the stale result never becomes the loaded ad")
            assertEquals(2, f.loads.size, drop)
        }
    }

    @Test fun AO_7_aLoadAnsweredAfterTheSwitchWasTurnedOffWithoutARefreshIsDropped() {
        val f = Fixture().warm()
        f.ads.setAllowed(true)
        f.settings = f.settings.copy(enabled = false)
        f.loads.single().loaded(Ad())
        f.settings = f.settings.copy(enabled = true)
        f.ads.entry(opportunity = true)
        assertTrue(f.presented.isEmpty())
    }

    @Test fun AO_8_oneOpportunityHasAtMostOneDrawAndOnePresentation() {
        val f = Fixture(settings = AppOpenSettings(true, 100, 5))
        f.ads.setAllowed(true)
        f.ads.entry(opportunity = true)
        f.loads.last().loaded(Ad())
        f.ads.weatherReady()
        f.ads.endColdWindow()
        assertEquals(1, f.draws)
        assertEquals(1, f.presented.size)
    }

    @Test fun E_7_firstUseSetupStillShowingAtTheColdEvaluationDrawsNothing() {
        val f = Fixture()
        f.setupDone = false
        f.ads.setAllowed(true)
        f.ads.entry(opportunity = true)
        f.loads.last().loaded(Ad())
        assertTrue(f.presented.isEmpty())
        assertEquals(0, f.draws)
    }

    @Test fun skippedEntriesDrawNothingButPreload() {
        val f = Fixture()
        f.ads.setAllowed(true)
        f.loads.single().loaded(Ad())
        f.ads.entry(opportunity = false)
        f.ads.entry(opportunity = false)
        assertEquals(0, f.draws)
        assertTrue(f.presented.isEmpty())
        // The skipped cold entry ended the cold launch: the next entry is a return, evaluated at once.
        f.ads.entry(opportunity = true)
        assertEquals(1, f.presented.size)
    }

    @Test fun noHostMeansNoDraw() {
        val f = Fixture().warm()
        f.ready()
        f.ads.attach(null)
        f.ads.entry(opportunity = true)
        assertEquals(0, f.draws)
        assertTrue(f.presented.isEmpty())
        f.ads.attach(f.host)
        f.ads.entry(opportunity = true)
        assertEquals(1, f.presented.size)
    }

    @Test fun theColdWindowEndsWhenTheUserCanInteract() {
        val f = Fixture()
        f.ads.setAllowed(true)
        f.ads.entry(opportunity = true)
        f.ads.endColdWindow()
        f.loads.last().loaded(Ad())
        assertTrue(f.presented.isEmpty())
    }

    // Allowance (AL) through the coordinator.

    @Test fun AL_1_AL_8_theChargeIsPersistedBeforeThePresentCall() {
        val f = Fixture().warm()
        f.ready()
        var storedAtPresent: AllowanceDay? = null
        f.ads.attach { _, _ -> storedAtPresent = f.disk }
        f.ads.entry(opportunity = true)
        assertEquals(AllowanceDay(A, 1), storedAtPresent)
    }

    @Test fun AL_8_aFailedPersistMeansNoPresentCall() {
        val f = Fixture().warm()
        f.ready()
        f.failWrites = true
        f.ads.entry(opportunity = true)
        assertTrue(f.presented.isEmpty())
        assertEquals(1, f.draws)
        assertTrue(f.listened.isEmpty())
    }

    @Test fun AL_2_AL_10_aChargeSurvivesARestartWithCap1() {
        val f = Fixture().warm()
        f.ready()
        f.ads.entry(opportunity = true)
        // The process ends before any impression callback; a new process on the same date and store.
        val restarted = Fixture(stored = f.disk).warm()
        restarted.ads.setAllowed(true)
        assertTrue(restarted.loads.isEmpty(), "no request while the allowance is spent")
        restarted.ads.entry(opportunity = true)
        assertTrue(restarted.presented.isEmpty())
        assertEquals(0, restarted.draws)
    }

    @Test fun AL_3_AL_10a_aLaterDateStartsAt0() {
        val f = Fixture(stored = AllowanceDay(A, 1)).warm()
        f.today = B
        f.ready()
        f.ads.entry(opportunity = true)
        assertEquals(1, f.presented.size)
        assertEquals(AllowanceDay(B, 1), f.disk)
    }

    @Test fun AL_4a_anEarlierDateIsSkipped() {
        val f = Fixture(stored = AllowanceDay(B, 1), settings = AppOpenSettings(true, 100, 99)).warm()
        f.today = A
        f.ads.setAllowed(true)
        f.ads.entry(opportunity = true)
        assertTrue(f.presented.isEmpty())
        assertEquals(0, f.draws)
        assertTrue(f.loads.isEmpty())
    }

    @Test fun AL_4d_theImpressionDateIsCharged() {
        val f = Fixture().warm()
        f.ready()
        f.ads.entry(opportunity = true)
        val events = f.presented.single().events
        events.showed()
        f.today = B
        events.impression()
        assertEquals(AllowanceDay(B, 1), f.disk)
        events.dismissed()
        f.ads.setAllowed(true)
        f.ads.entry(opportunity = true)
        assertEquals(1, f.presented.size, "the next opportunity on B is skipped")
        assertEquals(1, f.loads.size)
    }

    @Test fun AL_5_aRaisedCapAllowsTwoMoreImpressionsTodayThenSkips() {
        val f = Fixture(stored = AllowanceDay(A, 1), settings = AppOpenSettings(true, 100, 3)).warm()
        repeat(2) {
            f.ready()
            f.ads.entry(opportunity = true)
            f.presented.last().events.run { showed(); impression(); dismissed() }
        }
        assertEquals(2, f.presented.size)
        f.loads.lastOrNull()?.loaded(Ad())
        f.ads.entry(opportunity = true)
        assertEquals(2, f.presented.size)
        assertEquals(AllowanceDay(A, 3), f.disk)
    }

    @Test fun AL_6_AL_6a_aLoweredCapSkipsTheNextOpportunity() {
        for (count in listOf(3L, 1L)) {
            val f = Fixture(stored = AllowanceDay(A, count), settings = AppOpenSettings(true, 100, 1)).warm()
            f.ads.setAllowed(true)
            f.ads.entry(opportunity = true)
            assertTrue(f.presented.isEmpty(), "count $count")
            assertEquals(0, f.draws)
            assertTrue(f.loads.isEmpty(), "count $count: no request while the allowance is spent")
        }
    }

    @Test fun AL_7_cap0NeverShowsAndLeavesTheCount() {
        val f = Fixture(settings = AppOpenSettings(true, 100, 0)).warm()
        f.ads.setAllowed(true)
        f.ads.entry(opportunity = true)
        assertTrue(f.presented.isEmpty())
        assertNull(f.disk)
    }

    @Test fun AL_8a_aSecondOpportunityWhilePresentingIsIgnored() {
        val f = Fixture(settings = AppOpenSettings(true, 100, 5)).warm()
        f.ready()
        f.ads.entry(opportunity = true)
        assertEquals(1, f.draws)
        f.ads.entry(opportunity = true)
        f.ads.weatherReady()
        assertEquals(1, f.draws)
        assertEquals(1, f.presented.size)
        assertTrue(f.ads.presenting)
        assertEquals(1, f.loads.size, "no load while presenting")
    }

    @Test fun AL_9_aPresentationErrorRefundsAndOpensWeatherWithoutASecondDraw() {
        val f = Fixture().warm()
        f.ready()
        f.ads.entry(opportunity = true)
        f.presented.single().events.failedToShow()
        assertEquals(AllowanceDay(A, 0), f.disk)
        assertEquals(1, f.draws)
        assertEquals(listOf("presenting", "ended failed=true"), f.listened)
        assertTrue(f.lifecycle().contains("show_failed"))
        assertFalse(f.ads.presenting)
        // The next ad is preloaded for a later opportunity, which has the allowance again.
        assertEquals(2, f.loads.size)
        f.loads.last().loaded(Ad())
        assertEquals(1, f.presented.size, "no second presentation for the same entry")
        f.ads.entry(opportunity = true)
        assertEquals(2, f.presented.size)
    }

    @Test fun AL_9_aShowThatThrowsIsAPresentationError() {
        val f = Fixture().warm()
        f.ready()
        f.ads.attach { _, _ -> throw IllegalStateException("sdk") }
        f.ads.entry(opportunity = true)
        assertEquals(AllowanceDay(A, 0), f.disk)
        assertFalse(f.ads.presenting)
        assertTrue(f.lifecycle().contains("show_failed"))
    }

    @Test fun AL_11_twoImpressionCallbacksChargeOnce() {
        val f = Fixture(settings = AppOpenSettings(true, 100, 5)).warm()
        f.ready()
        f.ads.entry(opportunity = true)
        val events = f.presented.single().events
        events.impression()
        f.today = B
        events.impression()
        assertEquals(AllowanceDay(A, 1), f.disk)
        assertEquals(1, f.lifecycle().count { it == "impression" })
    }

    @Test fun AL_12_PR_5_dismissalKeepsTheChargeAndPreloadsTheNextAd() {
        for (impression in listOf(true, false)) {
            val f = Fixture(settings = AppOpenSettings(true, 100, 2)).warm()
            f.ready()
            f.ads.entry(opportunity = true)
            val events = f.presented.single().events
            events.showed()
            if (impression) events.impression()
            events.dismissed()
            assertEquals(AllowanceDay(A, 1), f.disk)
            assertFalse(f.ads.presenting)
            assertEquals(2, f.loads.size, "PR-5 preload after dismissal")
            f.loads.last().loaded(Ad())
            f.ads.entry(opportunity = true)
            assertEquals(2, f.presented.size, "impression $impression: the next opportunity is evaluated normally")
        }
    }

    @Test fun staleEventsOfAFinishedPresentationChangeNothing() {
        val f = Fixture(settings = AppOpenSettings(true, 100, 5)).warm()
        f.ready()
        f.ads.entry(opportunity = true)
        val events = f.presented.single().events
        events.dismissed()
        events.failedToShow()
        events.dismissed()
        assertEquals(AllowanceDay(A, 1), f.disk)
        assertEquals(listOf("presenting", "ended failed=false"), f.listened)
    }

    @Test fun E_10_aClickThroughIsReported() {
        val f = Fixture().warm()
        f.ready()
        f.ads.entry(opportunity = true)
        f.presented.single().events.clicked()
        assertTrue("clicked" in f.listened)
    }

    // Loads and analytics.

    @Test fun lifecycleEventsAndLoadErrorsAreTrackedAsAppOpen() {
        val f = Fixture(settings = AppOpenSettings(true, 100, 2)).warm()
        f.ads.setAllowed(true)
        f.loads.single().failed(3)
        assertEquals(listOf("request", "failed"), f.lifecycle())
        assertEquals("ad_load_error" to mapOf<String, Any?>("ad_format" to "app_open", "error_code" to 3), f.events.last())
        f.clock += AppOpenAds.RETRY_AFTER_FAILURE_MS
        f.ads.entry(opportunity = true)
        f.loads.last().loaded(Ad())
        f.ads.entry(opportunity = true)
        f.presented.single().events.run { showed(); impression(); dismissed() }
        assertEquals(listOf("request", "failed", "request", "loaded", "show", "impression", "hide", "request"), f.lifecycle())
        assertTrue(f.events.all { it.first != "ad_lifecycle" || it.second["ad_format"] == "app_open" })
    }

    @Test fun aFailedLoadIsRetriedAtLeastAMinuteLater() {
        val f = Fixture().warm()
        f.ads.setAllowed(true)
        f.loads.single().failed(2)
        f.ads.entry(opportunity = true)
        f.ads.setAllowed(true)
        assertEquals(1, f.loads.size)
        f.clock += AppOpenAds.RETRY_AFTER_FAILURE_MS
        f.ads.entry(opportunity = true)
        assertEquals(2, f.loads.size)
        f.loads.last().failed(-1)
        assertEquals("ad_lifecycle", f.events.last().first, "a code outside 0..999 is not reported")
    }

    @Test fun oneLoadAtATime() {
        val f = Fixture().warm()
        f.ads.setAllowed(true)
        f.ads.setAllowed(true)
        f.ads.refresh()
        f.ads.entry(opportunity = true)
        assertEquals(1, f.loads.size)
    }
}
