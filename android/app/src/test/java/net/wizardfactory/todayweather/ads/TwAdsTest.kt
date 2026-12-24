package net.wizardfactory.todayweather.ads

import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import net.wizardfactory.todayweather.analytics.RemoteBannerConfig
import net.wizardfactory.todayweather.analytics.RemoteConfigSource
import net.wizardfactory.todayweather.core.domain.ads.BannerPolicy
import net.wizardfactory.todayweather.core.domain.shell.FullScreenPresentation
import net.wizardfactory.todayweather.core.domain.shell.Strip
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The banner of an app open (TwAds with the emi adapter and `Monetization.loadConfig`, #2894 AC1, V21): it loads once
 * the Ads SDK started, waits for the finished Remote Config policy, honors the delay from the app's opening, the kill
 * switch and a page's hiding, counts one exposure, keeps loads 5 s apart and loads a new banner for a new activity.
 */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class TwAdsTest {
    /** Remote Config answering as told; [fetch] null leaves the fetch without an answer. */
    private class Source(var stored: Map<String, String>, var fetched: Map<String, String>?, var fetch: Boolean? = true) : RemoteConfigSource {
        private var values = stored
        var pendingFetch: ((Boolean) -> Unit)? = null
        override fun setDefaults(defaults: Map<String, Any>, done: (Boolean) -> Unit) = done(true)
        override fun setSettings(fetchTimeoutSeconds: Long, minimumFetchIntervalSeconds: Long, done: (Boolean) -> Unit) = done(true)
        override fun loadActivated(done: (Boolean) -> Unit) = done(true)
        override fun fetchAndActivate(done: (Boolean) -> Unit) {
            when (fetch) {
                null -> pendingFetch = { ok -> if (ok) fetched?.let { values = it }; done(ok) }
                true -> { fetched?.let { values = it }; done(true) }
                false -> done(false)
            }
        }
        override fun values() = values
    }

    @Test
    fun theBannerSwitchAppliesEvenWhenTheLegacyDelayIsInvalid() = runTest {
        val source = Source(policy("true", "invalid", "true"), policy("true", "invalid", "false"), fetch = null)
        val config = RemoteBannerConfig(source, backgroundScope)
        config.load()
        assertTrue(config.policy.value.appBannerEnabled)
        source.pendingFetch!!.invoke(true)
        assertFalse(config.policy.value.appBannerEnabled)
        assertTrue(config.policy.value.ready)
    }

    private class Banner(private val recoveryFailsSynchronously: Boolean = false) : BannerAdapter {
        val created = mutableListOf<Pair<() -> Unit, (BannerLoadFailure) -> Unit>>()
        val widths = mutableListOf<Int>()
        var destroyed = 0
        override fun create(widthDp: Int, onLoaded: () -> Unit, onFailed: (BannerLoadFailure) -> Unit) {
            widths += widthDp
            created += onLoaded to onFailed
            if (recoveryFailsSynchronously && widths.size == 2) onFailed(BannerLoadFailure.NETWORK)
        }
        override fun destroy() {
            destroyed++
        }
        fun load() = created.last().first()
        fun fail(failure: BannerLoadFailure = BannerLoadFailure.NO_FILL) = created.last().second(failure)
    }

    /** [banner]'s activity is created and resumed: MainActivity's onCreate attaches it, its onResume resumes it. */
    private fun TwAds.attachResumed(banner: BannerAdapter) {
        attach(banner)
        setResumed(true)
    }

    /** The shell reserved and laid out the strip of [width] for the banner (BA-3), with nothing covering it. */
    private fun TwAds.reserve(width: Int = WIDTH, height: Int = HEIGHT) = place(Strip(width, height), Strip(width, height), covered = false)

    /** [TwAds.place] with strips of [HEIGHT] at the widths given. */
    private fun TwAds.place(slot: Int?, reserved: Int?, covered: Boolean) =
        place(slot?.let { Strip(it, HEIGHT) }, reserved?.let { Strip(it, HEIGHT) }, covered)

    /**
     * CODEX-3271-3: the window's height changed at the same width, so the SDK's adaptive height did: the strip of the new
     * height requests a new banner (the old one does not show in it), and a width that got no fill is not requested at
     * its new height (no-fills are kept by width, CODEX-3269-12 on iOS).
     */
    @Test
    fun BA_9_aNewHeightAtTheSameWidthRequestsANewBannerAndANoFillStaysByWidth() = runTest {
        val ads = ads()
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve()
        ads.onSdkReady()
        banner.load()
        assertTrue(ads.shown.value)
        advanceTimeBy(10_000)
        ads.reserve(WIDTH, HEIGHT + 10)
        assertFalse(ads.shown.value, "the banner of the old height does not show in the taller strip")
        assertEquals(listOf(WIDTH, WIDTH), banner.widths, "a new banner is requested for the new height")
        banner.fail()
        assertFalse(ads.wanted.value)
        advanceTimeBy(10_000)
        ads.reserve(WIDTH, HEIGHT + 20)
        assertEquals(2, banner.created.size, "the width that got no fill is not requested at another height")
        assertFalse(ads.wanted.value)
    }

    private val events = mutableListOf<String>()
    private val track: (String, Map<String, Any?>) -> Boolean = { name, params ->
        events += if (name == "ad_lifecycle") "${params["action"]}" else "$name ${params.values.joinToString()}"
        true
    }

    /** The all-ads pair, with the banner's own switch on unless [banner] says otherwise. */
    private fun policy(enabled: String, delay: String, banner: String? = "true") =
        mapOf("tw_banner_enabled" to enabled, "tw_banner_delay_seconds" to delay) +
            (banner?.let { mapOf(RemoteBannerConfig.APP_BANNER_ENABLED to it) } ?: emptyMap())

    private fun TestScope.ads(source: RemoteConfigSource? = Source(policy("true", "0"), null)) =
        TwAds(backgroundScope, RemoteBannerConfig(source, backgroundScope), track) { testScheduler.currentTime }

    @Test
    fun theBannerLoadsAfterTheSdkStartedAndShowsAtOnce() = runTest {
        val ads = ads()
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve()
        runCurrent()
        assertTrue(banner.created.isEmpty(), "no banner before the Ads SDK started")
        ads.onSdkReady()
        assertEquals(1, banner.created.size)
        assertFalse(ads.shown.value)
        banner.load()
        assertTrue(ads.shown.value)
        assertEquals(listOf("ad_policy_exposure 0", "show"), events)
    }

    @Test
    fun theFirstBannerIsRequestedOnlyWithTheFinishedPolicy() = runTest {
        val source = Source(policy("true", "0"), policy("true", "0"), fetch = null)
        val ads = ads(source)
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve()
        ads.onSdkReady()
        runCurrent()
        assertTrue(banner.created.isEmpty(), "no request while the fetch may still turn the banner off")
        assertFalse(ads.shown.value)
        assertEquals(listOf("hide"), events, "the first evaluation hides, as the plugin's first hide")
        source.pendingFetch!!(true)
        runCurrent()
        banner.load()
        assertTrue(ads.shown.value)
    }

    @Test
    fun aTimedOutFetchReleasesTheBannerWithTheStoredPolicyAndALateAnswerIsIgnored() = runTest {
        val source = Source(policy("true", "0"), policy("false", "0"), fetch = null)
        val ads = ads(source)
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve()
        ads.onSdkReady()
        advanceTimeBy(11_999)
        assertTrue(banner.created.isEmpty())
        assertFalse(ads.shown.value)
        advanceTimeBy(2)
        banner.load()
        assertTrue(ads.shown.value, "the policy is final 12 s after the app opened")
        source.pendingFetch!!(true)
        runCurrent()
        assertTrue(ads.shown.value, "the stricter late answer does not apply")
    }

    @Test
    fun theDelayCountsFromTheAppOpening() = runTest {
        val ads = ads(Source(policy("true", "30"), null))
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve()
        advanceTimeBy(10_000)
        ads.onSdkReady()
        runCurrent()
        assertFalse(ads.wanted.value, "no strip while the delay runs")
        assertTrue(banner.created.isEmpty(), "and no request, even into a strip the layout still holds (CODEX-3266-1)")
        advanceTimeBy(19_000)
        assertTrue(banner.created.isEmpty())
        advanceTimeBy(1_001)
        assertTrue(ads.wanted.value)
        assertEquals(listOf(WIDTH), banner.widths, "requested once the delay ends, into the reserved strip")
        banner.load()
        assertTrue(ads.shown.value)
        assertEquals(listOf("hide", "ad_policy_exposure 30", "show"), events)
    }

    @Test
    fun theKillSwitchRequestsNoBannerAlsoFromTheStoredPolicyOffline() = runTest {
        val ads = ads(Source(policy("false", "0"), null, fetch = false))
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve()
        ads.onSdkReady()
        advanceTimeBy(60_000)
        assertTrue(banner.created.isEmpty(), "tw_banner_enabled false: no ad format loads (#3211 AC4)")
        assertFalse(ads.shown.value)
        assertEquals(listOf("hide"), events)
    }

    @Test
    fun withoutFirebaseTheDefaultsRequestNoBanner() = runTest {
        val ads = ads(source = null)
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve()
        ads.onSdkReady()
        advanceTimeBy(60_000)
        assertTrue(banner.created.isEmpty(), "tw_app_banner_enabled ships false")
        assertFalse(ads.shown.value)
    }

    @Test
    fun anOfflineFirstStartReadsTheDefaultsOnly() = runTest {
        // A fresh install offline: nothing stored, the fetch fails; the in-app defaults decide.
        val defaults = mutableMapOf<String, Any>()
        val source = object : RemoteConfigSource {
            override fun setDefaults(defaults0: Map<String, Any>, done: (Boolean) -> Unit) { defaults += defaults0; done(true) }
            override fun setSettings(fetchTimeoutSeconds: Long, minimumFetchIntervalSeconds: Long, done: (Boolean) -> Unit) = done(true)
            override fun loadActivated(done: (Boolean) -> Unit) = done(true)
            override fun fetchAndActivate(done: (Boolean) -> Unit) = done(false)
            override fun values() = defaults.mapValues { it.value.toString() }
        }
        val ads = ads(source)
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve()
        ads.onSdkReady()
        advanceTimeBy(60_000)
        assertEquals(false, defaults[RemoteBannerConfig.APP_BANNER_ENABLED], "the new key is registered off")
        assertTrue(banner.created.isEmpty())
        assertFalse(ads.shown.value)
    }

    /**
     * Only "true" of `tw_app_banner_enabled` turns the banner on. The retired keys (#3262) change nothing: whatever
     * `tw_native_enabled`, `tw_interstitial_enabled` and `tw_interstitial_chance` say, the state is the same.
     */
    @Test
    fun onlyTheBannerSwitchSelectsTheBannerAndTheRetiredKeysChangeNothing() = runTest {
        val retired = listOf(
            emptyMap(),
            mapOf("tw_native_enabled" to "true", "tw_interstitial_enabled" to "true", "tw_interstitial_chance" to "100"),
            mapOf("tw_native_enabled" to "false", "tw_interstitial_enabled" to "false", "tw_interstitial_chance" to "0"),
            mapOf("tw_native_enabled" to "x", "tw_interstitial_enabled" to "", "tw_interstitial_chance" to "-1"),
        )
        for ((banner, expected) in listOf("true" to true, "false" to false, null to false, "TRUE" to false, "1" to false)) {
            val states = retired.map { keys ->
                val config = RemoteBannerConfig(Source(policy("true", "0", banner) + keys, null), backgroundScope)
                config.load()
                config.policy.value
            }
            assertEquals(expected, states.first().appBannerEnabled, "banner=$banner")
            assertTrue(states.first().policy.enabled, "the all-ads gate is unaffected")
            assertEquals(listOf(states.first()), states.distinct(), "banner=$banner: the retired keys change nothing")
        }
        assertEquals(RemoteBannerConfig.State(BannerPolicy.DEFAULT, ready = false).appBannerEnabled, false)
    }

    @Test
    fun aBannerSwitchedOffLoadsNothingAndShowsNothing() = runTest {
        val ads = ads(Source(policy("true", "0", banner = "false"), null))
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve()
        ads.onSdkReady()
        advanceTimeBy(60_000)
        assertTrue(banner.created.isEmpty())
        assertFalse(ads.shown.value)
        assertTrue(events.none { it.startsWith("ad_policy_exposure") }, "no exposure without the format")
    }

    @Test
    fun aFetchTurningTheBannerOnRequestsItAndOffDestroysIt() = runTest {
        val source = Source(policy("true", "0", banner = "false"), policy("true", "0", banner = "true"), fetch = null)
        val ads = ads(source)
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve()
        ads.onSdkReady()
        runCurrent()
        assertTrue(banner.created.isEmpty())
        source.pendingFetch!!(true)
        runCurrent()
        assertEquals(1, banner.created.size, "the fetched switch applies in the same app open")
        banner.load()
        assertTrue(ads.shown.value)

        val off = Source(policy("true", "0", banner = "true"), policy("true", "0", banner = "false"), fetch = null)
        val other = ads(off)
        val second = Banner()
        other.attachResumed(second)
        other.reserve()
        other.onSdkReady()
        off.pendingFetch!!(true)
        runCurrent()
        assertTrue(second.created.isEmpty(), "the stored on value does not request before the fetch has answered")
        assertFalse(other.shown.value)
    }

    @Test
    fun withdrawnPermissionHidesAndDestroysTheBannerAndAReturnLoadsANewOne() = runTest {
        val ads = ads()
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve()
        ads.onSdkReady()
        banner.load()
        assertTrue(ads.shown.value)
        ads.setPermitted(false)
        assertFalse(ads.shown.value)
        assertEquals(1, banner.destroyed)
        advanceTimeBy(5_001)
        ads.setPermitted(true)
        assertEquals(2, banner.created.size)
        banner.load()
        assertTrue(ads.shown.value)
    }

    /**
     * CODEX-3266-23: a no-fill leaves the adapter holding its failed view; a withdrawal after the strip went releases it
     * once, and a new request after it replaces nothing more.
     */
    @Test
    fun aWithdrawalAfterANoFillReleasesTheFailedBanner() = runTest {
        val ads = ads()
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve()
        ads.onSdkReady()
        banner.fail()
        ads.place(WIDTH, null, covered = false)
        ads.setPermitted(false)
        assertFalse(ads.shown.value)
        assertEquals(1, banner.destroyed, "the failed view is released")
        ads.setPermitted(true)
        ads.setPermitted(false)
        assertEquals(1, banner.destroyed, "nothing more to release")
        advanceTimeBy(5_001)
        ads.setPermitted(true)
        ads.reserve()
        assertEquals(listOf(WIDTH, WIDTH), banner.widths, "the no-fill was forgotten with the eligibility")
        assertEquals(1, banner.destroyed, "a request after a release has nothing to replace")
    }

    @Test
    fun aPageCanHideTheBannerAndShowItAgain() = runTest {
        val ads = ads()
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve()
        runCurrent()
        ads.onSdkReady()
        banner.load()
        ads.setShowAds(false)
        assertFalse(ads.shown.value)
        ads.setShowAds(true)
        assertTrue(ads.shown.value)
        assertEquals(1, events.count { it.startsWith("ad_policy_exposure") }, "one exposure per app open")
    }

    @Test
    fun aNewActivityLoadsANewBannerFiveSecondsAfterTheLastLoad() = runTest {
        val ads = ads()
        val first = Banner()
        ads.attachResumed(first)
        ads.reserve()
        runCurrent()
        ads.onSdkReady()
        first.load()
        advanceTimeBy(2_000)
        val second = Banner()
        ads.attachResumed(second)
        ads.reserve()
        assertEquals(1, first.destroyed)
        assertFalse(ads.shown.value, "hidden until the new banner has loaded")
        assertTrue(second.created.isEmpty())
        advanceTimeBy(3_001)
        assertEquals(1, second.created.size)
        first.load()
        assertFalse(ads.shown.value, "the destroyed banner's answer counts for nothing")
        second.load()
        assertTrue(ads.shown.value)
        ads.detach(first)
        assertTrue(ads.shown.value, "the old activity going away later changes nothing")
        ads.detach(second)
        assertFalse(ads.shown.value)
        assertEquals(1, second.destroyed)
    }

    @Test
    fun aWaitingLoadIsCancelledWhenItsActivityGoes() = runTest {
        val ads = ads()
        val first = Banner()
        ads.attachResumed(first)
        ads.reserve()
        runCurrent()
        ads.onSdkReady()
        first.load()
        val second = Banner()
        ads.attachResumed(second)
        ads.reserve()
        ads.detach(second)
        advanceTimeBy(10_000)
        assertTrue(second.created.isEmpty())
        val third = Banner()
        ads.attachResumed(third)
        ads.reserve()
        assertEquals(1, third.created.size, "more than 5 s after the last load")
        third.created.single().second(BannerLoadFailure.NO_FILL)
        assertFalse(ads.shown.value, "a failed load shows nothing")
    }

    @Test
    fun aLoadAnsweringAfterItsActivityWentShowsNothing() = runTest {
        val ads = ads()
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve()
        runCurrent()
        ads.onSdkReady()
        ads.detach(banner)
        banner.load()
        assertFalse(ads.shown.value, "no activity, no banner to show")
    }

    @Test
    fun theStoredPolicyIsReadBeforeTheFetch() = runTest {
        val config = RemoteBannerConfig(Source(policy("true", "45"), policy("true", "15"), fetch = null), backgroundScope)
        config.load()
        assertEquals(RemoteBannerConfig.State(BannerPolicy(true, 45), ready = false, appBannerEnabled = true), config.policy.value)
        val invalid = RemoteBannerConfig(Source(policy("true", "x"), policy("TRUE", "0")), backgroundScope)
        invalid.load()
        assertEquals(RemoteBannerConfig.State(BannerPolicy.DEFAULT, ready = true, appBannerEnabled = true), invalid.policy.value,
            "an invalid pair is ignored whole")
    }

    /** App Open's presentation of one token, as its owner reports it: [start] and [end] at the SDK's moments. */
    private class Presentation : FullScreenPresentation {
        private val listeners = mutableListOf<FullScreenPresentation.Listener>()
        override var presenting = false
            private set
        val listening: Int get() = listeners.size
        fun start() {
            presenting = true
            listeners.toList().forEach { it.presentationStarted() }
        }
        fun end() {
            presenting = false
            listeners.toList().forEach { it.presentationEnded() }
        }
        override fun addListener(listener: FullScreenPresentation.Listener) {
            listeners += listener
        }
        override fun removeListener(listener: FullScreenPresentation.Listener) {
            listeners -= listener
        }
    }

    /**
     * PR-4 (#3372): the banner is hidden while the presentation it follows is presenting and returns at its end, the
     * ad's close, with no interaction; the hold hides the view only and keeps the loaded banner and its strip.
     */
    @Test
    fun PR_4_theBannerIsHiddenWhileTheAdIsPresentedAndReturnsAtItsClose() = runTest {
        val ads = ads()
        val presentation = Presentation()
        ads.follow(presentation)
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve()
        ads.onSdkReady()
        banner.load()
        assertTrue(ads.shown.value)
        presentation.start()
        assertFalse(ads.shown.value)
        // #3297 design F: the hold hides the view only; the banner still wants its strip, so the shell keeps it reserved.
        assertTrue(ads.wanted.value, "the strip's plan is kept while held")
        // The policy and loads go on underneath.
        ads.setPermitted(true)
        runCurrent()
        assertFalse(ads.shown.value)
        assertTrue(ads.wanted.value)
        presentation.end()
        assertTrue(ads.shown.value, "back at the close, with no interaction")
        assertEquals(1, banner.created.size, "the loaded banner was kept, not requested again")
        assertEquals(0, banner.destroyed)
        assertEquals(listOf("ad_policy_exposure 0", "show", "hide", "show"), events)
        ads.unfollow()
        assertEquals(0, presentation.listening, "an unfollowed presentation keeps no listener")
        presentation.start()
        assertTrue(ads.shown.value, "an unfollowed presentation holds nothing")
    }

    /** PR-4: the owner reports a presentation that fails to show as an end: it leaves no hold. */
    @Test
    fun PR_4_aPresentationThatFailsToShowReturnsTheBanner() = runTest {
        val ads = ads()
        val presentation = Presentation()
        ads.follow(presentation)
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve()
        ads.onSdkReady()
        banner.load()
        presentation.start()
        assertFalse(ads.shown.value)
        presentation.end()
        assertTrue(ads.shown.value)
    }

    /**
     * PR-4 (#3372): the end forces nothing: a banner a page hid during the ad stays hidden until the page shows it, and a
     * banner whose load had not answered at the close shows when it loads.
     */
    @Test
    fun PR_4_atTheEndTheOrdinaryRulesDecide() = runTest {
        val ads = ads()
        val presentation = Presentation()
        ads.follow(presentation)
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve()
        ads.onSdkReady()
        banner.load()
        presentation.start()
        ads.setShowAds(false)
        presentation.end()
        assertFalse(ads.shown.value, "not wanted at the close: hidden")
        ads.setShowAds(true)
        assertTrue(ads.shown.value)

        val later = ads()
        val laterPresentation = Presentation()
        later.follow(laterPresentation)
        val loading = Banner()
        later.attachResumed(loading)
        later.reserve()
        later.onSdkReady()
        assertEquals(1, loading.created.size, "requested")
        laterPresentation.start()
        laterPresentation.end()
        assertFalse(later.shown.value, "not loaded at the close: nothing to show")
        loading.load()
        assertTrue(later.shown.value, "shown when it loads")
    }

    /**
     * CODEX-3375-1 (the reviewer's sequence): a 268 dp banner shows; App Open presents over its activity, which pauses
     * under the ad; the window widens to a 328 dp strip and the spacing passes while the ad is up; the SDK's end comes
     * before the activity resumes. No new banner is created then, in an activity whose views were paused; its resume
     * requests exactly one.
     */
    @Test
    fun CODEX_3375_1_aNewWidthAtTheAdsEndIsRequestedOnlyAtTheResume() = runTest {
        val ads = ads()
        val presentation = Presentation()
        ads.follow(presentation)
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve(268)
        ads.onSdkReady()
        banner.load()
        assertTrue(ads.shown.value)
        presentation.start()
        ads.setResumed(false)
        ads.reserve(328)
        advanceTimeBy(10_000)
        assertEquals(listOf(268), banner.widths, "nothing requested under the ad")
        presentation.end()
        runCurrent()
        assertEquals(listOf(268), banner.widths, "no request at the SDK's end while the activity is paused")
        assertEquals(0, banner.destroyed, "the paused activity's banner view is kept")
        assertFalse(ads.shown.value, "the 268 dp banner does not show in the 328 dp strip")
        ads.setResumed(true)
        assertEquals(listOf(268, 328), banner.widths, "exactly one request at the resume")
        advanceTimeBy(10_000)
        assertEquals(listOf(268, 328), banner.widths)
        banner.load()
        assertTrue(ads.shown.value)
    }

    /** CODEX-3375-1: a loaded banner that fits returns at the SDK's end while the activity is still paused, requesting nothing. */
    @Test
    fun CODEX_3375_1_aFittingBannerReturnsAtTheEndWhilePausedWithoutARequest() = runTest {
        val ads = ads()
        val presentation = Presentation()
        ads.follow(presentation)
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve()
        ads.onSdkReady()
        banner.load()
        presentation.start()
        ads.setResumed(false)
        advanceTimeBy(10_000)
        presentation.end()
        assertTrue(ads.shown.value, "back at the end, before the resume")
        ads.setResumed(true)
        advanceTimeBy(10_000)
        assertTrue(ads.shown.value)
        assertEquals(1, banner.created.size, "no request at all")
        assertEquals(0, banner.destroyed)
    }

    /**
     * CODEX-3375-1: a request waiting for the 5 s spacing falls due while the activity is paused (behind another window):
     * nothing is requested then, and the resume requests it once.
     */
    @Test
    fun CODEX_3375_1_aRequestDueWhilePausedIsMadeOnceAtTheResume() = runTest {
        val ads = ads()
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve(268)
        ads.onSdkReady()
        banner.load()
        advanceTimeBy(1_000)
        ads.reserve(328)
        assertEquals(listOf(268), banner.widths, "the spacing holds the new width's request")
        ads.setResumed(false)
        advanceTimeBy(10_000)
        assertEquals(listOf(268), banner.widths, "not requested while paused")
        ads.setResumed(true)
        assertEquals(listOf(268, 328), banner.widths, "requested once at the resume")
        advanceTimeBy(10_000)
        assertEquals(listOf(268, 328), banner.widths)
    }

    /**
     * CODEX-3375-1: a new activity's banner (attached in onCreate) is requested at its first resume, not before; pausing
     * and resuming a resumed activity with its banner shown changes nothing.
     */
    @Test
    fun CODEX_3375_1_aNewActivitysBannerIsRequestedAtItsFirstResume() = runTest {
        val ads = ads()
        val banner = Banner()
        ads.attach(banner)
        ads.reserve()
        ads.onSdkReady()
        runCurrent()
        assertTrue(banner.created.isEmpty(), "not resumed yet")
        assertTrue(ads.wanted.value, "the strip's plan does not depend on the resume")
        ads.setResumed(true)
        assertEquals(1, banner.created.size)
        banner.load()
        assertTrue(ads.shown.value)
        ads.setResumed(false)
        assertTrue(ads.shown.value, "a paused activity keeps showing its banner")
        assertTrue(ads.wanted.value)
        ads.setResumed(true)
        assertEquals(1, banner.created.size)
        assertTrue(ads.shown.value)
        // A recreated activity: its new banner too waits for its resume.
        val next = Banner()
        ads.setResumed(false)
        ads.attach(next)
        ads.reserve()
        advanceTimeBy(10_000)
        assertTrue(next.created.isEmpty())
        ads.setResumed(true)
        assertEquals(1, next.created.size)
    }

    @Test
    fun BA_3_theBannerIsRequestedOnlyOnceItsStripIsReserved() = runTest {
        val ads = ads()
        val banner = Banner()
        ads.attachResumed(banner)
        ads.onSdkReady()
        runCurrent()
        assertTrue(ads.wanted.value, "the banner wants its strip before any request")
        assertTrue(banner.created.isEmpty(), "no request without a strip")
        ads.place(WIDTH, null, covered = false)
        assertTrue(banner.created.isEmpty(), "a slot alone is no reservation")
        ads.reserve()
        assertEquals(listOf(WIDTH), banner.widths, "requested at the strip's inner width")
        assertFalse(ads.shown.value, "the reserved strip stays inert while the banner loads")
        banner.load()
        assertTrue(ads.shown.value)
        assertTrue(ads.wanted.value)
    }

    /** CODEX-3266-1: the display delay holds the strip, and the request waits for the strip; nothing preloads. */
    @Test
    fun BA_3_theDelayHoldsTheStripAndTheRequestFollowsItsReservation() = runTest {
        val ads = ads(Source(policy("true", "30"), null))
        val banner = Banner()
        ads.attachResumed(banner)
        ads.place(WIDTH, null, covered = false)
        ads.onSdkReady()
        assertTrue(banner.created.isEmpty(), "no request during the delay")
        assertFalse(ads.wanted.value, "no strip while the delay runs")
        advanceTimeBy(30_001)
        assertTrue(ads.wanted.value)
        assertTrue(banner.created.isEmpty(), "a slot is no reservation")
        ads.reserve()
        assertEquals(listOf(WIDTH), banner.widths)
        assertFalse(ads.shown.value, "inert while it loads")
        banner.load()
        assertTrue(ads.shown.value)
    }

    @Test
    fun BA_4_aNoFillGivesUpTheStripAndRequestsNothingMore() = runTest {
        val ads = ads()
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve()
        ads.onSdkReady()
        banner.fail()
        assertFalse(ads.wanted.value, "the shell reclaims the strip at a stable transition")
        assertFalse(ads.shown.value)
        ads.place(WIDTH, null, covered = false)
        advanceTimeBy(120_000)
        ads.reserve()
        assertEquals(1, banner.created.size, "no retry in this activity, as before")
    }

    @Test
    fun aNetworkFailureRecoversOnlyAfterAnEligibleReportAndMatchingReservation() = runTest {
        val ads = ads()
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve()
        ads.onSdkReady()
        advanceTimeBy(10_000)
        banner.fail(BannerLoadFailure.NETWORK)
        assertFalse(ads.wanted.value)
        ads.place(WIDTH, null, covered = false)

        advanceTimeBy(119_999)
        ads.place(WIDTH, null, covered = false)
        assertFalse(ads.wanted.value, "cooldown runs from the failure")
        advanceTimeBy(1)
        runCurrent()
        assertFalse(ads.wanted.value, "elapsed time does not create a report")
        ads.place(WIDTH, WIDTH, covered = true)
        assertFalse(ads.wanted.value)
        ads.place(WIDTH, null, covered = false)
        assertTrue(ads.wanted.value, "the report reopens reservation")
        ads.place(WIDTH, WIDTH + 1, covered = false)
        assertEquals(listOf(WIDTH), banner.widths)
        ads.setShowAds(false)
        ads.reserve()
        assertEquals(listOf(WIDTH), banner.widths)
        ads.setShowAds(true)
        assertEquals(listOf(WIDTH, WIDTH), banner.widths)
        banner.load()
        assertTrue(ads.shown.value)
        banner.fail(BannerLoadFailure.NETWORK)
        assertTrue(ads.shown.value, "a refresh failure cannot change a settled load")

        advanceTimeBy(5_000)
        ads.reserve(WIDTH, HEIGHT + 10)
        assertEquals(listOf(WIDTH, WIDTH, WIDTH), banner.widths, "a new height uses the existing placement rule")
        banner.fail(BannerLoadFailure.NETWORK)
        advanceTimeBy(120_000)
        ads.reserve()
        assertFalse(ads.wanted.value, "the width already used its retry")
        assertEquals(3, banner.widths.size)
    }

    @Test
    fun retryFailureCannotReopenAndAnOldCallbackCannotChangeTheNewLoad() = runTest {
        val ads = ads()
        val banner = Banner(recoveryFailsSynchronously = true)
        ads.attachResumed(banner)
        ads.reserve()
        ads.onSdkReady()
        banner.fail(BannerLoadFailure.NETWORK)
        advanceTimeBy(120_000)
        ads.reserve()
        banner.created.first().first()
        assertFalse(ads.shown.value)
        repeat(2) {
            advanceTimeBy(120_000)
            ads.place(WIDTH, null, covered = false)
            ads.reserve(WIDTH, HEIGHT + 10)
        }
        assertFalse(ads.wanted.value)
        assertEquals(listOf(WIDTH, WIDTH), banner.widths)
    }

    @Test
    fun retryHistoryIsPerWidthAndClearedByEligibilityOrActivityChanges() = runTest {
        val ads = ads()
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve()
        ads.onSdkReady()
        banner.fail(BannerLoadFailure.NETWORK)
        advanceTimeBy(5_000)
        ads.reserve(WIDTH + 1)
        banner.fail(BannerLoadFailure.OTHER)
        assertEquals(listOf(WIDTH, WIDTH + 1), banner.widths, "cooldown at one width leaves other widths open")
        advanceTimeBy(115_000)
        ads.reserve(WIDTH + 1)
        assertFalse(ads.wanted.value, "an ambiguous failure is suppressed")
        ads.place(WIDTH, null, covered = false)
        assertTrue(ads.wanted.value)
        ads.setPermitted(false)
        assertFalse(ads.wanted.value)
        ads.setPermitted(true)
        ads.reserve()
        assertEquals(listOf(WIDTH, WIDTH + 1, WIDTH), banner.widths)
        banner.fail(BannerLoadFailure.NETWORK)
        val newBanner = Banner()
        ads.attachResumed(newBanner)
        ads.reserve()
        advanceTimeBy(5_000)
        runCurrent()
        assertEquals(listOf(WIDTH), newBanner.widths, "the new activity retains spacing and starts with no width history")
    }

    @Test
    fun BA_5_aFillOrAFailureLeavesTheReservationToTheShell() = runTest {
        val ads = ads()
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve()
        ads.onSdkReady()
        assertTrue(ads.wanted.value)
        banner.load()
        assertTrue(ads.wanted.value, "a fill changes what shows inside the strip, not the strip")
        assertTrue(ads.shown.value)
    }

    @Test
    fun BA_6_aCoveredBannerIsHiddenAndStaysLoadedForItsReturn() = runTest {
        val ads = ads()
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve()
        ads.onSdkReady()
        banner.load()
        ads.place(WIDTH, WIDTH, covered = true)
        assertFalse(ads.shown.value, "hidden at once under a dialog, the menu or the keyboard")
        ads.place(WIDTH, null, covered = true)
        assertFalse(ads.shown.value)
        assertTrue(ads.wanted.value, "still wanted: the shell decides when it may return")
        ads.reserve()
        assertTrue(ads.shown.value)
        assertEquals(1, banner.created.size)
        assertEquals(0, banner.destroyed)
        assertEquals(listOf("ad_policy_exposure 0", "show", "hide", "show"), events)
    }

    @Test
    fun BA_7_anOmittedBannerIsNeverRequested() = runTest {
        val ads = ads()
        val banner = Banner()
        ads.attachResumed(banner)
        ads.onSdkReady()
        ads.place(null, null, covered = false)
        advanceTimeBy(60_000)
        assertTrue(banner.created.isEmpty())
        assertFalse(ads.shown.value)
    }

    @Test
    fun BA_9_aNewStripWidthLoadsANewBannerAtThatWidth() = runTest {
        val ads = ads()
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve()
        ads.onSdkReady()
        banner.load()
        ads.reserve(600)
        assertFalse(ads.shown.value, "the old width's banner does not show in the new strip")
        assertEquals(0, banner.destroyed, "kept while the request waits for the spacing")
        advanceTimeBy(5_001)
        assertEquals(listOf(WIDTH, 600), banner.widths)
        assertEquals(1, banner.destroyed, "replaced at the request")
        banner.load()
        assertTrue(ads.shown.value)
    }

    @Test
    fun aNewActivityStartsWithoutAStrip() = runTest {
        val ads = ads()
        val first = Banner()
        ads.attachResumed(first)
        ads.reserve()
        ads.onSdkReady()
        first.load()
        advanceTimeBy(6_000)
        val second = Banner()
        ads.attachResumed(second)
        assertTrue(second.created.isEmpty(), "the new activity's shell reserves its own strip")
        ads.reserve()
        assertEquals(1, second.created.size)
    }

    /** RC-13: an invalid pair after a valid off keeps the all-ads gate off, also for a late fetch. */
    @Test
    fun RC_13_anInvalidPairAfterAValidOffKeepsTheBannerOff() = runTest {
        val source = Source(policy("false", "0"), policy("maybe", "0"), fetch = null)
        val ads = ads(source)
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve()
        ads.onSdkReady()
        source.pendingFetch!!(true)
        advanceTimeBy(60_000)
        assertTrue(banner.created.isEmpty(), "the stored valid off stays")
        assertFalse(ads.shown.value)
    }

    /** CODEX-3266-2: a request waiting for the 5 s spacing is dropped when the window can no longer hold a banner. */
    @Test
    fun BA_7_aRequestWaitingForTheSpacingIsDroppedWhenTheStripGoes() = runTest {
        val ads = ads()
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve()
        ads.onSdkReady()
        banner.load()
        ads.reserve(600)
        advanceTimeBy(1_000)
        ads.place(null, null, covered = false)
        advanceTimeBy(10_000)
        assertEquals(listOf(WIDTH), banner.widths, "the waiting request for 600 dp never ran")
        assertFalse(ads.shown.value)
    }

    /** CODEX-3266-3: a no-fill at one width keeps that width from retrying, but a strip of another width requests again. */
    @Test
    fun BA_9_aNoFillAtOneWidthLetsAnotherWidthRequest() = runTest {
        val ads = ads()
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve()
        ads.onSdkReady()
        banner.fail()
        assertFalse(ads.wanted.value, "the failed width's strip is given up")
        ads.place(WIDTH, null, covered = false)
        assertFalse(ads.wanted.value)
        advanceTimeBy(10_000)
        ads.place(600, null, covered = false)
        assertTrue(ads.wanted.value, "a wider window wants a strip again")
        ads.reserve(600)
        assertEquals(listOf(WIDTH, 600), banner.widths)
        banner.load()
        assertTrue(ads.shown.value)
    }

    /** CODEX-3266-13: a new width more than 5 s after the last load requests at once; the old banner does not show meanwhile. */
    @Test
    fun BA_3_aNewWidthAfterTheSpacingShowsNothingUntilItsLoad() = runTest {
        val ads = ads()
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve()
        ads.onSdkReady()
        banner.load()
        assertTrue(ads.shown.value)
        advanceTimeBy(6_000)
        ads.reserve(600)
        assertEquals(listOf(WIDTH, 600), banner.widths, "requested at once")
        assertFalse(ads.shown.value, "the strip is inert while the new banner loads")
        banner.load()
        assertTrue(ads.shown.value)
        assertEquals(listOf("ad_policy_exposure 0", "show", "hide", "show"), events)
    }

    /**
     * CODEX-3266-14: during a fling the shell keeps the reserved strip although the window lost its slot
     * (place(null, reserved)); a waiting request does not run when its timer ends, and nothing shows.
     */
    @Test
    fun BA_5_aStripKeptWithoutASlotNeitherRequestsNorShows() = runTest {
        val ads = ads()
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve()
        ads.onSdkReady()
        banner.load()
        ads.reserve(550)
        ads.place(null, 550, covered = false)
        advanceTimeBy(10_000)
        assertEquals(listOf(WIDTH), banner.widths, "no request for a strip the window cannot hold")
        assertFalse(ads.shown.value)
    }

    /** CODEX-3266-14: a load that answers after the slot went shows nothing in the strip kept for the fling. */
    @Test
    fun BA_5_aLateLoadAfterTheSlotWentShowsNothing() = runTest {
        val ads = ads()
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve(550)
        ads.onSdkReady()
        assertEquals(listOf(550), banner.widths)
        ads.place(null, 550, covered = false)
        banner.load()
        assertFalse(ads.shown.value, "the window cannot hold it")
        ads.reserve(550)
        assertTrue(ads.shown.value, "the slot is back: the loaded banner shows")
        assertEquals(1, banner.created.size)
    }

    /** CODEX-3266-19: a width that got a no-fill is not requested again when the window returns to it from another width. */
    @Test
    fun BA_4_aNoFillWidthIsNotRequestedAgainAfterAnotherWidthLoaded() = runTest {
        val ads = ads()
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve()
        ads.onSdkReady()
        banner.fail()
        ads.reserve(600)
        advanceTimeBy(5_001)
        assertEquals(listOf(WIDTH, 600), banner.widths)
        assertEquals(1, banner.destroyed, "the failed 328 dp view is released by the next request (CODEX-3266-23)")
        banner.load()
        assertTrue(ads.shown.value)
        advanceTimeBy(6_000)
        ads.reserve(WIDTH)
        assertEquals(listOf(WIDTH, 600), banner.widths, "the no-fill width is not requested again")
        assertFalse(ads.shown.value)
        assertFalse(ads.wanted.value)
        assertEquals(1, banner.destroyed, "the valid 600 dp banner is kept for its width")
        ads.reserve(600)
        assertTrue(ads.shown.value, "back to its width, it shows again")
    }

    /** CODEX-3266-20: a request waiting for the spacing does not run while the strip is covered; it runs once uncovered. */
    @Test
    fun BA_6_aRequestWaitingWhileCoveredDoesNotRun() = runTest {
        val ads = ads()
        val banner = Banner()
        ads.attachResumed(banner)
        ads.reserve()
        ads.onSdkReady()
        banner.load()
        ads.reserve(700)
        ads.place(700, 700, covered = true)
        advanceTimeBy(10_000)
        assertEquals(listOf(WIDTH), banner.widths, "no request under a dialog, the keyboard or the menu")
        ads.reserve(700)
        assertEquals(listOf(WIDTH, 700), banner.widths)
    }

    /** CODEX-3266-21: an adapter answering inside create() decides the visibility; nothing overwrites it afterwards. */
    @Test
    fun BA_3_aSynchronousLoadShowsTheNewBanner() = runTest {
        val ads = ads()
        val widths = mutableListOf<Int>()
        val banner = object : BannerAdapter {
            override fun create(widthDp: Int, onLoaded: () -> Unit, onFailed: (BannerLoadFailure) -> Unit) {
                widths += widthDp
                onLoaded()
            }
            override fun destroy() {}
        }
        ads.attachResumed(banner)
        ads.reserve()
        ads.onSdkReady()
        assertTrue(ads.shown.value)
        advanceTimeBy(6_000)
        ads.reserve(900)
        assertEquals(listOf(WIDTH, 900), widths)
        assertTrue(ads.shown.value, "the new banner loaded inside create() and shows")
        assertEquals(listOf("ad_policy_exposure 0", "show", "hide", "show"), events)
    }

    /** The executor with an adapter that fails inside create(): the width is remembered, nothing loops or shows. */
    @Test
    fun BA_4_aSynchronousNoFillGivesUpTheStripOnce() = runTest {
        val ads = ads()
        val widths = mutableListOf<Int>()
        val banner = object : BannerAdapter {
            override fun create(widthDp: Int, onLoaded: () -> Unit, onFailed: (BannerLoadFailure) -> Unit) {
                widths += widthDp
                onFailed(BannerLoadFailure.NO_FILL)
            }
            override fun destroy() {}
        }
        ads.attachResumed(banner)
        ads.reserve()
        ads.onSdkReady()
        advanceTimeBy(60_000)
        ads.reserve()
        assertEquals(listOf(WIDTH), widths)
        assertFalse(ads.shown.value)
        assertFalse(ads.wanted.value)
    }

    private companion object {
        const val WIDTH = 328
        const val HEIGHT = 51
    }
}
