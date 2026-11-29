package net.wizardfactory.todayweather.ads

import android.app.Activity
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import net.wizardfactory.todayweather.analytics.RemoteBannerConfig
import net.wizardfactory.todayweather.analytics.RemoteConfigSource
import net.wizardfactory.todayweather.core.domain.ads.AllowanceDay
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
            unitUsable = true, setupDone = { true })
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
