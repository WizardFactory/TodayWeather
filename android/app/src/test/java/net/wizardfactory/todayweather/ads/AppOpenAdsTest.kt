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
        var weatherSettled = false
        /** Consent, the Ads SDK start, no privacy form and the all-ads switch, as the owner's gate reads them. */
        var allowed = false
        private var entered = false
        val allowance = DailyAllowance(load = { disk }, save = { day -> if (failWrites) false else { disk = day; true } })
        val host = AppOpenHost { ad, events -> presented += Presentation(ad, events) }
        val ads = AppOpenAds(
            request = { loaded, failed -> loads += Load(loaded, failed) },
            gate = { if (allowed && unitUsable && settings.enabled) settings else null },
            allowance = allowance,
            today = { today },
            clock = { clock },
            draw = { draws++; r },
            track = { name, params -> events += name to params; true },
            setupDone = { setupDone },
            weatherSettledNow = { weatherSettled },
        ).also {
            it.listener = object : AppOpenAds.Listener {
                override fun presenting() { listened += "presenting" }
                override fun ended(failed: Boolean) { listened += "ended failed=$failed" }
                override fun clickedThrough() { listened += "clicked" }
            }
            it.attach(host)
        }

        /** A gate changed: the coordinator reads them again. */
        fun allow(allowed: Boolean) {
            this.allowed = allowed
            ads.refresh()
        }

        /** An entry; the fixture's first is the process's first, the cold launch. */
        fun enter(opportunity: Boolean) {
            val cold = !entered
            entered = true
            ads.entry(opportunity, cold)
        }

        fun lifecycle() = events.filter { it.first == "ad_lifecycle" }.map { it.second["action"] }

        /** Consent, the all-ads switch and the privacy form allow, and a loaded ad is ready. */
        fun ready(): Ad {
            allow(true)
            val ad = Ad()
            loads.last().loaded(ad)
            return ad
        }

        /** A warm app: the cold launch has passed (weather was ready before any ad loaded). */
        fun warm(): Fixture {
            enter(true)
            ads.weatherSettled()
            return this
        }
    }

    private val A = 2026_334L
    private val B = 2026_335L

    // Remote Config gates.

    @Test fun RC_14_theSwitchOffMakesNoRequest() {
        val f = Fixture(settings = AppOpenSettings.DEFAULT)
        f.allow(true)
        f.warm().enter(true)
        assertTrue(f.loads.isEmpty())
        assertTrue(f.events.isEmpty())
        assertEquals(0, f.draws)
    }

    @Test fun RC_8_theAllAdsGateOrConsentClosedMakesNoRequest() {
        val f = Fixture()
        f.allow(false)
        f.warm().enter(true)
        assertTrue(f.loads.isEmpty())
        assertEquals(0, f.draws)
    }

    @Test fun anUnusableUnitMakesNoRequest() {
        val f = Fixture(unitUsable = false)
        f.allow(true)
        f.warm().enter(true)
        assertTrue(f.loads.isEmpty())
    }

    @Test fun RC_15_aLoadedAdIsDiscardedWhenConsentOrASwitchTurnsOffAndNeverShownLater() {
        for (turnOff in listOf("consent", "switch")) {
            val f = Fixture().warm()
            val first = f.ready()
            if (turnOff == "consent") f.allow(false) else {
                f.settings = f.settings.copy(enabled = false)
                f.ads.refresh()
            }
            f.enter(true)
            assertTrue(f.presented.isEmpty(), turnOff)
            // Re-enabling starts a new load; the discarded ad is never presented.
            f.settings = f.settings.copy(enabled = true)
            f.allow(true)
            assertEquals(2, f.loads.size, turnOff)
            f.enter(true)
            assertTrue(f.presented.isEmpty(), "$turnOff: no ad loaded yet")
            val second = Ad()
            f.loads.last().loaded(second)
            f.enter(true)
            assertEquals(1, f.presented.size, turnOff)
            assertSame(second, f.presented.single().ad)
            assertFalse(f.presented.any { it.ad === first })
        }
    }

    /** AO-9 (#3349): at chance 0 nothing is requested, although the allowance has room and every gate is open. */
    @Test fun AO_9_chanceZeroMakesNoRequest() {
        val f = Fixture(settings = AppOpenSettings(true, chance = 0, dailyCap = 5))
        f.allow(true)
        f.warm().enter(true)
        f.enter(true)
        assertTrue(f.loads.isEmpty())
        assertTrue(f.presented.isEmpty())
        assertTrue(f.lifecycle().isEmpty())
    }

    /** AO-9: a loaded ad, and a pending load's late answer, are discarded when the chance becomes 0, as in RC-15. */
    @Test fun AO_9_aLoadedOrPendingAdIsDiscardedWhenTheChanceBecomesZero() {
        val f = Fixture().warm()
        val first = f.ready()
        f.settings = f.settings.copy(chance = 0)
        f.ads.refresh()
        f.settings = f.settings.copy(chance = 100)
        // Without a refresh the next opportunity has no loaded ad: it was discarded.
        f.enter(true)
        assertFalse(f.presented.any { it.ad === first }, "the discarded ad is never shown")

        val pending = Fixture().warm()
        pending.allow(true)
        pending.settings = pending.settings.copy(chance = 0)
        pending.ads.refresh()
        pending.loads.single().loaded(Ad())
        pending.settings = pending.settings.copy(chance = 100)
        pending.enter(true)
        assertTrue(pending.presented.isEmpty(), "a stale callback shows nothing")
    }

    /** AO-9: a chance of 100 after 0 starts a load, and the next opportunity shows its ad. */
    @Test fun AO_9_aPositiveChanceAfterZeroLoadsAndTheNextOpportunityShows() {
        val f = Fixture(settings = AppOpenSettings(true, chance = 0, dailyCap = 1)).warm()
        f.allow(true)
        assertTrue(f.loads.isEmpty())
        f.settings = f.settings.copy(chance = 100)
        f.ads.refresh()
        assertEquals(1, f.loads.size)
        val ad = Ad()
        f.loads.single().loaded(ad)
        f.enter(true)
        assertSame(ad, f.presented.single().ad)
    }

    @Test fun RC_11_activatedValuesApplyAtTheNextOpportunity() {
        val f = Fixture(settings = AppOpenSettings(true, chance = 30, dailyCap = 2), stored = AllowanceDay(A, 1)).warm()
        f.ready()
        f.r = 30
        f.enter(true)
        assertTrue(f.presented.isEmpty())
        assertEquals(AllowanceDay(A, 1), f.disk)
        f.settings = f.settings.copy(chance = 100)
        f.enter(true)
        assertEquals(1, f.presented.size)
        assertEquals(AllowanceDay(A, 2), f.disk)
    }

    // Evaluation (AO).

    @Test fun AO_1_AO_2_AO_3_theDrawDecides() {
        for ((chance, r, shown) in listOf(Triple(100, 99, true), Triple(30, 29, true), Triple(30, 30, false))) {
            val f = Fixture(settings = AppOpenSettings(true, chance, 1)).warm()
            f.ready()
            f.r = r
            f.enter(true)
            assertEquals(shown, f.presented.size == 1, "chance $chance r $r")
            assertEquals(1, f.draws)
        }
        // AO-1 with AO-9 (#3349): at chance 0 no ad is loaded, so the opportunity has nothing to draw for (AO-4).
        val zero = Fixture(settings = AppOpenSettings(true, 0, 1)).warm()
        zero.allow(true)
        zero.r = 0
        zero.enter(true)
        assertTrue(zero.presented.isEmpty())
        assertEquals(0, zero.draws)
    }

    @Test fun AO_4_aReturnWithoutALoadedAdKeepsWeatherAndALaterLoadWaitsForALaterOpportunity() {
        val f = Fixture().warm()
        f.allow(true)
        f.enter(true)
        assertEquals(0, f.draws)
        f.loads.last().loaded(Ad())
        assertTrue(f.presented.isEmpty(), "a load after the evaluation shows nothing")
        f.enter(true)
        assertEquals(1, f.presented.size)
    }

    @Test fun AO_4a_PR_1_aColdLaunchLoadBeforeWeatherIsReadyIsEvaluatedAtTheLoad() {
        val f = Fixture()
        f.allow(true)
        f.enter(true)
        assertTrue(f.presented.isEmpty())
        f.loads.last().loaded(Ad())
        assertEquals(1, f.presented.size)
        assertEquals(listOf("presenting"), f.listened)
        f.ads.weatherSettled()
        assertEquals(1, f.presented.size)
        assertEquals(1, f.draws)
    }

    @Test fun AO_5_anExpiredAdIsDiscardedAndReloadedAndThisOpportunityIsSkipped() {
        val f = Fixture().warm()
        f.ready()
        f.clock = AppOpenPolicy.MAX_AGE_MS
        f.enter(true)
        assertTrue(f.presented.isEmpty())
        assertEquals(0, f.draws)
        assertEquals(2, f.loads.size, "a new load replaces the expired ad")
        f.loads.last().loaded(Ad())
        assertTrue(f.presented.isEmpty())
        f.enter(true)
        assertEquals(1, f.presented.size)
    }

    @Test fun AO_6_weatherReadyBeforeTheLoadEndsTheColdOpportunity() {
        val f = Fixture()
        f.allow(true)
        f.enter(true)
        f.ads.weatherSettled()
        f.loads.last().loaded(Ad())
        assertTrue(f.presented.isEmpty())
        assertEquals(0, f.draws)
    }

    @Test fun AO_6a_cachedWeatherReadyBeforeEntryThenALoadPresentsNothing() {
        val f = Fixture()
        f.ads.weatherSettled()
        f.allow(true)
        f.enter(true)
        f.loads.last().loaded(Ad())
        assertTrue(f.presented.isEmpty())
        assertEquals(0, f.draws)
    }

    @Test fun AO_6a_weatherReadyThenALoadThenTheFirstEntryPresentsNothingAndKeepsTheAd() {
        val f = Fixture()
        f.ads.weatherSettled()
        f.allow(true)
        f.loads.single().loaded(Ad())
        f.enter(true)
        assertTrue(f.presented.isEmpty(), "the cold opportunity closed when weather became ready")
        assertEquals(0, f.draws)
        assertNull(f.disk)
        // The ad serves the next entry.
        f.enter(true)
        assertEquals(1, f.presented.size)
        assertEquals(1, f.loads.size)
    }

    @Test fun PR_2_aReturnPresentsWithinTheEntryFromTheEnteringActivity() {
        val f = Fixture().warm()
        f.ready()
        val entering = mutableListOf<ReadyAppOpenAd>()
        f.ads.attach { ad, _ -> entering += ad }
        f.enter(true)
        assertEquals(1, entering.size, "presented during the entry call, by the host attached for it")
        assertTrue(f.presented.isEmpty(), "not by the earlier host")
    }

    /**
     * CODEX-3265-1: the repository holds the selected place's weather before the activity's collector reports it; the
     * load answering in between presents nothing, because the cold presentation reads the weather itself.
     */
    @Test fun AO_6a_weatherHeldBeforeTheCollectorReportsItEndsTheColdOpportunity() {
        val f = Fixture()
        f.allow(true)
        f.enter(true)
        f.weatherSettled = true
        f.loads.single().loaded(Ad())
        assertTrue(f.presented.isEmpty())
        assertEquals(0, f.draws)
        assertNull(f.disk)
        f.ads.weatherSettled()
        f.enter(true)
        assertEquals(1, f.presented.size, "the ad serves the next entry")
    }

    @Test fun AO_6a_weatherHeldAtTheColdEntryEndsTheColdOpportunity() {
        val f = Fixture()
        f.weatherSettled = true
        f.allow(true)
        f.loads.single().loaded(Ad())
        f.enter(true)
        assertTrue(f.presented.isEmpty())
        assertEquals(0, f.draws)
    }

    /** AO-6b (CODEX-3265-21): the first weather request failed and its retry prompt shows, then an ad loads. */
    @Test fun AO_6b_aFailedFirstWeatherLoadEndsTheColdOpportunityAndKeepsTheAd() {
        val f = Fixture()
        f.allow(true)
        f.enter(true)
        // The request fails: the retry prompt shows (the session's state; the activity's signal has not run yet).
        f.weatherSettled = true
        f.loads.single().loaded(Ad())
        assertTrue(f.presented.isEmpty(), "never over the retry prompt")
        assertEquals(0, f.draws)
        assertNull(f.disk)
        f.enter(true)
        assertEquals(1, f.presented.size, "the ad was kept for the next entry")
        assertEquals(1, f.loads.size)
    }

    /** AO-6c (CODEX-3265-22): a main activity created anew in the live process enters as a return, not a cold launch. */
    @Test fun AO_6c_aNewActivityInALiveProcessIsEvaluatedAsAReturn() {
        val f = Fixture()
        f.allow(true)
        f.ads.entry(opportunity = true, cold = false)
        assertEquals(0, f.draws, "no ad at the return")
        f.loads.single().loaded(Ad())
        assertTrue(f.presented.isEmpty(), "AO-4: a later load serves a later entry only")
        f.ads.entry(opportunity = true, cold = false)
        assertEquals(1, f.presented.size)
    }

    /**
     * RC-8, AO-7 (CODEX-3265-19): every format turned off before anything asked the coordinator to refresh: the load's
     * answer and the next reservation read the gate now and present nothing.
     */
    @Test fun RC_8_AO_7_aGateClosedBeforeAnyRefreshStopsTheLoadAndTheReservation() {
        val cold = Fixture()
        cold.allow(true)
        cold.enter(true)
        cold.allowed = false
        cold.loads.single().loaded(Ad())
        assertTrue(cold.presented.isEmpty())
        assertEquals(0, cold.draws)

        val warm = Fixture().warm()
        warm.ready()
        warm.allowed = false
        warm.enter(true)
        assertTrue(warm.presented.isEmpty())
        assertEquals(0, warm.draws)
        assertNull(warm.disk)
    }

    @Test fun PR_1_aColdLaunchAdLoadedBeforeTheEntryCoversTheLoadingSurface() {
        val f = Fixture()
        f.allow(true)
        f.loads.single().loaded(Ad())
        f.enter(true)
        assertEquals(1, f.presented.size, "weather is not ready: the ad covers the loading surface")
        assertEquals(listOf("presenting"), f.listened)
    }

    @Test fun AO_7_aPendingLoadIsDiscardedWhenEligibilityDrops() {
        for (drop in listOf("consent", "switch", "privacy form")) {
            val f = Fixture()
            f.allow(true)
            f.enter(true)
            val pending = f.loads.single()
            when (drop) {
                "switch" -> { f.settings = f.settings.copy(enabled = false); f.ads.refresh() }
                else -> f.allow(false)
            }
            pending.loaded(Ad())
            assertTrue(f.presented.isEmpty(), drop)
            f.settings = f.settings.copy(enabled = true)
            f.allow(true)
            f.ads.weatherSettled()
            f.enter(true)
            assertTrue(f.presented.isEmpty(), "$drop: the stale result never becomes the loaded ad")
            assertEquals(2, f.loads.size, drop)
        }
    }

    @Test fun AO_7_aLoadAnsweredAfterTheSwitchWasTurnedOffWithoutARefreshIsDropped() {
        val f = Fixture().warm()
        f.allow(true)
        f.settings = f.settings.copy(enabled = false)
        f.loads.single().loaded(Ad())
        f.settings = f.settings.copy(enabled = true)
        f.enter(true)
        assertTrue(f.presented.isEmpty())
    }

    @Test fun AO_8_oneOpportunityHasAtMostOneDrawAndOnePresentation() {
        val f = Fixture(settings = AppOpenSettings(true, 100, 5))
        f.allow(true)
        f.enter(true)
        f.loads.last().loaded(Ad())
        f.ads.weatherSettled()
        f.ads.endColdWindow()
        assertEquals(1, f.draws)
        assertEquals(1, f.presented.size)
    }

    @Test fun E_7_firstUseSetupStillShowingAtTheColdEvaluationDrawsNothing() {
        val f = Fixture()
        f.setupDone = false
        f.allow(true)
        f.enter(true)
        f.loads.last().loaded(Ad())
        assertTrue(f.presented.isEmpty())
        assertEquals(0, f.draws)
    }

    @Test fun skippedEntriesDrawNothingButPreload() {
        val f = Fixture()
        f.allow(true)
        f.loads.single().loaded(Ad())
        f.enter(false)
        f.enter(false)
        assertEquals(0, f.draws)
        assertTrue(f.presented.isEmpty())
        // The skipped cold entry ended the cold launch: the next entry is a return, evaluated at once.
        f.enter(true)
        assertEquals(1, f.presented.size)
    }

    @Test fun noHostMeansNoDraw() {
        val f = Fixture().warm()
        f.ready()
        f.ads.attach(null)
        f.enter(true)
        assertEquals(0, f.draws)
        assertTrue(f.presented.isEmpty())
        f.ads.attach(f.host)
        f.enter(true)
        assertEquals(1, f.presented.size)
    }

    @Test fun theColdWindowEndsWhenTheUserCanInteract() {
        val f = Fixture()
        f.allow(true)
        f.enter(true)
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
        f.enter(true)
        assertEquals(AllowanceDay(A, 1), storedAtPresent)
    }

    @Test fun AL_8_aFailedPersistMeansNoPresentCall() {
        val f = Fixture().warm()
        f.ready()
        f.failWrites = true
        f.enter(true)
        assertTrue(f.presented.isEmpty())
        assertEquals(1, f.draws)
        assertTrue(f.listened.isEmpty())
    }

    @Test fun AL_2_AL_10_aChargeSurvivesARestartWithCap1() {
        val f = Fixture().warm()
        f.ready()
        f.enter(true)
        // The process ends before any impression callback; a new process on the same date and store.
        val restarted = Fixture(stored = f.disk).warm()
        restarted.allow(true)
        assertTrue(restarted.loads.isEmpty(), "no request while the allowance is spent")
        restarted.enter(true)
        assertTrue(restarted.presented.isEmpty())
        assertEquals(0, restarted.draws)
    }

    @Test fun AL_3_AL_10a_aLaterDateStartsAt0() {
        val f = Fixture(stored = AllowanceDay(A, 1)).warm()
        f.today = B
        f.ready()
        f.enter(true)
        assertEquals(1, f.presented.size)
        assertEquals(AllowanceDay(B, 1), f.disk)
    }

    @Test fun AL_4a_anEarlierDateIsSkipped() {
        val f = Fixture(stored = AllowanceDay(B, 1), settings = AppOpenSettings(true, 100, 99)).warm()
        f.today = A
        f.allow(true)
        f.enter(true)
        assertTrue(f.presented.isEmpty())
        assertEquals(0, f.draws)
        assertTrue(f.loads.isEmpty())
    }

    @Test fun AL_4d_theImpressionDateIsCharged() {
        val f = Fixture().warm()
        f.ready()
        f.enter(true)
        val events = f.presented.single().events
        events.showed()
        f.today = B
        events.impression()
        assertEquals(AllowanceDay(B, 1), f.disk)
        events.dismissed()
        f.allow(true)
        f.enter(true)
        assertEquals(1, f.presented.size, "the next opportunity on B is skipped")
        assertEquals(1, f.loads.size)
    }

    @Test fun AL_5_aRaisedCapAllowsTwoMoreImpressionsTodayThenSkips() {
        val f = Fixture(stored = AllowanceDay(A, 1), settings = AppOpenSettings(true, 100, 3)).warm()
        repeat(2) {
            f.ready()
            f.enter(true)
            f.presented.last().events.run { showed(); impression(); dismissed() }
        }
        assertEquals(2, f.presented.size)
        f.loads.lastOrNull()?.loaded(Ad())
        f.enter(true)
        assertEquals(2, f.presented.size)
        assertEquals(AllowanceDay(A, 3), f.disk)
    }

    @Test fun AL_6_AL_6a_aLoweredCapSkipsTheNextOpportunity() {
        for (count in listOf(3L, 1L)) {
            val f = Fixture(stored = AllowanceDay(A, count), settings = AppOpenSettings(true, 100, 1)).warm()
            f.allow(true)
            f.enter(true)
            assertTrue(f.presented.isEmpty(), "count $count")
            assertEquals(0, f.draws)
            assertTrue(f.loads.isEmpty(), "count $count: no request while the allowance is spent")
        }
    }

    @Test fun AL_7_cap0NeverShowsAndLeavesTheCount() {
        val f = Fixture(settings = AppOpenSettings(true, 100, 0)).warm()
        f.allow(true)
        f.enter(true)
        assertTrue(f.presented.isEmpty())
        assertNull(f.disk)
    }

    @Test fun AL_8a_aSecondOpportunityWhilePresentingIsIgnored() {
        val f = Fixture(settings = AppOpenSettings(true, 100, 5)).warm()
        f.ready()
        f.enter(true)
        assertEquals(1, f.draws)
        f.enter(true)
        f.ads.weatherSettled()
        assertEquals(1, f.draws)
        assertEquals(1, f.presented.size)
        assertTrue(f.ads.presenting)
        assertEquals(1, f.loads.size, "no load while presenting")
    }

    @Test fun AL_9_aPresentationErrorRefundsAndOpensWeatherWithoutASecondDraw() {
        val f = Fixture().warm()
        f.ready()
        f.enter(true)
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
        f.enter(true)
        assertEquals(2, f.presented.size)
    }

    @Test fun AL_9_aShowThatThrowsIsAPresentationError() {
        val f = Fixture().warm()
        f.ready()
        f.ads.attach { _, _ -> throw IllegalStateException("sdk") }
        f.enter(true)
        assertEquals(AllowanceDay(A, 0), f.disk)
        assertFalse(f.ads.presenting)
        assertTrue(f.lifecycle().contains("show_failed"))
    }

    @Test fun AL_11_twoImpressionCallbacksChargeOnce() {
        val f = Fixture(settings = AppOpenSettings(true, 100, 5)).warm()
        f.ready()
        f.enter(true)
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
            f.enter(true)
            val events = f.presented.single().events
            events.showed()
            if (impression) events.impression()
            events.dismissed()
            assertEquals(AllowanceDay(A, 1), f.disk)
            assertFalse(f.ads.presenting)
            assertEquals(2, f.loads.size, "PR-5 preload after dismissal")
            f.loads.last().loaded(Ad())
            f.enter(true)
            assertEquals(2, f.presented.size, "impression $impression: the next opportunity is evaluated normally")
        }
    }

    @Test fun staleEventsOfAFinishedPresentationChangeNothing() {
        val f = Fixture(settings = AppOpenSettings(true, 100, 5)).warm()
        f.ready()
        f.enter(true)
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
        f.enter(true)
        f.presented.single().events.clicked()
        assertTrue("clicked" in f.listened)
    }

    // Loads and analytics.

    @Test fun lifecycleEventsAndLoadErrorsAreTrackedAsAppOpen() {
        val f = Fixture(settings = AppOpenSettings(true, 100, 2)).warm()
        f.allow(true)
        f.loads.single().failed(3)
        assertEquals(listOf("request", "failed"), f.lifecycle())
        assertEquals("ad_load_error" to mapOf<String, Any?>("ad_format" to "app_open", "error_code" to 3), f.events.last())
        f.clock += AppOpenAds.RETRY_AFTER_FAILURE_MS
        f.enter(true)
        f.loads.last().loaded(Ad())
        f.enter(true)
        f.presented.single().events.run { showed(); impression(); dismissed() }
        assertEquals(listOf("request", "failed", "request", "loaded", "show", "impression", "hide", "request"), f.lifecycle())
        assertTrue(f.events.all { it.first != "ad_lifecycle" || it.second["ad_format"] == "app_open" })
    }

    @Test fun aFailedLoadIsRetriedAtLeastAMinuteLater() {
        val f = Fixture().warm()
        f.allow(true)
        f.loads.single().failed(2)
        f.enter(true)
        f.allow(true)
        assertEquals(1, f.loads.size)
        f.clock += AppOpenAds.RETRY_AFTER_FAILURE_MS
        f.enter(true)
        assertEquals(2, f.loads.size)
        f.loads.last().failed(-1)
        assertEquals("ad_lifecycle", f.events.last().first, "a code outside 0..999 is not reported")
    }

    @Test fun oneLoadAtATime() {
        val f = Fixture().warm()
        f.allow(true)
        f.allow(true)
        f.ads.refresh()
        f.enter(true)
        assertEquals(1, f.loads.size)
    }
}
