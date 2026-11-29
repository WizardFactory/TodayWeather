package net.wizardfactory.todayweather.ads

import android.app.Activity
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import net.wizardfactory.todayweather.analytics.RemoteBannerConfig
import net.wizardfactory.todayweather.analytics.RemoteConfigSource
import net.wizardfactory.todayweather.core.domain.ads.AllowanceDay
import net.wizardfactory.todayweather.core.domain.ads.AppOpenSettings
import net.wizardfactory.todayweather.core.domain.ads.DailyAllowance
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * App Open wired as `OpenedModel` wires it (#3258): the gate is [RemoteBannerConfig.appOpenAllowed], the values
 * [RemoteBannerConfig.appOpenSettings], next to the anchored banner ([TwAds]) of the same Remote Config.
 */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AppOpenWiringTest {
    private class Source(private val values: Map<String, String>) : RemoteConfigSource {
        override fun setDefaults(defaults: Map<String, Any>, done: (Boolean) -> Unit) = done(true)
        override fun setSettings(fetchTimeoutSeconds: Long, minimumFetchIntervalSeconds: Long, done: (Boolean) -> Unit) = done(true)
        override fun loadActivated(done: (Boolean) -> Unit) = done(true)
        override fun fetchAndActivate(done: (Boolean) -> Unit) = done(true)
        override fun values() = values
    }

    private class Banner : BannerAdapter {
        val created = mutableListOf<() -> Unit>()
        override fun create(onLoaded: () -> Unit, onFailed: () -> Unit) {
            created += onLoaded
        }
        override fun destroy() {}
    }

    private class Ad : ReadyAppOpenAd {
        override fun show(activity: Activity, events: AppOpenEvents) = error("the host presents")
    }

    /** Remote Config whose stored activation and fetch answer when the test says. */
    private class HeldSource(private val stored: Map<String, String>, private val fetched: Map<String, String>) : RemoteConfigSource {
        private var values = emptyMap<String, String>()
        var activate: (() -> Unit)? = null
        var fetch: (() -> Unit)? = null
        override fun setDefaults(defaults: Map<String, Any>, done: (Boolean) -> Unit) = done(true)
        override fun setSettings(fetchTimeoutSeconds: Long, minimumFetchIntervalSeconds: Long, done: (Boolean) -> Unit) = done(true)
        override fun loadActivated(done: (Boolean) -> Unit) {
            activate = { values = stored; done(true) }
        }
        override fun fetchAndActivate(done: (Boolean) -> Unit) {
            fetch = { values = fetched; done(true) }
        }
        override fun values() = values
    }

    private val pair = mapOf("tw_banner_enabled" to "true", "tw_banner_delay_seconds" to "0")
    private val appOpenOn = mapOf("tw_app_open_enabled" to "true", "tw_app_open_chance" to "100", "tw_app_open_daily_cap" to "5")

    /**
     * CODEX-3265-13: one activation that turns every format off and App Open on, within the deadline and after it,
     * reaches OpenedModel's binding as one change: App Open never sees "App Open on, all ads still on".
     */
    @Test fun RC_8_oneActivationTurningAllAdsOffAndAppOpenOnRequestsNothing() {
        for (late in listOf(false, true)) runTest(UnconfinedTestDispatcher()) {
            val source = HeldSource(pair + ("tw_app_open_enabled" to "false"), appOpenOn + ("tw_banner_enabled" to "false") +
                ("tw_banner_delay_seconds" to "0"))
            val config = RemoteBannerConfig(source, backgroundScope)
            config.load()
            source.activate!!()
            if (late) advanceTimeBy(RemoteBannerConfig.TIMEOUT_MS + 1)
            var requests = 0
            var disk: AllowanceDay? = null
            val appOpen = AppOpenAds({ _, _ -> requests++ }, config::appOpenSettings, DailyAllowance({ disk }, { disk = it; true }),
                { 1L }, { 0L }, { 0 }, { _, _ -> true }, unitUsable = true, setupDone = { true }, weatherHeld = { false })
            val consent = MutableStateFlow(true)
            backgroundScope.bindAppOpen(appOpen, config, consent) { consent.value }
            runCurrent()
            source.fetch!!()
            runCurrent()
            assertEquals(0, requests, "late $late")
            assertFalse(config.appOpenAllowed(consent = true), "late $late")
        }
    }

    /** CODEX-3265-14: the stored activation answering after the 12 s timeout still reaches App Open, then the fetch. */
    @Test fun RC_9_activatedValuesArrivingAfterTheTimeoutReachAppOpen() = runTest {
        val source = HeldSource(pair + appOpenOn, pair + appOpenOn + ("tw_app_open_chance" to "40"))
        val config = RemoteBannerConfig(source, backgroundScope)
        config.load()
        advanceTimeBy(RemoteBannerConfig.TIMEOUT_MS + 1)
        val finished = config.policy.value
        assertTrue(finished.ready)
        assertEquals(AppOpenSettings.DEFAULT, config.appOpenSettings())
        source.activate!!()
        assertEquals(AppOpenSettings(true, 100, 5), config.appOpenSettings())
        assertTrue(config.appOpenAllowed(consent = true))
        source.fetch!!()
        assertEquals(AppOpenSettings(true, 40, 5), config.appOpenSettings())
        assertEquals(finished, config.policy.value, "the other formats keep the policy finished at the deadline")
    }

    @Test fun RC_12_aSixtySecondBannerDelayDoesNotDelayAppOpen() = runTest {
        val config = RemoteBannerConfig(Source(mapOf("tw_banner_enabled" to "true", "tw_banner_delay_seconds" to "60",
            RemoteBannerConfig.APP_BANNER_ENABLED to "true", "tw_app_open_enabled" to "true", "tw_app_open_chance" to "100")),
            backgroundScope)
        val banner = Banner()
        val twAds = TwAds(backgroundScope, config, { _, _ -> true }) { testScheduler.currentTime }
        twAds.attach(banner)
        var disk: AllowanceDay? = null
        val presented = mutableListOf<ReadyAppOpenAd>()
        val appOpen = AppOpenAds({ loaded, _ -> loaded(Ad()) }, config::appOpenSettings,
            DailyAllowance({ disk }, { disk = it; true }), { 1L }, { testScheduler.currentTime }, { 0 }, { _, _ -> true },
            unitUsable = true, setupDone = { true }, weatherHeld = { false })
        appOpen.attach { ad, _ -> presented += ad }
        runCurrent()
        twAds.onSdkReady()
        banner.created.last()()
        appOpen.setAllowed(config.appOpenAllowed(consent = true))
        appOpen.weatherReady()
        appOpen.entry(opportunity = true)
        appOpen.entry(opportunity = true)
        assertEquals(1, presented.size, "App Open shows at the first return, at once")
        assertFalse(twAds.shown.value, "the banner waits its 60 s")
        advanceTimeBy(59_000)
        assertFalse(twAds.shown.value)
        advanceTimeBy(1_001)
        assertTrue(twAds.shown.value)
    }
}
